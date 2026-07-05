import { useEffect, useRef, useState } from 'react'
import type * as React from 'react'

export interface StepTransitionProps {
  /** Identity of the current panel; changing it triggers a transition. */
  stepKey: string
  /** Last navigation direction: 1 = forward (slide left), -1 = back. */
  direction: 1 | -1
  /**
   * Fired once per step change, after the new panel is committed and the
   * transition has started (or immediately on the instant path). Drives
   * focus management in AuthFlow. Not fired for the initial mount.
   */
  onSettled?: () => void
  children: React.ReactNode
}

interface ExitingPanel {
  key: string
  node: React.ReactNode
  direction: 1 | -1
}

/** Matches the incoming-panel duration (--auth-duration-in). */
const TRANSITION_MS = 250

/**
 * Motion is strictly opt-in: no matchMedia (jsdom, old browsers) or a
 * reduced-motion preference both mean an instant swap.
 */
function prefersMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: no-preference)').matches
  )
}

/**
 * Directional slide+fade between step panels. The component owns structure
 * and timing; auth.css owns the actual keyframes, keyed off
 * .auth-transition-panel[data-entering] / [data-exiting] (attribute VALUE is
 * the direction, "1" or "-1", so CSS can mirror the slide for back
 * navigation) — all of it inside @media (prefers-reduced-motion:
 * no-preference), per the motion-opt-in invariant.
 *
 * During a transition the outgoing panel is kept mounted, absolutely
 * positioned (inline — structural, not themable) and inert, while the
 * container height animates from the old panel's height to the new one's.
 */
export function StepTransition({ stepKey, direction, onSettled, children }: StepTransitionProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const currentPanelRef = useRef<HTMLDivElement>(null)
  const exitingPanelRef = useRef<HTMLDivElement>(null)
  const lastChildrenRef = useRef(children)
  const onSettledRef = useRef(onSettled)
  onSettledRef.current = onSettled

  const [displayedKey, setDisplayedKey] = useState(stepKey)
  const [exiting, setExiting] = useState<ExitingPanel | null>(null)

  // Render-phase derivation (the React "derive state during render" pattern):
  // snapshot the OUTGOING children before this render's children — which
  // already belong to the new step — overwrite them.
  if (stepKey !== displayedKey) {
    setExiting(
      prefersMotion()
        ? { key: displayedKey, node: lastChildrenRef.current, direction }
        : null,
    )
    setDisplayedKey(stepKey)
  }
  lastChildrenRef.current = children

  const isInitialMount = useRef(true)
  useEffect(() => {
    if (isInitialMount.current) {
      isInitialMount.current = false
      return
    }

    const container = containerRef.current
    const entering = currentPanelRef.current
    const exitingEl = exitingPanelRef.current

    if (!exiting || !container || !entering) {
      // Instant path: new panel is already committed; settle immediately.
      onSettledRef.current?.()
      return
    }

    // Animate container height from the outgoing panel's height to the
    // incoming panel's, so the card never jumps.
    const fromHeight = exitingEl ? exitingEl.offsetHeight : entering.offsetHeight
    const toHeight = entering.offsetHeight
    container.style.overflow = 'hidden'
    container.style.transition = 'none'
    container.style.height = `${fromHeight}px`
    void container.offsetHeight // flush so the height change below animates
    container.style.transition =
      'height var(--auth-duration-in, 250ms) var(--auth-ease-out, cubic-bezier(0.2, 0, 0, 1))'
    container.style.height = `${toHeight}px`

    // Settle focus once the transition is underway (rAF), not after it ends —
    // making the user wait 250ms before they can type would tax every step.
    const raf =
      typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame
        : (cb: () => void) => window.setTimeout(cb, 16)
    raf(() => onSettledRef.current?.())

    const timer = window.setTimeout(() => {
      container.style.overflow = ''
      container.style.transition = ''
      container.style.height = ''
      setExiting(null)
    }, TRANSITION_MS)
    return () => window.clearTimeout(timer)
    // displayedKey is the one true "a swap was committed" signal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayedKey])

  return (
    <div className="auth-transition" ref={containerRef} style={{ position: 'relative' }}>
      {exiting && (
        <div
          ref={exitingPanelRef}
          className="auth-transition-panel"
          data-exiting={exiting.direction}
          aria-hidden="true"
          inert
          // Absolute positioning is what lets the incoming panel take over
          // the layout while the old one fades out in place.
          style={{ position: 'absolute', top: 0, left: 0, width: '100%' }}
        >
          {exiting.node}
        </div>
      )}
      <div
        key={displayedKey}
        ref={currentPanelRef}
        className="auth-transition-panel"
        data-entering={exiting ? exiting.direction : undefined}
      >
        {children}
      </div>
    </div>
  )
}
