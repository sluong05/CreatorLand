/**
 * TX-053: captions as a switchable subtitle stream in the exported video.
 * Picks the top visible caption track with cues in the range (like the
 * captions sidecar), turns it into SRT (times relative to the range start) and,
 * for "soft only", hides that track in the project handed to the exporter so
 * the captions are not burned into the frames as well.
 */
import type { Micros } from '../model/time'
import type { Project } from '../model/types'
import { cuesInRange, serializeCaptions } from './subtitleFormats'
import { normalizeCues, subtitleCuesFromTrack, subtitleTracks } from './subtitles'

export type CaptionExportMode = 'burned' | 'soft' | 'both'

export const CAPTION_EXPORT_MODES: { id: CaptionExportMode; label: string }[] = [
  { id: 'burned', label: 'Burned into the picture' },
  { id: 'soft', label: 'Subtitle track (viewers can turn it off)' },
  { id: 'both', label: 'Both' }
]

/** The project to export and the SRT text for the subtitle stream (null when there are no captions in range). */
export function softSubtitleExport(p: Project, range: { start: Micros; end: Micros }, mode: CaptionExportMode): { project: Project; srt: string | null } {
  if (mode === 'burned') return { project: p, srt: null }
  for (const t of subtitleTracks(p)) {
    if (t.hidden) continue
    const cues = normalizeCues(cuesInRange(subtitleCuesFromTrack(p, t.id), range))
    if (!cues.length) continue
    const srt = serializeCaptions('srt', cues)
    const project = mode === 'soft' ? { ...p, tracks: p.tracks.map((x) => (x.id === t.id ? { ...x, hidden: true } : x)) } : p
    return { project, srt }
  }
  return { project: p, srt: null }
}
