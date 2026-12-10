/**
 * Keymap presets (KB-003): the CreatorLand defaults, plus maps that put our
 * commands on the keys people know from other editors. A preset only changes
 * the commands it lists; every other command keeps its default. Combos the
 * app menu owns (⌘Z, ⌘C, ⌘B, ⌘⇧F...) always stay with their menu command,
 * because the native menu fires them whatever the map says; a preset can add
 * other keys to those commands but can't take the menu combo away.
 *
 * Building a preset removes any combo it reuses from the command that had it
 * by default, so a preset never has two commands on one key.
 */
import { DEFAULT_SHORTCUTS, MENU_RESERVED, normalizeCombo, type CommandId, type ShortcutMap } from './shortcuts'

export type KeymapPresetId = 'creatorland' | 'premiere' | 'finalcut'

export interface KeymapPreset {
  id: KeymapPresetId
  label: string
  description: string
  map: ShortcutMap
}

function build(overrides: Partial<ShortcutMap>): ShortcutMap {
  const map: ShortcutMap = { ...DEFAULT_SHORTCUTS }
  const taken = new Map<string, CommandId>()
  for (const [cmd, combos] of Object.entries(overrides) as [CommandId, string[]][]) for (const c of combos) taken.set(normalizeCombo(c), cmd)
  // Commands the preset doesn't mention lose any key it reuses.
  for (const cmd of Object.keys(map) as CommandId[]) {
    if (cmd in overrides) continue
    map[cmd] = map[cmd].filter((c) => !taken.has(normalizeCombo(c)))
  }
  for (const [cmd, combos] of Object.entries(overrides) as [CommandId, string[]][]) {
    // Menu-owned combos stay with their command.
    const keep = DEFAULT_SHORTCUTS[cmd].filter((c) => MENU_RESERVED[normalizeCombo(c)] === cmd && !combos.some((x) => normalizeCombo(x) === normalizeCombo(c)))
    map[cmd] = [...keep, ...combos.filter((c) => !MENU_RESERVED[normalizeCombo(c)] || MENU_RESERVED[normalizeCombo(c)] === cmd)]
  }
  return map
}

/** Premiere Pro-style keys (selection V, razor C, add edit ⌘K, snap S, enable ⇧E, link ⌘L...). */
const PREMIERE = build({
  toolSelect: ['V'],
  toolBlade: ['C'],
  split: ['Mod+K'],
  splitAll: ['Mod+Shift+K'],
  toggleSnapping: ['S'],
  toggleSkimming: ['Shift+S'],
  toggleEnabled: ['Shift+E'],
  toggleLink: ['Mod+L'],
  zoomIn: ['=', 'Mod+='],
  zoomOut: ['-', 'Mod+-'],
  zoomToFit: ['\\'],
  deselect: ['Mod+Shift+A', 'Escape'],
  export: ['Mod+M'],
  nextMarker: ['Shift+M', 'Shift+ArrowDown'],
  prevMarker: ['Mod+Shift+M', 'Shift+ArrowUp'],
  fullscreenPreview: ['Mod+`', 'Mod+Alt+F']
})

/** Final Cut Pro-style keys (blade B, select A, skimming S, insert W, trim start/end ⌥[ ⌥], ripple delete ⌫...). */
const FINALCUT = build({
  insertAtPlayhead: ['W'],
  deleteLeft: ['Alt+['],
  deleteRight: ['Alt+]'],
  prevKeyframe: ['Alt+;'],
  nextKeyframe: ["Alt+'"],
  delete: ['Shift+Delete', 'Shift+Backspace'],
  rippleDelete: ['Delete', 'Backspace'],
  nudgeLeft: [',', 'Alt+ArrowLeft'],
  nudgeRight: ['.', 'Alt+ArrowRight']
})

export const KEYMAP_PRESETS: readonly KeymapPreset[] = [
  { id: 'creatorland', label: 'CreatorLand (default)', description: 'Our own keys (single letters for tools, ⌘ for edits).', map: { ...DEFAULT_SHORTCUTS } },
  { id: 'premiere', label: 'Premiere Pro-style', description: 'V select, C razor, ⌘K add edit, ⌘⇧K add edit to all tracks, S snapping, ⇧E enable, ⌘L link, = / - zoom, \\ zoom to fit.', map: PREMIERE },
  { id: 'finalcut', label: 'Final Cut Pro-style', description: 'A select, B blade, S skimming, W insert, ⌥[ / ⌥] trim start/end, , / . nudge, ⌫ ripple delete, ⌥; / ⌥\' previous/next keyframe.', map: FINALCUT }
]

export function presetById(id: string): KeymapPreset | undefined {
  return KEYMAP_PRESETS.find((p) => p.id === id)
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((c, i) => normalizeCombo(c) === normalizeCombo(b[i]))

/** The preset `map` equals, or null when it has been customised. */
export function matchingPreset(map: ShortcutMap): KeymapPreset | null {
  return KEYMAP_PRESETS.find((p) => (Object.keys(p.map) as CommandId[]).every((cmd) => same(p.map[cmd], map[cmd] ?? []))) ?? null
}
