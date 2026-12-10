/**
 * Volume line and fade handles drawn over an audible clip's waveform
 * (TL-039 / AU-003 / AU-005):
 *  - the line shows the clip volume (and its `audio.volume` keyframes) on a dB
 *    scale (core/audio/envelope.ts `dbToLinePos`); dragging it up/down changes
 *    the volume with a dB readout, one undo step per drag. With keyframes the
 *    drag moves the whole envelope by the same number of dB (the keys stay
 *    editable in Properties). Shift = fine.
 *  - fade-in / fade-out handles at the top corners drag the fade lengths
 *    (frame-snapped, fades never overlap) and the ramps are drawn on the clip.
 * Pointer-downs away from the line / handles fall through to the clip (move).
 */
import '../../styles/clipAudio.css'
import { memo, useRef, useState } from 'react'
import { dbToLinePos, dbVolume, dragLineDb, formatDb, maxFadeLength, volumeDb } from '@core/audio/envelope'
import { evaluateProperty } from '@core/model/keyframes'
import { US_PER_SECOND, type Micros } from '@core/model/time'
import type { AudibleClip, Id, Project } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'

/** Pointer distance (px) from the line that grabs it. */
const LINE_GRAB_PX = 4

let gestureSeq = 0

/** Readout position: viewport px (drawn position: fixed so the clip doesn't clip it). */
interface Tip {
  x: number
  y: number
  text: string
}

/** Volume (keyframes, no fades) at clip-local time. */
function volumeAt(clip: AudibleClip, local: Micros): number {
  return evaluateProperty(clip, 'audio.volume', Math.max(0, Math.min(local, clip.duration - 1))) ?? clip.audio.volume
}

/** Line height (0 = top, 1 = bottom) of the drawn envelope at clip-local time, fade ramps included. */
function lineYAt(clip: AudibleClip, local: Micros): number {
  const base = 1 - dbToLinePos(volumeDb(volumeAt(clip, local)))
  const { fadeIn, fadeOut } = clip.audio
  const u = fadeIn > 0 && local < fadeIn ? local / fadeIn : clip.duration - local < fadeOut && fadeOut > 0 ? (clip.duration - local) / fadeOut : 1
  return 1 - (1 - base) * Math.max(0, Math.min(1, u))
}

function applyClip(label: string, id: Id, key: string, fn: (c: AudibleClip, p: Project) => void): void {
  const r = editorStore.getState().apply(
    label,
    (p) => {
      const c = p.clips[id]
      if (c && (c.type === 'audio' || c.type === 'video')) fn(c, p)
    },
    { mergeKey: key }
  )
  if (!r.ok) toast(r.error, 'error')
}

function trackLocked(clip: AudibleClip): boolean {
  return !!editorStore.getState().project.tracks.find((t) => t.id === clip.trackId)?.locked
}

