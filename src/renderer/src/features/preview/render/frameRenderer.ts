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
import { flattenLayers, layerClip, resolveFrame, type ResolvedFrame, type VisualLayer } from '@core/composition/resolve'
import { MAX_PLAY_RATE, videoRequests } from '@core/playback/videoSync'
import { stabilizeAt } from '@core/stabilize/stabilize'
import { usToSeconds, type Micros } from '@core/model/time'
import type { Project } from '@core/model/types'
import { measureText } from '../textLayout'
import { getSharedProcessor, renderFrame, type FrameSources, type LayerSource } from './compositor'
import { exportPath, imageSourceFor, loadImage, mediaUrlFor, previewPath } from './mediaSource'
import { animatedFrames, animatedMimeFor, frameIndexAt } from './animatedImage'
import { VideoPool, type VideoItem } from './videoPool'
import { SequentialVideoSource } from './sequentialVideo'
import { ensureLuts } from '../../effects/lutStore'
import { blendFrames, Scratch, type MixImage } from './temporalDraw'
import { ScrubFrameCache } from './scrubFrames'
import { preferScrubFrame } from '@core/playback/scrubFrames'

/** localStorage switch that turns the instant-scrub keyframe copies off (diagnostics). */
export const SCRUB_FRAMES_OFF_KEY = 'creatorland.preview.scrubFramesOff'

function scrubFramesOff(): boolean {
  try {
    return localStorage.getItem(SCRUB_FRAMES_OFF_KEY) === '1'
  } catch {
    return false
  }
}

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
  /**
   * Preview only (PF-006): rendered files of timeline segments
   * (features/renderCache/renderCacheStore.ts `previewRenderCache`). Only
   * returns a file for the exact project object its content key was made for.
   */
  renderCache?: {
    at(project: Project, t: Micros): { key: string; path: string; start: Micros; end: Micros; fps: number } | null
    after(project: Project, t: Micros): { cached: { key: string; path: string; start: Micros; end: Micros; fps: number } | null; start: Micros } | null
  }
}

interface SeqEntry {
  url: string
  /** null = this file can't be decoded sequentially; use seeks. */
  source: Promise<SequentialVideoSource | null>
  frame: VideoFrame | null
  lastUsed: number
  /** Copies of recently decoded frames by timestamp (µs), for blended layers (the decoder only moves forward). */
  kept: Map<number, ImageBitmap>
  /** The frame to show when it comes from `kept` instead of `frame`. */
  keptFrame: ImageBitmap | null
  /** Frames of the current blended layer (same order as its frameMix), or null. */
  mix: (ImageBitmap | null)[] | null
}

/** Kept decoded frames per clip (blending needs the last few again). */
const KEPT_FRAMES = 12

/** Pool key of the i-th frame of a blended layer (0 = the clip's own element). */
function mixKey(clipId: string, i: number): string {
  return i === 0 ? clipId : `${clipId}~mix${i}`
}

/** Pool key of the element playing a clip's reversed preview copy. */
function revKey(clipId: string): string {
  return `${clipId}~rev`
}

/** Sequential decoders not used for this many rendered frames are closed. */
const SEQ_IDLE_FRAMES = 30

/** While paused frames wait for their exact seek, re-check this often (ms), for at most this long. */
const SCRUB_POLL_MS = 50
const SCRUB_POLL_FOR_MS = 5000

/** Pre-roll window for clips about to start during playback. */
const PREROLL: Micros = 1_500_000

