/**
 * Canvas 2D drawing of text and shape layers, shared by the preview
 * compositor and the exporter (which renders frames with the same code).
 *
 * Contract with the compositor: before calling, the context's origin is at the
 * layer CENTER with the layer's position, rotation, flips, opacity, blend mode,
 * transition offsets and canvas scale already applied. The layer box is
 * L.box.width × L.box.height around the origin. These functions only draw the
 * layer's own content (fill, stroke, background box, shadow, reveal).
 */
import type { VisualLayer } from '@core/composition/resolve'
import { displayText, revealLines, type ArcGlyph, type TextBlockLayout } from '@core/text/layout'
import { runSegments, runStyleAt, styledProps, textRuns } from '@core/text/runs'
import { extrudeSteps, paintTextureTile, shadeColor, textureTileSize } from '@core/text/wordArt'
import { contentWords, wordLook, type WordAnimState, type WordLook } from '@core/text/words'
import { bubbleBody, bubbleTail, burstPoints, glowPasses, gradientLine, gradientStops, strokePasses, DEFAULT_EMPHASIS_COLOR } from '@core/text/textLook'
import { cursorState, glyphLook, type TextCharAnim } from '@core/text/charAnim'
import type { Shadow, TextRun, TextRunStyle } from '@core/model/types'
import { fontString, layoutTextCanvas } from '../preview/textLayout'

/** CSS color with extra alpha (supports #rgb, #rrggbb, #rrggbbaa; other formats pass through). */
export function withAlpha(color: string, alpha: number): string {
  const a = Math.max(0, Math.min(1, alpha))
  const m = /^#([0-9a-f]{3,8})$/i.exec(color.trim())
  if (!m) return color
  let hex = m[1]
  if (hex.length === 3) hex = [...hex].map((ch) => ch + ch).join('')
  if (hex.length !== 6 && hex.length !== 8) return color
  const r = parseInt(hex.slice(0, 2), 16)
  const g = parseInt(hex.slice(2, 4), 16)
  const b = parseInt(hex.slice(4, 6), 16)
  const base = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1
  return `rgba(${r}, ${g}, ${b}, ${+(base * a).toFixed(4)})`
}

function applyShadow(c: CanvasRenderingContext2D, s: Shadow, H: number): void {
  if (!s.enabled) return
  c.shadowColor = withAlpha(s.color, s.opacity)
  c.shadowBlur = s.blur * H
  c.shadowOffsetX = s.offsetX * H
  c.shadowOffsetY = s.offsetY * H
}

function clearShadow(c: CanvasRenderingContext2D): void {
  c.shadowColor = 'transparent'
  c.shadowBlur = 0
  c.shadowOffsetX = 0
  c.shadowOffsetY = 0
}

type TextP = NonNullable<VisualLayer['text']>

/** Set the context font for a style run (null = the clip's own style). */
function setRunFont(c: CanvasRenderingContext2D, t: TextP, px: number, style: TextRunStyle | null): void {
  const k = style?.scale ?? 1
  c.font = fontString(styledProps(t, style), px * k)
  c.letterSpacing = `${t.letterSpacing * px * k}px`
}

/** Center y of layout line `i`, from the top of the block. */
function lineCenter(layout: TextBlockLayout, i: number): number {
  return layout.lines[i]?.y ?? layout.lineHeightPx * (i + 0.5)
}

/** Width of [a, b) of the displayed text with style runs (restores the clip's font). */
function rangeWidth(c: CanvasRenderingContext2D, t: TextP, px: number, runs: readonly TextRun[], text: string, a: number, b: number): number {
  if (b <= a) return 0
  if (!runs.length) return c.measureText(text.slice(a, b)).width
  let w = 0
  for (const seg of runSegments(runs, a, b)) {
    setRunFont(c, t, px, seg.style)
    w += c.measureText(text.slice(seg.start, seg.end)).width
  }
  setRunFont(c, t, px, null)
  return w
}

/** Pass of the shared painter: soft glow, outline rings, then the fill. */
type PassMode = 'glow' | 'extrude' | 'stroke' | 'fill'

/**
 * Draw one item's text in the current pass. `color` overrides the fill (word
 * highlights); `at` is where the item sits in block space, so a gradient fill
 * stays fixed to the text block while items are translated.
 */
type DrawFn = (text: string, x: number, y: number, opts?: { color?: string | null; at?: readonly [number, number] }) => void

