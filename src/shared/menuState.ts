/**
 * KB-039 native menu state: the renderer owns the shortcut map and the toggle
 * states, so it sends the menu what to show. `accelerators` are Electron
 * accelerator strings for commands whose combo includes ⌘/Ctrl or is a
 * function key (those are safe to register: a text field never types them);
 * `hints` are display-only key names for the rest (plain keys and ⌥ combos
 * must keep typing into text fields). `checked` drives checkbox items.
 */
export interface MenuState {
  accelerators: Record<string, string>
  hints: Record<string, string>
  checked: Record<string, boolean>
}

const KEY_NAMES: Record<string, string> = {
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  Escape: 'Esc',
  Space: 'Space',
  Delete: 'Delete',
  Backspace: 'Backspace',
  Home: 'Home',
  End: 'End'
}

/** "Mod+Shift+Z" → "CmdOrCtrl+Shift+Z"; null when the key has no accelerator form. */
export function comboToAccelerator(combo: string): string | null {
  const parts = combo.split('+').map((p) => p.trim())
  const key = parts.pop()
  if (!key) return null
  const mods = parts.map((m) => (m === 'Mod' ? 'CmdOrCtrl' : m === 'Alt' ? 'Alt' : m === 'Shift' ? 'Shift' : null))
  if (mods.some((m) => m === null)) return null
  const k = KEY_NAMES[key] ?? (key.length === 1 ? key.toUpperCase() : /^F([1-9]|1[0-9]|2[0-4])$/.test(key) ? key : null)
  if (!k) return null
  return [...(mods as string[]), k].join('+')
}

/** Whether a combo can be a registered menu accelerator without stealing typed characters. */
export function isMenuSafeCombo(combo: string): boolean {
  const parts = combo.split('+')
  const key = parts[parts.length - 1]
  return parts.includes('Mod') || /^F([1-9]|1[0-9]|2[0-4])$/.test(key)
}

/** Validate a MenuState received over IPC (bounded sizes, strings / booleans only). */
export function sanitizeMenuState(raw: unknown): MenuState {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const strings = (v: unknown): Record<string, string> => {
    const out: Record<string, string> = {}
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v).slice(0, 400)) if (typeof x === 'string' && x.length < 40 && /^[\w]+$/.test(k)) out[k] = x
    return out
  }
  const bools: Record<string, boolean> = {}
  if (r.checked && typeof r.checked === 'object') for (const [k, x] of Object.entries(r.checked).slice(0, 100)) if (typeof x === 'boolean' && /^[\w]+$/.test(k)) bools[k] = x
  return { accelerators: strings(r.accelerators), hints: strings(r.hints), checked: bools }
}

/** Display form of a combo for menus that can't show it as an accelerator ("⇧M", "⌥M", "Space"). */
export function formatMenuHint(combo: string): string {
  const parts = combo.split('+')
  const key = parts.pop() ?? ''
  const sym: Record<string, string> = { Mod: '⌘', Shift: '⇧', Alt: '⌥' }
  const keys: Record<string, string> = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Delete: '⌦', Backspace: '⌫', Escape: 'Esc' }
  return parts.map((m) => sym[m] ?? m).join('') + (keys[key] ?? (key.length === 1 ? key.toUpperCase() : key))
}
