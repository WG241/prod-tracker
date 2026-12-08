import type { AnchorHTMLAttributes } from 'react'
import { hierarchyHistory } from './hierarchy-focus.ts'
import type { HierarchyHistory } from './hierarchy-focus.ts'
export function HierarchyLink({ href, focusKey, onNavigate, parents, children, ...props }: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & {
  href: string; focusKey: string; onNavigate: (href: string, state?: unknown) => void; parents?: HierarchyHistory
}) {
  return <a {...props} href={href} data-executive-focus={focusKey} onClick={(event) => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    window.history.replaceState({ ...hierarchyHistory(), executiveFocus: focusKey }, '', window.location.href)
    onNavigate(href, parents ?? {})
  }}>{children}</a>
}
