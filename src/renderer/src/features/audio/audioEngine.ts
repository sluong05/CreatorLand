/**
 * Web Audio playback and offline mixing, driven by core `resolveAudio` /
 * `gainAt` / `planAudio`, so the preview mix and the export mix are built by
 * the same code from the same data.
 *
 * Live: the AudioContext clock is the MASTER CLOCK of the preview. The
 * playhead is derived from it (`timelineNow()`), and video decoders follow the
 * playhead, so audio and video cannot drift apart.
 */
import { gainAt, resolveAudio, type AudioSegment } from '@core/composition/resolve'
import { gainCurve, planAudio, PCM_SAMPLE_RATE, type AudioPiece } from '@core/playback/audioPlan'
import type { Micros } from '@core/model/time'
import type { Project } from '@core/model/types'
import { pieceFetchRange, renderPiece } from '@core/playback/pieceRender'
import { exportAudioPath, previewPath } from '../preview/render/mediaSource'
import { pcmStore, rangeAcross, type PcmStore } from './pcmStore'

/** Decoded PCM a piece needs (with margins for time-stretched pieces), rendered into its playback buffer. */
async function loadPiece(store: PcmStore, path: string, piece: AudioPiece): Promise<{ channels: Float32Array[]; playbackRate: number }> {
  const [a, b] = pieceFetchRange(piece)
  const data = piece.stretch ? await rangeAcross(store, path, a, b) : await store.range(path, a, b)
  return renderPiece(piece, { channels: data, firstFrame: a }, PCM_SAMPLE_RATE)
}

/** How far ahead of the playhead audio is scheduled (µs). */
const LOOKAHEAD: Micros = 1_200_000

type Ctx = BaseAudioContext

interface Anchor {
  /** Context time (s) at which timeline time `timelineUs` is heard. */
  ctxTime: number
  timelineUs: number
}

function pathsFor(project: Project, forExport: boolean): (mediaId: string) => string | null {
  return (id) => {
    const m = project.media[id]
    if (!m) return null
    return forExport ? exportAudioPath(m) : previewPath(m, false) // proxies may drop audio; use the full file
  }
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
  const data = rendered.channels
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
  const curve = gainCurve(piece, fromUs, gainAt)
  let constant = true
  for (let i = 1; i < curve.length; i++) if (Math.abs(curve[i] - curve[0]) > 1e-5) constant = false
  if (constant) g.gain.value = curve[0]
  else g.gain.setValueCurveAtTime(curve, when, end - when)
  src.connect(g).connect(dest)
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
  private out: GainNode
  private analysers: AnalyserNode[]
  private anchor: Anchor | null = null
  private segments: AudioSegment[] = []
  private paths: (mediaId: string) => string | null = () => null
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

  /** Re-read the mix after an edit without moving the clock. */
  update(project: Project): void {
    if (!this.anchor) return
    this.stopSources()
    this.setProject(project)
    this.pump()
  }

  private setProject(project: Project) {
    this.segments = resolveAudio(project)
    this.paths = pathsFor(project, false)
    this.scheduledUntil = this.timelineNow() ?? 0
    this.prefetch(project)
  }

  /** Start decoding audio for every audible media in the project (so playback starts promptly). */
  prefetch(project: Project): void {
    const paths = pathsFor(project, false)
    for (const seg of resolveAudio(project)) {
      const p = paths(seg.mediaId)
      if (p) void this.store.info(p)
    }
  }

  stop(): void {
    this.stopSources()
    this.anchor = null
    if (this.timer) clearInterval(this.timer)
    this.timer = null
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
    const now = this.timelineNow()
    if (!anchor || now == null) return
    const until = now + LOOKAHEAD
    if (until <= this.scheduledUntil) return
    const from = Math.min(this.scheduledUntil, now)
    this.scheduledUntil = until
    const framesFor = (id: string) => {
      const p = this.paths(id)
      const info = p ? this.store.infoNow(p) : undefined
      return info ? info.frames : undefined
    }
    const gen = this.gen
    for (const piece of planAudio(this.segments, from, until, { framesFor })) {
      const key = `${piece.clipId}:${piece.frameStart}:${piece.frameEnd}`
      if (this.scheduled.has(key)) continue
      const path = this.paths(piece.mediaId)
      if (!path) continue
      const info = this.store.infoNow(path)
      if (info === null) continue // no audio in this file
      if (info === undefined) {
        // Still decoding: try again on a later pump.
        void this.store.info(path)
        this.scheduledUntil = Math.min(this.scheduledUntil, piece.timelineStart)
        continue
      }
      this.scheduled.add(key)
      void loadPiece(this.store, path, piece).then(
        (data) => {
          if (gen !== this.gen || this.anchor !== anchor) return
          const src = schedulePiece(this.ctx, this.out, piece, data, anchor, this.ctx.currentTime + 0.005)
          if (src) {
            this.sources.add(src)
            src.onended = () => this.sources.delete(src)
          }
        },
        () => this.scheduled.delete(key)
      )
    }
  }

  levels(): Levels {
    const peak: [number, number] = [0, 0]
    const rms: [number, number] = [0, 0]
    this.analysers.forEach((a, i) => {
      a.getFloatTimeDomainData(this.buf)
      let p = 0
      let s = 0
      for (const v of this.buf) {
        const x = Math.abs(v)
        if (x > p) p = x
        s += v * v
      }
      peak[i] = p
      rms[i] = Math.sqrt(s / this.buf.length)
    })
    return { peak, rms }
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

/**
 * Mix [from, to) of the project's audio offline, exactly as the preview plays it.
 * Returns a stereo AudioBuffer at 48 kHz. Used by export (and tests).
 */
export async function mixAudioOffline(project: Project, from: Micros, to: Micros, store: PcmStore = pcmStore): Promise<AudioBuffer> {
  const frames = Math.max(1, Math.ceil(((to - from) * PCM_SAMPLE_RATE) / 1e6))
  const ctx = new OfflineAudioContext(2, frames, PCM_SAMPLE_RATE)
  const paths = pathsFor(project, true)
  const segments = resolveAudio(project)
  for (const seg of segments) {
    const p = paths(seg.mediaId)
    if (p) await store.info(p)
  }
  const framesFor = (id: string) => {
    const p = paths(id)
    return p ? (store.infoNow(p)?.frames ?? 0) : 0
  }
  const anchor: Anchor = { ctxTime: 0, timelineUs: from }
  const pieces = planAudio(segments, from, to, { framesFor })
  await Promise.all(
    pieces.map(async (piece) => {
      const p = paths(piece.mediaId)
      if (!p || !store.infoNow(p)) return
      schedulePiece(ctx, ctx.destination, piece, await loadPiece(store, p, piece), anchor, 0)
    })
  )
  return ctx.startRendering()
}
