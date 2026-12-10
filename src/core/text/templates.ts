/**
 * Reusable text & graphic templates (titles, lower thirds, scoreboards...).
 *
 * A template is a small stack of text/shape clips with their relative timing
 * (`offset` from the template start) and layering (`row`, 0 = top). Inserting
 * one creates ordinary, fully editable clips, grouped so they move together.
 * Users can save any selection of text/shape clips as a template; the app
 * stores those outside the project so they are reusable across projects.
 */
import { createShapeClip, createTextClip, createTextProps, createVisualProps } from '../model/factories'
import { cloneModel, createId } from '../model/ids'
import { isRangeFree, isVisualTrackKind, trackIndex } from '../model/queries'
import { secondsToUs, type Micros } from '../model/time'
import type { ClipAnimation, Id, Project, ShapeClip, ShapeKind, ShapeProps, TextClip, TextProps, Transform } from '../model/types'
import { TimelineError, addClip, addTrack, groupClips } from '../timeline/operations'
import { EXTRA_TEMPLATES } from './templatesExtra'

export type TemplateCategory = 'title' | 'lower-third' | 'scoreboard' | 'subtitle' | 'custom' | 'callout' | 'end-card'

export interface TemplateItem {
  /** Layer row within the template, 0 = top-most. */
  row: number
  /** Start relative to the template start (µs). */
  offset: Micros
  /** The clip; its id/trackId/start are placeholders replaced on insert. */
  clip: TextClip | ShapeClip
}

export interface GraphicTemplate {
  id: string
  name: string
  category: TemplateCategory
  builtIn?: boolean
  createdAt?: string
  /** Position among the user's templates (TP-005 reorder). */
  order?: number
  items: TemplateItem[]
}

export function templateDuration(t: GraphicTemplate): Micros {
  return Math.max(0, ...t.items.map((i) => i.offset + i.clip.duration))
}

// ---------------------------------------------------------------------------
// Save a selection as a template
// ---------------------------------------------------------------------------

/** Build a template from text/shape clips (other clip types are ignored). */
export function templateFromClips(p: Project, ids: readonly Id[], name: string): GraphicTemplate {
  const clips = ids.map((id) => p.clips[id]).filter((c): c is TextClip | ShapeClip => !!c && (c.type === 'text' || c.type === 'shape'))
  if (!clips.length) throw new TimelineError('Select text or shape clips to save as a template')
  const t0 = Math.min(...clips.map((c) => c.start))
  const trackIdx = [...new Set(clips.map((c) => trackIndex(p, c.trackId)))].sort((a, b) => a - b)
  return {
    id: createId('tpl'),
    name: name.trim() || 'My template',
    category: 'custom',
    createdAt: new Date().toISOString(),
    items: clips.map((c) => ({
      row: trackIdx.indexOf(trackIndex(p, c.trackId)),
      offset: c.start - t0,
      clip: { ...cloneModel(c), id: 'tpl', trackId: '', start: 0, groupId: null }
    }))
  }
}

// ---------------------------------------------------------------------------
// Insert
// ---------------------------------------------------------------------------

/**
 * Insert a template at `at`. Rows keep their stacking order and are placed on
 * text tracks ABOVE anything already visible in that time range (new text
 * tracks are created when needed). Returns the new clip ids (grouped if >1).
 */
