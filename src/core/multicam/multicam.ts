/**
 * Multi-camera editing.
 *
 * A MulticamGroup lists camera angles (media) with their sync offsets: angle i
 * shows source time `offset_i + m` at multicam time m. The edit itself is made
 * of ORDINARY video clips on a "program" track, each tagged with
 * `multicam: { groupId, angle }` and reading its angle's media at the synced
 * source time; switching angles is a split plus a change of media/in-point. So
 * preview, export, trimming and everything else work on multicam edits for
 * free. The sound comes from one continuous clip of the audio angle on its own
 * audio track (program clips are muted), so cuts never chop the audio.
 */
import { createAudioClip, createTrack, createVideoClip } from '../model/factories'
import { cloneModel, createId } from '../model/ids'
import { clipEnd } from '../model/queries'
import type { Micros } from '../model/time'
import type { Id, MulticamGroup, Project, VideoClip } from '../model/types'

export interface AngleInput {
  mediaId: Id
  /**
   * From audio sync: the same moment is at time T in angle 0 and at
   * T − syncSec in this angle (angle 0 has syncSec = 0).
   */
  syncSec: number
}

/** Multicam time of a program clip's timeline time. */
export function multicamTimeAt(g: MulticamGroup, clip: VideoClip, t: Micros): Micros {
  const angle = g.angles[clip.multicam?.angle ?? 0]
  return clip.sourceIn + (t - clip.start) * clip.speed - angle.offset
}

/** Range of multicam time an angle has footage for. */
export function angleCoverage(p: Project, g: MulticamGroup, angle: number): [Micros, Micros] {
  const a = g.angles[angle]
  const d = p.media[a.mediaId]?.duration ?? 0
  return [0 - a.offset || 0, d - a.offset]
}

/**
 * Create a multicam group from synced angles and lay out its program on new
 * tracks at timeline time `at`. Returns the group id.
 */
export function createMulticam(p: Project, inputs: readonly AngleInput[], opts: { at?: Micros; name?: string; startAngle?: number; audioAngle?: number } = {}): Id {
  if (inputs.length < 2) throw new Error('Pick at least two camera angles')
  for (const i of inputs) {
    const m = p.media[i.mediaId]
    if (!m || m.kind !== 'video') throw new Error('Every angle must be a video')
  }
  // Reference time T: angle i at source s is T = s + syncSec_i. Multicam time m = T - Tmin.
  const Tmin = Math.min(...inputs.map((i) => i.syncSec))
  const toUs = (s: number) => Math.round(s * 1e6)
  const angles = inputs.map((i, k) => ({
    mediaId: i.mediaId,
    name: `Camera ${k + 1}`,
    offset: toUs(Tmin - i.syncSec) // source time at m = 0 (≤ 0: angle starts later)
  }))
  const duration = Math.max(...angles.map((a) => p.media[a.mediaId].duration - a.offset))
  const g: MulticamGroup = {
    id: createId('mcm'),
    name: opts.name ?? 'Multicam',
    angles,
    audioAngle: Math.min(inputs.length - 1, Math.max(0, opts.audioAngle ?? 0)),
    duration
  }
  p.multicams ??= {}
  p.multicams[g.id] = g
  const at = Math.max(0, opts.at ?? 0)
  // Program track on top, audio track below the others.
  const vTrack = createTrack('video', g.name)
  p.tracks.unshift(vTrack)
  const aTrack = createTrack('audio', `${g.name} audio`)
  p.tracks.push(aTrack)
  // Initial program: the start angle wherever it has footage, then fill gaps with any angle that covers them.
  const start = opts.startAngle ?? 0
  let m = 0
  while (m < duration - 1000) {
    const order = [start, ...angles.map((_, i) => i).filter((i) => i !== start)]
    const pick = order.find((i) => {
      const [lo, hi] = angleCoverage(p, g, i)
      return lo <= m && hi > m + 1000
    })
    if (pick == null) {
      // Nobody has footage here: jump to the next angle start.
      const next = Math.min(...angles.map((_, i) => angleCoverage(p, g, i)[0]).filter((lo) => lo > m))
      if (!Number.isFinite(next)) break
      m = next
      continue
    }
    const [, hi] = angleCoverage(p, g, pick)
    // Stay on this angle until it ends or (when filling a gap) until the start angle has footage again.
    let end = hi
    if (pick !== start) {
      const [slo] = angleCoverage(p, g, start)
      if (slo > m) end = Math.min(end, slo)
    }
    end = Math.min(end, duration)
    addProgramClip(p, g, vTrack.id, pick, at + m, m, end - m)
    m = end
  }
  // Continuous audio from the audio angle.
  const aa = angles[g.audioAngle]
  const am = p.media[aa.mediaId]
  if (am.hasAudio) {
    const [lo, hi] = angleCoverage(p, g, g.audioAngle)
    const from = Math.max(0, lo)
    const clip = createAudioClip(am, { trackId: aTrack.id, start: at + from })
    clip.sourceIn = from + aa.offset
    clip.duration = Math.max(1000, Math.min(hi, duration) - from)
    clip.name = `${g.name} audio (${aa.name})`
    p.clips[clip.id] = clip
  }
  return g.id
}

