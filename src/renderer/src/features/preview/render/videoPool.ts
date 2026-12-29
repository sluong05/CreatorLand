/**
 * A pool of muted <video> elements used as frame sources, one per clip (the
 * same media used twice at different times needs two decoders).
 *
 * Two ways to drive it:
 *  - `sync()` (live preview): called every animation frame with the desired
 *    source time of each visible/upcoming clip; applies `decideVideoSync`
 *    (rate nudges while playing, exact seeks while paused/scrubbing).
 *  - `seekExact()` (export, frame-accurate tools): seeks and resolves once the
 *    requested frame is decoded and drawable.
 *
 * Audio never comes from these elements: the Web Audio engine plays decoded PCM.
 */
import { decideVideoSync, seekTargetFor } from '@core/playback/videoSync'

export interface VideoItem {
  /** Pool key, normally the clip id. */
  key: string
  url: string
  /** Desired source time (s). */
  desired: number
  speed: number
  /** False for reversed / freeze-frame clips (seek-driven). */
  canPlay: boolean
  /** Source frame duration (s). */
  frameDur: number
  /**
   * Keep copies of the last few presented frames (live smooth slow-mo / speed
   * blur blends them; see `historyFrame`).
   */
  history?: boolean
  /**
   * The element plays a reversed copy of the media (main/media/reverse.ts):
   * `desired` is still a source time and is mapped to (duration − desired).
   */
  reversed?: boolean
}

/** A presented frame copied for blending. */
interface HistoryFrame {
  mediaTime: number
  canvas: HTMLCanvasElement
}

/** Longest wait for a seeked frame to be presented before drawing it anyway (ms). */
const PRESENT_WAIT_MS = 120

/** A landed seek whose frame wasn't reported presented counts as settled after this long (ms). */
const PRESENTED_GRACE_MS = 250

/** Held copies (paused, shown during the next seek) are at most this wide. */
const HELD_MAX_WIDTH = 1280

/** Frames kept per element for live blending. */
const HISTORY_FRAMES = 10
/** Copies are at most this wide (preview only). */
const HISTORY_MAX_WIDTH = 1920

interface Entry {
  el: HTMLVideoElement
  url: string
  seekTarget: number | null
  /** performance.now() when the current seek started. */
  seekAt: number
  /**
   * performance.now() when the last seek landed, until its frame is presented
   * (requestVideoFrameCallback); null otherwise. A new seek before that throws
   * the landed frame away unseen (the player froze while dragging).
   */
  landedAt: number | null
  /** performance.now() when the last seek landed (kept after presentation; see `settledAt`). */
  lastLandedAt: number
  wakeTimer: ReturnType<typeof setTimeout> | null
  lastUsed: number
  error: string | null
  waiters: (() => void)[]
  /** Media time of the last frame actually presented (requestVideoFrameCallback), and when (performance.now ms). */
  presented: { mediaTime: number; at: number } | null
  keepHistory: boolean
  history: HistoryFrame[]
  /**
   * Copy of the last frame presented while paused. During a seek the element
   * has no drawable frame (readyState drops to HAVE_METADATA), so without it a
   * scrub over slow-to-seek footage drew placeholders instead of pictures.
   */
  held: HistoryFrame | null
}

const MAX_IDLE_MS = 15_000
const MAX_ELEMENTS = 24

export class VideoPool {
  private entries = new Map<string, Entry>()
  private host: HTMLElement
  /** Seeks started / finished (diagnostics and scrub benchmarks). */
  readonly stats = { seeks: 0, landed: 0 }

  /** `onFrame` is called when an element has a new frame worth redrawing (seek done, data loaded). */
  constructor(private onFrame: () => void) {
    // Elements live in the DOM (tiny, nearly invisible) so Chromium keeps decoding them normally.
    this.host = document.createElement('div')
    this.host.setAttribute('aria-hidden', 'true')
    Object.assign(this.host.style, {
      position: 'fixed',
      left: '0',
      bottom: '0',
      width: '2px',
      height: '2px',
      overflow: 'hidden',
      opacity: '0.01',
      pointerEvents: 'none',
      zIndex: '-1'
    })
    document.body.appendChild(this.host)
  }

