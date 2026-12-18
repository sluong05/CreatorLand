/**
 * Electron main process entry.
 *
 * Responsibilities: window lifecycle, security policy, native menu, the
 * clmedia:// protocol, and IPC handlers for privileged work (filesystem,
 * FFmpeg). All editing logic lives in the renderer + src/core.
 */
import { join } from 'node:path'
import { app, BrowserWindow, nativeTheme, screen } from 'electron'
import { loadWindowState, MIN_WINDOW, trackWindowState } from './windowState'
import { registerAllIpc } from './ipc/register'
import { handleMediaProtocol, registerMediaSchemePrivileges } from './media/protocol'
import { buildMenu, registerMenuStateIpc, setRecentProjects } from './menu'
import { clearRecents, onRecentsChanged } from './ipc/project'
import { installSessionPolicies } from './security'
import { installSpellcheck } from './spellcheck'
import { bindElectronApp } from './services/appPaths'
import { applyLaunchSettings, registerAppSettingsIpc, startupThemeSource } from './appSettings'
import { installOpenFileHandling, openFilesFromArgv, registerOpenFilesIpc, requestOpenFile } from './openFiles'

app.setName('CreatorLand')
bindElectronApp(app)
registerMediaSchemePrivileges()
// Hardware decoding is a Chromium switch: read the saved choice before the app is ready (PR-005).
applyLaunchSettings()

let mainWindow: BrowserWindow | null = null

// Packaged builds take the icon from the bundle (resources/icon.icns via electron-builder).
// In development, point the window and the macOS Dock at the source PNG instead.
const devIcon = app.isPackaged ? undefined : join(__dirname, '../../resources/icon.png')

function createWindow(): void {
  nativeTheme.themeSource = startupThemeSource()
  // UI-023: last size / position, clamped to the displays connected now.
  const saved = loadWindowState(screen.getAllDisplays().map((d) => d.workArea))
  mainWindow = new BrowserWindow({
    width: saved.width,
    height: saved.height,
    ...(saved.x !== undefined && saved.y !== undefined ? { x: saved.x, y: saved.y } : {}),
    minWidth: MIN_WINDOW.width,
    minHeight: MIN_WINDOW.height,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0b0b0f' : '#f4f5f8',
    ...(devIcon ? { icon: devIcon } : {}),
    title: 'CreatorLand',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 14, y: 14 },
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: true
    }
  })
  installSpellcheck(mainWindow)
  mainWindow.once('ready-to-show', () => {
    if (saved.maximized) mainWindow?.maximize()
    mainWindow?.show()
    if (saved.fullScreen) mainWindow?.setFullScreen(true)
  })
  trackWindowState(mainWindow)
  mainWindow.on('closed', () => (mainWindow = null))
  watchForRendererCrash(mainWindow)

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) void mainWindow.loadURL(devUrl)
  else void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
}

/**
 * If the editor's renderer crashes (out of memory on a huge project, a GPU
 * driver fault), the window would stay blank. Reload it instead: the dashboard
 * then offers the crash-recovery snapshot, written at most a few seconds before.
 * Gives up after 3 crashes in a minute, so a crash on startup can't loop.
 */
function watchForRendererCrash(win: BrowserWindow): void {
  const crashes: number[] = []
  win.webContents.on('render-process-gone', (_e, details) => {
    if (details.reason === 'clean-exit' || win.isDestroyed()) return
    const now = Date.now()
    crashes.push(now)
    while (crashes.length && now - crashes[0] > 60_000) crashes.shift()
    console.error(`[main] editor renderer stopped (${details.reason}, exit code ${details.exitCode})`)
    if (crashes.length > 3) return
    setTimeout(() => {
      if (!win.isDestroyed()) win.webContents.reload()
    }, 250)
  })
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  installOpenFileHandling({
    getWindow: () => mainWindow,
    ensureWindow: () => {
      if (app.isReady() && !mainWindow) createWindow()
    }
  })
  app.on('second-instance', (_e, argv) => {
    openFilesFromArgv(argv)
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  void app.whenReady().then(() => {
    installSessionPolicies()
    handleMediaProtocol()
    registerAllIpc()
    registerOpenFilesIpc()
    registerAppSettingsIpc()
    buildMenu(() => mainWindow)
    registerMenuStateIpc()
    onRecentsChanged((paths) => setRecentProjects(paths, { open: (p) => requestOpenFile(p), clear: () => void clearRecents() }))
    if (devIcon && process.platform === 'darwin') app.dock?.setIcon(devIcon)
    createWindow()
    // Windows/Linux and `CreatorLand path/to/project.cland` from a terminal (macOS uses open-file).
    openFilesFromArgv(process.argv)
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