const tileCache = new Map<string, HTMLCanvasElement | OffscreenCanvas>()

/** The repeating tile of a texture fill at font size `px` (cached). */
function textureTile(tex: NonNullable<TextP['texture']>, px: number): HTMLCanvasElement | OffscreenCanvas | null {
  const size = textureTileSize(tex, px)
  const key = `${tex.kind}|${tex.colorA}|${tex.colorB}|${size}`
  const hit = tileCache.get(key)
  if (hit) return hit
  const cv: HTMLCanvasElement | OffscreenCanvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(size, size) : Object.assign(document.createElement('canvas'), { width: size, height: size })
  const g = cv.getContext('2d') as CanvasRenderingContext2D | null
  if (!g) return null
  paintTextureTile(g, tex, size)
  if (tileCache.size > 64) tileCache.clear()
  tileCache.set(key, cv)
  return cv
}

/** Device px per user-space px (shadow blur and filters ignore the transform). */
function deviceScale(c: CanvasRenderingContext2D): number {
  const m = c.getTransform()
  return Math.hypot(m.a, m.b) || 1
}

/**
 * The shared text painter: every drawing path (straight lines, curved glyphs,
 * animated words, per-letter animations) lays its items out and calls `run`,
 * which this function invokes once per pass so the glow, stacked outlines,
 * shadow, gradient fill and colour overrides look the same everywhere.
 */
function paintText(c: CanvasRenderingContext2D, t: TextP, px: number, H: number, block: { w: number; h: number }, run: (draw: DrawFn, mode: PassMode) => void): void {
  const ds = deviceScale(c)
  const tile = t.texture ? textureTile(t.texture, px) : null
  const baseFill = (at?: readonly [number, number]): string | CanvasGradient | CanvasPattern => {
    if (tile) {
      const pat = c.createPattern(tile, 'repeat')
      if (pat) {
        // Anchored to the block's top-left so the texture doesn't swim as items move.
        pat.setTransform(new DOMMatrix().translate(-block.w / 2 - (at?.[0] ?? 0), -block.h / 2 - (at?.[1] ?? 0)))
        return pat
      }
    }
    if (!t.gradient || t.gradient.colors.length < 2) return t.color
    const [x0, y0, x1, y1] = gradientLine(t.gradient.angle, block.w, block.h)
    const ox = at?.[0] ?? 0
    const oy = at?.[1] ?? 0
    const g = c.createLinearGradient(x0 - ox, y0 - oy, x1 - ox, y1 - oy)
    for (const s of gradientStops(t.gradient)) g.addColorStop(s.offset, s.color)
    return g
  }
  const strokes = strokePasses(t)
  // 1. Glow: the glyphs (spread past the outlines) in the glow colour with a zero-offset shadow, under everything else.
  if (t.glow) {
    for (const g of glowPasses(t.glow, px, strokes.length ? (strokes[0].width * px) / 2 : 0)) {
      c.save()
      clearShadow(c)
      c.shadowColor = withAlpha(t.glow.color, g.alpha)
      c.shadowBlur = g.blur * ds
      c.fillStyle = t.glow.color
      c.strokeStyle = t.glow.color
      c.lineWidth = g.spread * 2
      run((text, x, y) => {
        c.fillText(text, x, y)
        if (g.spread > 0) c.strokeText(text, x, y)
      }, 'glow')
      c.restore()
    }
  }
  // 1b. Extrusion (word art): copies of the glyphs (with their outline) stepped back, far to near.
  const steps = extrudeSteps(t.extrude, px)
  if (steps.length && t.extrude) {
    const outer = strokes.length ? strokes[0].width * px : 0
    c.save()
    applyShadow(c, t.shadow, H)
    steps.forEach((st, i) => {
      if (i === 1) clearShadow(c) // only the farthest copy casts the shadow
      const col = shadeColor(t.extrude!.color, st.shade)
      c.fillStyle = col
      c.strokeStyle = col
      c.lineWidth = outer
      run((text, x, y) => {
        c.fillText(text, x + st.dx, y + st.dy)
        if (outer > 0) c.strokeText(text, x + st.dx, y + st.dy)
      }, 'extrude')
    })
    c.restore()
  }
  // 2. Outlines, outermost first; the shadow follows the outermost outline (unless extruded).
  strokes.forEach((s, i) => {
    c.save()
    if (i === 0 && !steps.length) applyShadow(c, t.shadow, H)
    else clearShadow(c)
    c.lineWidth = s.width * px
    c.strokeStyle = s.color
    run((text, x, y) => c.strokeText(text, x, y), 'stroke')
    c.restore()
  })
  // 3. Fill (gets the shadow only when there is no outline).
  c.save()
  if (!strokes.length && !steps.length) applyShadow(c, t.shadow, H)
  else clearShadow(c)
  run((text, x, y, o) => {
    c.fillStyle = o?.color ?? baseFill(o?.at)
    c.fillText(text, x, y)
  }, 'fill')
  c.restore()
}