export function insertTemplate(p: Project, tpl: GraphicTemplate, at: Micros): Id[] {
  if (!tpl.items.length) throw new TimelineError('Template is empty')
  const end = at + templateDuration(tpl)
  // Top-most visual track that already shows something during the template.
  // When nothing is visible then, go just below the last visual track (above audio).
  let ceiling = -1
  p.tracks.forEach((t, i) => {
    if (ceiling < 0 && isVisualTrackKind(t.kind) && !t.hidden && !isRangeFree(p, t.id, at, end - at)) ceiling = i
  })
  if (ceiling < 0) ceiling = p.tracks.reduce((last, t, i) => (isVisualTrackKind(t.kind) ? i + 1 : last), 0)
  const rows = [...new Set(tpl.items.map((i) => i.row))].sort((a, b) => b - a) // bottom row first
  const ids: Id[] = []
  let limit = ceiling
  for (const row of rows) {
    const items = tpl.items.filter((i) => i.row === row)
    const fits = (trackId: Id) => items.every((i) => isRangeFree(p, trackId, at + i.offset, i.clip.duration))
    let idx = -1
    for (let i = limit - 1; i >= 0; i--) {
      const t = p.tracks[i]
      if (t.kind === 'text' && !t.locked && !t.subtitles && fits(t.id)) {
        idx = i
        break
      }
    }
    if (idx < 0) {
      addTrack(p, 'text', limit)
      idx = limit
    }
    const trackId = p.tracks[idx].id
    for (const item of items) {
      const clip = { ...cloneModel(item.clip), id: createId('clp'), trackId, start: at + item.offset, groupId: null }
      ids.push(addClip(p, clip).id)
    }
    limit = idx
  }
  if (ids.length > 1) groupClips(p, ids)
  return ids
}

// ---------------------------------------------------------------------------
// Loading user templates safely
// ---------------------------------------------------------------------------

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
const num = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d)

/** Fill missing fields with defaults; returns null if the clip is unusable. */
function hydrateClip(raw: unknown): TextClip | ShapeClip | null {
  if (!isObj(raw)) return null
  const duration = num(raw.duration, 0)
  if (duration <= 0) return null
  const visual = { ...createVisualProps(), ...(isObj(raw.visual) ? raw.visual : {}) }
  if (raw.type === 'text') {
    const base = createTextClip({ trackId: '', start: 0 }, {}, duration)
    const text = { ...createTextProps(), ...(isObj(raw.text) ? raw.text : {}) } as TextProps
    if (typeof text.content !== 'string') return null
    return { ...base, name: typeof raw.name === 'string' ? raw.name : base.name, keyframes: isObj(raw.keyframes) ? (raw.keyframes as TextClip['keyframes']) : {}, visual: { ...base.visual, ...visual }, text }
  }
  if (raw.type === 'shape') {
    const base = createShapeClip({ trackId: '', start: 0 }, 'rectangle', duration)
    const shape = { ...base.shape, ...(isObj(raw.shape) ? raw.shape : {}) } as ShapeProps
    return { ...base, name: typeof raw.name === 'string' ? raw.name : base.name, keyframes: isObj(raw.keyframes) ? (raw.keyframes as ShapeClip['keyframes']) : {}, visual: { ...base.visual, ...visual }, shape }
  }
  return null
}

/** Validate a template read from disk. Unknown/broken items are dropped; null if nothing usable. */
export function parseTemplate(raw: unknown): GraphicTemplate | null {
  if (!isObj(raw) || typeof raw.name !== 'string' || !Array.isArray(raw.items)) return null
  const items: TemplateItem[] = []
  for (const it of raw.items) {
    if (!isObj(it)) continue
    const clip = hydrateClip(it.clip)
    if (clip) items.push({ row: Math.max(0, Math.floor(num(it.row, 0))), offset: Math.max(0, Math.round(num(it.offset, 0))), clip: { ...clip, id: 'tpl', trackId: '', start: 0, groupId: null } })
  }
  if (!items.length) return null
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : createId('tpl'),
    name: raw.name.slice(0, 120),
    category: 'custom',
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : undefined,
    ...(typeof raw.order === 'number' && Number.isFinite(raw.order) ? { order: Math.max(0, Math.round(raw.order)) } : {}),
    items
  }
}

// ---------------------------------------------------------------------------
// Built-in templates
// ---------------------------------------------------------------------------

