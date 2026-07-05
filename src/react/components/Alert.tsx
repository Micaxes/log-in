import { useEffect, useMemo, useState } from 'react'
import type { AuthCopy, AuthError, AuthErrorCode, StepId } from '../../core'

export interface AlertProps {
  error: AuthError | null
  copy: AuthCopy
  /** Current step — decides which error codes a rendered field owns. */
  step: StepId
}

/**
 * Error codes rendered at the field they belong to instead of in the
 * step-level alert — but only while the step that renders that field is up
 * (email format/empty at the email field, unmet password rules at the
 * sign-up password field). On any other step these codes have no field to
 * land in (e.g. a server-side 'invalid-email' from signUp/verifyCode), so
 * the Alert renders them; suppressing unconditionally would fail silently.
 */
const OWNED_BY: Partial<Record<AuthErrorCode, StepId>> = {
  'invalid-email': 'email',
  'weak-password': 'signUp',
}

/**
 * Step-level error block. Always mounted inside the form (data-visible
 * toggles it) with role="status" — polite on purpose: the focus move to the
 * first invalid input is the primary announcement; an assertive alert would
 * talk over it. `error.detail` is dev-facing and never rendered.
 *
 * rate-limited errors with retryAfterSec re-render a live countdown; the
 * interval self-terminates at zero, where the copy receives 0 (default copy:
 * "you can try again now") rather than reverting to the no-countdown
 * multi-minute phrasing after the user just waited the timer out.
 */
export function Alert({ error, copy, step }: AlertProps) {
  const expiresAt = useMemo(
    () =>
      error?.code === 'rate-limited' && error.retryAfterSec
        ? Date.now() + error.retryAfterSec * 1000
        : null,
    [error],
  )
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (expiresAt === null || expiresAt <= Date.now()) return
    const id = window.setInterval(() => {
      setNow(Date.now())
      // Stop ticking once the countdown lands on zero — without this the
      // interval re-renders the card every second until the error clears.
      if (expiresAt <= Date.now()) window.clearInterval(id)
    }, 1000)
    return () => window.clearInterval(id)
  }, [expiresAt])

  let message: string | null = null
  if (error && OWNED_BY[error.code] !== step) {
    if (error.code === 'rate-limited') {
      // Clamped to >= 0 and passed through even at zero; undefined is
      // reserved for rate-limited errors that never carried retryAfterSec.
      const remaining =
        expiresAt === null ? undefined : Math.max(0, Math.ceil((expiresAt - now) / 1000))
      message = copy.errors['rate-limited'](remaining)
    } else {
      message = copy.errors[error.code]
    }
  }

  return (
    <div className="auth-alert" role="status" data-visible={message ? '' : undefined}>
      {message}
    </div>
  )
}