  private ensure(key: string, url: string): Entry {
    let e = this.entries.get(key)
    if (e && e.url !== url) {
      this.remove(key)
      e = undefined
    }
    if (!e) {
      const el = document.createElement('video')
      el.muted = true
      el.playsInline = true
      el.preload = 'auto'
      el.crossOrigin = 'anonymous' // keep canvases untainted
      el.disableRemotePlayback = true
      el.width = 2
      el.height = 2
      const entry: Entry = { el, url, seekTarget: null, seekAt: 0, landedAt: null, lastLandedAt: 0, wakeTimer: null, lastUsed: performance.now(), error: null, waiters: [], presented: null, keepHistory: false, history: [], held: null }
      const settle = () => {
        const ws = entry.waiters
        entry.waiters = []
        ws.forEach((w) => w())
      }
      el.addEventListener('seeked', () => {
        this.stats.landed++
        entry.seekTarget = null
        entry.landedAt = entry.lastLandedAt = performance.now()
        settle()
        this.onFrame()
      })
      el.addEventListener('loadeddata', () => {
        settle()
        this.onFrame()
      })
      el.addEventListener('error', () => {
        entry.error = el.error?.message || 'This video could not be decoded'
        settle()
        this.onFrame()
      })
      // Track what is really on screen: currentTime runs ahead of the presented frame
      // by the decode/compositor pipeline, which would otherwise show up as a constant lag.
      const onVideoFrame = (now: number, meta: VideoFrameCallbackMetadata) => {
        entry.presented = { mediaTime: meta.mediaTime, at: now }
        const waited = entry.landedAt != null
        entry.landedAt = null
        if (entry.keepHistory) this.capture(entry, meta.mediaTime)
        else if (el.paused) this.hold(entry, meta.mediaTime)
        // A paused element was holding its next seek for this frame (see `sync`). Paused, also
        // redraw for any newly presented frame: on macOS the frame of a seek can be presented
        // after 'seeked' and after a late presentation of the previous seek used up `landedAt`,
        // and the player then kept showing the previous frame until something else changed.
        if (waited || el.paused) this.onFrame()
        if (this.entries.get(key) === entry) el.requestVideoFrameCallback(onVideoFrame)
      }
      if ('requestVideoFrameCallback' in el) el.requestVideoFrameCallback(onVideoFrame)
      el.src = url
      this.host.appendChild(el)
      this.entries.set(key, entry)
      e = entry
      this.evict()
    }
    e.lastUsed = performance.now()
    return e
  }

