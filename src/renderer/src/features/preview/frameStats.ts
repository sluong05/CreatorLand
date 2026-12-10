/**
 * PF-016 playback meter: counts the timeline frames the player actually drew
 * while playing and the ones it skipped (a jump of more than one frame between
 * two draws). Pure accounting; PreviewPanel's render loop feeds it, the fps
 * meter reads it.
 */
export class FrameStats {
  /** Distinct timeline frames drawn / skipped since playback started. */
  drawn = 0
  dropped = 0
  private lastIndex: number | null = null
  private window: { at: number; index: number }[] = []

  /** A frame of timeline time `t` (µs) at `fps` was drawn at wall time `now` (ms). */
  frame(t: number, fps: number, now: number): void {
    if (!(fps > 0) || !Number.isFinite(t)) return
    const index = Math.round((t * fps) / 1e6)
    if (this.lastIndex !== null && index === this.lastIndex) return
    if (this.lastIndex !== null) {
      const step = Math.abs(index - this.lastIndex)
      // Seeks / loops are not drops: only count small forward gaps.
      if (step > 1 && step < fps) this.dropped += step - 1
    }
    this.lastIndex = index
    this.drawn++
    this.window.push({ at: now, index })
    while (this.window.length > 2 && now - this.window[0].at > 1000) this.window.shift()
  }

  /** Frames drawn per second over the last second (0 when idle). */
  fps(now: number): number {
    const w = this.window.filter((f) => now - f.at <= 1000)
    if (w.length < 2) return 0
    const span = (w[w.length - 1].at - w[0].at) / 1000
    return span > 0 ? (w.length - 1) / span : 0
  }

  reset(): void {
    this.drawn = 0
    this.dropped = 0
    this.lastIndex = null
    this.window = []
  }
}

/** The player's meter (one player per window). */
export const playerFrameStats = new FrameStats()
