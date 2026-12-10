/**
 * Fit music to a length (AU-052): shorten or lengthen a music clip on musical
 * boundaries using its detected bars (downbeats, core/audio/beats.ts) instead
 * of just cutting it off.
 *
 *  - Shorter: keep the song's intro and its natural ending and take out a
 *    stretch between two downbeats in the middle, so the result ends where
 *    the song really ends. The stretch is chosen as long as possible without
 *    making the result shorter than the target (phrase-aligned, 4-bar
 *    multiples preferred); any rest (less than a bar unless the song has few
 *    bars) is trimmed from the end with a fade-out.
 *  - Longer: repeat a bar-aligned loop (longest phrase that fits best) from the
 *    middle of the song until it is long enough, then trim the end with a
 *    fade-out.
 *
 * The parts are clips of the same file laid back to back on the clip's track.
 * Every cut is on a downbeat and gets a short equal-power crossfade (a
 * transition between the two audio clips, which `resolveAudio` turns into an
 * audio crossfade using the unused source on each side), so cuts don't click.
 * One undo step (caller wraps it in `apply`).
 */
import { mediaBeats } from './beatOps'
import { clipEnd, isRangeFree, isVisualTrackKind } from '../model/queries'
import { createId, cloneModel } from '../model/ids'
import type { Micros } from '../model/time'
import type { AudioClip, Id, Project } from '../model/types'

/** Crossfade at each cut (µs, centred on the cut). */
export const FIT_CROSSFADE: Micros = 160_000
/** Fade-out added when the end is trimmed (µs). */
export const FIT_FADE_OUT: Micros = 1_500_000

export interface FitPiece {
  /** Source span [from, to) in source µs. */
  from: Micros
  to: Micros
}

export interface FitPlan {
  pieces: FitPiece[]
  /** Source µs of the parts before trimming the end. */
  naturalLength: Micros
  /** True when the end had to be cut short (gets a fade-out). */
  trimmedEnd: boolean
  mode: 'shorten' | 'extend' | 'trim'
}

/** End of a video: the last visual clip's end on any visual track. */
export function videoEnd(p: Project): Micros {
  let end = 0
  const visual = new Set(p.tracks.filter((t) => isVisualTrackKind(t.kind)).map((t) => t.id))
  for (const c of Object.values(p.clips)) if (visual.has(c.trackId) && c.type !== 'text' && c.type !== 'adjustment') end = Math.max(end, clipEnd(c))
  return end
}

/**
 * Plan the source spans for fitting a song (source µs) starting at `start`
 * and ending at `songEnd` to `target` source µs, given its downbeats (source
 * µs, sorted). Pure; exported for tests.
 */
export function planFit(start: Micros, songEnd: Micros, downbeats: readonly Micros[], target: Micros): FitPlan {
  if (!(target > 0)) throw new Error('Nothing to fit the music to')
  const L = songEnd - start
  const bars = downbeats.filter((d) => d > start && d < songEnd)
  const barLen = bars.length >= 2 ? median(bars.slice(1).map((b, i) => b - bars[i])) : 0
  if (L >= target) {
    const R = L - target
    // Less than half a bar to lose (or no bars): just end early with a fade-out.
    if (!barLen || R < barLen / 2 || bars.length < 3) return { pieces: [{ from: start, to: start + target }], naturalLength: L, trimmedEnd: R > 0, mode: 'trim' }
    // Remove [A, B): keep at least one bar of intro and of outro.
    let best: { a: number; b: number; score: number } | null = null
    for (let i = 0; i < bars.length; i++) {
      for (let j = i + 1; j < bars.length; j++) {
        const cut = bars[j] - bars[i]
        if (cut > R) break
        const left = R - cut // still to trim at the end
        const phrase = Math.round(cut / barLen) % 4 === 0 ? 0 : 0.25 * barLen
        const score = left + phrase
        if (!best || score < best.score - 1) best = { a: bars[i], b: bars[j], score }
      }
    }
    if (!best) return { pieces: [{ from: start, to: start + target }], naturalLength: L, trimmedEnd: true, mode: 'trim' }
    const natural = L - (best.b - best.a)
    const pieces = [
      { from: start, to: best.a },
      { from: best.b, to: songEnd }
    ]
    trimTo(pieces, target)
    return { pieces, naturalLength: natural, trimmedEnd: natural > target, mode: 'shorten' }
  }
  // Longer than the song: loop a bar-aligned section.
  if (!barLen || bars.length < 3) throw new Error('This music is too short to fit and has no bars to repeat. Run "Detect beats" first.')
  const need = target - L
  let best: { a: number; b: number; n: number; score: number } | null = null
  for (let i = 0; i < bars.length; i++) {
    for (let j = i + 1; j < bars.length; j++) {
      const len = bars[j] - bars[i]
      const n = Math.ceil(need / len)
      if (n > 64) continue // loop far too short for the gap
      const over = L + n * len - target
      const phrase = Math.round(len / barLen) % 4 === 0 ? 0 : 0.5 * barLen
      // Fewer repeats (cuts) are better; overshoot is trimmed at the end.
      const score = over + phrase + n * 0.25 * barLen
      if (!best || score < best.score - 1) best = { a: bars[i], b: bars[j], n, score }
    }
  }
  if (!best) throw new Error('Could not find bars to repeat in this music')
  const pieces: FitPiece[] = [{ from: start, to: best.b }]
  for (let k = 1; k < best.n; k++) pieces.push({ from: best.a, to: best.b })
  pieces.push({ from: best.a, to: songEnd })
  const natural = L + best.n * (best.b - best.a)
  trimTo(pieces, target)
  return { pieces, naturalLength: natural, trimmedEnd: natural > target, mode: 'extend' }
}

