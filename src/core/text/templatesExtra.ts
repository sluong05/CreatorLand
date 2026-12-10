/**
 * TP-001: more built-in text & graphic templates (original designs): titles,
 * lower thirds, call-outs, end cards and social captions. Appended to
 * BUILT_IN_TEMPLATES by templates.ts. Same building blocks as the first set:
 * text and shape clips with timing offsets, rows and In/Out animations; some
 * use the newer looks (style runs, word art, glow, bubbles).
 */
import { createShapeClip, createTextClip } from '../model/factories'
import { secondsToUs, type Micros } from '../model/time'
import type { ClipAnimation, ShapeClip, ShapeKind, TextClip, TextProps, Transform } from '../model/types'
import type { GraphicTemplate, TemplateCategory, TemplateItem } from './templates'

const S = secondsToUs
const anim = (preset: ClipAnimation['preset'], seconds: number): ClipAnimation => ({ preset, duration: S(seconds) })

interface At {
  x: number
  y: number
  rotation?: number
  in?: ClipAnimation | null
  out?: ClipAnimation | null
  opacity?: number
  loop?: ClipAnimation | null
}

function text(content: string, props: Partial<TextProps>, at: At, duration: Micros): TextClip {
  const c = createTextClip({ trackId: '', start: 0 }, { content, ...props }, duration)
  c.id = 'tpl'
  c.name = content.slice(0, 40)
  c.visual.transform = { ...c.visual.transform, x: at.x, y: at.y, rotation: at.rotation ?? 0 }
  c.visual.animationIn = at.in ?? null
  c.visual.animationOut = at.out ?? null
  if (at.loop) c.visual.animationLoop = at.loop
  if (at.opacity !== undefined) c.visual.opacity = at.opacity
  return c
}

function shape(kind: ShapeKind, fill: string | null, box: { x: number; y: number; w: number; h: number }, at: Omit<At, 'x' | 'y'> & { radius?: number; stroke?: { color: string; width: number } }, duration: Micros): ShapeClip {
  const c = createShapeClip({ trackId: '', start: 0 }, kind, duration)
  c.id = 'tpl'
  const tr: Transform = { ...c.visual.transform, x: box.x, y: box.y, scaleX: box.w, scaleY: box.h, rotation: at.rotation ?? 0 }
  c.visual.transform = tr
  c.shape = { ...c.shape, fill, cornerRadius: at.radius ?? 0, ...(at.stroke ? { stroke: { enabled: true, color: at.stroke.color, width: at.stroke.width } } : {}) }
  c.visual.animationIn = at.in ?? null
  c.visual.animationOut = at.out ?? null
  if (at.loop) c.visual.animationLoop = at.loop
  if (at.opacity !== undefined) c.visual.opacity = at.opacity
  return c
}

const item = (row: number, clip: TextClip | ShapeClip, offsetSeconds = 0): TemplateItem => ({ row, offset: S(offsetSeconds), clip })
const tpl = (id: string, name: string, category: TemplateCategory, items: TemplateItem[]): GraphicTemplate => ({ id: `builtin-${id}`, name, category, builtIn: true, items })

const D = S(5)
const FADE = anim('fade', 0.3)
const SHADOW = { enabled: true, color: '#000000', opacity: 0.7, blur: 0.012, offsetX: 0.003, offsetY: 0.004 }
const STROKE = (color: string, width: number) => ({ enabled: true, color, width })
const BOX = (color: string, opacity = 1, padding = 0.3, radius = 0.2) => ({ enabled: true, color, opacity, padding, radius })