/** Word indices marked as keywords (emphasis), when the timing list lines up with the content. */
function emphasisWords(t: TextP): Set<number> | null {
  const words = t.words
  if (!words?.some((w) => w.emphasis)) return null
  if (words.length !== contentWords(t.content).length) return null
  const out = new Set<number>()
  words.forEach((w, i) => w.emphasis && out.add(i))
  return out
}

/** Speech bubble / frame behind the text block (grows with it). */
function drawBubble(c: CanvasRenderingContext2D, t: TextP, nw: number, nh: number, px: number): void {
  const b = t.bubble
  if (!b) return
  const body = bubbleBody(b, nw, nh, px)
  const w = body.width
  const h = body.height
  const sw = Math.max(0, b.strokeWidth * px)
  const path = () => {
    c.beginPath()
    switch (b.kind) {
      case 'speech': {
        c.roundRect(-w / 2, -h / 2, w, h, Math.min(h / 2, px * 0.7))
        const tail = bubbleTail(b, body, px)
        c.moveTo(tail.baseX - tail.baseHalf, h / 2 - 1)
        c.lineTo(tail.tipX, tail.tipY)
        c.lineTo(tail.baseX + tail.baseHalf, h / 2 - 1)
        c.closePath()
        break
      }
      case 'thought': {
        c.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2)
        const tail = bubbleTail(b, body, px)
        const r1 = px * 0.28
        const r2 = px * 0.16
        const x1 = tail.baseX + (tail.tipX - tail.baseX) * 0.45
        c.moveTo(x1 + r1, h / 2 + r1 * 0.9)
        c.arc(x1, h / 2 + r1 * 0.9, r1, 0, Math.PI * 2)
        c.moveTo(tail.tipX + r2, tail.tipY)
        c.arc(tail.tipX, tail.tipY, r2, 0, Math.PI * 2)
        break
      }
      case 'shout': {
        const pts = burstPoints(w * 1.08, h * 1.2)
        pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)))
        c.closePath()
        break
      }
      case 'tag': {
        const notch = Math.min(h / 2, px * 0.8)
        c.moveTo(-w / 2 - notch, 0)
        c.lineTo(-w / 2, -h / 2)
        c.lineTo(w / 2, -h / 2)
        c.lineTo(w / 2, h / 2)
        c.lineTo(-w / 2, h / 2)
        c.closePath()
        break
      }
      case 'ribbon': {
        const notch = Math.min(h / 2, px * 0.6)
        c.moveTo(-w / 2 - notch, -h / 2)
        c.lineTo(w / 2 + notch, -h / 2)
        c.lineTo(w / 2, 0)
        c.lineTo(w / 2 + notch, h / 2)
        c.lineTo(-w / 2 - notch, h / 2)
        c.lineTo(-w / 2, 0)
        c.closePath()
        break
      }
      default:
        c.rect(-w / 2, -h / 2, w, h)
    }
  }
  c.save()
  clearShadow(c)
  c.lineJoin = 'round'
  // Outline drawn at double width under the fill: one clean outer ring, no seam where the tail joins.
  if (sw > 0) {
    path()
    c.lineWidth = sw * 2
    c.strokeStyle = b.stroke
    c.stroke()
  }
  path()
  c.fillStyle = b.fill
  c.fill()
  if (b.kind === 'frame' && sw > 0) {
    // A second, thin inner border.
    const inset = sw * 2.2
    c.beginPath()
    c.rect(-w / 2 + inset, -h / 2 + inset, w - inset * 2, h - inset * 2)
    c.lineWidth = Math.max(1, sw * 0.5)
    c.stroke()
  }
  if (b.kind === 'tag') {
    const notch = Math.min(h / 2, px * 0.8)
    c.beginPath()
    c.arc(-w / 2 - notch * 0.35, 0, px * 0.09, 0, Math.PI * 2)
    c.fillStyle = sw > 0 ? b.stroke : '#000000'
    c.fill()
  }
  c.restore()
}

