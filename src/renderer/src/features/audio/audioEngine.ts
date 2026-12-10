/**
 * Web Audio playback and offline mixing, driven by core `resolveAudio` /
 * `gainAt` / `planAudio`, so the preview mix and the export mix are built by
 * the same code from the same data.
 *
 * Live: the AudioContext clock is the MASTER CLOCK of the preview. The
 * playhead is derived from it (`timelineNow()`), and video decoders follow the
 * playhead, so audio and video cannot drift apart.
 */
import { clipGainAt, resolveAudio, type AudioSegment } from '@core/composition/resolve'
import { gainCurve, planAudio, PCM_SAMPLE_RATE, type AudioPiece } from '@core/playback/audioPlan'
import type { Micros } from '@core/model/time'
import type { Project } from '@core/model/types'
import { pieceFetchRange, renderPiece } from '@core/playback/pieceRender'
import { exportAudioPath, previewPath } from '../preview/render/mediaSource'
import type { PcmProcessing } from '@shared/ipc'
import { MixGraph, piecePan } from './mixGraph'
import { applyChannelMode } from '@core/audio/envelope'
import { fxTailUs } from '@core/audio/audioFx'
import { withMeasuredLoudness } from './normalize'
import { withDetectedSpeech } from './speechDetect'
import { pcmStore, rangeAcross, type PcmStore } from './pcmStore'

/** Decoded PCM a piece needs (with margins for time-stretched pieces), rendered into its playback buffer. */
async function loadPiece(store: PcmStore, src: PcmSource, piece: AudioPiece): Promise<{ channels: Float32Array[]; playbackRate: number }> {
  const [a, b] = pieceFetchRange(piece)
  const data = piece.stretch ? await rangeAcross(store, src.path, a, b, src.proc) : await store.range(src.path, a, b, src.proc)
  return renderPiece(piece, { channels: data, firstFrame: a }, PCM_SAMPLE_RATE)
}

/** Length of one scrub grain (µs). */
export const SCRUB_GRAIN: Micros = 70_000
/** How far ahead of the playhead audio is scheduled (µs). */
const LOOKAHEAD: Micros = 1_200_000
/** Offline mixes start rendering this much before `from` so filter state is settled (seamless chunks). */
const MIX_PREROLL: Micros = 250_000

type Ctx = BaseAudioContext

interface Anchor {
  /** Context time (s) at which timeline time `timelineUs` is heard. */
  ctxTime: number
  timelineUs: number
}

/** Where a segment's decoded audio comes from: file + processing baked into the PCM (denoise). */
export interface PcmSource {
  path: string
  proc: PcmProcessing | null
}

/** Processing baked into a segment's decoded audio (denoise, voice enhance), null when none. */
export function segmentProcessing(seg: Pick<AudioSegment, 'denoise' | 'enhance' | 'voice' | 'neural' | 'stem'>): PcmProcessing | null {
  if (seg.denoise == null && seg.enhance == null && !seg.voice && seg.neural == null && !seg.stem) return null
  const base: PcmProcessing = seg.voice ? { denoise: seg.denoise, enhance: seg.enhance, voice: seg.voice } : { denoise: seg.denoise, enhance: seg.enhance }
  const withNeural = seg.neural != null ? { ...base, neural: seg.neural } : base
  return seg.stem ? { ...withNeural, stem: seg.stem } : withNeural
}

function sourcesFor(project: Project, forExport: boolean): (seg: AudioSegment) => PcmSource | null {
  return (seg) => {
    const m = project.media[seg.mediaId]
    // A missing file (e.g. a removed sound effect) is silent instead of failing the whole mix.
    if (!m || m.missing) return null
    // Proxies may drop audio; preview uses the full file too.
    const path = forExport ? exportAudioPath(m) : previewPath(m, false)
    return { path, proc: segmentProcessing(seg) }
  }
}

/**
 * Total decoded frames per media (any processing variant: denoise keeps the
 * length). planAudio asks per mediaId.
 */