function ClipAudioEnvelopeImpl({ clip, pps, view0, view1, under }: { clip: AudibleClip; pps: number; view0: Micros; view1: Micros; under: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const [tip, setTip] = useState<Tip | null>(null)
  const [dragging, setDragging] = useState(false)
  const px = (us: number) => (us / US_PER_SECOND) * pps
  const width = px(clip.duration)
  const { fadeIn, fadeOut } = clip.audio
  const keys = clip.keyframes['audio.volume']

  // --- drawing: only the visible part of the clip --------------------------
  const t0 = Math.max(0, view0 - clip.start)
  const t1 = Math.min(clip.duration, view1 - clip.start)
  const visW = Math.max(0, px(t1 - t0))
  let svg: React.ReactNode = null
  if (visW > 0 && width >= 6) {
    const times = new Set<number>()
    const stepUs = (3 / pps) * US_PER_SECOND
    for (let t = t0; t < t1; t += stepUs) times.add(Math.round(t))
    times.add(t0)
    times.add(Math.max(t0, t1 - 1))
    for (const k of keys ?? []) if (k.time > t0 && k.time < t1) times.add(k.time)
    for (const t of [fadeIn, clip.duration - fadeOut]) if (t > t0 && t < t1) times.add(t)
    const pts = [...times].sort((a, b) => a - b).map((t) => `${(px(t - t0)).toFixed(1)},${(lineYAt(clip, t) * 100).toFixed(2)}`)
    const shade: string[] = []
    if (fadeIn > 0 && t0 < fadeIn) {
      const fx = px(Math.min(fadeIn, t1) - t0)
      shade.push(`${px(-t0)},0 ${fx},0 ${fx},${lineYAt(clip, Math.min(fadeIn, t1)) * 100} ${px(-t0)},100`)
    }
    const fo = clip.duration - fadeOut
    if (fadeOut > 0 && t1 > fo) {
      const fx = px(Math.max(fo, t0) - t0)
      const ex = px(clip.duration - t0)
      shade.push(`${fx},0 ${ex},0 ${ex},100 ${fx},${lineYAt(clip, Math.max(fo, t0)) * 100}`)
    }
    svg = (
      <svg className="clip-env__svg" style={{ left: px(t0), width: visW }} viewBox={`0 0 ${visW} 100`} preserveAspectRatio="none" aria-hidden>
        {shade.map((s, i) => (
          <polygon key={i} className="clip-env__fade" points={s} />
        ))}
        <polyline className="clip-env__line" points={pts.join(' ')} vectorEffect="non-scaling-stroke" />
      </svg>
    )
  }

  // --- volume line drag ----------------------------------------------------
  const nearLine = (e: React.PointerEvent): boolean => {
    const el = ref.current
    if (!el) return false
    const r = el.getBoundingClientRect()
    const local = ((e.clientX - r.left) / pps) * US_PER_SECOND
    if (local < fadeIn || local > clip.duration - fadeOut || e.clientX - r.left < 8 || r.right - e.clientX < 8) return false
    const y = r.top + lineYAt(clip, local) * r.height
    return Math.abs(e.clientY - y) <= LINE_GRAB_PX
  }

  const onPointerMove = (e: React.PointerEvent) => {
    if (dragging || !ref.current) return
    ref.current.style.cursor = nearLine(e) ? 'ns-resize' : ''
  }

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || e.shiftKey || e.metaKey || e.ctrlKey || !nearLine(e) || trackLocked(clip)) return // falls through to the clip
    e.stopPropagation()
    e.preventDefault()
    const st = editorStore.getState()
    if (!st.selection.clipIds.includes(clip.id) || st.selection.clipIds.length !== 1) st.select([clip.id])
    const el = ref.current!
    const r = el.getBoundingClientRect()
    const local = ((e.clientX - r.left) / pps) * US_PER_SECOND
    const refDb = volumeDb(volumeAt(clip, local))
    const startPos = dbToLinePos(refDb)
    const startVol = clip.audio.volume
    const startKeys = (keys ?? []).map((k) => ({ id: k.id, value: k.value }))
    const startY = e.clientY
    const h = Math.max(8, r.height)
    const key = `clip-volume-${++gestureSeq}`
    el.setPointerCapture(e.pointerId)
    setDragging(true)
    const show = (db: number, clientY: number) => setTip({ x: e.clientX, y: clientY, text: formatDb(db) })
    show(refDb, e.clientY)
    let last = refDb
    const move = (ev: PointerEvent) => {
      const fine = ev.shiftKey ? 0.25 : 1
      const db = dragLineDb(startPos, (-(ev.clientY - startY) / h) * fine)
      show(db, r.top + (1 - dbToLinePos(db)) * h)
      if (db === last) return
      last = db
      const shift = (v: number) => (!Number.isFinite(db) ? 0 : v <= 0 ? 0 : dbVolume(volumeDb(v) + (db - refDb)))
      applyClip('Clip volume', clip.id, key, (c) => {
        if (startKeys.length) {
          const list = c.keyframes['audio.volume'] ?? []
          for (const k of list) {
            const o = startKeys.find((s) => s.id === k.id)
            if (o) k.value = shift(o.value)
          }
          c.audio.volume = shift(startVol)
        } else c.audio.volume = dbVolume(db)
      })
    }
    const up = () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      setDragging(false)
      setTip(null)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }

  // --- fade handles ----------------------------------------------------------
  const onFadeDown = (e: React.PointerEvent, side: 'in' | 'out') => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    if (trackLocked(clip)) return
    const st = editorStore.getState()
    if (!st.selection.clipIds.includes(clip.id) || st.selection.clipIds.length !== 1) st.select([clip.id])
    const handle = e.currentTarget as HTMLElement
    const frame = US_PER_SECOND / (st.project.settings.fps || 30)
    const start = side === 'in' ? fadeIn : fadeOut
    const max = maxFadeLength(clip.duration, side === 'in' ? fadeOut : fadeIn)
    const startX = e.clientX
    const key = `clip-fade-${++gestureSeq}`
    handle.setPointerCapture(e.pointerId)
    setDragging(true)
    const label = side === 'in' ? 'Fade in' : 'Fade out'
    const r = ref.current!.getBoundingClientRect()
    const show = (v: number) => setTip({ x: r.left + (side === 'in' ? px(v) : width - px(v)), y: r.top, text: `${label} ${(v / US_PER_SECOND).toFixed(2)} s` })
    show(start)
    let last = start
    const move = (ev: PointerEvent) => {
      const dt = ((ev.clientX - startX) / pps) * US_PER_SECOND * (side === 'in' ? 1 : -1)
      let v = Math.round((start + dt) / frame) * frame
      v = Math.round(Math.max(0, Math.min(max, v)))
      if (max - v < frame / 2) v = max
      show(v)
      if (v === last) return
      last = v
      applyClip(label, clip.id, key, (c) => {
        if (side === 'in') c.audio.fadeIn = v
        else c.audio.fadeOut = v
      })
    }
    const up = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', up)
      setDragging(false)
      setTip(null)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
    handle.addEventListener('pointercancel', up)
  }

  return (
    <div
      ref={ref}
      className={`clip-env${under ? ' clip-env--under' : ''}${dragging ? ' is-dragging' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      data-testid="clip-envelope"
    >
      {svg}
      {width >= 24 && (
        <>
          <div
            className={`clip-env__fade-handle clip-env__fade-handle--in${fadeIn > 0 ? ' is-set' : ''}`}
            style={{ left: Math.max(5, Math.min(width - 5, px(fadeIn))) }}
            onPointerDown={(e) => onFadeDown(e, 'in')}
            data-testid="fade-in-handle"
            data-tooltip="Drag to fade in"
          />
          <div
            className={`clip-env__fade-handle clip-env__fade-handle--out${fadeOut > 0 ? ' is-set' : ''}`}
            style={{ left: Math.max(5, Math.min(width - 5, width - px(fadeOut))) }}
            onPointerDown={(e) => onFadeDown(e, 'out')}
            data-testid="fade-out-handle"
            data-tooltip="Drag to fade out"
          />
        </>
      )}
      {tip && (
        <div className="clip-env__tip" style={{ left: tip.x, top: tip.y }} data-testid="clip-envelope-tip">
          {tip.text}
        </div>
      )}
    </div>
  )
}

export const ClipAudioEnvelope = memo(ClipAudioEnvelopeImpl)
