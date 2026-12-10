/**
 * Caption translation and bilingual captions (AI-003).
 *
 * A caption / subtitle track's cue texts go to an optional local translation
 * model (Opus-MT, main/ai); `addTranslatedTrack` then puts the translations on
 * a NEW subtitle track with exactly the same cue times. "Bilingual" stacks the
 * translation (a little smaller) under the original line; "Translation only"
 * puts it where the original was and hides the original track. One undoable
 * edit; both tracks render, export and save like any subtitles.
 */
import { cloneModel, createId } from '../model/ids'
import { clipEnd, clipsOnTrack, getTrack } from '../model/queries'
import type { Id, Project, TextClip } from '../model/types'
import { addClip, addTrack, TimelineError } from '../timeline/operations'

/** Language pairs offered (Opus-MT models published for transformers.js; CC-BY-4.0). */
export const TRANSLATION_PAIRS = [
  { from: 'en', to: 'es' },
  { from: 'en', to: 'fr' },
  { from: 'en', to: 'de' },
  { from: 'en', to: 'zh' },
  { from: 'es', to: 'en' },
  { from: 'fr', to: 'en' },
  { from: 'de', to: 'en' },
  { from: 'zh', to: 'en' },
  { from: 'ja', to: 'en' }
] as const

export type TranslationPair = (typeof TRANSLATION_PAIRS)[number]

export const LANGUAGE_NAMES: Record<string, string> = { en: 'English', es: 'Spanish', fr: 'French', de: 'German', zh: 'Chinese', ja: 'Japanese' }

export type TranslationLayout = 'bilingual' | 'replace'

/** Longest cue text sent to the model (characters); longer texts are refused. */
export const MAX_TRANSLATE_CHARS = 2000
/** Most cues per translation job. */
export const MAX_TRANSLATE_CUES = 5000

/** The text clips (cues) of a caption track, in time order, enabled ones only. */
export function translatableCues(p: Project, trackId: Id): TextClip[] {
  const track = getTrack(p, trackId)
  if (!track || track.kind !== 'text') throw new TimelineError('Choose a caption or subtitle track')
  return clipsOnTrack(p, trackId).filter((c): c is TextClip => c.type === 'text' && c.enabled && c.text.content.trim() !== '')
}

/** Vertical offset (canvas heights) between the original line and the translation under it. */
function lineGap(c: TextClip): number {
  const lines = Math.max(1, c.text.content.split('\n').length)
  return c.text.fontSize * (c.text.lineHeight || 1.25) * lines + c.text.fontSize * 0.6
}

/**
 * Add the translations as a new subtitle track above the source track.
 * `texts[i]` belongs to `cueIds[i]`; empty translations keep the cue out.
 */
export function addTranslatedTrack(
  p: Project,
  sourceTrackId: Id,
  cueIds: readonly Id[],
  texts: readonly string[],
  opts: { layout: TranslationLayout; language: string }
): { trackId: Id; clipIds: Id[]; moved: number } {
  const source = getTrack(p, sourceTrackId)
  if (!source || source.kind !== 'text') throw new TimelineError('Choose a caption or subtitle track')
  if (cueIds.length !== texts.length) throw new TimelineError('The translation does not match the captions')
  const name = `${source.name} (${LANGUAGE_NAMES[opts.language] ?? opts.language})`
  const index = p.tracks.findIndex((t) => t.id === sourceTrackId)
  const track = addTrack(p, 'text', Math.max(0, index), name)
  track.subtitles = true
  const clipIds: Id[] = []
  let moved = 0
  for (let i = 0; i < cueIds.length; i++) {
    const src = p.clips[cueIds[i]]
    const text = (texts[i] ?? '').trim()
    if (!src || src.type !== 'text' || src.trackId !== sourceTrackId || !text) continue
    const clip = cloneModel(src) as TextClip
    clip.id = createId('clp')
    clip.trackId = track.id
    clip.text = { ...cloneModel(src.text), content: text }
    delete clip.text.words // word timing belongs to the original language
    clip.groupId = null
    if (opts.layout === 'bilingual') {
      clip.text.fontSize = src.text.fontSize * 0.85
      const gap = lineGap(src)
      const y = src.visual.transform.y
      if (y + gap <= 0.96) clip.visual.transform.y = y + gap
      else {
        // No room under the line: lift the original instead.
        src.visual.transform.y = y - gap
        moved++
      }
    }
    addClip(p, clip)
    clipIds.push(clip.id)
  }
  if (!clipIds.length) {
    p.tracks = p.tracks.filter((t) => t.id !== track.id)
    throw new TimelineError('Nothing was translated')
  }
  if (opts.layout === 'replace') source.hidden = true
  return { trackId: track.id, clipIds, moved }
}

/** Cue times of a track as [start, end] pairs (for checks: translations keep them exactly). */
export function cueTimes(p: Project, trackId: Id): [number, number][] {
  return clipsOnTrack(p, trackId).map((c) => [c.start, clipEnd(c)])
}