export class FrameRenderer {
  readonly pool: VideoPool
  private opts: FrameRendererOptions
  private seq = new Map<string, SeqEntry>()
  private seqTick = 0
  /** How many video frames came from sequential decoding vs. exact seeks (for tests/diagnostics). */
  readonly stats = { sequential: 0, seeked: 0, blendedLive: 0, cacheFrames: 0 }
  /** Last frame drawn from the render cache (PF-006; tests / diagnostics). */
  lastCached: { key: string; mediaTime: number } | null = null
  /** Why files could not be decoded sequentially (deduplicated, for export notes). */
  readonly seqProblems: string[] = []
  /** True when the last `prepare` used an exact <video> seek for any layer. */
  lastPrepareSeeked = false
  private preparedProject: Project | null = null
  /** How blended layers find their frames: live playback history, or exact per-frame elements / decoded copies. */
  private mixMode: 'history' | 'exact' = 'exact'
  /** Frames grabbed from playing elements for this draw (stabilized layers), by clip. */
  private liveFrames = new Map<string, VideoFrame>()
  private scratch = new Scratch()
  /** Reversed clips drawn from their reversed copy in the current live frame. */
  private revLive = new Set<string>()
  /** Preview: keyframe copies shown while exact seeks are on their way (instant scrubbing). */
  private scrub: ScrubFrameCache | null = null
  /** Clips drawn from a held / keyframe copy in the current live frame (exact seek still on its way). */
  private scrubLive = new Map<string, { image: ImageBitmap | HTMLCanvasElement; width: number; height: number }>()
  /** The last live frame had a clip still waiting for its exact frame (new copies are worth a redraw). */
  private scrubWaiting = false
  /** Since when (performance.now) the live frame has been waiting for exact frames, and a pending re-check. */
  private scrubWaitSince = 0
  private scrubWaitKey = ''
  private scrubPoll: ReturnType<typeof setTimeout> | null = null

  constructor(opts: FrameRendererOptions) {
    this.opts = opts
    this.pool = new VideoPool(() => this.opts.onInvalidate?.())
    if (opts.purpose === 'preview' && !scrubFramesOff()) {
      this.scrub = new ScrubFrameCache(() => {
        if (this.scrubWaiting) this.opts.onInvalidate?.()
      })
    }
  }

  /** Instant-scrub cache counters (tests / diagnostics), or null when off. */
  scrubStats(): (ScrubFrameCache['stats'] & ReturnType<ScrubFrameCache['info']>) | null {
    return this.scrub ? { ...this.scrub.stats, ...this.scrub.info() } : null
  }

  setUseProxies(v: boolean): void {
    this.opts = { ...this.opts, useProxies: v }
  }

  resolve(project: Project, t: Micros): ResolvedFrame {
    return resolveFrame(project, t, { measureText })
  }

  private urlFor(project: Project, mediaId: string, variant?: { path: string } | null): string | null {
    const m = project.media[mediaId]
    if (!m) return null
    // Derived render (noise reduction / optical flow): same file for preview and export.
    if (variant) return mediaUrlFor(variant.path)
    return mediaUrlFor(this.opts.purpose === 'export' ? exportPath(m) : previewPath(m, !!this.opts.useProxies))
  }

  private sources(project: Project): FrameSources {
    return {
      get: (layer: VisualLayer): LayerSource | null => {
        if (!layer.mediaId) return null
        const url = this.urlFor(project, layer.mediaId, layer.variant)
        if (!url) return null
        if (layer.type === 'image') {
          const anim = layer.imageTime != null ? this.animatedFor(project, layer.mediaId, url) : null
          if (anim?.value) {
            const a = anim.value
            const bmp = a.bitmaps[frameIndexAt(a.starts, a.duration, layer.imageTime!)]
            if (bmp) return { image: bmp, width: bmp.width, height: bmp.height, isStatic: true }
          }
          // Still image, or the animation is still decoding (its first frame meanwhile).
          const img = imageSourceFor(url, () => this.opts.onInvalidate?.())
          return img ? { ...img, isStatic: true } : null
        }
        if (layer.type === 'video') {
          if (layer.frameMix) {
            const mixed = this.mixedSource(layer, project)
            if (mixed) return mixed
          }
          const live = this.liveFrames.get(layer.clipId)
          if (live) return { image: live, width: live.displayWidth, height: live.displayHeight, isStatic: false }
          const sb = this.scrubLive.get(layer.clipId)
          if (sb) return { ...sb, isStatic: false }
          const se = this.seq.get(layer.clipId)
          if (se?.keptFrame) return { image: se.keptFrame, width: se.keptFrame.width, height: se.keptFrame.height, isStatic: false }
          const sf = se?.frame
          if (sf) return { image: sf, width: sf.displayWidth, height: sf.displayHeight, isStatic: false }
          // Reversed copy while it plays; until it has a frame, the original element's last frame.
          const rf = this.revLive.has(layer.clipId) ? this.pool.frame(revKey(layer.clipId)) : null
          const f = rf ?? this.pool.frame(layer.clipId)
          return f ? { ...f, isStatic: false } : null
        }
        return null
      }
    }
  }

