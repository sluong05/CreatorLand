/**
 * FrameRenderer: (project, time) -> pixels. The reusable render API.
 *
 *  - Preview: `drawLive()` every animation frame. Video elements are kept in
 *    sync with the clock (rate nudges while playing, exact seeks while paused).
 *  - Export / frame grabs: `renderExact()` awaits every source (exact video
 *    seeks, image decodes) before drawing, so each output frame is
 *    deterministic and identical to the paused preview at that time.
 *
 * Both paths call core `resolveFrame` with the same `measureText` and draw with
 * the same `renderFrame` compositor, which is what guarantees preview/export
 * parity. See docs/ARCHITECTURE.md §5.
 */
import { resolveFrame, type ResolvedFrame, type VisualLayer } from '@core/composition/resolve'
import { videoRequests } from '@core/playback/videoSync'
import { stabilizeAt } from '@core/stabilize/stabilize'
import { usToSeconds, type Micros } from '@core/model/time'
import type { Project } from '@core/model/types'
import { measureText } from '../textLayout'
import { getSharedProcessor, renderFrame, type FrameSources, type LayerSource } from './compositor'
import { exportPath, imageSourceFor, loadImage, mediaUrlFor, previewPath } from './mediaSource'
import { VideoPool } from './videoPool'
import { SequentialVideoSource } from './sequentialVideo'
import { ensureLuts } from '../../effects/lutStore'

export interface FrameRendererOptions {
  /** 'preview' may use proxies and draws placeholders for frames not yet decoded; 'export' never does. */
  purpose: 'preview' | 'export'
  useProxies?: boolean
  /** Called when a source finished loading/seeking and a redraw would show something new. */
  onInvalidate?: () => void
  /**
   * Export only: decode video sequentially with WebCodecs (each source frame
   * decoded once) instead of an exact <video> seek per frame. Same frames;
   * clips whose files can't be decoded this way still use seeks.
   */
  sequentialVideo?: boolean
}

interface SeqEntry {
  url: string
  /** null = this file can't be decoded sequentially; use seeks. */
  source: Promise<SequentialVideoSource | null>
  frame: VideoFrame | null
  lastUsed: number
}

/** Sequential decoders not used for this many rendered frames are closed. */
const SEQ_IDLE_FRAMES = 30

/** Pre-roll window for clips about to start during playback. */
const PREROLL: Micros = 1_500_000

export class FrameRenderer {
  readonly pool: VideoPool
  private opts: FrameRendererOptions
  private seq = new Map<string, SeqEntry>()
  private seqTick = 0
  /** How many video frames came from sequential decoding vs. exact seeks (for tests/diagnostics). */
  readonly stats = { sequential: 0, seeked: 0 }
  /** Why files could not be decoded sequentially (deduplicated, for export notes). */
  readonly seqProblems: string[] = []
  /** True when the last `prepare` used an exact <video> seek for any layer. */
  lastPrepareSeeked = false
  private preparedProject: Project | null = null

  constructor(opts: FrameRendererOptions) {
    this.opts = opts
    this.pool = new VideoPool(() => this.opts.onInvalidate?.())
  }

  setUseProxies(v: boolean): void {
    this.opts = { ...this.opts, useProxies: v }
  }

  resolve(project: Project, t: Micros): ResolvedFrame {
    return resolveFrame(project, t, { measureText })
  }

  private urlFor(project: Project, mediaId: string): string | null {
    const m = project.media[mediaId]
    if (!m) return null
    return mediaUrlFor(this.opts.purpose === 'export' ? exportPath(m) : previewPath(m, !!this.opts.useProxies))
  }

  private sources(project: Project): FrameSources {
    return {
      get: (layer: VisualLayer): LayerSource | null => {
        if (!layer.mediaId) return null
        const url = this.urlFor(project, layer.mediaId)
        if (!url) return null
        if (layer.type === 'image') {
          const img = imageSourceFor(url, () => this.opts.onInvalidate?.())
          return img ? { ...img, isStatic: true } : null
        }
        if (layer.type === 'video') {
          const sf = this.seq.get(layer.clipId)?.frame
          if (sf) return { image: sf, width: sf.displayWidth, height: sf.displayHeight, isStatic: false }
          const f = this.pool.frame(layer.clipId)
          return f ? { ...f, isStatic: false } : null
        }
        return null
      }
    }
  }

  private frameDur(project: Project, mediaId: string): number {
    const fps = project.media[mediaId]?.fps
    return 1 / (fps && fps > 0 ? fps : 30)
  }