const S = secondsToUs
const anim = (preset: ClipAnimation['preset'], seconds: number): ClipAnimation => ({ preset, duration: S(seconds) })

interface Placement {
  x: number
  y: number
  rotation?: number
  in?: ClipAnimation | null
  out?: ClipAnimation | null
  opacity?: number
}

function text(content: string, props: Partial<TextProps>, at: Placement, duration: Micros): TextClip {
  const c = createTextClip({ trackId: '', start: 0 }, { content, ...props }, duration)
  c.id = 'tpl'
  c.visual.transform = { ...c.visual.transform, x: at.x, y: at.y, rotation: at.rotation ?? 0 }
  c.visual.animationIn = at.in ?? null
  c.visual.animationOut = at.out ?? null
  if (at.opacity !== undefined) c.visual.opacity = at.opacity
  return c
}

function shape(kind: ShapeKind, fill: string, box: { x: number; y: number; w: number; h: number }, at: Omit<Placement, 'x' | 'y'> & { radius?: number }, duration: Micros): ShapeClip {
  const c = createShapeClip({ trackId: '', start: 0 }, kind, duration)
  c.id = 'tpl'
  const tr: Transform = { ...c.visual.transform, x: box.x, y: box.y, scaleX: box.w, scaleY: box.h, rotation: at.rotation ?? 0 }
  c.visual.transform = tr
  c.shape = { ...c.shape, fill, cornerRadius: at.radius ?? 0 }
  c.visual.animationIn = at.in ?? null
  c.visual.animationOut = at.out ?? null
  if (at.opacity !== undefined) c.visual.opacity = at.opacity
  return c
}

const item = (row: number, clip: TextClip | ShapeClip, offsetSeconds = 0): TemplateItem => ({ row, offset: S(offsetSeconds), clip })

const D = S(5)
const TENNIS = '#c6f432'
const FADE = anim('fade', 0.3)
const SHADOW = { enabled: true, color: '#000000', opacity: 0.7, blur: 0.012, offsetX: 0.003, offsetY: 0.004 }

