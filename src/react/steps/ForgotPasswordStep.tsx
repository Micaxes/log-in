import type { AuthCopy, AuthFlow, AuthFlowState } from '../../core'
import { SubmitButton } from '../components/SubmitButton'

export interface ForgotPasswordStepProps {
  state: AuthFlowState
  flow: AuthFlow
  copy: AuthCopy
}

/**
 * Confirm sending a reset link. The email was already collected — reset
 * never re-asks for it. Submitting dispatches flow.requestReset() via the
 * shared form.
 */
export function ForgotPasswordStep({ state, flow, copy }: ForgotPasswordStepProps) {
  return (
    <div className="auth-step" data-step="forgotPassword">
      <h2 className="auth-title" tabIndex={-1}>
        {copy.forgotHeading}
      </h2>
      <p className="auth-context">{copy.forgotContext(state.email)}</p>
      <SubmitButton label={copy.sendReset} pending={state.pending} />
      <div className="auth-row">
        <button type="button" className="auth-link" onClick={() => flow.back()}>
          {copy.backToSignIn}
        </button>
      </div>
    </div>
  )
}

export interface ResetSentStepProps {
  state: AuthFlowState
  flow: AuthFlow
  copy: AuthCopy
}

/**
 * Reset request acknowledged. resetSentContext is existence-neutral by
 * contract ("If an account exists for …") — it must never confirm the
 * account is real.
 */
export function ResetSentStep({ state, flow, copy }: ResetSentStepProps) {
  return (
    <div className="auth-step" data-step="resetSent">
      <h2 className="auth-title" tabIndex={-1}>
        {copy.resetSentHeading}
      </h2>
      <p className="auth-context">{copy.resetSentContext(state.email)}</p>
      <div className="auth-row">
        <button type="button" className="auth-link" onClick={() => flow.back()}>
          {copy.backToSignIn}
        </button>
      </div>
    </div>
  )
}