function framesLookup(store: PcmStore, segments: readonly AudioSegment[], src: (seg: AudioSegment) => PcmSource | null): (mediaId: string) => number | undefined {
  const byMedia = new Map<string, number>()
  for (const seg of segments) {
    if (byMedia.has(seg.mediaId)) continue
    const s = src(seg)
    const info = s ? store.infoNow(s.path, s.proc) : undefined
    if (info) byMedia.set(seg.mediaId, info.frames)
  }
  return (id) => byMedia.get(id)
}

/**
 * True when two resolved mixes differ only in track/master gain, so a live
 * player can move faders instead of rescheduling.
 */
export function sameMixStructure(a: readonly AudioSegment[], b: readonly AudioSegment[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const x = a[i]
    const y = b[i]
    if (x.clip !== y.clip || x.trackId !== y.trackId || x.normalizeGain !== y.normalizeGain) return false
    // Transition crossfades extend segments without changing the clip.
    if (x.start !== y.start || x.duration !== y.duration || x.sourceIn !== y.sourceIn) return false
    if (JSON.stringify([x.xfadeIn, x.xfadeOut]) !== JSON.stringify([y.xfadeIn, y.xfadeOut])) return false
    if (JSON.stringify(x.duck) !== JSON.stringify(y.duck)) return false
  }
  return true
}

/**
 * Create the nodes for one piece. `minCtxTime` is the earliest context time
 * it may start (pieces that should already have started begin mid-buffer).
 */
function schedulePiece(
  ctx: Ctx,
  dest: AudioNode,
  piece: AudioPiece,
  rendered: { channels: Float32Array[]; playbackRate: number },
  anchor: Anchor,
  minCtxTime: number
): AudioBufferSourceNode | null {
  // `rendered` comes from core renderPiece: already reversed / time-stretched as the piece needs.
  // Channel select (left only, mono, swap...) is applied to the samples, before gain and pan.
  const data = applyChannelMode(rendered.channels, piece.segment.clip.audio.channels)
  const frames = data[0]?.length ?? 0
  if (frames === 0) return null
  const buf = ctx.createBuffer(2, frames, PCM_SAMPLE_RATE)
  for (let c = 0; c < 2; c++) buf.copyToChannel(data[Math.min(c, data.length - 1)] as Float32Array<ArrayBuffer>, c)
  const ctxAt = (tUs: number) => anchor.ctxTime + (tUs - anchor.timelineUs) / 1e6
  let when = ctxAt(piece.timelineStart)
  let offset = 0 // buffer seconds
  if (when < minCtxTime) {
    offset = (minCtxTime - when) * rendered.playbackRate
    when = minCtxTime
  }
  const end = ctxAt(piece.timelineEnd)
  if (end - when <= 1e-4 || offset >= buf.duration) return null
  const fromUs = anchor.timelineUs + (when - anchor.ctxTime) * 1e6
  const src = ctx.createBufferSource()
  src.buffer = buf
  src.playbackRate.value = rendered.playbackRate
  const g = ctx.createGain()
  const curve = gainCurve(piece, fromUs, clipGainAt)
  let constant = true
  for (let i = 1; i < curve.length; i++) if (Math.abs(curve[i] - curve[0]) > 1e-5) constant = false
  if (constant) g.gain.value = curve[0]
  else g.gain.setValueCurveAtTime(curve, when, end - when)
  src.connect(g)
  piecePan(ctx, g, piece, fromUs, when, end).connect(dest)
  src.start(when, offset)
  src.stop(end + 0.002)
  return src
}

export interface Levels {
  /** Linear peak / RMS per channel over the last analysis window. */
  peak: [number, number]
  rms: [number, number]
}

export class AudioEngine {
  readonly ctx: AudioContext
  /** Master output tap: the mix graph's master feeds this; analysers hang off it. */
  private out: GainNode
  private analysers: AnalyserNode[]
  private graph: MixGraph | null = null
  private anchor: Anchor | null = null
  private segments: AudioSegment[] = []
  private media: Project['media'] | null = null
  private sourceOf: (seg: AudioSegment) => PcmSource | null = () => null
  private scheduled = new Set<string>()
  private sources = new Set<AudioBufferSourceNode>()
  private scheduledUntil = 0
  private gen = 0
  private timer: ReturnType<typeof setInterval> | null = null
  private buf = new Float32Array(2048)

