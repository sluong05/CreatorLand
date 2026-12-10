/**
 * Audio editing operations (mutate a draft project inside editorStore.apply,
 * throw TimelineError on invalid input; see timeline/operations.ts).
 */
import { cloneModel, createId } from '../model/ids'
import { createTrack } from '../model/factories'
import { isRangeFree } from '../model/queries'
import { TimelineError, findOrCreateTrackFor } from '../timeline/operations'
import type { AudioClip, Id, Project, Track, VideoClip } from '../model/types'

/** Fields of a video clip that do not carry over to its separated audio. */
const VIDEO_ONLY = new Set(['id', 'type', 'trackId', 'name', 'visual', 'audio', 'audioDetached', 'freezeFrame', 'keyframes', 'groupId'])

/**
 * "Separate audio": move a video clip's embedded audio onto an audio track as
 * an independent audio clip with identical timing (start, trim, speed,
 * reverse, any speed curve), audio settings and audio keyframes. The video
 * clip keeps playing picture only. Returns the new audio clip's id.
 */
export function separateAudio(p: Project, videoClipId: Id): Id {
  const v = p.clips[videoClipId]
  if (!v || v.type !== 'video') throw new TimelineError('Select a video clip to separate its audio')
  if (v.audioDetached) throw new TimelineError('This clip’s audio is already separated')
  if (v.freezeFrame) throw new TimelineError('Freeze frames have no audio')
  const media = p.media[v.mediaId]
  if (!media?.hasAudio) throw new TimelineError('This video has no audio')
  const track = findOrCreateTrackFor(p, 'audio', v.start, v.duration)
  if (track.locked) throw new TimelineError('Track is locked')
  const rest: Record<string, unknown> = {}
  for (const [k, val] of Object.entries(v)) if (!VIDEO_ONLY.has(k)) rest[k] = cloneModel(val)
  const keyframes: AudioClip['keyframes'] = {}
  for (const [path, keys] of Object.entries(v.keyframes)) {
    if (path.startsWith('audio.')) {
      keyframes[path] = cloneModel(keys)
      delete v.keyframes[path]
    }
  }
  const clip = {
    ...rest,
    id: createId('clp'),
    type: 'audio',
    trackId: track.id,
    name: `${v.name} (audio)`,
    groupId: null,
    keyframes,
    audio: cloneModel(v.audio),
    linkedClipId: v.id
  } as AudioClip
  p.clips[clip.id] = clip
  v.audioDetached = true
  return clip.id
}

/** Undo a separation without the undo stack: delete the linked audio clip(s) and play the video's own audio again. */
export function restoreAudio(p: Project, videoClipId: Id): void {
  const v = p.clips[videoClipId]
  if (!v || v.type !== 'video') throw new TimelineError('Select a video clip')
  if (!p.media[v.mediaId]?.hasAudio) throw new TimelineError('This video has no audio')
  for (const c of Object.values(p.clips)) {
    if (c.type === 'audio' && c.linkedClipId === v.id) {
      const t = p.tracks.find((tr) => tr.id === c.trackId)
      if (t?.locked) throw new TimelineError('The separated audio is on a locked track')
      delete p.clips[c.id]
    }
  }
  v.audioDetached = false
}

/** Find (or add at the bottom) a voice-over audio track with room at [start, start + duration). */
export function findOrCreateVoiceoverTrack(p: Project, start: number, duration: number): Track {
  const free = p.tracks.find((t) => t.kind === 'audio' && t.voiceover && !t.locked && isRangeFree(p, t.id, start, duration))
  if (free) return free
  const n = p.tracks.filter((t) => t.voiceover).length
  const t: Track = { ...createTrack('audio', n ? `Voiceover ${n + 1}` : 'Voiceover'), voiceover: true }
  p.tracks.push(t)
  return t
}

/** Clips that would be ducked / are voice, for UI hints. */
export function isVoiceClip(p: Project, clip: VideoClip | AudioClip): boolean {
  return !!p.tracks.find((t) => t.id === clip.trackId)?.voiceover
}

/** Sections of the audio panel with their own Reset (AU-019). */
export type AudioSection = 'pan' | 'enhance' | 'eq'

/** Is this section of the clip's audio at its defaults? */
export function audioSectionIsDefault(c: { audio: AudioClip['audio']; keyframes: AudioClip['keyframes'] }, section: AudioSection): boolean {
  const a = c.audio
  if (section === 'pan') return !(a.pan ?? 0) && (a.channels ?? 'stereo') === 'stereo' && !c.keyframes['audio.pan']?.length
  if (section === 'enhance') return !a.denoise?.enabled && !a.voiceEnhance?.enabled && a.normalizeLufs == null && !a.stem
  return !a.eq.length
}

/**
 * Reset one audio section on clips (one undo step through editorStore.apply):
 * pan + channels (and pan keyframes), enhance (denoise, voice enhance,
 * normalize, voice/music separation off; strengths kept), or the EQ (flat). Skips clips on locked
 * tracks; throws when no clip has sound.
 */
export function resetAudioSection(p: Project, clipIds: readonly Id[], section: AudioSection): Id[] {
  const changed: Id[] = []
  for (const id of new Set(clipIds)) {
    const c = p.clips[id]
    if (!c || !('audio' in c) || !c.audio || p.tracks.find((t) => t.id === c.trackId)?.locked) continue
    const a = c.audio
    if (section === 'pan') {
      a.pan = 0
      a.channels = 'stereo'
      delete c.keyframes['audio.pan']
    } else if (section === 'enhance') {
      if (a.denoise) a.denoise.enabled = false
      if (a.voiceEnhance) a.voiceEnhance.enabled = false
      a.normalizeLufs = null
      if (a.stem) a.stem = null
    } else {
      a.eq = []
      delete a.eqPreset
    }
    changed.push(id)
  }
  if (!changed.length) throw new TimelineError('Select a clip with sound to reset')
  return changed
}
