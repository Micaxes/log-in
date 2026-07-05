import { useId, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { assessPassword } from '../../core'
import type { AuthCopy, AuthFlow, AuthFlowConfig, AuthFlowState, PasswordPolicy } from '../../core'
import { EmailPill } from '../components/EmailPill'
import { PasswordField } from '../components/PasswordField'
import { StrengthMeter } from '../components/StrengthMeter'
import { SubmitButton } from '../components/SubmitButton'
import { TextField } from '../components/TextField'

export interface SignUpStepProps {
  state: AuthFlowState
  flow: AuthFlow
  copy: AuthCopy
  policy: PasswordPolicy
  collectName?: boolean
  termsUrl?: string
  privacyUrl?: string
  assessStrength?: AuthFlowConfig['assessStrength']
}

type RuleState = 'neutral' | 'met' | 'unmet'

const RULE_ICONS: Record<RuleState, ReactNode> = {
  neutral: (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="12" cy="12" r="4" />
    </svg>
  ),
  met: (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m4 12 5 5L20 6" />
    </svg>
  ),
  unmet: (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  ),
}

/** Splits copy.termsNotice on its {terms}/{privacy} tokens, inserting links. */
function TermsNotice({ copy, termsUrl, privacyUrl }: { copy: AuthCopy; termsUrl: string; privacyUrl?: string }) {
  return (
    <p className="auth-terms">
      {copy.termsNotice.split(/(\{terms\}|\{privacy\})/).map((part, i) => {
        if (part === '{terms}') {
          return (
            <a key={i} className="auth-link" href={termsUrl} target="_blank" rel="noopener noreferrer">
              {copy.termsLinkText}
            </a>
          )
        }
        if (part === '{privacy}') {
          return privacyUrl ? (
            <a key={i} className="auth-link" href={privacyUrl} target="_blank" rel="noopener noreferrer">
              {copy.privacyLinkText}
            </a>
          ) : (
            <span key={i}>{copy.privacyLinkText}</span>
          )
        }
        return part
      })}
    </p>
  )
}

/**
 * New account → create password. Email + password only (name is opt-in and
 * better deferred to onboarding); never a confirm-password field.
 *
 * Requirement lines are visible BEFORE typing (neutral dot), flip to a check
 * the moment they're met, and turn red only after blur/submit
 * (reward-early-punish-late). The strength meter is advisory — the policy
 * (minLength/maxLength/custom), enforced by the machine, is the only gate.
 */
export function SignUpStep({
  state,
  flow,
  copy,
  policy,
  collectName = false,
  termsUrl,
  privacyUrl,
  assessStrength,
}: SignUpStepProps) {
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [blurredNonEmpty, setBlurredNonEmpty] = useState(false)
  const contextId = useId()
  const rulesId = useId()

  const assessment = useMemo(
    () =>
      assessPassword(
        password,
        policy,
        { email: state.email, name: name || undefined },
        assessStrength,
      ),
    [password, policy, state.email, name, assessStrength],
  )

  // The machine rejects locally (weak-password) before any adapter call;
  // that failed submit is the other "punish" trigger besides blur.
  const submitPunished = state.error?.code === 'weak-password'
  const punished = blurredNonEmpty || submitPunished

  const rules: Array<{ id: string; label: string; met: boolean }> = [
    {
      id: 'min-length',
      label: copy.minLengthRule(policy.minLength),
      met: password.length >= policy.minLength,
    },
    ...(policy.custom ?? []).map((rule) => ({
      id: rule.id,
      label: rule.label,
      met: rule.test(password),
    })),
  ]

  return (
    <div className="auth-step" data-step="signUp">
      <h2 className="auth-title" tabIndex={-1}>
        {copy.signUpHeading}
      </h2>
      <EmailPill email={state.email} copy={copy} onEdit={() => flow.editEmail()} />
      <p className="auth-context" id={contextId}>
        {copy.signUpContext(state.email)}
      </p>
      {collectName && (
        <TextField
          label={copy.nameLabel}
          name="name"
          id="auth-name"
          autoComplete="name"
          autoCapitalize="words"
          spellCheck={false}
          data-autofocus=""
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
        />
      )}
      <PasswordField
        copy={copy}
        label={copy.newPasswordLabel}
        name="new-password"
        id="auth-new-password"
        autoComplete="new-password"
        enterKeyHint="go"
        required
        error={submitPunished ? copy.errors['weak-password'] : null}
        describedByExtra={`${contextId} ${rulesId}`}
        {...(collectName ? {} : { 'data-autofocus': '' })}
        value={password}
        onChange={(event) => {
          setPassword(event.currentTarget.value)
          if (state.error) flow.clearError()
        }}
        onBlur={() => {
          if (password !== '') setBlurredNonEmpty(true)
        }}
      />
      {password !== '' && <StrengthMeter assessment={assessment} copy={copy} />}
      <div id={rulesId}>
        {rules.map((rule) => {
          const ruleState: RuleState = rule.met ? 'met' : punished ? 'unmet' : 'neutral'
          return (
            <p key={rule.id} className="auth-rule" data-state={ruleState}>
              {RULE_ICONS[ruleState]}
              {rule.label}
            </p>
          )
        })}
      </div>
      {termsUrl && <TermsNotice copy={copy} termsUrl={termsUrl} privacyUrl={privacyUrl} />}
      <SubmitButton label={copy.createAccount} pending={state.pending} />
    </div>
  )
}
