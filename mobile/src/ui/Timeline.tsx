/**
 * Phone timeline (CapCut layout): the playhead is fixed in the middle and the
 * tracks scroll under it. Swipe to scrub, pinch to zoom, tap a clip to select
 * it, drag its white handles to trim. All edits go through the shared core
 * operations, one undo step per gesture (mergeKey).
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Clip, Id, Project } from '@core/model/types'
import { projectDuration } from '@core/model/queries'
import { trimClipEnd, trimClipStart } from '@core/timeline/operations'
import { editorStore, useEditor } from '@renderer/state/editor'
import { thumbAt, useThumbVersion } from './thumbs'

const MIN_PPS = 8
const MAX_PPS = 800
const TILE = 44

export function Timeline() {
  const project = useEditor((s) => s.project)
  const selection = useEditor((s) => s.selection.clipIds)
  const [pps, setPps] = useState(60)
  const ppsRef = useRef(pps)
  ppsRef.current = pps
  const scroller = useRef<HTMLDivElement>(null)
  const lastProg = useRef(-1)
  const [vw, setVw] = useState(390)
  useThumbVersion()

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const ro = new ResizeObserver(() => setVw(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Playhead → scroll position (playback, undo, zoom). Our own scrolls are ignored in onScroll.
  const follow = () => {
    const el = scroller.current
    if (!el) return
    const x = Math.round((editorStore.getState().playhead / 1e6) * ppsRef.current)
    if (Math.abs(el.scrollLeft - x) < 1) return
    lastProg.current = x
    el.scrollLeft = x
  }
  useEffect(() => editorStore.subscribe((s, p) => s.playhead !== p.playhead && !touching.current && follow()), [])
  useLayoutEffect(follow, [pps, vw])

  const touching = useRef(false)
  const onScroll = () => {
    const el = scroller.current
    if (!el || Math.abs(el.scrollLeft - lastProg.current) < 1) return
    lastProg.current = -1
    const st = editorStore.getState()
    if (st.playing) st.setPlaying(false)
    const t = Math.round((el.scrollLeft / ppsRef.current) * 1e6)
    st.setPlayhead(Math.max(0, Math.min(projectDuration(st.project), t)))
  }

  // Pinch to zoom (two fingers), keeping the playhead in place.
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    let pinch: { d: number; pps: number } | null = null
    const dist = (e: TouchEvent) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY)
    const start = (e: TouchEvent) => {
      touching.current = true
      if (e.touches.length === 2) pinch = { d: dist(e), pps: ppsRef.current }
    }
    const move = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return
      e.preventDefault()
      setPps(Math.max(MIN_PPS, Math.min(MAX_PPS, (pinch.pps * dist(e)) / pinch.d)))
    }
    const end = (e: TouchEvent) => {
      if (e.touches.length < 2) pinch = null
      if (!e.touches.length) touching.current = false
    }
    el.addEventListener('touchstart', start, { passive: true })
    el.addEventListener('touchmove', move, { passive: false })
    el.addEventListener('touchend', end)
    el.addEventListener('touchcancel', end)
    // Trackpad pinch / ctrl+wheel in a browser.
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      setPps((v) => Math.max(MIN_PPS, Math.min(MAX_PPS, v * Math.exp(-e.deltaY / 200))))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      el.removeEventListener('touchstart', start)
      el.removeEventListener('touchmove', move)
      el.removeEventListener('touchend', end)
      el.removeEventListener('touchcancel', end)
      el.removeEventListener('wheel', wheel)
    }
  }, [])

  const duration = projectDuration(project)
  const pad = Math.round(vw / 2)
  const width = pad * 2 + Math.ceil((duration / 1e6) * pps)
  const mainId = project.tracks.find((t) => t.kind === 'video')?.id
  const rows = project.tracks.filter((t) => t.id === mainId || Object.values(project.clips).some((c) => c.trackId === t.id))

  return (
    <div className="m-tl-wrap">
      <div className="m-tl" ref={scroller} onScroll={onScroll} data-testid="m-timeline" data-pps={pps}>
        <div className="m-tl__inner" style={{ width }} onClick={(e) => e.target === e.currentTarget && editorStore.getState().clearSelection()}>
          <Ruler pad={pad} pps={pps} duration={duration} />
          {rows.map((tr) => (
            <div key={tr.id} className={`m-row${tr.id === mainId ? ' m-row--main' : ''} m-row--${tr.kind}`} onClick={(e) => e.target === e.currentTarget && editorStore.getState().clearSelection()}>
              {Object.values(project.clips)
                .filter((c) => c.trackId === tr.id)
                .map((c) => (
                  <ClipView key={c.id} clip={c} project={project} pad={pad} pps={pps} selected={selection.includes(c.id)} main={tr.id === mainId} />
                ))}
            </div>
          ))}
          {!duration && <div className="m-tl__hint">Tap Add to bring in videos and photos</div>}
        </div>
      </div>
      <div className="m-playhead" aria-hidden />
    </div>
  )
}

function Ruler({ pad, pps, duration }: { pad: number; pps: number; duration: number }) {
  // A label every 1/2/5/10/30/60 s, whichever keeps labels ≥ 56 px apart.
  const step = [1, 2, 5, 10, 30, 60, 120, 300].find((s) => s * pps >= 56) ?? 600
  const n = Math.floor(duration / 1e6 / step) + 1
  return (
    <div className="m-ruler">
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className="m-ruler__tick" style={{ left: pad + i * step * pps }}>
          {fmt(i * step)}
        </span>
      ))}
    </div>
  )
}

function fmt(s: number): string {
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function ClipView({ clip, project, pad, pps, selected, main }: { clip: Clip; project: Project; pad: number; pps: number; selected: boolean; main: boolean }) {
  const left = pad + (clip.start / 1e6) * pps
  const w = Math.max(2, (clip.duration / 1e6) * pps)
  const media = 'mediaId' in clip ? project.media[clip.mediaId] : undefined
  const tiles: { x: number; src: string | null }[] = []
  if (media && (media.kind === 'video' || media.kind === 'image') && clip.type !== 'audio') {
    const speed = 'speed' in clip ? clip.speed : 1
    const sourceIn = 'sourceIn' in clip ? clip.sourceIn : 0
    for (let x = 0; x < w; x += TILE) {
      const tt = ((x + TILE / 2) / pps) * 1e6
      tiles.push({ x, src: thumbAt(media, (sourceIn + tt * speed) / 1e6) })
    }
  }
  return (
    <div
      className={`m-clip m-clip--${clip.type}${selected ? ' m-clip--selected' : ''}`}
      style={{ left, width: w }}
      data-testid="m-clip"
      data-clip-id={clip.id}
      data-start={clip.start}
      data-duration={clip.duration}
      onClick={(e) => {
        e.stopPropagation()
        editorStore.getState().select([clip.id])
      }}
    >
      {tiles.map((t) => (
        <span key={t.x} className="m-clip__tile" style={{ left: t.x, width: TILE, backgroundImage: t.src ? `url("${t.src}")` : undefined }} />
      ))}
      {!main && <span className="m-clip__label">{media?.name ?? clip.type}</span>}
      {'speed' in clip && clip.speed !== 1 && <span className="m-clip__badge">{clip.speed}×</span>}
      {selected && (
        <>
          <TrimHandle clipId={clip.id} side="start" pps={pps} />
          <TrimHandle clipId={clip.id} side="end" pps={pps} />
        </>
      )}
    </div>
  )
}

let gesture = 0

/**
 * Drag to trim. Each move re-derives the wanted duration from the clip as it
 * was when the drag began, then trims the CURRENT clip by the difference, so it
 * works while the main track re-packs under the finger. Past the media's end
 * the trim stops at the last valid position (binary search over failed edits).
 */
