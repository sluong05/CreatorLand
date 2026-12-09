/**
 * Direct (FFmpeg-native) export: builds the filter graph for a plan made by
 * core/export/directPlan.ts. FFmpeg decodes and trims each base video segment
 * itself; overlays (titles, scoreboards, logos) arrive as PNGs drawn once per
 * state by the app's compositor and are composited by FFmpeg.
 *
 * Frame choice matches the paused preview exactly: for a segment whose first
 * output frame shows source time s, the preview shows the last source frame
 * with pts <= trunc(s + 1 ms). We find that frame (p0) from the file's packet
 * timestamps, trim the decoded stream to start at it, and shift timestamps so
 * that FFmpeg's `fps=…:round=down` picks, for every later output frame k, the
 * last frame with pts <= s + 1 ms + k/fps — the same rule.
 *
 * Rendered windows (transitions, picture-in-picture, effects: `render`
 * segments) arrive as short lossless FFV1 files the app's frame renderer made,
 * already converted to BT.709 limited-range YUV exactly like the frame-by-frame
 * export (`renderPartArgs`), and are spliced in between the cuts.
 *
 * Colour: the base stays in YUV; it is converted to BT.709 limited range (what
 * the frame-renderer export writes) from the source matrix, which follows
 * Chromium: BT.709 when tagged, else BT.601. Overlays are converted from sRGB
 * with BT.709 and alpha-blended by `overlay`.
 *
 * `buildDirectGraph` is pure and unit-tested (tests/main/directGraph.test.ts).
 */
import { fpsRational, exactFps } from '../../shared/export'
import type { BlurStage, DirectPlacement, DirectSegment } from '../../core/export/directPlan'
export type { BlurStage }
import { runTool } from '../services/ffmpeg'

export interface DirectSpec {
  /** Size of the rendered picture (project canvas × render scale). */
  width: number
  height: number
  fps: number
  segments: DirectSegment[]
  /** Overlay timeline: each entry covers `frames` output frames with image `image` (index of a PNG the worker sent). */
  overlays: { frames: number; image: number }[]
  /** Shown on the finished job when the direct render is used. */
  note?: string
  /**
   * How Chromium shows each HLG source on an SDR canvas, sampled by the worker
   * through the source's own decoder (core/export/hlgProbe.ts): size³ RGB bytes
   * over the 10-bit code values (red = Cr fastest, green = Y, blue = Cb).
   * `hdrLutOf[mediaId]` = index into `hdrLuts`.
   */
  hdrLuts?: { size: number; data: Uint8Array; smoothChroma?: boolean }[]
  hdrLutOf?: Record<string, number>
  /**
   * Blur regions FFmpeg applies on the base (core/export/directPlan.ts
   * `DirectBlurGroup`): each state is a list of stages, applied in order; a
   * stage Gaussian-blurs the w×h crop at (x, y) and lays it back through the
   * mask (image index, alpha = coverage × opacity, drawn by the app's own
   * compositor) covering the same crop.
   */
  blurStates?: { stages: BlurStage[] }[]
  /** Blur timeline: each entry covers `frames` output frames with state `state` (-1 = none). */
  blurs?: { frames: number; state: number }[]
}


/** An HLG tone-map table written as .cube, and how the decoder path upsamples chroma. */
export interface HlgLut {
  file: string
  smoothChroma: boolean
}

export interface SourceProbe {
  /** Video frame presentation times (µs), ascending. */
  ptsUs: Float64Array
  /** Filters that apply the track's display rotation (phone video), '' for none, null = not expressible. */
  rotate: string | null
  matrix: 'bt709' | 'bt601' | 'bt2020'
  fullRange: boolean
  /** PQ / HLG footage: Chromium tone-maps it (direct only with the worker's HLG tone-map LUT). */
  hdr: boolean
  /** HDR transfer, null for SDR. */
  transfer?: 'hlg' | 'pq' | null
  /** ffprobe codec_name of the video stream. */
  codec?: string
}

/** What FFmpeg's own auto-rotation inserts for a display-matrix rotation (ffprobe's `rotation`, degrees). */
export function rotationFilter(rotation: number): string | null {
  const theta = (((-rotation % 360) + 360) % 360)
  if (Math.abs(theta) < 1 || Math.abs(theta - 360) < 1) return ''
  if (Math.abs(theta - 90) < 1) return 'transpose=clock'
  if (Math.abs(theta - 180) < 1) return 'hflip,vflip'
  if (Math.abs(theta - 270) < 1) return 'transpose=cclock'
  return null
}

