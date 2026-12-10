/**
 * Text looks: one-click style presets (built-in and saved by the user), and the
 * pure geometry behind the richer fills drawn by the canvas text drawer
 * (gradient direction, stacked outlines, glow passes, bubble outlines).
 *
 * A "style" is the part of TextProps that changes how text LOOKS, never what it
 * says or where it sits: content, word timing, wrap width, anchoring and curve
 * are left alone when a style is applied (see STYLE_KEYS).
 */
import type { TextBubble, TextBubbleKind, TextExtrude, TextGlow, TextGradient, TextProps, TextStrokeLayer, TextTexture, WordStyle } from '../model/types'

/** TextProps fields a style preset may carry. */
export const STYLE_KEYS = [
  'fontFamily',
  'fontSize',
  'fontWeight',
  'italic',
  'underline',
  'color',
  'letterSpacing',
  'lineHeight',
  'stroke',
  'background',
  'shadow',
  'uppercase',
  'gradient',
  'extraStrokes',
  'glow',
  'bubble',
  'emphasisColor',
  'textCase',
  'extrude',
  'texture'
] as const satisfies readonly (keyof TextProps)[]

export type StyleKey = (typeof STYLE_KEYS)[number]
export type TextStyle = Partial<Pick<TextProps, StyleKey>>

/** Look fields every built-in preset resets (so presets don't inherit each other's extras). */
const LOOK_RESET: TextStyle = {
  italic: false,
  underline: false,
  uppercase: false,
  gradient: null,
  extraStrokes: [],
  glow: null,
  bubble: null,
  extrude: null,
  texture: null,
  stroke: { enabled: false, color: '#000000', width: 0.08 },
  background: { enabled: false, color: '#000000', opacity: 0.6, padding: 0.25, radius: 0.15 },
  shadow: { enabled: false, color: '#000000', opacity: 0.5, blur: 0.01, offsetX: 0, offsetY: 0.004 }
}

export interface TextStylePreset {
  id: string
  label: string
  style: TextStyle
}

const stroke = (color: string, width: number) => ({ enabled: true, color, width })
const shadow = (color: string, opacity: number, blur: number, offsetY = 0.004, offsetX = 0) => ({ enabled: true, color, opacity, blur, offsetX, offsetY })
const box = (color: string, opacity: number, padding = 0.3, radius = 0.2) => ({ enabled: true, color, opacity, padding, radius })
const extrude = (color: string, depth: number, angle: number): TextExtrude => ({ color, depth, angle })
const texture = (kind: TextTexture['kind'], colorA: string, colorB: string, scale: number): TextTexture => ({ kind, colorA, colorB, scale })
const preset = (id: string, label: string, style: TextStyle): TextStylePreset => ({ id, label, style: { ...LOOK_RESET, ...style } })

