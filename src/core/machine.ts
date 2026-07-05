/**
 * Headless auth-flow state machine. Plain TypeScript: no React, no DOM.
 *
 * Concurrency model:
 * - Re-entrancy guard: every submit/resend action is a no-op while `pending`.
 * - Stale-response guard: a monotonically increasing `seq` is captured before
 *   each adapter call; the response is applied only if `seq` is unchanged.
 *   Actions that abort in-flight work (editEmail, back, completeExternally)
 *   bump `seq`, so a slow lookup for a previous email can never clobber the
 *   current step.
 */
import type {
  AuthAdapter,
  AuthFlow,
  AuthFlowConfig,
  AuthFlowState,
  PasswordPolicy,
  Result,
  Session,
  StepId,
} from './types'
import { isValidEmailSyntax, normalizeEmail } from './email'
import { assessPassword, DEFAULT_POLICY } from './password'

export function createAuthFlow(config: AuthFlowConfig): AuthFlow {
  const adapter: AuthAdapter = config.adapter
  const policy: PasswordPolicy = { ...DEFAULT_POLICY, ...config.passwordPolicy }
  const fallbackCooldownSec = config.resendCooldownSec ?? 30

  let state: AuthFlowState = {
    step: 'email',
    direction: 1,
    email: '',
    pending: false,
    error: null,
    methods: [],
    ssoUrl: null,
    ssoProvider: null,
    resendAvailableAt: null,
    codeContext: null,
    isNewUser: false,
    session: null,
  }

  const listeners = new Set<(s: AuthFlowState) => void>()
  let seq = 0
  let succeeded = false // onSuccess exactly-once
  let lastRejectedCode: string | null = null // auto-submit repeat suppression

  function set(patch: Partial<AuthFlowState>): void {
    const from = state.step
    state = { ...state, ...patch }
    const snapshot = state
    for (const listener of [...listeners]) listener(snapshot)
    // After the emit, per contract — and only on actual step changes.
    if (snapshot.step !== from) config.onStepChange?.(from, snapshot.step)
  }

  /** Navigate. Clears `error` unless the patch itself sets one. */
  function goTo(step: StepId, direction: 1 | -1, patch: Partial<AuthFlowState> = {}): void {
    set({ error: null, ...patch, step, direction })
  }

  /**
   * Run an adapter call under the stale-response guard. Returns null when a
   * newer action superseded this call — the superseding action already owns
   * the state (including `pending`), so callers must simply return.
   *
   * Rejections map to { code: 'unknown' }. We deliberately do NOT sniff
   * TypeError to report 'network': that heuristic is unreliable across
   * runtimes and fetch wrappers. Adapters are responsible for resolving with
   * typed Results ({ code: 'network' } included) — a rejection here means the
   * adapter broke its contract.
   */
  async function guarded<T>(mySeq: number, invoke: () => Promise<Result<T>>): Promise<Result<T> | null> {
    let result: Result<T>
    try {
      result = await invoke()
    } catch (err) {
      result = {
        ok: false,
        error: { code: 'unknown', detail: err instanceof Error ? err.message : String(err) },
      }
    }
    return seq === mySeq ? result : null
  }

  function cooldownUntil(resendAfterSec: number | undefined): number {
    return Date.now() + (resendAfterSec ?? fallbackCooldownSec) * 1000
  }

  /** Terminal transition; fires onSuccess exactly once, then ignores everything. */
  function succeed(session: Session, isNewUser: boolean): void {
    if (succeeded) return
    succeeded = true
    seq++ // invalidate any in-flight adapter calls
    const email = state.email
    goTo('success', 1, { pending: false, session, isNewUser })
    config.onSuccess?.(session, { email, isNewUser })
  }

  async function submitEmail(rawEmail: string): Promise<void> {
    if (state.pending || state.step !== 'email') return
    const email = normalizeEmail(rawEmail)
    if (email === '') {
      set({ email, error: { code: 'invalid-email', detail: 'empty' } })
      return
    }
    if (!isValidEmailSyntax(email)) {
      set({ email, error: { code: 'invalid-email', detail: 'syntax' } })
      return
    }

    const mySeq = ++seq
    set({ email, pending: true, error: null })
    const result = await guarded(mySeq, () => adapter.lookup(email))
    if (result === null) return
    if (!result.ok) {
      set({ pending: false, error: result.error })
      return
    }

    const outcome = result.data
    if (outcome.status === 'sso') {
      goTo('sso', 1, {
        pending: false,
        isNewUser: false,
        methods: ['sso'],
        ssoUrl: outcome.url,
        ssoProvider: outcome.provider ?? null,
      })
      return
    }
    if (outcome.status === 'new') {
      goTo('signUp', 1, { pending: false, isNewUser: true, methods: [] })
      return
    }

    const methods = outcome.methods ?? ['password']
    if (methods.includes('password') || !methods.includes('otp')) {
      goTo('signIn', 1, { pending: false, isNewUser: false, methods })
      return
    }

    // otp-only account: send a code, then verify it.
    if (!adapter.sendCode) {
      set({
        pending: false,
        error: { code: 'unknown', detail: 'lookup returned otp-only but adapter.sendCode is not implemented' },
      })
      return
    }
    const sent = await guarded(mySeq, () => adapter.sendCode!(email))
    if (sent === null) return
    if (!sent.ok) {
      set({ pending: false, error: sent.error })
      return
    }
    goTo('verifyCode', 1, {
      pending: false,
      isNewUser: false,
      methods,
      codeContext: 'signin',
      resendAvailableAt: cooldownUntil(sent.data.resendAfterSec),
    })
  }

  function editEmail(): void {
    if (state.step === 'success') return
    seq++ // abort anything in flight
    lastRejectedCode = null
    goTo('email', -1, {
      pending: false,
      methods: [],
      ssoUrl: null,
      ssoProvider: null,
      resendAvailableAt: null,
      codeContext: null,
      isNewUser: false,
    })
  }

  async function submitPassword(password: string): Promise<void> {
    if (state.pending || state.step !== 'signIn') return
    if (password === '') return // UI guards; core stays silent

    const mySeq = ++seq
    set({ pending: true, error: null })
    const result = await guarded(mySeq, () => adapter.signIn({ email: state.email, password }))
    if (result === null) return
    if (!result.ok) {
      set({ pending: false, error: result.error })
      return
    }
    if ('session' in result.data) {
      succeed(result.data.session, false)
      return
    }
    goTo('verifyCode', 1, {
      pending: false,
      codeContext: 'signin',
      resendAvailableAt: cooldownUntil(result.data.resendAfterSec),
    })
  }

  async function submitSignUp(input: { password: string; name?: string }): Promise<void> {
    if (state.pending || state.step !== 'signUp') return

    // Local policy gate — no adapter round-trip for a password we already
    // know is unacceptable. detail carries the unmet rule ids (logs only).
    const assessment = assessPassword(
      input.password,
      policy,
      { email: state.email, name: input.name },
      config.assessStrength,
    )
    if (!assessment.meetsPolicy) {
      set({
        error: {
          code: 'weak-password',
          detail: assessment.unmet.map((rule) => rule.id).join(','),
        },
      })
      return
    }

    const mySeq = ++seq
    set({ pending: true, error: null })
    const result = await guarded(mySeq, () =>
      adapter.signUp({ email: state.email, password: input.password, name: input.name }),
    )
    if (result === null) return
    if (!result.ok) {
      set({ pending: false, error: result.error })
      return
    }
    if ('session' in result.data) {
      succeed(result.data.session, true)
      return
    }
    goTo('verifyCode', 1, {
      pending: false,
      codeContext: 'signup',
      resendAvailableAt: cooldownUntil(result.data.resendAfterSec),
    })
  }

  async function submitCode(code: string): Promise<void> {
    if (state.pending || state.step !== 'verifyCode') return
    if (!/^\d{6}$/.test(code)) return // UI sanitizes; core stays silent
    // Silently ignore a resubmission of the exact value the server just
    // rejected — the UI auto-submits at 6 digits, and re-firing a known-bad
    // code would burn an attempt and re-announce the same error.
    if (code === lastRejectedCode) return

    if (!adapter.verifyCode) {
      set({ error: { code: 'unknown', detail: 'adapter.verifyCode is not implemented' } })
      return
    }
    const mySeq = ++seq
    set({ pending: true, error: null })
    const result = await guarded(mySeq, () => adapter.verifyCode!({ email: state.email, code }))
    if (result === null) return
    if (!result.ok) {
      // Arm the auto-submit repeat suppression only when the server actually
      // rejected this code. Transient failures (network, rate-limited, unknown)
      // never judged the code, and their copy tells the user to try again —
      // that retry must reach the adapter.
      if (result.error.code === 'invalid-code' || result.error.code === 'expired-code') {
        lastRejectedCode = code
      }
      set({ pending: false, error: result.error })
      return
    }
    lastRejectedCode = null
    succeed(result.data.session, state.isNewUser)
  }

  async function resendCode(): Promise<void> {
    if (state.pending || state.step !== 'verifyCode') return
    if (state.resendAvailableAt !== null && Date.now() < state.resendAvailableAt) return
    if (!adapter.sendCode) return

    const mySeq = ++seq
    set({ pending: true, error: null })
    const result = await guarded(mySeq, () => adapter.sendCode!(state.email))
    if (result === null) return
    if (!result.ok) {
      set({ pending: false, error: result.error })
      return
    }
    // A fresh code invalidates the memory of the previously rejected one.
    lastRejectedCode = null
    // The resendAvailableAt bump doubles as the "new code sent" signal the UI
    // announces from ("New code sent to …").
    set({ pending: false, resendAvailableAt: cooldownUntil(result.data.resendAfterSec) })
  }

  function goToForgotPassword(): void {
    if (state.pending || state.step !== 'signIn') return
    goTo('forgotPassword', 1)
  }

  async function requestReset(): Promise<void> {
    if (state.pending || state.step !== 'forgotPassword') return
    if (!adapter.requestPasswordReset) {
      set({ error: { code: 'unknown', detail: 'adapter.requestPasswordReset is not implemented' } })
      return
    }
    const mySeq = ++seq
    set({ pending: true, error: null })
    const result = await guarded(mySeq, () => adapter.requestPasswordReset!(state.email))
    if (result === null) return
    if (!result.ok) {
      set({ pending: false, error: result.error })
      return
    }
    goTo('resetSent', 1, { pending: false })
  }

  function back(): void {
    if (state.step !== 'forgotPassword' && state.step !== 'resetSent') return
    seq++ // abort an in-flight reset request
    goTo('signIn', -1, { pending: false })
  }

  function clearError(): void {
    if (state.error !== null) set({ error: null })
  }

  function completeExternally(session: Session, meta?: { isNewUser?: boolean }): void {
    succeed(session, meta?.isNewUser ?? state.isNewUser)
  }

  return {
    getState: () => state,
    subscribe(fn) {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    policy,
    submitEmail,
    editEmail,
    submitPassword,
    submitSignUp,
    submitCode,
    resendCode,
    goToForgotPassword,
    requestReset,
    back,
    clearError,
    completeExternally,
  }
}