  /** Decoded frames of an animated image layer (GIF / WebP), or null when the file isn't one. */
  private animatedFor(project: Project, mediaId: string, url: string): ReturnType<typeof animatedFrames> | null {
    const m = project.media[mediaId]
    const mime = m ? animatedMimeFor(m.path) : null
    return mime ? animatedFrames(url, mime, () => this.opts.onInvalidate?.()) : null
  }

  /** Blend of a layer's frameMix, from whichever frames are available. */
  private mixedSource(layer: VisualLayer, project: Project): LayerSource | null {
    const mix = layer.frameMix!
    // Stabilized: line every blended frame up with the one the layer's correction is for.
    const clip = layer.stabilize ? layerClip(project, layer) : undefined
    const fps = layer.mediaId ? project.media[layer.mediaId]?.fps : undefined
    const off = layer.variant?.offset ?? 0
    const main = clip?.type === 'video' && layer.sourceTime != null ? stabilizeAt(clip.stabilization, layer.sourceTime + off, fps) : null
    const images: MixImage[] = []
    let w = 0
    let h = 0
    const se = this.seq.get(layer.clipId)
    mix.forEach((m, i) => {
      let img: { image: CanvasImageSource; width: number; height: number } | null = null
      const bm = se?.mix?.[i]
      if (bm) img = { image: bm, width: bm.width, height: bm.height }
      else if (this.mixMode === 'history') img = this.pool.historyFrame(layer.clipId, usToSeconds(m.time))
      else img = this.pool.frame(mixKey(layer.clipId, i))
      if (!img) return
      if (!w) {
        w = img.width
        h = img.height
      }
      const own = main && clip?.type === 'video' ? stabilizeAt(clip.stabilization, m.time + off, fps) : null
      images.push({ image: img.image, weight: m.weight, offset: own && main ? { x: own.x - main.x, y: own.y - main.y } : undefined })
    })
    if (images.length < 2 && this.mixMode === 'history') return null
    if (this.mixMode === 'history') this.stats.blendedLive++
    const canvas = blendFrames(this.scratch, layer.clipId, w, h, images)
    if (!canvas) return null
    return { image: canvas as unknown as LayerSource['image'], width: w, height: h, isStatic: false }
  }

  /** URL of the reversed preview copy to play for a reversed clip, or null (not reversed / not ready / export). */
  private reversedUrl(project: Project, clipId: string, mediaId: string, speed: number): string | null {
    if (this.opts.purpose !== 'preview') return null
    const c = project.clips[clipId]
    if (c?.type !== 'video' || !c.reverse || c.freezeFrame || speed > MAX_PLAY_RATE) return null
    const m = project.media[mediaId]
    return m?.reversedPath && !m.missing ? mediaUrlFor(m.reversedPath) : null
  }

  private frameDur(project: Project, mediaId: string): number {
    const fps = project.media[mediaId]?.fps
    return 1 / (fps && fps > 0 ? fps : 30)
  }

