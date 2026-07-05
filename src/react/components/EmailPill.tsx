import type { AuthCopy } from '../../core'

export interface EmailPillProps {
  email: string
  copy: Pick<AuthCopy, 'editEmail'>
  onEdit: () => void
}

/**
 * The entered email as a read-only pill that IS the change affordance
 * (Google's account-pill pattern) — clicking returns to the email step with
 * the value preserved. Ellipsis truncation is handled by .auth-email-pill;
 * the aria-label keeps the full address plus the action for SR users.
 */
export function EmailPill({ email, copy, onEdit }: EmailPillProps) {
  return (
    <button
      type="button"
      className="auth-email-pill"
      aria-label={copy.editEmail(email)}
      onClick={onEdit}
    >
      {/* The span owns ellipsis truncation (see .auth-email-pill > span) so
          the pill itself needs no overflow:hidden — which would clip the
          ::after hit-area extension and the chevron on long addresses. */}
      <span>{email}</span>
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="m6 9 6 6 6-6" />
      </svg>
    </button>
  )
}
