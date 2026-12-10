/**
 * Word art: procedural text effects layered on the regular text look
 * (TextProps.extrude and TextProps.texture), plus the original word-art
 * presets offered in the text panel.
 *
 * - Extrude: a pseudo-3D block under the glyphs, drawn as copies of the glyphs
 *   stepped back along an angle (far to near), each step slightly darker.
 * - Texture: the glyph fill is a repeating two-colour tile (stripes, dots,
 *   checker, brushed metal, grain) instead of a flat colour.
 *
 * The geometry and tiles are pure (painted through a minimal 2D-context shape),
 * so the canvas drawer used by both preview and export paints them the same.
 */
import type { TextExtrude, TextTexture, TextTextureKind } from '../model/types'
import { TEXT_STYLE_PRESETS, type TextStylePreset } from './textLook'

export const TEXTURE_KINDS: { id: TextTextureKind; label: string }[] = [
  { id: 'stripes', label: 'Stripes' },
  { id: 'dots', label: 'Dots' },
  { id: 'checker', label: 'Checker' },
  { id: 'metal', label: 'Metal' },
  { id: 'noise', label: 'Grain' }
]

export const MAX_EXTRUDE_STEPS = 48

/** One copy of the glyphs in the extrusion: offset in px and a 0..1 darkening (far = darker). */
export interface ExtrudeStep {
  dx: number
  dy: number
  shade: number
}

/** The copies to draw, farthest first (the glyphs themselves sit at offset 0, not included). */
export function extrudeSteps(e: TextExtrude | null | undefined, px: number): ExtrudeStep[] {
  if (!e || !(e.depth > 0) || !(px > 0)) return []
  const depth = Math.min(1, e.depth) * px
  const n = Math.max(1, Math.min(MAX_EXTRUDE_STEPS, Math.ceil(depth / Math.max(1, px * 0.015))))
  const a = ((Number.isFinite(e.angle) ? e.angle : 45) * Math.PI) / 180
  const out: ExtrudeStep[] = []
  for (let i = n; i >= 1; i--) {
    const d = (depth * i) / n
    out.push({ dx: Math.cos(a) * d, dy: Math.sin(a) * d, shade: n > 1 ? (0.35 * (i - 1)) / (n - 1) : 0 })
  }
  return out
}

/** `#rrggbb` darkened by `amount` (0..1); other colour formats pass through. */
export function shadeColor(color: string, amount: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color.trim())
  if (!m || amount <= 0) return color
  const k = 1 - Math.max(0, Math.min(1, amount))
  const v = parseInt(m[1], 16)
  const ch = (s: number) => Math.round(((v >> s) & 255) * k)
  return `#${[ch(16), ch(8), ch(0)].map((x) => x.toString(16).padStart(2, '0')).join('')}`
}

/** The subset of CanvasRenderingContext2D a texture tile needs. */
export interface TileContext {
  fillStyle: unknown
  fillRect(x: number, y: number, w: number, h: number): void
  beginPath(): void
  arc(x: number, y: number, r: number, a0: number, a1: number): void
  fill(): void
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): { addColorStop(o: number, c: string): void }
}

/** Tile size in px for a texture at font size `px` (at least 2). */
export function textureTileSize(t: TextTexture, px: number): number {
  const s = Number.isFinite(t.scale) && t.scale > 0 ? t.scale : 0.2
  return Math.max(2, Math.min(1024, Math.round(s * px)))
}

/** Small deterministic PRNG (grain looks the same in preview and export). */
function mulberry(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Paint one `size`×`size` tile of the texture. */
export function paintTextureTile(c: TileContext, t: TextTexture, size: number): void {
  c.fillStyle = t.colorA
  c.fillRect(0, 0, size, size)
  c.fillStyle = t.colorB
  const h = size / 2
  switch (t.kind) {
    case 'stripes':
      // Horizontal bands: the second colour on the lower half of each tile.
      c.fillRect(0, h, size, size - h)
      break
    case 'dots':
      c.beginPath()
      c.arc(h, h, size * 0.28, 0, Math.PI * 2)
      c.fill()
      break
    case 'checker':
      c.fillRect(0, 0, h, h)
      c.fillRect(h, h, size - h, size - h)
      break
    case 'metal': {
      // Light-dark-light sheen across the tile (tiles repeat vertically).
      const g = c.createLinearGradient(0, 0, 0, size)
      g.addColorStop(0, t.colorA)
      g.addColorStop(0.5, t.colorB)
      g.addColorStop(1, t.colorA)
      c.fillStyle = g
      c.fillRect(0, 0, size, size)
      break
    }
    case 'noise': {
      const rnd = mulberry(size * 7919 + 17)
      const cell = Math.max(1, Math.round(size / 8))
      for (let y = 0; y < size; y += cell) for (let x = 0; x < size; x += cell) if (rnd() < 0.5) c.fillRect(x, y, cell, cell)
      break
    }
  }
}

/** Ids of the word-art presets (in TEXT_STYLE_PRESETS, shown in their own "Word art" row). */
export const WORD_ART_IDS = ['wa-block', 'wa-chrome', 'wa-candy-stripe', 'wa-polka', 'wa-checker', 'wa-gold-3d', 'wa-neon-3d', 'wa-comic-3d', 'wa-grain', 'wa-ice', 'wa-lava', 'wa-retro-3d'] as const

export function wordArtPresets(): TextStylePreset[] {
  return TEXT_STYLE_PRESETS.filter((p) => (WORD_ART_IDS as readonly string[]).includes(p.id))
}