  /**
   * Live preview: sync decoders to time `t` and draw what they currently hold.
   * Returns the resolved frame (used for hit testing / overlays).
   */
  drawLive(
    c: CanvasRenderingContext2D,
    project: Project,
    t: Micros,
    scale: number,
    playing: boolean,
    /** Optional tweak of the resolved frame before drawing (hover previews). */
    adjust?: (frame: ResolvedFrame) => ResolvedFrame
  ): ResolvedFrame {
    const resolved = this.resolve(project, t)
    const frame = adjust ? adjust(resolved) : resolved
    // PF-006: a rendered file of this segment (same content key) plays instead of live compositing.
    const cache = this.opts.purpose === 'preview' && frame === resolved ? this.cacheItems(project, t, playing) : null
    if (cache?.ready) {
      this.pool.sync([...cache.items, ...cache.prerollLive(project)], playing)
      this.drawCached(c, cache.key)
      return frame
    }
    const reqs = videoRequests(project, frame, t, playing ? PREROLL : 0)
    const mixes = new Map(flattenLayers(frame).filter((l) => l.frameMix).map((l) => [l.clipId, l.frameMix!]))
    this.revLive.clear()
    this.mixMode = playing ? 'history' : 'exact'
    this.scratch.prune()
    this.pool.sync(
      [...(cache?.items ?? []), ...reqs.flatMap((r) => {
        const url = this.urlFor(project, r.mediaId, r.variant)
        if (!url) return []
        const frameDur = r.variant?.fps ? 1 / r.variant.fps : this.frameDur(project, r.mediaId)
        const item = { key: r.clipId, url, desired: usToSeconds(r.sourceTime), speed: r.speed, canPlay: r.canPlay && !r.upcoming, frameDur }
        const mix = mixes.get(r.clipId)
        // Reversed clip with a reversed copy ready: while playing, play that copy forwards (smooth)
        // instead of seeking the original backwards frame by frame. Paused frames stay exact seeks.
        const rev = playing && !mix && !r.variant ? this.reversedUrl(project, r.clipId, r.mediaId, r.speed) : null
        if (rev) {
          if (!r.upcoming) this.revLive.add(r.clipId)
          return [{ ...item, key: revKey(r.clipId), url: rev, canPlay: !r.upcoming, reversed: true }]
        }
        if (!mix) return [item]
        if (playing && item.canPlay) {
          // Play slightly ahead of the newest frame needed and blend the frames the element just showed.
          return [{ ...item, desired: usToSeconds(mix[mix.length - 1].time) + frameDur / 2, history: true }]
        }
        // Paused / scrubbing / reversed: one element per blended frame, each seeked exactly.
        return mix.map((m, i) => ({ ...item, key: mixKey(r.clipId, i), desired: usToSeconds(m.time), canPlay: false }))
      })],
      playing
    )
    this.pickScrubFrames(project, reqs, mixes, playing)
    // While playing, the element can be a frame (or more, on a busy machine) off the resolved source
    // time: grab the frame it holds and steady THAT frame, or the correction would add shake.
    let drawn = frame
    const grabbed: VideoFrame[] = []
    if (playing && frame.layers.some((l) => l.stabilize && !l.frameMix)) {
      drawn = {
        ...frame,
        layers: frame.layers.map((l) => {
          if (!l.stabilize || l.frameMix) return l
          const clip = project.clips[l.clipId]
          const vf = clip?.type === 'video' ? this.pool.snapshot(l.clipId) : null
          if (!vf || clip?.type !== 'video') return l
          grabbed.push(vf)
          this.liveFrames.set(l.clipId, vf)
          const st = stabilizeAt(clip.stabilization, vf.timestamp + (l.variant?.offset ?? 0), project.media[clip.mediaId]?.fps)
          return st ? { ...l, stabilize: st } : l
        })
      }
    }
    try {
      renderFrame(c, drawn, { scale, sources: this.sources(project), processor: getSharedProcessor(), placeholders: this.opts.purpose === 'preview' })
    } finally {
      this.liveFrames.clear()
      this.scrubLive.clear()
      for (const vf of grabbed) vf.close()
    }
    return frame
  }