/** Cut pieces from the end so their total is `target` (drops pieces that no longer fit). */
function trimTo(pieces: FitPiece[], target: Micros): void {
  let total = pieces.reduce((s, x) => s + x.to - x.from, 0)
  while (total > target && pieces.length) {
    const last = pieces[pieces.length - 1]
    const over = total - target
    if (last.to - last.from > over + 200_000 || pieces.length === 1) {
      last.to -= over
      return
    }
    total -= last.to - last.from
    pieces.pop()
  }
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)] ?? 0
}

/**
 * Fit a music clip to `target` timeline µs (default: from the clip's start to
 * the end of the video). Replaces the clip by bar-aligned parts with
 * crossfades. Returns the ids of the parts (the first keeps the clip's id).
 */
export function fitMusicToLength(p: Project, clipId: Id, target?: Micros): { ids: Id[]; plan: FitPlan } {
  const c = p.clips[clipId]
  if (!c || c.type !== 'audio') throw new Error('Select a music clip on an audio track')
  if (c.reverse || c.speedCurve) throw new Error('Fit to length works on music playing forwards at a steady speed')
  const track = p.tracks.find((t) => t.id === c.trackId)
  if (track?.locked) throw new Error('Track is locked')
  const media = p.media[c.mediaId]
  if (!media) throw new Error('Media not found')
  const goal = Math.round(target ?? videoEnd(p) - c.start)
  if (!(goal >= 500_000)) throw new Error(target == null ? 'Put some video on the timeline after the music starts' : 'The length is too short')
  const downbeats = mediaBeats(media)
    .filter((b) => b.downbeat)
    .map((b) => b.src)
  const plan = planFit(c.sourceIn, media.duration, downbeats, Math.round(goal * c.speed))
  // The parts go where the clip is, so the span up to the target must be free (except the clip itself).
  if (!isRangeFree(p, c.trackId, c.start, goal, new Set([c.id]))) throw new Error('Another clip on this track is in the way. Move it or use an empty track.')
  // Old transitions touching the clip are dropped (the clip is rebuilt).
  for (const [id, tr] of Object.entries(p.transitions)) if (tr.fromClipId === c.id || tr.toClipId === c.id) delete p.transitions[id]
  const ids: Id[] = []
  let t = c.start
  const fadeIn = c.audio.fadeIn
  plan.pieces.forEach((piece, i) => {
    const dur = Math.round((piece.to - piece.from) / c.speed)
    const part: AudioClip =
      i === 0
        ? c
        : {
            ...cloneModel(c),
            id: createId('clp'),
            keyframes: {},
            linkedClipId: null
          }
    part.start = t
    part.sourceIn = piece.from
    part.duration = dur
    if (i === 0) for (const [path, keys] of Object.entries(part.keyframes)) part.keyframes[path] = keys.filter((k) => k.time <= dur)
    part.audio.fadeIn = i === 0 ? Math.min(fadeIn, dur / 2) : 0
    part.audio.fadeOut = 0
    p.clips[part.id] = part
    ids.push(part.id)
    t += dur
  })
  const last = p.clips[ids[ids.length - 1]] as AudioClip
  last.audio.fadeOut = plan.trimmedEnd ? Math.min(FIT_FADE_OUT, Math.round(last.duration / 2)) : Math.min(c.audio.fadeOut, Math.round(last.duration / 2))
  for (let i = 1; i < ids.length; i++) {
    const a = p.clips[ids[i - 1]]
    const b = p.clips[ids[i]]
    const id = createId('trn')
    p.transitions[id] = { id, type: 'cross-dissolve', trackId: c.trackId, fromClipId: a.id, toClipId: b.id, duration: Math.min(FIT_CROSSFADE, a.duration, b.duration) }
  }
  return { ids, plan }
}