/** Draw a text layer (line breaks use the same layout the resolver measured with). */
export function drawTextLayer(c: CanvasRenderingContext2D, L: VisualLayer, H: number): void {
  const t = L.text
  if (!t) return
  const layout = layoutTextCanvas(t, L.textCanvasWidth ?? (H * 16) / 9, H)
  const { px } = layout
  const nw = Math.max(1, L.sourceWidth || layout.width)
  const nh = Math.max(1, L.sourceHeight || layout.height)
  c.save()
  // The box may be scaled by the transform; draw at natural size and scale the context.
  c.scale(L.box.width / nw, L.box.height / nh)
  const wordAnim = t.wordStyle && t.wordStyle.animation !== 'none' ? L.wordAnim : undefined
  if (wordAnim && t.wordStyle?.animation === 'single' && !layout.glyphs) {
    drawSingleWord(c, t, layout, wordAnim, H)
    c.restore()
    return
  }
  drawBubble(c, t, nw, nh, px)
  if (t.background.enabled && t.background.opacity > 0) {
    const pad = t.background.padding * px
    const w = nw + pad * 2
    const h = nh + pad * 2
    c.save()
    c.fillStyle = withAlpha(t.background.color, t.background.opacity)
    c.beginPath()
    c.roundRect(-w / 2, -h / 2, w, h, Math.max(0, Math.min(t.background.radius * px, w / 2, h / 2)))
    c.fill()
    c.restore()
  }
  c.font = fontString(t, px)
  c.letterSpacing = `${t.letterSpacing * px}px`
  c.textBaseline = 'middle'
  c.textAlign = t.align
  c.lineJoin = 'round'
  c.miterLimit = 2
  const emphasis = emphasisWords(t)
  if (layout.glyphs) {
    drawArcGlyphs(c, t, layout.glyphs, px, H, L.textReveal ?? 1, { w: nw, h: nh }, wordAnim, emphasis, !!layout.vertical)
    c.restore()
    return
  }
  if (wordAnim || emphasis) {
    drawAnimatedWords(c, t, layout, nw, nh, wordAnim, H, emphasis)
    c.restore()
    return
  }
  if (L.textCharAnim) {
    drawCharAnimated(c, t, layout, nw, nh, L.textCharAnim, H, L.time ?? 0)
    c.restore()
    return
  }
  const ax = t.align === 'left' ? -nw / 2 : t.align === 'right' ? nw / 2 : 0
  const lines = revealLines(layout, L.textReveal ?? 1)
  const lineY = (i: number) => -nh / 2 + lineCenter(layout, i)
  const runs = textRuns(t)
  if (runs.length) {
    drawRunLines(c, t, layout, lines, runs, nw, nh, H)
    c.restore()
    return
  }
  paintText(c, t, px, H, { w: nw, h: nh }, (draw, mode) => {
    lines.forEach((line, i) => {
      if (!line) return
      draw(line, ax, lineY(i))
      if (mode === 'fill' && t.underline) {
        const w = c.measureText(line).width
        const x0 = t.align === 'left' ? ax : t.align === 'right' ? ax - w : ax - w / 2
        c.fillRect(x0, lineY(i) + px * 0.42, w, Math.max(1, px * 0.06))
      }
    })
  })
  c.restore()
}

/** Straight text with style runs: every line drawn piece by piece in its run's font and colour. */
function drawRunLines(c: CanvasRenderingContext2D, t: TextP, layout: TextBlockLayout, shown: string[], runs: readonly TextRun[], nw: number, nh: number, H: number): void {
  const { px } = layout
  const text = displayText(t)
  c.textAlign = 'left'
  const lines = layout.lines.map((line, i) => {
    const l0 = line.start ?? 0
    const vis = shown[i]?.length ?? 0
    const x0 = t.align === 'left' ? -nw / 2 : t.align === 'right' ? nw / 2 - line.width : -line.width / 2
    let x = x0
    const pieces = runSegments(runs, l0, l0 + line.text.length).map((seg) => {
      const w = rangeWidth(c, t, px, runs, text, seg.start, seg.end)
      const piece = { text: text.slice(seg.start, Math.min(seg.end, l0 + vis)), x, w, style: seg.style }
      x += w
      return piece
    })
    return { y: -nh / 2 + lineCenter(layout, i), pieces }
  })
  paintText(c, t, px, H, { w: nw, h: nh }, (draw, mode) => {
    for (const line of lines) {
      for (const p of line.pieces) {
        if (!p.text) continue
        setRunFont(c, t, px, p.style)
        draw(p.text, p.x, line.y, { color: p.style?.color ?? null })
        if (mode === 'fill' && (p.style?.underline ?? t.underline)) {
          const k = p.style?.scale ?? 1
          const w = c.measureText(p.text).width
          c.fillRect(p.x, line.y + px * k * 0.42, w, Math.max(1, px * k * 0.06))
        }
      }
    }
    setRunFont(c, t, px, null)
  })
}

