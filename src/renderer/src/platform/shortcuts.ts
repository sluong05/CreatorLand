/**
 * Keyboard shortcut definitions and matching.
 *
 * Shortcuts are data (`ShortcutMap`: command id -> key combo) so they can be
 * customized and persisted. A combo is written like "Mod+Shift+Z", where Mod is
 * Cmd on macOS and Ctrl elsewhere. Shortcuts are ignored while the user is
 * typing in a text/number field (except ones marked `global`).
 */
export type CommandId =
  | 'undo'
  | 'redo'
  | 'save'
  | 'copy'
  | 'paste'
  | 'cut'
  | 'duplicate'
  | 'split'
  | 'delete'
  | 'rippleDelete'
  | 'selectAll'
  | 'export'
  | 'playPause'
  | 'frameBack'
  | 'frameForward'
  | 'jumpStart'
  | 'jumpEnd'
  | 'addMarker'
  | 'zoomIn'
  | 'zoomOut'
  | 'import'

export type ShortcutMap = Record<CommandId, string[]>

export const DEFAULT_SHORTCUTS: ShortcutMap = {
  undo: ['Mod+Z'],
  redo: ['Mod+Shift+Z', 'Mod+Y'],
  save: ['Mod+S'],
  copy: ['Mod+C'],
  paste: ['Mod+V'],
  cut: ['Mod+X'],
  duplicate: ['Mod+D'],
  split: ['Mod+B'],
  delete: ['Delete', 'Backspace'],
  rippleDelete: ['Shift+Delete', 'Shift+Backspace'],
  selectAll: ['Mod+A'],
  export: ['Mod+E'],
  playPause: ['Space'],
  frameBack: ['ArrowLeft'],
  frameForward: ['ArrowRight'],
  jumpStart: ['Home'],
  jumpEnd: ['End'],
  addMarker: ['M'],
  zoomIn: ['Mod+='],
  zoomOut: ['Mod+-'],
  import: ['Mod+I']
}

/** Commands that still fire while a text field is focused. */
const GLOBAL_COMMANDS: ReadonlySet<CommandId> = new Set(['save', 'export'])

const STORAGE_KEY = 'creatorland.shortcuts.v1'

export function loadShortcuts(): ShortcutMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) return { ...DEFAULT_SHORTCUTS, ...(JSON.parse(raw) as Partial<ShortcutMap>) }
  } catch {
    /* ignore */
  }
  return DEFAULT_SHORTCUTS
}

export function saveShortcuts(map: ShortcutMap): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(map))
}

/** Combos bound to more than one command. */
export function findConflicts(map: ShortcutMap): Record<string, CommandId[]> {
  const byCombo: Record<string, CommandId[]> = {}
  for (const [cmd, combos] of Object.entries(map) as [CommandId, string[]][])
    for (const c of combos) (byCombo[normalizeCombo(c)] ??= []).push(cmd)
  return Object.fromEntries(Object.entries(byCombo).filter(([, cmds]) => cmds.length > 1))
}

export const isMac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform)

export function normalizeCombo(combo: string): string {
  const parts = combo.split('+').map((p) => p.trim())
  const key = parts.pop()!.toLowerCase()
  const mods = new Set(parts.map((m) => m.toLowerCase()))
  return [mods.has('mod') ? 'mod' : '', mods.has('alt') ? 'alt' : '', mods.has('shift') ? 'shift' : '', key]
    .filter(Boolean)
    .join('+')
}

/** Canonical combo string for a KeyboardEvent, e.g. "mod+shift+z". */
export function eventCombo(e: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>, mac = isMac): string {
  const mod = mac ? e.metaKey : e.ctrlKey
  let key = e.key
  if (e.code === 'Space' || key === ' ') key = 'space'
  else if (key.length === 1) key = key.toLowerCase()
  if (e.code?.startsWith('Key') && e.code.length === 4) key = e.code.slice(3).toLowerCase()
  if (key === '+') key = '='
  return [mod ? 'mod' : '', e.altKey ? 'alt' : '', e.shiftKey ? 'shift' : '', key.toLowerCase()].filter(Boolean).join('+')
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  if (target instanceof HTMLTextAreaElement) return true
  if (target instanceof HTMLSelectElement) return true
  if (target instanceof HTMLInputElement) {
    return !['checkbox', 'radio', 'range', 'button', 'color', 'file'].includes(target.type)
  }
  return false
}

export function matchCommand(map: ShortcutMap, combo: string, editing: boolean): CommandId | null {
  for (const [cmd, combos] of Object.entries(map) as [CommandId, string[]][]) {
    if (editing && !GLOBAL_COMMANDS.has(cmd)) continue
    if (combos.some((c) => normalizeCombo(c) === combo)) return cmd
  }
  return null
}

/** Display form, e.g. "⌘⇧Z". */
export function formatCombo(combo: string, mac = isMac): string {
  const parts = combo.split('+')
  const key = parts.pop()!
  const sym = (m: string) =>
    mac ? ({ Mod: '⌘', Shift: '⇧', Alt: '⌥' } as Record<string, string>)[m] ?? m : ({ Mod: 'Ctrl+', Shift: 'Shift+', Alt: 'Alt+' } as Record<string, string>)[m] ?? m
  const keyName = ({ ArrowLeft: '←', ArrowRight: '→', Delete: '⌫', Backspace: '⌫', Space: 'Space' } as Record<string, string>)[key] ?? key
  return parts.map(sym).join('') + keyName
}
