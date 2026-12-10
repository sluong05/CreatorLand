/**
 * F6 / ⇧F6 move keyboard focus between the editor's panels (PR-021):
 * Library → Preview → Properties → Timeline, wrapping around. Each panel is a
 * labelled `<section class="panel">` landmark; focus goes to the panel's first
 * focusable control (or the panel itself when it has none). Hidden panels are
 * skipped.
 */
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

function visible(el: HTMLElement): boolean {
  const r = el.getBoundingClientRect()
  return r.width > 0 && r.height > 0
}

/** The editor panels in focus order (DOM order is Library, Preview, Properties, Timeline). */
export function editorPanels(root: ParentNode = document): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('section.panel[aria-label]')].filter(visible)
}

/** Move focus to the next (dir 1) or previous (dir -1) panel; returns the panel's label. */
export function cyclePanelFocus(dir: 1 | -1): string | null {
  const panels = editorPanels()
  if (!panels.length) return null
  const active = document.activeElement
  const cur = panels.findIndex((p) => active instanceof Node && p.contains(active))
  const next = panels[cur < 0 ? (dir === 1 ? 0 : panels.length - 1) : (cur + dir + panels.length) % panels.length]
  const target = [...next.querySelectorAll<HTMLElement>(FOCUSABLE)].find(visible)
  if (target) target.focus()
  else {
    if (!next.hasAttribute('tabindex')) next.tabIndex = -1
    next.focus()
  }
  return next.getAttribute('aria-label')
}
