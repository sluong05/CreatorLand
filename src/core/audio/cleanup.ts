/**
 * One-click audio cleanup for speech clips: noise removal, voice enhance,
 * loudness normalization, and speech-driven auto-ducking of the music under
 * it. Mutates a draft project inside editorStore.apply.
 */
import { TimelineError } from '../timeline/operations'
import type { AudibleClip, Id, Project } from '../model/types'
import { DEFAULT_NORMALIZE_TARGET } from './loudness'

export const CLEANUP_DENOISE = 0.5
export const CLEANUP_ENHANCE = 0.6

export interface CleanupResult {
  /** Speech clips cleaned. */
  cleaned: number
  /** Other clips newly set to duck under the speech. */
  ducked: number
}

function audible(p: Project, id: Id): AudibleClip | null {
  const c = p.clips[id]
  if (!c || (c.type !== 'audio' && c.type !== 'video')) return null
  if (c.type === 'video' && (c.audioDetached || c.freezeFrame || !p.media[c.mediaId]?.hasAudio)) return null
  return c
}

/**
 * Treat `ids` as speech and clean them up; audio clips (music, sounds) that
 * play at the same time are set to dip while someone talks.
 */
export function cleanUpSpeech(p: Project, ids: readonly Id[]): CleanupResult {
  const voice = ids.map((id) => audible(p, id)).filter((c): c is AudibleClip => !!c)
  if (!voice.length) throw new TimelineError('Select a clip with sound')
  const locked = (c: AudibleClip) => !!p.tracks.find((t) => t.id === c.trackId)?.locked
  if (voice.some(locked)) throw new TimelineError('Track is locked')
  for (const c of voice) {
    const a = c.audio
    if (!a.denoise.enabled) a.denoise = { enabled: true, strength: CLEANUP_DENOISE }
    a.voiceEnhance = { enabled: true, amount: a.voiceEnhance?.enabled ? a.voiceEnhance.amount : CLEANUP_ENHANCE }
    if (a.normalizeLufs == null) a.normalizeLufs = DEFAULT_NORMALIZE_TARGET
    a.speech = true
    a.duckUnderVoice = false
  }
  // All voice in the project (including earlier cleaned clips and voice-over tracks).
  const voiceTracks = new Set(p.tracks.filter((t) => t.voiceover).map((t) => t.id))
  const spans: [number, number][] = []
  for (const c of Object.values(p.clips)) {
    if ((c.type === 'audio' || c.type === 'video') && (c.audio.speech || voiceTracks.has(c.trackId))) spans.push([c.start, c.start + c.duration])
  }
  let ducked = 0
  for (const c of Object.values(p.clips)) {
    if (c.type !== 'audio' || c.audio.speech || c.audio.duckUnderVoice || voiceTracks.has(c.trackId) || locked(c)) continue
    if (!spans.some(([a, b]) => c.start < b && c.start + c.duration > a)) continue
    c.audio.duckUnderVoice = true
    ducked++
  }
  return { cleaned: voice.length, ducked }
}