/** Built-in looks (original designs): colour + outline + shadow + box + glow combinations. */
export const TEXT_STYLE_PRESETS: TextStylePreset[] = [
  preset('clean-white', 'Clean', { color: '#FFFFFF', fontWeight: 600, shadow: shadow('#000000', 0.45, 0.008) }),
  preset('bold-outline', 'Bold outline', { color: '#FFFFFF', fontWeight: 800, stroke: stroke('#000000', 0.12) }),
  preset('yellow-punch', 'Punch', { color: '#FFD43B', fontWeight: 900, uppercase: true, stroke: stroke('#111111', 0.14), shadow: shadow('#000000', 0.6, 0.004, 0.012) }),
  preset('double-ring', 'Double ring', { color: '#FFFFFF', fontWeight: 900, stroke: stroke('#E11D48', 0.1), extraStrokes: [{ color: '#FFFFFF', width: 0.08 }] }),
  preset('triple-pop', 'Triple pop', { color: '#FDE047', fontWeight: 900, uppercase: true, stroke: stroke('#111827', 0.08), extraStrokes: [{ color: '#F472B6', width: 0.08 }, { color: '#111827', width: 0.06 }] }),
  preset('neon-cyan', 'Neon cyan', { color: '#E0FFFF', fontWeight: 700, glow: { color: '#22D3EE', radius: 0.35, strength: 0.9 } }),
  preset('neon-pink', 'Neon pink', { color: '#FFE4F2', fontWeight: 700, glow: { color: '#F472B6', radius: 0.4, strength: 1 } }),
  preset('sunset', 'Sunset', { fontWeight: 900, gradient: { colors: ['#F97316', '#EC4899'], angle: 0 }, shadow: shadow('#000000', 0.4, 0.01) }),
  preset('ocean', 'Ocean', { fontWeight: 800, gradient: { colors: ['#22D3EE', '#2563EB'], angle: 90 }, stroke: stroke('#FFFFFF', 0.06) }),
  preset('candy', 'Candy', { fontWeight: 900, gradient: { colors: ['#A78BFA', '#F472B6', '#FDE68A'], angle: 0 }, stroke: stroke('#1F2937', 0.1) }),
  preset('gold', 'Gold', { fontWeight: 800, gradient: { colors: ['#FEF3C7', '#D97706', '#FDE68A'], angle: 90 }, stroke: stroke('#78350F', 0.05), shadow: shadow('#000000', 0.5, 0.006, 0.008) }),
  preset('label-black', 'Black label', { color: '#FFFFFF', fontWeight: 700, background: box('#000000', 0.8, 0.3, 0.12) }),
  preset('label-white', 'White label', { color: '#111111', fontWeight: 700, background: box('#FFFFFF', 0.95, 0.3, 0.12) }),
  preset('pill-purple', 'Pill', { color: '#FFFFFF', fontWeight: 800, background: box('#7C3AED', 1, 0.35, 1) }),
  preset('marker', 'Marker', { color: '#111111', fontWeight: 800, background: box('#FDE047', 1, 0.18, 0.05) }),
  preset('soft-shadow', 'Soft shadow', { color: '#FFFFFF', fontWeight: 700, shadow: shadow('#000000', 0.8, 0.03, 0.01) }),
  preset('hard-shadow', 'Hard shadow', { color: '#FFFFFF', fontWeight: 900, uppercase: true, shadow: shadow('#2563EB', 1, 0, 0.012, 0.012) }),
  preset('retro', 'Retro', { color: '#FDE68A', fontWeight: 900, italic: true, stroke: stroke('#7C2D12', 0.1), shadow: shadow('#EA580C', 1, 0, 0.01, 0.01) }),
  preset('mint-glow', 'Mint glow', { color: '#FFFFFF', fontWeight: 800, stroke: stroke('#059669', 0.06), glow: { color: '#34D399', radius: 0.3, strength: 0.7 } }),
  preset('comic', 'Comic', { color: '#111111', fontWeight: 900, uppercase: true, bubble: { kind: 'speech', fill: '#FFFFFF', stroke: '#111111', strokeWidth: 0.06, padding: 0.45, tail: -0.4 } }),
  preset('idea', 'Idea', { color: '#1F2937', fontWeight: 700, bubble: { kind: 'thought', fill: '#F8FAFC', stroke: '#334155', strokeWidth: 0.05, padding: 0.5, tail: 0.4 } }),
  preset('boom', 'Boom', { color: '#FFFFFF', fontWeight: 900, uppercase: true, stroke: stroke('#7F1D1D', 0.08), bubble: { kind: 'shout', fill: '#F59E0B', stroke: '#7F1D1D', strokeWidth: 0.06, padding: 0.6, tail: 0 } }),
  // Word art (TX-020): extrusions and texture fills, original designs.
  preset('wa-block', 'Block 3D', { color: '#FFFFFF', fontWeight: 900, uppercase: true, stroke: stroke('#111827', 0.05), extrude: extrude('#1D4ED8', 0.18, 45) }),
  preset('wa-chrome', 'Chrome', { fontWeight: 900, texture: texture('metal', '#F8FAFC', '#64748B', 0.9), stroke: stroke('#0F172A', 0.06), shadow: shadow('#000000', 0.6, 0.006, 0.008) }),
  preset('wa-candy-stripe', 'Candy stripe', { fontWeight: 900, texture: texture('stripes', '#FFFFFF', '#EF4444', 0.22), stroke: stroke('#7F1D1D', 0.08) }),
  preset('wa-polka', 'Polka', { fontWeight: 900, texture: texture('dots', '#FDE047', '#EC4899', 0.3), stroke: stroke('#111827', 0.08) }),
  preset('wa-checker', 'Checkered', { fontWeight: 900, uppercase: true, texture: texture('checker', '#111111', '#F5F5F5', 0.24), stroke: stroke('#F5F5F5', 0.05) }),
  preset('wa-gold-3d', 'Gold block', { fontWeight: 900, texture: texture('metal', '#FEF3C7', '#B45309', 0.8), extrude: extrude('#78350F', 0.14, 60) }),
  preset('wa-neon-3d', 'Neon depth', { color: '#F0ABFC', fontWeight: 800, extrude: extrude('#6D28D9', 0.12, 30), glow: { color: '#E879F9', radius: 0.3, strength: 0.7 } }),
  preset('wa-comic-3d', 'Comic pop', { color: '#FDE047', fontWeight: 900, uppercase: true, italic: true, stroke: stroke('#111111', 0.1), extrude: extrude('#DC2626', 0.2, 50) }),
  preset('wa-grain', 'Grain', { fontWeight: 900, texture: texture('noise', '#E7E5E4', '#A8A29E', 0.5), shadow: shadow('#000000', 0.5, 0.01) }),
  preset('wa-ice', 'Ice', { fontWeight: 800, texture: texture('metal', '#FFFFFF', '#7DD3FC', 0.7), stroke: stroke('#0369A1', 0.05), glow: { color: '#BAE6FD', radius: 0.25, strength: 0.6 } }),
  preset('wa-lava', 'Lava', { fontWeight: 900, texture: texture('noise', '#F97316', '#B91C1C', 0.4), extrude: extrude('#450A0A', 0.1, 90) }),
  preset('wa-retro-3d', 'Retro block', { color: '#FB7185', fontWeight: 900, italic: true, stroke: stroke('#FFF7ED', 0.06), extrude: extrude('#0F766E', 0.22, 35) })
]