  /**
   * Live preview: sync decoders to time `t` and draw what they currently hold.
   * Returns the resolved frame (used for hit testing / overlays).
   */
  drawLive(c: CanvasRenderingContext2D, project: Project, t: Micros, scale: number, playing: boolean): ResolvedFrame {
    const frame = this.resolve(project, t)
    const reqs = videoRequests(project, frame, t, playing ? PREROLL : 0)
    this.pool.sync(
      reqs.flatMap((r) => {
        const url = this.urlFor(project, r.mediaId)
        if (!url) return []
        return [
          {
            key: r.clipId,
            url,
            desired: usToSeconds(r.sourceTime),
            speed: r.speed,
            canPlay: r.canPlay && !r.upcoming,
            frameDur: this.frameDur(project, r.mediaId)
          }
        ]
      }),
      playing
    )
    // While playing, the decoder can be a frame off the resolved source time: steady the frame
    // that is really on screen, or the correction would add shake instead of removing it.
    let drawn = frame
    if (playing && frame.layers.some((l) => l.stabilize)) {
      drawn = {
        ...frame,
        layers: frame.layers.map((l) => {
          const shown = l.stabilize ? this.pool.presentedTime(l.clipId) : null
          const clip = shown != null ? project.clips[l.clipId] : undefined
          const st = clip?.type === 'video' ? stabilizeAt(clip.stabilization, Math.round(shown! * 1e6)) : null
          return st ? { ...l, stabilize: st } : l
        })
      }
    }
    renderFrame(c, drawn, { scale, sources: this.sources(project), processor: getSharedProcessor(), placeholders: this.opts.purpose === 'preview' })
    return frame
  }

  /** Wait until every source needed for time `t` holds the exact frame. */
  async prepare(project: Project, t: Micros): Promise<ResolvedFrame> {
    this.preparedProject = project
    const frame = this.resolve(project, t)
    const jobs: Promise<unknown>[] = [ensureLuts(project)]
    this.lastPrepareSeeked = false
    for (const l of frame.layers) {
      if (!l.mediaId) continue
      const url = this.urlFor(project, l.mediaId)
      if (!url) continue
      if (l.type === 'image') jobs.push(loadImage(url).ready)
      else if (l.type === 'video' && l.sourceTime != null) {
        const time = usToSeconds(l.sourceTime)
        if (this.opts.sequentialVideo) jobs.push(this.prepareSequential(l.clipId, url, time))
        else {
          this.lastPrepareSeeked = true
          jobs.push(this.pool.seekExact(l.clipId, url, time))
        }
      }
    }
    await Promise.all(jobs)
    if (this.opts.sequentialVideo) this.closeIdleSequential()
    return frame
  }

  private async prepareSequential(clipId: string, url: string, time: number): Promise<void> {
    let e = this.seq.get(clipId)
    if (e && e.url !== url) {
      void e.source.then((s) => s?.close())
      this.seq.delete(clipId)
      e = undefined
    }
    if (!e) {
      e = { url, source: SequentialVideoSource.open(url, (why) => {
          if (!this.seqProblems.includes(why) && this.seqProblems.length < 4) this.seqProblems.push(why)
        }), frame: null, lastUsed: this.seqTick }
      this.seq.set(clipId, e)
    }
    e.lastUsed = this.seqTick
    const src = await e.source
    if (src) {
      try {
        e.frame = await src.frameAt(time)
        this.stats.sequential++
        return
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        console.warn('[export] sequential decode failed, using seeks:', msg)
        if (this.seqProblems.length < 4) this.seqProblems.push(`decode error: ${msg}`)
        src.close()
        e.source = Promise.resolve(null)
      }
    }
    e.frame = null
    this.stats.seeked++
    this.lastPrepareSeeked = true
    await this.pool.seekExact(clipId, url, time)
  }

  private closeIdleSequential(): void {
    const tick = ++this.seqTick
    for (const [k, e] of this.seq) {
      if (tick - e.lastUsed > SEQ_IDLE_FRAMES) {
        void e.source.then((s) => s?.close())
        this.seq.delete(k)
      }
    }
  }

  /**
   * Frame-accurate render of time `t` into `c` (backing store = project size × scale).
   * Use from export: `await r.renderExact(ctx, project, t, 1)` then read pixels.
   */
  async renderExact(c: CanvasRenderingContext2D, project: Project, t: Micros, scale = 1, processor: 'auto' | 'cpu' = 'auto'): Promise<ResolvedFrame> {
    const frame = await this.prepare(project, t)
    this.draw(c, frame, scale, processor)
    return frame
  }

