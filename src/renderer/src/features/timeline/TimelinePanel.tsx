/**
 * Multitrack timeline.
 *
 * - Track headers: lock / hide / mute / solo / rename / reorder (grip drag or menu) / delete.
 * - Clips: click, shift/cmd-click and marquee (box) selection; drag to move in
 *   time and across tracks (or into a new track above/below); trim by edges
 *   (ripple when ripple mode is on); dropping on a taken spot on another
 *   track ripple-inserts there (everything after moves right on all tracks,
 *   see core/timeline/rippleInsert.ts); all positions land on frame boundaries
 *   unless snapped to an edit point. Snapping (N) to clip edges, markers and
 *   the playhead; hold Alt while dragging to bypass it.
 * - Ruler: scrub (frame-accurate), markers (drag to move, double-click to
 *   rename, context menu for colour/delete).
 * - Zoom: buttons/slider/⌘-wheel anchored at the cursor or playhead, zoom to fit.
 * - Performance: only clips and ticks inside (or one viewport around) the
 *   visible window are rendered; clip views are memoized.
 */
import { BetweenVerticalStart, Magnet, Maximize2, MapPin, Scissors, Snowflake, Trash2, Film, Type, Music, ZoomIn, ZoomOut, WrapText, SlidersHorizontal, ScanFace } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { clipEnd, projectDuration, trackAcceptsClip, trackIndex } from '@core/model/queries'
import { formatTimecode, snapToFrame, type Micros } from '@core/model/time'
import type { Clip, Id, Marker, Track } from '@core/model/types'
import { addTrack, groupClips, moveClips, moveTrack, removeMarker, setClipsEnabled, trimClipEnd, trimClipStart, ungroupClips, updateMarker } from '@core/timeline/operations'
import { clipsInBox, visibleRange } from '@core/timeline/navigation'
import { addAdjustmentLayer, adjustmentSpan } from '@core/timeline/adjustment'
import { addBlurRegion, blurRegionSpan } from '@core/timeline/blurRegion'
import { useBlurDraw } from '../mask/BlurRegionOverlay'
import { newTrackIndex, placeMediaSequence, trackKindForClipType } from '@core/timeline/placement'
import { collectSnapPoints, snapEdges } from '@core/timeline/snapping'
import { insertPointFor, rippleInsertClips, type RippleInsertResult } from '@core/timeline/rippleInsert'
import { MAX_ZOOM, MIN_ZOOM } from '@core/store/editorStore'
import { editorStore, useEditor } from '../../state/editor'
import { TIMELINE_ZOOM_FIT_EVENT, runCommand, toastInserted } from '../../app/commands'
import { IconButton } from '../../ui/IconButton'
import { openContextMenu } from '../../ui/ContextMenu'
import { useEditTemplates } from '../templates/editTemplatesState'
import { formatCombo, getShortcuts } from '../../platform/shortcuts'
import { importDroppedFiles, placeOnTimeline } from '../library/importMedia'
import { SOUND_DRAG_TYPE, decodeSoundRef, mediaForPath, soundFilePath } from '../effects/soundDrag'
import { toast } from '../../state/ui'
import { ClipView, type ClipDragKind } from './ClipView'
import { TrackHeader, applyOrToast } from './TrackHeader'
import { HEADER_W, RULER_H, SNAP_PX, TRACK_H, fitZoom, maxZoomFor, toT, toX, visibleTicks } from './geometry'
import { TransitionBadges } from './TransitionBadges'
import { ASSET_DRAG_TYPE, activeAssetDrag, assetDropTarget, clearAssetDrag, decodeAssetRef, dropAsset, type AssetDropTarget } from '../effects/assetDrag'

export const MEDIA_DRAG_TYPE = 'application/x-creatorland-media'

const MARKER_COLORS = [
  { name: 'Orange', value: '#f5a524' },
  { name: 'Red', value: '#f05252' },
  { name: 'Green', value: '#3ecf8e' },
  { name: 'Blue', value: '#4c8dff' },
  { name: 'Purple', value: '#a970ff' }
]

let gestureSeq = 0
const nextKey = (p: string) => `${p}-${++gestureSeq}`

/** Display label for a command's first shortcut (live; customizable). */
const sc = (cmd: Parameters<typeof runCommand>[0]) => {
  const c = getShortcuts()[cmd][0]
  return c ? formatCombo(c) : undefined
}

interface DragState {
  kind: ClipDragKind
  ids: Id[]
  originX: number
  originY: number
  originScroll: number
  originTrackIndex: number
  /** Primary clip (the one grabbed) start/end at gesture start. */
  clipStart: Micros
  clipEnd: Micros
  appliedDelta: Micros
  appliedTrackDelta: number
  key: string
  edges: Micros[]
  snapPoints: Micros[]
  moved: boolean
  /** Pointer is above the first / below the last track: drop creates a new track there. */
  newTrack: 'above' | 'below' | null
  /** Earliest start of the dragged clips at gesture start. */
  anchorStart: Micros
  /** Pointer is over an occupied spot on another track: dropping ripple-inserts there. */
  insert: InsertHint | null
}

interface InsertHint {
  trackId: Id
  at: Micros
  /** Length of the dragged clips (the room the insert makes). */
  length: Micros
}

interface Marquee {
  x0: number
  y0: number
  x1: number
  y1: number
  base: Id[]
}

const trackKindFor = (c: Clip) => trackKindForClipType(c.type)

