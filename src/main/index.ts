/**
 * Electron main process entry.
 *
 * Responsibilities: window lifecycle, security policy, native menu, the
 * clmedia:// protocol, and IPC handlers for privileged work (filesystem,
 * FFmpeg). All editing logic lives in the renderer + src/core.
 */
import { join } from 'node:path'
import { app, BrowserWindow, nativeTheme } from 'electron'
import { registerAllIpc } from './ipc/register'
import { handleMediaProtocol, registerMediaSchemePrivileges } from './media/protocol'
import { buildMenu, setRecentProjects } from './menu'
import { clearRecents, onRecentsChanged } from './ipc/project'
import { installSessionPolicies } from './security'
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
  mainWindow = new BrowserWindow({
    width: 1600,
    height: 980,
    minWidth: 1100,
    minHeight: 700,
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
      spellcheck: false
    }
  })
  mainWindow.once('ready-to-show', () => mainWindow?.show())
  mainWindow.on('closed', () => (mainWindow = null))

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) void mainWindow.loadURL(devUrl)
  else void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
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
