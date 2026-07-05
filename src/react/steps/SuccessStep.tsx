import type { AuthCopy } from '../../core'

export interface SuccessStepProps {
  copy: Pick<AuthCopy, 'successHeading' | 'successContext'>
}

/**
 * Terminal panel. Rendered OUTSIDE the (now removed) form — removing the
 * form on success is the documented SPA signal that lets password managers
 * offer to save the credentials.
 */
export function SuccessStep({ copy }: SuccessStepProps) {
  return (
    <div className="auth-step" data-step="success">
      <span className="auth-success-icon">
        <svg
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m4 12.5 5.5 5.5L20 6.5" />
        </svg>
      </span>
      <h2 className="auth-title" tabIndex={-1}>
        {copy.successHeading}
      </h2>
      <p className="auth-context">{copy.successContext}</p>
    </div>
  )
}