interface PlacedGlyph {
  ch: string
  /** Left edge of the glyph's advance, its advance width, and the line's centre y (block space). */
  x: number
  adv: number
  y: number
  word: number
  /** Style run of the glyph (null = the clip's style). */
  style: TextRunStyle | null
}

/** Straight layout split into glyphs (whitespace skipped), with their word index. */
function placeGlyphs(c: CanvasRenderingContext2D, t: TextP, layout: TextBlockLayout, nw: number, nh: number): { glyphs: PlacedGlyph[]; words: number } {
  const out: PlacedGlyph[] = []
  const runs = textRuns(t)
  const text = displayText(t)
  let word = -1
  layout.lines.forEach((line, li) => {
    const x0 = t.align === 'left' ? -nw / 2 : t.align === 'right' ? nw / 2 - line.width : -line.width / 2
    const y = -nh / 2 + lineCenter(layout, li)
    const l0 = line.start ?? 0
    const chars = [...line.text]
    let off = 0
    let prevW = 0
    let prevSpace = true
    for (const ch of chars) {
      off += ch.length
      const w = runs.length ? rangeWidth(c, t, layout.px, runs, text, l0, l0 + off) : c.measureText(line.text.slice(0, off)).width
      const space = ch.trim() === ''
      if (!space && prevSpace) word++
      prevSpace = space
      if (!space) out.push({ ch, x: x0 + prevW, adv: w - prevW, y, word: Math.max(0, word), style: runs.length ? runStyleAt(runs, l0 + off - ch.length) : null })
      prevW = w
    }
  })
  return { glyphs: out, words: Math.max(1, word + 1) }
}

/** Per-character / per-word In and Out animations (core/text/charAnim.ts decides each glyph's look). */
function drawCharAnimated(c: CanvasRenderingContext2D, t: TextP, layout: TextBlockLayout, nw: number, nh: number, anim: TextCharAnim, H: number, seconds: number): void {
  const { px } = layout
  const ls = t.letterSpacing * px
  const { glyphs, words } = placeGlyphs(c, t, layout, nw, nh)
  const looks = glyphs.map((g, i) => glyphLook(anim, i, glyphs.length, g.word, words))
  const ds = deviceScale(c)
  c.textAlign = 'center'
  paintText(c, t, px, H, { w: nw, h: nh }, (draw, mode) => {
    glyphs.forEach((g, i) => {
      const look = looks[i]
      if (!look.visible || look.alpha <= 0 || look.scale <= 0) return
      const cx = g.x + (g.adv - ls * (g.style?.scale ?? 1)) / 2
      const cy = g.y
      c.save()
      c.translate(cx + look.dx * px, cy + look.dy * px)
      if (look.rotation) c.rotate(look.rotation)
      if (look.scale !== 1) c.scale(look.scale, look.scale)
      if (look.alpha < 1) c.globalAlpha *= look.alpha
      if (look.blur > 0) c.filter = `blur(${(look.blur * px * ds).toFixed(2)}px)`
      if (g.style) setRunFont(c, t, px, g.style)
      const gls = ls * (g.style?.scale ?? 1)
      draw(look.char ?? g.ch, gls / 2, 0, { at: [cx, cy], color: g.style?.color ?? null })
      if (mode === 'fill' && (g.style?.underline ?? t.underline)) c.fillRect(-g.adv / 2, px * 0.42, g.adv, Math.max(1, px * 0.06))
      c.restore()
    })
  })
  const cursor = cursorState(anim, glyphs.length, seconds)
  if (cursor?.visible) {
    const last = cursor.after > 0 ? glyphs[cursor.after - 1] : undefined
    const first = layout.lines[0]
    const x = last ? last.x + last.adv : t.align === 'left' ? -nw / 2 : t.align === 'right' ? nw / 2 - (first?.width ?? 0) : -(first?.width ?? 0) / 2
    const y = last ? last.y : -nh / 2 + layout.lineHeightPx / 2
    c.save()
    clearShadow(c)
    c.fillStyle = t.gradient?.colors[t.gradient.colors.length - 1] ?? t.color
    c.fillRect(x + px * 0.04, y - px * 0.45, Math.max(1, px * 0.07), px * 0.9)
    c.restore()
  }
}

