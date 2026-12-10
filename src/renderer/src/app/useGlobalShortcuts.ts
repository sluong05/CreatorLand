import { useEffect } from 'react'
import { MENU_RESERVED, eventCombo, getShortcuts, isEditableTarget, matchCommand } from '../platform/shortcuts'
import { runCommand } from './commands'
import { noteKeyCommand } from './menuSync'

/**
 * Window-level shortcut handling. Native-menu accelerators (Cmd+Z, Cmd+C, ...)
 * are delivered via the menu instead, so those combos are skipped here when
 * running in Electron on macOS to avoid double-firing.
 */

export function useGlobalShortcuts(menuPresent: boolean): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      if (e.repeat && !e.key.startsWith('Arrow')) return
      const combo = eventCombo(e)
      if (menuPresent && combo in MENU_RESERVED) return
      const editing = isEditableTarget(e.target)
      // Read the live map so edits in the shortcuts dialog apply immediately.
      const cmd = matchCommand(getShortcuts(), combo, editing)
      if (!cmd) return
      e.preventDefault()
      noteKeyCommand(cmd)
      runCommand(cmd)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menuPresent])
}
