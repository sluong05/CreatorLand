/**
 * macOS only sends a screen frame when something on it changes. Recorded as is,
 * a file would start at the first change instead of when recording began, and
 * run ahead of the camera and the voice. This repeats the last frame when
 * recording starts (`resendFrame`) and a few times a second while nothing
 * changes: enough to keep time, without encoding a still picture at 30 fps.
 */
const REPEAT_MS = 200

interface Generator extends MediaStreamTrack {
  writable: WritableStream<VideoFrame>
}
declare const MediaStreamTrackGenerator: { new (o: { kind: 'video' }): Generator }
declare const MediaStreamTrackProcessor: { new (o: { track: MediaStreamTrack }): { readable: ReadableStream<VideoFrame> } }

const senders = new WeakMap<MediaStreamTrack, () => void>()
const arrivals = new WeakMap<MediaStreamTrack, Promise<void>>()
const sources = new WeakMap<MediaStreamTrack, MediaStreamTrack>()

/** Processors in use: a pending read alone does not keep one from being garbage collected. */
const active = new Set<object>()

/** The captured track behind a steady track (or the track itself). */
export function sourceTrack(t: MediaStreamTrack): MediaStreamTrack {
  return sources.get(t) ?? t
}

/** Stopping the source (`sourceTrack(t).stop()`), or the source ending, ends the steady track. */
export function steadyTrack(source: MediaStreamTrack): MediaStreamTrack {
  const out = new MediaStreamTrackGenerator({ kind: 'video' })
  const writer = out.writable.getWriter()
  const processor = new MediaStreamTrackProcessor({ track: source })
  const reader = processor.readable.getReader()
  active.add(processor)
  let last: VideoFrame | null = null
  let arrived = () => {}
  arrivals.set(out, new Promise<void>((res) => (arrived = res)))
  let sentAt = 0
  const send = () => {
    // Skip rather than queue when the consumer is behind.
    if (!last || (writer.desiredSize ?? 0) <= 0) return
    const now = performance.now()
    sentAt = now
    writer.write(new VideoFrame(last, { timestamp: Math.round(now * 1000) })).catch(() => undefined)
  }
  const timer = window.setInterval(() => performance.now() - sentAt >= REPEAT_MS - 20 && send(), REPEAT_MS)
  void (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        last?.close()
        last = value
        arrived()
        send()
      }
    } catch {
      /* the source went away */
    } finally {
      arrived()
      window.clearInterval(timer)
      active.delete(processor)
      last?.close()
      last = null
      await writer.close().catch(() => undefined)
    }
  })()
  sources.set(out, source)
  senders.set(out, send)
  return out
}

/** Call right after a recorder starts, so its file begins now and not at the next change. */
export function resendFrame(t: MediaStreamTrack): void {
  const send = senders.get(t)
  // The recorder attaches to the track asynchronously; repeat in case the first one came too early.
  if (send) for (const ms of [0, 30, 60]) window.setTimeout(send, ms)
}

/** Resolves when the track has a picture (capture can take seconds to start), or after `timeoutMs`. */
export function firstFrame(t: MediaStreamTrack, timeoutMs = 6000): Promise<void> {
  return Promise.race([arrivals.get(t) ?? Promise.resolve(), new Promise<void>((r) => window.setTimeout(r, timeoutMs))])
}
