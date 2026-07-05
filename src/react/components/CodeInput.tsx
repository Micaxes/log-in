import { useEffect, useRef } from 'react'
import type * as React from 'react'

export interface CodeInputProps {
  label: string
  value: string
  onValueChange: (value: string) => void
  /** Wired to the input's aria-describedby (step context line, etc.). */
  describedBy?: string
  /** True while a code error is active; removed (not "false") when fixed. */
  invalid?: boolean
  /** True while the machine has a call in flight (submit or resend). A
   *  6-digit value landing then can't be dispatched — it auto-submits once
   *  the pending window closes instead. */
  pending?: boolean
  inputRef?: React.Ref<HTMLInputElement>
}

/**
 * ONE input for the 6-digit code — never six boxes (six boxes break paste,
 * one-time-code autofill, and screen readers; the segmented look is a CSS
 * concern on .auth-code-input). type="text" + inputMode="numeric", never
 * type="number" (spinners, stripped leading zeros).
 *
 * Input is sanitized to digits and capped at 6 by the sanitizer, NOT by a
 * maxLength attribute — browsers clamp pasted text to maxlength BEFORE the
 * input event fires, so maxLength={6} would truncate "123 456" (the common
 * space-formatted OTP email rendering) to five digits before the sanitizer
 * could strip the space. The component auto-submits the surrounding form
 * once per distinct 6-digit value via requestSubmit() — the machine
 * additionally ignores a resubmission of the last rejected value, so a
 * wrong code is never re-fired.
 */
export function CodeInput({
  label,
  value,
  onValueChange,
  describedBy,
  invalid,
  pending,
  inputRef,
}: CodeInputProps) {
  const lastAutoSubmitted = useRef<string | null>(null)
  const innerRef = useRef<HTMLInputElement | null>(null)

  const setRefs = (el: HTMLInputElement | null) => {
    innerRef.current = el
    if (typeof inputRef === 'function') inputRef(el)
    else if (inputRef) inputRef.current = el
  }

  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const el = event.currentTarget
    const sanitized = el.value.replace(/\D/g, '').slice(0, 6)
    // Sync the DOM node before requestSubmit(): the submit event dispatches
    // synchronously, before React re-renders the controlled value, and the
    // form reader must see the sanitized digits.
    if (el.value !== sanitized) el.value = sanitized
    onValueChange(sanitized)
    // While pending, neither latch nor submit: AuthFlow's pending guard
    // would swallow the dispatch, and a latched-but-never-dispatched value
    // could never auto-submit again. The effect below picks it up.
    if (!pending && sanitized.length === 6 && sanitized !== lastAutoSubmitted.current) {
      lastAutoSubmitted.current = sanitized
      el.form?.requestSubmit?.()
    }
  }

  // Deferred auto-submit: a full code typed/pasted during a pending window
  // (e.g. while a resend request is in flight) fires as soon as pending
  // clears. Values that already auto-submitted stay latched, so a failed
  // submit never re-fires itself here.
  useEffect(() => {
    if (pending) return
    const el = innerRef.current
    if (!el) return
    const sanitized = el.value.replace(/\D/g, '').slice(0, 6)
    if (sanitized.length === 6 && sanitized !== lastAutoSubmitted.current) {
      lastAutoSubmitted.current = sanitized
      el.form?.requestSubmit?.()
    }
  }, [pending])

  return (
    <div className="auth-field">
      <label className="auth-label" htmlFor="auth-code">
        {label}
      </label>
      <input
        ref={setRefs}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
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
