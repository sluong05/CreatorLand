/**
 * Native macOS menu. Editing items forward a MenuCommand to the renderer,
 * which decides whether it applies to a focused text field (native edit) or
 * to the timeline. Accelerators here are the defaults; the renderer's
 * shortcut map handles the same keys when the menu isn't involved.
 */
import { basename } from 'node:path'
import { app, Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import { IPC, type MenuCommand } from '../shared/ipc'

let lastGetWindow: (() => BrowserWindow | null) | null = null
let recentProjects: string[] = []
let openRecent: (path: string) => void = () => undefined
let clearRecent: () => void = () => undefined

/**
 * File > Open Recent (PM-018): rebuilt whenever the recent-projects list changes
 * (main/ipc/project.ts onRecentsChanged). Also feeds the macOS Dock's recent documents.
 */
export function setRecentProjects(paths: string[], handlers?: { open: (path: string) => void; clear: () => void }): void {
  if (handlers) {
    openRecent = handlers.open
    clearRecent = handlers.clear
  }
  const added = paths.filter((p) => !recentProjects.includes(p))
  recentProjects = paths.slice(0, 15)
  for (const p of added.reverse()) app.addRecentDocument(p)
  if (lastGetWindow) buildMenu(lastGetWindow)
}

/** The Open Recent items (exported for tests). */
export function recentMenuItems(): MenuItemConstructorOptions[] {
  if (!recentProjects.length) return [{ label: 'No Recent Projects', enabled: false }]
  const names = recentProjects.map((p) => basename(p).replace(/\.cland$/i, ''))
  return [
    ...recentProjects.map((p, i) => ({
      // Same name twice: show the folder too.
      label: names.indexOf(names[i]) !== names.lastIndexOf(names[i]) ? `${names[i]} — ${p.slice(0, -basename(p).length - 1)}` : names[i],
      id: `recent-${i}`,
      click: () => openRecent(p)
    })),
    { type: 'separator' },
    {
      label: 'Clear Menu',
      id: 'recent-clear',
      click: () => {
        app.clearRecentDocuments()
        clearRecent()
      }
    }
  ]
}

export function buildMenu(getWindow: () => BrowserWindow | null): void {
  lastGetWindow = getWindow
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
        { label: 'Open Recent', id: 'open-recent', submenu: recentMenuItems() },
        { label: 'All Projects', accelerator: 'CmdOrCtrl+Shift+H', click: send('home') },
        { type: 'separator' },
        { label: 'Save', accelerator: 'CmdOrCtrl+S', click: send('save') },
        { label: 'Save As…', accelerator: 'CmdOrCtrl+Shift+S', click: send('saveAs') },
        { label: 'Save as Template', click: send('saveTemplate') },
        { label: 'Package Project with Media…', click: send('packageProject') },
        { type: 'separator' },
        { label: 'Import Media…', accelerator: 'CmdOrCtrl+I', click: send('import') },
        { label: 'Import Folder…', click: send('importFolder') },
        { label: 'Record Screen…', click: send('recordScreen') },
        { label: 'Record Camera…', click: send('recordCamera') },
        { label: 'Versions…', click: send('projectVersions') },
        { label: 'Cover…', click: send('editCover') },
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
        { label: 'Create Compound Clip', click: send('createCompound') },
        { label: 'Break Apart Compound Clip', click: send('breakApartCompound') },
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
        { label: 'Larger Interface', click: send('uiZoomIn') },
        { label: 'Smaller Interface', click: send('uiZoomOut') },
        { label: 'Actual Interface Size', click: send('uiZoomReset') },
        { type: 'separator' },
        ...(app.isPackaged ? [] : ([{ role: 'reload' }, { role: 'toggleDevTools' }] as MenuItemConstructorOptions[]))
      ]
    },
    { role: 'windowMenu' }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