/** Curved text: each character placed and rotated on its arc (same passes as straight text). */
function drawArcGlyphs(c: CanvasRenderingContext2D, t: TextP, glyphs: ArcGlyph[], px: number, H: number, reveal: number, block: { w: number; h: number }, wordAnim?: WordAnimState, emphasis?: Set<number> | null, vertical = false): void {
  const shown = wordAnim ? glyphs.length : reveal >= 1 ? glyphs.length : Math.floor(Math.max(0, reveal) * glyphs.length)
  // Animated captions on a curve: each glyph takes its word's colour / visibility (no per-word scaling).
  const looks = new Map<ArcGlyph, WordLook>()
  if ((wordAnim && t.wordStyle) || emphasis) {
    let word = -1
    let prevSpace = true
    let prevLine = -1
    for (const g of glyphs) {
      const space = g.ch.trim() === ''
      if (!space && (prevSpace || g.line !== prevLine)) word++
      prevSpace = space
      prevLine = g.line
      if (!space) looks.set(g, withEmphasis(wordAnim && t.wordStyle ? wordLook(t.wordStyle, word, wordAnim) : PLAIN_LOOK, word, t, emphasis))
    }
  }
  const visible = glyphs.slice(0, shown).filter((g) => g.ch.trim() !== '' && (looks.get(g)?.visible ?? true))
  const runs = textRuns(t)
  c.letterSpacing = '0px' // advances already include letter spacing
  c.textAlign = 'center'
  paintText(c, t, px, H, block, (draw, mode) => {
    for (const g of visible) {
      c.save()
      c.translate(g.x, g.y)
      c.rotate(g.rotation)
      const look = looks.get(g)
      const style = runs.length && g.index !== undefined ? runStyleAt(runs, g.index) : null
      if (style) {
        setRunFont(c, t, px, style)
        c.letterSpacing = '0px'
      }
      draw(g.ch, 0, 0, { color: look?.color && look.colorFrac >= 0.5 ? look.color : (style?.color ?? null), at: [g.x, g.y] })
      if (mode === 'fill' && (style?.underline ?? t.underline) && !vertical) {
        const w = c.measureText(g.ch).width
        c.fillRect(-w / 2 - 0.5, px * 0.42, w + 1, Math.max(1, px * 0.06))
      }
      c.restore()
    }
  })
}

const PLAIN_LOOK: WordLook = { visible: true, color: null, colorFrac: 1, scale: 1, dy: 0, alpha: 1, box: null }

/** Keywords keep the highlight colour for the whole caption (unless the animation is colouring them already). */
function withEmphasis(look: WordLook, i: number, t: TextP, emphasis?: Set<number> | null): WordLook {
  if (!emphasis?.has(i) || (look.color && look.colorFrac >= 1)) return look
  if (look.color && look.colorFrac > 0) return look // karaoke word being said
  return { ...look, color: t.emphasisColor ?? DEFAULT_EMPHASIS_COLOR, colorFrac: 1 }
}

interface PlacedWord {
  text: string
  /** Left edge and width at natural size, line center y. */
  x: number
  w: number
  y: number
  look: WordLook
  style: TextRunStyle | null
}

