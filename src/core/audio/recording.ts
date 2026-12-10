/** Voice-over recording placement (AU-033). */

/**
 * Where a recording goes so it lines up with the picture (AU-033): the
 * recorded sound reaches the file `latencyUs` after it was made, so the clip
 * starts that much earlier; if that is before 0 the head is trimmed instead.
 */
export function recordingPlacement(start: number, latencyUs: number, mediaDuration: number): { start: number; sourceIn: number } {
  const lat = Math.round(latencyUs) // negative = later (manual offset below the measured delay)
  const at = start - lat
  if (at >= 0) return { start: at, sourceIn: 0 }
  return { start: 0, sourceIn: Math.min(-at, Math.max(0, mediaDuration - 100_000)) }
}