/** Copy only the style fields of `t` (deep-cloned), e.g. to save as a preset. */
export function extractTextStyle(t: TextProps): TextStyle {
  const out: Record<string, unknown> = {}
  for (const k of STYLE_KEYS) {
    const v = t[k]
    if (v !== undefined) out[k] = structuredClone(v)
  }
  return out as TextStyle
}

/** Merge a style into `t` in place: content, timing, wrap, anchor and curve are untouched. Unknown keys are ignored. */
export function applyTextStyle(t: TextProps, style: TextStyle): void {
  const src = style as Record<string, unknown>
  const dst = t as unknown as Record<string, unknown>
  for (const k of STYLE_KEYS) {
    if (!(k in src)) continue
    const v = src[k]
    if (v === undefined) continue
    if (!validStyleValue(k, v)) continue
    dst[k] = structuredClone(v)
  }
  // A style that sets the legacy caps flag without a case mode resets the case mode.
  if ('uppercase' in src && src.uppercase !== undefined && !('textCase' in src && src.textCase !== undefined)) delete dst.textCase
}

function isColor(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.length < 64
}

/** Guard against malformed saved presets (hand-edited or from older builds). */
function validStyleValue(k: StyleKey, v: unknown): boolean {
  switch (k) {
    case 'fontFamily':
      return typeof v === 'string' && v.length > 0
    case 'fontSize':
      return typeof v === 'number' && v > 0 && v <= 2
    case 'fontWeight':
    case 'letterSpacing':
    case 'lineHeight':
      return typeof v === 'number' && Number.isFinite(v)
    case 'italic':
    case 'underline':
    case 'uppercase':
      return typeof v === 'boolean'
    case 'color':
    case 'emphasisColor':
      return isColor(v)
    case 'stroke':
    case 'background':
    case 'shadow':
      return !!v && typeof v === 'object' && typeof (v as { enabled?: unknown }).enabled === 'boolean'
    case 'gradient':
      return v === null || (!!v && Array.isArray((v as TextGradient).colors) && (v as TextGradient).colors.length >= 2 && (v as TextGradient).colors.every(isColor))
    case 'extraStrokes':
      return Array.isArray(v) && v.every((s: TextStrokeLayer) => s && isColor(s.color) && typeof s.width === 'number')
    case 'glow':
      return v === null || (!!v && isColor((v as TextGlow).color) && typeof (v as TextGlow).radius === 'number')
    case 'bubble':
      return v === null || (!!v && BUBBLE_KINDS.some((b) => b.id === (v as TextBubble).kind))
    case 'textCase':
      return v === 'none' || v === 'upper' || v === 'lower' || v === 'title'
    case 'extrude':
      return v === null || (!!v && isColor((v as TextExtrude).color) && typeof (v as TextExtrude).depth === 'number' && Number.isFinite((v as TextExtrude).depth) && typeof (v as TextExtrude).angle === 'number')
    case 'texture':
      return v === null || (!!v && ['stripes', 'dots', 'checker', 'metal', 'noise'].includes((v as TextTexture).kind) && isColor((v as TextTexture).colorA) && isColor((v as TextTexture).colorB) && typeof (v as TextTexture).scale === 'number')
    default:
      return false
  }
}

