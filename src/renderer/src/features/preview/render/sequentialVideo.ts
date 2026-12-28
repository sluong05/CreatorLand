/**
 * Sequential video decoding for export (WebCodecs).
 *
 * The paused-preview path (`VideoPool.seekExact`) seeks a <video> element for
 * every frame; each seek re-decodes from the previous keyframe, which made
 * long exports crawl (~5 fps at 1080p60). Export walks time forwards, so here
 * each clip gets a `VideoDecoder` fed with the file's samples in decode order
 * and frames are taken as they come out: every source frame is decoded once.
 *
 * Frame choice matches the <video> element exactly: at source time t the frame
 * shown is the last one whose presentation time <= t (+ SEEK_EPSILON, the same
 * nudge `seekExact` applies). Going backwards (reversed clips, speed curves)
 * restarts from the nearest keyframe. Files the index can't handle (see
 * core/media/mp4Index.ts) or codecs WebCodecs can't decode return null from
 * `open`, and the caller keeps using exact seeks for that clip.
 */
import { decodeStartFor, presentationOrder, readMp4VideoIndex, sampleAt, type Mp4VideoIndex } from '@core/media/mp4Index'
import { SEEK_EPSILON } from '@core/playback/videoSync'
import { decoderAcceleration } from './decodePref'

/** Read [offset, offset+length) of a clmedia:// URL with an HTTP Range request. */
export async function readRange(url: string, offset: number, length: number): Promise<Uint8Array> {
  const res = await fetch(url, { headers: { Range: `bytes=${offset}-${offset + length - 1}` } })
  if (res.status !== 206 && res.status !== 200) throw new Error(`read failed (${res.status})`)
  const buf = new Uint8Array(await res.arrayBuffer())
  if (res.status === 200) return buf.subarray(offset, offset + length)
  return buf
}

export async function fileSize(url: string): Promise<number> {
  const res = await fetch(url, { headers: { Range: 'bytes=0-0' } })
  const cr = res.headers.get('Content-Range')
  await res.arrayBuffer().catch(() => undefined)
  const m = cr && /\/(\d+)$/.exec(cr)
  if (!m) throw new Error('no Content-Range')
  return Number(m[1])
}

/** WebCodecs config for an indexed MP4/MOV video track (same colour handling everywhere). */
export function decoderConfigFor(index: Mp4VideoIndex, optimizeForLatency: boolean): VideoDecoderConfig {
  return {
    codec: index.codec,
    description: index.description,
    codedWidth: index.codedWidth,
    codedHeight: index.codedHeight,
    optimizeForLatency,
    hardwareAcceleration: decoderAcceleration(),
    ...(index.colorSpace ? { colorSpace: index.colorSpace as VideoColorSpaceInit } : {})
  }
}

/** Bytes fetched per read when streaming samples. */
const READ_CHUNK = 8 * 1024 * 1024
/** Decoded frames held at most (hardware decoders have small frame pools). */
const MAX_BUFFERED = 12

export class SequentialVideoSource {
  private decoder: VideoDecoder | null = null
  private byPts: Uint32Array
  /** Next sample (decode order) to send to the decoder. */
  private next = 0
  /** Sync sample decoding (re)started at; its leading frames are skipped (see `feedOne`). */
  private start = 0
  private flushed = false
  /** Decoded frames not yet passed, by timestamp (µs). */
  private frames = new Map<number, VideoFrame>()
  private current: { ts: number; frame: VideoFrame } | null = null
  private error: Error | null = null
  private wake: (() => void) | null = null
  private cache: { start: number; data: Uint8Array } | null = null
  private pending: { start: number; promise: Promise<Uint8Array> } | null = null

  private constructor(
    private url: string,
    private size: number,
    private index: Mp4VideoIndex,
    private config: VideoDecoderConfig
  ) {
    this.byPts = presentationOrder(index)
  }

