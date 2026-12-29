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
  | 'freezeFrame'
  | 'insertAtPlayhead'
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
  | 'prevEdit'
  | 'nextEdit'
  | 'prevMarker'
  | 'nextMarker'
  | 'secondBack'
  | 'secondForward'
  | 'zoomToFit'
  | 'toggleRipple'
  | 'toggleSnapping'
  | 'deselect'
  | 'shortcutsDialog'
  | 'deleteLeft'
  | 'deleteRight'
  | 'markIn'
  | 'markOut'
  | 'clearRange'
  | 'playRange'
  | 'toggleMagnet'
  | 'toggleLinkage'
  | 'shuttleReverse'
  | 'shuttleStop'
  | 'shuttleForward'
  | 'renameClip'
  | 'separateAudio'
  | 'copyAttributes'
  | 'pasteAttributes'
  | 'applyTransitionToAll'
  | 'removeSilences'
  | 'splitScenes'
  | 'autoAdjust'
  | 'reverseClip'
  | 'toggleLibraryPanel'
  | 'togglePropertiesPanel'
  | 'toggleTimelinePanel'
  | 'resetLayout'
  | 'goToTime'
  | 'toggleSafeZones'
  | 'toggleSkimming'
  | 'toolSelect'
  | 'toolBlade'
  | 'selectLeft'
  | 'selectRight'
  | 'splitAll'
  | 'nudgeLeft'
  | 'nudgeRight'
  | 'nudgeLeftMore'
  | 'nudgeRightMore'
  | 'group'
  | 'ungroup'
  | 'toggleEnabled'
  | 'toggleLink'
  | 'toggleDropMode'
  | 'toggleKeyframe'
  | 'prevKeyframe'
  | 'nextKeyframe'
  | 'fullscreenPreview'
  | 'addBeat'
  | 'snapCutsToBeats'
  | 'toggleAudioScrub'
  | 'recordVoiceover'
  | 'toggleScopes'
  | 'toggleCompare'
  | 'editCover'
  | 'projectVersions'
  | 'importFolder'
  | 'uiZoomIn'
  | 'uiZoomOut'
  | 'uiZoomReset'
  | 'createCompound'
  | 'breakApartCompound'
  | 'openCompound'
  | 'closeCompound'
  | 'bringForward'
  | 'bringToFront'
  | 'sendBackward'
  | 'sendToBack'
  | 'toggleMainTrack'
  | 'resetAllProperties'
  | 'volumeUp'
  | 'volumeDown'
  | 'volumeUpMore'
  | 'volumeDownMore'
  | 'showSpeed'
  | 'showCurveSpeed'
  | 'addMarkerNextColor'
  | 'previewZoomIn'
  | 'previewZoomOut'
  | 'previewZoomFit'
  | 'toggleRulers'
  | 'toggleGuides'
  | 'focusNextPanel'
  | 'focusPrevPanel'
  | 'historyPanel'
  | 'snapshotFrame'
  | 'toggleFpsMeter'
  | 'gettingStarted'
  | 'slideshow'
  | 'autoCut'
  | 'crossfadeAudio'
  | 'syncAudioToVideo'
  | 'record'
  | 'recordScreen'
  | 'recordCamera'
  | 'addColorMatte'
  | 'renderPreview'
  | 'cancelRender'
  | 'toggleLoop'
  | 'upscaleClip'
  | 'removeObject'
  | 'photo3d'
  | 'quickCaptions'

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
  freezeFrame: ['Mod+Shift+F'],
  insertAtPlayhead: [','],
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
  import: ['Mod+I'],
  prevEdit: ['ArrowUp'],
  nextEdit: ['ArrowDown'],
  prevMarker: ['Shift+ArrowUp', 'Alt+Shift+M'],
  nextMarker: ['Shift+ArrowDown', 'Shift+M'],
  secondBack: ['Shift+ArrowLeft'],
  secondForward: ['Shift+ArrowRight'],
  zoomToFit: ['Shift+Z'],
  toggleRipple: ['Mod+Shift+R'],
  toggleSnapping: ['N'],
  deselect: ['Escape', 'Mod+Shift+A'],
  shortcutsDialog: ['Mod+/'],
  deleteLeft: ['Q'],
  deleteRight: ['W'],
  markIn: ['I'],
  markOut: ['O'],
  clearRange: ['Alt+X'],
  playRange: ['Shift+Space'],
  toggleMagnet: ['P'],
  toggleLinkage: ['`', 'Shift+~'],
  shuttleReverse: ['J'],
  shuttleStop: ['K'],
  shuttleForward: ['L'],
  renameClip: ['F2'],
  separateAudio: ['Alt+Shift+S'],
  copyAttributes: ['Mod+Alt+C'],
  pasteAttributes: ['Mod+Alt+V'],
  applyTransitionToAll: [],
  removeSilences: ['Mod+Alt+S'],
  splitScenes: ['Mod+Alt+D'],
  autoAdjust: [],
  reverseClip: ['Alt+Shift+R'],
  toggleLibraryPanel: ['Mod+1'],
  togglePropertiesPanel: ['Mod+2'],
  toggleTimelinePanel: ['Mod+3'],
  resetLayout: [],
  goToTime: ['Mod+J'],
  toggleSafeZones: [],
  toggleSkimming: ['S'],
  toolSelect: ['A'],
  toolBlade: ['B'],
  selectLeft: ['['],
  selectRight: [']'],
  splitAll: ['Mod+Shift+B'],
  nudgeLeft: ['Alt+ArrowLeft'],
  nudgeRight: ['Alt+ArrowRight'],
  nudgeLeftMore: ['Alt+Shift+ArrowLeft'],
  nudgeRightMore: ['Alt+Shift+ArrowRight'],
  group: ['Mod+G'],
  ungroup: ['Mod+Shift+G'],
  toggleEnabled: ['V'],
  toggleLink: ['Mod+L'],
  toggleDropMode: [],
  toggleKeyframe: ['Alt+K'],
  prevKeyframe: ['Alt+['],
  nextKeyframe: ['Alt+]'],
  // ⌘⇧F is Freeze frame (app menu) and ⌃⌘F is the window's own full screen, so the preview gets ⌘⌥F.
  fullscreenPreview: ['Mod+Alt+F'],
  addBeat: ['Shift+B'],
  snapCutsToBeats: [],
  toggleAudioScrub: ['Shift+S'],
  recordVoiceover: ['R'],
  toggleScopes: ['Alt+Shift+W'],
  toggleCompare: ['Alt+B'],
  editCover: [],
  projectVersions: [],
  importFolder: ['Mod+Shift+I'],
  uiZoomIn: ['Mod+Alt+='],
  uiZoomOut: ['Mod+Alt+-'],
  uiZoomReset: ['Mod+Alt+0'],
  createCompound: ['Alt+G'],
  breakApartCompound: ['Alt+Shift+G'],
  openCompound: [],
  closeCompound: [],
  bringForward: ['Mod+]'],
  bringToFront: ['Mod+Alt+]'],
  sendBackward: ['Mod+['],
  sendToBack: ['Mod+Alt+['],
  toggleMainTrack: [],
  resetAllProperties: [],
  volumeUp: ['Mod+Alt+.'],
  volumeDown: ['Mod+Alt+,'],
  volumeUpMore: ['Mod+Alt+Shift+.'],
  volumeDownMore: ['Mod+Alt+Shift+,'],
  showSpeed: ['Mod+R'],
  showCurveSpeed: ['Alt+Shift+B'],
  addMarkerNextColor: ['Alt+M'],
  previewZoomIn: ['Alt+Shift+='],
  previewZoomOut: ['Alt+Shift+-'],
  previewZoomFit: ['Alt+Shift+Z'],
  toggleRulers: ['Mod+Alt+Shift+R'],
  toggleGuides: ['Mod+;'],
  focusNextPanel: ['F6'],
  focusPrevPanel: ['Shift+F6'],
  historyPanel: ['Mod+Alt+Z'],
  snapshotFrame: [],
  toggleFpsMeter: [],
  gettingStarted: [],
  slideshow: [],
  autoCut: [],
  crossfadeAudio: ['Alt+Shift+X'],
  syncAudioToVideo: [],
  record: [],
  recordScreen: [],
  recordCamera: [],
  addColorMatte: [],
  renderPreview: ['Mod+Alt+R'],
  cancelRender: [],
  toggleLoop: ['Mod+Shift+L'],
  upscaleClip: [],
  removeObject: [],
  photo3d: [],
  quickCaptions: ['Mod+P']
}