// ---------------------------------------------------------------------------
// Saved caption styles (TP-013): a text look plus the animated word style
// ---------------------------------------------------------------------------

export interface SavedTextStyle {
  id: string
  name: string
  /** 'text': a plain text look. 'caption': look + word animation for captions. */
  kind: 'text' | 'caption'
  style: TextStyle
  wordStyle?: WordStyle
  createdAt: number
}

/** Validate / normalise one stored entry (null when unusable). */
export function normalizeSavedStyle(raw: unknown): SavedTextStyle | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Partial<SavedTextStyle>
  if (typeof r.id !== 'string' || !r.id || typeof r.name !== 'string' || !r.style || typeof r.style !== 'object') return null
  const style: TextProps = {} as TextProps
  applyTextStyle(style, r.style)
  const kind = r.kind === 'caption' ? 'caption' : 'text'
  const ws = r.wordStyle
  const wordStyle = ws && typeof ws === 'object' && typeof ws.animation === 'string' && isColor(ws.color) ? { animation: ws.animation, color: ws.color, boxColor: isColor(ws.boxColor) ? ws.boxColor : '#7C3AED', scale: typeof ws.scale === 'number' ? ws.scale : 1.2 } : undefined
  return { id: r.id, name: r.name.slice(0, 60) || 'Style', kind, style: extractTextStyle(style), ...(wordStyle ? { wordStyle } : {}), createdAt: typeof r.createdAt === 'number' ? r.createdAt : 0 }
}

// ---------------------------------------------------------------------------
// Geometry helpers (shared by the drawer; pure so they can be unit-tested)
// ---------------------------------------------------------------------------

/** Gradient line endpoints for a w×h box centred at the origin (canvas createLinearGradient arguments). */
export function gradientLine(angleDeg: number, w: number, h: number): [number, number, number, number] {
  const a = (angleDeg * Math.PI) / 180
  const dx = Math.cos(a)
  const dy = Math.sin(a)
  // Half the projection of the box on the direction, so the first and last colours touch the box corners.
  const half = (Math.abs(dx) * w + Math.abs(dy) * h) / 2
  return [-dx * half, -dy * half, dx * half, dy * half]
}

/** Evenly spaced gradient stops. */
export function gradientStops(g: TextGradient): { offset: number; color: string }[] {
  const n = g.colors.length
  return g.colors.map((color, i) => ({ offset: n === 1 ? 0 : i / (n - 1), color }))
}

/**
 * Outline passes in drawing order (outermost first), as total line widths
 * (fraction of the font size): the main stroke, then each extra outline wraps
 * the one inside it. Canvas strokes are centred on the glyph edge, so a ring of
 * thickness d outside a stroke of width w needs a line width of w + 2d.
 */
