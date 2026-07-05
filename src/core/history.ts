/**
 * Opt-in browser-history binding — the only core file allowed to touch the
 * DOM, and it no-ops safely when `window` is undefined (SSR, tests, workers).
 *
 * Default OFF: host routers (Next.js, React Router) usually own history.
 * When bound:
 * - each FORWARD step pushes one state-only history entry (no URL/hash change);
 * - Back (popstate) maps to editEmail() / back() as appropriate;
 * - the returned function unbinds everything.
 *
 * UI-driven backward navigation (email pill, back links) deliberately does
 * not rewind history — doing so would re-fire popstate and loop. It leaves a
 * stale forward entry behind, which the popstate depth check renders inert.
 */
import type { AuthFlow, StepId } from './types'

const STEP_KEY = 'authFlowStep'
const DEPTH_KEY = 'authFlowDepth'

export function bindHistory(flow: AuthFlow): () => void {
  if (typeof window === 'undefined' || typeof window.history === 'undefined') {
    return () => {}
  }

  let lastStep: StepId = flow.getState().step
  let depth = 0

  // Stamp the current entry so returning to it via Back is recognizable.
  const base =
    typeof window.history.state === 'object' && window.history.state !== null
      ? (window.history.state as Record<string, unknown>)
      : {}
  window.history.replaceState({ ...base, [STEP_KEY]: lastStep, [DEPTH_KEY]: depth }, '')

  const unsubscribe = flow.subscribe((s) => {
    if (s.step === lastStep) return
    lastStep = s.step
    if (s.direction === 1) {
      depth += 1
      window.history.pushState({ [STEP_KEY]: s.step, [DEPTH_KEY]: depth }, '')
    }
  })

  const onPopState = (event: PopStateEvent) => {
    const entry =
      typeof event.state === 'object' && event.state !== null
        ? (event.state as Record<string, unknown>)
        : {}
    const target = entry[STEP_KEY]
    const entryDepth = typeof entry[DEPTH_KEY] === 'number' ? entry[DEPTH_KEY] : 0
    const backward = entryDepth < depth
    depth = entryDepth // always track the real history pointer

    // Forward pops are ignored: the machine cannot re-enter a step without
    // redoing the adapter call that led there. Entries we didn't stamp
    // (before bind) are also ignored.
    if (!backward || typeof target !== 'string') return

    const current = flow.getState().step
    if (current === 'success' || target === current) return
    if (target === 'signIn' && (current === 'forgotPassword' || current === 'resetSent')) {
      flow.back()
    } else {
      // Everything else rewinds to the email step (aborts in-flight calls,
      // keeps the typed email). The resulting backward emit doesn't touch
      // history (see subscribe above), so this cannot loop.
      flow.editEmail()
    }
  }
  window.addEventListener('popstate', onPopState)

  return () => {
    unsubscribe()
    window.removeEventListener('popstate', onPopState)
  }
}
