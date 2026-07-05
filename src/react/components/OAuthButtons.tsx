import type { AuthCopy } from '../../core'
import type { OAuthProvider } from '../AuthFlow'

export interface OAuthButtonsProps {
  providers: OAuthProvider[]
  copy: Pick<AuthCopy, 'lastUsed'>
  /** Provider id stored in localStorage['auth:last-method'], if any. */
  lastMethod?: string | null
  onSelect: (providerId: string) => void
}

/**
 * Host-owned OAuth: the template renders the buttons (email step only) and
 * reports clicks — redirects/popups belong to the host via onOAuth. The
 * provider matching the last-used method gets a "Last used" badge
 * (Vercel pattern; the value is written by AuthFlow on click/success).
 */
export function OAuthButtons({ providers, copy, lastMethod, onSelect }: OAuthButtonsProps) {
  return (
    <>
      {providers.map((provider) => (
        <button
          key={provider.id}
          type="button"
          className="auth-button"
          data-variant="secondary"
          onClick={() => onSelect(provider.id)}
        >
          {/* Wrapper makes icon+label a shrinkable flex item so the badge
              gets in-flow space instead of overlaying the centered label. */}
          <span className="auth-button-label">
            {provider.icon}
            {provider.label}
          </span>
          {lastMethod === provider.id && (
            <span className="auth-badge">{copy.lastUsed}</span>
          )}
        </button>
      ))}
    </>
  )
}
