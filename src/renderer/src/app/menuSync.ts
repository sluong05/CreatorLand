/**
 * KB-039: keeps the native menu in step with the editor. Sends the menu each
 * command's current shortcut (shared/menuState.ts decides which ones become
 * registered accelerators) and the state of the toggles shown as checkmarks.
 * Also guards against a command running twice when both the keyboard handler
 * and the menu accelerator see the same key press.
 */
import { comboToAccelerator, formatMenuHint, isMenuSafeCombo, type MenuState } from '@shared/menuState'
import { editorStore } from '../state/editor'
import { usePreviewSettings } from '../features/preview/previewSettings'
import { api, isDesktop } from '../platform/api'
import { getShortcuts, subscribeShortcuts, type CommandId, type ShortcutMap } from '../platform/shortcuts'

/** Build the state sent to main (pure; exported for tests). */
export function buildMenuState(map: ShortcutMap, checked: Record<string, boolean>): MenuState {
  const accelerators: Record<string, string> = {}
  const hints: Record<string, string> = {}
  for (const [cmd, combos] of Object.entries(map) as [CommandId, string[]][]) {
    const first = combos[0]
    if (!first) continue
    const safe = combos.find(isMenuSafeCombo)
    const acc = safe ? comboToAccelerator(safe) : null
    if (acc) accelerators[cmd] = acc
    else hints[cmd] = formatMenuHint(first)
  }
  return { accelerators, hints, checked }
}

function currentChecked(): Record<string, boolean> {
  const st = editorStore.getState()
  const ps = usePreviewSettings.getState()
  return {
    snapping: st.snapping,
    ripple: st.rippleMode,
    magnet: st.project.settings.mainMagnet === true,
    linkage: st.project.settings.linkage !== false,
    rulers: ps.showRulers === true,
    guides: ps.showGuides !== false,
    safeZones: ps.showSafeAreas,
    scopes: ps.showScopes,
    fps: ps.showFps === true,
    loop: ps.loop === true
  }
}

let lastSent = ''
function push(): void {
  const state = buildMenuState(getShortcuts(), currentChecked())
  const key = JSON.stringify(state)
  if (key === lastSent) return
  lastSent = key
  void api.app.setMenuState(state).catch(() => undefined)
}

let started = false
/** Start syncing (App calls this once). */
export function startMenuSync(): void {
  if (started || !isDesktop) return
  started = true
  let raf = 0
  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(() => ((raf = 0), push()))
  }
  subscribeShortcuts(schedule)
  editorStore.subscribe((s, p) => {
    if (s.snapping !== p.snapping || s.rippleMode !== p.rippleMode || s.project.settings !== p.project.settings) schedule()
  })
  usePreviewSettings.subscribe(schedule)
  push()
}

// Double-fire guard: the last command a key press ran.
let lastKey: { cmd: string; at: number } | null = null
export function noteKeyCommand(cmd: string): void {
  lastKey = { cmd, at: performance.now() }
}
/** True when the menu reports a command the keyboard just ran for the same press. */
export function isEchoOfKey(cmd: string): boolean {
  return !!lastKey && lastKey.cmd === cmd && performance.now() - lastKey.at < 250
}
