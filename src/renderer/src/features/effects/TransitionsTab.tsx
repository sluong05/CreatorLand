import { useCardMotion } from '../../ui/useCardMotion'
import { useEffect, useMemo, useRef, useState } from 'react'
import { transitionStyle } from '@core/composition/resolve'
import { TRANSITIONS, TRANSITION_CATEGORIES, type TransitionCategory } from '@core/effects/transitions'
import { blendTransitionCpu, isShaderTransition, premultiply } from '@core/effects/shaderTransitions'
import type { TransitionType } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { cutNear } from '@core/effects/operations'
import { setTransition } from '@core/timeline/operations'
import { clampTransitionDuration } from '@core/timeline/transitions'
import { clearHoverPreview, setHoverPreview } from './hoverPreview'
import { shapeRevealPath } from '../preview/render/compositor'
import { applyTransitionHere } from './apply'
import { CategoryChips, ChipEmpty, FavoriteStar, SearchBox, useCategory, useChipItems } from './LibraryGrid'
import { libraryMenu } from './libraryMenu'
import { markUsed } from '../../state/userLibrary'
import { useTransitionFrames } from './liveThumbs'
import { assetDragProps } from './assetDrag'
import { openContextMenu } from '../../ui/ContextMenu'
import { applyToAllCuts, libraryTargetTrack } from '../timeline/transitionActions'
import { toast } from '../../state/ui'
import { usePrefs } from '../settings/appPrefs'

const TW = 112
const TH = 63

function tile(label: string, c1: string, c2: string): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = TW
  c.height = TH
  const g = c.getContext('2d')!
  const gr = g.createLinearGradient(0, 0, TW, TH)
  gr.addColorStop(0, c1)
  gr.addColorStop(1, c2)
  g.fillStyle = gr
  g.fillRect(0, 0, TW, TH)
  g.fillStyle = 'rgba(255,255,255,.92)'
  g.font = 'bold 30px -apple-system, Helvetica, sans-serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(label, TW / 2, TH / 2 + 1)
  return c
}

let abTiles: [HTMLCanvasElement, HTMLCanvasElement] | null = null
type Tiles = [HTMLCanvasElement, HTMLCanvasElement]
const tilePixels = new WeakMap<Tiles, [Float32Array, Float32Array]>()

/** Premultiplied TW x TH pixels of a tile pair (scaled when the tiles are the user's frames). */
function pixelsOf(tiles: Tiles): [Float32Array, Float32Array] {
  let px = tilePixels.get(tiles)
  if (!px) {
    px = tiles.map((t) => {
      const c = document.createElement('canvas')
      c.width = TW
      c.height = TH
      const g = c.getContext('2d', { willReadFrequently: true })!
      g.drawImage(t, 0, 0, TW, TH)
      return premultiply(g.getImageData(0, 0, TW, TH).data)
    }) as [Float32Array, Float32Array]
    tilePixels.set(tiles, px)
  }
  return px
}

/**
 * Draws a transition preview with the same style values the real compositor
 * uses (pixel effects approximated), between the user's two clips at the cut
 * near the playhead when there is one, else A/B sample tiles.
 */