  /**
   * Direct export overlays: draw only `layers` (no video, no background) of a
   * resolved frame on a transparent canvas, after loading their images / LUTs.
   */
  async drawOverlay(c: CanvasRenderingContext2D, project: Project, frame: ResolvedFrame, layers: VisualLayer[], scale = 1): Promise<void> {
    this.preparedProject = project
    const jobs: Promise<unknown>[] = [ensureLuts(project)]
    for (const l of layers) {
      if (l.type !== 'image' || !l.mediaId) continue
      const url = this.urlFor(project, l.mediaId)
      if (url) jobs.push(loadImage(url).ready)
    }
    await Promise.all(jobs)
    renderFrame(c, { ...frame, layers }, { scale, sources: this.sources(project), processor: getSharedProcessor(), placeholders: false, transparent: true })
  }

  /** Draw a frame returned by `prepare` (sources must still hold it). */
  draw(c: CanvasRenderingContext2D, frame: ResolvedFrame, scale = 1, processor: 'auto' | 'cpu' = 'auto'): void {
    renderFrame(c, frame, { scale, sources: this.sources(this.preparedProject!), processor: getSharedProcessor(processor), placeholders: false })
  }

  /** Video decode errors for a clip (e.g. unsupported codec), for UI hints. */
  errorFor(clipId: string): string | null {
    return this.pool.errorFor(clipId)
  }

  dispose(): void {
    for (const e of this.seq.values()) void e.source.then((s) => s?.close())
    this.seq.clear()
    this.pool.dispose()
  }
}

/**
 * Convenience for the exporter: an offscreen-capable renderer at project size.
 *
 *   const r = createExportRenderer(project)
 *   for (const t of frameTimes) { const px = await r.renderAt(project, t); ... }
 *   r.dispose()
 */
export function createExportRenderer(project: Project, scale = 1, opts: { sequentialVideo?: boolean } = {}) {
  const sequentialVideo = opts.sequentialVideo ?? true
  const width = Math.round(project.settings.width * scale)
  const height = Math.round(project.settings.height * scale)
  const canvas = Object.assign(document.createElement('canvas'), { width, height })
  const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false })!
  // Frames whose video all came from the sequential decoder are drawn on an
  // OffscreenCanvas: draw + pixel readback of a VideoFrame is several times
  // faster there (measured 11 ms vs 69 ms at 1080p). Frames that still use
  // <video> elements keep the DOM canvas the paused preview has always used.
  let off: OffscreenCanvasRenderingContext2D | null = null
  let gpuOff: OffscreenCanvas | null = null
  let gpuDom: HTMLCanvasElement | null = null
  const renderer = new FrameRenderer({ purpose: 'export', sequentialVideo })
  return {
    canvas,
    renderer,
    /** Renders time `t` and returns the RGBA pixels. */
    async renderAt(p: Project, t: Micros): Promise<ImageData> {
      const frame = await renderer.prepare(p, t)
      let c: CanvasRenderingContext2D = ctx
      if (sequentialVideo && !renderer.lastPrepareSeeked && typeof OffscreenCanvas !== 'undefined') {
        off ??= new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true, alpha: false })
        if (off) c = off as unknown as CanvasRenderingContext2D
      }
      renderer.draw(c, frame, scale)
      return c.getImageData(0, 0, width, height)
    },
    /**
     * Renders time `t` on a GPU-backed canvas (no pixel readback) and returns it, for
     * `new VideoFrame(canvas)` → hardware encoder (the GPU export path). Same drawing as
     * `renderAt`; only the canvases' backing differs.
     */
    async renderGpu(p: Project, t: Micros, cpuCanvas = false): Promise<HTMLCanvasElement | OffscreenCanvas> {
      const frame = await renderer.prepare(p, t)
      if (cpuCanvas) {
        // No real GPU (software GL): CPU-backed canvases are much faster to draw on and read.
        let c: CanvasRenderingContext2D = ctx
        if (sequentialVideo && !renderer.lastPrepareSeeked && typeof OffscreenCanvas !== 'undefined') {
          off ??= new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true, alpha: false })
          if (off) c = off as unknown as CanvasRenderingContext2D
        }
        renderer.draw(c, frame, scale)
        return c.canvas
      }
      let target: HTMLCanvasElement | OffscreenCanvas
      if (sequentialVideo && !renderer.lastPrepareSeeked && typeof OffscreenCanvas !== 'undefined') {
        gpuOff ??= new OffscreenCanvas(width, height)
        target = gpuOff
      } else {
        gpuDom ??= Object.assign(document.createElement('canvas'), { width, height })
        target = gpuDom
      }
      const c = target.getContext('2d', { alpha: false }) as unknown as CanvasRenderingContext2D
      renderer.draw(c, frame, scale)
      return target
    },
    dispose: () => renderer.dispose()
  }
}