/** Every word of the (straight) layout with its position, in content order. */
function placeWords(c: CanvasRenderingContext2D, t: TextP, layout: TextBlockLayout, nw: number, nh: number, state: WordAnimState | undefined, emphasis?: Set<number> | null): PlacedWord[] {
  const out: PlacedWord[] = []
  const runs = textRuns(t)
  const text = displayText(t)
  let index = 0
  layout.lines.forEach((line, li) => {
    const x0 = t.align === 'left' ? -nw / 2 : t.align === 'right' ? nw / 2 - line.width : -line.width / 2
    const y = -nh / 2 + lineCenter(layout, li)
    const l0 = line.start ?? 0
    const re = /\S+/g
    let m: RegExpExecArray | null
    while ((m = re.exec(line.text))) {
      // Prefix widths, so each word sits exactly where the whole line would draw it.
      const measure = (n: number) => (runs.length ? rangeWidth(c, t, layout.px, runs, text, l0, l0 + n) : c.measureText(line.text.slice(0, n)).width)
      const left = m.index ? measure(m.index) : 0
      const w = measure(m.index + m[0].length) - left
      const i = index++
      const base = state && t.wordStyle ? wordLook(t.wordStyle, i, state) : PLAIN_LOOK
      const style = runs.length ? runStyleAt(runs, l0 + m.index) : null
      // A run's colour is the word's resting colour (animations and keywords still win).
      const look = withEmphasis(base, i, t, emphasis)
      out.push({ text: m[0], x: x0 + left, w, y, look: style?.color && !look.color ? { ...look, color: style.color, colorFrac: 1 } : look, style })
    }
  })
  // A grown word pushes the rest of its line apart (centred on it) instead of covering its neighbours.
  for (const g of out) {
    if (g.look.scale <= 1) continue
    const extra = (g.look.scale - 1) * g.w * (g.look.box ? 1.3 : 1)
    for (const o of out) {
      if (o === g || o.y !== g.y) continue
      o.x += o.x < g.x ? -extra / 2 : extra / 2
    }
  }
  return out
}

/**
 * Animated caption (straight text): words drawn one by one so the spoken word
 * can change colour, grow, bounce, get a box or appear (core/text/words.ts
 * decides the look; this only draws it). Keywords keep their highlight colour.
 */
function drawAnimatedWords(c: CanvasRenderingContext2D, t: TextP, layout: TextBlockLayout, nw: number, nh: number, state: WordAnimState | undefined, H: number, emphasis?: Set<number> | null): void {
  const { px } = layout
  c.textAlign = 'left'
  const placed = placeWords(c, t, layout, nw, nh, state, emphasis).filter((w) => w.look.visible && w.look.alpha > 0)
  // Words that grow or get a box are drawn last, on top of their neighbours.
  const raised = (w: PlacedWord) => w.look.scale > 1 || !!w.look.box
  const each = (words: PlacedWord[], draw: (w: PlacedWord) => void) => {
    for (const w of words) {
      c.save()
      if (w.style) setRunFont(c, t, px, w.style)
      c.translate(w.x + w.w / 2, w.y + w.look.dy * px)
      if (w.look.scale !== 1) c.scale(w.look.scale, w.look.scale)
      if (w.look.alpha < 1) c.globalAlpha *= w.look.alpha
      draw(w)
      c.restore()
    }
  }
  const box = (w: PlacedWord) => {
    if (!w.look.box) return
    const padX = px * 0.18
    const padY = px * 0.1
    const bw = w.w + padX * 2
    const bh = layout.lineHeightPx * 0.92 + padY
    c.fillStyle = w.look.box
    c.beginPath()
    c.roundRect(-bw / 2, -bh / 2, bw, bh, Math.min(px * 0.22, bh / 2))
    c.fill()
  }
  const strokeAndFill = (words: PlacedWord[]) => {
    paintText(c, t, px, H, { w: nw, h: nh }, (draw, mode) => {
      each(words, (w) => {
        const at = [w.x + w.w / 2, w.y] as const
        if (mode !== 'fill') return draw(w.text, -w.w / 2, 0, { at })
        const { color, colorFrac } = w.look
        draw(w.text, -w.w / 2, 0, { color: color && colorFrac >= 1 ? color : null, at })
        if (color && colorFrac > 0 && colorFrac < 1) {
          // Karaoke: the said part of the word in the highlight colour.
          clearShadow(c)
          c.beginPath()
          c.rect(-w.w / 2 - px, -layout.lineHeightPx, w.w * colorFrac + px, layout.lineHeightPx * 2)
          c.clip()
          draw(w.text, -w.w / 2, 0, { color })
        }
      })
    })
  }
  strokeAndFill(placed.filter((w) => !raised(w)))
  const top = placed.filter(raised)
  if (top.length) {
    each(top, box)
    strokeAndFill(top)
  }
}

