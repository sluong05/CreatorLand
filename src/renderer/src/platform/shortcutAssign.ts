/**
 * KB-002: assigning a recorded combo. A command can have several combos
 * ("add" keeps the existing ones, "replace" swaps them all for the new one).
 * A combo taken by another command can be reassigned: it is removed there and
 * given to this command (menu-owned combos never move).
 */
import { normalizeCombo, type CommandId, type ShortcutMap } from './shortcuts'

export function assignCombo(map: ShortcutMap, cmd: CommandId, combo: string, mode: 'replace' | 'add', takeFrom?: CommandId): ShortcutMap {
  const n = normalizeCombo(combo)
  const out: ShortcutMap = { ...map }
  if (takeFrom && takeFrom !== cmd) out[takeFrom] = map[takeFrom].filter((c) => normalizeCombo(c) !== n)
  const kept = mode === 'add' ? map[cmd].filter((c) => normalizeCombo(c) !== n) : []
  out[cmd] = [...kept, combo]
  return out
}

/** Remove one combo from a command (the × on a single binding). */
export function removeCombo(map: ShortcutMap, cmd: CommandId, combo: string): ShortcutMap {
  const n = normalizeCombo(combo)
  return { ...map, [cmd]: map[cmd].filter((c) => normalizeCombo(c) !== n) }
}
