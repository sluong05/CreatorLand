import { useEffect } from 'react'
import { eventCombo, isEditableTarget, loadShortcuts, matchCommand } from '../platform/shortcuts'
import { runCommand } from './commands'

/**
 * Window-level shortcut handling. Native-menu accelerators (Cmd+Z, Cmd+C, ...)
 * are delivered via the menu instead, so those combos are skipped here when
 * running in Electron on macOS to avoid double-firing.
 */
const MENU_HANDLED = new Set(['mod+z', 'mod+shift+z', 'mod+c', 'mod+v', 'mod+x', 'mod+d', 'mod+b', 'mod+a', 'mod+s', 'mod+e', 'mod+i'])

export function useGlobalShortcuts(menuPresent: boolean): void {
  useEffect(() => {
    const map = loadShortcuts()
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat && !['ArrowLeft', 'ArrowRight'].includes(e.key)) return
      const combo = eventCombo(e)
      if (menuPresent && MENU_HANDLED.has(combo)) return
      const editing = isEditableTarget(e.target)
      const cmd = matchCommand(map, combo, editing)
      if (!cmd) return
      e.preventDefault()
      runCommand(cmd)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menuPresent])
}
