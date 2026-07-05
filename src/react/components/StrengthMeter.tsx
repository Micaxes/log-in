import { useEffect, useState } from 'react'
import type { AuthCopy, PasswordAssessment } from '../../core'

export interface StrengthMeterProps {
  assessment: PasswordAssessment
  copy: Pick<AuthCopy, 'strength'>
}

/**
 * 4-segment strength bar + text label. The segments (fill count via
 * data-score) update on every keystroke; the label — which doubles as the
 * polite status region — is debounced 500ms so screen readers aren't
 * spammed mid-typing. Filled-segment count + label text carry the meaning;
 * color is reinforcement only (WCAG 1.4.1).
 *
 * The parent hides the meter while the password is empty (score gates
 * nothing — policy is the only submit gate).
 */
export function StrengthMeter({ assessment, copy }: StrengthMeterProps) {
  const label = copy.strength[assessment.score]
  const [announcedLabel, setAnnouncedLabel] = useState(label)

  useEffect(() => {
    if (label === announcedLabel) return
    const timer = window.setTimeout(() => setAnnouncedLabel(label), 500)
    return () => window.clearTimeout(timer)
  }, [label, announcedLabel])

  return (
    <div className="auth-strength" data-score={assessment.score}>
      <span aria-hidden="true" />
      <span aria-hidden="true" />
      <span aria-hidden="true" />
      <span aria-hidden="true" />
      <span className="auth-strength-label" role="status">
        {announcedLabel}
      </span>
    </div>
  )
}