export function strokePasses(t: Pick<TextProps, 'stroke' | 'extraStrokes'>): { color: string; width: number }[] {
  const passes: { color: string; width: number }[] = []
  let w = t.stroke.enabled && t.stroke.width > 0 ? t.stroke.width : 0
  if (w > 0) passes.push({ color: t.stroke.color, width: w })
  for (const s of t.extraStrokes ?? []) {
    if (!(s.width > 0)) continue
    w += 2 * s.width
    passes.push({ color: s.color, width: w })
  }
  return passes.reverse()
}

/**
 * Glow passes, widest first: blur radius (px), alpha, and how far (px) the
 * glowing source shape spreads past the glyphs (so the halo starts outside
 * any outlines instead of hiding under them).
 */
export function glowPasses(g: TextGlow, px: number, outline = 0): { blur: number; alpha: number; spread: number }[] {
  const r = Math.max(0, g.radius) * px
  const s = Math.max(0, Math.min(1, g.strength))
  if (r <= 0 || s <= 0) return []
  const spread = outline + r * 0.25
  return [
    { blur: r * 2, alpha: s, spread },
    { blur: r, alpha: s, spread },
    { blur: r * 0.4, alpha: Math.min(1, s * 1.2), spread }
  ]
}

export const BUBBLE_KINDS: { id: TextBubbleKind; label: string }[] = [
  { id: 'speech', label: 'Speech' },
  { id: 'thought', label: 'Thought' },
  { id: 'shout', label: 'Shout' },
  { id: 'tag', label: 'Tag' },
  { id: 'frame', label: 'Frame' },
  { id: 'ribbon', label: 'Ribbon' }
]

export function defaultBubble(kind: TextBubbleKind = 'speech'): TextBubble {
  return { kind, fill: '#FFFFFF', stroke: '#111111', strokeWidth: 0.05, padding: 0.45, tail: -0.4 }
}

/** Bubble body size around a w×h text block (font size px): the body grows with the text. */
export function bubbleBody(b: TextBubble, w: number, h: number, px: number): { width: number; height: number } {
  const pad = Math.max(0, b.padding) * px
  let width = w + pad * 2
  let height = h + pad * 2
  if (b.kind === 'thought' || b.kind === 'shout') {
    // Round shapes need more room for the corners of the text block.
    width *= 1.25
    height *= 1.35
  }
  return { width, height }
}

/** Tail tip of a speech / thought bubble, relative to the body centre. */
export function bubbleTail(b: TextBubble, body: { width: number; height: number }, px: number): { baseX: number; tipX: number; tipY: number; baseHalf: number } {
  const t = Math.max(-1, Math.min(1, b.tail))
  const baseX = t * body.width * 0.3
  return { baseX, tipX: baseX + t * body.width * 0.15, tipY: body.height / 2 + px * 0.9, baseHalf: Math.min(px * 0.45, body.width * 0.12) }
}

/** Star-burst outline points for the 'shout' bubble (closed polygon, relative to the centre). */
export function burstPoints(width: number, height: number, spikes = 14): [number, number][] {
  const pts: [number, number][] = []
  for (let i = 0; i < spikes * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / spikes
    const r = i % 2 === 0 ? 1 : 0.8
    pts.push([(Math.cos(a) * r * width) / 2, (Math.sin(a) * r * height) / 2])
  }
  return pts
}

/** Extra room (canvas px each side) the look needs beyond the text box: outlines, glow and bubble. */
export function lookOverflow(t: TextProps, px: number, w: number, h: number): { x: number; y: number } {
  let x = 0
  let y = 0
  const strokes = strokePasses(t)
  if (strokes.length) x = y = (strokes[0].width * px) / 2
  if (t.glow) {
    const g = t.glow.radius * px
    x = Math.max(x, g)
    y = Math.max(y, g)
  }
  if (t.bubble) {
    const body = bubbleBody(t.bubble, w, h, px)
    const sw = t.bubble.strokeWidth * px
    x = Math.max(x, (body.width - w) / 2 + sw)
    y = Math.max(y, (body.height - h) / 2 + sw + (t.bubble.kind === 'speech' || t.bubble.kind === 'thought' ? px : 0))
  }
  return { x, y }
}

/** Keyword highlight colour when a caption has none set. */
export const DEFAULT_EMPHASIS_COLOR = '#FFD43B'
