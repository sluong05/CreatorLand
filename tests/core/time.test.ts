import { describe, expect, it } from 'vitest'
import { formatDuration, formatTimecode, frameToTime, secondsToUs, snapToFrame, stepFrames, timeToFrame } from '@core/index'

describe('time', () => {
  it('converts seconds and frames', () => {
    expect(secondsToUs(1.5)).toBe(1_500_000)
    expect(timeToFrame(frameToTime(90, 30), 30)).toBe(90)
    expect(timeToFrame(frameToTime(1799, 29.97), 29.97)).toBe(1799)
  })
  it('snaps and steps frames', () => {
    expect(snapToFrame(40_000, 30)).toBe(33_333)
    expect(stepFrames(0, 1, 30)).toBe(33_333)
    expect(stepFrames(33_333, -1, 30)).toBe(0)
    expect(stepFrames(0, -1, 30)).toBe(0)
  })
  it('formats timecode', () => {
    expect(formatTimecode(secondsToUs(3661) + frameToTime(5, 30), 30)).toBe('01:01:01:05')
    expect(formatDuration(secondsToUs(75))).toBe('1:15')
    expect(formatDuration(secondsToUs(3725))).toBe('1:02:05')
  })
})