  /** Null when this file can't be decoded sequentially (caller falls back to seeking). */
  static async open(url: string, onOff?: (reason: string) => void): Promise<SequentialVideoSource | null> {
    const name = decodeURIComponent(url.split('/').pop() ?? '')
    if (typeof VideoDecoder === 'undefined') {
      onOff?.('WebCodecs unavailable')
      return null
    }
    try {
      const size = await fileSize(url)
      const r = await readMp4VideoIndex((o, l) => readRange(url, o, l), size)
      if (!r.ok) {
        console.info(`[export] sequential decode off for ${name}: ${r.reason}`)
        onOff?.(`${name}: ${r.reason}`)
        return null
      }
      const config = decoderConfigFor(r.index, false)
      const sup = await VideoDecoder.isConfigSupported(config)
      if (!sup.supported) {
        console.info(`[export] sequential decode off: ${r.index.codec} not supported by WebCodecs`)
        onOff?.(`${name}: ${r.index.codec} not supported by the decoder`)
        return null
      }
      return new SequentialVideoSource(url, size, r.index, config)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      console.info('[export] sequential decode off:', msg)
      onOff?.(`${name}: ${msg}`)
      return null
    }
  }

  private notify(): void {
    const w = this.wake
    this.wake = null
    w?.()
  }

  private waitForDecoder(): Promise<void> {
    return new Promise((resolve) => {
      this.wake = resolve
    })
  }

  private reset(from: number): void {
    this.decoder?.close()
    // Going backwards: the frame we showed is newer than what comes next; drop it so
    // the decoder's output isn't discarded as "older than current".
    this.current?.frame.close()
    this.current = null
    for (const f of this.frames.values()) f.close()
    this.frames.clear()
    this.flushed = false
    this.next = from
    this.start = from
    const dec = new VideoDecoder({
      output: (f) => {
        if (this.decoder !== dec) return f.close()
        // Frames older than what we already show can never be needed again.
        if (this.current && f.timestamp <= this.current.ts) f.close()
        else this.frames.set(f.timestamp, f)
        this.notify()
      },
      error: (e) => {
        this.error = e instanceof Error ? e : new Error(String(e))
        this.notify()
      }
    })
    dec.addEventListener('dequeue', () => this.notify())
    dec.configure(this.config)
    this.decoder = dec
  }

  /** Bytes of sample `i`, reading the file in large chunks (one read ahead). */
  private async sampleData(i: number): Promise<Uint8Array> {
    const off = this.index.offsets[i]
    const len = this.index.sizes[i]
    const inCache = (c: { start: number; data: Uint8Array } | null) => c && off >= c.start && off + len <= c.start + c.data.length
    if (!inCache(this.cache)) {
      if (this.pending && off >= this.pending.start) {
        const data = await this.pending.promise
        this.cache = { start: this.pending.start, data }
        this.pending = null
      }
      if (!inCache(this.cache)) {
        const n = Math.min(this.size - off, Math.max(len, READ_CHUNK))
        this.cache = { start: off, data: await readRange(this.url, off, n) }
      }
      const end = this.cache!.start + this.cache!.data.length
      if (end < this.size) {
        const n = Math.min(this.size - end, READ_CHUNK)
        this.pending = { start: end, promise: readRange(this.url, end, n) }
        this.pending.promise.catch(() => undefined)
      }
    }
    const c = this.cache!
    return c.data.subarray(off - c.start, off - c.start + len)
  }

  private async feedOne(): Promise<void> {
    const i = this.next++
    // Leading frames of the keyframe we started at (open GOP: shown before it, decoded
    // after it) reference the previous GOP; decoders drop them or fail. Never needed:
    // decoding starts at a keyframe no later on screen than the wanted frame.
    if (i > this.start && !this.index.isSync[i] && this.index.ptsUs[i] < this.index.ptsUs[this.start]) return
    const data = await this.sampleData(i)
    if (!this.decoder || this.decoder.state !== 'configured') return
    this.decoder.decode(
      new EncodedVideoChunk({ type: this.index.isSync[i] ? 'key' : 'delta', timestamp: this.index.ptsUs[i], data })
    )
  }

