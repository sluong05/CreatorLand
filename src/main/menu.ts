/**
 * Native macOS menu. Editing items forward a MenuCommand to the renderer,
 * which decides whether it applies to a focused text field (native edit) or
 * to the timeline. Accelerators here are the defaults; the renderer's
 * shortcut map handles the same keys when the menu isn't involved.
 */
import { basename } from 'node:path'
import { app, ipcMain, Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import { IPC, type MenuCommand } from '../shared/ipc'
import { sanitizeMenuState, type MenuState } from '../shared/menuState'

/** Shortcuts / checkmarks from the renderer (KB-039); empty until it reports. */
let menuState: MenuState = { accelerators: {}, hints: {}, checked: {} }
let menuStateKey = ''

/** Renderer -> main: rebuild the menu when its shortcuts or toggles change. */
export function registerMenuStateIpc(): void {
  ipcMain.handle(IPC.appMenuState, (_e, raw: unknown) => {
    const next = sanitizeMenuState(raw)
    const key = JSON.stringify(next)
    if (key === menuStateKey) return
    menuState = next
    menuStateKey = key
    if (lastGetWindow) buildMenu(lastGetWindow)
  })
}

/** The current menu state (exported for tests). */
export function currentMenuState(): MenuState {
  return menuState
}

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
  /**
   * A command item with the user's current shortcut: registered when it has ⌘/Ctrl
   * (or is a function key); plain keys and ⌥ combos are display-only so text
   * fields keep them (on macOS shown after the label).
   */
  const item = (label: string, cmd: MenuCommand, extra: Partial<MenuItemConstructorOptions> = {}): MenuItemConstructorOptions => {
    const accel = menuState.accelerators[cmd]
    const hint = menuState.hints[cmd]
    const base: MenuItemConstructorOptions = { label, id: `cmd-${cmd}`, click: send(cmd), ...extra }
    if (accel) return { ...base, accelerator: accel }
    if (hint && !isMac) return { ...base, accelerator: hint, registerAccelerator: false }
    if (hint) return { ...base, label: `${label}    ${hint}` }
    return base
  }
  const check = (label: string, cmd: MenuCommand, key: string): MenuItemConstructorOptions => item(label, cmd, { type: 'checkbox', checked: menuState.checked[key] === true })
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
        { label: 'Export for Instagram Reels…', click: send('exportReels') },
        { label: 'Export for TikTok…', click: send('exportTiktok') },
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
        { label: 'Select All', accelerator: 'CmdOrCtrl+A', click: send('selectAll') },
        item('Deselect All', 'deselect'),
        { type: 'separator' },
        item('Delete', 'delete'),
        item('Ripple Delete', 'rippleDelete'),
        { type: 'separator' },
        item('Undo History…', 'historyPanel')
      ]
    },
    {
      label: 'Clip',
      submenu: [
        item('Split All Tracks', 'splitAll'),
        item('Delete Left of Playhead', 'deleteLeft'),
        item('Delete Right of Playhead', 'deleteRight'),
        item('Insert at Playhead', 'insertAtPlayhead'),
        { type: 'separator' },
        item('Separate / Restore Audio', 'separateAudio'),
        item('Reverse', 'reverseClip'),
        item('Speed…', 'showSpeed'),
        item('Speed Curve…', 'showCurveSpeed'),
        item('Volume Up', 'volumeUp'),
        item('Volume Down', 'volumeDown'),
        { type: 'separator' },
        item('Enable / Disable', 'toggleEnabled'),
        item('Group', 'group'),
        item('Ungroup', 'ungroup'),
        item('Link / Unlink Audio', 'toggleLink'),
        item('Rename…', 'renameClip'),
        { type: 'separator' },
        item('Bring Forward', 'bringForward'),
        item('Bring to Front', 'bringToFront'),
        item('Send Backward', 'sendBackward'),
        item('Send to Back', 'sendToBack'),
        item('Move to Main / Overlay Track', 'toggleMainTrack'),
        { type: 'separator' },
        item('Reset All Properties', 'resetAllProperties')
      ]
    },
    {
      label: 'Timeline',
      submenu: [
        check('Snapping', 'toggleSnapping', 'snapping'),
        check('Ripple Editing', 'toggleRipple', 'ripple'),
        check('Main Track Magnet', 'toggleMagnet', 'magnet'),
        check('Linkage', 'toggleLinkage', 'linkage'),
        { type: 'separator' },
        item('Zoom In', 'zoomIn'),
        item('Zoom Out', 'zoomOut'),
        item('Zoom to Fit', 'zoomToFit'),
        { type: 'separator' },
        item('Add Marker', 'addMarker'),
        item('Add Marker in Next Colour', 'addMarkerNextColor'),
        item('Next Marker', 'nextMarker'),
        item('Previous Marker', 'prevMarker'),
        item('Next Edit Point', 'nextEdit'),
        item('Previous Edit Point', 'prevEdit'),
        { type: 'separator' },
        item('Set In', 'markIn'),
        item('Set Out', 'markOut'),
        item('Clear In / Out', 'clearRange')
      ]
    },
    {
      label: 'Playback',
      submenu: [
        item('Play / Pause', 'playPause'),
        item('Play In to Out', 'playRange'),
        check('Loop Playback', 'toggleLoop', 'loop'),
        item('Previous Frame', 'frameBack'),
        item('Next Frame', 'frameForward'),
        item('Go to Start', 'jumpStart'),
        item('Go to End', 'jumpEnd'),
        item('Go to Time…', 'goToTime'),
        { type: 'separator' },
        item('Fullscreen Player', 'fullscreenPreview'),
        item('Save Frame as PNG…', 'snapshotFrame')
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
        item('Player Zoom In', 'previewZoomIn'),
        item('Player Zoom Out', 'previewZoomOut'),
        item('Fit Player', 'previewZoomFit'),
        check('Rulers', 'toggleRulers', 'rulers'),
        check('Guides', 'toggleGuides', 'guides'),
        check('Safe Zones', 'toggleSafeZones', 'safeZones'),
        check('Video Scopes', 'toggleScopes', 'scopes'),
        check('Playback FPS Meter', 'toggleFpsMeter', 'fps'),
        item('Focus Next Panel', 'focusNextPanel'),
        { type: 'separator' },
        ...(app.isPackaged ? [] : ([{ role: 'reload', accelerator: 'CmdOrCtrl+Alt+Shift+R' }, { role: 'toggleDevTools' }] as MenuItemConstructorOptions[]))
      ]
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [item('Getting Started…', 'gettingStarted'), item('Keyboard Shortcuts…', 'shortcutsDialog')]
    }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
