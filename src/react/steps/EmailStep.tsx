import { useEffect, useRef, useState } from 'react'
import { isValidEmailSyntax, suggestEmailCorrection } from '../../core'
import type { AuthCopy, AuthFlow, AuthFlowState } from '../../core'
import { OAuthButtons } from '../components/OAuthButtons'
import { SubmitButton } from '../components/SubmitButton'
import { TextField } from '../components/TextField'
// type-only: erased at runtime, so the AuthFlow ↔ steps cycle is safe
import type { OAuthProvider } from '../AuthFlow'

export interface EmailStepProps {
  state: AuthFlowState
  flow: AuthFlow
  copy: AuthCopy
  /** Heading override (AuthFlowProps.title). */
  title?: string
  autofocusEmail?: boolean
  oauthProviders?: OAuthProvider[]
  /** Provider id from localStorage['auth:last-method'] for the badge. */
  lastMethod?: string | null
  onOAuth?: (providerId: string) => void
}

/**
 * Step 1: the single email input (identifier-first). Validation follows
 * reward-early-punish-late:
 * - pristine field: no validation while typing
 * - blur of a non-empty invalid value: show the format error and switch to
 *   live revalidation, clearing the error the keystroke it's fixed
 * - empty-required error only on submit (surfaced by the machine as
 *   invalid-email + detail 'empty')
 * Typo suggestions run on blur/submit only — never per keystroke.
 */
export function EmailStep({
  state,
  flow,
  copy,
  title,
  autofocusEmail = true,
  oauthProviders,
  lastMethod,
  onOAuth,
}: EmailStepProps) {
  const [value, setValue] = useState(() => state.email)
  const [localError, setLocalError] = useState<string | null>(null)
  const [liveValidate, setLiveValidate] = useState(false)
  const [suggestion, setSuggestion] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  // Machine-reported errors for this field: empty vs malformed get distinct
  // copy via error.detail (detail itself is never rendered).
  const machineError =
    state.error?.code === 'invalid-email'
      ? state.error.detail === 'empty'
        ? copy.errors['invalid-email-empty']
        : copy.errors['invalid-email']
      : null
  const fieldError = localError ?? machineError

  // "On submit" half of the suggestion trigger: lookup going pending means a
  // syntactically valid address was submitted — a typo like gmial.com is
  // valid syntax, so this is the moment to offer the correction.
  useEffect(() => {
    if (state.pending) {
      setSuggestion(suggestEmailCorrection(inputRef.current?.value ?? ''))
    }
  }, [state.pending])

  const handleChange = (next: string) => {
    setValue(next)
    setSuggestion(null)
    // A machine-reported format error (Enter-key submit, no blur yet) hands
    // off to the same live revalidation as the blur path — clearing it
    // outright would return a still-invalid field to pristine. The 'empty'
    // variant stays punish-late: the first character clears it silently.
    const clearingSyntaxError =
      state.error?.code === 'invalid-email' && state.error.detail === 'syntax'
    if (state.error) flow.clearError()
    if (liveValidate || clearingSyntaxError) {
      if (next === '' || isValidEmailSyntax(next)) {
        setLocalError(null)
        setLiveValidate(false) // valid again — wait for the next blur
      } else {
        setLocalError(copy.errors['invalid-email'])
        setLiveValidate(true) // keep revalidating per keystroke until fixed
      }
    }
  }

  const handleBlur = () => {
    if (value !== '' && !isValidEmailSyntax(value)) {
      setLocalError(copy.errors['invalid-email'])
      setLiveValidate(true)
    }
    setSuggestion(suggestEmailCorrection(value))
  }

  const applySuggestion = () => {
    if (suggestion === null) return
    setValue(suggestion)
    setSuggestion(null)
    setLocalError(null)
    setLiveValidate(false)
    if (state.error) flow.clearError()
    inputRef.current?.focus() // never auto-submit a correction
  }

  const dismissSuggestion = () => {
    setSuggestion(null)
    inputRef.current?.focus()
  }

  return (
    <div className="auth-step" data-step="email">
      <h1 className="auth-title" tabIndex={-1}>
        {title ?? copy.emailHeading}
      </h1>
      {oauthProviders && oauthProviders.length > 0 && (
        <>
          <OAuthButtons
            providers={oauthProviders}
            copy={copy}
            lastMethod={lastMethod}
            onSelect={(id) => onOAuth?.(id)}
          />
          <div className="auth-divider">{copy.orDivider}</div>
        </>
      )}
      <TextField
        ref={inputRef}
        label={copy.emailLabel}
        placeholder={copy.emailPlaceholder}
        error={fieldError}
        type="email"
        name="email"
        id="auth-email"
        autoComplete="username webauthn"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="go"
        required
        autoFocus={autofocusEmail}
        data-autofocus=""
        value={value}
        onChange={(event) => handleChange(event.currentTarget.value)}
        onBlur={handleBlur}
      />
      <div className="auth-suggestion" role="status" data-visible={suggestion ? '' : undefined}>
        {suggestion !== null && (
          <>
            <button type="button" className="auth-link" onClick={applySuggestion}>
              {copy.suggestion(suggestion)}
            </button>
            <button
              type="button"
              className="auth-link"
              aria-label={copy.dismissSuggestion}
              onClick={dismissSuggestion}
            >
              <span aria-hidden="true">×</span>
            </button>
          </>
        )}
      </div>
      <SubmitButton label={copy.continue} pending={state.pending} />
    </div>
  )
}
