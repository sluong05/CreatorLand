/**
 * Adaptive preview (PF-005): while playing, watch how long each preview frame
 * takes; when too many miss the frame budget, step the preview resolution down
 * (Full → 1/2 → 1/4, never above the user's own setting), and go back to the
 * user's setting when playback stops. Pure: PreviewPanel feeds it frame
 * intervals and applies the level it returns.
 */
export type QualityLevel = 1 | 0.5 | 0.25

const LEVELS: QualityLevel[] = [1, 0.5, 0.25]

export interface AdaptiveOptions {
  /** Frames looked at before deciding. */
  window?: number
  /** Share of slow frames in the window that steps quality down. */
  slowShare?: number
  /** A frame is slow when it took longer than budget × this. */
  slack?: number
}

export class AdaptiveQuality {
  level: QualityLevel = 1
  private slow = 0
  private seen = 0
  private readonly window: number
  private readonly slowShare: number
  private readonly slack: number
  /** Frames dropped / looked at since playback started (diagnostics, e2e). */
  stats = { frames: 0, slow: 0, steps: 0 }

  constructor(opts: AdaptiveOptions = {}) {
    this.window = opts.window ?? 30
    this.slowShare = opts.slowShare ?? 0.25
    this.slack = opts.slack ?? 1.5
  }

  /**
   * One played frame took `intervalMs` (time since the previous one) with a
   * frame budget of `budgetMs` (1000 / timeline fps, at least one display frame).
   * Returns the level to use now.
   */
  frame(intervalMs: number, budgetMs: number): QualityLevel {
    if (!(intervalMs > 0) || !(budgetMs > 0)) return this.level
    this.seen++
    this.stats.frames++
    if (intervalMs > budgetMs * this.slack) {
      this.slow++
      this.stats.slow++
    }
    if (this.seen >= this.window) {
      if (this.slow / this.seen >= this.slowShare) {
        const i = LEVELS.indexOf(this.level)
        if (i < LEVELS.length - 1) {
          this.level = LEVELS[i + 1]
          this.stats.steps++
        }
      }
      this.seen = 0
      this.slow = 0
    }
    return this.level
  }

  /** Playback stopped: full quality again (the user's own setting applies). */
  reset(): void {
    this.level = 1
    this.seen = 0
    this.slow = 0
  }
}

/** The quality actually drawn: the user's setting, lowered (never raised) by the adaptive level. */
export function effectiveQuality(user: QualityLevel, adaptive: boolean, level: QualityLevel): QualityLevel {
  return adaptive ? (Math.min(user, level) as QualityLevel) : user
}