function drawPreview(g: CanvasRenderingContext2D, type: TransitionType, p: number, real: Tiles | null) {
  abTiles ??= [tile('A', '#1e3c72', '#2a5298'), tile('B', '#f7971e', '#ffd200')]
  const tiles = real ?? abTiles
  if (isShaderTransition(type)) {
    // The real kernel (CPU path) on the two frames: the thumbnail is the actual transition.
    const [a, b] = pixelsOf(tiles)
    const img = g.createImageData(TW, TH)
    blendTransitionCpu(type, a, b, TW, TH, p, img.data)
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.putImageData(img, 0, 0)
    return
  }
  g.setTransform(1, 0, 0, 1, 0, 0)
  g.clearRect(0, 0, TW, TH)
  g.fillStyle = '#000'
  g.fillRect(0, 0, TW, TH)
  ;(['from', 'to'] as const).forEach((role, i) => {
    const s = transitionStyle(type, p, role)
    if (s.opacityMul <= 0) {
      if (s.tintColor && s.tintAmount > 0) {
        g.globalAlpha = Math.min(1, s.tintAmount)
        g.fillStyle = s.tintColor
        g.fillRect(0, 0, TW, TH)
        g.globalAlpha = 1
      }
      return
    }
    g.save()
    const r = s.reveal
    g.beginPath()
    g.rect(r.left * TW, r.top * TH, (r.right - r.left) * TW, (r.bottom - r.top) * TH)
    g.clip()
    if (s.shape) {
      shapeRevealPath(g, s.shape.kind, s.shape.progress, TW, TH)
      g.clip()
    }
    g.globalAlpha = s.opacityMul
    if (s.blur > 0) g.filter = `blur(${(s.blur * TH).toFixed(1)}px)`
    const pix = s.effects.find((e) => e.type === 'pixelate')
    g.translate(TW / 2 + s.offsetX * TW, TH / 2 + s.offsetY * TH)
    g.rotate((s.rotation * Math.PI) / 180)
    g.scale(s.scaleMul, s.scaleMul)
    if (pix && pix.params.size > 0.004) {
      g.imageSmoothingEnabled = false
      const k = Math.max(2, Math.round(1 / pix.params.size / 1.2))
      const tmp = document.createElement('canvas')
      tmp.width = k
      tmp.height = Math.max(1, Math.round((k * TH) / TW))
      tmp.getContext('2d')!.drawImage(tiles[i], 0, 0, tmp.width, tmp.height)
      g.drawImage(tmp, -TW / 2, -TH / 2, TW, TH)
    } else g.drawImage(tiles[i], -TW / 2, -TH / 2, TW, TH)
    g.restore()
    if (s.tintColor && s.tintAmount > 0) {
      g.globalAlpha = Math.min(1, s.tintAmount)
      g.fillStyle = s.tintColor
      g.fillRect(0, 0, TW, TH)
      g.globalAlpha = 1
    }
  })
}

/**
 * Hovering a card previews the transition in the player (TR-012): a derived
 * project with the transition at the cut near the playhead (or the selected
 * clip's cut), looped over the transition window. No undo step, never saved.
 */
function previewTransitionInPlayer(type: TransitionType, duration: number): void {
  const st = editorStore.getState()
  if (st.playing) return
  const sel = st.selection.clipIds.find((id) => st.project.clips[id] && st.project.clips[id].type !== 'audio') ?? null
  const cut = cutNear(st.project, st.playhead, sel)
  if (!cut) return
  const d = clampTransitionDuration(st.project, cut.fromClipId, cut.toClipId, duration)
  if (!(d > 0)) return
  setHoverPreview({
    key: `tr:${type}`,
    clipIds: [],
    animate: false,
    recipe: (p) => void setTransition(p, cut.fromClipId, cut.toClipId, type, d),
    loop: { start: Math.max(0, cut.time - Math.floor(d / 2)), duration: Math.ceil(d / 2) + Math.min(cut.time, Math.floor(d / 2)) }
  })
}

