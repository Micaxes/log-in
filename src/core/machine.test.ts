import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAuthFlow } from './machine'
import type {
  AuthAdapter,
  AuthFlowConfig,
  LookupOutcome,
  Result,
  Session,
  SignInData,
  StepId,
} from './types'

const SESSION: Session = { userId: 'user-1' }

function ok<T>(data: T): Result<T> {
  return { ok: true, data }
}

function makeAdapter(overrides: Partial<AuthAdapter> = {}): AuthAdapter {
  return {
    lookup: vi.fn(async (): Promise<Result<LookupOutcome>> => ok<LookupOutcome>({ status: 'existing' })),
    signIn: vi.fn(async (): Promise<Result<SignInData>> => ok<SignInData>({ session: SESSION })),
    signUp: vi.fn(async (): Promise<Result<SignInData>> => ok<SignInData>({ requiresVerification: true })),
    verifyCode: vi.fn(async () => ok({ session: SESSION })),
    sendCode: vi.fn(async (): Promise<Result<{ resendAfterSec?: number }>> => ok({})),
    requestPasswordReset: vi.fn(async (): Promise<Result> => ok(null)),
    ...overrides,
  }
}

function makeFlow(adapter: AuthAdapter, config: Partial<AuthFlowConfig> = {}) {
  return createAuthFlow({ adapter, ...config })
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('createAuthFlow', () => {
  describe('email submission & routing', () => {
    it('rejects an empty email locally with detail "empty"', async () => {
      const adapter = makeAdapter()
      const flow = makeFlow(adapter)
      await flow.submitEmail('   ')
      expect(flow.getState()).toMatchObject({
        step: 'email',
        pending: false,
        error: { code: 'invalid-email', detail: 'empty' },
      })
      expect(adapter.lookup).not.toHaveBeenCalled()
    })

    it('rejects a malformed email locally with detail "syntax"', async () => {
      const adapter = makeAdapter()
      const flow = makeFlow(adapter)
      await flow.submitEmail('not-an-email')
      expect(flow.getState().error).toEqual({ code: 'invalid-email', detail: 'syntax' })
      expect(adapter.lookup).not.toHaveBeenCalled()
    })

    it('normalizes the email (trim + lowercase) before lookup', async () => {
      const adapter = makeAdapter()
      const flow = makeFlow(adapter)
      await flow.submitEmail('  Ada@Example.COM ')
      expect(adapter.lookup).toHaveBeenCalledWith('ada@example.com')
      expect(flow.getState().email).toBe('ada@example.com')
    })

    it('routes existing accounts with password (or omitted methods) to signIn', async () => {
      const flow = makeFlow(makeAdapter())
      await flow.submitEmail('ada@example.com')
      expect(flow.getState()).toMatchObject({
        step: 'signIn',
        direction: 1,
        pending: false,
        error: null,
        methods: ['password'],
        isNewUser: false,
      })
    })

    it('routes new accounts to signUp with isNewUser true', async () => {
      const adapter = makeAdapter({ lookup: async () => ok<LookupOutcome>({ status: 'new' }) })
      const flow = makeFlow(adapter)
      await flow.submitEmail('new@example.com')
      expect(flow.getState()).toMatchObject({ step: 'signUp', direction: 1, isNewUser: true })
    })

    it('routes sso domains to the sso step and stores url/provider', async () => {
      const adapter = makeAdapter({
        lookup: async () =>
          ok<LookupOutcome>({ status: 'sso', url: 'https://sso.example.com/acme', provider: 'Okta' }),
      })
      const flow = makeFlow(adapter)
      await flow.submitEmail('ada@acme-corp.com')
      expect(flow.getState()).toMatchObject({
        step: 'sso',
        ssoUrl: 'https://sso.example.com/acme',
        ssoProvider: 'Okta',
      })
    })

    it('routes otp-only accounts through sendCode to verifyCode (signin context)', async () => {
      const adapter = makeAdapter({
        lookup: async () => ok<LookupOutcome>({ status: 'existing', methods: ['otp'] }),
        sendCode: vi.fn(async () => ok({ resendAfterSec: 45 })),
      })
      const flow = makeFlow(adapter)
      await flow.submitEmail('code@example.com')
      expect(adapter.sendCode).toHaveBeenCalledWith('code@example.com')
      expect(flow.getState()).toMatchObject({
        step: 'verifyCode',
        codeContext: 'signin',
        pending: false,
      })
      expect(flow.getState().resendAvailableAt).toBeGreaterThan(Date.now())
    })

    it('stays on email with the error when lookup fails', async () => {
      const adapter = makeAdapter({
        lookup: async (): Promise<Result<LookupOutcome>> => ({
          ok: false,
          error: { code: 'rate-limited', retryAfterSec: 60 },
        }),
      })
      const flow = makeFlow(adapter)
      await flow.submitEmail('ada@example.com')
      expect(flow.getState()).toMatchObject({
        step: 'email',
        pending: false,
        error: { code: 'rate-limited', retryAfterSec: 60 },
      })
    })

    it('maps adapter rejections to the unknown error code', async () => {
      const adapter = makeAdapter({
        lookup: async () => {
          throw new Error('socket hangup')
        },
      })
      const flow = makeFlow(adapter)
      await flow.submitEmail('ada@example.com')
      expect(flow.getState().error).toMatchObject({ code: 'unknown', detail: 'socket hangup' })
      expect(flow.getState().step).toBe('email')
    })
  })

  describe('stale-response and re-entrancy guards', () => {
    it('ignores a lookup that resolves after editEmail aborted it', async () => {
      const d = deferred<Result<LookupOutcome>>()
      const adapter = makeAdapter({ lookup: () => d.promise })
      const flow = makeFlow(adapter)

      const submitted = flow.submitEmail('ada@example.com')
      expect(flow.getState().pending).toBe(true)
      flow.editEmail()
      expect(flow.getState().pending).toBe(false)

      d.resolve(ok<LookupOutcome>({ status: 'existing' }))
      await submitted
      expect(flow.getState().step).toBe('email')
      expect(flow.getState().email).toBe('ada@example.com') // editEmail keeps the email
    })

    it('lets a newer lookup win over a slow older one', async () => {
      const first = deferred<Result<LookupOutcome>>()
      const second = deferred<Result<LookupOutcome>>()
      const lookup = vi
        .fn<(email: string) => Promise<Result<LookupOutcome>>>()
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise)
      const flow = makeFlow(makeAdapter({ lookup }))

      const firstSubmit = flow.submitEmail('first@example.com')
      flow.editEmail()
      const secondSubmit = flow.submitEmail('second@example.com')

      // The OLD response arrives late — it must not clobber the new flow.
      first.resolve(ok<LookupOutcome>({ status: 'sso', url: 'https://sso.example.com/x' }))
      await firstSubmit
      expect(flow.getState().step).toBe('email')
      expect(flow.getState().ssoUrl).toBeNull()

      second.resolve(ok<LookupOutcome>({ status: 'new' }))
      await secondSubmit
      expect(flow.getState()).toMatchObject({ step: 'signUp', email: 'second@example.com' })
    })

    it('ignores re-entrant submits while pending', async () => {
      const d = deferred<Result<LookupOutcome>>()
      const adapter = makeAdapter({ lookup: vi.fn(() => d.promise) })
      const flow = makeFlow(adapter)

      const p1 = flow.submitEmail('ada@example.com')
      const p2 = flow.submitEmail('ada@example.com') // double-click
      d.resolve(ok<LookupOutcome>({ status: 'existing' }))
      await Promise.all([p1, p2])
      expect(adapter.lookup).toHaveBeenCalledTimes(1)
      expect(flow.getState().step).toBe('signIn')
    })

    it('editEmail aborts an in-flight sign-in so it cannot succeed later', async () => {
      const onSuccess = vi.fn()
      const d = deferred<Result<SignInData>>()
      const adapter = makeAdapter({ signIn: () => d.promise })
      const flow = makeFlow(adapter, { onSuccess })

      await flow.submitEmail('ada@example.com')
      const submitted = flow.submitPassword('hunter2hunter2')
      flow.editEmail()
      d.resolve(ok<SignInData>({ session: SESSION }))
      await submitted

      expect(flow.getState().step).toBe('email')
      expect(onSuccess).not.toHaveBeenCalled()
    })
  })

  describe('password sign-in', () => {
    it('treats an empty password as a no-op', async () => {
      const adapter = makeAdapter()
      const flow = makeFlow(adapter)
      await flow.submitEmail('ada@example.com')
      await flow.submitPassword('')
      expect(adapter.signIn).not.toHaveBeenCalled()
      expect(flow.getState().step).toBe('signIn')
    })

    it('keeps the step and surfaces invalid-credentials, then clears it on success', async () => {
      const signIn = vi
        .fn<AuthAdapter['signIn']>()
        .mockResolvedValueOnce({ ok: false, error: { code: 'invalid-credentials' } })
        .mockResolvedValueOnce(ok<SignInData>({ session: SESSION }))
      const flow = makeFlow(makeAdapter({ signIn }))

      await flow.submitEmail('ada@example.com')
      await flow.submitPassword('wrong-password')
      expect(flow.getState()).toMatchObject({
        step: 'signIn',
        pending: false,
        error: { code: 'invalid-credentials' },
      })

      await flow.submitPassword('right-password')
      expect(flow.getState()).toMatchObject({ step: 'success', error: null })
    })

    it('routes requiresVerification to verifyCode with signin context and adapter cooldown', async () => {
      const adapter = makeAdapter({
        signIn: async () => ok<SignInData>({ requiresVerification: true, resendAfterSec: 45 }),
      })
      const flow = makeFlow(adapter)
      const before = Date.now()
      await flow.submitEmail('ada@example.com')
      await flow.submitPassword('hunter2hunter2')
      const state = flow.getState()
      expect(state).toMatchObject({ step: 'verifyCode', codeContext: 'signin' })
      expect(state.resendAvailableAt).toBeGreaterThanOrEqual(before + 45_000)
    })
  })

  describe('sign-up', () => {
    async function flowOnSignUp(adapter: AuthAdapter, config: Partial<AuthFlowConfig> = {}) {
      const lookup = async (): Promise<Result<LookupOutcome>> => ok<LookupOutcome>({ status: 'new' })
      const flow = makeFlow({ ...adapter, lookup }, config)
      await flow.submitEmail('new@example.com')
      expect(flow.getState().step).toBe('signUp')
      return flow
    }

    it('gates on the local password policy without calling the adapter', async () => {
      const adapter = makeAdapter()
      const flow = await flowOnSignUp(adapter)
      await flow.submitSignUp({ password: 'short' })
      expect(adapter.signUp).not.toHaveBeenCalled()
      expect(flow.getState().error).toMatchObject({ code: 'weak-password', detail: 'min-length' })
      expect(flow.getState().step).toBe('signUp')
    })

    it('lists unmet custom rule ids in detail', async () => {
      const adapter = makeAdapter()
      const flow = await flowOnSignUp(adapter, {
        passwordPolicy: {
          custom: [{ id: 'has-digit', label: 'At least one digit', test: (pw) => /\d/.test(pw) }],
        },
      })
      await flow.submitSignUp({ password: 'no' })
      expect(flow.getState().error?.detail).toBe('min-length,has-digit')
    })

    it('exposes the merged policy on flow.policy', () => {
      const flow = makeFlow(makeAdapter(), { passwordPolicy: { minLength: 12 } })
      expect(flow.policy).toEqual({ minLength: 12, maxLength: 256 })
    })

    it('routes requiresVerification to verifyCode with signup context', async () => {
      const flow = await flowOnSignUp(makeAdapter())
      await flow.submitSignUp({ password: 'a sound passphrase 42' })
      expect(flow.getState()).toMatchObject({
        step: 'verifyCode',
        codeContext: 'signup',
        isNewUser: true,
      })
      expect(flow.getState().resendAvailableAt).not.toBeNull()
    })

    it('goes straight to success when signUp returns a session', async () => {
      const onSuccess = vi.fn()
      const adapter = makeAdapter({ signUp: async () => ok<SignInData>({ session: SESSION }) })
      const flow = await flowOnSignUp(adapter, { onSuccess })
      await flow.submitSignUp({ password: 'a sound passphrase 42' })
      expect(flow.getState().step).toBe('success')
      expect(onSuccess).toHaveBeenCalledWith(SESSION, { email: 'new@example.com', isNewUser: true })
    })

    it('surfaces signup-disabled without leaving the step', async () => {
      const adapter = makeAdapter({
        signUp: async (): Promise<Result<SignInData>> => ({ ok: false, error: { code: 'signup-disabled' } }),
      })
      const flow = await flowOnSignUp(adapter)
      await flow.submitSignUp({ password: 'a sound passphrase 42' })
      expect(flow.getState()).toMatchObject({ step: 'signUp', error: { code: 'signup-disabled' } })
    })
  })

  describe('code verification', () => {
    async function flowOnVerify(adapter: AuthAdapter, config: Partial<AuthFlowConfig> = {}) {
      const lookup = async (): Promise<Result<LookupOutcome>> =>
        ok<LookupOutcome>({ status: 'existing', methods: ['otp'] })
      const flow = makeFlow({ ...adapter, lookup }, config)
      await flow.submitEmail('code@example.com')
      expect(flow.getState().step).toBe('verifyCode')
      return flow
    }

    it('ignores values that are not exactly 6 digits', async () => {
      const adapter = makeAdapter()
      const flow = await flowOnVerify(adapter)
      await flow.submitCode('12345')
      await flow.submitCode('12345a')
      await flow.submitCode('1234567')
      expect(adapter.verifyCode).not.toHaveBeenCalled()
    })

    it('keeps the step on a rejected code and suppresses an identical resubmission', async () => {
      const verifyCode = vi
        .fn<NonNullable<AuthAdapter['verifyCode']>>()
        .mockResolvedValue({ ok: false, error: { code: 'invalid-code' } })
      const flow = await flowOnVerify(makeAdapter({ verifyCode }))

      await flow.submitCode('111111')
      expect(flow.getState()).toMatchObject({ step: 'verifyCode', error: { code: 'invalid-code' } })

      await flow.submitCode('111111') // identical rejected value: silently ignored
      expect(verifyCode).toHaveBeenCalledTimes(1)

      verifyCode.mockResolvedValueOnce(ok({ session: SESSION }))
      await flow.submitCode('222222') // a different value goes through
      expect(verifyCode).toHaveBeenCalledTimes(2)
      expect(flow.getState().step).toBe('success')
    })

    it('lets the same code be retried after a network failure (no rejection was issued)', async () => {
      const onSuccess = vi.fn()
      const verifyCode = vi
        .fn<NonNullable<AuthAdapter['verifyCode']>>()
        .mockResolvedValueOnce({ ok: false, error: { code: 'network' } })
        .mockResolvedValueOnce(ok({ session: SESSION }))
      const flow = await flowOnVerify(makeAdapter({ verifyCode }), { onSuccess })

      await flow.submitCode('123456')
      expect(flow.getState()).toMatchObject({ step: 'verifyCode', error: { code: 'network' } })

      // The server never judged the code, so an identical retry must reach
      // the adapter instead of being suppressed as a rejected value.
      await flow.submitCode('123456')
      expect(verifyCode).toHaveBeenCalledTimes(2)
      expect(flow.getState().step).toBe('success')
      expect(onSuccess).toHaveBeenCalledTimes(1)
    })

    it('lets the same code be retried after a rate-limited failure', async () => {
      const onSuccess = vi.fn()
      const verifyCode = vi
        .fn<NonNullable<AuthAdapter['verifyCode']>>()
        .mockResolvedValueOnce({ ok: false, error: { code: 'rate-limited', retryAfterSec: 1 } })
        .mockResolvedValueOnce(ok({ session: SESSION }))
      const flow = await flowOnVerify(makeAdapter({ verifyCode }), { onSuccess })

      await flow.submitCode('123456')
      expect(flow.getState()).toMatchObject({ step: 'verifyCode', error: { code: 'rate-limited' } })

      await flow.submitCode('123456')
      expect(verifyCode).toHaveBeenCalledTimes(2)
      expect(flow.getState().step).toBe('success')
      expect(onSuccess).toHaveBeenCalledTimes(1)
    })

    it('resendCode clears the rejected-code memory', async () => {
      const verifyCode = vi
        .fn<NonNullable<AuthAdapter['verifyCode']>>()
        .mockResolvedValue({ ok: false, error: { code: 'invalid-code' } })
      const sendCode = vi.fn(async (): Promise<Result<{ resendAfterSec?: number }>> => ok({ resendAfterSec: 0 }))
      const flow = await flowOnVerify(makeAdapter({ verifyCode, sendCode }))

      await flow.submitCode('111111')
      await flow.resendCode()
      await flow.submitCode('111111') // same digits, but a NEW code was issued
      expect(verifyCode).toHaveBeenCalledTimes(2)
    })
  })

  describe('resend cooldown', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-07-05T12:00:00Z'))
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    it('honors the adapter resendAfterSec, then the fallback for later sends', async () => {
      const sendCode = vi
        .fn<NonNullable<AuthAdapter['sendCode']>>()
        .mockResolvedValueOnce(ok({ resendAfterSec: 45 }))
        .mockResolvedValueOnce(ok({}))
      const adapter = makeAdapter({
        lookup: async () => ok<LookupOutcome>({ status: 'existing', methods: ['otp'] }),
        sendCode,
      })
      const flow = makeFlow(adapter, { resendCooldownSec: 30 })

      await flow.submitEmail('code@example.com')
      expect(flow.getState().resendAvailableAt).toBe(Date.now() + 45_000)

      // Still cooling down: no-op.
      await flow.resendCode()
      expect(sendCode).toHaveBeenCalledTimes(1)

      // Cooldown elapsed: resend goes through and the FALLBACK cooldown
      // applies because the adapter returned no resendAfterSec.
      vi.setSystemTime(Date.now() + 46_000)
      await flow.resendCode()
      expect(sendCode).toHaveBeenCalledTimes(2)
      expect(flow.getState().resendAvailableAt).toBe(Date.now() + 30_000)
    })
  })

  describe('forgot password', () => {
    it('walks signIn → forgotPassword → resetSent → back to signIn', async () => {
      const flow = makeFlow(makeAdapter())
      await flow.submitEmail('ada@example.com')

      flow.goToForgotPassword()
      expect(flow.getState()).toMatchObject({ step: 'forgotPassword', direction: 1 })

      await flow.requestReset()
      expect(flow.getState()).toMatchObject({ step: 'resetSent', direction: 1, pending: false })

      flow.back()
      expect(flow.getState()).toMatchObject({ step: 'signIn', direction: -1 })
    })

    it('back() is a no-op outside forgotPassword/resetSent', async () => {
      const flow = makeFlow(makeAdapter())
      flow.back()
      expect(flow.getState().step).toBe('email')
      await flow.submitEmail('ada@example.com')
      flow.back()
      expect(flow.getState().step).toBe('signIn')
    })

    it('keeps the forgotPassword step when the reset request fails', async () => {
      const adapter = makeAdapter({
        requestPasswordReset: async (): Promise<Result> => ({ ok: false, error: { code: 'rate-limited' } }),
      })
      const flow = makeFlow(adapter)
      await flow.submitEmail('ada@example.com')
      flow.goToForgotPassword()
      await flow.requestReset()
      expect(flow.getState()).toMatchObject({ step: 'forgotPassword', error: { code: 'rate-limited' } })
    })
  })

  describe('success semantics', () => {
    it('calls onSuccess exactly once with isNewUser false for a password sign-in', async () => {
      const onSuccess = vi.fn()
      const flow = makeFlow(makeAdapter(), { onSuccess })
      await flow.submitEmail('ada@example.com')
      await flow.submitPassword('hunter2hunter2')

      expect(flow.getState()).toMatchObject({ step: 'success', session: SESSION, isNewUser: false })
      expect(onSuccess).toHaveBeenCalledTimes(1)
      expect(onSuccess).toHaveBeenCalledWith(SESSION, { email: 'ada@example.com', isNewUser: false })

      // Terminal: nothing fires it a second time.
      flow.completeExternally({ userId: 'other' })
      await flow.submitPassword('hunter2hunter2')
      expect(onSuccess).toHaveBeenCalledTimes(1)
    })

    it('reports isNewUser true through the full sign-up + verification path', async () => {
      const onSuccess = vi.fn()
      const adapter = makeAdapter({ lookup: async () => ok<LookupOutcome>({ status: 'new' }) })
      const flow = makeFlow(adapter, { onSuccess })

      await flow.submitEmail('new@example.com')
      await flow.submitSignUp({ password: 'a sound passphrase 42' })
      await flow.submitCode('123456')

      expect(onSuccess).toHaveBeenCalledWith(SESSION, { email: 'new@example.com', isNewUser: true })
    })

    it('completeExternally enters success from any step and honors meta.isNewUser', () => {
      const onSuccess = vi.fn()
      const flow = makeFlow(makeAdapter(), { onSuccess })
      flow.completeExternally(SESSION, { isNewUser: true })
      expect(flow.getState()).toMatchObject({ step: 'success', session: SESSION, isNewUser: true })
      expect(onSuccess).toHaveBeenCalledWith(SESSION, { email: '', isNewUser: true })
    })

    it('editEmail is a no-op after success (terminal state)', () => {
      const flow = makeFlow(makeAdapter())
      flow.completeExternally(SESSION)
      flow.editEmail()
      expect(flow.getState().step).toBe('success')
    })
  })

  describe('observation', () => {
    it('reports every step change to onStepChange, in order, after the emit', async () => {
      const changes: Array<[StepId, StepId]> = []
      let stepAtLastEmit: StepId | null = null
      const flow = makeFlow(makeAdapter(), {
        onStepChange: (from, to) => {
          changes.push([from, to])
          // The emitted snapshot must already reflect the new step.
          expect(stepAtLastEmit).toBe(to)
        },
      })
      flow.subscribe((s) => {
        stepAtLastEmit = s.step
      })

      await flow.submitEmail('ada@example.com')
      flow.goToForgotPassword()
      await flow.requestReset()
      flow.back()
      flow.editEmail()

      expect(changes).toEqual([
        ['email', 'signIn'],
        ['signIn', 'forgotPassword'],
        ['forgotPassword', 'resetSent'],
        ['resetSent', 'signIn'],
        ['signIn', 'email'],
      ])
    })

    it('tracks direction: +1 forward, -1 for editEmail/back', async () => {
      const flow = makeFlow(makeAdapter())
      await flow.submitEmail('ada@example.com')
      expect(flow.getState().direction).toBe(1)
      flow.editEmail()
      expect(flow.getState().direction).toBe(-1)
      await flow.submitEmail('ada@example.com')
      flow.goToForgotPassword()
      expect(flow.getState().direction).toBe(1)
      flow.back()
      expect(flow.getState().direction).toBe(-1)
    })

    it('subscribe delivers immutable snapshots and unsubscribes cleanly', async () => {
      const flow = makeFlow(makeAdapter())
      const seen: string[] = []
      const unsubscribe = flow.subscribe((s) => seen.push(s.step))

      await flow.submitEmail('ada@example.com')
      const countWhileSubscribed = seen.length
      expect(countWhileSubscribed).toBeGreaterThan(0)
      expect(seen.at(-1)).toBe('signIn')

      unsubscribe()
      flow.editEmail()
      expect(seen.length).toBe(countWhileSubscribed)
    })

    it('clearError clears only the error', async () => {
      const flow = makeFlow(makeAdapter())
      await flow.submitEmail('nope')
      expect(flow.getState().error).not.toBeNull()
      flow.clearError()
      expect(flow.getState().error).toBeNull()
      expect(flow.getState().step).toBe('email')
    })
  })
})
