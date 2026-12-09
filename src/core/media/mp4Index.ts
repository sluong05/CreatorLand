/**
 * Minimal MP4 / QuickTime (.mov) sample index for the video track.
 *
 * Export decodes video sequentially with WebCodecs instead of seeking a
 * <video> element for every output frame (a seek decodes the whole GOP up to
 * the frame, which made 1080p60 exports run at ~5 fps). WebCodecs needs the
 * compressed samples, so this module reads just enough of the container: the
 * `moov` box (found by walking top-level box headers, so a `moov` at the end of
 * a multi-GB file costs a few small reads) and the video track's sample tables.
 *
 * Anything unusual (fragmented MP4, rotation matrix, non-square pixels, complex
 * edit lists, codecs other than H.264/HEVC) returns a reason instead of an
 * index, and the exporter falls back to exact <video> seeks for that clip, so
 * output never depends on guessing.
 *
 * Pure: takes a `read(offset, length)` function; unit-tested with real files
 * made by FFmpeg in tests/core/mp4Index.test.ts.
 */

export type ByteReader = (offset: number, length: number) => Promise<Uint8Array>

export interface Mp4VideoIndex {
  /** WebCodecs codec string, e.g. "avc1.640028" or "hvc1.1.6.L120.B0". */
  codec: string
  /** avcC / hvcC payload (VideoDecoderConfig.description). */
  description: Uint8Array
  codedWidth: number
  codedHeight: number
  /** Per sample, in DECODE order. */
  offsets: Float64Array
  sizes: Uint32Array
  /** Presentation time in µs (edit list applied), integer. */
  ptsUs: Float64Array
  isSync: Uint8Array
  /**
   * Colour space to force on the decoder so frames convert to RGB exactly like
   * the <video> element: the container's `colr` box when present (Chromium
   * prefers it), else for H.264 without colour info in the SPS the BT.601
   * matrix Chromium assumes for untagged video. Null = use the bitstream's.
   */
  colorSpace: ColorSpaceHint | null
}

export interface ColorSpaceHint {
  primaries: string | null
  transfer: string | null
  matrix: string | null
  fullRange: boolean
}

export type Mp4IndexResult = { ok: true; index: Mp4VideoIndex } | { ok: false; reason: string }

interface Box {
  type: string
  /** Payload start / end, relative to the buffer. */
  start: number
  end: number
}

const td = new TextDecoder('latin1')

function boxType(b: Uint8Array, at: number): string {
  return td.decode(b.subarray(at, at + 4))
}

function u32(b: Uint8Array, at: number): number {
  return ((b[at] << 24) >>> 0) + (b[at + 1] << 16) + (b[at + 2] << 8) + b[at + 3]
}

function i32(b: Uint8Array, at: number): number {
  return (b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]
}

function u64(b: Uint8Array, at: number): number {
  return u32(b, at) * 2 ** 32 + u32(b, at + 4)
}

function i64(b: Uint8Array, at: number): number {
  const hi = i32(b, at)
  return hi * 2 ** 32 + u32(b, at + 4)
}

function u16(b: Uint8Array, at: number): number {
  return (b[at] << 8) | b[at + 1]
}

/** Child boxes of the payload [start, end). */
function children(b: Uint8Array, start: number, end: number): Box[] {
  const out: Box[] = []
  let p = start
  while (p + 8 <= end) {
    let size = u32(b, p)
    const type = boxType(b, p + 4)
    let header = 8
    if (size === 1) {
      size = u64(b, p + 8)
      header = 16
    } else if (size === 0) size = end - p
    if (size < header || p + size > end) break
    out.push({ type, start: p + header, end: p + size })
    p += size
  }
  return out
}

function child(b: Uint8Array, parent: { start: number; end: number }, type: string): Box | undefined {
  return children(b, parent.start, parent.end).find((c) => c.type === type)
}

/** Find the top-level `moov` box by walking box headers. */
async function readMoov(read: ByteReader, fileSize: number): Promise<{ moov: Uint8Array } | { reason: string }> {
  let p = 0
  let sawMoof = false
  let moov: Uint8Array | null = null
  while (p + 8 <= fileSize) {
    const h = await read(p, Math.min(16, fileSize - p))
    let size = u32(h, 0)
    const type = boxType(h, 4)
    let header = 8
    if (size === 1) {
      if (h.length < 16) return { reason: 'truncated box header' }
      size = u64(h, 8)
      header = 16
    } else if (size === 0) size = fileSize - p
    if (size < header) return { reason: `bad box size at ${p}` }
    if (type === 'moov') {
      if (size > 512 * 1024 * 1024) return { reason: 'moov too large' }
      const full = await read(p, size)
      moov = full.subarray(header)
    } else if (type === 'moof') sawMoof = true
    p += size
    if (moov && sawMoof) break
  }
  if (sawMoof) return { reason: 'fragmented MP4' }
  if (!moov) return { reason: 'no moov box' }
  return { moov }
}