export const BUILT_IN_TEMPLATES: GraphicTemplate[] = [
  {
    id: 'builtin-title',
    name: 'Title',
    category: 'title',
    builtIn: true,
    items: [item(0, text('Your Title', { fontSize: 0.12, fontWeight: 800, shadow: SHADOW }, { x: 0.5, y: 0.5, in: anim('pop', 0.5), out: anim('fade', 0.4) }, D))]
  },
  {
    id: 'builtin-title-subtitle',
    name: 'Title + subheading',
    category: 'title',
    builtIn: true,
    items: [
      item(0, text('Big Title', { fontSize: 0.11, fontWeight: 900, uppercase: true, letterSpacing: 0.04 }, { x: 0.5, y: 0.45, in: anim('rise', 0.6), out: anim('fade', 0.4) }, D)),
      item(1, text('Subheading goes here', { fontSize: 0.045, fontWeight: 400, color: '#d6dae1', letterSpacing: 0.02 }, { x: 0.5, y: 0.575, in: anim('fade', 0.8), out: anim('fade', 0.4) }, S(4.7)), 0.3)
    ]
  },
  {
    id: 'builtin-youtube-title',
    name: 'YouTube title',
    category: 'title',
    builtIn: true,
    items: [
      item(
        0,
        text(
          "You Won't Believe This",
          { fontSize: 0.11, fontWeight: 900, uppercase: true, color: '#ffe14d', stroke: { enabled: true, color: '#000000', width: 0.14 }, shadow: { ...SHADOW, offsetX: 0.006, offsetY: 0.008, blur: 0.004, opacity: 0.9 } },
          { x: 0.5, y: 0.44, rotation: -3, in: anim('pop', 0.45), out: anim('zoom-out', 0.3) },
          D
        )
      ),
      item(
        1,
        text('Episode 1', { fontSize: 0.05, fontWeight: 800, uppercase: true, background: { enabled: true, color: '#e62117', opacity: 1, padding: 0.35, radius: 0.25 } }, { x: 0.5, y: 0.62, rotation: -3, in: anim('rise', 0.4), out: anim('fade', 0.3) }, S(4.6)),
        0.4
      )
    ]
  },
  {
    id: 'builtin-lower-third',
    name: 'Lower third',
    category: 'lower-third',
    builtIn: true,
    items: [
      item(0, text('Name Surname', { fontSize: 0.05, fontWeight: 700, align: 'left', anchor: 'align' }, { x: 0.095, y: 0.795, in: anim('slide-right', 0.5), out: anim('fade', 0.3) }, D)),
      item(1, text('Title or role', { fontSize: 0.032, fontWeight: 400, color: '#cbd5e1', align: 'left', anchor: 'align' }, { x: 0.095, y: 0.855, in: anim('slide-right', 0.6), out: anim('fade', 0.3) }, D)),
      item(2, shape('rectangle', '#3b82f6', { x: 0.078, y: 0.82, w: 0.006, h: 0.13 }, { in: anim('slide-right', 0.45), out: anim('fade', 0.3) }, D)),
      item(3, shape('rectangle', '#0f172a', { x: 0.25, y: 0.82, w: 0.35, h: 0.13 }, { radius: 0.08, opacity: 0.88, in: anim('slide-right', 0.4), out: anim('fade', 0.3) }, D))
    ]
  },
  {
    id: 'builtin-player-intro',
    name: 'Player intro',
    category: 'lower-third',
    builtIn: true,
    items: [
      item(0, text('Player Name', { fontSize: 0.085, fontWeight: 900, italic: true, uppercase: true, align: 'left', anchor: 'align', shadow: SHADOW }, { x: 0.07, y: 0.7, in: anim('slide-right', 0.55), out: anim('fade', 0.4) }, S(6))),
      item(1, shape('rectangle', TENNIS, { x: 0.19, y: 0.755, w: 0.24, h: 0.007 }, { in: anim('slide-right', 0.5), out: anim('fade', 0.4) }, S(5.8)), 0.2),
      item(2, text('Country  ·  World No. 1', { fontSize: 0.036, fontWeight: 500, color: '#e5e7eb', align: 'left', anchor: 'align', shadow: SHADOW }, { x: 0.07, y: 0.8, in: anim('rise', 0.5), out: anim('fade', 0.4) }, S(5.6)), 0.4)
    ]
  },
  {
    id: 'builtin-tennis-scoreboard',
    name: 'Tennis scoreboard',
    category: 'scoreboard',
    builtIn: true,
    items: [
      item(0, shape('ellipse', TENNIS, { x: 0.036, y: 0.833, w: 0.008, h: 0.0142 }, { in: FADE, out: FADE }, S(10))),
      item(1, text('Player A', { fontSize: 0.032, fontWeight: 700, uppercase: true, align: 'left', anchor: 'align' }, { x: 0.048, y: 0.833, in: FADE, out: FADE }, S(10))),
      item(2, text('Player B', { fontSize: 0.032, fontWeight: 700, uppercase: true, align: 'left', anchor: 'align' }, { x: 0.048, y: 0.887, in: FADE, out: FADE }, S(10))),
      item(3, text('6   4   2', { fontSize: 0.032, fontWeight: 700, fontFamily: 'Menlo', align: 'right', anchor: 'align', color: TENNIS }, { x: 0.3, y: 0.833, in: FADE, out: FADE }, S(10))),
      item(4, text('3   6   1', { fontSize: 0.032, fontWeight: 700, fontFamily: 'Menlo', align: 'right', anchor: 'align' }, { x: 0.3, y: 0.887, in: FADE, out: FADE }, S(10))),
      item(5, shape('rectangle', '#0b1220', { x: 0.17, y: 0.86, w: 0.29, h: 0.12 }, { radius: 0.12, opacity: 0.9, in: FADE, out: FADE }, S(10)))
    ]
  },
  {
    id: 'builtin-subtitle',
    name: 'Subtitle',
    category: 'subtitle',
    builtIn: true,
    items: [
      item(
        0,
        text(
          'Subtitle text that wraps onto a second line when it gets long',
          { fontSize: 0.05, fontWeight: 600, lineHeight: 1.25, wrapWidth: 0.8, background: { enabled: true, color: '#000000', opacity: 0.6, padding: 0.25, radius: 0.15 } },
          { x: 0.5, y: 0.88 },
          S(3)
        )
      )
    ]
  }
]


