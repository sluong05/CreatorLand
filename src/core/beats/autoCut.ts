/**
 * AI-020 AutoCut: edit picked clips to a music track in one step, with a
 * style. The clips go back to back on one track starting on the first beat of
 * the music (each lasting the style's number of beats; `cutToBeats`), every
 * cut gets the style's transition (centred on the beat, so cuts stay on the
 * beat), and styles with a pulse get a short zoom "kick" on every downbeat
 * (scale keyframes, so preview and export match and it stays editable).
 * Everything happens in one project edit (one undo step).
 */
import { upsertKeyframe } from '../model/keyframes'
import { clipEnd, getTrack } from '../model/queries'
import type { Clip, Id, Project, TransitionEasing, TransitionType } from '../model/types'
import { TimelineError, setTransition } from '../timeline/operations'
import { clipBeats, cutToBeats } from './beatOps'

export interface AutoCutStyle {
  id: string
  name: string
  description: string
  /** Beats each clip lasts. */
  beatsPerCut: number
  /** Transition on every cut (null = hard cuts). */
  transition: TransitionType | null
  /** Transition length in beats. */
  transitionBeats: number
  transitionEasing?: TransitionEasing
  /** Zoom kick on downbeats (scale +amount, settling back within ~0.2 s); 0 = none. */
  pulse: number
  /** Pulse on every beat instead of downbeats only. */
  pulseEveryBeat?: boolean
}

export const AUTO_CUT_STYLES: AutoCutStyle[] = [
  { id: 'energetic', name: 'Energetic', description: 'A cut every 2 beats with a white flash, zoom kick on the downbeat', beatsPerCut: 2, transition: 'flash', transitionBeats: 0.5, pulse: 0.06 },
  { id: 'punchy', name: 'Punchy', description: 'A hard cut on every beat with a zoom kick', beatsPerCut: 1, transition: null, transitionBeats: 0, pulse: 0.08, pulseEveryBeat: true },
  { id: 'smooth', name: 'Smooth', description: 'Cross dissolves every bar (4 beats)', beatsPerCut: 4, transition: 'cross-dissolve', transitionBeats: 1, transitionEasing: 'ease-in-out', pulse: 0 },
  { id: 'cinematic', name: 'Cinematic', description: 'Long shots, dips to black every 2 bars', beatsPerCut: 8, transition: 'fade-black', transitionBeats: 1, pulse: 0 },
  { id: 'glitch', name: 'Glitch', description: 'Glitch hits every 2 beats', beatsPerCut: 2, transition: 'glitch', transitionBeats: 0.5, pulse: 0.04 },
  { id: 'whip', name: 'Whip pans', description: 'Whip pans every bar', beatsPerCut: 4, transition: 'whip-left', transitionBeats: 0.5, transitionEasing: 'ease-in-out', pulse: 0 }
]

export function autoCutStyle(id: string): AutoCutStyle {
  const s = AUTO_CUT_STYLES.find((x) => x.id === id)
  if (!s) throw new TimelineError(`Unknown AutoCut style ${id}`)
  return s
}

const PULSE_PATHS = ['visual.transform.scaleX', 'visual.transform.scaleY'] as const
const PULSE_SETTLE = 200_000

export interface AutoCutResult {
  clipIds: Id[]
  transitionIds: Id[]
  pulses: number
}

/**
 * Cut `clipIds` (video / photo clips, used in timeline order) to the beats of
 * `musicClipId` with `styleId`. Clips on other tracks join the first clip's
 * track. Throws (and the store rolls back) when the music has no beats or
 * another clip is in the way.
 */
export function autoCut(p: Project, clipIds: readonly Id[], musicClipId: Id, styleId: string): AutoCutResult {
  const style = autoCutStyle(styleId)
  const music = p.clips[musicClipId]
  if (!music || (music.type !== 'audio' && music.type !== 'video')) throw new TimelineError('Pick the music clip')
  const clips = clipIds
    .map((id) => p.clips[id])
    .filter((c): c is Clip => !!c && c.id !== musicClipId && (c.type === 'video' || c.type === 'image' || c.type === 'compound'))
    .sort((a, b) => a.start - b.start || a.trackId.localeCompare(b.trackId))
  if (clips.length < 2) throw new TimelineError('Pick at least two video or photo clips')
  const beatsAll = clipBeats(p, music)
  if (beatsAll.length < 2) throw new TimelineError('No beats found in the music yet. Run "Detect beats" on it first.')
  const trackId = clips[0].trackId
  if (getTrack(p, trackId)?.locked) throw new TimelineError('Track is locked')
  // Start where the music does, on its first beat; clips move to one track, in order.
  const first = beatsAll.find((b) => b.t >= music.start) ?? beatsAll[0]
  let at = first.t
  for (const c of clips) {
    c.trackId = trackId
    c.start = at
    at += Math.max(1, c.duration)
    for (const [id, tr] of Object.entries(p.transitions)) if (tr.fromClipId === c.id || tr.toClipId === c.id) delete p.transitions[id]
  }
  cutToBeats(
    p,
    clips.map((c) => c.id),
    musicClipId,
    { beatsPerClip: style.beatsPerCut }
  )
  const ordered = clips.map((c) => p.clips[c.id]).sort((a, b) => a.start - b.start)
  const beatTimes = beatsAll.map((b) => b.t)
  const interval = beatTimes.length > 1 ? (beatTimes[beatTimes.length - 1] - beatTimes[0]) / (beatTimes.length - 1) : 500_000
  // Transitions on every cut.
  const transitionIds: Id[] = []
  if (style.transition && style.transitionBeats > 0) {
    for (let i = 0; i + 1 < ordered.length; i++) {
      const a = ordered[i]
      const b = ordered[i + 1]
      if (clipEnd(a) !== b.start) continue
      const id = setTransition(p, a.id, b.id, style.transition, Math.round(interval * style.transitionBeats))
      if (style.transitionEasing) p.transitions[id].easing = style.transitionEasing
      transitionIds.push(id)
    }
  }
  // Zoom kicks.
  let pulses = 0
  if (style.pulse > 0) {
    const hits = beatsAll.filter((b) => style.pulseEveryBeat || b.downbeat).map((b) => b.t)
    for (const c of ordered) {
      if (c.type === 'audio') continue
      if (PULSE_PATHS.some((path) => (c.keyframes[path]?.length ?? 0) > 0)) continue // keep the user's own animation
      const local = hits.map((t) => t - c.start).filter((t) => t >= 0 && t < c.duration - 40_000)
      if (!local.length) continue
      const v = c.visual.transform
      const base = { 'visual.transform.scaleX': v.scaleX, 'visual.transform.scaleY': v.scaleY }
      for (const path of PULSE_PATHS) {
        const b0 = base[path]
        upsertKeyframe(c.keyframes, path, 0, b0)
        for (const t of local) {
          if (t > 40_000) upsertKeyframe(c.keyframes, path, t - 33_000, b0)
          upsertKeyframe(c.keyframes, path, t, b0 * (1 + style.pulse), 'ease-out')
          upsertKeyframe(c.keyframes, path, Math.min(c.duration - 1, t + Math.min(PULSE_SETTLE, Math.round(interval * 0.6))), b0)
        }
      }
      pulses += local.length
    }
  }
  return { clipIds: ordered.map((c) => c.id), transitionIds, pulses }
}