  /**
   * Paused / scrubbing: a clip whose exact seek hasn't landed yet shows the
   * closest picture to the wanted time among what its element still shows, the
   * copy of its last landed seek, and the cached keyframe (instant scrubbing,
   * core/playback/scrubFrames.ts). Also points the keyframe cache at the playhead.
   */
  private pickScrubFrames(project: Project, reqs: ReturnType<typeof videoRequests>, mixes: Map<string, unknown>, playing: boolean): void {
    this.scrubWaiting = false
    const sc = this.scrub
    sc?.setActive(!playing)
    if (playing || this.opts.purpose !== 'preview') return
    for (const r of reqs) {
      if (r.upcoming || mixes.has(r.clipId)) continue
      const url = this.urlFor(project, r.mediaId, r.variant)
      if (!url) continue
      sc?.focus(url, r.sourceTime)
      const frameDur = r.variant?.fps ? 1 / r.variant.fps : this.frameDur(project, r.mediaId)
      if (this.pool.settledAt(r.clipId, usToSeconds(r.sourceTime), frameDur)) continue
      this.scrubWaiting = true
      // Time (µs) of the picture that would be drawn; null = none (or unknown).
      const shownS = this.pool.frame(r.clipId) ? this.pool.shownTime(r.clipId) : null
      let at: number | null = shownS == null ? null : shownS * 1e6
      let best: { image: ImageBitmap | HTMLCanvasElement; width: number; height: number } | null = null
      const held = this.pool.heldFrame(r.clipId)
      if (held && preferScrubFrame(r.sourceTime, at, held.mediaTime * 1e6)) {
        best = { image: held.image, width: held.image.width, height: held.image.height }
        at = held.mediaTime * 1e6
      }
      const c = sc?.nearest(url, r.sourceTime)
      if (c && preferScrubFrame(r.sourceTime, at, c.pts)) {
        best = { image: c.image, width: c.image.width, height: c.image.height }
        sc!.noteHit()
      }
      if (best) this.scrubLive.set(r.clipId, { image: best.image, width: best.width, height: best.height })
    }
    // Still waiting: check again shortly, so the next seek is issued and the exact frame drawn even
    // if no element event arrives (a redraw only happens when something changes). Bounded, in case
    // a frame never settles.
    const now = performance.now()
    const key = reqs.map((r) => `${r.clipId}@${r.sourceTime}`).join(',')
    if (!this.scrubWaiting) this.scrubWaitSince = 0
    else {
      if (!this.scrubWaitSince || key !== this.scrubWaitKey) this.scrubWaitSince = now
      this.scrubWaitKey = key
      if (now - this.scrubWaitSince < SCRUB_POLL_FOR_MS && !this.scrubPoll) {
        this.scrubPoll = setTimeout(() => {
          this.scrubPoll = null
          this.opts.onInvalidate?.()
        }, SCRUB_POLL_MS)
      }
    }
  }

  /**
   * PF-006: pool items for the cached render under `t` (and the next cached one
   * when close), whether its element already shows the right frame, and the
   * live clips to pre-roll when the cached stretch ends soon.
   */
  private cacheItems(project: Project, t: Micros, playing: boolean): { key: string; ready: boolean; items: VideoItem[]; prerollLive: (p: Project) => VideoItem[] } | null {
    const rc = this.opts.renderCache
    const hit = rc?.at(project, t)
    if (!rc || !hit) return null
    const frameDur = 1 / hit.fps
    const key = `rc:${hit.key}`
    const desired = Math.max(0, (t - hit.start) / 1e6)
    const items: VideoItem[] = [{ key, url: mediaUrlFor(hit.path), desired, speed: 1, canPlay: true, frameDur }]
    const next = playing && hit.end - t <= PREROLL ? rc.after(project, t) : null
    if (next?.cached) items.push({ key: `rc:${next.cached.key}`, url: mediaUrlFor(next.cached.path), desired: 0, speed: 1, canPlay: false, frameDur })
    // Pre-roll whatever plays live after the cached stretch, so the switch back is seamless.
    const prerollLive = (p: Project): VideoItem[] => {
      if (!next || next.cached) return []
      const f = this.resolve(p, next.start)
      return videoRequests(p, f, next.start, 0).flatMap((r) => {
        const url = this.urlFor(p, r.mediaId, r.variant)
        if (!url) return []
        const fd = r.variant?.fps ? 1 / r.variant.fps : this.frameDur(p, r.mediaId)
        return [{ key: r.clipId, url, desired: usToSeconds(r.sourceTime), speed: r.speed, canPlay: false, frameDur: fd }]
      })
    }
    // Playing: the element just has to have a frame (sync keeps it on time; during a catch-up
    // seek it briefly holds the previous one, like any clip). Paused: exactly the right frame.
    const ready = playing ? this.pool.frame(key) != null : this.pool.settledAt(key, desired, frameDur)
    return { key, ready, items, prerollLive }
  }