  /** Copy the frame the element just presented into its history ring. */
  private capture(e: Entry, mediaTime: number): void {
    const vw = e.el.videoWidth
    const vh = e.el.videoHeight
    if (!vw || !vh) return
    const k = Math.min(1, HISTORY_MAX_WIDTH / vw)
    const w = Math.round(vw * k)
    const h = Math.round(vh * k)
    const reuse = e.history.length >= HISTORY_FRAMES ? e.history.shift()! : null
    const canvas = reuse?.canvas ?? document.createElement('canvas')
    if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h })
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(e.el, 0, 0, w, h)
    e.history = e.history.filter((f) => f.mediaTime < mediaTime)
    e.history.push({ mediaTime, canvas })
  }

  /** Keep a copy of the frame a paused element just presented (see `Entry.held`). */
  private hold(e: Entry, mediaTime: number): void {
    const vw = e.el.videoWidth
    const vh = e.el.videoHeight
    if (!vw || !vh || e.el.readyState < 2) return
    const k = Math.min(1, HELD_MAX_WIDTH / vw)
    const w = Math.round(vw * k)
    const h = Math.round(vh * k)
    const canvas = e.held?.canvas ?? document.createElement('canvas')
    if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h })
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(e.el, 0, 0, w, h)
    e.held = { mediaTime, canvas }
  }

  /** The copy of the last frame a paused element presented (media time in s), or null. */
  heldFrame(key: string): { mediaTime: number; image: HTMLCanvasElement } | null {
    const h = this.entries.get(key)?.held
    return h ? { mediaTime: h.mediaTime, image: h.canvas } : null
  }

  /**
   * The newest kept frame at or before source time `time` (s), or null. Live
   * playback only (elements driven with `history: true`).
   */
  historyFrame(key: string, time: number): { image: HTMLCanvasElement; width: number; height: number } | null {
    const e = this.entries.get(key)
    if (!e) return null
    let best: HistoryFrame | null = null
    for (const f of e.history) if (f.mediaTime <= time + 0.002 && (!best || f.mediaTime > best.mediaTime)) best = f
    return best ? { image: best.canvas, width: e.el.videoWidth, height: e.el.videoHeight } : null
  }

  private seek(e: Entry, to: number) {
    e.history = []
    this.stats.seeks++
    e.seekTarget = to
    e.seekAt = performance.now()
    // fastSeek snaps to keyframes; we need exact frames, so always set currentTime.
    e.el.currentTime = to
  }

  /** Live preview sync; call once per animation frame. */
  sync(items: readonly VideoItem[], playing: boolean): void {
    for (const it of items) {
      const e = this.ensure(it.key, it.url)
      e.keepHistory = !!it.history && playing
      if (!e.keepHistory && e.history.length) e.history = []
      if (e.error || e.el.readyState < 1) continue // wait for metadata
      // Paused and a seek just landed: let its frame reach the screen before seeking on.
      if (!playing && e.el.paused && e.landedAt != null && !document.hidden) {
        const left = PRESENT_WAIT_MS - (performance.now() - e.landedAt)
        if (left > 0) {
          // Redraw (and seek on) when presented, or after the wait if it never is.
          if (!e.wakeTimer) {
            e.wakeTimer = setTimeout(() => {
              e.wakeTimer = null
              this.onFrame()
            }, left + 1)
          }
          continue
        }
        e.landedAt = null
      }
      const dur = Number.isFinite(e.el.duration) ? e.el.duration : Infinity
      // Reversed copy: the source frame starting at p shows during reversed [dur − p − frameDur, dur − p).
      const want = it.reversed && Number.isFinite(dur) ? dur - it.desired - it.frameDur / 2 : it.desired
      const desired = Math.min(Math.max(0, want), Math.max(0, dur - it.frameDur / 2))
      // While playing, compare the presented frame (extrapolated to now) rather than currentTime.
      let current = e.el.currentTime
      const pr = e.presented
      if (playing && !e.el.paused && pr && performance.now() - pr.at < 250) {
        current = pr.mediaTime + ((performance.now() - pr.at) / 1000) * e.el.playbackRate
      }
      const a = decideVideoSync({
        playing,
        desired,
        current,
        paused: e.el.paused,
        seeking: e.seekTarget != null || e.el.seeking,
        seekTarget: e.seekTarget,
        seekAgeMs: e.seekTarget != null ? performance.now() - e.seekAt : undefined,
        speed: it.speed,
        canPlay: it.canPlay,
        frameDur: it.frameDur
      })
      switch (a.kind) {
        case 'seek':
          if (a.pause && !e.el.paused) e.el.pause()
          this.seek(e, a.to)
          break
        case 'play':
          e.el.playbackRate = a.rate
          if (Math.abs(e.el.currentTime - a.from) > it.frameDur) this.seek(e, a.from)
          void e.el.play().catch(() => undefined)
          break
        case 'rate':
          if (Math.abs(e.el.playbackRate - a.rate) > 1e-3) e.el.playbackRate = a.rate
          break
      }
    }
    // Pause elements that are no longer in use.
    const live = new Set(items.map((i) => i.key))
    for (const [k, e] of this.entries) if (!live.has(k) && !e.el.paused) e.el.pause()
  }

  /** Seek a clip's element to exactly `time` (s) and resolve when that frame is drawable. */
  async seekExact(key: string, url: string, time: number, timeoutMs = 10_000): Promise<void> {
    const e = this.ensure(key, url)
    if (!e.el.paused) e.el.pause()
    const deadline = performance.now() + timeoutMs
    // Resolves on the next element event (seeked / loadeddata / error) or at the deadline.
    const wait = () =>
      new Promise<void>((resolve) => {
        const t = setTimeout(resolve, Math.max(0, deadline - performance.now()))
        e.waiters.push(() => {
          clearTimeout(t)
          resolve()
        })
      })
    const timedOut = () => performance.now() >= deadline
    while (e.el.readyState < 1 && !e.error && !timedOut()) await wait()
    if (e.error || e.el.readyState < 1) return
    const dur = Number.isFinite(e.el.duration) ? e.el.duration : Infinity
    const target = Math.min(seekTargetFor(time), Math.max(0, dur - 0.001))
    if (Math.abs(e.el.currentTime - target) < 1e-4 && !e.el.seeking && e.seekTarget == null && e.el.readyState >= 2) return
    this.seek(e, target)
    // Wait for THIS seek to land. A fresh element fires 'loadeddata' for its first frame
    // after metadata, which can arrive mid-seek: returning then would draw frame 0.
    while ((e.el.seeking || e.seekTarget != null || e.el.readyState < 2) && !e.error && !timedOut()) await wait()
    // 'seeked' can fire before the decoded frame reaches the element: drawing it then gives a
    // black frame (seen in the transitions e2e as a fully black paused-preview frame). Wait for
    // the frame to be presented (requestVideoFrameCallback), briefly: hidden windows may never
    // present, and the frame is usually there already.
    if (!e.error && !document.hidden && 'requestVideoFrameCallback' in e.el) await this.presentedAfterSeek(e, PRESENT_WAIT_MS)
  }

  private presentedAfterSeek(e: Entry, ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      let done = false
      const finish = () => {
        if (done) return
        done = true
        clearTimeout(timer)
        resolve()
      }
      const timer = setTimeout(finish, ms)
      e.el.requestVideoFrameCallback(finish)
    })
  }

  /**
   * The element's current frame as a VideoFrame (its timestamp = that frame's
   * media time, µs) while playing, or null. Lets a caller draw exactly the
   * frame it computed something for; the caller closes it.
   */
  snapshot(key: string): VideoFrame | null {
    const e = this.entries.get(key)
    if (!e || e.error || e.el.paused || e.el.seeking || e.seekTarget != null || e.el.readyState < 2 || e.el.videoWidth === 0) return null
    if (typeof VideoFrame === 'undefined') return null
    try {
      return new VideoFrame(e.el)
    } catch {
      return null
    }
  }

  /** Media time (s) of the frame the element last put on screen, or null before its first. */
  shownTime(key: string): number | null {
    const e = this.entries.get(key)
    if (!e || e.error || e.el.readyState < 2) return null
    return e.presented?.mediaTime ?? null
  }

  /** The element has a drawable frame and isn't seeking (PF-006 cached playback). */
  hasFrame(key: string): boolean {
    const e = this.entries.get(key)
    return !!e && !e.error && e.el.readyState >= 2 && e.el.videoWidth > 0 && !e.el.seeking && e.seekTarget == null
  }

  /** Paused: the element shows the frame containing source time `time` (s) of a file with frames `frameDur` long. */
  settledAt(key: string, time: number, frameDur: number): boolean {
    const e = this.entries.get(key)
    if (!e || !this.hasFrame(key) || !e.el.paused) return false
    const frameOf = (s: number) => Math.floor(s / frameDur + 1e-3)
    if (frameOf(e.el.currentTime) !== frameOf(time)) return false
    // 'seeked' can fire before the new frame is on screen (drawing the element then gives the
    // previous frame, or black). Settled = that frame was presented, or the seek landed a while
    // ago (hidden windows, or an element that never reports presentation).
    if (document.hidden || !('requestVideoFrameCallback' in e.el)) return true
    if (e.presented) {
      // The presented frame starts at or just before the seek position (within a frame; VFR and
      // rounded timestamps fall back to the grace period).
      const d = e.el.currentTime - e.presented.mediaTime
      if (d > -frameDur / 2 && d < frameDur) return true
    }
    return performance.now() - e.lastLandedAt > PRESENTED_GRACE_MS
  }

  /** Drawable frame for a clip, or null (not loaded / error). */
  frame(key: string): { image: HTMLVideoElement; width: number; height: number } | null {
    const e = this.entries.get(key)
    if (!e || e.error || e.el.readyState < 2 || e.el.videoWidth === 0) return null
    return { image: e.el, width: e.el.videoWidth, height: e.el.videoHeight }
  }

  errorFor(key: string): string | null {
    return this.entries.get(key)?.error ?? null
  }

  /** Drop elements idle for a while, and the oldest beyond the cap. */
  private evict(): void {
    const now = performance.now()
    for (const [k, e] of this.entries) if (e.el.paused && now - e.lastUsed > MAX_IDLE_MS) this.remove(k)
    if (this.entries.size > MAX_ELEMENTS) {
      const byAge = [...this.entries].sort((a, b) => a[1].lastUsed - b[1].lastUsed)
      for (const [k] of byAge.slice(0, this.entries.size - MAX_ELEMENTS)) this.remove(k)
    }
  }

  private remove(key: string): void {
    const e = this.entries.get(key)
    if (!e) return
    if (e.wakeTimer) clearTimeout(e.wakeTimer)
    e.el.pause()
    e.el.removeAttribute('src')
    e.el.load() // release the decoder
    e.el.remove()
    this.entries.delete(key)
  }

  /** Per-element state (diagnostics: e2e failure reports). */
  describe(): Record<string, { currentTime: number; paused: boolean; seeking: boolean; readyState: number; seekTarget: number | null; presented: number | null; msSinceLanded: number | null }> {
    const out: ReturnType<VideoPool['describe']> = {}
    const now = performance.now()
    for (const [k, e] of this.entries)
      out[k] = { currentTime: e.el.currentTime, paused: e.el.paused, seeking: e.el.seeking, readyState: e.el.readyState, seekTarget: e.seekTarget, presented: e.presented?.mediaTime ?? null, msSinceLanded: e.lastLandedAt ? Math.round(now - e.lastLandedAt) : null }
    return out
  }

  get size(): number {
    return this.entries.size
  }

  dispose(): void {
    for (const k of [...this.entries.keys()]) this.remove(k)
    this.host.remove()
  }
}
