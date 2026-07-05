import { useId, useState } from 'react'
import type * as React from 'react'
import type { AuthCopy } from '../../core'
import { TextField } from './TextField'
import type { TextFieldProps } from './TextField'

export interface PasswordFieldProps extends Omit<TextFieldProps, 'type' | 'suffix'> {
  copy: Pick<AuthCopy, 'showPassword' | 'hidePassword' | 'capsLockOn'>
}

const EyeIcon = (
  // eye (password hidden → "show" affordance)
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
)

const EyeOffIcon = (
  // eye-off (password visible → "hide" affordance)
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c6.5 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
    <path d="M6.61 6.61A13.53 13.53 0 0 0 2 12s3.5 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
    <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
    <line x1="2" y1="2" x2="22" y2="22" />
  </svg>
)

/**
 * TextField specialized for passwords:
 * - show/hide toggles `type` on the SAME input node (password ↔ text,
 *   default masked); value, focus, caret, and autocomplete are untouched;
 *   no auto-re-mask timer
 * - caps-lock detection via getModifierState('CapsLock') on BOTH keydown and
 *   keyup (keyup catches the CapsLock key itself); shown as a hint inside a
 *   polite live container wired into aria-describedby — never a blocker
 */
export function PasswordField({
  copy,
  describedByExtra,
  onKeyDown,
  onKeyUp,
  onBlur,
  ...props
}: PasswordFieldProps) {
  const [revealed, setRevealed] = useState(false)
  const [capsLock, setCapsLock] = useState(false)
  const capsId = useId()

  const syncCapsLock = (event: React.KeyboardEvent<HTMLInputElement>) => {
    // getModifierState can be absent on synthetic events in test environments.
    setCapsLock(
      typeof event.getModifierState === 'function' &&
        event.getModifierState('CapsLock'),
    )
  }

  return (
    <>
      <TextField
        {...props}
        type={revealed ? 'text' : 'password'}
        describedByExtra={[capsId, describedByExtra].filter(Boolean).join(' ')}
        onKeyDown={(event) => {
          syncCapsLock(event)
          onKeyDown?.(event)
        }}
        onKeyUp={(event) => {
          syncCapsLock(event)
          onKeyUp?.(event)
        }}
        onBlur={(event) => {
          // Caps state is unknowable without key events once focus leaves.
          setCapsLock(false)
          onBlur?.(event)
        }}
        suffix={
          <button
            type="button"
            className="auth-suffix-button"
            aria-pressed={revealed}
            aria-label={revealed ? copy.hidePassword : copy.showPassword}
            // Prevent the mousedown default (focus moves to the button):
            // the input keeps focus and caret, and no blur fires — a blur
            // here would prematurely "punish" the sign-up rule list.
            // Keyboard activation (Tab + Enter) is unaffected.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setRevealed((v) => !v)}
          >
            {revealed ? EyeOffIcon : EyeIcon}
          </button>
        }
      />
      <div aria-live="polite">
        <p className="auth-capslock" id={capsId} data-visible={capsLock ? '' : undefined}>
          {capsLock ? copy.capsLockOn : null}
        </p>
      </div>
    </>
  )
}
