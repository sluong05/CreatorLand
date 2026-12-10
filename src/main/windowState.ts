/**
 * UI-023: the main window reopens at its last size and position (and
 * maximized / full-screen state). Saved in the app state folder on every
 * resize / move (debounced) and on close; restored bounds are clamped to the
 * displays that exist now, so a window last seen on a detached monitor comes
 * back on screen.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserWindow, Rectangle } from 'electron'
import { stateDir } from './services/appPaths'

export interface WindowState {
  x?: number
  y?: number
  width: number
  height: number
  maximized?: boolean
  fullScreen?: boolean
}

export const DEFAULT_WINDOW: WindowState = { width: 1600, height: 980 }
export const MIN_WINDOW = { width: 1100, height: 700 }

const file = () => join(stateDir('window'), 'window-state.json')

/** Valid saved state → bounds that fit on one of `workAreas` (pure; unit-tested). */
export function clampWindowState(raw: unknown, workAreas: readonly Rectangle[]): WindowState {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : undefined)
  const areas = workAreas.length ? workAreas : [{ x: 0, y: 0, width: DEFAULT_WINDOW.width, height: DEFAULT_WINDOW.height }]
  let width = num(r.width) ?? DEFAULT_WINDOW.width
  let height = num(r.height) ?? DEFAULT_WINDOW.height
  const x = num(r.x)
  const y = num(r.y)
  const out: WindowState = { width, height }
  if (r.maximized === true) out.maximized = true
  if (r.fullScreen === true) out.fullScreen = true
  // The display the window overlaps most (or the first one when it overlaps none).
  const overlap = (a: Rectangle) => (x === undefined || y === undefined ? 0 : Math.max(0, Math.min(x + width, a.x + a.width) - Math.max(x, a.x)) * Math.max(0, Math.min(y + height, a.y + a.height) - Math.max(y, a.y)))
  const area = [...areas].sort((a, b) => overlap(b) - overlap(a))[0]
  width = Math.max(Math.min(MIN_WINDOW.width, area.width), Math.min(width, area.width))
  height = Math.max(Math.min(MIN_WINDOW.height, area.height), Math.min(height, area.height))
  out.width = width
  out.height = height
  if (x !== undefined && y !== undefined && overlap(area) > 0) {
    out.x = Math.min(Math.max(x, area.x), area.x + area.width - width)
    out.y = Math.min(Math.max(y, area.y), area.y + area.height - height)
  }
  return out
}

export function loadWindowState(workAreas: readonly Rectangle[]): WindowState {
  try {
    return clampWindowState(JSON.parse(readFileSync(file(), 'utf8')), workAreas)
  } catch {
    // First launch (nothing saved): the default size, as before.
    return { ...DEFAULT_WINDOW }
  }
}

/** Keep saving the window's state while it lives. */
export function trackWindowState(win: BrowserWindow): void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const save = () => {
    if (win.isDestroyed()) return
    const fullScreen = win.isFullScreen()
    const maximized = win.isMaximized()
    // Keep the normal bounds while maximized / full screen, so un-maximizing after a relaunch restores them.
    const b = fullScreen || maximized ? win.getNormalBounds() : win.getBounds()
    const state: WindowState = { x: b.x, y: b.y, width: b.width, height: b.height, ...(maximized ? { maximized } : {}), ...(fullScreen ? { fullScreen } : {}) }
    try {
      writeFileSync(file(), JSON.stringify(state))
    } catch {
      /* state folder not writable: keep the defaults next time */
    }
  }
  const later = () => {
    clearTimeout(timer)
    timer = setTimeout(save, 400)
  }
  for (const ev of ['resize', 'move', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen'] as const) win.on(ev as 'resize', later)
  win.on('close', () => {
    clearTimeout(timer)
    save()
  })
}
