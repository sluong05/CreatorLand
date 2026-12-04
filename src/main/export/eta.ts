/**
 * Progress → ETA. Uses the throughput of a sliding window (the last ~5 s of
 * progress samples) so the estimate reacts to speed changes without jitter.
 */
export class EtaEstimator {
  private samples: { t: number; done: number }[] = []

  constructor(private windowMs = 5_000) {}

  reset(): void {
    this.samples = []
  }

  /** Record `done` units of work at time `nowMs`. */
  update(done: number, nowMs: number): void {
    this.samples.push({ t: nowMs, done })
    const cutoff = nowMs - this.windowMs
    while (this.samples.length > 2 && this.samples[1].t <= cutoff) this.samples.shift()
  }

  /** Units per second over the window, or null if not measurable yet. */
  rate(): number | null {
    if (this.samples.length < 2) return null
    const a = this.samples[0]
    const b = this.samples[this.samples.length - 1]
    const dt = (b.t - a.t) / 1000
    if (dt < 0.25 || b.done <= a.done) return null
    return (b.done - a.done) / dt
  }

  /** Seconds remaining for `total` units, or null. */
  eta(total: number): number | null {
    const r = this.rate()
    const last = this.samples[this.samples.length - 1]
    if (!r || !last) return null
    return Math.max(0, (total - last.done) / r)
  }
}