export function TimelinePanel() {
  const project = useEditor((s) => s.project)
  const pps = useEditor((s) => s.pxPerSecond)
  const playhead = useEditor((s) => s.playhead)
  const selection = useEditor((s) => s.selection.clipIds)
  const rippleMode = useEditor((s) => s.rippleMode)
  const snapping = useEditor((s) => s.snapping)
  const scrollRef = useRef<HTMLDivElement>(null)
  const drag = useRef<DragState | null>(null)
  const [snapLine, setSnapLine] = useState<Micros | null>(null)
  const [newTrackHint, setNewTrackHint] = useState<'above' | 'below' | null>(null)
  const [insertHint, setInsertHint] = useState<InsertHint | null>(null)
  const [marquee, setMarquee] = useState<Marquee | null>(null)
  const [view, setView] = useState({ left: 0, width: 1200, top: 0, height: 300 })
  const [renamingMarker, setRenamingMarker] = useState<Id | null>(null)
  const [reorder, setReorder] = useState<{ id: Id; y: number; target: number } | null>(null)
  const [assetHint, setAssetHint] = useState<AssetDropTarget | null>(null)
  const zoomAnchor = useRef<{ t: Micros; screenX: number } | null>(null)
  const prevPps = useRef(pps)
  const fps = project.settings.fps
  const duration = projectDuration(project)
  const selectedSet = useMemo(() => new Set(selection), [selection])
  const contentWidth = Math.max(toX(duration, pps) + 600, 2000)

  // Cap zoom for very long timelines (layout width limit).
  useEffect(() => {
    const cap = Math.min(MAX_ZOOM, maxZoomFor(duration))
    if (pps > cap) editorStore.getState().setZoom(cap)
  }, [duration, pps])

  /** Clips per track, sorted by start (for binary-search virtualization). */
  const clipsByTrack = useMemo(() => {
    const m = new Map<Id, Clip[]>()
    for (const c of Object.values(project.clips)) {
      const arr = m.get(c.trackId)
      if (arr) arr.push(c)
      else m.set(c.trackId, [c])
    }
    for (const arr of m.values()) arr.sort((a, b) => a.start - b.start)
    return m
  }, [project.clips])

  const trackTops = useMemo(() => {
    let y = 0
    return project.tracks.map((t) => {
      const top = y
      y += TRACK_H[t.kind]
      return { id: t.id, top, height: TRACK_H[t.kind] }
    })
  }, [project.tracks])
  const totalTracksH = trackTops.reduce((h, t) => h + t.height, 0)

  // --- viewport tracking (virtualization) ---
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    let raf = 0
    const update = () => {
      raf = 0
      setView((v) => {
        const n = { left: el.scrollLeft, width: Math.max(0, el.clientWidth - HEADER_W), top: el.scrollTop, height: el.clientHeight }
        return v.left === n.left && v.width === n.width && v.top === n.top && v.height === n.height ? v : n
      })
    }
    const schedule = () => void (raf ||= requestAnimationFrame(update))
    update()
    el.addEventListener('scroll', schedule, { passive: true })
    const ro = new ResizeObserver(schedule)
    ro.observe(el)
    return () => {
      el.removeEventListener('scroll', schedule)
      ro.disconnect()
      if (raf) cancelAnimationFrame(raf)
    }
  }, [])

  // Render one extra viewport on each side so fast scrolling doesn't show gaps.
  const view0 = toT(Math.max(0, view.left - view.width), pps)
  const view1 = toT(view.left + 2 * view.width, pps)
  const drawView0 = toT(view.left, pps)
  const drawView1 = toT(view.left + view.width, pps)

  // --- zoom anchoring: keep the anchor time under the same screen x ---
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el || prevPps.current === pps) return
    const old = prevPps.current
    prevPps.current = pps
    let anchor = zoomAnchor.current
    zoomAnchor.current = null
    if (!anchor) {
      const ph = editorStore.getState().playhead
      const phX = toX(ph, old) - el.scrollLeft
      anchor = phX >= 0 && phX <= el.clientWidth - HEADER_W ? { t: ph, screenX: phX } : { t: toT(el.scrollLeft, old), screenX: 0 }
    }
    el.scrollLeft = Math.max(0, toX(anchor.t, pps) - anchor.screenX)
  }, [pps])

  // Zoom to fit (command / button).
  useEffect(() => {
    const fit = () => {
      const el = scrollRef.current
      if (!el) return
      const d = projectDuration(editorStore.getState().project)
      zoomAnchor.current = { t: 0, screenX: 0 }
      editorStore.getState().setZoom(Math.min(fitZoom(d, el.clientWidth - HEADER_W), maxZoomFor(d)))
      el.scrollLeft = 0
    }
    window.addEventListener(TIMELINE_ZOOM_FIT_EVENT, fit)
    return () => window.removeEventListener(TIMELINE_ZOOM_FIT_EVENT, fit)
  }, [])

  // Keep the playhead in view while playing, and when it jumps off-screen (edit-point navigation).
  useEffect(() => {
    const el = scrollRef.current
    if (!el || drag.current) return
    const x = toX(playhead, pps)
    const w = el.clientWidth - HEADER_W
    if (editorStore.getState().playing) {
      if (x > el.scrollLeft + w - 40) el.scrollLeft = x - 80
    } else if (x < el.scrollLeft || x > el.scrollLeft + w) {
      el.scrollLeft = Math.max(0, x - w / 2)
    }
    // Only playhead moves trigger this; zoom keeps its own anchor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playhead])

  /** Timeline time under a clientX (accounts for scroll and header). */
  const timeAt = useCallback(
    (clientX: number) => {
      const el = scrollRef.current!
      const r = el.getBoundingClientRect()
      return Math.max(0, toT(clientX - r.left - HEADER_W + el.scrollLeft, pps))
    },
    [pps]
  )
  /** Click-to-seek: stop playback and move the playhead (frame-snapped) to the time under clientX. */
  const seekToClientX = useCallback((clientX: number) => {
    const el = scrollRef.current
    if (!el) return
    const st = editorStore.getState()
    const x = clientX - el.getBoundingClientRect().left - HEADER_W + el.scrollLeft
    st.setPlaying(false)
    st.setPlayhead(snapToFrame(Math.max(0, toT(x, st.pxPerSecond)), st.project.settings.fps))
  }, [])
  /** Track index under clientY; -1 above the first track, tracks.length below the last. */
  const rawTrackIndexAt = useCallback(
    (clientY: number) => {
      const el = scrollRef.current!
      const y = clientY - el.getBoundingClientRect().top - RULER_H + el.scrollTop
      if (y < 0) return -1
      const i = trackTops.findIndex((t) => y >= t.top && y < t.top + t.height)
      return i < 0 ? trackTops.length : i
    },
    [trackTops]
  )

  /** Scroll when dragging near the viewport edges. */
  const autoScroll = (clientX: number, clientY: number) => {
    const el = scrollRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const edge = 36
    if (clientX > r.right - edge) el.scrollLeft += 24
    else if (clientX < r.left + HEADER_W + edge) el.scrollLeft -= 24
    if (clientY > r.bottom - edge) el.scrollTop += 16
    else if (clientY < r.top + RULER_H + edge) el.scrollTop -= 16
  }

  // --- ruler scrubbing (frame-accurate) ---
  const onRulerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.preventDefault()
    const st = editorStore.getState()
    st.setPlaying(false)
    st.setPlayhead(snapToFrame(timeAt(e.clientX), fps))
    const move = (ev: PointerEvent) => st.setPlayhead(snapToFrame(timeAt(ev.clientX), fps))
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  // --- markers: drag to move, click to jump, double-click to rename, menu ---
  const onMarkerDown = (m: Marker) => (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    const key = nextKey('marker')
    const x0 = e.clientX
    let moved = false
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - x0) < 3) return
      moved = true
      editorStore.getState().apply('Move marker', (p) => updateMarker(p, m.id, { time: snapToFrame(timeAt(ev.clientX), fps) }), { mergeKey: key })
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      if (!moved) editorStore.getState().setPlayhead(m.time)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  const markerMenu = (m: Marker) => (e: React.MouseEvent) => {
    e.stopPropagation()
    openContextMenu(e, [
      { label: 'Rename marker', onSelect: () => setRenamingMarker(m.id) },
      ...MARKER_COLORS.map((c) => ({ label: `${m.color === c.value ? '✓ ' : ''}${c.name}`, onSelect: () => applyOrToast('Marker colour', (p) => updateMarker(p, m.id, { color: c.value })) })),
      'separator' as const,
      { label: 'Delete marker', danger: true, onSelect: () => applyOrToast('Delete marker', (p) => removeMarker(p, m.id)) }
    ])
  }

  // --- clip drag (move / trim) ---
  const onClipPointerDown = useCallback(
    (e: React.PointerEvent, clip: Clip, kind: ClipDragKind) => {
      if (e.button !== 0) return
      e.stopPropagation()
      const st = editorStore.getState()
      const p = st.project
      const additive = e.shiftKey || e.metaKey || e.ctrlKey
      if (additive) {
        st.select([clip.id], { additive: true })
        return
      }
      if (!st.selection.clipIds.includes(clip.id)) st.select([clip.id])
      const ids = kind === 'move' ? editorStore.getState().selection.clipIds : [clip.id]
      const clips = ids.map((id) => p.clips[id]).filter(Boolean)
      drag.current = {
        kind,
        ids,
        originX: e.clientX,
        originY: e.clientY,
        originScroll: scrollRef.current?.scrollLeft ?? 0,
        originTrackIndex: trackIndex(p, clip.trackId),
        clipStart: clip.start,
        clipEnd: clipEnd(clip),
        appliedDelta: 0,
        appliedTrackDelta: 0,
        key: nextKey('drag'),
        edges: kind === 'move' ? clips.flatMap((c) => [c.start, clipEnd(c)]) : kind === 'trim-start' ? [clip.start] : [clipEnd(clip)],
        snapPoints: collectSnapPoints(p, { playhead: st.playhead, exclude: new Set(ids) }),
        moved: false,
        newTrack: null,
        anchorStart: clips.length ? Math.min(...clips.map((c) => c.start)) : clip.start,
        insert: null
      }
      const target = e.currentTarget as HTMLElement
      target.setPointerCapture(e.pointerId)
      const fpsNow = p.settings.fps
      const move = (ev: PointerEvent) => {
        const d = drag.current
        if (!d) return
        if (!d.moved && Math.abs(ev.clientX - d.originX) < 3 && Math.abs(ev.clientY - d.originY) < 3) return
        d.moved = true
        autoScroll(ev.clientX, ev.clientY)
        const s = editorStore.getState()
        const scrollDx = (scrollRef.current?.scrollLeft ?? 0) - d.originScroll
        let delta = toT(ev.clientX - d.originX + scrollDx, s.pxPerSecond)
        const snap = ev.altKey || !s.snapping ? { delta: 0, point: null } : snapEdges(d.edges.map((x) => x + delta), d.snapPoints, toT(SNAP_PX, s.pxPerSecond))
        if (snap.point !== null) delta += snap.delta
        else {
          // Land on a frame boundary.
          const edge = d.kind === 'trim-end' ? d.clipEnd : d.clipStart
          delta = snapToFrame(edge + delta, fpsNow) - edge
        }
        setSnapLine(snap.point)
        if (d.kind === 'move') {
          const raw = rawTrackIndexAt(ev.clientY)
          const sameTrack = new Set(d.ids.map((id) => s.project.clips[id]?.trackId)).size === 1
          d.newTrack = sameTrack && raw < 0 ? 'above' : sameTrack && raw >= s.project.tracks.length ? 'below' : null
          setNewTrackHint(d.newTrack)
          const targetIndex = Math.min(Math.max(raw, 0), s.project.tracks.length - 1)
          const trackDelta = targetIndex - d.originTrackIndex
          const dd = delta - d.appliedDelta
          const dt = d.newTrack ? 0 : trackDelta - d.appliedTrackDelta
          // Back on the clips' own track (or heading for a new one): no insert.
          if (dt === 0 && d.insert) {
            d.insert = null
            setInsertHint(null)
          }
          if (dd === 0 && dt === 0) return
          const r = s.apply('Move clips', (pr) => moveClips(pr, d.ids, dd, dt), { mergeKey: d.key })
          if (r.ok) {
            d.appliedDelta = delta
            d.appliedTrackDelta += dt
            if (d.insert) {
              d.insert = null
              setInsertHint(null)
            }
          } else {
            if (dd !== 0) {
              // Track change blocked: try horizontal only.
              const r2 = s.apply('Move clips', (pr) => moveClips(pr, d.ids, dd, 0), { mergeKey: d.key })
              if (r2.ok) d.appliedDelta = delta
            }
            // The spot on the other track is taken: dropping there inserts and pushes everything after it right.
            const pr = editorStore.getState().project
            const target = pr.tracks[targetIndex]
            const sameTrack = new Set(d.ids.map((id) => pr.clips[id]?.trackId)).size === 1
            const fits = target && !target.locked && d.ids.every((id) => pr.clips[id] && trackAcceptsClip(target.kind, pr.clips[id].type))
            if (dt !== 0 && sameTrack && fits) {
              const at = insertPointFor(pr, target.id, d.anchorStart + delta, new Set(d.ids))
              if (d.insert?.trackId !== target.id || d.insert.at !== at) {
                const moving = d.ids.map((id) => pr.clips[id])
                const length = Math.max(...moving.map(clipEnd)) - Math.min(...moving.map((c) => c.start))
                d.insert = { trackId: target.id, at, length }
                setInsertHint(d.insert)
              }
            } else if (d.insert) {
              d.insert = null
              setInsertHint(null)
            }
          }
        } else if (d.kind === 'trim-start') {
          s.apply('Trim clip', (pr) => trimClipStart(pr, d.ids[0], d.clipStart + delta, { ripple: s.rippleMode }), { mergeKey: d.key })
        } else {
          s.apply('Trim clip', (pr) => trimClipEnd(pr, d.ids[0], d.clipEnd + delta, { ripple: s.rippleMode }), { mergeKey: d.key })
        }
      }
      const up = () => {
        const d = drag.current
        drag.current = null
        setSnapLine(null)
        setNewTrackHint(null)
        setInsertHint(null)
        target.removeEventListener('pointermove', move)
        target.removeEventListener('pointerup', up)
        target.removeEventListener('pointercancel', up)
        // A plain click on a clip (no drag) also seeks to the clicked time.
        if (d && !d.moved && d.kind === 'move') seekToClientX(d.originX)
        if (d?.kind === 'move' && d.moved && d.insert) {
          const ins = d.insert
          const r = applyOrToast('Insert clip', (pr) => rippleInsertClips(pr, d.ids, ins.trackId, ins.at), d.key)
          if (r.ok) toastInserted(r.value as RippleInsertResult, fpsNow)
        }
        if (d?.kind === 'move' && d.newTrack) {
          const where = d.newTrack
          applyOrToast(
            'Move clips',
            (pr) => {
              const first = pr.clips[d.ids[0]]
              const kind = trackKindFor(first)
              if (d.ids.some((id) => trackKindFor(pr.clips[id]) !== kind)) throw new Error('Clips of different kinds need separate tracks')
              const t = addTrack(pr, kind, newTrackIndex(pr, kind, where))
              moveClips(pr, d.ids, 0, trackIndex(pr, t.id) - trackIndex(pr, first.trackId))
            },
            d.key
          )
        }
      }
      target.addEventListener('pointermove', move)
      target.addEventListener('pointerup', up)
      target.addEventListener('pointercancel', up)
    },
    [rawTrackIndexAt, seekToClientX]
  )

  const onClipContextMenu = useCallback((e: React.MouseEvent, clip: Clip) => {
    const st = editorStore.getState()
    if (!st.selection.clipIds.includes(clip.id)) st.select([clip.id])
    const ids = editorStore.getState().selection.clipIds
    const p = editorStore.getState().project
    const grouped = ids.some((id) => p.clips[id]?.groupId)
    openContextMenu(e, [
      { label: 'Split at playhead', shortcut: sc('split'), onSelect: () => runCommand('split') },
      ...(clip.type === 'video' ? [{ label: 'Freeze frame', shortcut: sc('freezeFrame'), onSelect: () => runCommand('freezeFrame') }] : []),
      { label: 'Insert at playhead', shortcut: sc('insertAtPlayhead'), onSelect: () => runCommand('insertAtPlayhead') },
      ...(clip.type === 'video' || clip.type === 'image' || clip.type === 'audio' ? [{ label: 'Replace clip…', onSelect: () => useEditTemplates.getState().openReplace(clip.id) }] : []),
      { label: 'Duplicate', shortcut: sc('duplicate'), onSelect: () => runCommand('duplicate') },
      { label: 'Copy', shortcut: sc('copy'), onSelect: () => runCommand('copy') },
      { label: 'Cut', shortcut: sc('cut'), onSelect: () => runCommand('cut') },
      'separator',
      { label: clip.enabled ? 'Disable clip' : 'Enable clip', onSelect: () => applyOrToast(clip.enabled ? 'Disable clip' : 'Enable clip', (pr) => setClipsEnabled(pr, ids, !clip.enabled)) },
      grouped ? { label: 'Ungroup', onSelect: () => applyOrToast('Ungroup', (pr) => ungroupClips(pr, ids)) } : { label: 'Group', disabled: ids.length < 2, onSelect: () => applyOrToast('Group', (pr) => void groupClips(pr, ids)) },
      'separator',
      { label: 'Delete', shortcut: sc('delete'), danger: true, onSelect: () => runCommand('delete') },
      { label: 'Ripple delete', shortcut: sc('rippleDelete'), danger: true, onSelect: () => runCommand('rippleDelete') }
    ])
  }, [])

  // --- marquee (box) selection on empty lane space ---
  const lanesRef = useRef<HTMLDivElement>(null)
  const onLanesPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    const el = e.target as HTMLElement
    if (!(el === e.currentTarget || el.classList.contains('lane'))) return
    const lanes = lanesRef.current!
    const additive = e.shiftKey || e.metaKey || e.ctrlKey
    const st = editorStore.getState()
    const base = additive ? st.selection.clipIds : []
    const local = (cx: number, cy: number) => {
      const r = lanes.getBoundingClientRect()
      return { x: Math.max(0, cx - r.left), y: Math.max(0, cy - r.top) }
    }
    const o = local(e.clientX, e.clientY)
    let m: Marquee = { x0: o.x, y0: o.y, x1: o.x, y1: o.y, base }
    let moved = false
    lanes.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent) => {
      const pt = local(ev.clientX, ev.clientY)
      if (!moved && Math.abs(pt.x - m.x0) < 3 && Math.abs(pt.y - m.y0) < 3) return
      moved = true
      autoScroll(ev.clientX, ev.clientY)
      m = { ...m, x1: pt.x, y1: pt.y }
      setMarquee(m)
      const s = editorStore.getState()
      const ya = Math.min(m.y0, m.y1)
      const yb = Math.max(m.y0, m.y1)
      const tracks = trackTops.filter((t) => t.top < yb && t.top + t.height > ya).map((t) => t.id)
      const hits = clipsInBox(s.project, toT(m.x0, s.pxPerSecond), toT(m.x1, s.pxPerSecond), tracks)
      s.select([...new Set([...base, ...hits])])
    }
    const up = () => {
      lanes.removeEventListener('pointermove', move)
      lanes.removeEventListener('pointerup', up)
      lanes.removeEventListener('pointercancel', up)
      setMarquee(null)
      if (!moved) {
        // A click (not a box-select drag) on empty track space seeks there.
        if (!additive) editorStore.getState().clearSelection()
        seekToClientX(e.clientX)
      }
    }
    lanes.addEventListener('pointermove', move)
    lanes.addEventListener('pointerup', up)
    lanes.addEventListener('pointercancel', up)
  }

  // --- track reorder by dragging the header grip ---
  const onReorderStart = useCallback(
    (e: React.PointerEvent, track: Track) => {
      if (e.button !== 0) return
      e.preventDefault()
      e.stopPropagation()
      const from = trackTops.findIndex((t) => t.id === track.id)
      const el = scrollRef.current!
      const targetFor = (cy: number) => {
        const y = cy - el.getBoundingClientRect().top - RULER_H + el.scrollTop
        let i = 0
        while (i < trackTops.length && y > trackTops[i].top + trackTops[i].height / 2) i++
        return i // insertion slot 0..n
      }
      const move = (ev: PointerEvent) => setReorder({ id: track.id, y: ev.clientY, target: targetFor(ev.clientY) })
      const up = (ev: PointerEvent) => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        setReorder(null)
        const slot = targetFor(ev.clientY)
        const to = slot > from ? slot - 1 : slot
        if (to !== from) applyOrToast('Move track', (p) => moveTrack(p, track.id, to))
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
    },
    [trackTops]
  )

  // --- library items (transitions, effects, filters, stickers, text): where would they land? ---
  /** Pixels around a cut that still count as "on the cut" when dropping a transition. */
  const CUT_REACH_PX = 30
  const assetTargetAt = (clientX: number, clientY: number, ref = activeAssetDrag()) => {
    if (!ref) return null
    const p = editorStore.getState().project
    const raw = rawTrackIndexAt(clientY)
    const trackId = p.tracks[raw]?.id ?? null
    return assetDropTarget(p, ref, snapToFrame(timeAt(clientX), fps), trackId, toT(CUT_REACH_PX, pps))
  }
  useEffect(() => {
    // A library drag that ends anywhere (dropped elsewhere, cancelled) clears the drop highlight.
    const end = () => setAssetHint(null)
    window.addEventListener('dragend', end)
    window.addEventListener('drop', end)
    return () => {
      window.removeEventListener('dragend', end)
      window.removeEventListener('drop', end)
    }
  }, [])
  const onAssetDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    const t = assetTargetAt(e.clientX, e.clientY)
    setAssetHint((old) => {
      if (!t || !old || t.kind !== old.kind) return t
      if (t.kind === 'cut' && old.kind === 'cut') return t.cut.toClipId === old.cut.toClipId ? old : t
      if (t.kind === 'clip' && old.kind === 'clip') return t.clip.id === old.clip.id ? old : t
      return t
    })
  }

  // --- drop media from the library, or files from Finder (imported first) ---
  const onDrop = (e: React.DragEvent) => {
    const asset = decodeAssetRef(e.dataTransfer.getData(ASSET_DRAG_TYPE))
    if (asset) {
      e.preventDefault()
      e.stopPropagation()
      setAssetHint(null)
      clearAssetDrag()
      void dropAsset(asset, assetTargetAt(e.clientX, e.clientY, asset))
      return
    }
    const mediaId = e.dataTransfer.getData(MEDIA_DRAG_TYPE)
    const sound = decodeSoundRef(e.dataTransfer.getData(SOUND_DRAG_TYPE))
    const files = e.dataTransfer.files
    if (!mediaId && !sound && !files.length) return
    e.preventDefault()
    e.stopPropagation()
    const start = snapToFrame(timeAt(e.clientX), fps)
    const raw = rawTrackIndexAt(e.clientY)
    const place = {
      at: start,
      preferTrackId: project.tracks[raw]?.id,
      newTrack: raw < 0 ? ('above' as const) : raw >= project.tracks.length ? ('below' as const) : undefined
    }
    if (sound) {
      // Sounds tab: resolve the sound to a file, import it, then place it where it was dropped.
      void soundFilePath(sound)
        .then(mediaForPath)
        .then((media) => {
          if (media) placeOnTimeline([media], place)
        })
        .catch((err: unknown) => toast(err instanceof Error ? err.message : String(err), 'error'))
      return
    }
    if (!mediaId) {
      void importDroppedFiles(files, place)
      return
    }
    const media = project.media[mediaId]
    if (!media) return
    const r = applyOrToast(`Add ${media.name}`, (p) => placeMediaSequence(p, [media], start, place))
    if (r.ok) editorStore.getState().select(r.value as Id[])
  }

  const ticks = useMemo(() => visibleTicks(pps, fps, Math.max(0, view.left - 100), view.left + view.width + 100), [pps, fps, view.left, view.width])

  const setZoomAt = (next: number, clientX?: number) => {
    const el = scrollRef.current
    if (el && clientX !== undefined) {
      const screenX = clientX - el.getBoundingClientRect().left - HEADER_W
      zoomAnchor.current = { t: toT(el.scrollLeft + screenX, pps), screenX }
    }
    editorStore.getState().setZoom(Math.min(next, maxZoomFor(duration)))
  }

  const zoomSlider = (Math.log(pps / MIN_ZOOM) / Math.log(MAX_ZOOM / MIN_ZOOM)) * 100

  return (
    <section className="panel timeline" aria-label="Timeline">
      <div className="timeline__toolbar">
        <IconButton icon={<Scissors size={15} />} label="Split" shortcut={sc('split')} onClick={() => runCommand('split')} />
        <IconButton icon={<Snowflake size={15} />} label="Freeze frame" shortcut={sc('freezeFrame')} className="timeline__freeze" onClick={() => runCommand('freezeFrame')} />
        <IconButton
          icon={<BetweenVerticalStart size={15} />}
          label="Insert at playhead: put the selected clip here and push everything after it right (or drag a clip onto a taken spot on another track)"
          shortcut={sc('insertAtPlayhead')}
          className="timeline__insert"
          onClick={() => runCommand('insertAtPlayhead')}
          disabled={!selection.length}
        />
        <IconButton icon={<Trash2 size={15} />} label={rippleMode ? 'Delete (ripple)' : 'Delete'} shortcut={sc('delete')} onClick={() => runCommand('delete')} disabled={!selection.length} />
        <IconButton icon={<MapPin size={15} />} label="Add marker" shortcut={sc('addMarker')} onClick={() => runCommand('addMarker')} />
        <span className="toolbar__divider" />
        <IconButton icon={<WrapText size={15} />} label={rippleMode ? 'Ripple editing on: trims and deletes close gaps' : 'Ripple editing off'} shortcut={sc('toggleRipple')} active={rippleMode} className="timeline__ripple" onClick={() => runCommand('toggleRipple')} />
        <IconButton icon={<Magnet size={15} />} label={snapping ? 'Snapping on (hold ⌥ to bypass)' : 'Snapping off'} shortcut={sc('toggleSnapping')} active={snapping} className="timeline__snap" onClick={() => runCommand('toggleSnapping')} />
        <span className="toolbar__divider" />
        <button type="button" className="btn" onClick={() => applyOrToast('Add video track', (p) => void addTrack(p, 'video'))} data-tooltip="Add a video/photo track on top">
          <Film size={13} /> Video track
        </button>
        <button type="button" className="btn" onClick={() => applyOrToast('Add text track', (p) => void addTrack(p, 'text'))} data-tooltip="Add a text track on top">
          <Type size={13} /> Text track
        </button>
        <button type="button" className="btn" onClick={() => applyOrToast('Add audio track', (p) => void addTrack(p, 'audio'))} data-tooltip="Add an audio track at the bottom">
          <Music size={13} /> Audio track
        </button>
        <button
          type="button"
          className="btn"
          data-testid="add-adjustment-layer"
          onClick={() => {
            const st = editorStore.getState()
            const r = applyOrToast('Add adjustment layer', (p) => {
              const span = adjustmentSpan(p, st.selection.clipIds, st.playhead)
              return addAdjustmentLayer(p, span.start, span.duration)
            })
            if (r.ok) st.select([r.value as Id])
          }}
          data-tooltip="Add an adjustment layer: its filters, effects and colour changes apply to everything below it (covers the selected clips, else 5 s from the playhead)"
        >
          <SlidersHorizontal size={13} /> Adjustment
        </button>
        <button
          type="button"
          className="btn"
          data-testid="add-blur-region"
          onClick={() => {
            const st = editorStore.getState()
            const r = applyOrToast('Add blur region', (p) => addBlurRegion(p, blurRegionSpan(p, st.selection.clipIds, st.playhead)))
            if (r.ok) {
              st.select([r.value as Id])
              useBlurDraw.getState().set(r.value as Id)
            }
          }}
          data-tooltip="Blur part of the picture (a scoreboard, a face): then drag a box over it on the preview. Covers the selected clips, else the whole video"
        >
          <ScanFace size={13} /> Blur region
        </button>
        <span className="timeline__spacer" />
        <span className="timeline__time mono">{formatTimecode(playhead, fps)}</span>
        <IconButton icon={<Maximize2 size={14} />} label="Zoom to fit" shortcut={sc('zoomToFit')} onClick={() => runCommand('zoomToFit')} />
        <IconButton icon={<ZoomOut size={15} />} label="Zoom out" shortcut={sc('zoomOut')} onClick={() => runCommand('zoomOut')} />
        <input
          type="range"
          className="timeline__zoom"
          min={0}
          max={100}
          step={0.5}
          aria-label="Timeline zoom"
          value={zoomSlider}
          onChange={(e) => setZoomAt(MIN_ZOOM * Math.pow(MAX_ZOOM / MIN_ZOOM, Number(e.target.value) / 100))}
        />
        <IconButton icon={<ZoomIn size={15} />} label="Zoom in" shortcut={sc('zoomIn')} onClick={() => runCommand('zoomIn')} />
      </div>
      <div
        className="timeline__scroll"
        ref={scrollRef}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes(ASSET_DRAG_TYPE)) return onAssetDragOver(e)
          if (e.dataTransfer.types.includes(MEDIA_DRAG_TYPE) || e.dataTransfer.types.includes(SOUND_DRAG_TYPE) || e.dataTransfer.types.includes('Files')) {
            e.preventDefault()
            e.dataTransfer.dropEffect = 'copy'
          }
        }}
        onDrop={onDrop}
        onDragLeave={(e) => {
          if (assetHint && !e.currentTarget.contains(e.relatedTarget as Node | null)) setAssetHint(null)
        }}
        onWheel={(e) => {
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault()
            setZoomAt(pps * Math.pow(1.0015, -e.deltaY), e.clientX)
          }
        }}
      >
        <div className="timeline__content" style={{ width: contentWidth + HEADER_W, minHeight: RULER_H + totalTracksH + 60 }}>
          <div className="timeline__ruler-row" style={{ height: RULER_H }}>
            <div className="timeline__corner" style={{ width: HEADER_W }}>
              <span className="mono">{project.tracks.length} tracks</span>
            </div>
            <div className="timeline__ruler" style={{ width: contentWidth }} onPointerDown={onRulerDown}>
              {ticks.map((t) => (
                <div key={t.x} className={`tick${t.label ? ' tick--major' : ''}`} style={{ left: t.x }}>
                  {t.label && <span>{t.label}</span>}
                </div>
              ))}
              {project.markers.map((m) => (
                <div
                  key={m.id}
                  className="marker"
                  data-marker-id={m.id}
                  style={{ left: toX(m.time, pps), borderTopColor: m.color }}
                  title={`${m.label || 'Marker'} · ${formatTimecode(m.time, fps)}`}
                  onPointerDown={onMarkerDown(m)}
                  onDoubleClick={() => setRenamingMarker(m.id)}
                  onContextMenu={markerMenu(m)}
                >
                  {m.label && <span className="marker__label">{m.label}</span>}
                  {renamingMarker === m.id && (
                    <input
                      autoFocus
                      className="marker__rename"
                      defaultValue={m.label}
                      placeholder="Marker name"
                      onPointerDown={(e) => e.stopPropagation()}
                      onBlur={(e) => {
                        setRenamingMarker(null)
                        if (e.target.value !== m.label) applyOrToast('Rename marker', (p) => updateMarker(p, m.id, { label: e.target.value.trim() }))
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                        if (e.key === 'Escape') setRenamingMarker(null)
                      }}
                    />
                  )}
                </div>
              ))}
            </div>
          </div>
          <div className="timeline__body">
            <div className="timeline__headers" style={{ width: HEADER_W }}>
              {project.tracks.map((t, i) => (
                <TrackHeader key={t.id} track={t} index={i} count={project.tracks.length} onReorderStart={onReorderStart} />
              ))}
            </div>
            <div className="timeline__lanes" ref={lanesRef} style={{ width: contentWidth }} onPointerDown={onLanesPointerDown} data-clip-count={Object.keys(project.clips).length} data-duration={duration}>
              {project.tracks.map((t, ti) => {
                const clips = clipsByTrack.get(t.id) ?? []
                const top = trackTops[ti].top
                // Vertical virtualization: skip lanes far outside the viewport.
                const laneVisible = top + trackTops[ti].height >= view.top - view.height && top <= view.top + 2 * view.height
                const [a, b] = laneVisible ? visibleRange(clips, view0, view1) : [0, -1]
                return (
                  <div key={t.id} className={`lane lane--${t.kind}${t.locked ? ' is-locked' : ''}${t.hidden ? ' is-hidden' : ''}${t.muted ? ' is-muted' : ''}`} style={{ height: TRACK_H[t.kind] }} data-track-id={t.id}>
                    {clips.slice(a, b + 1).map((c) => (
                      <ClipView
                        key={c.id}
                        clip={c}
                        media={'mediaId' in c ? project.media[c.mediaId] : undefined}
                        pps={pps}
                        view0={drawView0}
                        view1={drawView1}
                        height={TRACK_H[t.kind]}
                        selected={selectedSet.has(c.id)}
                        onPointerDown={onClipPointerDown}
                        onContextMenu={onClipContextMenu}
                      />
                    ))}
                    {laneVisible && <TransitionBadges trackId={t.id} pps={pps} locked={t.locked} view0={view0} view1={view1} />}
                  </div>
                )
              })}
              {project.tracks.length === 0 && <div className="timeline__empty">Add a track to start editing.</div>}
              {Object.keys(project.clips).length === 0 && project.tracks.length > 0 && (
                <div className="timeline__empty">Drag media here from the library, or double-click a media item.</div>
              )}
              {marquee && (
                <div
                  className="marquee"
                  style={{ left: Math.min(marquee.x0, marquee.x1), top: Math.min(marquee.y0, marquee.y1), width: Math.abs(marquee.x1 - marquee.x0), height: Math.abs(marquee.y1 - marquee.y0) }}
                />
              )}
              {newTrackHint && <div className="new-track-hint" style={{ top: newTrackHint === 'above' ? 0 : totalTracksH }} />}
              {assetHint && (() => {
                const trackOf = (id: Id | null | undefined) => project.tracks.findIndex((t) => t.id === id)
                if (assetHint.kind === 'cut') {
                  const ti = trackOf(project.clips[assetHint.cut.fromClipId]?.trackId)
                  if (ti < 0) return null
                  return <div className="drop-cut" data-testid="drop-cut" data-at={assetHint.cut.time} style={{ left: toX(assetHint.cut.time, pps), top: trackTops[ti].top + 2, height: trackTops[ti].height - 4 }} />
                }
                if (assetHint.kind === 'clip') {
                  const ti = trackOf(assetHint.clip.trackId)
                  if (ti < 0) return null
                  return <div className="drop-clip" data-testid="drop-clip" data-clip-id={assetHint.clip.id} style={{ left: toX(assetHint.clip.start, pps), width: Math.max(4, toX(assetHint.clip.duration, pps)), top: trackTops[ti].top + 2, height: trackTops[ti].height - 4 }} />
                }
                const ti = trackOf(assetHint.trackId)
                return <div className="drop-cut" data-testid="drop-spot" data-at={assetHint.at} style={{ left: toX(assetHint.at, pps), top: ti < 0 ? 0 : trackTops[ti].top + 2, height: ti < 0 ? totalTracksH : trackTops[ti].height - 4 }} />
              })()}
              {insertHint && (() => {
                const ti = project.tracks.findIndex((t) => t.id === insertHint.trackId)
                if (ti < 0) return null
                return (
                  <>
                    <div className="insert-ghost" style={{ left: toX(insertHint.at, pps), top: trackTops[ti].top + 2, height: trackTops[ti].height - 4, width: Math.max(4, toX(insertHint.length, pps)) }}>
                      <span>Insert here</span>
                    </div>
                    <div className="insert-hint" data-testid="insert-hint" data-at={insertHint.at} style={{ left: toX(insertHint.at, pps), top: trackTops[ti].top, height: trackTops[ti].height }} />
                  </>
                )
              })()}
            </div>
          </div>
          {reorder && (
            <div
              className="reorder-line"
              style={{ top: RULER_H + (reorder.target < trackTops.length ? trackTops[reorder.target].top : totalTracksH), width: HEADER_W + view.width }}
            />
          )}
          {snapLine !== null && <div className="snap-line" style={{ left: HEADER_W + toX(snapLine, pps), top: RULER_H, height: totalTracksH }} />}
          <div className="playhead" style={{ left: HEADER_W + toX(playhead, pps), height: RULER_H + totalTracksH + 40 }}>
            <div className="playhead__head" onPointerDown={onRulerDown} />
          </div>
        </div>
      </div>
    </section>
  )
}