function hex2(n: number): string {
  return n.toString(16).padStart(2, '0').toUpperCase()
}

function reverseBits32(n: number): number {
  let r = 0
  for (let i = 0; i < 32; i++) {
    r = (r << 1) | (n & 1)
    n >>>= 1
  }
  return r >>> 0
}

/** RFC 6381 codec string for an HEVC sample entry from its hvcC payload. */
export function hevcCodecString(entryType: string, c: Uint8Array): string {
  const space = c[1] >> 6
  const tier = (c[1] >> 5) & 1
  const profile = c[1] & 0x1f
  const compat = reverseBits32(u32(c, 2))
  const level = c[12]
  const cons = Array.from(c.subarray(6, 12))
  while (cons.length && cons[cons.length - 1] === 0) cons.pop()
  let s = `${entryType}.${['', 'A', 'B', 'C'][space]}${profile}.${compat.toString(16).toUpperCase()}.${tier ? 'H' : 'L'}${level}`
  for (const x of cons) s += `.${x.toString(16).toUpperCase()}`
  return s
}

const PRIMARIES: Record<number, string> = { 1: 'bt709', 4: 'bt470m', 5: 'bt470bg', 6: 'smpte170m', 7: 'smpte240m', 8: 'film', 9: 'bt2020', 10: 'smpteST428', 11: 'smpteRP431', 12: 'smpteEG432', 22: 'jedecP22Phosphors' }
const TRANSFERS: Record<number, string> = { 1: 'bt709', 6: 'smpte170m', 7: 'smpte240m', 8: 'linear', 13: 'iec61966-2-1', 16: 'pq', 18: 'hlg' }
const MATRICES: Record<number, string> = { 0: 'rgb', 1: 'bt709', 5: 'bt470bg', 6: 'smpte170m', 7: 'smpte240m', 9: 'bt2020-ncl' }

/** `colr` box (nclx / QuickTime nclc) → colour space; undefined for ICC profiles or unknown codes. */
function parseColr(m: Uint8Array, b: Box): ColorSpaceHint | undefined {
  const kind = boxType(m, b.start)
  if (kind !== 'nclx' && kind !== 'nclc') return undefined
  const p = u16(m, b.start + 4)
  const t = u16(m, b.start + 6)
  const x = u16(m, b.start + 8)
  const fullRange = kind === 'nclx' ? (m[b.start + 10] & 0x80) !== 0 : false
  // 2 = "unspecified": treat like an untagged stream.
  if (p === 2 && t === 2 && x === 2) return undefined
  const primaries = PRIMARIES[p] ?? null
  const transfer = TRANSFERS[t] ?? null
  const matrix = MATRICES[x] ?? null
  return { primaries, transfer, matrix, fullRange }
}

/** Bit reader over an RBSP (emulation-prevention bytes removed). */
class Bits {
  private pos = 0
  private b: Uint8Array
  constructor(nal: Uint8Array) {
    const out: number[] = []
    for (let i = 0; i < nal.length; i++) {
      if (i >= 2 && nal[i] === 3 && nal[i - 1] === 0 && nal[i - 2] === 0) continue
      out.push(nal[i])
    }
    this.b = Uint8Array.from(out)
  }
  u(n: number): number {
    let v = 0
    for (let i = 0; i < n; i++) {
      const byte = this.b[this.pos >> 3]
      if (byte === undefined) throw new Error('SPS ended early')
      v = v * 2 + ((byte >> (7 - (this.pos & 7))) & 1)
      this.pos++
    }
    return v
  }
  ue(): number {
    let zeros = 0
    while (this.u(1) === 0) if (++zeros > 31) throw new Error('bad exp-golomb')
    return 2 ** zeros - 1 + this.u(zeros)
  }
  se(): number {
    const k = this.ue()
    return k & 1 ? (k + 1) / 2 : -k / 2
  }
}

/**
 * Colour signalling in an H.264 SPS (VUI). `described` = colour_description
 * present (primaries/transfer/matrix given), `fullRange` from video_signal_type.
 */