  constructor(private store: PcmStore = pcmStore) {
    this.ctx = new AudioContext({ sampleRate: PCM_SAMPLE_RATE, latencyHint: 'playback' })
    this.out = this.ctx.createGain()
    const split = this.ctx.createChannelSplitter(2)
    this.analysers = [0, 1].map(() => {
      const a = this.ctx.createAnalyser()
      a.fftSize = 2048
      return a
    })
    this.out.connect(this.ctx.destination)
    this.out.connect(split)
    split.connect(this.analysers[0], 0)
    split.connect(this.analysers[1], 1)
  }

  /** Resume the context (needs a user gesture the first time). Resolves true if running. */
  async resume(timeoutMs = 300): Promise<boolean> {
    if (this.ctx.state === 'running') return true
    await Promise.race([this.ctx.resume().catch(() => undefined), new Promise((r) => setTimeout(r, timeoutMs))])
    return (this.ctx.state as AudioContextState) === 'running'
  }

  private latency(): number {
    return (this.ctx.outputLatency || 0) + (this.ctx.baseLatency || 0)
  }

  /** Timeline time currently being heard (µs), or null when stopped. */
  timelineNow(): number | null {
    if (!this.anchor) return null
    const heard = this.ctx.currentTime - this.latency()
    return Math.max(this.anchor.timelineUs, this.anchor.timelineUs + (heard - this.anchor.ctxTime) * 1e6)
  }

  /** Start playing `project` from timeline time `t`. */
  start(project: Project, t: Micros): void {
    this.stopSources()
    // A small lead so the first pieces can be fetched and scheduled on time.
    this.anchor = { ctxTime: this.ctx.currentTime + 0.08, timelineUs: t }
    this.setProject(project)
    this.timer ??= setInterval(() => this.pump(), 50)
    this.pump()
  }

  /**
   * Re-read the mix after an edit without moving the clock. Fader-only edits
   * (track/master volume) just move the bus gains; anything else reschedules.
   */
  update(project: Project): void {
    if (!this.anchor) return
    const next = resolveAudio(project)
    if (this.graph && project.media === this.media && sameMixStructure(this.segments, next)) {
      this.segments = next
      this.graph.setGains(next, project.settings.masterVolume)
      return
    }
    this.stopSources()
    this.setProject(project, next)
    this.pump()
  }

  private setProject(project: Project, segments = resolveAudio(project)) {
    this.segments = segments
    this.media = project.media
    this.sourceOf = sourcesFor(project, false)
    this.graph?.dispose()
    const anchor = this.anchor
    const clock = anchor ? { ctxTime: anchor.ctxTime, timelineUs: anchor.timelineUs, minCtxTime: () => this.ctx.currentTime + 0.03 } : undefined
    this.graph = new MixGraph(this.ctx, this.out, project.settings.masterVolume, { analysers: true, clock })
    this.scheduledUntil = this.timelineNow() ?? 0
    this.prefetch(project)
  }

  /** Start decoding audio for every audible clip in the project (so playback starts promptly). */
  prefetch(project: Project): void {
    const segs = resolveAudio(project)
    const src = sourcesFor(project, false)
    for (const seg of segs) {
      const s = src(seg)
      if (s) void this.store.info(s.path, s.proc)
    }
  }

  stop(): void {
    this.stopSources()
    this.anchor = null
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.graph?.dispose()
    this.graph = null
  }

  private stopSources() {
    this.gen++
    for (const s of this.sources) {
      try {
        s.stop()
      } catch {
        /* not started */
      }
      s.disconnect()
    }
    this.sources.clear()
    this.scheduled.clear()
  }

