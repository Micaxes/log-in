import { useEffect, useMemo, useState } from 'react'
import type { AuthCopy, AuthError } from '../../core'

export interface AlertProps {
  error: AuthError | null
  copy: AuthCopy
}

/**
 * Error codes rendered at the field they belong to, not in the step-level
 * alert: email format/empty at the email field, unmet password rules at the
 * password field.
 */
const FIELD_OWNED_CODES = new Set(['invalid-email', 'weak-password'])

/**
 * Step-level error block. Always mounted inside the form (data-visible
 * toggles it) with role="status" — polite on purpose: the focus move to the
 * first invalid input is the primary announcement; an assertive alert would
 * talk over it. `error.detail` is dev-facing and never rendered.
 *
 * rate-limited errors with retryAfterSec re-render a live countdown; when it
 * reaches zero the generic no-countdown phrasing takes over.
 */
export function Alert({ error, copy }: AlertProps) {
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
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [expiresAt])

  let message: string | null = null
  if (error && !FIELD_OWNED_CODES.has(error.code)) {
    if (error.code === 'rate-limited') {
      const remaining = expiresAt === null ? 0 : Math.ceil((expiresAt - now) / 1000)
      message = copy.errors['rate-limited'](remaining > 0 ? remaining : undefined)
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
