/**
 * Native macOS menu. Editing items forward a MenuCommand to the renderer,
 * which decides whether it applies to a focused text field (native edit) or
 * to the timeline. Accelerators here are the defaults; the renderer's
 * shortcut map handles the same keys when the menu isn't involved.
 */
import { app, Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import { IPC, type MenuCommand } from '../shared/ipc'

export function buildMenu(getWindow: () => BrowserWindow | null): void {
  const send = (cmd: MenuCommand) => () => getWindow()?.webContents.send(IPC.menuCommand, cmd)
  const isMac = process.platform === 'darwin'
  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? ([
          {
            label: app.name,
            submenu: [
              { role: 'about' },
              { type: 'separator' },
              { label: 'Settings…', accelerator: 'Cmd+,', click: send('settings') },
              { type: 'separator' },
              { role: 'services' },
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { role: 'quit' }
            ]
          }
        ] as MenuItemConstructorOptions[])
      : []),
    {
      label: 'File',
      submenu: [
        { label: 'New Project', accelerator: 'CmdOrCtrl+N', click: send('newProject') },
        { label: 'Open Project…', accelerator: 'CmdOrCtrl+O', click: send('openProject') },
        { label: 'All Projects', accelerator: 'CmdOrCtrl+Shift+H', click: send('home') },
        { type: 'separator' },
        { label: 'Save', accelerator: 'CmdOrCtrl+S', click: send('save') },
        { label: 'Save As…', accelerator: 'CmdOrCtrl+Shift+S', click: send('saveAs') },
        { label: 'Save as Template', click: send('saveTemplate') },
        { label: 'Package Project with Media…', click: send('packageProject') },
        { type: 'separator' },
        { label: 'Import Media…', accelerator: 'CmdOrCtrl+I', click: send('import') },
        { label: 'Export…', accelerator: 'CmdOrCtrl+E', click: send('export') },
        ...(isMac ? [] : ([{ type: 'separator' }, { role: 'quit' }] as MenuItemConstructorOptions[]))
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: send('undo') },
        { label: 'Redo', accelerator: 'Shift+CmdOrCtrl+Z', click: send('redo') },
        { type: 'separator' },
        { label: 'Cut', accelerator: 'CmdOrCtrl+X', click: send('cut') },
        { label: 'Copy', accelerator: 'CmdOrCtrl+C', click: send('copy') },
        { label: 'Paste', accelerator: 'CmdOrCtrl+V', click: send('paste') },
        { label: 'Copy Attributes', accelerator: 'CmdOrCtrl+Alt+C', click: send('copyAttributes') },
        { label: 'Paste Attributes…', accelerator: 'CmdOrCtrl+Alt+V', click: send('pasteAttributes') },
        { label: 'Duplicate', accelerator: 'CmdOrCtrl+D', click: send('duplicate') },
        { label: 'Split at Playhead', accelerator: 'CmdOrCtrl+B', click: send('split') },
        { label: 'Freeze Frame', accelerator: 'CmdOrCtrl+Shift+F', click: send('freezeFrame') },
        { label: 'Remove Silences', click: send('removeSilences') },
        { label: 'Split by Scene', click: send('splitScenes') },
        { label: 'Select All', accelerator: 'CmdOrCtrl+A', click: send('selectAll') }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'togglefullscreen' },
        { type: 'separator' },
        { label: 'Show/Hide Library', click: send('toggleLibraryPanel') },
        { label: 'Show/Hide Properties', click: send('togglePropertiesPanel') },
        { label: 'Show/Hide Timeline', click: send('toggleTimelinePanel') },
        { label: 'Reset Layout', click: send('resetLayout') },
        { type: 'separator' },
        ...(app.isPackaged ? [] : ([{ role: 'reload' }, { role: 'toggleDevTools' }] as MenuItemConstructorOptions[]))
      ]
    },
    { role: 'windowMenu' }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