/**
 * Display rotation of a video stream as ffprobe reports it: the display matrix's `rotation`
 * (side data), or on older ffprobe builds only the `rotate` tag, which has the opposite sign.
 */
export function streamRotation(st: { side_data_list?: { rotation?: number | string }[]; tags?: { rotate?: string } }): number {
  const side = st.side_data_list?.find((d) => d.rotation != null)?.rotation
  if (side != null && Number.isFinite(Number(side))) return Number(side)
  const tag = Number(st.tags?.rotate)
  return Number.isFinite(tag) ? -tag : 0
}

/** Escape a value for use as a filter option inside -filter_complex (option level, then graph level). */
export function filterValue(v: string): string {
  return v.replace(/[\\':]/g, '\\$&').replace(/[\\'[\],;]/g, '\\$&')
}

const probeCache = new Map<string, Promise<SourceProbe>>()

/** Frame timestamps and colour signalling of a file's first video stream (cached per path). */
export function probeSource(path: string): Promise<SourceProbe> {
  let p = probeCache.get(path)
  if (!p) {
    p = (async () => {
      // Plain -show_streams: section names for -show_entries differ between ffprobe versions
      // (the Mac build's ffprobe has no `stream_side_data`).
      const info = JSON.parse(await runTool('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_streams', '-of', 'json', path])) as {
        streams?: { codec_name?: string; color_space?: string; color_range?: string; color_transfer?: string; side_data_list?: { rotation?: number | string }[]; tags?: { rotate?: string } }[]
      }
      const st = info.streams?.[0]
      if (!st) throw new Error('no video stream')
      const csv = await runTool('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', path], {
        timeoutMs: 180_000,
        maxBuffer: 256 * 1024 * 1024
      })
      const pts = csv
        .split('\n')
        .map((l) => parseFloat(l))
        .filter((x) => Number.isFinite(x))
        .map((x) => Math.round(x * 1e6))
      if (!pts.length) throw new Error('no video frames')
      const ptsUs = Float64Array.from(pts).sort()
      const cs = st.color_space ?? ''
      const matrix = cs === 'bt709' ? 'bt709' : cs.startsWith('bt2020') ? 'bt2020' : 'bt601'
      const tr = st.color_transfer ?? ''
      return { ptsUs, rotate: rotationFilter(streamRotation(st)), matrix, fullRange: st.color_range === 'pc', hdr: tr === 'smpte2084' || tr === 'arib-std-b67', transfer: tr === 'arib-std-b67' ? 'hlg' : tr === 'smpte2084' ? 'pq' : null, codec: st.codec_name } as SourceProbe
    })()
    probeCache.set(path, p)
    p.catch(() => probeCache.delete(path))
  }
  return p
}

/** pts (µs) of the frame a paused <video> shows at target time `targetUs` (last pts <= target, else the first). */
export function shownPts(ptsUs: Float64Array, targetUs: number): number {
  let lo = 0
  let hi = ptsUs.length - 1
  if (ptsUs[0] > targetUs) return ptsUs[0]
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (ptsUs[mid] <= targetUs) lo = mid
    else hi = mid - 1
  }
  return ptsUs[lo]
}

/** Index of the frame `shownPts` returns. */
function shownIndex(ptsUs: Float64Array, targetUs: number): number {
  let lo = 0
  let hi = ptsUs.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (ptsUs[mid] <= targetUs) lo = mid
    else hi = mid - 1
  }
  return lo
}

/** Exactly what a <video> seek lands on: currentTime = t + 1 ms (as a double), truncated to µs. */
const seekTarget = (sourceUs: number) => Math.trunc((sourceUs / 1e6 + 0.001) * 1e6)

/** 0.1 µs ticks added to (pts − p0) so `fps=round=down` follows the renderer's frame rule (see buildDirectGraph). */
const ptsShift = (F: number, d: number) => Math.round((1e6 / F - d - 0.5) * 10)

/**
 * Split video segments wherever FFmpeg's constant-rate pick (one shift per
 * segment) would differ from the renderer's per-frame pick. That only happens
 * when a source frame sits exactly on a seek target (59.94 fps footage at 30 fps,
 * 1 s in), where the renderer's double arithmetic decides either way.
 */
