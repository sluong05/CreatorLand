/**
 * Project cover (EX-022, PH-021, TL-029): which picture represents the project
 * (dashboard card, MP4 attached picture, "Save cover image"). Either a frame of
 * the timeline or an imported photo, plus optional text drawn on top.
 *
 * Pure model helpers; the renderer draws it (features/cover/renderCover.ts)
 * with the export renderer, so the cover frame equals the exported frame.
 */
import { projectDuration } from '../model/queries'
import type { Micros } from '../model/time'
import type { CoverText, CoverTextStyle, Project, ProjectCover } from '../model/types'

export const COVER_TEXT_STYLES: { id: CoverTextStyle; label: string }[] = [
  { id: 'plain', label: 'Shadow' },
  { id: 'outline', label: 'Outline' },
  { id: 'banner', label: 'Banner' }
]

export const DEFAULT_COVER_TEXT: CoverText = { text: '', style: 'outline', color: '#ffffff', size: 0.09, y: 0.8, bold: true }

export const COVER_TEXT_MAX = 200

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** Clean up user/IPC input. Throws with a readable message on nonsense. */
export function sanitizeCover(p: Project, c: ProjectCover): ProjectCover {
  if (!c || (c.source !== 'frame' && c.source !== 'image')) throw new Error('Choose a frame or a photo for the cover')
  const out: ProjectCover = { source: c.source, time: 0 }
  if (c.source === 'frame') {
    if (!Number.isFinite(c.time)) throw new Error('Cover time must be a number')
    const end = Math.max(0, projectDuration(p) - 1)
    out.time = clamp(Math.round(c.time), 0, end)
  } else {
    const m = c.mediaId ? p.media[c.mediaId] : undefined
    if (!m || m.kind !== 'image') throw new Error('Pick an imported photo for the cover')
    out.mediaId = m.id
  }
  if (c.text && c.text.text.trim()) out.text = sanitizeCoverText(c.text)
  return out
}

export function sanitizeCoverText(t: CoverText): CoverText {
  const style: CoverTextStyle = COVER_TEXT_STYLES.some((s) => s.id === t.style) ? t.style : 'outline'
  return {
    text: String(t.text ?? '').slice(0, COVER_TEXT_MAX),
    style,
    color: /^#[0-9a-f]{6}$/i.test(t.color) ? t.color.toLowerCase() : '#ffffff',
    size: clamp(Number.isFinite(t.size) ? t.size : DEFAULT_COVER_TEXT.size, 0.03, 0.3),
    y: clamp(Number.isFinite(t.y) ? t.y : DEFAULT_COVER_TEXT.y, 0, 1),
    bold: t.bold !== false
  }
}

/** Set (or clear with null) the project cover. For editorStore.apply recipes. */
export function setProjectCover(p: Project, cover: ProjectCover | null): void {
  p.cover = cover ? sanitizeCover(p, cover) : null
}

/**
 * The cover to draw now: the saved one if it still works (its photo was not
 * removed; a frame past the end is clamped), else null (= automatic).
 */
export function effectiveCover(p: Project): ProjectCover | null {
  const c = p.cover
  if (!c) return null
  if (c.source === 'image') {
    const m = c.mediaId ? p.media[c.mediaId] : undefined
    return m && m.kind === 'image' && !m.missing ? c : null
  }
  const end = Math.max(0, projectDuration(p) - 1)
  return { ...c, time: clamp(c.time, 0, end) }
}

/** Time used for an automatic cover / a new frame cover: the playhead if inside the timeline. */
export function defaultCoverTime(p: Project, playhead: Micros): Micros {
  const d = projectDuration(p)
  return d > 0 ? clamp(Math.round(playhead), 0, d - 1) : 0
}

/**
 * Word-wrap text to lines no wider than `maxWidth` (measured by `measure`),
 * keeping explicit line breaks. Long words are kept whole on their own line.
 */
export function wrapCoverText(text: string, maxWidth: number, measure: (s: string) => number): string[] {
  const out: string[] = []
  for (const para of text.split(/\r?\n/)) {
    const words = para.split(/\s+/).filter(Boolean)
    if (!words.length) {
      out.push('')
      continue
    }
    let line = words[0]
    for (const w of words.slice(1)) {
      const next = `${line} ${w}`
      if (measure(next) <= maxWidth) line = next
      else {
        out.push(line)
        line = w
      }
    }
    out.push(line)
  }
  while (out.length && out[out.length - 1] === '') out.pop()
  return out
}

/** Text block placement in canvas px: line height, first baseline and lines clamped inside the canvas. */
export function layoutCoverText(t: CoverText, width: number, height: number, measure: (s: string, fontPx: number) => number): { fontPx: number; lines: string[]; lineHeight: number; top: number } {
  const fontPx = Math.max(6, t.size * height)
  const lines = wrapCoverText(t.text, width * 0.88, (s) => measure(s, fontPx))
  const lineHeight = fontPx * 1.18
  const blockH = lines.length * lineHeight
  const top = clamp(t.y * height - blockH / 2, 0, Math.max(0, height - blockH))
  return { fontPx, lines, lineHeight, top }
}
