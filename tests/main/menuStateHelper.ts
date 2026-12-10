import { expect } from 'vitest'
import { comboToAccelerator, formatMenuHint, isMenuSafeCombo, sanitizeMenuState } from '../../src/shared/menuState'

export function buildMenuStateForTest(): void {
  expect(comboToAccelerator('Mod+Shift+Z')).toBe('CmdOrCtrl+Shift+Z')
  expect(comboToAccelerator('Mod+Alt+]')).toBe('CmdOrCtrl+Alt+]')
  expect(comboToAccelerator('Shift+ArrowDown')).toBe('Shift+Down')
  expect(comboToAccelerator('F6')).toBe('F6')
  expect(comboToAccelerator('Hyper+X')).toBeNull()
  expect(isMenuSafeCombo('N')).toBe(false)
  expect(isMenuSafeCombo('Alt+M')).toBe(false)
  expect(isMenuSafeCombo('Mod+R')).toBe(true)
  expect(isMenuSafeCombo('Shift+F6')).toBe(true)
  expect(formatMenuHint('Shift+N')).toBe('⇧N')
  expect(formatMenuHint('Alt+Shift+ArrowUp')).toBe('⌥⇧↑')
  const s = sanitizeMenuState({ accelerators: { a: 'CmdOrCtrl+R', 'b c': 'x', d: 5 }, hints: { n: 'N' }, checked: { snapping: true, bad: 'yes' } })
  expect(s).toEqual({ accelerators: { a: 'CmdOrCtrl+R' }, hints: { n: 'N' }, checked: { snapping: true } })
  expect(sanitizeMenuState(null)).toEqual({ accelerators: {}, hints: {}, checked: {} })
}