export function refineSegments(spec: DirectSpec, sources: Record<string, { probe: SourceProbe }>): DirectSegment[] {
  const F = exactFps(spec.fps)
  const out: DirectSegment[] = []
  const at = (i: number) => Math.round((i * 1e6) / F)
  for (const s of spec.segments) {
    const pts = s.kind === 'video' ? sources[s.mediaId]?.probe.ptsUs : null
    if (s.kind !== 'video' || !pts || s.still) {
      out.push(s)
      continue
    }
    const srcAt = (k: number) => s.sourceTimeUs + at(s.startFrame + k) - at(s.startFrame)
    let k0 = 0 // first frame of the current piece
    let i0 = shownIndex(pts, seekTarget(srcAt(0)))
    let shift = ptsShift(F, Math.max(0, seekTarget(srcAt(0)) - pts[i0]))
    let cur = i0
    const cut = (k: number) => out.push({ ...s, startFrame: s.startFrame + k0, frames: k - k0, sourceTimeUs: srcAt(k0), ...(s.place ? { place: slicePlace(s.place, k0, k) } : {}) })
    for (let k = 1; k < s.frames; k++) {
      const want = shownIndex(pts, seekTarget(srcAt(k)))
      // FFmpeg: last frame whose shifted time, in output frames, floors to <= k - k0.
      while (cur + 1 < pts.length && Math.floor((((pts[cur + 1] - pts[i0]) * 10 + shift) * F) / 1e7) <= k - k0) cur++
      if (cur !== want) {
        cut(k)
        k0 = k
        i0 = cur = want
        shift = ptsShift(F, Math.max(0, seekTarget(srcAt(k)) - pts[i0]))
      }
    }
    cut(s.frames)
  }
  return out
}

const slicePlace = (p: DirectPlacement, a: number, b: number): DirectPlacement => ({ ...p, x: p.x.slice(a, b), y: p.y.slice(a, b) })

/**
 * FFmpeg expression of the output frame number `n` whose value is `v[n]` for
 * every frame of the segment (integers). Follow-cam paths are piecewise linear
 * (linear keyframes), so the sequence is cut into runs where
 * floor(c + s·(n − k0) + 0.5) gives every value (s chosen in the middle of the
 * slopes that work, so double rounding can't flip a pixel), and the runs are
 * picked by a balanced if(lt(n, k), …) tree.
 */
export function frameSequenceExpr(v: readonly number[]): string {
  if (!v.length) return '0'
  const runs: { k0: number; c: number; s: number }[] = []
  let k0 = 0
  while (k0 < v.length) {
    const c = v[k0]
    let lo = -Infinity
    let hi = Infinity
    let k = k0 + 1
    for (; k < v.length; k++) {
      const d = k - k0
      const nlo = Math.max(lo, (v[k] - c - 0.5 + 1e-4) / d)
      const nhi = Math.min(hi, (v[k] - c + 0.5 - 1e-4) / d)
      if (nlo > nhi) break
      lo = nlo
      hi = nhi
    }
    const s = k === k0 + 1 ? 0 : lo === -Infinity ? hi : hi === Infinity ? lo : (lo + hi) / 2
    runs.push({ k0, c, s })
    k0 = k
  }
  const num = (x: number) => (Number.isInteger(x) ? String(x) : x.toPrecision(12).replace(/\.?0+$/, ''))
  const leaf = (r: { k0: number; c: number; s: number }) => (r.s === 0 ? num(r.c) : `floor(${num(r.c + 0.5)}+${num(r.s)}*(n-${r.k0}))`)
  const tree = (a: number, b: number): string => {
    if (b - a === 1) return leaf(runs[a])
    const m = (a + b) >> 1
    return `if(lt(n,${runs[m].k0}),${tree(a, m)},${tree(m, b)})`
  }
  return tree(0, runs.length)
}

