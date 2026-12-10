/**
 * Video scopes over the player (CO-014): histogram, luma waveform, RGB parade
 * and vectorscope of what the player shows. About 10 times a second the
 * preview canvas is scaled to ≤ 256 px wide and measured (core/effects/scopes.ts),
 * so the scopes follow playback, hover previews and the before/after view
 * without slowing the player down.
 */
import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { computeScopes, meanLevel, vectorBin, vectorPeak, VECTOR_TARGETS, VS, type Scopes } from '@core/effects/scopes'
import { IconButton } from '../../ui/IconButton'
import { usePreviewSettings, type ScopeMode } from './previewSettings'
import './scopes.css'

const SAMPLE_W = 256
const INTERVAL_MS = 100
const CW = 288
const CH = 160

let last: Scopes | null = null

/** Measure the preview canvas now (also the e2e hook). */
export function measurePreview(): Scopes | null {
  const src = document.querySelector<HTMLCanvasElement>('[data-testid="preview-canvas"]')
  if (!src || !src.width || !src.height) return null
  const w = Math.min(SAMPLE_W, src.width)
  const h = Math.max(1, Math.round((src.height * w) / src.width))
  const c = scratchCanvas(w, h)
  const cx = c.getContext('2d', { willReadFrequently: true })
  if (!cx) return null
  cx.imageSmoothingEnabled = true
  cx.drawImage(src, 0, 0, w, h)
  last = computeScopes(cx.getImageData(0, 0, w, h).data, w, h, Math.min(SAMPLE_W, w))
  return last
}

let scratch: HTMLCanvasElement | null = null
function scratchCanvas(w: number, h: number): HTMLCanvasElement {
  scratch ??= document.createElement('canvas')
  if (scratch.width !== w || scratch.height !== h) {
    scratch.width = w
    scratch.height = h
  }
  return scratch
}

function token(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
}

/** Plot `bins` (cols × 256, level-major) as a density image into `img` with colour (r, g, b). */
function plotColumns(img: ImageData, bins: Uint32Array, cols: number, rgb: [number, number, number], x0: number, width: number, total: number) {
  const gain = (cols * 256 * 6) / Math.max(1, total)
  for (let y = 0; y < CH; y++) {
    const lv = Math.min(255, Math.floor(((CH - 1 - y) * 256) / CH))
    for (let x = 0; x < width; x++) {
      const col = Math.min(cols - 1, Math.floor((x * cols) / width))
      const k = bins[lv * cols + col]
      if (!k) continue
      const a = Math.min(1, Math.sqrt(k * gain) * 0.5)
      const i = (y * CW + x0 + x) * 4
      img.data[i] = Math.min(255, img.data[i] + rgb[0] * a)
      img.data[i + 1] = Math.min(255, img.data[i + 1] + rgb[1] * a)
      img.data[i + 2] = Math.min(255, img.data[i + 2] + rgb[2] * a)
      img.data[i + 3] = 255
    }
  }
}