function addProgramClip(p: Project, g: MulticamGroup, trackId: Id, angle: number, start: Micros, m: Micros, duration: Micros): VideoClip {
  const a = g.angles[angle]
  const media = p.media[a.mediaId]
  const c = createVideoClip(media, { trackId, start })
  c.sourceIn = Math.max(0, m + a.offset)
  c.duration = Math.max(1000, Math.min(duration, media.duration - c.sourceIn))
  c.audio.muted = true
  c.name = `${a.name}`
  c.multicam = { groupId: g.id, angle }
  p.clips[c.id] = c
  return c
}

function requireGroup(p: Project, id: Id): MulticamGroup {
  const g = p.multicams?.[id]
  if (!g) throw new Error('Multicam group not found')
  return g
}

/** Change the angle a whole program clip shows (same multicam time range). */
export function setClipAngle(p: Project, clipId: Id, angle: number): void {
  const c = p.clips[clipId]
  if (!c || c.type !== 'video' || !c.multicam) throw new Error('Not a multicam clip')
  const g = requireGroup(p, c.multicam.groupId)
  if (angle < 0 || angle >= g.angles.length) throw new Error('No such angle')
  if (angle === c.multicam.angle) return
  const m0 = multicamTimeAt(g, c, c.start)
  const [lo, hi] = angleCoverage(p, g, angle)
  if (m0 < lo - 1000 || m0 + c.duration * c.speed > hi + 1000) throw new Error(`${g.angles[angle].name} doesn't have footage for all of this clip`)
  const a = g.angles[angle]
  c.mediaId = a.mediaId
  c.sourceIn = Math.max(0, Math.round(m0 + a.offset))
  const max = p.media[a.mediaId].duration - c.sourceIn
  if (c.duration * c.speed > max) c.duration = Math.max(1000, Math.floor(max / c.speed))
  c.name = a.name
  c.multicam = { groupId: g.id, angle }
}

/**
 * Live switching: from timeline time `t`, show `angle`. Splits the program
 * clip under `t` (if t is inside it) and switches the part after the cut.
 * Returns the id of the clip now showing `angle`.
 */
export function switchAngleAt(p: Project, groupId: Id, t: Micros, angle: number): Id {
  const g = requireGroup(p, groupId)
  const clip = Object.values(p.clips).find((c): c is VideoClip => c.type === 'video' && c.multicam?.groupId === groupId && c.start <= t && t < clipEnd(c))
  if (!clip) throw new Error('The playhead is not over this multicam edit')
  if (clip.multicam!.angle === angle) return clip.id
  let target: VideoClip = clip
  if (t - clip.start >= 1000 && clipEnd(clip) - t >= 1000) {
    const right = cloneModel(clip) as VideoClip
    right.id = createId('clp')
    const off = t - clip.start
    right.start = t
    right.duration = clip.duration - off
    right.sourceIn = clip.sourceIn + Math.round(off * clip.speed)
    right.keyframes = {}
    clip.duration = off
    p.clips[right.id] = right
    for (const tr of Object.values(p.transitions)) if (tr.fromClipId === clip.id) tr.fromClipId = right.id
    target = right
  }
  // If the new angle lacks footage for the whole remainder, switch only the part it covers.
  const m0 = multicamTimeAt(g, target, target.start)
  const [lo, hi] = angleCoverage(p, g, angle)
  if (m0 < lo - 1000) throw new Error(`${g.angles[angle].name} has no footage at this time`)
  const avail = Math.floor((hi - m0) / target.speed)
  if (avail < target.duration) {
    const rest = cloneModel(target) as VideoClip
    rest.id = createId('clp')
    rest.start = target.start + avail
    rest.duration = target.duration - avail
    rest.sourceIn = target.sourceIn + Math.round(avail * target.speed)
    p.clips[rest.id] = rest
    target.duration = avail
  }
  setClipAngle(p, target.id, angle)
  // Tidy up: neighbouring clips that now show the same angle continuously become one.
  mergeSameAngle(p, groupId)
  const now = Object.values(p.clips).find((c) => c.type === 'video' && c.multicam?.groupId === groupId && c.start <= t && t < clipEnd(c))
  return now?.id ?? target.id
}

/** Program clips of a group in timeline order. */
export function programClips(p: Project, groupId: Id): VideoClip[] {
  return Object.values(p.clips)
    .filter((c): c is VideoClip => c.type === 'video' && c.multicam?.groupId === groupId)
    .sort((a, b) => a.start - b.start)
}

/** Merge neighbouring program clips that show the same angle continuously (after many switches). */
export function mergeSameAngle(p: Project, groupId: Id): number {
  let merged = 0
  const clips = programClips(p, groupId)
  for (let i = 1; i < clips.length; i++) {
    const a = clips[i - 1]
    const b = clips[i]
    if (
      a.trackId === b.trackId &&
      a.multicam!.angle === b.multicam!.angle &&
      clipEnd(a) === b.start &&
      Math.abs(a.sourceIn + Math.round(a.duration * a.speed) - b.sourceIn) <= 1000 &&
      !Object.values(p.transitions).some((tr) => tr.fromClipId === a.id && tr.toClipId === b.id)
    ) {
      a.duration += b.duration
      for (const tr of Object.values(p.transitions)) if (tr.fromClipId === b.id) tr.fromClipId = a.id
      delete p.clips[b.id]
      clips[i] = a
      merged++
    }
  }
  return merged
}