/** Evaluate `frameSequenceExpr` the way FFmpeg does (unit tests). */
export function evalFrameSequenceExpr(expr: string, n: number): number {
  // Small recursive evaluator for the subset frameSequenceExpr emits.
  let i = 0
  const eat = (t: string) => {
    if (!expr.startsWith(t, i)) throw new Error(`expected ${t} at ${i}`)
    i += t.length
  }
  const number = () => {
    const m = /^-?[0-9.e+-]+/.exec(expr.slice(i))
    if (!m) throw new Error(`number at ${i}`)
    // the regex may swallow a following '+': back off to a valid number
    let txt = m[0]
    while (txt.length && !Number.isFinite(Number(txt))) txt = txt.slice(0, -1)
    i += txt.length
    return Number(txt)
  }
  const node = (): number => {
    if (expr.startsWith('if(lt(n,', i)) {
      eat('if(lt(n,')
      const k = number()
      eat('),')
      const a = node()
      eat(',')
      const b = node()
      eat(')')
      return n < k ? a : b
    }
    if (expr.startsWith('floor(', i)) {
      eat('floor(')
      const c = number()
      eat('+')
      const sl = number()
      eat('*(n-')
      const k0 = number()
      eat('))')
      return Math.floor(c + sl * (n - k0))
    }
    return number()
  }
  return node()
}

/**
 * Filters that put a segment's picture (already scaled to its box, `bw×bh`)
 * where the preview draws it: padded where it leaves the canvas uncovered,
 * then a W×H crop that moves every frame (`n` = frame of the segment).
 * Positions round to whole output pixels (the preview draws at sub-pixel
 * positions: at most half a pixel apart). `bars`: the uncovered parts are
 * transparent (yuva420p) for a coloured background laid under it (pad's own
 * RGB → YUV matrix differs between FFmpeg versions; black is the same in all).
 */
export function placementFilters(p: DirectPlacement, frames: number, W: number, H: number, bw: number, bh: number): { filters: string[]; bars: boolean } {
  // Integer top-left of the box per frame: the box centre stays where the preview has it.
  const ox: number[] = []
  const oy: number[] = []
  for (let k = 0; k < frames; k++) {
    const x = p.x[Math.min(k, p.x.length - 1)] ?? 0
    const y = p.y[Math.min(k, p.y.length - 1)] ?? 0
    ox.push(Math.round(x * W + (p.w * W - bw) / 2))
    oy.push(Math.round(y * H + (p.h * H - bh) / 2))
  }
  // Room around the box where it doesn't cover the canvas (even amounts for 4:2:0).
  const even = (v: number) => Math.max(0, Math.ceil(v / 2) * 2)
  const padL = even(Math.max(...ox))
  const padT = even(Math.max(...oy))
  const padR = even(Math.max(...ox.map((x) => W - x - bw)))
  const padB = even(Math.max(...oy.map((y) => H - y - bh)))
  const filters: string[] = []
  const padded = !!(padL || padT || padR || padB)
  const bars = padded && !/^#?0{6}$/.test(p.background.trim())
  if (padded) {
    if (bars) filters.push('format=yuva420p')
    filters.push(`pad=w=${bw + padL + padR}:h=${bh + padT + padB}:x=${padL}:y=${padT}:color=${bars ? 'black@0' : 'black'}`)
  }
  const cx = ox.map((x) => padL - x)
  const cy = oy.map((y) => padT - y)
  filters.push(`crop=w=${W}:h=${H}:x=${filterValue(frameSequenceExpr(cx))}:y=${filterValue(frameSequenceExpr(cy))}:exact=1`)
  return { filters, bars }
}

/** Decoder threads per cut (only one cut decodes at a time). */
const DECODE_THREADS = 4

const sec = (us: number) => (us / 1e6).toFixed(6)

function hexColor(c: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(c.trim())
  return m ? `0x${m[1]}` : '0x000000'
}

export interface DirectGraph {
  /** Input arguments (in order); input i is referenced as [i:v]. */
  inputArgs: string[]
  /** filter_complex body ending in [`outLabel`]. */
  filter: string
  outLabel: string
  inputCount: number
}

/**
 * Build inputs + filter graph. `sources[mediaId]` = file path and probe;
 * `overlayList` = path of an ffconcat file listing the overlay PNGs (null when
 * no overlay is ever visible).
 */
