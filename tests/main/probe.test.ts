import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseProbe, probeMedia } from '../../src/main/media/probe'
import { parseRange } from '../../src/main/media/rangeParse'
import { binaryPaths } from '../../src/main/services/ffmpeg'
import { mediaKindForPath, mediaUrl, pathFromMediaUrl } from '../../src/shared/mediaFormats'

describe('media formats', () => {
  it('classifies extensions case-insensitively', () => {
    expect(mediaKindForPath('/a/b/Clip.MOV')).toBe('video')
    expect(mediaKindForPath('/a/logo.png')).toBe('image')
    expect(mediaKindForPath('/a/song.FLAC')).toBe('audio')
    expect(mediaKindForPath('/a/notes.txt')).toBeNull()
    expect(mediaKindForPath('/a/noext')).toBeNull()
  })
  it('round-trips media URLs with special characters', () => {
    const p = '/Users/me/My Videos/tennis #1 (final)?.mp4'
    expect(pathFromMediaUrl(mediaUrl(p))).toBe(p)
    expect(pathFromMediaUrl('https://evil/x')).toBeNull()
  })
})

describe('range parsing', () => {
  it('parses byte ranges', () => {
    expect(parseRange('bytes=0-99', 1000)).toEqual({ start: 0, end: 99 })
    expect(parseRange('bytes=900-', 1000)).toEqual({ start: 900, end: 999 })
    expect(parseRange('bytes=-100', 1000)).toEqual({ start: 900, end: 999 })
    expect(parseRange('bytes=500-5000', 1000)).toEqual({ start: 500, end: 999 })
    expect(parseRange('bytes=2000-', 1000)).toBeNull()
    expect(parseRange('items=0-1', 1000)).toBeNull()
    expect(parseRange(null, 1000)).toBeNull()
  })
})

describe('parseProbe', () => {
  it('ignores cover art and detects audio files', () => {
    const r = parseProbe(
      '/x/song.mp3',
      {
        streams: [
          { codec_type: 'audio', codec_name: 'mp3', sample_rate: '44100', channels: 2 },
          { codec_type: 'video', codec_name: 'mjpeg', width: 500, height: 500, disposition: { attached_pic: 1 } }
        ],
        format: { duration: '12.5', format_name: 'mp3' }
      },
      { size: 10, mtimeMs: 1 }
    )
    expect(r).toMatchObject({ kind: 'audio', duration: 12_500_000, hasVideo: false, hasAudio: true, sampleRate: 44100 })
  })
  it('reads rotation from side data', () => {
    const r = parseProbe(
      '/x/phone.mov',
      {
        streams: [{ codec_type: 'video', codec_name: 'hevc', width: 1920, height: 1080, avg_frame_rate: '30000/1001', side_data_list: [{ rotation: -90 }] }],
        format: { duration: '3' }
      },
      { size: 10, mtimeMs: 1 }
    )
    expect(r).toMatchObject({ kind: 'video', rotation: 270, fps: 29.97, hasAudio: false })
  })
})

const bins = binaryPaths()
describe.skipIf(!bins.ffmpeg || !bins.ffprobe)('bundled ffmpeg/ffprobe', () => {
  it('probes a generated video, image and audio file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cl-probe-'))
    const video = join(dir, 'test clip.mp4')
    const image = join(dir, 'still.png')
    const audio = join(dir, 'tone.wav')
    const ff = bins.ffmpeg!
    execFileSync(ff, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=25:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-shortest', '-pix_fmt', 'yuv420p', video])
    execFileSync(ff, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=64x48', '-frames:v', '1', image])
    execFileSync(ff, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.5', audio])
    const v = await probeMedia(video)
    expect(v).toMatchObject({ kind: 'video', width: 320, height: 240, fps: 25, hasAudio: true, hasVideo: true })
    expect(v.duration).toBeGreaterThan(1_900_000)
    expect(v.duration).toBeLessThan(2_200_000)
    const i = await probeMedia(image)
    expect(i).toMatchObject({ kind: 'image', width: 64, height: 48, duration: 0 })
    const a = await probeMedia(audio)
    expect(a).toMatchObject({ kind: 'audio', hasVideo: false, hasAudio: true })
    expect(a.duration).toBeCloseTo(1_500_000, -4)
    const bad = join(dir, 'broken.mp4')
    writeFileSync(bad, 'not a video')
    await expect(probeMedia(bad)).rejects.toThrow()
  }, 30_000)
})