function TrimHandle({ clipId, side, pps }: { clipId: Id; side: 'start' | 'end'; pps: number }) {
  const drag = useRef<{ x: number; duration: number; key: string; good: number } | null>(null)
  const trimTo = (dt: number): boolean => {
    const d = drag.current!
    const want = side === 'start' ? d.duration - dt : d.duration + dt
    const r = editorStore.getState().apply(
      'Trim',
      (p) => {
        const c = p.clips[clipId]
        if (!c) throw new Error('gone')
        if (side === 'start') trimClipStart(p, clipId, c.start + c.duration - want)
        else trimClipEnd(p, clipId, c.start + want)
      },
      { mergeKey: d.key }
    )
    return r.ok
  }
  return (
    <span
      className={`m-trim m-trim--${side}`}
      data-testid={`m-trim-${side}`}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => {
        e.stopPropagation()
        const c = editorStore.getState().project.clips[clipId]
        if (!c) return
        ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
        drag.current = { x: e.clientX, duration: c.duration, key: `trim-${clipId}-${++gesture}`, good: 0 }
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d) return
        const dt = Math.round(((e.clientX - d.x) / pps) * 1e6)
        if (dt === d.good) return
        if (trimTo(dt)) {
          d.good = dt
          return
        }
        // Went past a limit: get as close as the edit allows.
        let ok = d.good
        let bad = dt
        for (let i = 0; i < 12 && Math.abs(bad - ok) > 1000; i++) {
          const mid = Math.round((ok + bad) / 2)
          if (trimTo(mid)) ok = mid
          else bad = mid
        }
        d.good = ok
      }}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
    />
  )
}
