/**
 * Chroma-key eyedropper on the preview (MK-006). The Chroma key section's
 * picker button arms it for one clip; the next click on the preview reads the
 * clip's own source pixels there (5×5 average, rendered without key, colour
 * adjustments, filters, effects or mask: core/composition/keyPick.ts) and sets
 * the key colour. Esc or a click outside the clip cancels.
 */
import { useEffect } from 'react'
import { create } from 'zustand'
import { averageHex, dominantKeyColor, keySampleProject } from '@core/composition/keyPick'
import { boxBounds } from '@core/composition/geometry'
import { hitTestLayers, type Pt } from '@core/composition/geometry'
import { resolveFrame } from '@core/composition/resolve'
import type { VisualClip } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { FrameRenderer } from './render/frameRenderer'
import { measureText } from './textLayout'
import { hexToUnit, solveWhiteBalance, type WhiteBalance } from '@core/effects/whiteBalance'
import { setAnimatable } from '@core/composition/canvasEdit'

/**
 * The armed eyedropper: `mode` 'key' picks the chroma-key colour, 'wb' the
 * white-balance neutral point (CO-023: solves Adjust temperature + tint).
 */
export const useKeyPicker = create<{ clipId: string | null; mode: 'key' | 'wb'; set(id: string | null, mode?: 'key' | 'wb'): void }>()((set) => ({
  clipId: null,
  mode: 'key',
  set: (clipId, mode = 'key') => set({ clipId, mode })
}))

/**
 * White balance from a neutral point (CO-023): read the clip's source colour at
 * `pt` (same sampler as the key picker) and set temperature + tint so it comes
 * out grey after the clip's other adjustments. One undo step.
 */
export async function pickWhiteBalanceAt(clipId: string, pt: Pt): Promise<WhiteBalance | null> {
  const hex = await sampleKeyColor(clipId, pt)
  const rgb = hex ? hexToUnit(hex) : null
  if (!rgb) {
    toast('Click on something white or grey in the clip itself')
    return null
  }
  const st = editorStore.getState()
  const clip = st.project.clips[clipId]
  if (!clip || (clip.type !== 'video' && clip.type !== 'image')) return null
  const wb = solveWhiteBalance(rgb, clip.visual.adjustments)
  const local = Math.max(0, Math.min(clip.duration, st.playhead - clip.start))
  const r = st.apply('White balance', (d) => {
    const c = d.clips[clipId] as VisualClip | undefined
    if (!c || (c.type !== 'video' && c.type !== 'image')) throw new Error('The clip is gone')
    setAnimatable(c, 'visual.adjustments.temperature', wb.temperature, local)
    setAnimatable(c, 'visual.adjustments.tint', wb.tint, local)
  })
  if (!r.ok) {
    toast(r.error, 'error')
    return null
  }
  if (!wb.exact) toast('The colour cast is stronger than the Temperature / Tint range; corrected as far as possible')
  return wb
}

/** Source colour of `clipId` at canvas point `pt` at the playhead, or null when the point is not on the clip. */
export async function sampleKeyColor(clipId: string, pt: Pt): Promise<string | null> {
  const st = editorStore.getState()
  const p = keySampleProject(st.project, clipId)
  if (!p) return null
  const t = st.playhead
  const frame = resolveFrame(p, t, { measureText })
  if (!hitTestLayers(frame, pt)) return null
  const c = document.createElement('canvas')
  c.width = p.settings.width
  c.height = p.settings.height
  const cx = c.getContext('2d', { willReadFrequently: true })!
  const r = new FrameRenderer({ purpose: 'export' })
  try {
    await r.renderExact(cx, p, t, 1)
    const x0 = Math.max(0, Math.floor(pt.x) - 2)
    const y0 = Math.max(0, Math.floor(pt.y) - 2)
    const w = Math.min(5, c.width - x0)
    const h = Math.min(5, c.height - y0)
    const data = cx.getImageData(x0, y0, w, h).data
    return averageHex(data, w, h, Math.floor(pt.x) - x0, Math.floor(pt.y) - y0, 2)
  } finally {
    r.dispose()
  }
}

/**
 * Auto key colour (MK-007): render the clip alone (no key, grading or mask) at
 * the playhead and take the dominant saturated hue around its edges. Writes
 * the key colour and enables the key (one undo step).
 */
export async function autoKeyColor(clipId: string): Promise<string | null> {
  const st = editorStore.getState()
  const p = keySampleProject(st.project, clipId)
  if (!p) return null
  const t = st.playhead
  const frame = resolveFrame(p, t, { measureText })
  const L = frame.layers.find((l) => l.clipId === clipId)
  if (!L) {
    toast('Move the playhead over the clip to find its key colour')
    return null
  }
  const c = document.createElement('canvas')
  c.width = p.settings.width
  c.height = p.settings.height
  const cx = c.getContext('2d', { willReadFrequently: true })!
  const r = new FrameRenderer({ purpose: 'export' })
  let hex: string | null
  try {
    await r.renderExact(cx, p, t, 1)
    const b = boxBounds(L.box)
    hex = dominantKeyColor(cx.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { x0: b.left, y0: b.top, x1: b.right, y1: b.bottom })
  } finally {
    r.dispose()
  }
  if (!hex) {
    toast('No strongly coloured background found: pick the colour on the player instead')
    return null
  }
  const res = editorStore.getState().apply('Auto key colour', (d) => {
    const cl = d.clips[clipId] as VisualClip | undefined
    if (!cl || (cl.type !== 'video' && cl.type !== 'image')) throw new Error('The clip is gone')
    cl.visual.chromaKey.color = hex!
    cl.visual.chromaKey.enabled = true
  })
  if (!res.ok) toast(res.error, 'error')
  return res.ok ? hex : null
}

/** Pick at `pt` and write the key colour (one undo step). Returns the colour or null. */
export async function pickKeyColorAt(clipId: string, pt: Pt): Promise<string | null> {
  const hex = await sampleKeyColor(clipId, pt)
  if (!hex) {
    toast('Click on the clip itself to pick the colour to remove')
    return null
  }
  const r = editorStore.getState().apply('Pick key colour', (d) => {
    const c = d.clips[clipId] as VisualClip | undefined
    if (!c || (c.type !== 'video' && c.type !== 'image')) throw new Error('The clip is gone')
    c.visual.chromaKey.color = hex
    c.visual.chromaKey.enabled = true
  })
  if (!r.ok) toast(r.error, 'error')
  return r.ok ? hex : null
}

/** Full-canvas catcher drawn on top of the canvas overlay while picking. */
export function KeyPickerLayer({ width, height, toCanvas }: { width: number; height: number; toCanvas: (e: { clientX: number; clientY: number }) => Pt }) {
  const clipId = useKeyPicker((s) => s.clipId)
  const set = useKeyPicker((s) => s.set)
  useEffect(() => {
    if (!clipId) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      set(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [clipId, set])
  if (!clipId) return null
  return (
    <rect
      className="canvas-overlay__picker"
      x={0}
      y={0}
      width={width}
      height={height}
      data-testid="key-picker-layer"
      onPointerDown={(e) => {
        e.stopPropagation()
        if (e.button !== 0) return
        const pt = toCanvas(e)
        const wb = useKeyPicker.getState().mode === 'wb'
        set(null)
        void (wb ? pickWhiteBalanceAt(clipId, pt) : pickKeyColorAt(clipId, pt))
      }}
    >
      <title>{useKeyPicker.getState().mode === 'wb' ? 'Click something that should be white or grey (Esc cancels)' : 'Click the colour to remove (Esc cancels)'}</title>
    </rect>
  )
}
