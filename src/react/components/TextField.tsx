import { useId } from 'react'
import type * as React from 'react'

export interface TextFieldProps
  extends Omit<React.ComponentProps<'input'>, 'className' | 'children'> {
  label: string
  /** Field-level error message; presence drives aria-invalid + error node. */
  error?: string | null
  hint?: string
  /** Rendered inside .auth-input-wrap after the input (e.g. show/hide toggle). */
  suffix?: React.ReactNode
  /** Extra id(s) appended to aria-describedby, after error and hint ids. */
  describedByExtra?: string
  /** Marks the step's focus target for AuthFlow's stepFocus='input' mode. */
  'data-autofocus'?: string
}

/**
 * Labelled input with spec-exact ARIA wiring:
 * - visible <label> above the input (never placeholder-as-label)
 * - aria-describedby = [error id (when error), hint id (when hint),
 *   describedByExtra] in that order, so the error announces first
 * - aria-invalid present only while a real error exists — the attribute is
 *   REMOVED when fixed (never "false"), and never set on pristine fields
 * - error/hint nodes stay in the DOM permanently (data-visible toggles
 *   visibility); no role="alert" on field errors — the aria-describedby
 *   association is the announcement mechanism
 *
 * `id` may be supplied for credential inputs that need stable ids
 * (auth-email, auth-password, …); generated ids are only a fallback.
 */
export function TextField({
  label,
  error,
  hint,
  suffix,
  describedByExtra,
  id,
  'aria-invalid': ariaInvalidProp,
  ...inputProps
}: TextFieldProps) {
  const reactId = useId()
  const inputId = id ?? `${reactId}-input`
  const errorId = `${reactId}-error`
  const hintId = `${reactId}-hint`

  const describedBy =
    [error ? errorId : null, hint ? hintId : null, describedByExtra ?? null]
      .filter(Boolean)
      .join(' ') || undefined

  const invalid =
    error != null || ariaInvalidProp === true || ariaInvalidProp === 'true'

  return (
    <div className="auth-field">
      <label className="auth-label" htmlFor={inputId}>
        {label}
      </label>
      <div className="auth-input-wrap">
        <input
          {...inputProps}
          id={inputId}
          className="auth-input"
          aria-describedby={describedBy}
          aria-invalid={invalid ? true : undefined}
        />
        {suffix}
      </div>
      <p className="auth-field-error" id={errorId} data-visible={error ? '' : undefined}>
        {error}
      </p>
      <p className="auth-hint" id={hintId} data-visible={hint ? '' : undefined}>
        {hint}
      </p>
    </div>
  )
}