export const EXTRA_TEMPLATES: GraphicTemplate[] = [
  // ---- Titles ----------------------------------------------------------------
  tpl('title-split-colour', 'Two-tone title', 'title', [
    item(0, text('MATCH DAY', { fontSize: 0.12, fontWeight: 900, letterSpacing: 0.05, shadow: SHADOW, runs: [{ start: 6, end: 9, color: '#c6f432' }] }, { x: 0.5, y: 0.47, in: anim('chars-rise', 0.7), out: anim('fade', 0.4) }, D))
  ]),
  tpl('title-block-3d', 'Block 3D title', 'title', [
    item(0, text('LEVEL UP', { fontSize: 0.13, fontWeight: 900, color: '#ffffff', stroke: STROKE('#111827', 0.05), extrude: { color: '#1d4ed8', depth: 0.18, angle: 45 } }, { x: 0.5, y: 0.47, in: anim('pop', 0.5), out: anim('zoom-out', 0.35) }, D))
  ]),
  tpl('title-neon', 'Neon sign', 'title', [
    item(0, text('OPEN LATE', { fontSize: 0.11, fontWeight: 700, color: '#fdf4ff', glow: { color: '#e879f9', radius: 0.4, strength: 1 } }, { x: 0.5, y: 0.48, in: anim('fade', 0.6), out: anim('fade', 0.4), loop: anim('flicker', 2) }, D))
  ]),
  tpl('title-cinematic', 'Cinematic', 'title', [
    item(0, shape('rectangle', '#000000', { x: 0.5, y: 0.06, w: 1, h: 0.12 }, { in: anim('slide-down', 0.6), out: anim('fade', 0.4) }, D)),
    item(1, shape('rectangle', '#000000', { x: 0.5, y: 0.94, w: 1, h: 0.12 }, { in: anim('slide-up', 0.6), out: anim('fade', 0.4) }, D)),
    item(2, text('THE LONG ROAD HOME', { fontSize: 0.06, fontWeight: 300, letterSpacing: 0.35, color: '#f1f5f9' }, { x: 0.5, y: 0.5, in: anim('chars-fade', 1.2), out: anim('fade', 0.5) }, S(4.6)), 0.4)
  ]),
  tpl('title-chapter', 'Chapter card', 'title', [
    item(0, text('CHAPTER 2', { fontSize: 0.035, fontWeight: 700, letterSpacing: 0.3, color: '#94a3b8' }, { x: 0.5, y: 0.42, in: anim('fade', 0.5), out: FADE }, D)),
    item(1, text('The Comeback', { fontSize: 0.1, fontWeight: 800, italic: true }, { x: 0.5, y: 0.52, in: anim('rise', 0.6), out: FADE }, S(4.7)), 0.3),
    item(2, shape('rectangle', '#f59e0b', { x: 0.5, y: 0.61, w: 0.08, h: 0.006 }, { in: anim('zoom-in', 0.5), out: FADE }, S(4.5)), 0.5)
  ]),
  tpl('title-stamp', 'Stamp', 'title', [
    item(0, text('APPROVED', { fontSize: 0.09, fontWeight: 900, color: '#dc2626', letterSpacing: 0.08, bubble: { kind: 'frame', fill: 'rgba(0,0,0,0)', stroke: '#dc2626', strokeWidth: 0.08, padding: 0.35, tail: 0 } }, { x: 0.5, y: 0.5, rotation: -12, in: anim('zoom-out', 0.35), out: FADE }, S(3)))
  ]),
  tpl('title-countdown', 'Countdown 3-2-1', 'title', [
    item(0, text('3', { fontSize: 0.3, fontWeight: 900, stroke: STROKE('#000000', 0.06) }, { x: 0.5, y: 0.5, in: anim('pop', 0.3), out: anim('fade', 0.2) }, S(1))),
    item(0, text('2', { fontSize: 0.3, fontWeight: 900, stroke: STROKE('#000000', 0.06) }, { x: 0.5, y: 0.5, in: anim('pop', 0.3), out: anim('fade', 0.2) }, S(1)), 1),
    item(0, text('1', { fontSize: 0.3, fontWeight: 900, stroke: STROKE('#000000', 0.06) }, { x: 0.5, y: 0.5, in: anim('pop', 0.3), out: anim('fade', 0.2) }, S(1)), 2),
    item(0, text('GO!', { fontSize: 0.25, fontWeight: 900, color: '#22c55e', stroke: STROKE('#000000', 0.06) }, { x: 0.5, y: 0.5, in: anim('pop', 0.3), out: anim('zoom-in', 0.3) }, S(1)), 3)
  ]),
  // ---- Lower thirds -------------------------------------------------------------
  tpl('lt-pill', 'Pill name tag', 'lower-third', [
    item(0, text('Alex Rivera', { fontSize: 0.042, fontWeight: 700, color: '#ffffff', background: BOX('#7c3aed', 1, 0.45, 1), align: 'left', anchor: 'align' }, { x: 0.07, y: 0.82, in: anim('slide-right', 0.45), out: FADE }, D)),
    item(1, text('Coach', { fontSize: 0.028, fontWeight: 600, color: '#e9d5ff', align: 'left', anchor: 'align' }, { x: 0.075, y: 0.885, in: anim('fade', 0.6), out: FADE }, S(4.7)), 0.3)
  ]),
  tpl('lt-underline', 'Underline name', 'lower-third', [
    item(0, text('Jordan Lee', { fontSize: 0.05, fontWeight: 800, align: 'left', anchor: 'align', shadow: SHADOW }, { x: 0.07, y: 0.8, in: anim('chars-rise', 0.6), out: FADE }, D)),
    item(1, shape('rectangle', '#f43f5e', { x: 0.16, y: 0.845, w: 0.18, h: 0.006 }, { in: anim('slide-right', 0.5), out: FADE }, S(4.8)), 0.2),
    item(2, text('Product designer', { fontSize: 0.03, fontWeight: 500, color: '#e2e8f0', align: 'left', anchor: 'align', shadow: SHADOW }, { x: 0.07, y: 0.885, in: anim('fade', 0.5), out: FADE }, S(4.6)), 0.4)
  ]),
  tpl('lt-location', 'Location tag', 'lower-third', [
    item(0, shape('ellipse', '#ef4444', { x: 0.075, y: 0.85, w: 0.018, h: 0.032 }, { in: anim('pop', 0.4), out: FADE }, D)),
    item(1, text('Lisbon, Portugal', { fontSize: 0.036, fontWeight: 700, align: 'left', anchor: 'align', shadow: SHADOW }, { x: 0.095, y: 0.85, in: anim('words-slide', 0.6), out: FADE }, D), 0.1)
  ]),
  tpl('lt-boxed-two-line', 'Boxed two-line', 'lower-third', [
    item(0, text('Breaking news', { fontSize: 0.034, fontWeight: 800, color: '#111827', background: BOX('#facc15', 1, 0.3, 0.05), align: 'left', anchor: 'align', textCase: 'upper' }, { x: 0.06, y: 0.79, in: anim('slide-right', 0.4), out: FADE }, D)),
    item(1, text('Local team wins the final in straight sets', { fontSize: 0.036, fontWeight: 600, background: BOX('#111827', 0.92, 0.3, 0.05), align: 'left', anchor: 'align' }, { x: 0.06, y: 0.86, in: anim('slide-right', 0.5), out: FADE }, D), 0.15)
  ]),
  tpl('lt-social-handle', 'Social handle', 'lower-third', [
    item(0, shape('rectangle', '#0f172a', { x: 0.2, y: 0.86, w: 0.28, h: 0.08 }, { radius: 0.5, opacity: 0.85, in: anim('zoom-in', 0.35), out: FADE }, D)),
    item(1, text('@yourchannel', { fontSize: 0.036, fontWeight: 700, color: '#ffffff', runs: [{ start: 0, end: 1, color: '#38bdf8' }] }, { x: 0.2, y: 0.86, in: anim('fade', 0.5), out: FADE }, S(4.8)), 0.2)
  ]),
  // ---- Call-outs ------------------------------------------------------------------
  tpl('callout-speech', 'Speech bubble', 'callout', [
    item(0, text('Did you see that?!', { fontSize: 0.05, fontWeight: 800, color: '#111111', bubble: { kind: 'speech', fill: '#ffffff', stroke: '#111111', strokeWidth: 0.06, padding: 0.45, tail: -0.4 } }, { x: 0.62, y: 0.3, in: anim('pop', 0.35), out: FADE }, S(3)))
  ]),
  tpl('callout-thought', 'Thought bubble', 'callout', [
    item(0, text('hmm…', { fontSize: 0.05, fontWeight: 600, color: '#1f2937', bubble: { kind: 'thought', fill: '#f8fafc', stroke: '#334155', strokeWidth: 0.05, padding: 0.55, tail: 0.4 } }, { x: 0.35, y: 0.28, in: anim('pop', 0.4), out: FADE, loop: anim('float', 2.5) }, S(3)))
  ]),
  tpl('callout-arrow', 'Arrow pointer', 'callout', [
    item(0, text('Look here', { fontSize: 0.045, fontWeight: 800, color: '#facc15', stroke: STROKE('#000000', 0.1) }, { x: 0.3, y: 0.3, in: anim('rise', 0.4), out: FADE }, S(3))),
    item(1, shape('arrow', '#facc15', { x: 0.42, y: 0.4, w: 0.14, h: 0.06 }, { rotation: 35, in: anim('slide-right', 0.4), out: FADE, loop: anim('wiggle', 1) }, S(3)), 0.1)
  ]),
  tpl('callout-circle', 'Circle highlight', 'callout', [
    item(0, shape('ellipse', null, { x: 0.5, y: 0.5, w: 0.2, h: 0.32 }, { stroke: { color: '#ef4444', width: 0.008 }, in: anim('zoom-out', 0.35), out: FADE, loop: anim('pulse', 1.2) }, S(3)))
  ]),
  tpl('callout-boom', 'Boom burst', 'callout', [
    item(0, text('BOOM!', { fontSize: 0.09, fontWeight: 900, color: '#ffffff', stroke: STROKE('#7f1d1d', 0.08), bubble: { kind: 'shout', fill: '#f59e0b', stroke: '#7f1d1d', strokeWidth: 0.06, padding: 0.6, tail: 0 } }, { x: 0.5, y: 0.45, rotation: -8, in: anim('pop', 0.3), out: anim('zoom-in', 0.25) }, S(2)))
  ]),
  tpl('callout-price', 'Price tag', 'callout', [
    item(0, text('$19.99', { fontSize: 0.06, fontWeight: 900, color: '#111827', bubble: { kind: 'tag', fill: '#fde047', stroke: '#111827', strokeWidth: 0.04, padding: 0.35, tail: 0 } }, { x: 0.7, y: 0.6, rotation: -6, in: anim('slide-left', 0.4), out: FADE, loop: anim('swing', 2) }, S(4)))
  ]),
  // ---- End cards --------------------------------------------------------------------
  tpl('end-subscribe', 'Subscribe end card', 'end-card', [
    item(0, text('Thanks for watching', { fontSize: 0.07, fontWeight: 800, shadow: SHADOW }, { x: 0.5, y: 0.3, in: anim('rise', 0.5), out: FADE }, S(8))),
    item(1, text('SUBSCRIBE', { fontSize: 0.045, fontWeight: 900, letterSpacing: 0.08, background: BOX('#dc2626', 1, 0.5, 0.3) }, { x: 0.5, y: 0.45, in: anim('pop', 0.45), out: FADE, loop: anim('heartbeat', 1.6) }, S(7.6)), 0.4),
    item(4, shape('rectangle', '#ffffff', { x: 0.3, y: 0.72, w: 0.3, h: 0.3 }, { radius: 0.06, opacity: 0.15, in: anim('fade', 0.6), out: FADE }, S(7.2)), 0.8),
    item(5, shape('rectangle', '#ffffff', { x: 0.7, y: 0.72, w: 0.3, h: 0.3 }, { radius: 0.06, opacity: 0.15, in: anim('fade', 0.6), out: FADE }, S(7.2)), 0.8),
    item(2, text('Next video', { fontSize: 0.03, fontWeight: 600, color: '#e2e8f0' }, { x: 0.3, y: 0.89, in: anim('fade', 0.6), out: FADE }, S(7.2)), 0.8),
    item(3, text('Best of', { fontSize: 0.03, fontWeight: 600, color: '#e2e8f0' }, { x: 0.7, y: 0.89, in: anim('fade', 0.6), out: FADE }, S(7.2)), 0.8)
  ]),
  tpl('end-follow', 'Follow for more', 'end-card', [
    item(0, text('Follow for more', { fontSize: 0.075, fontWeight: 900, texture: { kind: 'metal', colorA: '#ffffff', colorB: '#a5b4fc', scale: 0.8 }, stroke: STROKE('#1e1b4b', 0.06) }, { x: 0.5, y: 0.45, in: anim('chars-pop', 0.8), out: FADE }, S(4))),
    item(1, text('@yourchannel', { fontSize: 0.04, fontWeight: 700, color: '#c7d2fe' }, { x: 0.5, y: 0.57, in: anim('fade', 0.6), out: FADE }, S(3.6)), 0.4)
  ]),
  tpl('end-credits', 'Credits', 'end-card', [
    item(0, text('Directed by\nYour Name\n\nMusic\nArtist Name\n\nThanks to\nEveryone who watched', { fontSize: 0.04, fontWeight: 500, lineHeight: 1.4, color: '#e5e7eb', runs: [{ start: 12, end: 21, fontWeight: 800, color: '#ffffff' }, { start: 29, end: 40, fontWeight: 800, color: '#ffffff' }, { start: 52, end: 72, fontWeight: 800, color: '#ffffff' }] }, { x: 0.5, y: 0.5, in: anim('slide-up', 1), out: anim('fade', 0.6) }, S(8)))
  ]),
  tpl('end-the-end', 'The end', 'end-card', [
    item(0, text('The End', { fontSize: 0.1, fontWeight: 400, italic: true, letterSpacing: 0.06, textCase: 'title' }, { x: 0.5, y: 0.5, in: anim('chars-blur', 1.2), out: anim('fade', 0.8) }, S(4)))
  ]),
  // ---- Social / captions -----------------------------------------------------------
  tpl('social-hook', 'Hook caption', 'subtitle', [
    item(0, text('Wait for it…', { fontSize: 0.065, fontWeight: 900, color: '#ffffff', stroke: STROKE('#000000', 0.12), textCase: 'upper' }, { x: 0.5, y: 0.2, in: anim('pop', 0.35), out: FADE }, S(3)))
  ]),
  tpl('social-vertical-tag', 'Vertical side tag', 'subtitle', [
    item(0, text('HIGHLIGHTS', { fontSize: 0.045, fontWeight: 900, letterSpacing: 0.1, direction: 'vertical', color: '#c6f432', shadow: SHADOW }, { x: 0.06, y: 0.5, in: anim('slide-right', 0.5), out: FADE }, D))
  ])
]