  private drawCached(c: CanvasRenderingContext2D, key: string): void {
    const f = this.pool.frame(key)
    if (!f) return
    c.save()
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.imageSmoothingEnabled = true
    c.imageSmoothingQuality = 'high'
    c.drawImage(f.image, 0, 0, c.canvas.width, c.canvas.height)
    c.restore()
    this.stats.cacheFrames++
    this.lastCached = { key: key.slice(3), mediaTime: f.image.currentTime }
  }

  /** Wait until every source needed for time `t` holds the exact frame. */
  async prepare(project: Project, t: Micros): Promise<ResolvedFrame> {
    this.preparedProject = project
    this.mixMode = 'exact'
    this.scratch.prune()
    const frame = this.resolve(project, t)
    const jobs: Promise<unknown>[] = [ensureLuts(project)]
    this.lastPrepareSeeked = false
    // A canvas background photo (VE-024).
    if (frame.background.type === 'image') {
      const url = this.urlFor(project, frame.background.mediaId)
      if (url) jobs.push(loadImage(url).ready)
    }
    // Layers inside compound clips need their sources too.
    for (const l of flattenLayers(frame)) {
      if (!l.mediaId) continue
      const url = this.urlFor(project, l.mediaId, l.variant)
      if (!url) continue
      if (l.type === 'image') {
        jobs.push(loadImage(url).ready)
        if (l.imageTime != null) {
          const anim = this.animatedFor(project, l.mediaId, url)
          if (anim) jobs.push(anim.ready)
        }
      } else if (l.type === 'video' && l.frameMix) {
        const mix = l.frameMix
        if (this.opts.sequentialVideo) jobs.push(this.prepareSequentialMix(l.clipId, url, mix.map((m) => usToSeconds(m.time))))
        else {
          this.lastPrepareSeeked = true
          mix.forEach((m, i) => jobs.push(this.pool.seekExact(mixKey(l.clipId, i), url, usToSeconds(m.time))))
        }
      } else if (l.type === 'video' && l.sourceTime != null) {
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

  private seqEntry(clipId: string, url: string): SeqEntry {
    let e = this.seq.get(clipId)
    if (e && e.url !== url) {
      this.closeSeq(e)
      this.seq.delete(clipId)
      e = undefined
    }
    if (!e) {
      e = {
        url,
        source: SequentialVideoSource.open(url, (why) => {
          if (!this.seqProblems.includes(why) && this.seqProblems.length < 4) this.seqProblems.push(why)
        }),
        frame: null,
        lastUsed: this.seqTick,
        kept: new Map(),
        keptFrame: null,
        mix: null
      }
      this.seq.set(clipId, e)
    }
    e.lastUsed = this.seqTick
    return e
  }

  private closeSeq(e: SeqEntry): void {
    void e.source.then((s) => s?.close())
    for (const b of e.kept.values()) b.close()
    e.kept.clear()
    e.keptFrame = null
    e.mix = null
  }

  /** Decode (or reuse) every frame of a blended layer, in timestamp order, keeping copies. */
  private async prepareSequentialMix(clipId: string, url: string, times: number[]): Promise<void> {
    const e = this.seqEntry(clipId, url)
    e.frame = null
    e.keptFrame = null
    e.mix = null
    const src = await e.source
    if (src) {
      try {
        const want = times.map((t) => src.timestampAt(t))
        const order = times.map((_, i) => i).sort((a, b) => want[a] - want[b])
        for (const i of order) {
          if (e.kept.has(want[i])) continue
          const f = await src.frameAt(times[i])
          e.kept.set(want[i], await createImageBitmap(f))
          this.stats.sequential++
        }
        e.mix = want.map((ts) => e.kept.get(ts) ?? null)
        // Time moves forward: drop the oldest copies beyond the cap.
        const needed = new Set(want)
        const old = [...e.kept.keys()].filter((k) => !needed.has(k)).sort((a, b) => a - b)
        while (e.kept.size > KEPT_FRAMES && old.length) {
          const k = old.shift()!
          e.kept.get(k)!.close()
          e.kept.delete(k)
        }
        return
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        console.warn('[export] sequential decode failed, using seeks:', msg)
        if (this.seqProblems.length < 4) this.seqProblems.push(`decode error: ${msg}`)
        src.close()
        e.source = Promise.resolve(null)
      }
    }
    this.lastPrepareSeeked = true
    await Promise.all(times.map((t, i) => this.pool.seekExact(mixKey(clipId, i), url, t)))
  }

  private async prepareSequential(clipId: string, url: string, time: number): Promise<void> {
    const e = this.seqEntry(clipId, url)
    e.mix = null
    e.keptFrame = null
    const src = await e.source
    if (src) {
      // A frame the decoder already passed but a blended layer kept (speed ramp leaving slow-mo).
      const ts = src.timestampAt(time)
      const cur = src.currentTimestamp
      const kept = e.kept.get(ts)
      if (kept && cur != null && ts < cur) {
        e.frame = null
        e.keptFrame = kept
        this.stats.sequential++
        return
      }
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
        this.closeSeq(e)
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
  async drawOverlay(c: CanvasRenderingContext2D, project: Project, frame: ResolvedFrame, layers: VisualLayer[], scale = 1, transparent = true): Promise<void> {
    this.preparedProject = project
    const jobs: Promise<unknown>[] = [ensureLuts(project)]
    for (const l of layers) {
      if (l.type !== 'image' || !l.mediaId) continue
      const url = this.urlFor(project, l.mediaId)
      if (url) jobs.push(loadImage(url).ready)
      const anim = url && l.imageTime != null ? this.animatedFor(project, l.mediaId, url) : null
      if (anim) jobs.push(anim.ready)
    }
    await Promise.all(jobs)
    renderFrame(c, { ...frame, layers }, { scale, sources: this.sources(project), processor: getSharedProcessor(), placeholders: false, transparent })
  }

  /** Draw a frame returned by `prepare` (sources must still hold it). */
  draw(c: CanvasRenderingContext2D, frame: ResolvedFrame, scale = 1, processor: 'auto' | 'cpu' = 'auto', transparent = false): void {
    renderFrame(c, frame, { scale, sources: this.sources(this.preparedProject!), processor: getSharedProcessor(processor), placeholders: false, transparent })
  }

  /** Video decode errors for a clip (e.g. unsupported codec), for UI hints. */
  errorFor(clipId: string): string | null {
    return this.pool.errorFor(clipId)
  }

  dispose(): void {
    this.scrub?.dispose()
    this.scrub = null
    if (this.scrubPoll) clearTimeout(this.scrubPoll)
    for (const e of this.seq.values()) this.closeSeq(e)
    this.seq.clear()
    this.scratch.clear()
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
export function createExportRenderer(project: Project, scale = 1, opts: { sequentialVideo?: boolean; alpha?: boolean } = {}) {
  const sequentialVideo = opts.sequentialVideo ?? true
  // Transparent exports (PNG / ProRes 4444 / VP9 alpha): canvases keep alpha and the background is not drawn.
  const alpha = !!opts.alpha
  const width = Math.round(project.settings.width * scale)
  const height = Math.round(project.settings.height * scale)
  const canvas = Object.assign(document.createElement('canvas'), { width, height })
  const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha })!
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
        off ??= new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true, alpha })
        if (off) c = off as unknown as CanvasRenderingContext2D
      }
      renderer.draw(c, frame, scale, 'auto', alpha)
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
