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
 *
 * Shuttle (J/K/L, `playRate` in the editor store): any rate other than 1×
 * runs on the performance clock scaled by the rate, with audio muted, and the
 * preview seeks frame by frame (forward or backward). "Play range" stops at
 * the range's Out point (`stopAt`). With loop on (previewSettings.loop,
 * UI-019) playback restarts at the In point / timeline start instead of
 * stopping (core/playback/loop.ts).
 */
import { projectDuration } from '@core/model/queries'
import type { Micros } from '@core/model/time'
import type { Project } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { AudioEngine, SCRUB_GRAIN, type Levels } from '../audio/audioEngine'
import { playbackBoundary } from '@core/playback/loop'
import { timelineRange } from '@core/timeline/range'
import { usePreviewSettings } from './previewSettings'

class PlaybackController {
  private audio: AudioEngine | null = null
  private audioFailed = false
  private perfAnchor: { perf: number; t: Micros } | null = null
  private lastSet: Micros = -1
  private project: Project | null = null
  playing = false
  /** Transport rate while playing (1 = normal; negative = reverse; muted unless 1). */
  rate = 1
  /** Stop here instead of at the end (Play range). Cleared on stop or seek. */
  stopAt: Micros | null = null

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
    this.rate = st.playRate
    // Our own start position is not a user seek (tick runs while audio resumes).
    this.lastSet = st.playhead
    let t = st.playhead
    if (this.rate > 0 && t >= projectDuration(st.project)) t = 0
    if (this.rate !== 1) {
      // Shuttle: picture only, on a scaled clock.
      this.audio?.stop()
      this.perfAnchor = { perf: performance.now(), t }
      this.lastSet = t
      st.setPlayhead(t)
      return
    }
    const a = this.engine()
    const running = a ? await a.resume() : false
    if (!this.playing) return // stopped while resuming
    if (this.rate !== 1) return // shuttle started while resuming (retime anchored it)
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
    this.stopAt = null
  }

  /** The shuttle rate changed while playing: continue from the current time at the new rate. */
  retime(rate: number): void {
    if (!this.playing || rate === this.rate) {
      this.rate = rate
      return
    }
    const st = editorStore.getState()
    const t = Math.round(this.now() ?? st.playhead)
    const wasNormal = this.rate === 1
    this.rate = rate
    if (rate === 1) {
      // Back to 1×: hand the clock to audio again (or keep the performance clock without audio).
      const a = this.engine()
      if (a && a.ctx.state === 'running') {
        this.perfAnchor = null
        a.start(st.project, t)
      } else {
        this.perfAnchor = { perf: performance.now(), t }
        void a?.resume().then((ok) => {
          const now = this.now()
          if (!ok || !this.playing || this.rate !== 1 || !this.perfAnchor || now == null) return
          this.perfAnchor = null
          a.start(editorStore.getState().project, Math.round(now))
        })
      }
    } else {
      if (wasNormal) this.audio?.stop()
      this.perfAnchor = { perf: performance.now(), t }
    }
    this.lastSet = t
    st.setPlayhead(t)
    this.lastSet = editorStore.getState().playhead
  }

  /** Current clock time (µs) or null when not playing. */
  private now(): number | null {
    if (this.perfAnchor) return this.perfAnchor.t + (performance.now() - this.perfAnchor.perf) * 1000 * this.rate
    return this.audio?.timelineNow() ?? null
  }

  /** Playing at a rate other than 1× (frames are shown by seeking). */
  get shuttling(): boolean {
    return this.playing && this.rate !== 1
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
      this.stopAt = null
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
    const loop = this.rate > 0 && usePreviewSettings.getState().loop === true
    const prev = this.lastSet >= 0 ? this.lastSet : st.playhead
    const { end, restart } = playbackBoundary({ duration: projectDuration(st.project), range: timelineRange(st.project), loop, stopAt: this.stopAt, prev })
    if (restart != null && now >= end) {
      // Loop playback (UI-019): jump back and keep playing; re-anchor the clock (and audio) there.
      this.restartAt(restart)
      return restart
    }
    if (now >= end || (this.rate < 0 && now <= 0)) {
      const at = this.rate < 0 && now <= 0 ? 0 : end
      st.setPlayhead(at)
      st.setPlaying(false)
      this.stop()
      return at
    }
    const t = Math.round(now)
    st.setPlayhead(t)
    this.lastSet = editorStore.getState().playhead
    return t
  }

  /** Continue playing from `t` (loop restart): same clock, new anchor. */
  private restartAt(t: Micros): void {
    const st = editorStore.getState()
    if (this.perfAnchor) this.perfAnchor = { perf: performance.now(), t }
    else this.audio?.start(st.project, t)
    this.loops++
    st.setPlayhead(t)
    this.lastSet = editorStore.getState().playhead
  }

  /** Times playback looped back (tests). */
  loops = 0

  levels(): Levels | null {
    const scrubbing = performance.now() - this.lastScrub < 400
    return (this.playing && !this.perfAnchor) || scrubbing ? (this.audio?.levels() ?? null) : null
  }

  private lastScrub = -Infinity
  private scrubBusy = false
  private scrubNext: { project: Project; t: Micros } | null = null

  /**
   * Hear the audio at `t` while the playhead is dragged (AU-044): short grains,
   * at most one at a time (the latest position wins), only while stopped.
   */
  scrub(project: Project, t: Micros): void {
    if (this.playing || this.audioFailed) return
    this.scrubNext = { project, t }
    if (this.scrubBusy) return
    const run = async () => {
      this.scrubBusy = true
      try {
        while (this.scrubNext) {
          const { project: p, t: at } = this.scrubNext
          this.scrubNext = null
          const started = performance.now()
          if (await this.engine()?.scrubGrain(p, at)) this.lastScrub = performance.now()
          // Rate limit: about one grain per grain length.
          const wait = SCRUB_GRAIN / 1000 - (performance.now() - started)
          if (wait > 0) await new Promise((r) => setTimeout(r, wait))
        }
      } finally {
        this.scrubBusy = false
      }
    }
    void run()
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
  else if (s.playing && s.playRate !== prev.playRate) playback.retime(s.playRate)
})
