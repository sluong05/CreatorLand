/**
 * Instant scrubbing: small decoded copies of each file's keyframes.
 *
 * Dragging the playhead over 4K / HDR phone footage used to freeze the player:
 * every exact <video> seek decodes from the previous keyframe (about one a
 * second on iPhone HEVC, so tens of 4K frames per seek). While the preview is
 * paused this cache decodes the keyframes around the playhead in the
 * background with WebCodecs (a keyframe decodes on its own, so each costs one
 * frame) and keeps copies at most `MAX_WIDTH` wide. While an exact seek is on
 * its way, the renderer draws the cached keyframe nearest to the wanted time
 * (core/playback/scrubFrames.ts `preferScrubFrame`); the exact frame replaces it
 * as soon as the seek lands, so paused frames and exports are unchanged.
 *
 * Only MP4 / MOV files the export's index reads are cached (others keep plain
 * seeks). Decoding pauses while the timeline plays.
 */
import { lastAtOrBefore, nextKeyframe, scrubFrameSize } from '@core/playback/scrubFrames'
import { readMp4VideoIndex, type Mp4VideoIndex } from '@core/media/mp4Index'
import { SEEK_EPSILON } from '@core/playback/videoSync'
import { decoderConfigFor, fileSize, readRange } from './sequentialVideo'

/** Cached copies are at most this wide (the player shows them only while scrubbing). */
export const SCRUB_MAX_WIDTH = 960
/** Decoded copies kept in memory, all files together. */
export const SCRUB_MAX_BYTES = 384 * 1024 * 1024
/** Keyframes are decoded up to this far (µs) from the playhead. */
export const SCRUB_WINDOW: number = 60_000_000

interface CachedFrame {
  pts: number
  bitmap: ImageBitmap
  bytes: number
}

interface FileEntry {
  url: string
  state: 'opening' | 'ready' | 'off'
  index: Mp4VideoIndex | null
  config: VideoDecoderConfig | null
  /** Decode-order sample index of each sync sample, sorted by presentation time. */
  syncSamples: number[]
  /** Presentation time (µs) of each entry of `syncSamples`. */
  syncPts: number[]
  /** Entries of `syncSamples` decoded (or failed); evicted ones are removed again. */
  done: Set<number>
  frames: Map<number, CachedFrame>
  /** Cached pts, ascending (lookup). */
  cachedPts: number[]
  cachedBySync: number[]
  /** Playhead position in this file (µs) and when it was last asked for. */
  focus: number
  focusedAt: number
  /** Focus when failed / evicted keyframes were last allowed to decode again. */
  retryFrom: number
  decoder: VideoDecoder | null
  /** Frame size of the copies. */
  size: { width: number; height: number } | null
}

export class ScrubFrameCache {
  private files = new Map<string, FileEntry>()
  private active = true
  private pumping = false
  private disposed = false
  private bytes = 0
  /** Diagnostics / tests. */
  readonly stats = { decoded: 0, failed: 0, evicted: 0, hits: 0 }

  /** `onFrame` fires when a new copy was added (the player may want to redraw). */
  constructor(private onFrame: () => void, private maxBytes = SCRUB_MAX_BYTES) {}

  /** Decoding runs only while active (the preview is paused). */
  setActive(on: boolean): void {
    if (this.active === on) return
    this.active = on
    if (on) this.pump()
  }

  /** The player is paused at media time `timeUs` of `url`: decode keyframes around it. */
  focus(url: string, timeUs: number): void {
    let f = this.files.get(url)
    if (!f) {
      f = { url, state: 'opening', index: null, config: null, syncSamples: [], syncPts: [], done: new Set(), frames: new Map(), cachedPts: [], cachedBySync: [], focus: timeUs, retryFrom: timeUs, focusedAt: performance.now(), decoder: null, size: null }
      this.files.set(url, f)
      void this.open(f)
    }
    // Moved far: keyframes evicted for lack of room may be decoded again.
    if (Math.abs(timeUs - f.retryFrom) > SCRUB_WINDOW / 2) {
      for (const k of [...f.done]) if (!f.frames.has(k)) f.done.delete(k)
      f.retryFrom = timeUs
    }
    f.focus = timeUs
    f.focusedAt = performance.now()
    this.pump()
  }

  /** Cached keyframe shown at media time `timeUs` (the last one at or before it), or null. */
  nearest(url: string, timeUs: number): { pts: number; image: ImageBitmap } | null {
    const f = this.files.get(url)
    if (!f || !f.cachedPts.length) return null
    const i = lastAtOrBefore(f.cachedPts, Math.trunc(timeUs + SEEK_EPSILON * 1e6))
    const fr = f.frames.get(f.cachedBySync[i])
    if (!fr) return null
    return { pts: fr.pts, image: fr.bitmap }
  }

  noteHit(): void {
    this.stats.hits++
  }

  /** Copies held per file (tests / diagnostics). */
  info(): { files: number; frames: number; bytes: number } {
    let frames = 0
    for (const f of this.files.values()) frames += f.frames.size
    return { files: this.files.size, frames, bytes: this.bytes }
  }

