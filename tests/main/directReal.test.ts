/**
 * The direct (FFmpeg-native) export against the REAL bundled ffmpeg / ffprobe of this
 * platform: the probe queries and the filter graph must work with whatever versions the
 * npm packages ship (they differ between Linux CI and the Mac build, which runs this too).
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { buildDirectGraph, overlayConcatList, probeSource, refineSegments, renderPartArgs, type DirectSpec } from '../../src/main/export/direct'
import { binaryPaths } from '../../src/main/services/ffmpeg'

const { ffmpeg, ffprobe } = binaryPaths()
const dir = mkdtempSync(join(tmpdir(), 'direct-real-'))
const ff = (args: string[]) => execFileSync(ffmpeg!, ['-v', 'error', '-y', ...args], { maxBuffer: 1 << 28 })
const W = 320
const H = 180
// Frame N is flat red = 4N (green 128): identifies the frame after encoding.
const pattern = (fps: string, d: number) => `color=c=black:s=${W}x${H}:r=${fps}:d=${d},format=rgb24,geq=r='mod(N*4,256)':g='128':b='40'`
const x264 = ['-c:v', 'libx264', '-crf', '6', '-g', '30', '-bf', '2', '-pix_fmt', 'yuv420p']
// A file name with characters that mean something in a filter graph.
const clip = join(dir, "game's, [1]; 50%.mov")
const rotated = join(dir, 'portrait.mov')

/** Red value (0..255) of each output frame. */
function reds(file: string): number[] {
  const raw = ff(['-i', file, '-vf', 'format=rgb24,crop=2:2:40:120', '-f', 'rawvideo', '-'])
  const out: number[] = []
  for (let i = 0; i + 12 <= raw.length; i += 12) out.push(raw[i])
  return out
}

beforeAll(() => {
  ff(['-f', 'lavfi', '-i', pattern('60000/1001', 1), ...x264, clip])
  ff(['-display_rotation', '90', '-i', clip, '-c', 'copy', rotated])
  ff(['-f', 'lavfi', '-i', `color=c=white@0.0:s=${W}x${H},format=rgba`, '-frames:v', '1', join(dir, 'blank.png')])
  ff(['-f', 'lavfi', '-i', `color=c=white@0.0:s=${W}x${H},format=rgba,drawbox=x=200:y=20:w=80:h=40:color=yellow@1.0:t=fill:replace=1`, '-frames:v', '1', join(dir, 'title.png')])
}, 60_000)

