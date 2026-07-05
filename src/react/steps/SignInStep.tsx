import { useId, useState } from 'react'
import type { AuthCopy, AuthFlow, AuthFlowState } from '../../core'
import { EmailPill } from '../components/EmailPill'
import { PasswordField } from '../components/PasswordField'
import { SubmitButton } from '../components/SubmitButton'

export interface SignInStepProps {
  state: AuthFlowState
  flow: AuthFlow
  copy: AuthCopy
  /**
   * Password pre-captured by AuthFlow's hidden current-password input on the
   * email step — if a manager filled both fields on page load, this step
   * appears pre-filled.
   */
  initialPassword?: string
}

/**
 * Existing account with a password. The invalid-credentials message renders
 * in the step-level Alert (existence-neutral, generic on purpose) while the
 * password input carries aria-invalid — removed again the moment the user
 * edits (clearError).
 */
export function SignInStep({ state, flow, copy, initialPassword }: SignInStepProps) {
  const [password, setPassword] = useState(() => initialPassword ?? '')
  const contextId = useId()

  const credentialsError = state.error?.code === 'invalid-credentials'

  return (
    <div className="auth-step" data-step="signIn">
      <h2 className="auth-title" tabIndex={-1}>
        {copy.signInHeading}
      </h2>
      <EmailPill email={state.email} copy={copy} onEdit={() => flow.editEmail()} />
      <p className="auth-context" id={contextId}>
        {copy.signInContext(state.email)}
      </p>
      <PasswordField
        copy={copy}
        label={copy.passwordLabel}
        name="password"
        id="auth-password"
        autoComplete="current-password"
        required
        enterKeyHint="go"
        data-autofocus=""
        value={password}
        aria-invalid={credentialsError ? true : undefined}
        describedByExtra={contextId}
        onChange={(event) => {
          setPassword(event.currentTarget.value)
          if (state.error) flow.clearError()
        }}
      />
      <div className="auth-row">
        <button type="button" className="auth-link" onClick={() => flow.goToForgotPassword()}>
          {copy.forgotPassword}
        </button>
      </div>
      <SubmitButton label={copy.signIn} pending={state.pending} />
    </div>
  )
}