  private async open(f: FileEntry): Promise<void> {
    try {
      if (typeof VideoDecoder === 'undefined') throw new Error('WebCodecs unavailable')
      const size = await fileSize(f.url)
      const r = await readMp4VideoIndex((o, l) => readRange(f.url, o, l), size)
      if (!r.ok) throw new Error(r.reason)
      const config = decoderConfigFor(r.index, true)
      if (!(await VideoDecoder.isConfigSupported(config)).supported) throw new Error(`${r.index.codec} not supported`)
      const sync: number[] = []
      for (let i = 0; i < r.index.isSync.length; i++) if (r.index.isSync[i]) sync.push(i)
      sync.sort((a, b) => r.index.ptsUs[a] - r.index.ptsUs[b])
      f.index = r.index
      f.config = config
      f.syncSamples = sync
      f.syncPts = sync.map((i) => r.index.ptsUs[i])
      f.state = 'ready'
      this.pump()
    } catch {
      f.state = 'off'
    }
  }

  /** The file with work to do that the player looked at most recently, and its next keyframe. */
  private pick(): { f: FileEntry; k: number } | null {
    const files = [...this.files.values()].filter((f) => f.state === 'ready').sort((a, b) => b.focusedAt - a.focusedAt)
    for (const f of files) {
      const k = nextKeyframe(f.syncPts, f.done, f.focus, SCRUB_WINDOW)
      if (k >= 0) return { f, k }
      this.closeDecoder(f)
    }
    return null
  }

  private pump(): void {
    if (this.pumping || this.disposed || !this.active) return
    this.pumping = true
    void (async () => {
      try {
        for (;;) {
          if (this.disposed || !this.active) break
          const next = this.pick()
          if (!next) break
          await this.decodeKeyframe(next.f, next.k)
          // Let the player draw between frames.
          await new Promise((r) => setTimeout(r, 0))
        }
      } finally {
        this.pumping = false
      }
    })()
  }

  private decoderFor(f: FileEntry, onFrame: (v: VideoFrame) => void, onError: (e: unknown) => void): VideoDecoder {
    if (f.decoder && f.decoder.state === 'configured') {
      handlers.set(f.decoder, { onFrame, onError })
      return f.decoder
    }
    const dec = new VideoDecoder({
      output: (v) => {
        const h = handlers.get(dec)
        if (h) h.onFrame(v)
        else v.close()
      },
      error: (e) => handlers.get(dec)?.onError(e)
    })
    dec.configure(f.config!)
    handlers.set(dec, { onFrame, onError })
    f.decoder = dec
    return dec
  }

  private async decodeKeyframe(f: FileEntry, k: number): Promise<void> {
    f.done.add(k)
    const idx = f.index!
    const sample = f.syncSamples[k]
    let out: VideoFrame | null = null
    try {
      const data = await readRange(f.url, idx.offsets[sample], idx.sizes[sample])
      let failure: unknown = null
      const dec = this.decoderFor(
        f,
        (v) => {
          if (out) out.close()
          out = v
        },
        (e) => (failure = e)
      )
      dec.decode(new EncodedVideoChunk({ type: 'key', timestamp: idx.ptsUs[sample], data }))
      await dec.flush()
      if (failure) throw failure
      const frame = out as VideoFrame | null
      if (!frame) throw new Error('no frame')
      if (this.disposed || !this.files.has(f.url)) return
      f.size ??= scrubFrameSize(frame.displayWidth, frame.displayHeight, SCRUB_MAX_WIDTH)
      const bitmap = await createImageBitmap(frame, { resizeWidth: f.size.width, resizeHeight: f.size.height, resizeQuality: 'medium' })
      if (this.disposed || !this.files.has(f.url)) {
        bitmap.close()
        return
      }
      const bytes = bitmap.width * bitmap.height * 4
      f.frames.set(k, { pts: idx.ptsUs[sample], bitmap, bytes })
      this.bytes += bytes
      this.reindex(f)
      this.stats.decoded++
      this.evict()
      this.onFrame()
    } catch {
      this.stats.failed++
      // A broken decoder is rebuilt for the next keyframe.
      this.closeDecoder(f)
    } finally {
      ;(out as VideoFrame | null)?.close()
    }
  }

  private reindex(f: FileEntry): void {
    const ks = [...f.frames.keys()].sort((a, b) => a - b)
    f.cachedBySync = ks
    f.cachedPts = ks.map((k) => f.frames.get(k)!.pts)
  }

  /** Over budget: drop copies of files looked at longest ago, farthest from their playhead first. */
  private evict(): void {
    if (this.bytes <= this.maxBytes) return
    const files = [...this.files.values()].sort((a, b) => a.focusedAt - b.focusedAt)
    for (const f of files) {
      const far = [...f.frames.entries()].sort((a, b) => Math.abs(b[1].pts - f.focus) - Math.abs(a[1].pts - f.focus))
      for (const [k, fr] of far) {
        if (this.bytes <= this.maxBytes) break
        fr.bitmap.close()
        f.frames.delete(k)
        // Still near the playhead: stays "done" (decoding it again now would only evict another).
        if (Math.abs(fr.pts - f.focus) > SCRUB_WINDOW) f.done.delete(k)
        this.bytes -= fr.bytes
        this.stats.evicted++
      }
      this.reindex(f)
      if (this.bytes <= this.maxBytes) return
    }
  }

  private closeDecoder(f: FileEntry): void {
    if (!f.decoder) return
    handlers.delete(f.decoder)
    try {
      if (f.decoder.state !== 'closed') f.decoder.close()
    } catch {
      /* already closed */
    }
    f.decoder = null
  }

  dispose(): void {
    this.disposed = true
    for (const f of this.files.values()) {
      this.closeDecoder(f)
      for (const fr of f.frames.values()) fr.bitmap.close()
      f.frames.clear()
    }
    this.files.clear()
    this.bytes = 0
  }
}

const handlers = new WeakMap<VideoDecoder, { onFrame: (v: VideoFrame) => void; onError: (e: unknown) => void }>()