/** Native-menu items that are not editor commands (shown by name). */
export type MenuOnlyItem = 'New project' | 'Open project' | 'Home' | 'Save as' | 'Settings'

/**
 * Combos the macOS native menu owns (see main/menu.ts). They reach the
 * renderer as menu commands, so they cannot be reassigned to other commands.
 */
export const MENU_RESERVED: Readonly<Record<string, CommandId | MenuOnlyItem>> = {
  'mod+n': 'New project',
  'mod+o': 'Open project',
  'mod+shift+h': 'Home',
  'mod+shift+s': 'Save as',
  'mod+,': 'Settings',
  'mod+z': 'undo',
  'mod+shift+z': 'redo',
  'mod+c': 'copy',
  'mod+v': 'paste',
  'mod+x': 'cut',
  'mod+d': 'duplicate',
  'mod+b': 'split',
  'mod+shift+f': 'freezeFrame',
  'mod+a': 'selectAll',
  'mod+s': 'save',
  'mod+e': 'export',
  'mod+i': 'import',
  'mod+alt+c': 'copyAttributes',
  'mod+alt+v': 'pasteAttributes'
}

/** Commands that still fire while a text field is focused. */
const GLOBAL_COMMANDS: ReadonlySet<CommandId> = new Set(['save', 'export', 'focusNextPanel', 'focusPrevPanel'])