export function buildDirectGraph(
  spec: DirectSpec,
  sources: Record<string, { path: string; probe: SourceProbe }>,
  overlayList: string | null,
  /** File of each `render` segment, in order. */
  renders: string[] = [],
  /** .cube file per HLG source (mediaId) mapping its code values to the preview's SDR look (`hlgLutCube`). */
  hlgLuts: Record<string, HlgLut> = {},
  /** PNG path of each image index (blur-region masks). */
  images: string[] = []
): DirectGraph {
  const F = exactFps(spec.fps)
  const fr = fpsRational(spec.fps)
  const W = spec.width
  const H = spec.height
  const inputArgs: string[] = []
  const chains: string[] = []
  const labels: string[] = []
  let input = 0
  let part = 0
  spec.segments.forEach((s, k) => {
    const out = `s${k}`
    labels.push(`[${out}]`)
    if (s.kind === 'render') {
      const file = renders[part++]
      if (!file) throw new Error('missing rendered frames')
      chains.push(`movie=filename=${filterValue(file)}:dec_threads=${DECODE_THREADS},setpts=PTS-STARTPTS,format=yuv420p,tpad=stop=-1:stop_mode=clone,trim=end_frame=${s.frames},setsar=1[${out}]`)
      return
    }
    if (s.kind === 'color') {
      chains.push(
        `color=c=${hexColor(s.color)}:s=${W}x${H}:r=${fr},trim=end_frame=${s.frames},format=rgb24,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setsar=1[${out}]`
      )
      return
    }
    const src = sources[s.mediaId]
    if (!src) throw new Error(`no source for ${s.mediaId}`)
    const target = seekTarget(s.sourceTimeUs)
    const p0 = shownPts(src.probe.ptsUs, target)
    const d = Math.max(0, target - p0) // µs between the shown frame and the target
    // A `movie` source per cut (not an input per cut): it decodes only when the concat filter
    // asks, so idle cuts hold no frames (inputs read ahead ~100 MB each at 1080p). Its timestamps
    // are the file's own; it does not apply the display rotation, so that is added here.
    const seek = Math.max(0, p0 - 3_000_000)
    const source = `movie=filename=${filterValue(src.path)}${seek > 0 ? `:seek_point=${sec(seek)}` : ''}:dec_threads=${DECODE_THREADS}`
    // Timestamps in whole µs from p0 (as probed), then in 0.1 µs ticks, shifted so that
    // fps round=down picks, for output frame k, the last frame with pts <= p0 + d + round(k/F µs):
    // the renderer's rule. The 0.5 µs keeps exact ties (59.94 → 30 fps) on the right side.
    const offset = ptsShift(F, d)
    // To 8-bit BT.709 limited range at the output size. The common case (untagged or BT.601
    // phone/camera footage) uses `colormatrix`: as fast as swscale's default conversion and as
    // accurate as its slow exact one (which would halve the export speed).
    // A picture that doesn't exactly fill the canvas (follow-cam, zoom, bars) is scaled to its box, then placed.
    const place = s.place
    const SW = place ? Math.max(1, Math.round(place.w * W)) : W
    const SH = place ? Math.max(1, Math.round(place.h * H)) : H
    const placed = place ? placementFilters(place, s.frames, W, H, SW, SH) : null
    // Placed pictures are usually enlarged (fill + zoom): Mitchell–Netravali cubic like the
    // canvas' 'high' quality drawImage (FFmpeg's default bicubic is sharper).
    const cubic = place ? 'bicubic:param0=0.3333:param1=0.3333' : 'bicubic'
    const size = `scale=${SW}:${SH}:flags=${cubic}:in_color_matrix=bt709:out_color_matrix=bt709:in_range=tv:out_range=tv`
    // HLG: Chromium's own tone mapping, sampled by the worker as a 3D LUT indexed by the
    // code values (core/export/hlgProbe.ts): chroma upsampled like the decoder path does it
    // (nearest in Chromium's software path, bilinear for VideoToolbox frames), the YUV planes relabelled as G/B/R for lut3d (nothing clipped before the table),
    // then scaled and converted to BT.709 limited like the frame-by-frame export.
    const hlgLut = hlgLuts[s.mediaId]
    const hlg = src.probe.hdr
      ? (() => {
          if (src.probe.transfer !== 'hlg' || src.probe.matrix !== 'bt2020' || src.probe.fullRange || !hlgLut) throw new Error('HDR footage')
          return [
            `scale=flags=${hlgLut.smoothChroma ? 'bilinear' : 'neighbor'}`,
            `format=yuv444p16le`,
            `mergeplanes=0x000102:gbrp16le`,
            `lut3d=file=${filterValue(hlgLut.file)}:interp=tetrahedral`,
            `scale=${SW}:${SH}:flags=${cubic}:out_color_matrix=bt709:out_range=tv`,
            `format=yuv420p`
          ]
        })()
      : null
    const toBt709 = hlg ? hlg : src.probe.fullRange
      ? [`scale=${SW}:${SH}:flags=${place ? 'bicubic+accurate_rnd+full_chroma_int:param0=0.3333:param1=0.3333' : 'bicubic+accurate_rnd+full_chroma_int'}:in_color_matrix=${src.probe.matrix}:out_color_matrix=bt709:in_range=pc:out_range=tv`, `format=yuv420p`]
      : src.probe.matrix === 'bt601'
        ? [`format=yuv420p`, `colormatrix=bt601:bt709`, size, `format=yuv420p`]
        : [size, `format=yuv420p`]
    // One output frame, or starting on the file's last frame: a single picture.
    const still = s.still || s.frames === 1 || p0 === src.probe.ptsUs[src.probe.ptsUs.length - 1]
    const pick = still
      ? [`trim=end_frame=1`, `loop=loop=-1:size=1`, `trim=end_frame=${s.frames}`]
      : [
          `settb=AVTB`,
          `setpts=PTS-STARTPTS`,
          `settb=1/10000000`,
          `setpts=PTS+${offset}`,
          // eof_action=pass: the file's last frame is still placed when nothing follows it.
          `fps=${fr}:round=down:start_time=0:eof_action=pass`,
          `tpad=stop=-1:stop_mode=clone`,
          `trim=end_frame=${s.frames}`
        ]
    chains.push(
      [
        source,
        `trim=start=${sec(p0 - 50)}`,
        ...pick,
        ...(src.probe.rotate ? [src.probe.rotate] : []),
        ...toBt709,
        ...(placed ? placed.filters : []),
        placed?.bars ? `setpts=N/(${fr})/TB[${out}p]` : `setsar=1[${out}]`
      ].join(',')
    )
    if (placed?.bars) {
      // The canvas background in the bars, converted like colour segments, under the picture.
      chains.push(`color=c=${hexColor(place!.background)}:s=${W}x${H}:r=${fr},trim=end_frame=${s.frames},format=rgb24,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setpts=N/(${fr})/TB[${out}b]`)
      chains.push(`[${out}b][${out}p]overlay=x=0:y=0:format=yuv420:eof_action=pass,setsar=1[${out}]`)
    }
  })
  chains.push(`${labels.join('')}concat=n=${labels.length}:v=1:a=0,setpts=N/(${fr})/TB[base]`)
  let outLabel = 'base'
  // Blur regions, below the overlays like in the compositor (drawAdjustmentLayer, mask applied
  // after the effects): the crop around the region (+3σ, so the blur sees the real picture
  // around it) is Gaussian-blurred, given the mask as alpha and laid over the base:
  // base × (1 − m) + blur(picture) × m.
  if (spec.blurStates?.length && spec.blurs?.length) {
    let at = 0
    const ranges = spec.blurStates.map(() => [] as string[])
    for (const b of spec.blurs) {
      if (b.state >= 0) ranges[b.state]?.push(`between(n,${at},${at + b.frames - 1})`)
      at += b.frames
    }
    let k = 0
    spec.blurStates.forEach((st, si) => {
      if (!ranges[si].length) return
      const enable = ranges[si].join('+')
      for (const g of st.stages) {
        const mask = images[g.image]
        if (!mask) throw new Error('missing blur mask')
        const next = `bl${k}`
        chains.push(`[${outLabel}]split[bl${k}a][bl${k}b]`)
        chains.push(`movie=filename=${filterValue(mask)},format=rgba,alphaextract[bl${k}m]`)
        chains.push(
          `[bl${k}b]crop=${g.w}:${g.h}:${g.x}:${g.y},scale=in_color_matrix=bt709:in_range=tv:out_range=pc:flags=bicubic+accurate_rnd+full_chroma_int,format=gbrp[bl${k}c]`
        )
        chains.push(
          `[bl${k}c]gblur=sigma=${g.sigma.toFixed(3)}:steps=6[bl${k}g];[bl${k}g][bl${k}m]alphamerge,scale=out_color_matrix=bt709:out_range=tv:flags=bicubic+accurate_rnd,format=yuva420p[bl${k}d]`
        )
        chains.push(`[bl${k}a][bl${k}d]overlay=x=${g.x}:y=${g.y}:format=yuv420:eof_action=repeat:enable='${enable}'[${next}]`)
        outLabel = next
        k++
      }
    })
  }
  if (overlayList) {
    inputArgs.push('-f', 'concat', '-safe', '0', '-i', overlayList)
    const i = input++
    chains.push(`[${i}:v]fps=${fr}:start_time=0,format=rgba,scale=${W}:${H}:out_color_matrix=bt709:out_range=tv,format=yuva420p[ov]`)
    chains.push(`[${outLabel}][ov]overlay=format=yuv420:eof_action=repeat:shortest=0:repeatlast=1,trim=end_frame=${spec.segments.reduce((n, x) => n + x.frames, 0)}[comp]`)
    outLabel = 'comp'
  }
  return { inputArgs, filter: chains.join(';'), outLabel, inputCount: input }
}

