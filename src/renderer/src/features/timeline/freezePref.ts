/**
 * Length used for new freeze frames. Starts at 3 s; changing a freeze clip's
 * length in the properties panel makes that the default for the next one.
 */
import { DEFAULT_FREEZE_DURATION, MAX_FREEZE_DURATION } from '@core/timeline/freezeFrame'
import type { Micros } from '@core/model/time'

const KEY = 'creatorland.freezeDuration.v1'

export function freezeDurationPref(): Micros {
  try {
    const v = Number(localStorage.getItem(KEY))
    if (Number.isFinite(v) && v >= 100_000 && v <= MAX_FREEZE_DURATION) return Math.round(v)
  } catch {
    /* ignore */
  }
  return DEFAULT_FREEZE_DURATION
}

export function setFreezeDurationPref(us: Micros): void {
  try {
    localStorage.setItem(KEY, String(Math.round(us)))
  } catch {
    /* ignore */
  }
}
