import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegPath from 'ffmpeg-static'
import ffprobe from '@ffprobe-installer/ffprobe'
import { beforeAll, describe, expect, it } from 'vitest'
import { decodeStartFor, h264SpsColor, hevcCodecString, presentationOrder, readMp4VideoIndex, sampleAt, syncBefore, type Mp4IndexResult } from '../../src/core/media/mp4Index'

const dir = mkdtempSync(join(tmpdir(), 'mp4index-'))
const ff = (args: string[]) => execFileSync(ffmpegPath as unknown as string, ['-v', 'error', '-y', ...args])
const src = 'testsrc2=s=320x180:r=60000/1001:d=2'

async function index(file: string): Promise<Mp4IndexResult> {
  const buf = readFileSync(join(dir, file))
  let reads = 0
  const r = await readMp4VideoIndex(async (o, l) => {
    reads++
    return buf.subarray(o, o + l)
  }, buf.length)
  expect(reads).toBeLessThan(20) // walks box headers; never reads the media data
  return r
}

/** ffprobe's view of the video packets (decode order): pts µs, size, pos, keyframe. */
function packets(file: string) {
  const out = execFileSync(ffprobe.path, ['-v', 'error', '-select_streams', 'v', '-show_entries', 'packet=pts_time,size,pos,flags', '-of', 'json', join(dir, file)])
  return (JSON.parse(out.toString()).packets as { pts_time: string; size: string; pos: string; flags: string }[]).map((p) => ({
    pts: Math.round(Number(p.pts_time) * 1e6),
    size: Number(p.size),
    pos: Number(p.pos),
    key: p.flags.startsWith('K')
  }))
}

beforeAll(() => {
  const x264 = ['-c:v', 'libx264', '-g', '30', '-bf', '3', '-pix_fmt', 'yuv420p']
  ff(['-f', 'lavfi', '-i', src, ...x264, join(dir, 'bframes.mov')])
  ff(['-f', 'lavfi', '-i', src, ...x264, '-movflags', '+faststart', join(dir, 'faststart.mp4')])
  ff(['-f', 'lavfi', '-i', src, ...x264, '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', join(dir, 'tagged.mov')])
  ff(['-f', 'lavfi', '-i', src, '-c:v', 'libx264', '-pix_fmt', 'yuvj420p', join(dir, 'fullrange.mp4')])
  ff(['-display_rotation', '90', '-i', join(dir, 'bframes.mov'), '-c', 'copy', join(dir, 'rotated.mov')])
  ff(['-f', 'lavfi', '-i', src, ...x264, '-movflags', 'frag_keyframe+empty_moov', join(dir, 'fragmented.mp4')])
  ff(['-f', 'lavfi', '-i', src, '-c:v', 'mpeg4', join(dir, 'mpeg4.mp4')])
  // Like iPhone HEVC: open GOPs (CRA keyframes with leading RASL frames), B-frames and
  // negative composition offsets written in a VERSION 0 ctts box.
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30', '-t', '4', '-c:v', 'libx265', '-x265-params', 'keyint=30:min-keyint=30:open-gop=1:bframes=3:log-level=error', '-tag:v', 'hvc1', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', 'negative_cts_offsets', join(dir, 'opengop.mp4')])
  const og = readFileSync(join(dir, 'opengop.mp4'))
  const at = og.indexOf('ctts')
  expect(og[at + 4]).toBe(1)
  og[at + 4] = 0
  writeFileSync(join(dir, 'opengop-v0.mp4'), og)
}, 60_000)

