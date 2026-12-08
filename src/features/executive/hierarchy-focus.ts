import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
export type HierarchyHistory = { executiveFocus?: string; organisation?: string; business?: string; organisationFocus?: string; businessFocus?: string }
export function hierarchyHistory(): HierarchyHistory {
  const value: unknown = window.history.state
  return value && typeof value === 'object' ? value as HierarchyHistory : {}
}
export function useHierarchyFocus(ready: boolean, location: string, headingRef: RefObject<HTMLElement | null>) {
  const focused = useRef('')
  useEffect(() => {
    if (!ready || focused.current === location) return
    focused.current = location
    const state = hierarchyHistory(), key = state.executiveFocus
    const target = key ? document.querySelector<HTMLElement>(`[data-executive-focus="${CSS.escape(key)}"]`) : null
    for (let parent = target?.parentElement; parent; parent = parent.parentElement) if (parent instanceof HTMLDetailsElement) parent.open = true
    if (target && target.getClientRects().length) target.focus()
    else headingRef.current?.focus()
    if (key) { const { executiveFocus: _focus, ...rest } = state; window.history.replaceState(rest, '', window.location.href) }
  }, [ready, location, headingRef])
}
