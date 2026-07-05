import { useMemo, useState, useSyncExternalStore } from 'react'
import { createAuthFlow, mergeCopy } from '../core'
import type { AuthCopy, AuthFlow, AuthFlowConfig, AuthFlowState, PasswordPolicy } from '../core'

export interface UseAuthFlowResult {
  state: AuthFlowState
  flow: AuthFlow
  copy: AuthCopy
  policy: PasswordPolicy
}

/**
 * Creates the auth flow machine ONCE (lazy initializer) and subscribes React
 * to its snapshots. Config identity changes after mount — including a new
 * adapter object — are ignored by design: an auth conversation in progress
 * must not be reset because a parent re-rendered with a fresh inline object.
 * Remount with a React `key` to genuinely restart the flow.
 *
 * `copy` is the exception: it is re-merged when `config.copy` changes so
 * live i18n switches re-render strings without touching machine state.
 */
export function useAuthFlow(config: AuthFlowConfig): UseAuthFlowResult {
  const [flow] = useState(() => createAuthFlow(config))
  const state = useSyncExternalStore(flow.subscribe, flow.getState, flow.getState)
  const copy = useMemo(() => mergeCopy(config.copy), [config.copy])
  return { state, flow, copy, policy: flow.policy }
}