function TransitionCard({ type, name, onPick, onAll, duration, active, tiles }: { type: TransitionType; name: string; onPick(): void; onAll(): void; duration: number; active: boolean; tiles: Tiles | null }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [hovered, setHover] = useState(false)
  const motion = useCardMotion(hovered)
  const hover = motion.animate
  const drag = assetDragProps(() => ({ kind: 'transition', type, duration }))
  useEffect(() => () => clearHoverPreview(`tr:${type}`), [type])
  useEffect(() => {
    const g = ref.current?.getContext('2d')
    if (!g) return
    if (!hover) {
      drawPreview(g, type, 0.5, tiles)
      return
    }
    let raf = 0
    const t0 = performance.now()
    const loop = () => {
      const t = ((performance.now() - t0) / 1600) % 1.25
      drawPreview(g, type, Math.min(1, t), tiles)
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [hover, type, tiles])
  return (
    <button
      type="button"
      className={`fx-card${active ? ' is-active' : ''}`}
      onClick={() => {
        clearHoverPreview(`tr:${type}`)
        motion.onPointerDown()
        onPick()
      }}
      onMouseEnter={() => {
        setHover(true)
        previewTransitionInPlayer(type, duration)
      }}
      onMouseLeave={() => {
        setHover(false)
        clearHoverPreview(`tr:${type}`)
      }}
      onDragStart={(e) => {
        clearHoverPreview(`tr:${type}`)
        drag.onDragStart(e)
      }}
      data-testid={`transition-${type}`}
      title={`${name}: click to add at the cut, or drag onto a cut`}
      draggable
      onDragEnd={drag.onDragEnd}
      onContextMenu={(e) =>
        openContextMenu(
          e,
          libraryMenu({
            kind: 'transition',
            id: type,
            name,
            apply: { label: 'Add at the cut near the playhead', run: onPick },
            applyToAll: { label: 'Apply to all cuts', run: onAll },
            preview: { label: 'Preview', run: () => setHover(true) }
          })
        )
      }
    >
      <span className="fx-card__thumb">
        <canvas ref={ref} width={TW} height={TH} />
        <FavoriteStar kind="transition" id={type} name={name} />
      </span>
      <span className="fx-card__name">{name}</span>
    </button>
  )
}

export function TransitionsTab() {
  const [cat, setCat] = useCategory<TransitionCategory>()
  const [dur, setDur] = useState(() => Math.round(usePrefs.getState().transitionDurationUs / 1e5) / 10)
  const frames = useTransitionFrames()
  const tiles = useMemo<Tiles | null>(() => (frames ? [frames.a, frames.b] : null), [frames])
  const used = useEditor((s) => {
    const id = s.selection.clipIds[0]
    if (!id) return null
    return Object.values(s.project.transitions).find((t) => t.fromClipId === id || t.toClipId === id)?.type ?? null
  })
  // UI-007: search by name (or category), like the other library tabs.
  const [q, setQ] = useState('')
  const needle = q.trim().toLowerCase()
  const items = useChipItems(TRANSITIONS, cat, 'transition', (t) => t.type, (t) => cat === 'all' || t.category === cat, (t) => !needle || t.name.toLowerCase().includes(needle) || t.category.toLowerCase().includes(needle))
  return (
    <div className="fx-tab">
      <SearchBox value={q} onChange={setQ} placeholder="Search transitions" />
      <CategoryChips items={TRANSITION_CATEGORIES} value={cat} onChange={setCat} library="transition" />
      <ChipEmpty chip={cat} count={items.length} />
      {needle && !items.length && <p className="fx-hint" data-testid="transitions-no-match">No transition matches “{q.trim()}”.</p>}
      <label className="fx-duration">
        Duration
        <input type="range" min={0.2} max={3} step={0.1} value={dur} onChange={(e) => setDur(Number(e.target.value))} aria-label="Transition duration" />
        <span>{dur.toFixed(1)}s</span>
      </label>
      <p className="fx-hint">Drag a transition onto a cut, or put the playhead near a cut (or select one of the clips) and click it. Right-click for Apply to all cuts. Hover to preview it between your two clips.</p>
      <div className="fx-grid">
        {items.map((t) => (
          <TransitionCard
            key={t.type}
            type={t.type}
            name={t.name}
            active={used === t.type}
            tiles={tiles}
            duration={Math.round(dur * 1e6)}
            onPick={() => applyTransitionHere(t.type, Math.round(dur * 1e6))}
            onAll={() => {
              const track = libraryTargetTrack()
              if (!track) return toast('Add clips to a video track first', 'error')
              if (applyToAllCuts(track, t.type, Math.round(dur * 1e6))) markUsed('transition', t.type)
            }}
          />
        ))}
      </div>
    </div>
  )
}
