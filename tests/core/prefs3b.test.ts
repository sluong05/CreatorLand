/** Stream 3b-prefs: appearance, navigation and caption preferences (pure parts). */
import { describe, expect, it } from 'vitest'
import { DEFAULT_PREFS, resolveReduceMotion, resolveTheme, sanitizePrefs, shiftStepUs } from '@renderer/features/settings/prefsModel'
import { spokenTime } from '@renderer/features/timeline/spokenTime'

describe('appearance prefs (PR-010 / PR-019 / PR-020)', () => {
  it('defaults and validation', () => {
    expect(DEFAULT_PREFS).toMatchObject({ theme: 'dark', reduceMotion: 'system', highContrast: false })
    expect(sanitizePrefs({ theme: 'light', reduceMotion: 'on', highContrast: true })).toMatchObject({ theme: 'light', reduceMotion: 'on', highContrast: true })
    expect(sanitizePrefs({ theme: 'sepia', reduceMotion: 1, highContrast: 'yes' })).toMatchObject({ theme: 'dark', reduceMotion: 'system', highContrast: false })
  })
  it('resolves "system" from the OS', () => {
    expect(resolveTheme('system', true)).toBe('light')
    expect(resolveTheme('system', false)).toBe('dark')
    expect(resolveTheme('dark', true)).toBe('dark')
    expect(resolveTheme('light', false)).toBe('light')
    expect(resolveReduceMotion('system', true)).toBe(true)
    expect(resolveReduceMotion('system', false)).toBe(false)
    expect(resolveReduceMotion('on', false)).toBe(true)
    expect(resolveReduceMotion('off', true)).toBe(false)
  })
})

describe('navigation prefs (PR-012)', () => {
  it('shift step in frames or seconds', () => {
    expect(shiftStepUs(DEFAULT_PREFS, 30)).toBe(1_000_000)
    expect(shiftStepUs({ shiftStepAmount: 5, shiftStepUnit: 'frames' }, 25)).toBe(200_000)
    expect(shiftStepUs({ shiftStepAmount: 2.5, shiftStepUnit: 'seconds' }, 25)).toBe(2_500_000)
  })
  it('validates the step and the stop behaviour', () => {
    expect(sanitizePrefs({ shiftStepUnit: 'frames', shiftStepAmount: 5.6 })).toMatchObject({ shiftStepUnit: 'frames', shiftStepAmount: 6 })
    expect(sanitizePrefs({ shiftStepUnit: 'frames', shiftStepAmount: 0 }).shiftStepAmount).toBe(1)
    expect(sanitizePrefs({ shiftStepUnit: 'frames', shiftStepAmount: 'x' }).shiftStepAmount).toBe(5)
    expect(sanitizePrefs({ shiftStepUnit: 'seconds', shiftStepAmount: 999 }).shiftStepAmount).toBe(60)
    expect(sanitizePrefs({ shiftStepUnit: 'minutes' })).toMatchObject({ shiftStepUnit: 'seconds', shiftStepAmount: 1 })
    expect(sanitizePrefs({ stopReturnsToStart: true }).stopReturnsToStart).toBe(true)
  })
})

describe('export / proxy / caption prefs (PR-005, PF-003, PR-022)', () => {
  it('validates', () => {
    expect(DEFAULT_PREFS).toMatchObject({ hardwareEncoding: true, proxyResolution: 540, defaultCaptionStyle: 'bold-yellow' })
    expect(sanitizePrefs({ hardwareEncoding: false, proxyResolution: 720, defaultCaptionStyle: 'user:abc' })).toMatchObject({ hardwareEncoding: false, proxyResolution: 720, defaultCaptionStyle: 'user:abc' })
    expect(sanitizePrefs({ proxyResolution: 480, defaultCaptionStyle: '' })).toMatchObject({ proxyResolution: 540, defaultCaptionStyle: 'bold-yellow' })
  })
})

describe('screen reader time (PR-018)', () => {
  it('speaks timecodes', () => {
    expect(spokenTime(5_000_000, 30)).toBe('5 seconds, frame 0')
    expect(spokenTime(65_500_000, 30)).toBe('1 minute 5 seconds, frame 15')
    expect(spokenTime(1_000_000, 25)).toBe('1 second, frame 0')
  })
})
