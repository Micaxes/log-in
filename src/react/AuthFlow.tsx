import { useCallback, useEffect, useRef, useState } from 'react'
import type * as React from 'react'
import type { AuthFlowConfig, Session } from '../core'
import { useAuthFlow } from './useAuthFlow'
import { Alert } from './components/Alert'
import { EmailPill } from './components/EmailPill'
import { StepTransition } from './components/StepTransition'
import { EmailStep } from './steps/EmailStep'
import { SignInStep } from './steps/SignInStep'
import { SignUpStep } from './steps/SignUpStep'
import { VerifyCodeStep } from './steps/VerifyCodeStep'
import { ForgotPasswordStep, ResetSentStep } from './steps/ForgotPasswordStep'
import { SuccessStep } from './steps/SuccessStep'

export interface OAuthProvider {
  id: string
  label: string
  icon?: React.ReactNode
}

export interface AuthFlowProps extends AuthFlowConfig {
  /** Email-step heading override. */
  title?: string
  /** Logo slot above the heading. */
  brand?: React.ReactNode
  footer?: React.ReactNode
  oauthProviders?: OAuthProvider[]
  /** Host-owned redirect/popup OAuth. The template renders buttons + divider only. */
  onOAuth?: (providerId: string) => void
  /** Passkey conditional UI slot: resolve a session via WebAuthn conditional
   *  mediation, or null if unavailable/cancelled. The template handles abort. */
  getPasskeySession?: (signal: AbortSignal) => Promise<Session | null>
  /** Collect a name at sign-up. Default false — defer to onboarding. */
  collectName?: boolean
  termsUrl?: string
  privacyUrl?: string
  /** Focus target on step change. Default 'input' (Google pattern, smoothest
   *  typing); 'heading' for strict-WCAG deployments. */
  stepFocus?: 'input' | 'heading'
  /** Autofocus the email input on mount. Default true (dedicated auth pages). */
  autofocusEmail?: boolean
  className?: string
}

const LAST_METHOD_KEY = 'auth:last-method'

/** localStorage throws in private/sandboxed contexts — always guard it. */
function readLastMethod(): string | null {
  try {
    return window.localStorage.getItem(LAST_METHOD_KEY)
  } catch {
    return null
  }
}

function writeLastMethod(method: string): void {
  try {
    window.localStorage.setItem(LAST_METHOD_KEY, method)
  } catch {
    // best-effort UX affordance; losing it is fine
  }
}

/**
 * Reference UI for the identifier-first flow. Structural invariants:
 *
 * - ONE persistent <form> across all pre-success steps, never remounted —
 *   Chromium groups credentials per form and remounting breaks fill & save.
 *   On success the form is removed and the success panel renders outside it
 *   (the documented SPA "credentials accepted" signal for managers).
 * - Post-email steps carry a visually-hidden readonly username input with
 *   the email value; the email step carries a hidden UNCONTROLLED
 *   current-password input whose value is read at submit time to seed the
 *   sign-in step (autofill pre-capture: if a manager filled both fields on
 *   load, the password step appears pre-filled). Both hide via the clip-path
 *   technique — never display:none, which managers refuse to fill.
 * - One visually-hidden polite status region, mounted for the component's
 *   lifetime, used for async events only (lookup pending, code resent);
 *   step changes are announced by focus movement instead.
 */