/**
 * FFmpeg arguments that store frames the app rendered (RGBA on stdin) for a
 * `render` segment: the same RGB → BT.709 YUV conversion as the frame-by-frame
 * export (main/export/ffmpegArgs.ts), then lossless FFV1 (intra-only, built
 * into every FFmpeg).
 */
export function renderPartArgs(width: number, height: number, fps: number, file: string): string[] {
  return [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-r', fpsRational(fps), '-i', 'pipe:0',
    '-vf', 'scale=out_color_matrix=bt709:out_range=tv:flags=bicubic,format=yuv420p',
    '-c:v', 'ffv1', '-level', '3', '-slices', '16', '-threads', '4', '-g', '1',
    '-f', 'matroska', file
  ]
}

/**
 * FFmpeg arguments that encode the HLG probe picture (raw I420P10 at `raw`)
 * losslessly in `codec`, tagged like iPhone HLG footage, so the app decodes
 * it the way it decodes that footage. Null for codecs we don't probe.
 */
export function hlgProbeArgs(codec: string, raw: string, width: number, height: number, out: string): string[] | null {
  const enc =
    codec === 'hevc'
      ? ['-c:v', 'libx265', '-tag:v', 'hvc1', '-x265-params', 'log-level=error:lossless=1:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc']
      : codec === 'h264'
        ? ['-c:v', 'libx264', '-qp', '0']
        : null
  if (!enc) return null
  return [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'rawvideo', '-pix_fmt', 'yuv420p10le', '-s', `${width}x${height}`, '-r', '30', '-i', raw,
    '-vf', 'loop=loop=2:size=1', ...enc,
    '-pix_fmt', 'yuv420p10le', '-color_range', 'tv', '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc',
    '-an', out
  ]
}

