/**
 * TX-030: generated speech stays linked to the text it reads. The audio clip
 * carries `ttsSource` (text clip id, voice, rate and a hash of the text). When
 * the text changes, the text properties offer "Update speech": the new audio
 * replaces the old clip's media at the same start (one undo step).
 */
import { getTrack } from '../model/queries'
import type { AudioClip, Id, Project, TextClip } from '../model/types'
import { TimelineError, addTrack } from '../timeline/operations'

/** FNV-1a hash of the text (hex). */
export function speechHash(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

/** The speech clips generated from a text clip. */
export function speechClipsFor(p: Project, textClipId: Id): AudioClip[] {
  return Object.values(p.clips).filter((c): c is AudioClip => c.type === 'audio' && c.ttsSource?.textClipId === textClipId)
}

/** Speech clips of this text that were made from different text (need an update). */
export function staleSpeech(p: Project, text: TextClip): AudioClip[] {
  const h = speechHash(text.text.content)
  return speechClipsFor(p, text.id).filter((c) => c.ttsSource!.contentHash !== h)
}

function overlapsOnTrack(p: Project, c: AudioClip, start: number, end: number): boolean {
  return Object.values(p.clips).some((o) => o.id !== c.id && o.trackId === c.trackId && o.start < end && o.start + o.duration > start)
}

/**
 * Point a speech clip at freshly generated audio (already in `p.media`): same
 * start, the new length, same volume / effects, the new text hash. When the
 * longer speech would run into the next clip on its track, it moves to a free
 * audio track (created when needed) instead of cutting the speech.
 */
export function replaceSpeech(p: Project, audioClipId: Id, mediaId: Id, content: string): AudioClip {
  const c = p.clips[audioClipId]
  if (!c || c.type !== 'audio' || !c.ttsSource) throw new TimelineError('That speech clip is gone')
  if (getTrack(p, c.trackId)?.locked) throw new TimelineError('Track is locked')
  const m = p.media[mediaId]
  if (!m || !m.hasAudio) throw new TimelineError('The new speech has no sound')
  const duration = Math.max(1, Math.round(m.duration / (c.speed || 1)))
  c.mediaId = m.id
  c.sourceIn = 0
  c.duration = duration
  c.name = `Speech: ${content.slice(0, 30)}`
  c.ttsSource = { ...c.ttsSource, contentHash: speechHash(content) }
  if (overlapsOnTrack(p, c, c.start, c.start + duration)) {
    const free = p.tracks.find((t) => t.kind === 'audio' && !t.locked && !Object.values(p.clips).some((o) => o.id !== c.id && o.trackId === t.id && o.start < c.start + duration && o.start + o.duration > c.start))
    if (free) c.trackId = free.id
    else c.trackId = addTrack(p, 'audio').id
  }
  return c
}
