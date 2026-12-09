/**
 * SequentialVideoSource against an iPhone-like HEVC file (open GOPs, B-frames,
 * negative offsets in a version 0 ctts box) with a fake VideoDecoder that, like
 * real ones, drops the leading (RASL) frames of the keyframe it started at.
 * Before the fix, exports of split iPhone clips repeated frames at clip starts.
 */
import { afterAll, beforeAll, expect, it } from 'vitest'
import { SequentialVideoSource } from '../../src/renderer/src/features/preview/render/sequentialVideo'

// Node modules loaded untyped: this folder is type-checked with the renderer's (DOM) config.
/* eslint-disable @typescript-eslint/no-explicit-any */
const load = (m: string): Promise<any> => import(m)
let file: Uint8Array
let truth: number[] = []

function nalTypes(d: Uint8Array): number[] {
  const t: number[] = []
  for (let p = 0; p + 4 < d.length; ) {
    const n = ((d[p] << 24) | (d[p + 1] << 16) | (d[p + 2] << 8) | d[p + 3]) >>> 0
    t.push((d[p + 4] >> 1) & 63)
    p += 4 + n
  }
  return t
}

class FakeFrame {
  constructor(public timestamp: number) {}
  close(): void {}
}
class FakeChunk {
  type!: string
  timestamp!: number
  data!: Uint8Array
  constructor(o: { type: string; timestamp: number; data: Uint8Array }) {
    Object.assign(this, o)
  }
}
/** Outputs in presentation order after a small reorder delay; follows HEVC's RASL rule. */
class FakeDecoder {
  static isConfigSupported = async () => ({ supported: true })
  state = 'unconfigured'
  decodeQueueSize = 0
  private pending: number[] = []
  private started = false
  private noRasl = false
  constructor(private cb: { output: (f: FakeFrame) => void }) {}
  addEventListener(): void {}
  configure(): void {
    this.state = 'configured'
  }
  decode(c: FakeChunk): void {
    const vcl = nalTypes(c.data).find((x) => x < 32)!
    if (!this.started && c.type !== 'key') throw new Error('first chunk is not a keyframe')
    if (vcl >= 16 && vcl <= 21) this.noRasl = !this.started || vcl !== 21 // CRA starting a stream, or IDR/BLA
    this.started = true
    if ((vcl === 8 || vcl === 9) && this.noRasl) return // references the GOP before our start
    this.pending.push(c.timestamp)
    this.pending.sort((a, b) => a - b)
    while (this.pending.length > 4) this.emit()
  }
  private emit(): void {
    const ts = this.pending.shift()!
    queueMicrotask(() => this.cb.output(new FakeFrame(ts)))
  }
  async flush(): Promise<void> {
    while (this.pending.length) this.emit()
    await new Promise((r) => setTimeout(r, 0))
  }
  close(): void {
    this.state = 'closed'
  }
}

const g = globalThis as Record<string, unknown>
const saved = { fetch: g.fetch, VideoDecoder: g.VideoDecoder, EncodedVideoChunk: g.EncodedVideoChunk }

beforeAll(async () => {
  const { execFileSync } = await load('node:child_process')
  const { mkdtempSync, readFileSync } = await load('node:fs')
  const { tmpdir } = await load('node:os')
  const { join } = await load('node:path')
  const ffmpegPath = (await load('ffmpeg-static')).default
  const ffprobe = (await load('@ffprobe-installer/ffprobe')).default
  const out = join(mkdtempSync(join(tmpdir(), 'seqvideo-')), 'iphone-like.mp4')
  execFileSync(ffmpegPath, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30', '-t', '6', '-c:v', 'libx265', '-x265-params', 'keyint=30:min-keyint=30:open-gop=1:bframes=3:log-level=error', '-tag:v', 'hvc1', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', 'negative_cts_offsets', out])
  const buf = readFileSync(out)
  const at = buf.indexOf('ctts')
  file = new Uint8Array(buf)
  file[at + 4] = 0 // version 0 with negative offsets, as iPhones write
  const pk = JSON.parse(execFileSync(ffprobe.path, ['-v', 'error', '-select_streams', 'v', '-show_entries', 'packet=pts_time', '-of', 'json', out]).toString()).packets as { pts_time: string }[]
  // (ffprobe read the version 1 original; the patched copy must index the same.)
  truth = pk.map((p) => Math.round(Number(p.pts_time) * 1e6)).sort((a, b) => a - b)
  g.fetch = async (_url: string, init: { headers: { Range: string } }) => {
    const m = /bytes=(\d+)-(\d+)/.exec(init.headers.Range)!
    const a = Number(m[1])
    const b = Number(m[2])
    const body = file.subarray(a, Math.min(b + 1, file.length))
    return { status: 206, headers: { get: () => `bytes ${a}-${b}/${file.length}` }, arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.length) }
  }
  g.VideoDecoder = FakeDecoder
  g.EncodedVideoChunk = FakeChunk
}, 60_000)

afterAll(() => Object.assign(g, saved))

/** pts (µs) of the frame a paused <video> shows at `t` seconds. */
function expected(t: number): number {
  const target = Math.trunc((t + 0.001) * 1e6)
  let r = truth[0]
  for (const x of truth) if (x <= target) r = x
  return r
}

it('shows every frame right from a clip start anywhere in an open-GOP iPhone-style file', async () => {
  const wrong: string[] = []
  // Starts on keyframes, on frames shown just before a keyframe (leading frames), and in between.
  for (let start = 0; start < 4.5; start += 0.1 + 1 / 90) {
    const s = await SequentialVideoSource.open('clmedia://x/iphone-like.mp4')
    expect(s).not.toBeNull()
    for (let i = 0; i < 45; i++) {
      const t = start + i / 30
      const f = await s!.frameAt(t)
      if (f.timestamp !== expected(t)) wrong.push(`${t.toFixed(3)}: got ${f.timestamp} want ${expected(t)}`)
    }
    s!.close()
  }
  expect(wrong).toEqual([])
}, 60_000)