/** Adobe .cube text for an HLG tone-map LUT (`DirectSpec.hdrLuts`: size³ RGB bytes, red fastest). */
export function hlgLutCube(size: number, data: Uint8Array): string {
  const lines = ['TITLE "CreatorLand HLG to SDR (Chromium)"', `LUT_3D_SIZE ${size}`, 'DOMAIN_MIN 0 0 0', 'DOMAIN_MAX 1 1 1']
  for (let i = 0; i < size ** 3; i++) lines.push(`${(data[3 * i] / 255).toFixed(6)} ${(data[3 * i + 1] / 255).toFixed(6)} ${(data[3 * i + 2] / 255).toFixed(6)}`)
  return lines.join('\n') + '\n'
}

/** ffconcat listing for the overlay timeline. `files[i]` = PNG path of image i. */
export function overlayConcatList(spec: DirectSpec, files: string[]): string {
  const F = exactFps(spec.fps)
  const q = (p: string) => `'${p.replace(/'/g, "'\\''")}'`
  const lines = ['ffconcat version 1.0']
  // One tick per output frame (the image demuxer's default 1/25 s would misplace changes).
  const rate = `option framerate ${fpsRational(spec.fps)}`
  for (const o of spec.overlays) {
    lines.push(`file ${q(files[o.image])}`, rate, `duration ${(o.frames / F).toFixed(6)}`)
  }
  const last = spec.overlays[spec.overlays.length - 1]
  if (last) lines.push(`file ${q(files[last.image])}`, rate)
  return lines.join('\n') + '\n'
}
