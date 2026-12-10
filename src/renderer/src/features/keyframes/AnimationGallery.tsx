/**
 * Animation cards (TP-024, TP-010): every In / Out / Combo preset as a card
 * whose thumbnail plays the animation on a sample word while hovered, and
 * whose hover also previews it on the clip in the player (no undo step).
 * Click applies it (one undo step); the star keeps it under Favourites and
 * applied ones show under Recent. Sits under the In/Out selects, which stay.
 */
import { useCardMotion } from '../../ui/useCardMotion'
import { useEffect, useMemo, useRef, useState } from 'react'
import { DEFAULT_PRESET_DURATION } from '@core/animation/presets'
import { COMBO_PRESETS, IN_OUT_PRESETS, isComboPreset } from '@core/effects/animations'
import { createTextClip } from '@core/model/factories'
import { clipEnd } from '@core/model/queries'
import type { AnimationPreset, Project, VisualClip } from '@core/model/types'
import type { GraphicTemplate } from '@core/text/templates'
import { filterByChip } from '@core/library/userLibrary'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { markUsed, useUserLibrary } from '../../state/userLibrary'
import { clearHoverPreview, setHoverPreview } from '../effects/hoverPreview'
import { FavoriteStar } from '../effects/LibraryGrid'
import { libraryMenu } from '../effects/libraryMenu'
import { openContextMenu } from '../../ui/ContextMenu'
import { TemplateThumb } from '../text/TemplateThumb'

type Which = 'in' | 'out' | 'combo'
type View = Which | 'favorites' | 'recent'

interface AnimItem {
  id: string
  which: Which
  preset: AnimationPreset
  label: string
}

const SAMPLE_DUR = 1_600_000
const SAMPLE_ANIM = 700_000

function allItems(text: boolean): AnimItem[] {
  const inOut = IN_OUT_PRESETS.filter((p) => p.id !== 'none')
  const extra = text ? [{ id: 'typewriter' as AnimationPreset, label: 'Typewriter' }] : []
  return [
    ...[...inOut, ...extra].map((p) => ({ id: `in:${p.id}`, which: 'in' as const, preset: p.id, label: p.label })),
    ...[...inOut, ...extra].map((p) => ({ id: `out:${p.id}`, which: 'out' as const, preset: p.id, label: p.label })),
    ...(text ? [] : COMBO_PRESETS.map((p) => ({ id: `combo:${p.id}`, which: 'combo' as const, preset: p.id, label: p.label })))
  ]
}

const samples = new Map<string, GraphicTemplate>()
/** A one-word sample carrying the animation, rendered by TemplateThumb. */
function sampleTemplate(item: AnimItem): GraphicTemplate {
  let t = samples.get(item.id)
  if (!t) {
    const clip = createTextClip({ trackId: '', start: 0 }, { content: 'Text', fontSize: 0.16 }, SAMPLE_DUR)
    const anim = { preset: item.preset, duration: SAMPLE_ANIM }
    if (item.which === 'in') clip.visual.animationIn = anim
    else if (item.which === 'out') clip.visual.animationOut = anim
    else clip.visual.animationLoop = { preset: item.preset, duration: 0 }
    t = { id: `anim-sample-${item.id}`, name: item.label, category: 'custom', items: [{ row: 0, offset: 0, clip }] }
    samples.set(item.id, t)
  }
  return t
}

/** The edit behind a card, shared by click and the player preview. */
function applyRecipe(p: Project, clipId: string, item: AnimItem): void {
  const c = p.clips[clipId]
  if (!c || c.type === 'audio') return
  if (item.which === 'combo') {
    c.visual.animationLoop = { preset: item.preset, duration: 0 }
    c.visual.animationIn = null
    c.visual.animationOut = null
    return
  }
  const key = item.which === 'in' ? 'animationIn' : 'animationOut'
  const cur = c.visual[key]
  c.visual[key] = { preset: item.preset, duration: cur?.duration ?? Math.max(1, Math.min(DEFAULT_PRESET_DURATION, Math.floor(c.duration / 2))) }
  if (isComboPreset(c.visual.animationLoop?.preset)) c.visual.animationLoop = null
}

export function applyAnimationItem(clipId: string, item: AnimItem): boolean {
  clearHoverPreview()
  const r = editorStore.getState().apply(`${item.which === 'in' ? 'In' : item.which === 'out' ? 'Out' : 'Combo'} animation: ${item.label}`, (p) => applyRecipe(p, clipId, item))
  if (!r.ok) {
    toast(r.error, 'error')
    return false
  }
  markUsed('animation', item.id)
  return true
}