export function h264SpsColor(sps: Uint8Array): { described: boolean; fullRange: boolean } {
  const r = new Bits(sps.subarray(1)) // skip NAL header
  const profile = r.u(8)
  r.u(16) // constraint flags + level
  r.ue() // sps id
  if ([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135].includes(profile)) {
    const chroma = r.ue()
    if (chroma === 3) r.u(1)
    r.ue()
    r.ue()
    r.u(1)
    if (r.u(1)) {
      for (let i = 0; i < (chroma !== 3 ? 8 : 12); i++) {
        if (!r.u(1)) continue
        let last = 8
        let next = 8
        for (let j = 0; j < (i < 6 ? 16 : 64); j++) {
          if (next !== 0) next = (last + r.se() + 256) % 256
          last = next === 0 ? last : next
        }
      }
    }
  }
  r.ue() // log2_max_frame_num
  const poc = r.ue()
  if (poc === 0) r.ue()
  else if (poc === 1) {
    r.u(1)
    r.se()
    r.se()
    for (let i = 0, n = r.ue(); i < n; i++) r.se()
  }
  r.ue() // max refs
  r.u(1)
  r.ue() // width
  r.ue() // height
  if (!r.u(1)) r.u(1) // frame_mbs_only / mb_adaptive
  r.u(1) // direct_8x8
  if (r.u(1)) for (let i = 0; i < 4; i++) r.ue() // cropping
  if (!r.u(1)) return { described: false, fullRange: false } // no VUI
  if (r.u(1)) {
    if (r.u(8) === 255) r.u(32) // sar
  }
  if (r.u(1)) r.u(1) // overscan
  if (!r.u(1)) return { described: false, fullRange: false } // no video_signal_type
  r.u(3)
  const fullRange = r.u(1) === 1
  const described = r.u(1) === 1
  return { described, fullRange }
}

/** First SPS NAL in an avcC payload. */
function avcCSps(c: Uint8Array): Uint8Array | null {
  const n = c[5] & 0x1f
  if (n < 1 || c.length < 8) return null
  const len = u16(c, 6)
  return c.subarray(8, 8 + len)
}