export function AuthFlow(props: AuthFlowProps) {
  const {
    title,
    brand,
    footer,
    oauthProviders,
    collectName = false,
    termsUrl,
    privacyUrl,
    stepFocus = 'input',
    autofocusEmail = true,
    className,
  } = props

  // Live ref to host callbacks: the machine is created once, but hosts pass
  // fresh inline closures each render and must not be called stale.
  const propsRef = useRef(props)
  propsRef.current = props

  // Which method produced the imminent success — written to localStorage in
  // the wrapped onSuccess so the "Last used" badge is accurate next visit.
  const lastMethodRef = useRef<string | null>(null)

  const { state, flow, copy, policy } = useAuthFlow({
    adapter: props.adapter,
    passwordPolicy: props.passwordPolicy,
    assessStrength: props.assessStrength,
    resendCooldownSec: props.resendCooldownSec,
    copy: props.copy,
    onStepChange: (from, to) => propsRef.current.onStepChange?.(from, to),
    onSuccess: (session, meta) => {
      if (lastMethodRef.current) writeLastMethod(lastMethodRef.current)
      propsRef.current.onSuccess?.(session, meta)
    },
  })

  const rootRef = useRef<HTMLDivElement>(null)
  const precaptureRef = useRef<HTMLInputElement>(null)
  const capturedPasswordRef = useRef('')
  const passkeyAbortRef = useRef<AbortController | null>(null)

  const [lastMethod, setLastMethod] = useState<string | null>(null)
  // Announcements carry a nonce so a REPEATED identical message (second
  // resend to the same address, Enter pressed twice on the same empty field)
  // still mutates the live region — an unchanged string is a React bail-out
  // and screen readers would stay silent.
  const [announcement, setAnnouncement] = useState({ text: '', nonce: 0 })
  const announce = useCallback(
    (text: string) => setAnnouncement((prev) => ({ text, nonce: prev.nonce + 1 })),
    [],
  )
  // Re-arm counter for passkey conditional mediation (see the effect below).
  const [passkeyGeneration, setPasskeyGeneration] = useState(0)

  // localStorage is read post-mount, not in the useState initializer: a
  // render-scope read makes SSR HTML (no badge) disagree with the hydration
  // pass (badge) for returning OAuth users — a guaranteed hydration mismatch.
  useEffect(() => {
    setLastMethod(readLastMethod())
  }, [])

  // The sign-up branch never sees the pre-captured password.
  useEffect(() => {
    if (state.step === 'signUp') capturedPasswordRef.current = ''
  }, [state.step])

  // Async-events-only status region content; stale announcements don't
  // survive a step change.
  useEffect(() => {
    setAnnouncement((prev) => (prev.text ? { text: '', nonce: prev.nonce + 1 } : prev))
  }, [state.step])

  // Passkey conditional UI: pending request while the email step is up,
  // aborted on step exit/unmount and before form submit (a modal WebAuthn
  // call elsewhere would otherwise collide with it). If a submit settles
  // WITHOUT leaving the email step (validation error, failed lookup),
  // handleSubmit bumps passkeyGeneration so the aborted request is
  // re-created — otherwise one mis-submit would kill passkey autofill for
  // the rest of the step.
  useEffect(() => {
    const getPasskeySession = propsRef.current.getPasskeySession
    if (state.step !== 'email' || !getPasskeySession) return
    const controller = new AbortController()
    passkeyAbortRef.current = controller
    getPasskeySession(controller.signal)
      .then((session) => {
        if (session && !controller.signal.aborted) {
          lastMethodRef.current = null
          flow.completeExternally(session)
        }
      })
      .catch(() => {
        // AbortError / user-cancel — the typed flow simply continues.
      })
    return () => {
      controller.abort()
      passkeyAbortRef.current = null
    }
  }, [state.step, flow, passkeyGeneration])

  // Focus the success heading; every earlier step is focused via
  // StepTransition's onSettled, but success renders outside the transition.
  useEffect(() => {
    if (state.step !== 'success') return
    rootRef.current?.querySelector<HTMLElement>('.auth-title')?.focus()
  }, [state.step])

  // Failed submit → focus the first invalid input (its label + error
  // announce via aria-describedby). Scoped away from any exiting panel.
  // When focus is ALREADY in the invalid field (Enter pressed inside it),
  // focus() is a no-op and aria-describedby is never re-read, so the
  // field-owned error text is mirrored into the polite status region —
  // otherwise the submit is silent for screen-reader users. Step-level
  // errors need no mirroring: the Alert's role="status" announces them.
  useEffect(() => {
    if (!state.error || state.pending) return
    const invalid = rootRef.current?.querySelector<HTMLElement>(
      '.auth-transition-panel:not([data-exiting]) [aria-invalid="true"]',
    )
    if (!invalid) return
    if (invalid !== document.activeElement) {
      invalid.focus()
      return
    }
    const { code, detail } = state.error
    const fieldOwnedText =
      code === 'invalid-email'
        ? detail === 'empty'
          ? copy.errors['invalid-email-empty']
          : copy.errors['invalid-email']
        : code === 'weak-password'
          ? copy.errors['weak-password']
          : null
    if (fieldOwnedText) announce(fieldOwnedText)
  }, [state.error, state.pending, copy, announce])

  const focusStep = () => {
    // Focus moves on step change only when nothing is in flight.
    if (flow.getState().pending) return
    const root = rootRef.current
    if (!root) return
    const scope =
      root.querySelector<HTMLElement>('.auth-transition-panel:not([data-exiting])') ?? root
    const target =
      stepFocus === 'input'
        ? (scope.querySelector<HTMLElement>('[data-autofocus]') ??
          scope.querySelector<HTMLElement>('.auth-title'))
        : scope.querySelector<HTMLElement>('.auth-title')
    target?.focus()
  }

  const handleOAuth = (providerId: string) => {
    writeLastMethod(providerId)
    propsRef.current.onOAuth?.(providerId)
  }

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const snapshot = flow.getState()
    if (snapshot.pending) return
    const data = new FormData(event.currentTarget)
    const field = (name: string) => {
      const value = data.get(name)
      return typeof value === 'string' ? value : ''
    }

    switch (snapshot.step) {
      case 'email': {
        passkeyAbortRef.current?.abort()
        // Autofill pre-capture: whatever a manager put in the hidden
        // current-password input seeds the sign-in step.
        capturedPasswordRef.current = precaptureRef.current?.value ?? ''
        lastMethodRef.current = null
        void flow.submitEmail(field('email')).then(() => {
          // Submit failed while staying on the email step (validation error
          // or lookup failure): re-arm passkey conditional UI, which the
          // pre-submit abort tore down.
          if (flow.getState().step === 'email') setPasskeyGeneration((n) => n + 1)
        })
        break
      }
      case 'signIn': {
        const password = field('password')
        if (password === '') {
          // Machine treats empty as a no-op; the UI guard is just focus.
          rootRef.current?.querySelector<HTMLElement>('#auth-password')?.focus()
          return
        }
        lastMethodRef.current = 'password'
        void flow.submitPassword(password)
        break
      }
      case 'signUp': {
        lastMethodRef.current = 'password'
        void flow.submitSignUp({
          password: field('new-password'),
          name: collectName && field('name') !== '' ? field('name') : undefined,
        })
        break
      }
      case 'verifyCode': {
        const code = field('code').replace(/\D/g, '').slice(0, 6)
        if (code.length !== 6) {
          rootRef.current?.querySelector<HTMLElement>('#auth-code')?.focus()
          return
        }
        lastMethodRef.current = 'otp'
        void flow.submitCode(code)
        break
      }
      case 'forgotPassword': {
        void flow.requestReset()
        break
      }
      default:
        break // resetSent / sso have no submit action
    }
  }

  const renderStep = () => {
    switch (state.step) {
      case 'email':
        return (
          <EmailStep
            state={state}
            flow={flow}
            copy={copy}
            title={title}
            autofocusEmail={autofocusEmail}
            oauthProviders={oauthProviders}
            lastMethod={lastMethod}
            onOAuth={handleOAuth}
          />
        )
      case 'signIn':
        return (
          <SignInStep
            state={state}
            flow={flow}
            copy={copy}
            initialPassword={capturedPasswordRef.current}
          />
        )
      case 'signUp':
        return (
          <SignUpStep
            state={state}
            flow={flow}
            copy={copy}
            policy={policy}
            collectName={collectName}
            termsUrl={termsUrl}
            privacyUrl={privacyUrl}
            assessStrength={props.assessStrength}
          />
        )
      case 'verifyCode':
        return <VerifyCodeStep state={state} flow={flow} copy={copy} announce={announce} />
      case 'forgotPassword':
        return <ForgotPasswordStep state={state} flow={flow} copy={copy} />
      case 'resetSent':
        return <ResetSentStep state={state} flow={flow} copy={copy} />
      case 'sso': {
        // SSO interstitial (inline: it is a hand-off, not an input step).
        // Defense in depth: only link http(s). React 19 blocks javascript:
        // hrefs, but this is copy-in source and React 18 hosts render them
        // verbatim; an href-less anchor is the correct inert degraded state.
        const safeSsoUrl =
          state.ssoUrl && /^https?:\/\//i.test(state.ssoUrl) ? state.ssoUrl : undefined
        return (
          <div className="auth-step" data-step="sso">
            <h2 className="auth-title" tabIndex={-1}>
              {copy.ssoHeading}
            </h2>
            <EmailPill email={state.email} copy={copy} onEdit={() => flow.editEmail()} />
            <p className="auth-context">{copy.ssoContext(state.ssoProvider)}</p>
            <a className="auth-button" data-variant="primary" href={safeSsoUrl}>
              {copy.continueWithSso}
            </a>
          </div>
        )
      }
      case 'success':
        return null // rendered outside the form, below
    }
  }

  return (
    <div ref={rootRef} className={className ? `auth-card ${className}` : 'auth-card'}>
      {brand && <div className="auth-brand">{brand}</div>}
      {state.step !== 'success' ? (
        <form className="auth-form" method="post" noValidate onSubmit={handleSubmit}>
          {state.step !== 'email' && (
            // Persistent hidden username: managers need the identifier in
            // the same form as the password to capture the pair on save.
            <input
              type="email"
              name="email"
              autoComplete="username"
              value={state.email}
              readOnly
              tabIndex={-1}
              aria-hidden="true"
              className="auth-visually-hidden"
            />
          )}
          {state.step === 'email' && (
            // Uncontrolled on purpose: managers that fill on page load write
            // straight to the DOM node; React must not clobber it.
            <input
              ref={precaptureRef}
              type="password"
              name="password"
              autoComplete="current-password"
              tabIndex={-1}
              aria-hidden="true"
              className="auth-visually-hidden"
            />
          )}
          <Alert error={state.error} copy={copy} step={state.step} />
          <StepTransition stepKey={state.step} direction={state.direction} onSettled={focusStep}>
            {renderStep()}
          </StepTransition>
        </form>
      ) : (
        <SuccessStep copy={copy} />
      )}
      <div className="auth-visually-hidden" role="status" aria-live="polite">
        {state.step === 'email' && state.pending ? (
          copy.checking
        ) : (
          // Keyed on the nonce: a repeat announcement replaces the node, a
          // DOM mutation screen readers re-announce even for identical text.
          <span key={announcement.nonce}>{announcement.text}</span>
        )}
      </div>
      {footer && <div className="auth-footer">{footer}</div>}
    </div>
  )
}
