/**
 * What the app does around a running recording: keep the Mac awake, get the
 * CreatorLand window out of the picture, and offer ways to stop while it is
 * hidden (a menu bar item with the elapsed time, a global shortcut, clicking
 * the Dock icon). macOS no longer lets a window opt out of screen capture, so
 * there is no floating control bar.
 */
import { app, BrowserWindow, globalShortcut, nativeImage, powerSaveBlocker, Tray } from 'electron'
import { IPC, RECORD_STOP_ACCELERATOR, type RecordSessionInfo } from '../../shared/ipc'

interface Session {
  win: BrowserWindow
  hidden: boolean
  wasFullScreen: boolean
  power: number
  tray: Tray | null
  shortcut: boolean
  timer: NodeJS.Timeout | null
  dispose: () => void
}
let current: Session | null = null

/** A red dot, drawn here so no asset has to be shipped. */
function dotIcon(): Electron.NativeImage {
  const n = 32
  const px = Buffer.alloc(n * n * 4)
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const a = Math.min(1, Math.max(0, 11 - Math.hypot(x - 15.5, y - 15.5)))
      // Premultiplied BGRA.
      px.set([Math.round(82 * a), Math.round(82 * a), Math.round(240 * a), Math.round(255 * a)], (y * n + x) * 4)
    }
  return nativeImage.createFromBitmap(px, { width: n, height: n, scaleFactor: 2 })
}

export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const z = (n: number) => String(n).padStart(2, '0')
  return s >= 3600 ? `${Math.floor(s / 3600)}:${z(Math.floor(s / 60) % 60)}:${z(s % 60)}` : `${Math.floor(s / 60)}:${z(s % 60)}`
}

function reveal(s: Session): void {
  if (!s.hidden || s.win.isDestroyed()) return
  s.hidden = false
  s.win.show()
  if (s.wasFullScreen) s.win.setFullScreen(true)
  s.win.focus()
}

function requestStop(): void {
  const s = current
  if (!s || s.win.isDestroyed()) return
  reveal(s)
  s.win.webContents.send(IPC.recordStopRequested)
}

function leaveFullScreen(win: BrowserWindow): Promise<void> {
  return new Promise((res) => {
    const t = setTimeout(res, 2000)
    win.once('leave-full-screen', () => {
      clearTimeout(t)
      res()
    })
    win.setFullScreen(false)
  })
}

export async function startRecordSession(win: BrowserWindow, hide: boolean): Promise<RecordSessionInfo> {
  endRecordSession()
  let tray: Tray | null = null
  try {
    tray = new Tray(dotIcon())
    tray.setToolTip('CreatorLand is recording. Click to stop.')
    tray.on('click', requestStop)
  } catch {
    tray = null
  }
  let shortcut = false
  try {
    shortcut = globalShortcut.register(RECORD_STOP_ACCELERATOR, requestStop)
  } catch {
    shortcut = false
  }
  const gone = () => endRecordSession()
  win.webContents.on('render-process-gone', gone)
  win.on('closed', gone)
  const s: Session = {
    win,
    hidden: false,
    wasFullScreen: false,
    power: powerSaveBlocker.start('prevent-display-sleep'),
    tray,
    shortcut,
    timer: null,
    dispose: () => {
      win.off('closed', gone)
      if (!win.isDestroyed()) win.webContents.off('render-process-gone', gone)
    }
  }
  current = s
  win.webContents.setBackgroundThrottling(false)
  // Clicking the Dock icon brings the window back; the recording goes on until Stop is pressed.
  app.on('activate', revealCurrent)
  const t0 = Date.now()
  const tick = () => tray?.setTitle(` ${clock(Date.now() - t0)}  Stop`, { fontType: 'monospacedDigit' })
  tick()
  s.timer = setInterval(tick, 1000)
  // Never hide the window without a way to stop from outside it.
  if (hide && (shortcut || (tray && process.platform === 'darwin'))) {
    if (win.isFullScreen()) {
      s.wasFullScreen = true
      await leaveFullScreen(win)
    }
    if (current === s && !win.isDestroyed()) {
      s.hidden = true
      win.hide()
      // Let the desktop repaint so the first frame no longer shows the window.
      await new Promise((r) => setTimeout(r, 350))
    }
  }
  return { hidden: s.hidden, shortcut }
}

function revealCurrent(): void {
  if (current) reveal(current)
}

export function endRecordSession(): void {
  const s = current
  if (!s) return
  current = null
  if (s.timer) clearInterval(s.timer)
  s.tray?.destroy()
  if (s.shortcut) globalShortcut.unregister(RECORD_STOP_ACCELERATOR)
  if (powerSaveBlocker.isStarted(s.power)) powerSaveBlocker.stop(s.power)
  app.off('activate', revealCurrent)
  s.dispose()
  if (!s.win.isDestroyed()) {
    s.win.webContents.setBackgroundThrottling(true)
    reveal(s)
  }
}
