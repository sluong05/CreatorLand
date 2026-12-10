/**
 * Subtitle tracks: manual subtitles and SRT import/export.
 *
 * Subtitles are ordinary text clips on a text track flagged `subtitles: true`,
 * so they render, layer, animate and export like any other text. Every clip on
 * a subtitle track is one cue.
 */
import { createTextClip, createTextProps } from '../model/factories'
import { cloneModel } from '../model/ids'
import { clipEnd, clipsOnTrack, getTrack } from '../model/queries'
import { secondsToUs, type Micros } from '../model/time'
import type { Id, Project, TextClip, TextProps, Track, VisualProps } from '../model/types'
import { MIN_CLIP_DURATION, TimelineError, addClip, addTrack } from '../timeline/operations'
import type { SubtitleCue } from './srt'

export const DEFAULT_SUBTITLE_DURATION: Micros = secondsToUs(2)

/** Readable default subtitle look: white on a soft dark box, bottom center, wrapped. */
export function subtitleTextProps(overrides: Partial<TextProps> = {}): TextProps {
  return createTextProps({
    content: '',
    fontSize: 0.05,
    fontWeight: 600,
    lineHeight: 1.25,
    wrapWidth: 0.8,
    background: { enabled: true, color: '#000000', opacity: 0.6, padding: 0.25, radius: 0.15 },
    ...overrides
  })
}

export function isSubtitleTrack(t: Track | undefined): boolean {
  return !!t && t.kind === 'text' && t.subtitles === true
}

export function subtitleTracks(p: Project): Track[] {
  return p.tracks.filter(isSubtitleTrack)
}

/** Style (text props + visual) to use for a new cue on `trackId`: copied from the nearest existing cue. */
function styleFor(p: Project, trackId: Id, at: Micros): { text: TextProps; visual: VisualProps | null } {
  const clips = clipsOnTrack(p, trackId).filter((c): c is TextClip => c.type === 'text')
  if (!clips.length) return { text: subtitleTextProps(), visual: null }
  let best = clips[0]
  for (const c of clips) if (Math.abs(c.start - at) < Math.abs(best.start - at)) best = c
  return { text: cloneModel(best.text), visual: cloneModel(best.visual) }
}

function subtitleClip(trackId: Id, start: Micros, duration: Micros, content: string, style: { text: TextProps; visual: VisualProps | null }): TextClip {
  const props = { ...style.text, content }
  delete props.words // timing belongs to the cue it was copied from
  const clip = createTextClip({ trackId, start }, props, duration)
  if (style.visual) clip.visual = cloneModel(style.visual)
  else clip.visual.transform.y = 0.88
  // Animations/keyframes are per-cue choices; a new cue starts plain.
  clip.visual.animationIn = null
  clip.visual.animationOut = null
  return clip
}

/** Create a new, empty subtitle track at the top of the timeline. */
export function addSubtitleTrack(p: Project, name = 'Subtitles'): Track {
  const t = addTrack(p, 'text', 0, name)
  t.subtitles = true
  return t
}

/**
 * Make sure cues don't overlap (a track can't hold overlapping clips): an
 * earlier cue is shortened to end where the next starts; a cue that would be
 * shorter than the minimum is pushed after its predecessor or dropped.
 */
export function normalizeCues(input: readonly SubtitleCue[]): SubtitleCue[] {
  const cues = [...input].filter((c) => c.end - c.start >= MIN_CLIP_DURATION).sort((a, b) => a.start - b.start || a.end - b.end)
  const out: SubtitleCue[] = []
  for (const c of cues) {
    const cue = { ...c, start: Math.max(0, c.start) }
    const prev = out[out.length - 1]
    if (prev && cue.start < prev.end) {
      if (cue.start - prev.start >= MIN_CLIP_DURATION) prev.end = cue.start
      else if (cue.end - prev.end >= MIN_CLIP_DURATION) cue.start = prev.end
      else {
        // Fully covered by the previous cue: merge the text instead of losing it.
        prev.text = `${prev.text}\n${cue.text}`
        continue
      }
    }
    if (cue.end - cue.start >= MIN_CLIP_DURATION) out.push(cue)
  }
  return out
}

