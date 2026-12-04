/**
 * Preview transport: one clock for everything.
 *
 * While playing, the playhead is derived from the AudioContext clock (what is
 * being HEARD right now), and every animation frame the video decoders are
 * synced to that playhead. If audio can't run (no output device), a
 * performance.now() clock is used instead, with the same anchoring logic.
 *
 * Seeking during playback (ruler click, frame step) re-anchors; edits during
 * playback re-plan the audio mix without moving the clock.
 */
import { projectDuration } from '@core/model/queries'
import type { Micros } from '@core/model/time'
import type { Project } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { AudioEngine, type Levels } from '../audio/audioEngine'

class PlaybackController {
  private audio: AudioEngine | null = null
  private audioFailed = false
  private perfAnchor: { perf: number; t: Micros } | null = null
  private lastSet: Micros = -1
  private project: Project | null = null
  playing = false

  private engine(): AudioEngine | null {
    if (this.audio || this.audioFailed) return this.audio
    try {
      this.audio = new AudioEngine()
    } catch {
      this.audioFailed = true
    }
    return this.audio
  }

  /** Begin decoding project audio ahead of time. */
  prefetch(project: Project): void {
    if (!this.audioFailed) this.engine()?.prefetch(project)
  }

  async start(): Promise<void> {
    const st = editorStore.getState()
    this.project = st.project
    this.playing = true
    let t = st.playhead
    if (t >= projectDuration(st.project)) t = 0
    const a = this.engine()
    const running = a ? await a.resume() : false
    if (!this.playing) return // stopped while resuming
    if (a && running) {
      this.perfAnchor = null
      a.start(st.project, t)
    } else {
      this.perfAnchor = { perf: performance.now(), t }
    }
    this.lastSet = t
    st.setPlayhead(t)
  }

  stop(): void {
    this.playing = false
    this.audio?.stop()
    this.perfAnchor = null
  }

  /** Current clock time (µs) or null when not playing. */
  private now(): number | null {
    if (this.perfAnchor) return this.perfAnchor.t + (performance.now() - this.perfAnchor.perf) * 1000
    return this.audio?.timelineNow() ?? null
  }

  /**
   * Advance one animation frame: follow external seeks and edits, move the
   * playhead to the clock, stop at the end. Returns the time to draw.
   */
  tick(): Micros {
    const st = editorStore.getState()
    if (!this.playing) return st.playhead
    // The user moved the playhead (ruler, arrows): re-anchor there.
    if (this.lastSet >= 0 && st.playhead !== this.lastSet) {
      const t = st.playhead
      if (this.perfAnchor) this.perfAnchor = { perf: performance.now(), t }
      else this.audio?.start(st.project, t)
      this.lastSet = t
      this.project = st.project
      return t
    }
    if (st.project !== this.project) {
      this.project = st.project
      this.audio?.update(st.project)
    }
    const now = this.now()
    if (now == null) return st.playhead
    const end = projectDuration(st.project)
    if (now >= end) {
      st.setPlayhead(end)
      st.setPlaying(false)
      this.stop()
      return end
    }
    const t = Math.round(now)
    st.setPlayhead(t)
    this.lastSet = editorStore.getState().playhead
    return t
  }

  levels(): Levels | null {
    return this.playing && !this.perfAnchor && this.audio ? this.audio.levels() : null
  }

  /** Level of one track's bus while playing (mixer meters). */
  trackLevel(trackId: string): { peak: number; rms: number } | null {
    return this.playing && !this.perfAnchor && this.audio ? this.audio.trackLevel(trackId) : null
  }

  /** Diagnostics for tests: which clock drives playback and how many audio sources are live. */
  debug(): { clock: 'audio' | 'performance' | 'stopped'; time: number | null; activeSources: number; contextState: string | null } {
    return {
      clock: !this.playing ? 'stopped' : this.perfAnchor ? 'performance' : 'audio',
      /** The live clock (µs) right now, independent of the last rendered frame. */
      time: this.playing ? this.now() : null,
      activeSources: this.audio?.activeSources ?? 0,
      contextState: this.audio?.ctx.state ?? null
    }
  }
}

export const playback = new PlaybackController()

// Follow the store's `playing` flag (play/pause commands only toggle it).
editorStore.subscribe((s, prev) => {
  if (s.playing && !prev.playing) void playback.start()
  else if (!s.playing && prev.playing) playback.stop()
})
