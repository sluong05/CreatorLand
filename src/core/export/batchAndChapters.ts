/**
 * Export helpers from the timeline (batch 3E):
 *  - chapters from markers (EX-025): markers inside the range become chapters
 *    (times relative to the range start), plus a "0:00 Title" list for a video
 *    description (YouTube wants the first at 0:00, at least three, ≥ 10 s apart;
 *    we list what there is and say so in the UI).
 *  - batch ranges (EX-031): one range per selected clip, or per marker section.
 */
import type { Micros } from '../model/time'
import type { Id, Marker, Project } from '../model/types'
import { clipEnd } from '../model/queries'

export interface ExportItem {
  start: Micros
  end: Micros
  label: string
}

export function chaptersFromMarkers(markers: readonly Marker[], range: { start: Micros; end: Micros }): { time: Micros; title: string }[] {
  const inside = markers.filter((m) => m.time >= range.start && m.time < range.end).sort((a, b) => a.time - b.time)
  const out = inside.map((m, i) => ({ time: m.time - range.start, title: (m.label || '').trim() || `Chapter ${i + 1}` }))
  if (out.length && out[0].time > 0) out.unshift({ time: 0, title: 'Intro' })
  return out
}

/** "m:ss" / "h:mm:ss" like video sites show. */
export function chapterStamp(us: Micros): string {
  const s = Math.max(0, Math.floor(us / 1e6))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

export function chapterListText(chapters: readonly { time: Micros; title: string }[]): string {
  return chapters.map((c) => `${chapterStamp(c.time)} ${c.title}`).join('\n')
}

/** One item per selected clip (timeline order), labelled by clip name. Clips on hidden tracks are kept (the user chose them). */
export function clipItems(p: Project, ids: readonly Id[]): ExportItem[] {
  return ids
    .map((id) => p.clips[id])
    .filter((c) => !!c && c.duration > 0)
    .sort((a, b) => a.start - b.start)
    .map((c, i) => ({ start: c.start, end: clipEnd(c), label: `${String(i + 1).padStart(2, '0')} ${c.name.replace(/\.[a-z0-9]{2,4}$/i, '')}`.trim() }))
}

/**
 * One item per marker section inside [range.start, range.end): from each
 * marker to the next (the first from range.start when the first marker is
 * later, labelled "Intro"), the last to range.end. Sections < 0.1 s are skipped.
 */
export function markerItems(markers: readonly Marker[], range: { start: Micros; end: Micros }): ExportItem[] {
  const cuts = chaptersFromMarkers(markers, range)
  const out: ExportItem[] = []
  cuts.forEach((c, i) => {
    const start = range.start + c.time
    const end = i + 1 < cuts.length ? range.start + cuts[i + 1].time : range.end
    if (end - start >= 100_000) out.push({ start, end, label: `${String(i + 1).padStart(2, '0')} ${c.title}` })
  })
  return out
}
