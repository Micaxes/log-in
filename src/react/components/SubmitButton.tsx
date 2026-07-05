export interface SubmitButtonProps {
  label: string
  pending?: boolean
}

/**
 * The one submit button per step. NEVER gets the `disabled` attribute —
 * disabling drops focus and strands keyboard/screen-reader users. Double
 * submits are prevented by a JS click guard here plus the machine's
 * re-entrancy guard.
 *
 * While pending the button keeps fixed dimensions: the label stays in the
 * layout with visibility:hidden and the spinner is absolutely centered over
 * it (auth.css). State is announced by swapping aria-label to "<label>…" —
 * aria-busy is deliberately not used (inconsistently conveyed by SRs).
 * Spinner motion is gated behind prefers-reduced-motion in auth.css; the
 * static glyph is the reduced-motion fallback.
 */
export function SubmitButton({ label, pending = false }: SubmitButtonProps) {
  return (
    <button
      type="submit"
      className="auth-button"
      data-variant="primary"
      data-pending={pending ? '' : undefined}
      aria-label={pending ? `${label}…` : undefined}
      onClick={pending ? (event) => event.preventDefault() : undefined}
    >
      <span style={pending ? { visibility: 'hidden' } : undefined}>{label}</span>
      {pending && (
        <span className="auth-spinner" aria-hidden="true">
          …
        </span>
      )}
    </button>
  )
}