  /** Schedule everything due within the lookahead window. Called on a timer and after start/update. */
  pump(): void {
    const anchor = this.anchor
    const graph = this.graph
    const now = this.timelineNow()
    if (!anchor || !graph || now == null) return
    const until = now + LOOKAHEAD
    if (until <= this.scheduledUntil) return
    const from = Math.min(this.scheduledUntil, now)
    this.scheduledUntil = until
    const framesFor = framesLookup(this.store, this.segments, this.sourceOf)
    const gen = this.gen
    for (const piece of planAudio(this.segments, from, until, { framesFor })) {
      const key = `${piece.clipId}:${piece.frameStart}:${piece.frameEnd}`
      if (this.scheduled.has(key)) continue
      const src = this.sourceOf(piece.segment)
      if (!src) continue
      const info = this.store.infoNow(src.path, src.proc)
      if (info === null) continue // no audio in this file
      if (info === undefined) {
        // Still decoding / processing: try again on a later pump.
        void this.store.info(src.path, src.proc)
        this.scheduledUntil = Math.min(this.scheduledUntil, piece.timelineStart)
        continue
      }
      this.scheduled.add(key)
      void loadPiece(this.store, src, piece).then(
        (data) => {
          if (gen !== this.gen || this.anchor !== anchor || this.graph !== graph) return
          const node = schedulePiece(this.ctx, graph.clipInput(piece.segment), piece, data, anchor, this.ctx.currentTime + 0.005)
          if (node) {
            this.sources.add(node)
            node.onended = () => this.sources.delete(node)
          }
        },
        () => this.scheduled.delete(key)
      )
    }
  }

  levels(): Levels {
    return measure(this.analysers, this.buf)
  }

  /**
   * Audio scrubbing (AU-044): play a short grain of the mix at timeline time
   * `t` through the same graph as playback (same gains, effects and meters),
   * with 4 ms ramps so grains don't click. Only while stopped. Audio that
   * isn't decoded yet is skipped (and requested). Resolves true if a grain
   * was scheduled.
   */
  async scrubGrain(project: Project, t: Micros, grainUs: Micros = SCRUB_GRAIN): Promise<boolean> {
    if (this.anchor) return false
    if (this.ctx.state !== 'running' && !(await this.resume(150))) return false
    const segments = resolveAudio(project)
    const src = sourcesFor(project, false)
    const pieces = planAudio(segments, t, t + grainUs, { framesFor: framesLookup(this.store, segments, src) })
    const loaded: { piece: AudioPiece; data: { channels: Float32Array[]; playbackRate: number } }[] = []
    await Promise.all(
      pieces.map(async (piece) => {
        const s = src(piece.segment)
        if (!s) return
        const info = this.store.infoNow(s.path, s.proc)
        if (info === undefined) void this.store.info(s.path, s.proc)
        if (!info) return
        loaded.push({ piece, data: await loadPiece(this.store, s, piece) })
      })
    )
    if (!loaded.length || this.anchor) return false
    const at = this.ctx.currentTime + 0.005
    const dur = grainUs / 1e6
    const env = this.ctx.createGain()
    env.gain.setValueAtTime(0, at)
    env.gain.linearRampToValueAtTime(1, at + 0.004)
    env.gain.setValueAtTime(1, at + dur - 0.004)
    env.gain.linearRampToValueAtTime(0, at + dur)
    env.connect(this.out)
    const graph = new MixGraph(this.ctx, env, project.settings.masterVolume)
    const anchor: Anchor = { ctxTime: at, timelineUs: t }
    for (const { piece, data } of loaded) {
      const node = schedulePiece(this.ctx, graph.clipInput(piece.segment), piece, data, anchor, at)
      node?.stop(at + dur + 0.005)
    }
    setTimeout(() => {
      graph.dispose()
      env.disconnect()
    }, (dur + 0.4) * 1000)
    return true
  }

  /** Mono peak/RMS of one track's bus (post track fader), or null if the track isn't playing. */
  trackLevel(trackId: string): { peak: number; rms: number } | null {
    const a = this.graph?.analyser(trackId)
    if (!a) return null
    const l = measure([a], this.buf)
    return { peak: l.peak[0], rms: l.rms[0] }
  }

