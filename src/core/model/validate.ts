/**
 * Structural validation of a Project. Returns a list of human-readable
 * problems (empty = valid). Used by tests to assert operation invariants and by
 * persistence before accepting a loaded file.
 */
import { clipEnd, clipsOnTrack, getTrack, isMediaClip, trackAcceptsClip } from './queries'
import type { Project } from './types'

export function validateProject(p: Project): string[] {
  if (!p || typeof p !== 'object') return ['Project is not an object']
  const errors = validateTimeline(p)
  // Nested sequences (compound clips) follow the same rules on their own timelines.
  const open = new Set((p.openSequences ?? []).map((f) => f.sequenceId))
  for (const s of Object.values(p.sequences ?? {})) {
    if (open.has(s.id)) continue
    for (const e of validateTimeline({ ...p, tracks: s.tracks, clips: s.clips, transitions: s.transitions, markers: s.markers ?? [], openSequences: undefined })) errors.push(`sequence ${s.id}: ${e}`)
  }
  return errors
}

function validateTimeline(p: Project): string[] {
  const errors: string[] = []
  if (!Array.isArray(p.tracks)) errors.push('tracks must be an array')
  if (!p.settings || !(p.settings.width > 0) || !(p.settings.height > 0)) errors.push('invalid resolution')
  if (!p.settings || !(p.settings.fps > 0)) errors.push('invalid fps')
  const trackIds = new Set<string>()
  for (const t of p.tracks ?? []) {
    if (trackIds.has(t.id)) errors.push(`duplicate track id ${t.id}`)
    trackIds.add(t.id)
  }
  for (const [id, c] of Object.entries(p.clips ?? {})) {
    if (c.id !== id) errors.push(`clip key ${id} != id ${c.id}`)
    const track = getTrack(p, c.trackId)
    if (!track) {
      errors.push(`clip ${id} on missing track ${c.trackId}`)
      continue
    }
    if (!trackAcceptsClip(track.kind, c.type)) errors.push(`clip ${id} (${c.type}) on ${track.kind} track`)
    if (!(c.duration > 0)) errors.push(`clip ${id} has non-positive duration`)
    if (c.start < 0) errors.push(`clip ${id} starts before 0`)
    if ('mediaId' in c && !p.media[c.mediaId]) errors.push(`clip ${id} references missing media ${c.mediaId}`)
    if (c.type === 'compound') {
      if (!p.sequences?.[c.sequenceId]) errors.push(`clip ${id} references missing sequence ${c.sequenceId}`)
      if (c.sourceIn < 0) errors.push(`clip ${id} has negative sourceIn`)
      if (!(c.speed > 0)) errors.push(`clip ${id} has invalid speed`)
    }
    if (isMediaClip(c) && !(c.type === 'video' && c.freezeFrame)) {
      const m = p.media[c.mediaId]
      if (m && c.sourceIn + Math.round(c.duration * c.speed) > m.duration + 1000)
        errors.push(`clip ${id} reads past end of source`)
      if (c.sourceIn < 0) errors.push(`clip ${id} has negative sourceIn`)
    }
    for (const [path, keys] of Object.entries(c.keyframes ?? {})) {
      for (let i = 1; i < keys.length; i++)
        if (keys[i].time < keys[i - 1].time) errors.push(`clip ${id} keyframes ${path} not sorted`)
    }
  }
  for (const t of p.tracks ?? []) {
    const clips = clipsOnTrack(p, t.id)
    for (let i = 1; i < clips.length; i++)
      if (clips[i].start < clipEnd(clips[i - 1])) errors.push(`clips ${clips[i - 1].id} and ${clips[i].id} overlap`)
  }
  for (const tr of Object.values(p.transitions ?? {})) {
    const a = p.clips[tr.fromClipId]
    const b = p.clips[tr.toClipId]
    if (!a || !b) errors.push(`transition ${tr.id} references missing clip`)
    else if (a.trackId !== b.trackId || clipEnd(a) !== b.start) errors.push(`transition ${tr.id} clips not adjacent`)
  }
  return errors
}
