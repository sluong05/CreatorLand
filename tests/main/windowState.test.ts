import { describe, expect, it, vi } from 'vitest'
vi.mock('electron', () => ({}))
import { clampWindowState, DEFAULT_WINDOW } from '../../src/main/windowState'
import { buildMenuStateForTest } from './menuStateHelper'

const screen = { x: 0, y: 0, width: 1920, height: 1080 }
const right = { x: 1920, y: 0, width: 2560, height: 1440 }

describe('UI-023 window state', () => {
  it('restores a saved size and position on a connected display', () => {
    expect(clampWindowState({ x: 100, y: 50, width: 1400, height: 900 }, [screen])).toEqual({ x: 100, y: 50, width: 1400, height: 900 })
    expect(clampWindowState({ x: 2000, y: 100, width: 2000, height: 1200, maximized: true }, [screen, right])).toEqual({ x: 2000, y: 100, width: 2000, height: 1200, maximized: true })
  })
  it('brings a window from a detached display back and shrinks it to fit', () => {
    const s = clampWindowState({ x: 3000, y: 100, width: 2400, height: 1300 }, [screen])
    expect(s.width).toBe(1920)
    expect(s.height).toBe(1080)
    expect(s.x).toBeUndefined()
  })
  it('falls back to defaults on garbage', () => {
    expect(clampWindowState('nope', [screen])).toEqual({ width: DEFAULT_WINDOW.width, height: DEFAULT_WINDOW.height })
    expect(clampWindowState({ width: 'x', height: NaN }, [{ x: 0, y: 0, width: 3000, height: 2000 }])).toEqual(DEFAULT_WINDOW)
    expect(clampWindowState({ x: 10, y: 10, width: 200, height: 100 }, [screen])).toMatchObject({ width: 1100, height: 700 })
  })
})

describe('KB-039 menu state', () => {
  it('registers ⌘ combos as accelerators, shows plain keys as hints, sanitizes input', () => {
    buildMenuStateForTest()
  })
})