/** Parse a moov payload into the first video track's sample index. */
export function parseMoov(m: Uint8Array): Mp4IndexResult {
  const root = { start: 0, end: m.length }
  const fail = (reason: string): Mp4IndexResult => ({ ok: false, reason })
  const traks = children(m, root.start, root.end).filter((c) => c.type === 'trak')
  for (const trak of traks) {
    const mdia = child(m, trak, 'mdia')
    const hdlr = mdia && child(m, mdia, 'hdlr')
    if (!mdia || !hdlr || boxType(m, hdlr.start + 8) !== 'vide') continue
    const tkhd = child(m, trak, 'tkhd')
    if (tkhd) {
      const v = m[tkhd.start]
      const mat = tkhd.start + (v === 1 ? 52 : 40)
      const a = i32(m, mat)
      const b = i32(m, mat + 4)
      const c = i32(m, mat + 12)
      const d = i32(m, mat + 16)
      if (a !== 0x10000 || b !== 0 || c !== 0 || d !== 0x10000) return fail('rotated or flipped track')
    }
    const mdhd = child(m, mdia, 'mdhd')
    if (!mdhd) return fail('no mdhd')
    const timescale = u32(m, mdhd.start + (m[mdhd.start] === 1 ? 20 : 12))
    if (!(timescale > 0)) return fail('bad timescale')
    // Edit list: only "no edit list" or a single edit that starts the media at `media_time`.
    let mediaTime = 0
    const edts = child(m, trak, 'edts')
    const elst = edts && child(m, edts, 'elst')
    if (elst) {
      const v = m[elst.start]
      const n = u32(m, elst.start + 4)
      const entries: { mediaTime: number; rate: number }[] = []
      let p = elst.start + 8
      for (let i = 0; i < n; i++) {
        if (v === 1) {
          entries.push({ mediaTime: i64(m, p + 8), rate: i32(m, p + 16) })
          p += 20
        } else {
          entries.push({ mediaTime: i32(m, p + 4), rate: i32(m, p + 8) })
          p += 12
        }
      }
      if (entries.length > 1 || (entries[0] && (entries[0].mediaTime < 0 || entries[0].rate !== 0x10000))) return fail('complex edit list')
      if (entries[0]) mediaTime = entries[0].mediaTime
    }
    const minf = child(m, mdia, 'minf')
    const stbl = minf && child(m, minf, 'stbl')
    if (!stbl) return fail('no stbl')
    const stsd = child(m, stbl, 'stsd')
    if (!stsd || u32(m, stsd.start + 4) !== 1) return fail('expected one sample description')
    const entry = children(m, stsd.start + 8, stsd.end)[0]
    if (!entry) return fail('no sample entry')
    const entryType = boxType(m, entry.start - 4)
    const codedWidth = u16(m, entry.start + 24)
    const codedHeight = u16(m, entry.start + 26)
    const ext = children(m, entry.start + 78, entry.end)
    const pasp = ext.find((e) => e.type === 'pasp')
    if (pasp && u32(m, pasp.start) !== u32(m, pasp.start + 4)) return fail('non-square pixels')
    let codec: string
    let description: Uint8Array
    const colr = ext.find((e) => e.type === 'colr')
    let colorSpace: ColorSpaceHint | null = colr ? (parseColr(m, colr) ?? null) : null
    if (entryType === 'avc1' || entryType === 'avc3') {
      const avcC = ext.find((e) => e.type === 'avcC')
      if (!avcC) return fail('no avcC')
      description = m.slice(avcC.start, avcC.end)
      codec = `${entryType}.${hex2(description[1])}${hex2(description[2])}${hex2(description[3])}`
      if (!colorSpace) {
        const sps = avcCSps(description)
        if (!sps) return fail('no SPS in avcC')
        let vui: { described: boolean; fullRange: boolean }
        try {
          vui = h264SpsColor(sps)
        } catch {
          return fail('unreadable SPS')
        }
        // Untagged: Chromium's <video> converts with BT.601; WebCodecs would assume BT.709.
        if (!vui.described) colorSpace = { primaries: null, transfer: null, matrix: 'smpte170m', fullRange: vui.fullRange }
      }
    } else if (entryType === 'hvc1' || entryType === 'hev1') {
      const hvcC = ext.find((e) => e.type === 'hvcC')
      if (!hvcC) return fail('no hvcC')
      description = m.slice(hvcC.start, hvcC.end)
      codec = hevcCodecString(entryType, description)
      // Without a colr box we'd have to parse the HEVC VUI; seeking is the safe choice.
      if (!colorSpace) return fail('HEVC without colr box')
    } else return fail(`codec ${entryType} not handled`)

    // Sample tables.
    const stsz = child(m, stbl, 'stsz')
    const stz2 = child(m, stbl, 'stz2')
    let sizes: Uint32Array
    if (stsz) {
      const fixed = u32(m, stsz.start + 4)
      const n = u32(m, stsz.start + 8)
      sizes = new Uint32Array(n)
      for (let i = 0; i < n; i++) sizes[i] = fixed || u32(m, stsz.start + 12 + i * 4)
    } else if (stz2) {
      const field = m[stz2.start + 7]
      const n = u32(m, stz2.start + 8)
      sizes = new Uint32Array(n)
      for (let i = 0; i < n; i++) {
        const at = stz2.start + 12
        sizes[i] = field === 16 ? u16(m, at + i * 2) : field === 8 ? m[at + i] : (m[at + (i >> 1)] >> (i & 1 ? 0 : 4)) & 0xf
      }
    } else return fail('no stsz')
    const count = sizes.length
    if (count === 0) return fail('no samples')

    const stco = child(m, stbl, 'stco')
    const co64 = child(m, stbl, 'co64')
    const chunkOffsets: number[] = []
    if (stco) for (let i = 0, n = u32(m, stco.start + 4); i < n; i++) chunkOffsets.push(u32(m, stco.start + 8 + i * 4))
    else if (co64) for (let i = 0, n = u32(m, co64.start + 4); i < n; i++) chunkOffsets.push(u64(m, co64.start + 8 + i * 8))
    else return fail('no chunk offsets')

    const stsc = child(m, stbl, 'stsc')
    if (!stsc) return fail('no stsc')
    const runs: { first: number; per: number }[] = []
    for (let i = 0, n = u32(m, stsc.start + 4); i < n; i++) runs.push({ first: u32(m, stsc.start + 8 + i * 12), per: u32(m, stsc.start + 12 + i * 12) })
    const offsets = new Float64Array(count)
    let s = 0
    for (let r = 0; r < runs.length && s < count; r++) {
      const lastChunk = r + 1 < runs.length ? runs[r + 1].first - 1 : chunkOffsets.length
      for (let ch = runs[r].first; ch <= lastChunk && s < count; ch++) {
        let off = chunkOffsets[ch - 1]
        for (let k = 0; k < runs[r].per && s < count; k++) {
          offsets[s] = off
          off += sizes[s]
          s++
        }
      }
    }
    if (s !== count) return fail('sample-to-chunk table does not cover all samples')

    const stts = child(m, stbl, 'stts')
    if (!stts) return fail('no stts')
    const dts = new Float64Array(count)
    let t = 0
    s = 0
    for (let i = 0, n = u32(m, stts.start + 4); i < n && s < count; i++) {
      const c = u32(m, stts.start + 8 + i * 8)
      const delta = u32(m, stts.start + 12 + i * 8)
      for (let k = 0; k < c && s < count; k++) {
        dts[s++] = t
        t += delta
      }
    }
    if (s !== count) return fail('time-to-sample table does not cover all samples')
    const ctts = child(m, stbl, 'ctts')
    const cts = Float64Array.from(dts)
    if (ctts) {
      s = 0
      for (let i = 0, n = u32(m, ctts.start + 4); i < n && s < count; i++) {
        const c = u32(m, ctts.start + 8 + i * 8)
        // Signed in both versions: iPhone HEVC writes negative offsets in a version 0 box
        // (FFmpeg reads them as signed too); unsigned put half the frames ~2^32 ticks late.
        const off = i32(m, ctts.start + 12 + i * 8)
        for (let k = 0; k < c && s < count; k++) cts[s++] += off
      }
    }
    const ptsUs = new Float64Array(count)
    for (let i = 0; i < count; i++) ptsUs[i] = Math.round(((cts[i] - mediaTime) * 1e6) / timescale)

    const isSync = new Uint8Array(count)
    const stss = child(m, stbl, 'stss')
    if (stss) {
      for (let i = 0, n = u32(m, stss.start + 4); i < n; i++) {
        const k = u32(m, stss.start + 8 + i * 4) - 1
        if (k >= 0 && k < count) isSync[k] = 1
      }
    } else isSync.fill(1)
    if (!isSync[0]) return fail('first sample is not a sync sample')
    return { ok: true, index: { codec, description, codedWidth, codedHeight, offsets, sizes, ptsUs, isSync, colorSpace } }
  }
  return fail('no video track')
}