// ---------------------------------------------------------------------------
// Tennis title pack and caption styles (bundled fonts, see features/text/bundledFonts.ts)
// ---------------------------------------------------------------------------

const INK = '#0b1220'
const STROKE = (width: number, color = '#000000') => ({ enabled: true, color, width })
const HARD_SHADOW = { ...SHADOW, offsetX: 0.005, offsetY: 0.007, blur: 0.002, opacity: 0.85 }
const CAPTION_TEXT = 'Captions show the spoken words like this'

/** Caption-style text: wraps, sits low in the frame, words animate with `wordStyle`. */
function caption(props: Partial<TextProps>, y = 0.8): TextClip {
  return text(CAPTION_TEXT, { lineHeight: 1.15, wrapWidth: 0.7, ...props }, { x: 0.5, y }, S(3))
}

export const TENNIS_TEMPLATES: GraphicTemplate[] = [
  {
    id: 'builtin-tennis-match-title',
    name: 'Tennis: match title',
    category: 'title',
    builtIn: true,
    items: [
      item(0, text('Final', { fontFamily: 'Anton', fontSize: 0.16, fontWeight: 400, uppercase: true, letterSpacing: 0.03, shadow: HARD_SHADOW }, { x: 0.5, y: 0.43, in: anim('zoom-in', 0.5), out: anim('fade', 0.4) }, D)),
      item(1, shape('rectangle', TENNIS, { x: 0.5, y: 0.545, w: 0.22, h: 0.008 }, { in: anim('slide-right', 0.45), out: anim('fade', 0.4) }, S(4.8)), 0.2),
      item(2, text('Player A  vs  Player B', { fontFamily: 'Barlow Condensed', fontSize: 0.06, fontWeight: 700, italic: true, uppercase: true, letterSpacing: 0.04, shadow: SHADOW }, { x: 0.5, y: 0.615, in: anim('rise', 0.5), out: anim('fade', 0.4) }, S(4.6)), 0.4)
    ]
  },
  {
    id: 'builtin-tennis-highlights',
    name: 'Tennis: highlights title',
    category: 'title',
    builtIn: true,
    items: [
      item(0, text('Match highlights', { fontFamily: 'Kanit', fontSize: 0.1, fontWeight: 900, italic: true, uppercase: true, color: INK, background: { enabled: true, color: TENNIS, opacity: 1, padding: 0.3, radius: 0.12 } }, { x: 0.5, y: 0.47, rotation: -3, in: anim('pop', 0.45), out: anim('zoom-out', 0.3) }, D)),
      item(1, text('Round of 16  ·  Set 3', { fontFamily: 'Kanit', fontSize: 0.042, fontWeight: 600, uppercase: true, letterSpacing: 0.08, shadow: SHADOW }, { x: 0.5, y: 0.6, rotation: -3, in: anim('fade', 0.5), out: anim('fade', 0.3) }, S(4.6)), 0.35)
    ]
  },
  {
    id: 'builtin-tennis-point-of-match',
    name: 'Tennis: point of the match',
    category: 'title',
    builtIn: true,
    items: [
      item(0, text('Point of the match', { fontFamily: 'Racing Sans One', fontSize: 0.1, fontWeight: 400, uppercase: true, color: '#ffe14d', stroke: STROKE(0.12), shadow: HARD_SHADOW }, { x: 0.5, y: 0.5, rotation: -4, in: anim('pop', 0.4), out: anim('fade', 0.3) }, S(3.5)))
    ]
  },
  {
    id: 'builtin-tennis-final-score',
    name: 'Tennis: final score',
    category: 'scoreboard',
    builtIn: true,
    items: [
      item(0, text('Final score', { fontFamily: 'Teko', fontSize: 0.055, fontWeight: 600, uppercase: true, letterSpacing: 0.12, color: TENNIS }, { x: 0.5, y: 0.38, in: anim('fade', 0.4), out: anim('fade', 0.3) }, D)),
      item(1, text('6-4   3-6   7-5', { fontFamily: 'Teko', fontSize: 0.15, fontWeight: 700, letterSpacing: 0.02, shadow: SHADOW }, { x: 0.5, y: 0.5, in: anim('zoom-in', 0.45), out: anim('fade', 0.3) }, D), 0.15),
      item(2, text('Player A wins', { fontFamily: 'Barlow Condensed', fontSize: 0.045, fontWeight: 600, uppercase: true, letterSpacing: 0.06, color: '#e5e7eb' }, { x: 0.5, y: 0.625, in: anim('rise', 0.4), out: anim('fade', 0.3) }, S(4.6)), 0.4),
      item(3, shape('rectangle', INK, { x: 0.5, y: 0.5, w: 0.5, h: 0.4 }, { radius: 0.08, opacity: 0.82, in: FADE, out: FADE }, D))
    ]
  },
  {
    id: 'builtin-tennis-set-break',
    name: 'Tennis: set break',
    category: 'title',
    builtIn: true,
    items: [
      item(0, text('Set 2', { fontFamily: 'Russo One', fontSize: 0.12, fontWeight: 400, uppercase: true, color: INK }, { x: 0.5, y: 0.5, in: anim('pop', 0.4), out: anim('zoom-out', 0.3) }, S(3))),
      item(1, shape('ellipse', TENNIS, { x: 0.5, y: 0.5, w: 0.3, h: 0.5333 }, { in: anim('pop', 0.35), out: anim('zoom-out', 0.3) }, S(3)))
    ]
  },
  {
    id: 'builtin-tennis-player-card',
    name: 'Tennis: player card',
    category: 'lower-third',
    builtIn: true,
    items: [
      item(0, text('Player Name', { fontFamily: 'Barlow Condensed', fontSize: 0.07, fontWeight: 800, italic: true, uppercase: true, align: 'left', anchor: 'align' }, { x: 0.085, y: 0.785, in: anim('slide-right', 0.5), out: anim('fade', 0.3) }, S(6))),
      item(1, text('Seed 3  ·  Country', { fontFamily: 'Barlow Condensed', fontSize: 0.036, fontWeight: 600, uppercase: true, letterSpacing: 0.05, color: INK, align: 'left', anchor: 'align' }, { x: 0.085, y: 0.855, in: anim('slide-right', 0.6), out: anim('fade', 0.3) }, S(6))),
      item(2, shape('rectangle', TENNIS, { x: 0.2, y: 0.855, w: 0.27, h: 0.05 }, { in: anim('slide-right', 0.5), out: anim('fade', 0.3) }, S(6))),
      item(3, shape('rectangle', INK, { x: 0.2, y: 0.79, w: 0.27, h: 0.085 }, { opacity: 0.9, in: anim('slide-right', 0.45), out: anim('fade', 0.3) }, S(6)))
    ]
  },
  {
    id: 'builtin-tennis-stat',
    name: 'Tennis: stat line',
    category: 'lower-third',
    builtIn: true,
    items: [
      item(0, text('1st serve in', { fontFamily: 'Chakra Petch', fontSize: 0.034, fontWeight: 600, uppercase: true, letterSpacing: 0.06, color: '#cbd5e1', align: 'left', anchor: 'align' }, { x: 0.07, y: 0.12, in: FADE, out: FADE }, D)),
      item(1, text('72%', { fontFamily: 'Chakra Petch', fontSize: 0.07, fontWeight: 700, color: TENNIS, align: 'left', anchor: 'align' }, { x: 0.07, y: 0.185, in: anim('rise', 0.4), out: FADE }, D)),
      item(2, shape('rectangle', INK, { x: 0.135, y: 0.155, w: 0.16, h: 0.15 }, { radius: 0.1, opacity: 0.85, in: FADE, out: FADE }, D))
    ]
  },
  {
    id: 'builtin-caption-bold-pop',
    name: 'Caption: bold pop',
    category: 'subtitle',
    builtIn: true,
    items: [item(0, caption({ fontFamily: 'Montserrat', fontSize: 0.065, fontWeight: 900, uppercase: true, stroke: STROKE(0.16), shadow: HARD_SHADOW, wordStyle: { animation: 'pop', color: '#ffe14d', boxColor: '#ff2d3a', scale: 1.25 } }))]
  },
  {
    id: 'builtin-caption-karaoke',
    name: 'Caption: karaoke',
    category: 'subtitle',
    builtIn: true,
    items: [item(0, caption({ fontFamily: 'Poppins', fontSize: 0.06, fontWeight: 800, stroke: STROKE(0.12), wordStyle: { animation: 'karaoke', color: TENNIS, boxColor: '#000000', scale: 1 } }))]
  },
  {
    id: 'builtin-caption-box',
    name: 'Caption: highlight box',
    category: 'subtitle',
    builtIn: true,
    items: [item(0, caption({ fontFamily: 'Kanit', fontSize: 0.062, fontWeight: 800, italic: true, uppercase: true, shadow: SHADOW, wordStyle: { animation: 'box', color: INK, boxColor: TENNIS, scale: 1.08 } }))]
  },
  {
    id: 'builtin-caption-clean',
    name: 'Caption: clean',
    category: 'subtitle',
    builtIn: true,
    items: [item(0, caption({ fontFamily: 'Inter', fontSize: 0.05, fontWeight: 600, background: { enabled: true, color: '#000000', opacity: 0.55, padding: 0.3, radius: 0.2 }, wordStyle: { animation: 'highlight', color: '#ffe14d', boxColor: '#000000', scale: 1 } }), 0.86)]
  },
  {
    id: 'builtin-caption-comic',
    name: 'Caption: comic',
    category: 'subtitle',
    builtIn: true,
    items: [item(0, caption({ fontFamily: 'Luckiest Guy', fontSize: 0.07, fontWeight: 400, uppercase: true, color: '#ffffff', stroke: STROKE(0.18), shadow: HARD_SHADOW, wordStyle: { animation: 'bounce', color: '#4fd1ff', boxColor: '#000000', scale: 1.2 } }))]
  },
  {
    id: 'builtin-caption-one-word',
    name: 'Caption: one word',
    category: 'subtitle',
    builtIn: true,
    items: [item(0, caption({ fontFamily: 'Anton', fontSize: 0.12, fontWeight: 400, uppercase: true, stroke: STROKE(0.1), shadow: HARD_SHADOW, wordStyle: { animation: 'single', color: '#ffffff', boxColor: '#000000', scale: 1.15 } }, 0.7))]
  }
]

BUILT_IN_TEMPLATES.push(...TENNIS_TEMPLATES)
// TP-001: more original built-ins (titles, lower thirds, call-outs, end cards).
BUILT_IN_TEMPLATES.push(...EXTRA_TEMPLATES)

/** All templates for the library: built-ins first, then the user's own. */
export function allTemplates(user: readonly GraphicTemplate[]): GraphicTemplate[] {
  return [...BUILT_IN_TEMPLATES, ...user]
}