/** The stretch of the clip the player loops while a card is hovered. */
function previewLoop(clip: VisualClip, item: AnimItem): { start: number; duration: number } {
  const anim = item.which === 'combo' ? clip.duration : Math.min(clip.duration, (clip.visual[item.which === 'in' ? 'animationIn' : 'animationOut']?.duration ?? DEFAULT_PRESET_DURATION) + 600_000)
  const duration = Math.max(1, Math.min(clip.duration, item.which === 'combo' ? 4_000_000 : anim))
  return { start: item.which === 'out' ? clipEnd(clip) - duration : clip.start, duration }
}

function AnimCard({ clip, item, active }: { clip: VisualClip; item: AnimItem; active: boolean }) {
  const [hovered, setHover] = useState(false)
  const motion = useCardMotion(hovered)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const key = `anim:${item.id}`
  const stop = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    clearHoverPreview(key)
  }
  useEffect(() => stop, []) // eslint-disable-line react-hooks/exhaustive-deps
  const preview = (k: string) => setHoverPreview({ key: k, clipIds: [clip.id], animate: false, loop: previewLoop(clip, item), recipe: (p) => applyRecipe(p, clip.id, item) })
  return (
    <button
      type="button"
      className={`anim-card${active ? ' is-active' : ''}`}
      data-testid={`anim-card-${item.id}`}
      title={`${item.label}: hover to preview, click to apply`}
      onClick={() => {
        motion.onPointerDown()
        applyAnimationItem(clip.id, item)
      }}
      onMouseEnter={() => {
        setHover(true)
        timer.current = setTimeout(() => preview(key), 120)
      }}
      onMouseLeave={() => {
        setHover(false)
        stop()
      }}
      onContextMenu={(e) =>
        openContextMenu(
          e,
          libraryMenu({
            kind: 'animation',
            id: item.id,
            name: item.label,
            apply: { label: 'Apply to this clip', run: () => applyAnimationItem(clip.id, item) },
            preview: {
              run: () => {
                preview(`menu:${key}`)
                const end = () => {
                  clearHoverPreview(`menu:${key}`)
                  window.removeEventListener('pointerdown', end, true)
                }
                setTimeout(() => window.addEventListener('pointerdown', end, true), 0)
              }
            }
          })
        )
      }
    >
      <TemplateThumb template={sampleTemplate(item)} width={84} playing={motion.animate} stillAt={item.which === 'out' ? 0 : SAMPLE_ANIM + 200_000} />
      <FavoriteStar kind="animation" id={item.id} name={item.label} />
      <span className="anim-card__name">{item.label}</span>
    </button>
  )
}

export function AnimationGallery({ clip }: { clip: VisualClip }) {
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<View>('in')
  const lib = useUserLibrary((s) => s.lib)
  const items = useMemo(() => allItems(clip.type === 'text'), [clip.type])
  const shown = view === 'favorites' || view === 'recent' ? filterByChip(items, (i) => i.id, view, lib, 'animation') : items.filter((i) => i.which === view)
  const current = (i: AnimItem) =>
    i.which === 'combo' ? clip.visual.animationLoop?.preset === i.preset : clip.visual[i.which === 'in' ? 'animationIn' : 'animationOut']?.preset === i.preset
  const views: [View, string][] = [['in', 'In'], ['out', 'Out'], ...(clip.type === 'text' ? [] : ([['combo', 'Combo']] as [View, string][])), ['favorites', 'Favourites'], ['recent', 'Recent']]
  return (
    <div className="anim-gallery">
      <button type="button" className="btn btn--small" aria-expanded={open} data-testid="anim-gallery-toggle" onClick={() => setOpen((o) => !o)}>
        {open ? 'Hide animation cards' : 'Browse animations…'}
      </button>
      {open && (
        <>
          <div className="fx-chips" role="tablist">
            {views.map(([v, label]) => (
              <button key={v} type="button" className={`fx-chip${view === v ? ' is-active' : ''}`} aria-pressed={view === v} data-testid={`anim-view-${v}`} onClick={() => setView(v)}>
                {label}
              </button>
            ))}
          </div>
          {!shown.length && <p className="fx-hint">{view === 'favorites' ? 'Star an animation to keep it here.' : 'Animations you apply appear here.'}</p>}
          <div className="anim-grid" data-testid="anim-grid">
            {shown.map((i) => (
              <AnimCard key={i.id} clip={clip} item={i} active={current(i)} />
            ))}
          </div>
        </>
      )}
    </div>
  )
}