export async function readMp4VideoIndex(read: ByteReader, fileSize: number): Promise<Mp4IndexResult> {
  const r = await readMoov(read, fileSize)
  if ('reason' in r) return { ok: false, reason: r.reason }
  return parseMoov(r.moov)
}

/**
 * Index (decode order) of the sample to show at `timeUs`: the last frame in
 * presentation order whose pts <= timeUs (the first frame when `timeUs` is
 * before every frame). This is what a paused <video> shows after a seek, except
 * inside timestamp gaps of variable-frame-rate files, where Chromium may show
 * the next frame instead; there we follow the file's timestamps.
 * `byPts` = sample indices sorted by pts.
 */
export function sampleAt(index: Pick<Mp4VideoIndex, 'ptsUs'>, byPts: Uint32Array, timeUs: number): number {
  let lo = 0
  let hi = byPts.length - 1
  if (index.ptsUs[byPts[0]] > timeUs) return byPts[0]
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (index.ptsUs[byPts[mid]] <= timeUs) lo = mid
    else hi = mid - 1
  }
  return byPts[lo]
}

export function presentationOrder(index: Pick<Mp4VideoIndex, 'ptsUs'>): Uint32Array {
  const ord = Uint32Array.from({ length: index.ptsUs.length }, (_, i) => i)
  return ord.sort((a, b) => index.ptsUs[a] - index.ptsUs[b])
}

/** Decode index of the last sync sample at or before decode index `k`. */
export function syncBefore(index: Pick<Mp4VideoIndex, 'isSync'>, k: number): number {
  for (let i = k; i > 0; i--) if (index.isSync[i]) return i
  return 0
}

/**
 * Sync sample to start decoding at so that sample `k` comes out. Usually
 * `syncBefore(k)`, but with open GOPs (HEVC CRA keyframes, as iPhones write)
 * the frames shown just before a keyframe are decoded after it and reference the
 * previous GOP: started at that keyframe the decoder drops them. So go back to a
 * sync sample that is not later than `k` on screen.
 */
export function decodeStartFor(index: Pick<Mp4VideoIndex, 'isSync' | 'ptsUs'>, k: number): number {
  let s = syncBefore(index, k)
  while (s > 0 && index.ptsUs[s] > index.ptsUs[k]) s = syncBefore(index, s - 1)
  return s
}