/** 'One word' captions: only the spoken word, centered in the caption box (with its own background). */
function drawSingleWord(c: CanvasRenderingContext2D, t: TextP, layout: TextBlockLayout, state: WordAnimState, H: number): void {
  const { px } = layout
  c.font = fontString(t, px)
  c.letterSpacing = `${t.letterSpacing * px}px`
  c.textBaseline = 'middle'
  c.textAlign = 'center'
  c.lineJoin = 'round'
  c.miterLimit = 2
  const all = layout.lines.flatMap((l) => l.text.split(/\s+/).filter(Boolean))
  const text = all[state.index]
  if (!text) return
  const look = withEmphasis(wordLook(t.wordStyle!, state.index, state), state.index, t, emphasisWords(t))
  if (!look.visible) return
  const w = c.measureText(text).width
  c.save()
  if (look.scale !== 1) c.scale(look.scale, look.scale)
  drawBubble(c, t, w, layout.lineHeightPx, px)
  if (t.background.enabled && t.background.opacity > 0) {
    const pad = t.background.padding * px
    const bw = w + pad * 2
    const bh = layout.lineHeightPx + pad * 2
    c.fillStyle = withAlpha(t.background.color, t.background.opacity)
    c.beginPath()
    c.roundRect(-bw / 2, -bh / 2, bw, bh, Math.max(0, Math.min(t.background.radius * px, bw / 2, bh / 2)))
    c.fill()
  }
  paintText(c, t, px, H, { w, h: layout.lineHeightPx }, (draw) => draw(text, 0, 0, { color: look.color && look.colorFrac >= 1 ? look.color : null }))
  c.restore()
}

function starPath(c: CanvasRenderingContext2D, w: number, h: number, points = 5, inner = 0.45): void {
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? 1 : inner
    const a = -Math.PI / 2 + (i * Math.PI) / points
    const x = (Math.cos(a) * r * w) / 2
    const y = (Math.sin(a) * r * h) / 2
    if (i === 0) c.moveTo(x, y)
    else c.lineTo(x, y)
  }
  c.closePath()
}

function arrowPath(c: CanvasRenderingContext2D, w: number, h: number): void {
  const x0 = -w / 2
  const x1 = w / 2
  const head = Math.min(w * 0.4, h * 1.1)
  const shaft = h * 0.18
  c.moveTo(x0, -shaft)
  c.lineTo(x1 - head, -shaft)
  c.lineTo(x1 - head, -h / 2)
  c.lineTo(x1, 0)
  c.lineTo(x1 - head, h / 2)
  c.lineTo(x1 - head, shaft)
  c.lineTo(x0, shaft)
  c.closePath()
}

/** Draw a shape layer filling its box. */
export function drawShapeLayer(c: CanvasRenderingContext2D, L: VisualLayer, H: number): void {
  const s = L.shape
  if (!s) return
  const w = L.box.width
  const h = L.box.height
  const x = -w / 2
  const y = -h / 2
  c.save()
  c.beginPath()
  switch (s.kind) {
    case 'ellipse':
      c.ellipse(0, 0, Math.abs(w) / 2, Math.abs(h) / 2, 0, 0, Math.PI * 2)
      break
    case 'triangle':
      c.moveTo(0, y)
      c.lineTo(x + w, y + h)
      c.lineTo(x, y + h)
      c.closePath()
      break
    case 'star':
      starPath(c, w, h)
      break
    case 'arrow':
      arrowPath(c, w, h)
      break
    case 'line': {
      // A line across the box's width; thickness = stroke width, or the box height if no stroke.
      const thickness = s.stroke.enabled ? Math.max(1, s.stroke.width * H) : Math.max(1, Math.abs(h))
      c.fillStyle = s.fill ?? s.stroke.color
      c.fillRect(x, -thickness / 2, w, thickness)
      c.restore()
      return
    }
    default:
      c.roundRect(x, y, w, h, Math.max(0, Math.min(s.cornerRadius * Math.min(Math.abs(w), Math.abs(h)), Math.abs(w) / 2, Math.abs(h) / 2)))
  }
  if (s.fill) {
    c.fillStyle = s.fill
    c.fill()
  }
  if (s.stroke.enabled && s.stroke.width > 0) {
    c.lineWidth = s.stroke.width * H
    c.strokeStyle = s.stroke.color
    c.lineJoin = 'round'
    c.stroke()
  }
  c.restore()
}