  /** Number of sources currently scheduled or playing (for tests/diagnostics). */
  get activeSources(): number {
    return this.sources.size
  }

  dispose(): void {
    this.stop()
    void this.ctx.close()
  }
}

function measure(analysers: AnalyserNode[], buf: Float32Array<ArrayBuffer>): Levels {
  const peak: [number, number] = [0, 0]
  const rms: [number, number] = [0, 0]
  analysers.forEach((a, i) => {
    const n = Math.min(buf.length, a.fftSize)
    const view = buf.subarray(0, n)
    a.getFloatTimeDomainData(view)
    let p = 0
    let s = 0
    for (const v of view) {
      const x = Math.abs(v)
      if (x > p) p = x
      s += v * v
    }
    peak[i] = p
    rms[i] = Math.sqrt(s / n)
  })
  return { peak, rms }
}

/**
 * Mix [from, to) of the project's audio offline, exactly as the preview plays it
 * (same pieces, same gain curves, same EQ/bus/master graph).
 * Returns a stereo AudioBuffer at 48 kHz. Used by export (and tests).
 */
export async function mixAudioOffline(projectIn: Project, from: Micros, to: Micros, store: PcmStore = pcmStore): Promise<AudioBuffer> {
  // Normalized clips need their loudness measured; measure any that the panel hasn't yet.
  // Speech clips need their speech detected for ducking; detect any the panel hasn't yet.
  const project = await withMeasuredLoudness(await withDetectedSpeech(projectIn))
  const frames = Math.max(1, Math.ceil(((to - from) * PCM_SAMPLE_RATE) / 1e6))
  // Pre-roll so EQ filters have settled state at `from`: an export rendered in
  // chunks is then seamless. 125 µs = exactly 6 frames at 48 kHz, so the
  // pre-roll is a whole number of frames and output sample 0 is at `from`.
  // Echo / reverb tails reach across chunk edges: pre-roll at least that long too.
  let tail = MIX_PREROLL
  for (const c of Object.values(project.clips)) if ((c.type === 'audio' || c.type === 'video') && c.enabled) tail = Math.max(tail, fxTailUs(c.audio.fx))
  // Start on the timeline's 8 ms grid (= 384 frames, three 128-frame render quanta): every
  // render then sees the same quantum boundaries, so Chromium's quantum-granular node tails
  // (a filter feeding a reverb) cut at the same instant whichever chunk is rendered.
  const prerollUs = from <= tail ? from : from - Math.floor((from - tail) / 8000) * 8000
  const preFrames = Math.round((prerollUs * PCM_SAMPLE_RATE) / 1e6)
  const ctx = new OfflineAudioContext(2, frames + preFrames, PCM_SAMPLE_RATE)
  const start = from - prerollUs
  const src = sourcesFor(project, true)
  const segments = resolveAudio(project)
  await Promise.all(
    segments.map((seg) => {
      const s = src(seg)
      return s ? store.info(s.path, s.proc) : null
    })
  )
  const anchor: Anchor = { ctxTime: 0, timelineUs: start }
  const graph = new MixGraph(ctx, ctx.destination, project.settings.masterVolume, { clock: { ...anchor, minCtxTime: () => 0 } })
  const pieces = planAudio(segments, start, to, { framesFor: framesLookup(store, segments, src) })
  await Promise.all(
    pieces.map(async (piece) => {
      const s = src(piece.segment)
      if (!s || !store.infoNow(s.path, s.proc)) return
      schedulePiece(ctx, graph.clipInput(piece.segment), piece, await loadPiece(store, s, piece), anchor, 0)
    })
  )
  const rendered = await ctx.startRendering()
  if (!preFrames) return rendered
  const out = new AudioBuffer({ numberOfChannels: 2, length: frames, sampleRate: PCM_SAMPLE_RATE })
  for (let c = 0; c < 2; c++) out.copyToChannel(rendered.getChannelData(c).subarray(preFrames, preFrames + frames), c)
  return out
}
