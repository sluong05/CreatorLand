/**
 * Extra drawing on a timeline clip (stream 3A):
 *  - TL-043 badges: small icons for filter, effects, mask, chroma key,
 *    animation, keyframes, muted, stabilized, speed curve (clipBadges.ts).
 *  - TR-023 animation ramps: shaded spans for the In / Out animations at the
 *    clip's head and tail. On a selected clip their inner edge can be dragged
 *    to change the animation's length (one undo step per drag).
 *  - TL-034 clip markers: flags at the marked frames; click seeks there,
 *    right-click removes the marker.
 */
import { Activity, Film, Footprints, Key, Scissors, Sparkles, Spline, VolumeX, Wand2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { US_PER_SECOND } from '@core/model/time'
import type { Clip, VisualClip } from '@core/model/types'
import { removeClipMarker, visibleClipMarkers } from '@core/timeline/clipMarkers'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { openContextMenu } from '../../ui/ContextMenu'
import { clipBadges, type ClipBadgeId } from './clipBadges'
import { toT, toX } from './geometry'

const ICONS: Record<ClipBadgeId, ReactNode> = {
  filter: <Film size={10} />,
  effects: <Sparkles size={10} />,
  mask: <Scissors size={10} />,
  chroma: <Wand2 size={10} />,
  animation: <Activity size={10} />,
  keyframes: <Key size={10} />,
  muted: <VolumeX size={10} />,
  stabilized: <Footprints size={10} />,
  curve: <Spline size={10} />
}

export function ClipBadgeIcons({ clip }: { clip: Clip }) {
  const badges = clipBadges(clip)
  if (!badges.length) return null
  return (
    <span className="clip__icons" data-testid="clip-badges" aria-label={badges.map((b) => b.label).join(', ')}>
      {badges.map((b) => (
        <span key={b.id} className="clip__icon" data-badge={b.id} title={b.label}>
          {ICONS[b.id]}
        </span>
      ))}
    </span>
  )
}

/** Shortest animation the drag allows (0.1 s). */
const MIN_ANIM = 100_000

function dragRamp(e: React.PointerEvent, clip: VisualClip, which: 'in' | 'out', pps: number) {
  e.stopPropagation()
  e.preventDefault()
  const a = which === 'in' ? clip.visual.animationIn : clip.visual.animationOut
  if (!a) return
  const x0 = e.clientX
  const d0 = a.duration
  const key = `anim-ramp-${clip.id}-${which}-${Date.now()}`
  const target = e.currentTarget as HTMLElement
  target.setPointerCapture(e.pointerId)
  const move = (ev: PointerEvent) => {
    const dx = toT(ev.clientX - x0, pps) * (which === 'in' ? 1 : -1)
    const st = editorStore.getState()
    const c = st.project.clips[clip.id]
    if (!c || !('visual' in c)) return
    const other = which === 'in' ? c.visual.animationOut : c.visual.animationIn
    const max = Math.max(MIN_ANIM, c.duration - (other?.duration ?? 0))
    const fps = st.project.settings.fps
    const frame = US_PER_SECOND / fps
    const d = Math.min(max, Math.max(MIN_ANIM, Math.round((d0 + dx) / frame) * frame))
    const r = st.apply(which === 'in' ? 'In animation length' : 'Out animation length', (p) => {
      const v = (p.clips[clip.id] as VisualClip).visual
      const anim = which === 'in' ? v.animationIn : v.animationOut
      if (anim) anim.duration = Math.round(d)
    }, { mergeKey: key })
    if (!r.ok) toast(r.error, 'error')
  }
  const up = () => {
    target.removeEventListener('pointermove', move)
    target.removeEventListener('pointerup', up)
    target.removeEventListener('pointercancel', up)
  }
  target.addEventListener('pointermove', move)
  target.addEventListener('pointerup', up)
  target.addEventListener('pointercancel', up)
}

export function AnimationRamps({ clip, pps, selected }: { clip: Clip; pps: number; selected: boolean }) {
  if (!('visual' in clip)) return null
  const v = clip.visual
  const width = toX(clip.duration, pps)
  const ramp = (which: 'in' | 'out') => {
    const a = which === 'in' ? v.animationIn : v.animationOut
    if (!a || a.preset === 'none' || !(a.duration > 0)) return null
    const w = Math.min(width, toX(a.duration, pps))
    return (
      <div key={which} className={`clip__anim clip__anim--${which}`} style={which === 'in' ? { left: 0, width: w } : { right: 0, width: w }} data-testid={`clip-anim-${which}`} data-width={Math.round(w)} title={`${which === 'in' ? 'In' : 'Out'} animation ${(a.duration / US_PER_SECOND).toFixed(2)} s`}>
        {selected && <div className="clip__anim-grip" data-testid={`clip-anim-${which}-grip`} onPointerDown={(e) => dragRamp(e, clip, which, pps)} title="Drag to change the animation length" />}
      </div>
    )
  }
  return (
    <>
      {ramp('in')}
      {ramp('out')}
    </>
  )
}

export function ClipMarkerFlags({ clip, pps }: { clip: Clip; pps: number }) {
  const list = visibleClipMarkers(clip)
  if (!list.length) return null
  return (
    <>
      {list.map((m) => (
        <div
          key={m.id}
          className="clip__marker"
          data-testid="clip-marker"
          style={{ left: toX(m.time, pps), color: m.color }}
          title={m.label || 'Clip marker (moves with the clip). Right-click to remove'}
          onPointerDown={(e) => {
            e.stopPropagation()
            const st = editorStore.getState()
            st.setPlaying(false)
            st.setPlayhead(clip.start + m.time)
          }}
          onContextMenu={(e) => {
            e.stopPropagation()
            openContextMenu(e, [
              {
                label: 'Remove clip marker',
                danger: true,
                onSelect: () => {
                  const r = editorStore.getState().apply('Remove clip marker', (p) => removeClipMarker(p, clip.id, m.id))
                  if (!r.ok) toast(r.error, 'error')
                }
              }
            ])
          }}
        />
      ))}
    </>
  )
}
