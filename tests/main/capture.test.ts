import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegPath from 'ffmpeg-static'
import { afterAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir(), isPackaged: false }, desktopCapturer: {}, session: {}, systemPreferences: {} }))
const { captureTranscodeArgs } = await import('../../src/main/media/capture')

const dir = mkdtempSync(join(tmpdir(), 'cl-capture-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const ff = (...args: string[]) => execFileSync(ffmpegPath as unknown as string, ['-v', 'error', '-y', ...args], { maxBuffer: 1 << 26 })

describe('converting a recording', () => {
  it('holds the last frame of a still screen until recording stopped, at 30 fps', () => {
    const src = join(dir, 'still.webm')
    const out = join(dir, 'still.mp4')
    // 2 frames in the first 0.2 s, then nothing, as from a screen where nothing moves.
    ff('-f', 'lavfi', '-i', 'color=c=white:s=321x181:r=10:d=0.2', '-f', 'lavfi', '-i', 'sine=d=2', '-c:v', 'libvpx', '-c:a', 'libopus', src)
    ff(...captureTranscodeArgs(src, out, { size: { width: 321, height: 181 }, bt709: false, hasAudio: true, duration: 2, hardware: false }))
    const frames = ff('-i', out, '-f', 'rawvideo', '-pix_fmt', 'gray', '-vf', 'scale=1:1', 'pipe:1')
    expect(frames.length).toBe(60)
    expect(Math.min(...frames)).toBeGreaterThan(245)
  })

  it('writes a voice-only take as 48 kHz WAV', () => {
    const src = join(dir, 'voice.webm')
    const out = join(dir, 'voice.wav')
    ff('-f', 'lavfi', '-i', 'sine=d=1', '-c:a', 'libopus', src)
    ff(...captureTranscodeArgs(src, out, { size: null, bt709: false, hasAudio: true, duration: 1, hardware: false }))
    const pcm = ff('-i', out, '-f', 's16le', 'pipe:1')
    expect(pcm.length / 2 / 48000).toBeCloseTo(1, 1)
  })
})