export interface SubtitleImportResult {
  trackId: Id
  clipIds: Id[]
  /** Cues whose timing was changed to avoid overlaps. */
  adjusted: number
}

/** Import cues onto a NEW subtitle track (top of the timeline). `offset` shifts all cues. */
export function importSubtitleCues(p: Project, cues: readonly SubtitleCue[], opts: { name?: string; offset?: Micros; style?: Partial<TextProps> } = {}): SubtitleImportResult {
  const offset = opts.offset ?? 0
  const shifted = cues.map((c) => ({ ...c, start: c.start + offset, end: c.end + offset }))
  const norm = normalizeCues(shifted)
  if (!norm.length) throw new TimelineError('No subtitles found in that file')
  const track = addSubtitleTrack(p, opts.name)
  const style = { text: subtitleTextProps(opts.style), visual: null }
  const clipIds = norm.map((c) => addClip(p, subtitleClip(track.id, c.start, c.end - c.start, c.text, style)).id)
  const kept = new Set(norm.map((c) => `${c.start}-${c.end}`))
  const adjusted = shifted.filter((c) => !kept.has(`${c.start}-${c.end}`)).length
  return { trackId: track.id, clipIds, adjusted }
}

/** Cues for a subtitle (or any text) track, in time order; disabled clips are skipped. */
export function subtitleCuesFromTrack(p: Project, trackId: Id): SubtitleCue[] {
  return clipsOnTrack(p, trackId)
    .filter((c): c is TextClip => c.type === 'text' && c.enabled)
    .map((c) => ({ start: c.start, end: clipEnd(c), text: c.text.content }))
}

/**
 * Add an empty cue at `at` on a subtitle track (created if `trackId` is
 * omitted and there is none). The cue is shortened to fit before the next one.
 */
export function addSubtitleCue(p: Project, at: Micros, opts: { trackId?: Id; text?: string; duration?: Micros } = {}): TextClip {
  let track = opts.trackId ? getTrack(p, opts.trackId) : subtitleTracks(p)[0]
  if (!track) track = addSubtitleTrack(p)
  if (track.kind !== 'text') throw new TimelineError('Subtitles go on a text track')
  const clips = clipsOnTrack(p, track.id)
  if (clips.some((c) => c.start <= at && at < clipEnd(c))) throw new TimelineError('There is already a subtitle at the playhead')
  const next = clips.find((c) => c.start > at)
  const duration = Math.min(opts.duration ?? DEFAULT_SUBTITLE_DURATION, next ? next.start - at : Number.MAX_SAFE_INTEGER)
  if (duration < MIN_CLIP_DURATION) throw new TimelineError('No room for a subtitle here')
  return addClip(p, subtitleClip(track.id, at, duration, opts.text ?? 'Subtitle', styleFor(p, track.id, at))) as TextClip
}

/** Apply one cue's text style (font, colors, box, position) to every cue on its track (or only to `onlyIds`). */
export function applySubtitleStyleToTrack(p: Project, sourceClipId: Id, onlyIds?: readonly Id[]): number {
  const only = onlyIds ? new Set(onlyIds) : null
  const src = p.clips[sourceClipId]
  if (!src || src.type !== 'text') throw new TimelineError('Select a subtitle first')
  let n = 0
  for (const c of clipsOnTrack(p, src.trackId)) {
    if (c.type !== 'text' || c.id === src.id || (only && !only.has(c.id))) continue
    // The look is shared; each cue keeps its own text and word timing.
    c.text = { ...cloneModel(src.text), content: c.text.content, words: c.text.words }
    if (!c.text.words) delete c.text.words
    c.visual = cloneModel(src.visual)
    n++
  }
  return n
}