describe('direct export with the bundled ffmpeg / ffprobe', () => {
  it('finds both binaries', () => {
    expect(ffmpeg && ffprobe).toBeTruthy()
  })

  it('probes frame times, colour and rotation', async () => {
    const p = await probeSource(clip)
    expect(p.ptsUs.length).toBe(60)
    expect(p.ptsUs[0]).toBe(0)
    expect(p.ptsUs[30]).toBe(500500)
    expect(p).toMatchObject({ matrix: 'bt601', fullRange: false, hdr: false, rotate: '' })
    expect((await probeSource(rotated)).rotate).toBe('transpose=cclock')
  })

  it('renders cuts, a held frame, a gap and an overlay timeline to exactly the planned frames', async () => {
    const probe = await probeSource(clip)
    const spec: DirectSpec = {
      width: W,
      height: H,
      fps: 59.94,
      segments: [
        { kind: 'video', mediaId: 'm', startFrame: 0, frames: 12, sourceTimeUs: 333_667, sourceWidth: W, sourceHeight: H }, // frames 20..31
        { kind: 'video', mediaId: 'm', startFrame: 12, frames: 8, sourceTimeUs: 50_050, sourceWidth: W, sourceHeight: H }, // frames 3..10
        { kind: 'color', color: '#000000', startFrame: 20, frames: 4 },
        { kind: 'video', mediaId: 'm', startFrame: 24, frames: 5, sourceTimeUs: 750_750, sourceWidth: W, sourceHeight: H, still: true }, // frame 45 held
        { kind: 'video', mediaId: 'm', startFrame: 29, frames: 6, sourceTimeUs: 950_950, sourceWidth: W, sourceHeight: H } // frames 57, 58, 59, then 59 held
      ],
      overlays: [
        { frames: 10, image: 0 },
        { frames: 15, image: 1 },
        { frames: 10, image: 0 }
      ]
    }
    const sources = { m: { path: clip, probe } }
    spec.segments = refineSegments(spec, sources)
    const list = join(dir, 'overlays.ffconcat')
    writeFileSync(list, overlayConcatList(spec, [join(dir, 'blank.png'), join(dir, 'title.png')]))
    const g = buildDirectGraph(spec, sources, list)
    const out = join(dir, 'out.mp4')
    ff([...g.inputArgs, '-filter_complex', `${g.filter};[${g.outLabel}]format=yuv420p[vout]`, '-map', '[vout]', '-r', '60000/1001', '-c:v', 'libx264', '-crf', '6', out])
    const r = reds(out)
    const want = [...Array.from({ length: 12 }, (_, i) => 20 + i), ...Array.from({ length: 8 }, (_, i) => 3 + i), null, null, null, null, 45, 45, 45, 45, 45, 57, 58, 59, 59, 59, 59]
    expect(r.length).toBe(want.length)
    want.forEach((n, i) => {
      if (n == null) expect(r[i], `frame ${i} is the black gap`).toBeLessThan(8)
      else expect(Math.abs(r[i] - ((n * 4) % 256)), `output frame ${i} shows source frame ${n} (red ${r[i]})`).toBeLessThanOrEqual(5)
    })
    // The overlay (yellow box at 200,20) is on output frames 10..24 only.
    const box = ff(['-i', out, '-vf', 'format=rgb24,crop=2:2:230:36', '-f', 'rawvideo', '-'])
    const yellow = (i: number) => box[i * 12] > 180 && box[i * 12 + 1] > 180 && box[i * 12 + 2] < 90
    expect([9, 10, 24, 25].map(yellow)).toEqual([false, true, true, false])
  }, 60_000)

  it('splices frames the app rendered (a transition window) between the cuts, colours unchanged', async () => {
    const probe = await probeSource(clip)
    // What the export worker sends for a 6-frame window: RGBA frames, red = 200 + 4k.
    const frames = 6
    const rgba = Buffer.alloc(W * H * 4 * frames)
    for (let k = 0; k < frames; k++) for (let i = 0; i < W * H; i++) rgba.set([200 + 4 * k, 128, 40, 255], (k * W * H + i) * 4)
    const win = join(dir, 'win_0000.mkv')
    execFileSync(ffmpeg!, renderPartArgs(W, H, 59.94, win), { input: rgba })
    const spec: DirectSpec = {
      width: W,
      height: H,
      fps: 59.94,
      segments: [
        { kind: 'video', mediaId: 'm', startFrame: 0, frames: 10, sourceTimeUs: 0, sourceWidth: W, sourceHeight: H }, // frames 0..9
        { kind: 'render', startFrame: 10, frames },
        { kind: 'video', mediaId: 'm', startFrame: 16, frames: 8, sourceTimeUs: 500_500, sourceWidth: W, sourceHeight: H } // frames 30..37
      ],
      overlays: []
    }
    const sources = { m: { path: clip, probe } }
    spec.segments = refineSegments(spec, sources)
    const g = buildDirectGraph(spec, sources, null, [win])
    const out = join(dir, 'spliced.mp4')
    ff([...g.inputArgs, '-filter_complex', `${g.filter};[${g.outLabel}]format=yuv420p[vout]`, '-map', '[vout]', '-r', '60000/1001', '-c:v', 'libx264', '-crf', '6', out])
    const r = reds(out)
    const want = [...Array.from({ length: 10 }, (_, i) => (i * 4) % 256), ...Array.from({ length: frames }, (_, k) => 200 + 4 * k), ...Array.from({ length: 8 }, (_, i) => ((30 + i) * 4) % 256)]
    expect(r.length).toBe(want.length)
    want.forEach((v, i) => expect(Math.abs(r[i] - v), `output frame ${i}: red ${r[i]}, want ${v}`).toBeLessThanOrEqual(5))
    expect(() => buildDirectGraph(spec, sources, null, [])).toThrow(/missing rendered frames/)
  }, 60_000)

  it('rotates portrait phone video like the player does', async () => {
    const probe = await probeSource(rotated)
    const spec: DirectSpec = { width: H, height: W, fps: 30, segments: [{ kind: 'video', mediaId: 'm', startFrame: 0, frames: 10, sourceTimeUs: 0, sourceWidth: H, sourceHeight: W }], overlays: [] }
    const g = buildDirectGraph(spec, { m: { path: rotated, probe } }, null)
    const out = join(dir, 'portrait-out.mp4')
    ff([...g.inputArgs, '-filter_complex', `${g.filter};[${g.outLabel}]format=yuv420p[vout]`, '-map', '[vout]', '-r', '30', '-c:v', 'libx264', out])
    const size = execFileSync(ffprobe!, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,nb_frames', '-of', 'csv=p=0', out]).toString().trim()
    expect(size).toBe(`${H},${W},10`)
  }, 60_000)

  it.runIf(process.platform === 'darwin')('encodes the same graph with VideoToolbox on a Mac (when the machine has it)', async () => {
    const probe = await probeSource(clip)
    const spec: DirectSpec = { width: W, height: H, fps: 59.94, segments: [{ kind: 'video', mediaId: 'm', startFrame: 0, frames: 30, sourceTimeUs: 0, sourceWidth: W, sourceHeight: H }], overlays: [] }
    const g = buildDirectGraph(spec, { m: { path: clip, probe } }, null)
    const out = join(dir, 'vt.mp4')
    try {
      ff([...g.inputArgs, '-filter_complex', `${g.filter};[${g.outLabel}]format=yuv420p[vout]`, '-map', '[vout]', '-c:v', 'h264_videotoolbox', '-q:v', '60', '-profile:v', 'high', '-allow_sw', '0', out])
    } catch (err) {
      // Virtual Macs (CI) may have no hardware encoder; the app tests for that at startup.
      console.warn('VideoToolbox encode not available here:', String(err).slice(0, 300))
      return
    }
    expect(reds(out).length).toBe(30)
  }, 60_000)
})