describe('readMp4VideoIndex', () => {
  it('indexes H.264 with B-frames exactly like ffprobe (sizes, offsets, pts with the edit list applied, keyframes)', async () => {
    for (const file of ['bframes.mov', 'faststart.mp4']) {
      const r = await index(file)
      if (!r.ok) throw new Error(r.reason)
      const ix = r.index
      expect(ix.codec).toMatch(/^avc1\.64/)
      expect([ix.codedWidth, ix.codedHeight]).toEqual([320, 180])
      const pk = packets(file)
      expect(ix.sizes.length).toBe(pk.length)
      pk.forEach((p, i) => {
        expect(ix.sizes[i]).toBe(p.size)
        expect(ix.offsets[i]).toBe(p.pos)
        expect(Math.abs(ix.ptsUs[i] - p.pts)).toBeLessThanOrEqual(1)
        expect(!!ix.isSync[i]).toBe(p.key)
      })
      // B-frames: decode order differs from presentation order; first presented frame is at 0.
      const ord = presentationOrder(ix)
      expect(ix.ptsUs[ord[0]]).toBe(0)
      expect(Array.from(ord).some((v, i) => v !== i)).toBe(true)
    }
  })

  it('picks the frame a paused video shows and the keyframe to restart from', async () => {
    const r = await index('bframes.mov')
    if (!r.ok) throw new Error(r.reason)
    const ix = r.index
    const ord = presentationOrder(ix)
    const frame = (n: number) => Math.round((n * 1001 * 1e6) / 60000) // pts of frame n
    expect(ix.ptsUs[sampleAt(ix, ord, frame(10))]).toBe(frame(10))
    expect(ix.ptsUs[sampleAt(ix, ord, frame(10) - 1)]).toBe(frame(9))
    expect(ix.ptsUs[sampleAt(ix, ord, -5)]).toBe(0)
    expect(ix.ptsUs[sampleAt(ix, ord, 99e6)]).toBe(frame(ix.ptsUs.length - 1))
    const k = sampleAt(ix, ord, frame(45))
    const s = syncBefore(ix, k)
    expect(ix.isSync[s]).toBe(1)
    expect(s).toBeLessThanOrEqual(k)
    expect(ix.ptsUs[s]).toBe(frame(30)) // GOP of 30
  })

  it('reads negative composition offsets in a version 0 ctts box as signed (iPhone HEVC)', async () => {
    const r = await index('opengop-v0.mp4')
    if (!r.ok) throw new Error(r.reason)
    expect(r.index.codec).toMatch(/^hvc1\./)
    const pk = packets('opengop.mp4')
    expect(r.index.ptsUs.length).toBe(pk.length)
    pk.forEach((p, i) => expect(Math.abs(r.index.ptsUs[i] - p.pts)).toBeLessThanOrEqual(1))
  })

  it('restarts decoding at a keyframe that is not later on screen than the wanted frame (open GOP)', async () => {
    const r = await index('opengop-v0.mp4')
    if (!r.ok) throw new Error(r.reason)
    const ix = r.index
    let leading = 0
    for (let k = 0; k < ix.ptsUs.length; k++) {
      const s = decodeStartFor(ix, k)
      expect(s === 0 || ix.isSync[s] === 1).toBe(true)
      expect(s).toBeLessThanOrEqual(k)
      if (s > 0) expect(ix.ptsUs[s]).toBeLessThanOrEqual(ix.ptsUs[k])
      if (s !== syncBefore(ix, k)) leading++
    }
    expect(leading).toBeGreaterThan(0) // the file does have frames shown before their keyframe
  })

  it('reads colour signalling: untagged → BT.601 like Chromium, tagged → colr, full range', async () => {
    const untagged = await index('bframes.mov')
    expect(untagged.ok && untagged.index.colorSpace).toEqual({ primaries: null, transfer: null, matrix: 'smpte170m', fullRange: false })
    const tagged = await index('tagged.mov')
    expect(tagged.ok && tagged.index.colorSpace).toEqual({ primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false })
    const full = await index('fullrange.mp4')
    expect(full.ok && full.index.colorSpace?.fullRange).toBe(true)
  })

  it('refuses what it cannot reproduce exactly (exporter then seeks)', async () => {
    expect(await index('rotated.mov')).toEqual({ ok: false, reason: 'rotated or flipped track' })
    expect(await index('fragmented.mp4')).toEqual({ ok: false, reason: 'fragmented MP4' })
    const m4 = await index('mpeg4.mp4')
    expect(m4.ok).toBe(false)
  })
})

describe('codec helpers', () => {
  it('builds RFC 6381 HEVC strings', () => {
    // Main profile, level 4.0 (120), progressive source flag: typical iPhone 1080p.
    const c = new Uint8Array(23)
    c[1] = 0x01 // space 0, tier main, profile 1
    c.set([0x60, 0, 0, 0], 2) // compat flags: profiles 1 and 2
    c[6] = 0x90 // constraint flags
    c[12] = 120
    expect(hevcCodecString('hvc1', c)).toBe('hvc1.1.6.L120.90')
  })

  it('parses SPS colour description and range', () => {
    // Baseline SPS with VUI: video_signal_type present, full range, colour description present.
    // Built by hand: profile 66, level 30, sps id 0, log2_max_frame_num-4=0, poc type 2,
    // 1 ref, no gaps, 20x12 MBs, frame_mbs_only, direct8x8, no crop, VUI.
    const bits = '1' + '1' + '011' + '1' + '1' + '000010101' + '000011101' + '1' + '1' + '0' + '1' + '0' + '0' + '1' + '101' + '1' + '1' + '00000001' + '00000001' + '00000001'
    const bytes = [0x67, 66, 0, 30]
    const padded = bits + '1' + '0'.repeat((8 - ((bits.length + 1) % 8)) % 8)
    for (let i = 0; i < padded.length; i += 8) bytes.push(parseInt(padded.slice(i, i + 8), 2))
    expect(h264SpsColor(Uint8Array.from(bytes))).toEqual({ described: true, fullRange: true })
  })
})
