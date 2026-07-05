import { useEffect, useId, useRef, useState } from 'react'
import type { AuthCopy, AuthFlow, AuthFlowState } from '../../core'
import { CodeInput } from '../components/CodeInput'
import { EmailPill } from '../components/EmailPill'
import { SubmitButton } from '../components/SubmitButton'

export interface VerifyCodeStepProps {
  state: AuthFlowState
  flow: AuthFlow
  copy: AuthCopy
  /** Routes async announcements ("New code sent…") to AuthFlow's single polite status region. */
  announce?: (message: string) => void
}

const SPAM_HINT_DELAY_MS = 45_000

/**
 * 6-digit emailed code (sign-up verification or passwordless sign-in). The
 * visible "Verify code" button stays even though CodeInput auto-submits —
 * a11y and no-JS-autofail fallback. Resend uses aria-disabled (never
 * `disabled`) during the cooldown so it stays focusable and announceable,
 * with a live countdown derived from state.resendAvailableAt.
 */
export function VerifyCodeStep({ state, flow, copy, announce }: VerifyCodeStepProps) {
  const [code, setCode] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const [showSpamHint, setShowSpamHint] = useState(false)
  const contextId = useId()
  const inputRef = useRef<HTMLInputElement>(null)

  const codeError =
    state.error?.code === 'invalid-code' || state.error?.code === 'expired-code'

  // A rejected code is cleared and the input refocused; the machine ignores
  // a resubmission of the identical value, so nothing can loop.
  useEffect(() => {
    if (codeError) {
      setCode('')
      inputRef.current?.focus()
    }
  }, [state.error, codeError])

  const secondsLeft = state.resendAvailableAt
    ? Math.max(0, Math.ceil((state.resendAvailableAt - now) / 1000))
    : 0
  const coolingDown = secondsLeft > 0

  useEffect(() => {
    if (!coolingDown) return
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [coolingDown, state.resendAvailableAt])

  useEffect(() => {
    const timer = window.setTimeout(() => setShowSpamHint(true), SPAM_HINT_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [])

  const handleResend = async () => {
    const before = flow.getState()
    if (before.pending) return
    if (before.resendAvailableAt !== null && Date.now() < before.resendAvailableAt) return
    await flow.resendCode()
    const after = flow.getState()
    // A bumped cooldown with no error is the machine's "code sent" signal —
    // but only while still on this step: a resend superseded by editEmail
    // (or completeExternally) resets resendAvailableAt to null with no
    // error, which must not announce a send that never happened.
    if (
      after.step === 'verifyCode' &&
      !after.error &&
      after.resendAvailableAt !== null &&
      after.resendAvailableAt !== before.resendAvailableAt
    ) {
      setNow(Date.now())
      announce?.(copy.codeSent(after.email))
    }
  }

  return (
    <div className="auth-step" data-step="verifyCode">
      <h2 className="auth-title" tabIndex={-1}>
        {copy.verifyHeading}
      </h2>
      <EmailPill email={state.email} copy={copy} onEdit={() => flow.editEmail()} />
      <p className="auth-context" id={contextId}>
        {copy.verifyContext(state.email)}
      </p>
      <CodeInput
        label={copy.codeLabel}
        value={code}
        onValueChange={(next) => {
          setCode(next)
          if (state.error) flow.clearError()
        }}
        describedBy={contextId}
        invalid={codeError}
        pending={state.pending}
        inputRef={inputRef}
      />
      <SubmitButton label={copy.verify} pending={state.pending} />
      <div className="auth-row">
        <button
          type="button"
          className="auth-link"
          aria-disabled={coolingDown || undefined}
          onClick={() => void handleResend()}
        >
          {coolingDown ? copy.resendIn(secondsLeft) : copy.resend}
        </button>
      </div>
      <p className="auth-hint" data-visible={showSpamHint ? '' : undefined}>
        {copy.spamHint}
      </p>
    </div>
  )
}
