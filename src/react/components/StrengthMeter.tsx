import { useEffect, useState } from 'react'
import type { AuthCopy, PasswordAssessment } from '../../core'

export interface StrengthMeterProps {
  assessment: PasswordAssessment
  copy: Pick<AuthCopy, 'strength'>
}

/**
 * 4-segment strength bar + text label. Segments AND the visible label update
 * on every keystroke (they must never contradict each other); only the
 * screen-reader announcement is debounced 500ms, in a separate visually
 * hidden status region, so SRs aren't spammed mid-typing. Filled-segment
 * count + label text carry the meaning; color is reinforcement only
 * (WCAG 1.4.1).
 *
 * The status region mounts empty on purpose: the parent hides the meter
 * while the password is empty, and a live region inserted already containing
 * text is typically not announced — the first debounce tick is a content
 * change, which is. (Score gates nothing — policy is the only submit gate.)
 */
export function StrengthMeter({ assessment, copy }: StrengthMeterProps) {
  const label = copy.strength[assessment.score]
  const [announcedLabel, setAnnouncedLabel] = useState('')

  useEffect(() => {
    if (label === announcedLabel) return
    const timer = window.setTimeout(() => setAnnouncedLabel(label), 500)
    return () => window.clearTimeout(timer)
  }, [label, announcedLabel])

  return (
    <>
      <div className="auth-strength" data-score={assessment.score}>
        <span aria-hidden="true" />
        <span aria-hidden="true" />
        <span aria-hidden="true" />
        <span aria-hidden="true" />
        {/* aria-hidden: the debounced status region below is the SR copy of
            this text — without it screen readers would meet it twice. */}
        <span className="auth-strength-label" aria-hidden="true">
          {label}
        </span>
      </div>
      {/* Sibling of .auth-strength, NOT a child — the segment selector
          .auth-strength > :not(.auth-strength-label) would style it. */}
      <span className="auth-visually-hidden" role="status">
        {announcedLabel}
      </span>
    </>
  )
}
