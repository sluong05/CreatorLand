/**
 * Draws the project cover (core/cover/cover.ts): a timeline frame rendered
 * with the EXPORT renderer (so it equals the exported frame) or an imported
 * photo scaled to fill the canvas, plus the cover text. Also stores it in
 * main (dashboard card + MP4 attached picture) and saves it as an image file.
 */
import { effectiveCover, layoutCoverText } from '@core/cover/cover'
import type { CoverText, Project } from '@core/model/types'
import { api } from '../../platform/api'
import { createExportRenderer } from '../preview/render/frameRenderer'
import { exportPath, loadImage, mediaUrlFor } from '../preview/render/mediaSource'

/** Long side of the stored cover (dashboard + embedded picture). */
export const COVER_STORE_SIDE = 1280

const FONT = "-apple-system, BlinkMacSystemFont, 'Helvetica Neue', 'Segoe UI', Roboto, sans-serif"

/** Scale so the long side is at most `maxSide` (never upscales). */
export function coverScale(p: Project, maxSide?: number): number {
  const long = Math.max(p.settings.width, p.settings.height)
  return maxSide && long > maxSide ? maxSide / long : 1
}

/** The cover text on a canvas of the project's aspect (any size). */
export function drawCoverText(c: CanvasRenderingContext2D, t: CoverText, width: number, height: number): void {
  if (!t.text.trim()) return
  const weight = t.bold ? '800' : '500'
  const fontFor = (px: number) => `${weight} ${px}px ${FONT}`
  const L = layoutCoverText(t, width, height, (s, px) => {
    c.font = fontFor(px)
    return c.measureText(s).width
  })
  c.save()
  c.font = fontFor(L.fontPx)
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  const cx = width / 2
  if (t.style === 'banner') {
    const widest = Math.max(...L.lines.map((s) => c.measureText(s).width))
    const padX = L.fontPx * 0.5
    const padY = L.fontPx * 0.25
    c.fillStyle = 'rgba(0,0,0,0.62)'
    c.fillRect(cx - widest / 2 - padX, L.top - padY, widest + 2 * padX, L.lines.length * L.lineHeight + 2 * padY)
  }
  L.lines.forEach((line, i) => {
    const y = L.top + L.lineHeight * (i + 0.5)
    if (t.style === 'outline') {
      c.lineJoin = 'round'
      c.lineWidth = Math.max(2, L.fontPx * 0.14)
      c.strokeStyle = 'rgba(0,0,0,0.92)'
      c.strokeText(line, cx, y)
    } else if (t.style === 'plain') {
      c.shadowColor = 'rgba(0,0,0,0.75)'
      c.shadowBlur = L.fontPx * 0.25
      c.shadowOffsetY = L.fontPx * 0.06
    }
    c.fillStyle = t.color
    c.fillText(line, cx, y)
    c.shadowColor = 'transparent'
  })
  c.restore()
}

/**
 * Render the cover at `scale` (1 = project size). Without a chosen cover, the
 * frame at time 0 (what the dashboard showed before) is drawn.
 */
export async function renderCoverCanvas(project: Project, maxSide?: number): Promise<HTMLCanvasElement> {
  const scale = coverScale(project, maxSide)
  const width = Math.max(1, Math.round(project.settings.width * scale))
  const height = Math.max(1, Math.round(project.settings.height * scale))
  const canvas = Object.assign(document.createElement('canvas'), { width, height })
  const c = canvas.getContext('2d', { alpha: false })!
  c.fillStyle = '#000000'
  c.fillRect(0, 0, width, height)
  const cover = effectiveCover(project) ?? { source: 'frame' as const, time: 0 }
  if (cover.source === 'image' && cover.mediaId) {
    const m = project.media[cover.mediaId]
    const img = m ? await loadImage(mediaUrlFor(exportPath(m))).ready : null
    if (img) {
      // Fill the canvas (crop the photo's overflow), centred.
      const s = Math.max(width / img.naturalWidth, height / img.naturalHeight)
      const w = img.naturalWidth * s
      const h = img.naturalHeight * s
      c.imageSmoothingQuality = 'high'
      c.drawImage(img, (width - w) / 2, (height - h) / 2, w, h)
    }
  } else {
    const r = createExportRenderer(project, scale, { sequentialVideo: false })
    try {
      c.putImageData(await r.renderAt(project, cover.time), 0, 0)
    } finally {
      r.dispose()
    }
  }
  if (cover.text) drawCoverText(c, cover.text, width, height)
  return canvas
}

export async function canvasBytes(canvas: HTMLCanvasElement, type: 'image/jpeg' | 'image/png', quality = 0.9): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality))
  if (!blob) throw new Error('Could not encode the cover image')
  return new Uint8Array(await blob.arrayBuffer())
}

/**
 * Render and store the cover in main (`<state>/Covers/<id>.jpg`), or delete it
 * when the project has none. Returns the stored path (null without a cover).
 */
export async function syncProjectCover(project: Project): Promise<string | null> {
  if (!effectiveCover(project)) {
    await api.projectTools.writeCover(project.id, null)
    return null
  }
  const canvas = await renderCoverCanvas(project, COVER_STORE_SIDE)
  const r = await api.projectTools.writeCover(project.id, await canvasBytes(canvas, 'image/jpeg', 0.9))
  if (!r.ok) throw new Error(r.error)
  return r.value
}

/** "Save cover image…": full project size, JPG or PNG, via a save dialog. */
export async function saveCoverImageAs(project: Project, ext: 'jpg' | 'png'): Promise<string | null> {
  const canvas = await renderCoverCanvas(project)
  const r = await api.projectTools.saveCoverImage(await canvasBytes(canvas, ext === 'png' ? 'image/png' : 'image/jpeg', 0.92), `${project.name} cover`, ext)
  if (!r.ok) throw new Error(r.error)
  return r.value
}