  private adopt(ts: number): VideoFrame {
    const f = this.frames.get(ts)!
    this.frames.delete(ts)
    this.current?.frame.close()
    this.current = { ts, frame: f }
    for (const [k, g] of this.frames) {
      if (k < ts) {
        g.close()
        this.frames.delete(k)
      }
    }
    return f
  }

  /** Close buffered frames before `ts`, keeping only the latest of them (fallback for damaged streams). */
  private prune(ts: number): void {
    let keep = -Infinity
    for (const k of this.frames.keys()) if (k < ts && k > keep) keep = k
    for (const [k, f] of this.frames) {
      if (k < keep) {
        f.close()
        this.frames.delete(k)
      }
    }
  }

  /** Presentation timestamp (µs) of the frame `frameAt(seconds)` would return (no decoding). */
  timestampAt(seconds: number): number {
    return this.index.ptsUs[sampleAt(this.index, this.byPts, Math.trunc((seconds + SEEK_EPSILON) * 1e6))]
  }

  /** Timestamp of the frame last returned by `frameAt`, or null. */
  get currentTimestamp(): number | null {
    return this.current?.ts ?? null
  }

  /**
   * The frame a paused <video> shows at source time `seconds`. The returned
   * frame stays valid until the next call or `close()`.
   */
  async frameAt(seconds: number): Promise<VideoFrame> {
    if (this.error) throw this.error
    // Exactly what a <video> seek lands on: currentTime = t + SEEK_EPSILON, which
    // Chromium truncates to whole µs (1.001 s → 1000999 µs) before picking the frame.
    const target = Math.trunc((seconds + SEEK_EPSILON) * 1e6)
    const k = sampleAt(this.index, this.byPts, target)
    const ts = this.index.ptsUs[k]
    if (this.current?.ts === ts) return this.current.frame
    if (this.frames.has(ts)) return this.adopt(ts)
    const sync = decodeStartFor(this.index, k)
    // Restart when going backwards, when nothing was decoded yet, or when the
    // target lies beyond the next keyframe we haven't reached (skip whole GOPs).
    if (!this.decoder || (this.current && ts < this.current.ts) || this.next <= sync || this.next > k + 64) this.reset(sync)
    const n = this.index.ptsUs.length
    for (;;) {
      if (this.error) throw this.error
      if (this.frames.has(ts)) return this.adopt(ts)
      this.prune(ts)
      const dec = this.decoder!
      if (this.next < n && dec.decodeQueueSize < 4 && this.frames.size < MAX_BUFFERED) {
        await this.feedOne()
        continue
      }
      if (this.next >= n && !this.flushed) {
        this.flushed = true
        await dec.flush().catch((e) => {
          this.error = e instanceof Error ? e : new Error(String(e))
        })
        continue
      }
      if (this.flushed || this.frames.size >= MAX_BUFFERED) {
        // The wanted frame never came out (damaged stream): show the closest earlier frame.
        let best = -Infinity
        for (const k2 of this.frames.keys()) if (k2 <= ts && k2 > best) best = k2
        if (best > -Infinity) return this.adopt(best)
        if (this.current) return this.current.frame
        // Nothing at or before the wanted time came out: show the next frame instead.
        let after = Infinity
        for (const k2 of this.frames.keys()) if (k2 < after) after = k2
        if (after < Infinity) return this.adopt(after)
        throw new Error('decoder produced no frame')
      }
      await this.waitForDecoder()
    }
  }

  close(): void {
    try {
      this.decoder?.close()
    } catch {
      /* already closed */
    }
    this.decoder = null
    for (const f of this.frames.values()) f.close()
    this.frames.clear()
    this.current?.frame.close()
    this.current = null
    this.notify()
  }
}