const STORAGE_KEY = 'creatorland.shortcuts.v1'

export function loadShortcuts(): ShortcutMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) return sanitizeShortcuts(JSON.parse(raw))
  } catch {
    /* ignore */
  }
  return DEFAULT_SHORTCUTS
}

/** Keep only known commands with string combos; fill the rest from defaults. */
export function sanitizeShortcuts(raw: unknown): ShortcutMap {
  const out: ShortcutMap = { ...DEFAULT_SHORTCUTS }
  if (raw && typeof raw === 'object') {
    for (const cmd of Object.keys(DEFAULT_SHORTCUTS) as CommandId[]) {
      const v = (raw as Record<string, unknown>)[cmd]
      if (Array.isArray(v)) out[cmd] = v.filter((c): c is string => typeof c === 'string' && c.length > 0)
    }
  }
  return out
}

export function saveShortcuts(map: ShortcutMap): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map))
  } catch {
    /* storage unavailable */
  }
}

// Live shortcut map (customizations apply immediately, no reload).
let current: ShortcutMap | null = null
const listeners = new Set<(m: ShortcutMap) => void>()

export function getShortcuts(): ShortcutMap {
  return (current ??= loadShortcuts())
}

export function setShortcuts(map: ShortcutMap): void {
  current = map
  saveShortcuts(map)
  for (const l of listeners) l(map)
}

export function subscribeShortcuts(cb: (m: ShortcutMap) => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

/**
 * Why `combo` can't be bound to `cmd`, or null if it can: menu-owned combos
 * belong to their menu command, and a combo may only be used once.
 */
export function bindingProblem(map: ShortcutMap, cmd: CommandId, combo: string): { reason: 'menu'; owner: CommandId | MenuOnlyItem } | { reason: 'taken'; owner: CommandId } | null {
  const n = normalizeCombo(combo)
  const menuOwner = MENU_RESERVED[n]
  if (menuOwner && menuOwner !== cmd) return { reason: 'menu', owner: menuOwner }
  for (const [other, combos] of Object.entries(map) as [CommandId, string[]][])
    if (other !== cmd && combos.some((c) => normalizeCombo(c) === n)) return { reason: 'taken', owner: other }
  return null
}

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Fn'])

/**
 * Display-form combo ("Mod+Shift+K") for a key event while recording a new
 * shortcut, or null for a lone modifier press.
 */
export function comboFromEvent(e: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>, mac = isMac): string | null {
  if (MODIFIER_KEYS.has(e.key)) return null
  const canon = eventCombo(e, mac)
  const parts = canon.split('+')
  const key = parts.pop()!
  // Named keys keep the browser's spelling (ArrowLeft, Escape, F5...).
  const keyName = key === 'space' ? 'Space' : key.length === 1 ? key.toUpperCase() : e.key
  const mods = parts.map((m) => ({ mod: 'Mod', alt: 'Alt', shift: 'Shift' })[m] ?? m)
  return [...mods, keyName].join('+')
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

const ALT_PUNCTUATION: Record<string, string> = {
  BracketLeft: '[',
  BracketRight: ']',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  Minus: '-',
  Equal: '=',
  Backquote: '`'
}

/** Canonical combo string for a KeyboardEvent, e.g. "mod+shift+z". */
export function eventCombo(e: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>, mac = isMac): string {
  const mod = mac ? e.metaKey : e.ctrlKey
  let key = e.key
  if (e.code === 'Space' || key === ' ') key = 'space'
  else if (key.length === 1) key = key.toLowerCase()
  if (e.code?.startsWith('Key') && e.code.length === 4) key = e.code.slice(3).toLowerCase()
  // ⌥ turns punctuation into other characters on macOS (⌥[ types “): use the physical key.
  else if (e.altKey && e.code && ALT_PUNCTUATION[e.code]) key = ALT_PUNCTUATION[e.code]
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
  const keyName = ({ ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Delete: '⌦', Backspace: '⌫', Space: 'Space', Escape: 'Esc' } as Record<string, string>)[key] ?? key
  return parts.map(sym).join('') + keyName
}