function draw(c: HTMLCanvasElement, s: Scopes, mode: ScopeMode) {
  const cx = c.getContext('2d')
  if (!cx) return
  const square = mode === 'vectorscope'
  const W = square ? VS * 2 : CW
  const H = square ? VS * 2 : CH
  if (c.width !== W || c.height !== H) {
    c.width = W
    c.height = H
  }
  cx.fillStyle = token('--bg-0', 'black')
  cx.fillRect(0, 0, W, H)
  const grid = token('--line-strong', 'grey')
  const label = token('--text-2', 'grey')
  if (mode === 'vectorscope') {
    const img = cx.createImageData(VS, VS)
    const gain = (VS * VS * 4) / Math.max(1, s.count)
    for (let i = 0; i < s.vector.length; i++) {
      const k = s.vector[i]
      if (!k) continue
      const a = Math.min(255, Math.sqrt(k * gain) * 200)
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = a
      img.data[i * 4 + 3] = 255
    }
    const tmp = scratchCanvas(VS, VS)
    tmp.getContext('2d')!.putImageData(img, 0, 0)
    cx.imageSmoothingEnabled = false
    cx.drawImage(tmp, 0, 0, W, H)
    cx.strokeStyle = grid
    cx.beginPath()
    cx.arc(W / 2, H / 2, W / 2 - 1, 0, Math.PI * 2)
    cx.moveTo(W / 2, 0)
    cx.lineTo(W / 2, H)
    cx.moveTo(0, H / 2)
    cx.lineTo(W, H / 2)
    cx.stroke()
    cx.fillStyle = label
    cx.font = '10px sans-serif'
    for (const t of VECTOR_TARGETS) {
      const [col, row] = vectorBin(...t.rgb)
      const x = ((col + 0.5) * W) / VS
      const y = ((row + 0.5) * H) / VS
      cx.strokeRect(x - 5, y - 5, 10, 10)
      cx.fillText(t.label, x + 7, y + 3)
    }
    return
  }
  const img = cx.createImageData(CW, CH)
  if (mode === 'histogram') {
    const cols: [Uint32Array, [number, number, number]][] = [
      [s.histogram[0], [255, 70, 70]],
      [s.histogram[1], [70, 255, 70]],
      [s.histogram[2], [80, 120, 255]]
    ]
    let peak = 1
    for (const [h] of cols) for (let i = 1; i < 255; i++) peak = Math.max(peak, h[i])
    for (const [h, rgb] of cols)
      for (let x = 0; x < CW; x++) {
        const bin = Math.min(255, Math.floor((x * 256) / CW))
        const top = CH - Math.min(CH, Math.round((h[bin] / peak) * (CH - 4)))
        for (let y = top; y < CH; y++) {
          const i = (y * CW + x) * 4
          img.data[i] = Math.min(255, img.data[i] + rgb[0] * 0.6)
          img.data[i + 1] = Math.min(255, img.data[i + 1] + rgb[1] * 0.6)
          img.data[i + 2] = Math.min(255, img.data[i + 2] + rgb[2] * 0.6)
          img.data[i + 3] = 255
        }
      }
  } else if (mode === 'waveform') {
    plotColumns(img, s.waveform, s.cols, [230, 230, 230], 0, CW, s.count)
  } else {
    const third = Math.floor(CW / 3)
    plotColumns(img, s.parade[0], s.cols, [255, 70, 70], 0, third - 2, s.count)
    plotColumns(img, s.parade[1], s.cols, [70, 255, 70], third, third - 2, s.count)
    plotColumns(img, s.parade[2], s.cols, [80, 120, 255], third * 2, third - 2, s.count)
  }
  // Put the trace over the background (transparent pixels keep the background).
  const tmp = scratchCanvas(CW, CH)
  tmp.getContext('2d')!.putImageData(img, 0, 0)
  cx.drawImage(tmp, 0, 0)
  cx.strokeStyle = grid
  cx.globalAlpha = 0.6
  cx.beginPath()
  for (const f of [0, 0.25, 0.5, 0.75, 1]) {
    const y = Math.round((1 - f) * (CH - 1)) + 0.5
    cx.moveTo(0, y)
    cx.lineTo(CW, y)
  }
  cx.stroke()
  cx.globalAlpha = 1
}

const MODES: { id: ScopeMode; label: string }[] = [
  { id: 'waveform', label: 'Waveform (luma)' },
  { id: 'parade', label: 'RGB parade' },
  { id: 'histogram', label: 'Histogram' },
  { id: 'vectorscope', label: 'Vectorscope' }
]

export function ScopesPanel() {
  const show = usePreviewSettings((s) => s.showScopes)
  const mode = usePreviewSettings((s) => s.scopeMode)
  const set = usePreviewSettings((s) => s.set)
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (!show) return
    let stop = false
    let timer = 0
    const tick = () => {
      if (stop) return
      const s = measurePreview()
      if (s && ref.current) draw(ref.current, s, usePreviewSettings.getState().scopeMode)
      timer = window.setTimeout(tick, INTERVAL_MS)
    }
    tick()
    return () => {
      stop = true
      window.clearTimeout(timer)
    }
  }, [show, mode])
  if (!show) return null
  return (
    <div className="scopes" data-testid="scopes-panel" onMouseDown={(e) => e.stopPropagation()}>
      <div className="scopes__bar">
        <select aria-label="Scope" data-testid="scopes-mode" value={mode} onChange={(e) => set({ scopeMode: e.target.value as ScopeMode })}>
          {MODES.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
        <IconButton icon={<X size={13} />} label="Close scopes" onClick={() => set({ showScopes: false })} />
      </div>
      <canvas ref={ref} className={`scopes__canvas${mode === 'vectorscope' ? ' scopes__canvas--square' : ''}`} data-testid="scopes-canvas" />
    </div>
  )
}

/** Summary of the latest measurement (e2e and diagnostics). */
export function scopesSummary(s: Scopes | null = last) {
  if (!s) return null
  return {
    paradeMean: [0, 1, 2].map((i) => meanLevel(s.parade[i], s.cols)),
    lumaMean: meanLevel(s.waveform, s.cols),
    vectorPeak: vectorPeak(s.vector),
    redTarget: vectorBin(1, 0, 0)
  }
}
