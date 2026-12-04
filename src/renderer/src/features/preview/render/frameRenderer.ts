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
import { usToSeconds, type Micros } from '@core/model/time'
import type { Project } from '@core/model/types'
import { measureText } from '../textLayout'
import { getSharedProcessor, renderFrame, type FrameSources, type LayerSource } from './compositor'
import { exportPath, imageSourceFor, loadImage, mediaUrlFor, previewPath } from './mediaSource'
import { VideoPool } from './videoPool'
import { ensureLuts } from '../../effects/lutStore'

export interface FrameRendererOptions {
  /** 'preview' may use proxies and draws placeholders for frames not yet decoded; 'export' never does. */
  purpose: 'preview' | 'export'
  useProxies?: boolean
  /** Called when a source finished loading/seeking and a redraw would show something new. */
  onInvalidate?: () => void
}

/** Pre-roll window for clips about to start during playback. */
const PREROLL: Micros = 1_500_000

export class FrameRenderer {
  readonly pool: VideoPool
  private opts: FrameRendererOptions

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
    renderFrame(c, frame, { scale, sources: this.sources(project), processor: getSharedProcessor(), placeholders: this.opts.purpose === 'preview' })
    return frame
  }

  /** Wait until every source needed for time `t` holds the exact frame. */
  async prepare(project: Project, t: Micros): Promise<ResolvedFrame> {
    const frame = this.resolve(project, t)
    const jobs: Promise<unknown>[] = [ensureLuts(project)]
    for (const l of frame.layers) {
      if (!l.mediaId) continue
      const url = this.urlFor(project, l.mediaId)
      if (!url) continue
      if (l.type === 'image') jobs.push(loadImage(url).ready)
      else if (l.type === 'video' && l.sourceTime != null) jobs.push(this.pool.seekExact(l.clipId, url, usToSeconds(l.sourceTime)))
    }
    await Promise.all(jobs)
    return frame
  }

  /**
   * Frame-accurate render of time `t` into `c` (backing store = project size × scale).
   * Use from export: `await r.renderExact(ctx, project, t, 1)` then read pixels.
   */
  async renderExact(c: CanvasRenderingContext2D, project: Project, t: Micros, scale = 1, processor: 'auto' | 'cpu' = 'auto'): Promise<ResolvedFrame> {
    const frame = await this.prepare(project, t)
    renderFrame(c, frame, { scale, sources: this.sources(project), processor: getSharedProcessor(processor), placeholders: false })
    return frame
  }

  /** Video decode errors for a clip (e.g. unsupported codec), for UI hints. */
  errorFor(clipId: string): string | null {
    return this.pool.errorFor(clipId)
  }

  dispose(): void {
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
export function createExportRenderer(project: Project, scale = 1) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(project.settings.width * scale)
  canvas.height = Math.round(project.settings.height * scale)
  const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false })!
  const renderer = new FrameRenderer({ purpose: 'export' })
  return {
    canvas,
    renderer,
    /** Renders time `t` and returns the RGBA pixels. */
    async renderAt(p: Project, t: Micros): Promise<ImageData> {
      await renderer.renderExact(ctx, p, t, scale)
      return ctx.getImageData(0, 0, canvas.width, canvas.height)
    },
    dispose: () => renderer.dispose()
  }
}
