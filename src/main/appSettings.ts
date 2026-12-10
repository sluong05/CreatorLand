/**
 * Main-process app settings IPC (shared/appSettings.ts): hardware decoding (a
 * Chromium switch, so it is read synchronously before the app is ready and
 * takes effect on the next launch), the proxy folder (the renderer may read
 * proxies there) and the native theme (menus, dialogs, prefers-color-scheme).
 * Storage: settingsStore.ts.
 */
import { mkdirSync } from 'node:fs'
import { app, BrowserWindow, dialog, ipcMain, nativeTheme } from 'electron'
import { APP_SETTINGS_IPC, type NativeThemeSource } from '../shared/appSettings'
import { allowGeneratedRoot } from './media/pathPolicy'
import { DEFAULTS, load, sanitizeStored, save, setDecodingActive, state, usable } from './settingsStore'

export { proxyDir } from './settingsStore'

/** Call before app ready: Chromium switches only apply at start-up. */
export function applyLaunchSettings(): void {
  const s = load()
  setDecodingActive(s.hardwareDecoding)
  if (!s.hardwareDecoding) app.commandLine.appendSwitch('disable-accelerated-video-decode')
  // Proxies already made in the chosen folder stay readable.
  if (s.proxyFolder && usable(s.proxyFolder)) allowGeneratedRoot(s.proxyFolder)
}

/** The native theme the window starts with (the renderer updates it from its preference). */
export function startupThemeSource(): NativeThemeSource {
  return load().theme
}

export function registerAppSettingsIpc(): void {
  ipcMain.handle(APP_SETTINGS_IPC.get, () => state())
  ipcMain.handle(APP_SETTINGS_IPC.setHardwareDecoding, (_e, on: unknown) => {
    if (typeof on === 'boolean') save({ hardwareDecoding: on })
    return state()
  })
  ipcMain.handle(APP_SETTINGS_IPC.chooseProxyFolder, async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts: Electron.OpenDialogOptions = { title: 'Choose where to keep proxies', defaultPath: state().proxyFolder, properties: ['openDirectory', 'createDirectory'] }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    const dir = r.canceled ? null : r.filePaths[0]
    if (!dir) return null
    if (dir === '/' || dir === app.getPath('home')) throw new Error('Choose a folder for proxies, not the whole disk or home folder')
    mkdirSync(dir, { recursive: true })
    if (!usable(dir)) throw new Error('That folder cannot be written to')
    save({ proxyFolder: dir })
    allowGeneratedRoot(dir)
    return state()
  })
  ipcMain.handle(APP_SETTINGS_IPC.resetProxyFolder, () => {
    save({ proxyFolder: null })
    return state()
  })
  ipcMain.handle(APP_SETTINGS_IPC.setTheme, (_e, source: unknown) => {
    const t = sanitizeStored({ theme: source }).theme
    nativeTheme.themeSource = t
    if (load().theme !== t) save({ theme: t })
  })
  ipcMain.handle(APP_SETTINGS_IPC.relaunch, () => {
    app.relaunch()
    app.quit()
  })
  ipcMain.handle(APP_SETTINGS_IPC.reset, () => {
    save({ ...DEFAULTS })
    nativeTheme.themeSource = DEFAULTS.theme
    return state()
  })
}
