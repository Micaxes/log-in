import { useRef } from 'react'
import type * as React from 'react'

export interface CodeInputProps {
  label: string
  value: string
  onValueChange: (value: string) => void
  /** Wired to the input's aria-describedby (step context line, etc.). */
  describedBy?: string
  /** True while a code error is active; removed (not "false") when fixed. */
  invalid?: boolean
  inputRef?: React.Ref<HTMLInputElement>
}

/**
 * ONE input for the 6-digit code — never six boxes (six boxes break paste,
 * one-time-code autofill, and screen readers; the segmented look is a CSS
 * concern on .auth-code-input). type="text" + inputMode="numeric", never
 * type="number" (spinners, stripped leading zeros).
 *
 * Input is sanitized to digits (handles paste of "123 456" etc.) and
 * auto-submits the surrounding form once per distinct 6-digit value via
 * requestSubmit() — the machine additionally ignores a resubmission of the
 * last rejected value, so a wrong code is never re-fired.
 */
export function CodeInput({ label, value, onValueChange, describedBy, invalid, inputRef }: CodeInputProps) {
  const lastAutoSubmitted = useRef<string | null>(null)

  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const el = event.currentTarget
    const sanitized = el.value.replace(/\D/g, '').slice(0, 6)
    // Sync the DOM node before requestSubmit(): the submit event dispatches
    // synchronously, before React re-renders the controlled value, and the
    // form reader must see the sanitized digits.
    if (el.value !== sanitized) el.value = sanitized
    onValueChange(sanitized)
    if (sanitized.length === 6 && sanitized !== lastAutoSubmitted.current) {
      lastAutoSubmitted.current = sanitized
      el.form?.requestSubmit?.()
    }
  }

  return (
    <div className="auth-field">
      <label className="auth-label" htmlFor="auth-code">
        {label}
      </label>
      <input
        ref={inputRef}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        maxLength={6}
        name="code"
        id="auth-code"
        className="auth-code-input"
        enterKeyHint="go"
        value={value}
        onChange={handleChange}
        aria-describedby={describedBy}
        aria-invalid={invalid ? true : undefined}
        data-autofocus=""
      />
    </div>
  )
}
