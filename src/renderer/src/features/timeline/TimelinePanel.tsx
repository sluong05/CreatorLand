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
import { CompoundBreadcrumb } from './CompoundBreadcrumb'
import { ArrowLeftToLine, ArrowRightToLine, Link, PanelBottom } from 'lucide-react'
import { BetweenVerticalStart, Magnet, Maximize2, MapPin, Scissors, Snowflake, Trash2, Film, Type, Music, ZoomIn, ZoomOut, WrapText, SlidersHorizontal, ScanFace } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { clipEnd, projectDuration, trackAcceptsClip, trackIndex } from '@core/model/queries'
import { TimecodeField } from '../../ui/TimecodeField'
import { formatTimecode, snapToFrame, type Micros } from '@core/model/time'
import type { Clip, Id, Marker, Project, Track } from '@core/model/types'
import { addTrack, groupClips, moveClips, moveTrack, removeMarker, setClipsEnabled, trimClipEnd, trimClipStart, ungroupClips, updateMarker } from '@core/timeline/operations'
import { clipsInBox, visibleRange } from '@core/timeline/navigation'
import { addAdjustmentLayer, adjustmentSpan } from '@core/timeline/adjustment'
import { addBlurRegion, blurRegionSpan } from '@core/timeline/blurRegion'
import { useBlurDraw } from '../mask/BlurRegionOverlay'
import { newTrackIndex, placeMediaSequence, trackKindForClipType } from '@core/timeline/placement'
import { collectSnapPoints, snapEdges } from '@core/timeline/snapping'
import { insertPointFor, mainTrack, rippleInsertClips, type RippleInsertResult } from '@core/timeline/rippleInsert'
import { linkageOn, linkedCompanions, magnetOn, mainInsertSlot, reorderMainTrack } from '@core/timeline/magnet'
import { gapAt } from '@core/timeline/playheadEdits'
import { timelineRange } from '@core/timeline/range'
import { clipMenu, laneMenu, rulerMenu } from './menus'
import { useTimelineUi } from './timelineUi'
import { MAX_ZOOM, MIN_ZOOM } from '@core/store/editorStore'
import { editorStore, useEditor } from '../../state/editor'
import { useRulerAria } from './rulerAria'
import { usePrefs } from '../settings/appPrefs'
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
import { scrubAudioAt } from './audioScrub'
import { useAudioSegments } from './audioSegments'
import { AudioToolbarButtons } from './AudioToolbarButtons'
import { canRetimeByDrag, formatSpeed, retimeToDuration, type RetimeBase } from '@core/timeline/retime'
import { TRACK_DENSITY_SCALE, setTrackDensityScale, trackHeight } from '@core/model/trackHeight'
import { HEADER_W, RULER_H, SNAP_PX, fitZoom, maxZoomFor, toT, toX, visibleTicks } from './geometry'
import { RenderBar } from '../renderCache/RenderBar'
import './timeline.css'
import { TransitionBadges } from './TransitionBadges'
import { ASSET_DRAG_TYPE, activeAssetDrag, assetDropTarget, clearAssetDrag, decodeAssetRef, dropAsset, type AssetDropTarget } from '../effects/assetDrag'
import { bladeAt, dropMediaOnTrack, mediaDropCollides, moveToNewTrackAbove, overwriteClips } from '@core/timeline/editTools'
import { replaceDropTarget } from '@core/timeline/replaceMedia'
import { replaceClipWith } from '../templates/ReplaceClipDialog'
import { TimelineToolbarExtras } from './TimelineToolbarExtras'
import { HoverLine } from './HoverLine'
import { effectiveDropMode, useEditModes } from './editModes'
import { TIMELINE_FOCUS_CLIP_EVENT, signedTimecode } from './timelineKeyboard'
import './editMenus'
import './menus3a'
import '../audio/audioMenus'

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
  /** Linked clips (attached overlays, separated audio) carried along in time, not across tracks. */
  companions: Id[]
  /** Main-track magnet drag: nothing moves until the drop (reorder on Main, or move elsewhere). */
  magnetDrag: boolean
  /** Duration of the grabbed clip at gesture start (ripple trim-start is computed from it). */
  clipDuration: Micros
  /** ⌥ held on an edge at pointer down: the drag changes speed instead of trimming (VE-044). */
  retime?: RetimeBase | null
}

interface InsertHint {
  trackId: Id
  at: Micros
  /** Length of the dragged clips (the room the insert makes). */
  length: Micros
  /** What the drop does there: insert (push the rest right), overwrite (main track), or a new track above (overlays). */
  mode?: 'insert' | 'overwrite' | 'newTrack'
}

interface Marquee {
  x0: number
  y0: number
  x1: number
  y1: number
  base: Id[]
}

const trackKindFor = (c: Clip) => trackKindForClipType(c.type)

/**
 * Move clips (and, in time only, their linked companions) in one recipe.
 * Companions that can't move (a taken spot, before 0) stay put rather than
 * blocking the drag. moveClips validates before mutating, so a failed try
 * leaves the draft untouched.
 */
function moveWithCompanions(pr: Project, ids: readonly Id[], companions: readonly Id[], dd: Micros, dt: number): void {
  moveClips(pr, ids, dd, dt)
  const live = companions.filter((id) => pr.clips[id])
  if (!live.length || dd === 0) return
  try {
    moveClips(pr, live, dd, 0)
  } catch {
    for (const id of live) {
      try {
        moveClips(pr, [id], dd, 0)
      } catch {
        /* blocked: this one stays where it is */
      }
    }
  }
}

export function TimelinePanel() {
  const project = useEditor((s) => s.project)
  const pps = useEditor((s) => s.pxPerSecond)
  const playhead = useEditor((s) => s.playhead)
  const selection = useEditor((s) => s.selection.clipIds)
  const rippleMode = useEditor((s) => s.rippleMode)
  const snapping = useEditor((s) => s.snapping)
  const magnet = useEditor((s) => s.project.settings.mainMagnet === true)
  const linkage = useEditor((s) => s.project.settings.linkage !== false)
  const range = useEditor((s) => timelineRange(s.project))
  const gapSel = useTimelineUi((s) => s.gap)
  // Track height preset (TL-050): applied before any lane is measured in this render.
  const density = usePrefs((s) => s.trackDensity ?? 'normal')
  setTrackDensityScale(TRACK_DENSITY_SCALE[density])
  const scrollRef = useRef<HTMLDivElement>(null)
  // PR-018: the ruler is a slider for screen readers (value = playhead), with a live timecode.
  const rulerRef = useRef<HTMLDivElement>(null)
  const rulerLiveRef = useRef<HTMLSpanElement>(null)
  useRulerAria(rulerRef, rulerLiveRef)
  const drag = useRef<DragState | null>(null)
  const [snapLine, setSnapLine] = useState<Micros | null>(null)
  const [newTrackHint, setNewTrackHint] = useState<'above' | 'below' | null>(null)
  const [insertHint, setInsertHint] = useState<InsertHint | null>(null)
  const [marquee, setMarquee] = useState<Marquee | null>(null)
  const [view, setView] = useState({ left: 0, width: 1200, top: 0, height: 300 })
  const [renamingMarker, setRenamingMarker] = useState<Id | null>(null)
  const [reorder, setReorder] = useState<{ id: Id; y: number; target: number } | null>(null)
  const [assetHint, setAssetHint] = useState<AssetDropTarget | null>(null)
  /** Main-track clip a media drag with ⌥ held would replace (TL-047). */
  const [replaceHint, setReplaceHint] = useState<string | null>(null)
  /** Move/trim readout next to the pointer while dragging (TL-012). */
  const [readout, setReadout] = useState<{ x: number; y: number; text: string; start: Micros; duration: Micros } | null>(null)
  const tool = useEditModes((s) => s.tool)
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

  /** Keyboard tab stop among the clips (PR-016): the selected clip, else the first clip from the top. */
  const tabStopId = useMemo(() => {
    const sel = selection.find((id) => project.clips[id])
    if (sel) return sel
    for (const t of project.tracks) {
      const arr = clipsByTrack.get(t.id)
      if (arr?.length) return arr[0].id
    }
    return null
  }, [selection, project.clips, project.tracks, clipsByTrack])

  // Keyboard navigation asks for a clip to be scrolled into view and focused.
  useEffect(() => {
    const onFocusClip = (e: Event) => {
      const id = (e as CustomEvent<string>).detail
      const el = scrollRef.current
      const st = editorStore.getState()
      const c = st.project.clips[id]
      if (!el || !c) return
      const x = toX(c.start, st.pxPerSecond)
      if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - HEADER_W - 20) el.scrollLeft = Math.max(0, x - 40)
      let tries = 0
      const tryFocus = () => {
        const node = el.querySelector<HTMLElement>(`[data-clip-id="${CSS.escape(id)}"]`)
        if (node) {
          node.focus({ preventScroll: true })
          node.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        } else if (tries++ < 10) requestAnimationFrame(tryFocus)
      }
      // Focus at once when the clip is on screen, so fast key repeats keep walking from it.
      tryFocus()
    }
    window.addEventListener(TIMELINE_FOCUS_CLIP_EVENT, onFocusClip)
    return () => window.removeEventListener(TIMELINE_FOCUS_CLIP_EVENT, onFocusClip)
  }, [])
  // ⌥ + wheel scrolls the timeline sideways (TL-031 / KB-028). Native listener: React's wheel handler is passive.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return
      const d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX
      if (!d) return
      e.preventDefault()
      el.scrollLeft += d * (e.deltaMode === 1 ? 16 : 1)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  // A clip selected elsewhere (the player, a properties link) that is off screen: scroll the timeline to it (TL-052).
  useEffect(() => {
    if (selection.length !== 1) return
    const el = scrollRef.current
    const st = editorStore.getState()
    const c = st.project.clips[selection[0]]
    if (!el || !c || drag.current) return
    const x0 = toX(c.start, st.pxPerSecond)
    const x1 = toX(clipEnd(c), st.pxPerSecond)
    const visW = el.clientWidth - HEADER_W
    if (x1 < el.scrollLeft || x0 > el.scrollLeft + visW) el.scrollLeft = Math.max(0, x0 - 40)
    const ti = st.project.tracks.findIndex((t) => t.id === c.trackId)
    const top = st.project.tracks.slice(0, ti).reduce((h, t) => h + trackHeight(t), 0)
    const h = ti >= 0 ? trackHeight(st.project.tracks[ti]) : 0
    const visH = el.clientHeight - RULER_H
    if (ti >= 0 && (top + h < el.scrollTop || top > el.scrollTop + visH)) el.scrollTop = Math.max(0, top - 8)
  }, [selection])
  const audioSegments = useAudioSegments(project)
  const trackTops = useMemo(() => {
    let y = 0
    return project.tracks.map((t) => {
      const top = y
      y += trackHeight(t)
      return { id: t.id, top, height: trackHeight(t) }
    })
  }, [project.tracks, density])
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

  // Zoom when a project is opened (Settings › Editing › Timeline): keep, fit, or a fixed px/s.
  const projectId = useEditor((s) => s.project.id)
  useEffect(() => {
    const z = usePrefs.getState().timelineDefaultZoom
    if (z < 0) return
    const id = window.setTimeout(() => {
      const d = projectDuration(editorStore.getState().project)
      if (z === 0) {
        if (d > 0) window.dispatchEvent(new Event(TIMELINE_ZOOM_FIT_EVENT))
      } else editorStore.getState().setZoom(z)
    }, 0)
    return () => window.clearTimeout(id)
  }, [projectId])

  // Keep the playhead in view while playing, and when it jumps off-screen (edit-point navigation).
  useEffect(() => {
    const el = scrollRef.current
    if (!el || drag.current) return
    const x = toX(playhead, pps)
    const w = el.clientWidth - HEADER_W
    if (editorStore.getState().playing) {
      // Settings › Editing › Timeline › Follow the playhead (PR-011).
      if (usePrefs.getState().timelineFollowPlayhead && x > el.scrollLeft + w - 40) el.scrollLeft = x - 80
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
    scrubAudioAt(editorStore.getState().playhead)
    let last = editorStore.getState().playhead
    const move = (ev: PointerEvent) => {
      st.setPlayhead(snapToFrame(timeAt(ev.clientX), fps))
      const now = editorStore.getState().playhead
      if (now !== last) scrubAudioAt(now)
      last = now
    }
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
      // Blade tool (TL-006): cut this clip (⇧: every track) at the frame under the pointer.
      if (useEditModes.getState().tool === 'blade') {
        let t = timeAt(e.clientX)
        const snap = e.altKey || !st.snapping ? null : snapEdges([t], collectSnapPoints(p, { playhead: st.playhead }), toT(SNAP_PX, st.pxPerSecond)).point
        t = snap ?? snapToFrame(t, p.settings.fps)
        const r = st.apply(e.shiftKey ? 'Split all tracks' : 'Split', (d) => bladeAt(d, clip.id, t, e.shiftKey))
        if (!r.ok) toast(r.error, 'error')
        else if (!r.value.length) toast('Too close to the edge of the clip to cut there')
        return
      }
      const additive = e.shiftKey || e.metaKey || e.ctrlKey
      if (additive) {
        st.select([clip.id], { additive: true })
        return
      }
      if (!st.selection.clipIds.includes(clip.id)) st.select([clip.id])
      const ids = kind === 'move' ? editorStore.getState().selection.clipIds : [clip.id]
      const clips = ids.map((id) => p.clips[id]).filter(Boolean)
      // Main-track magnet: dragging Main clips reorders them (applied on drop).
      const mainId = mainTrack(p)?.id ?? null
      const magnetDrag = kind === 'move' && magnetOn(p) && !!mainId && clips.length > 0 && clips.every((c) => c.trackId === mainId)
      // Linkage: attached overlays and separated audio travel with the dragged clips.
      const companions = kind === 'move' && !magnetDrag && linkageOn(p) ? linkedCompanions(p, ids) : []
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
        snapPoints: collectSnapPoints(p, { playhead: st.playhead, exclude: new Set([...ids, ...companions]) }),
        moved: false,
        newTrack: null,
        anchorStart: clips.length ? Math.min(...clips.map((c) => c.start)) : clip.start,
        insert: null,
        companions,
        magnetDrag,
        clipDuration: clip.duration,
        retime: kind !== 'move' && e.altKey && canRetimeByDrag(p, clip.id) ? { duration: clip.duration, speed: (clip as { speed: number }).speed, end: clipEnd(clip) } : null
      }
      const target = e.currentTarget as HTMLElement
      target.setPointerCapture(e.pointerId)
      const fpsNow = p.settings.fps
      const showReadout = (ev: PointerEvent) => {
        const d = drag.current
        const c = d && d.moved ? editorStore.getState().project.clips[d.ids[0]] : undefined
        if (!d || !c) return
        if (d.kind === 'move') {
          const start = d.insert ? d.insert.at + (d.clipStart - d.anchorStart) : c.start
          const what = d.insert?.mode === 'overwrite' ? 'Overwrite at' : d.insert?.mode === 'newTrack' ? 'New track at' : d.insert ? 'Insert at' : 'Start'
          setReadout({ x: ev.clientX, y: ev.clientY, start, duration: c.duration, text: `${what} ${formatTimecode(start, fpsNow)}  ${signedTimecode(start - d.clipStart, fpsNow)}` })
        } else {
          const speed = d.retime && 'speed' in c ? `  Speed ${formatSpeed(c.speed)}` : ''
          setReadout({ x: ev.clientX, y: ev.clientY, start: c.start, duration: c.duration, text: `Duration ${formatTimecode(c.duration, fpsNow)}  ${signedTimecode(c.duration - d.clipDuration, fpsNow)}${speed}` })
        }
      }
      const move = (ev: PointerEvent) => {
        step(ev)
        showReadout(ev)
      }
      const step = (ev: PointerEvent) => {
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
        if (d.kind === 'move' && d.magnetDrag) {
          // Nothing moves yet: show where the drop lands (a slot on Main, or a spot on another track).
          const pr = s.project
          const ti = Math.min(Math.max(rawTrackIndexAt(ev.clientY), 0), pr.tracks.length - 1)
          const target = pr.tracks[ti]
          const at = Math.max(0, d.anchorStart + delta)
          const moving = d.ids.map((id) => pr.clips[id]).filter(Boolean)
          const length = Math.max(...moving.map(clipEnd)) - Math.min(...moving.map((c) => c.start))
          const fits = target && !target.locked && moving.every((c) => trackAcceptsClip(target.kind, c.type))
          d.appliedDelta = delta
          d.appliedTrackDelta = ti - d.originTrackIndex
          const hint = !fits ? null : target.id === mainTrack(pr)?.id ? { trackId: target.id, at: mainInsertSlot(pr, d.ids, at).at, length } : { trackId: target.id, at, length }
          if (hint?.trackId !== d.insert?.trackId || hint?.at !== d.insert?.at) {
            d.insert = hint
            setInsertHint(hint)
          }
          return
        }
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
          // With the magnet on, dropping onto Main always inserts (Main stays gap-free and in order).
          const mainNow = mainTrack(s.project)
          const forceInsert = dt !== 0 && magnetOn(s.project) && !!mainNow && s.project.tracks[targetIndex]?.id === mainNow.id
          const r = forceInsert
            ? { ok: false as const, error: '' }
            : s.apply('Move clips', (pr) => moveWithCompanions(pr, d.ids, d.companions, dd, dt), { mergeKey: d.key, linkage: false })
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
              const r2 = s.apply('Move clips', (pr) => moveWithCompanions(pr, d.ids, d.companions, dd, 0), { mergeKey: d.key, linkage: false })
              if (r2.ok) d.appliedDelta = delta
            }
            // The spot on the other track is taken: dropping there inserts and pushes everything after it right.
            const pr = editorStore.getState().project
            const target = pr.tracks[targetIndex]
            const sameTrack = new Set(d.ids.map((id) => pr.clips[id]?.trackId)).size === 1
            const fits = target && !target.locked && d.ids.every((id) => pr.clips[id] && trackAcceptsClip(target.kind, pr.clips[id].type))
            if (dt !== 0 && sameTrack && fits) {
              // Main track: insert or overwrite (toolbar mode, ⇧ flips it). Overlay tracks: a new track above (TL-016), ⇧ inserts.
              const isMain = target.id === mainTrack(pr)?.id
              const mode = isMain ? effectiveDropMode(ev.shiftKey) : ev.shiftKey ? 'insert' : 'newTrack'
              const at = mode === 'insert' ? insertPointFor(pr, target.id, d.anchorStart + delta, new Set(d.ids)) : snapToFrame(Math.max(0, d.anchorStart + delta), fpsNow)
              if (d.insert?.trackId !== target.id || d.insert.at !== at || d.insert.mode !== mode) {
                const moving = d.ids.map((id) => pr.clips[id])
                const length = Math.max(...moving.map(clipEnd)) - Math.min(...moving.map((c) => c.start))
                d.insert = { trackId: target.id, at, length, mode }
                setInsertHint(d.insert)
              }
            } else if (d.insert) {
              d.insert = null
              setInsertHint(null)
            }
          }
        } else {
          // Main-track clips trim as ripple while the magnet is on (Main never opens a gap).
          const ripple = s.rippleMode || (magnetOn(s.project) && s.project.clips[d.ids[0]]?.trackId === mainTrack(s.project)?.id)
          if (d.retime) {
            // ⌥-drag an edge: same footage, new speed (VE-044).
            const base = d.retime
            const wanted = d.kind === 'trim-end' ? d.clipDuration + delta : d.clipDuration - delta
            const r = s.apply('Change speed', (pr) => retimeToDuration(pr, d.ids[0], base, wanted, { ripple, fromStart: d.kind === 'trim-start' }), { mergeKey: d.key })
            if (!r.ok) toast(r.error, 'error')
          } else if (d.kind === 'trim-start' && ripple) {
            // Ripple keeps the clip's start, so aim for a duration (each step of the gesture re-applies from the last).
            s.apply('Trim clip', (pr) => {
              const c = pr.clips[d.ids[0]]
              if (c) trimClipStart(pr, c.id, c.start + c.duration - (d.clipDuration - delta), { ripple: true })
            }, { mergeKey: d.key })
          } else if (d.kind === 'trim-start') {
            s.apply('Trim clip', (pr) => trimClipStart(pr, d.ids[0], d.clipStart + delta), { mergeKey: d.key })
          } else {
            s.apply('Trim clip', (pr) => trimClipEnd(pr, d.ids[0], d.clipEnd + delta, { ripple }), { mergeKey: d.key })
          }
        }
      }
      const up = () => {
        const d = drag.current
        drag.current = null
        setSnapLine(null)
        setNewTrackHint(null)
        setInsertHint(null)
        setReadout(null)
        target.removeEventListener('pointermove', move)
        target.removeEventListener('pointerup', up)
        target.removeEventListener('pointercancel', up)
        // A plain click on a clip (no drag) also seeks to the clicked time.
        if (d && !d.moved && d.kind === 'move') seekToClientX(d.originX)
        if (d?.kind === 'move' && d.moved && d.magnetDrag) {
          const pr = editorStore.getState().project
          const target = pr.tracks[d.originTrackIndex + d.appliedTrackDelta]
          const at = Math.max(0, d.anchorStart + d.appliedDelta)
          if (!d.insert || !target) return
          if (target.id === mainTrack(pr)?.id) applyOrToast('Reorder clips', (p2) => reorderMainTrack(p2, d.ids, at), d.key)
          else
            applyOrToast(
              'Move clips',
              (p2) => {
                try {
                  moveClips(p2, d.ids, d.appliedDelta, d.appliedTrackDelta)
                } catch {
                  // That spot is taken: insert there and push the rest right.
                  rippleInsertClips(p2, d.ids, target.id, insertPointFor(p2, target.id, at, new Set(d.ids)))
                }
              },
              d.key
            )
          return
        }
        if (d?.kind === 'move' && d.moved && d.insert) {
          const ins = d.insert
          if (ins.mode === 'overwrite') applyOrToast('Overwrite', (pr) => void overwriteClips(pr, d.ids, ins.trackId, ins.at), d.key)
          else if (ins.mode === 'newTrack')
            applyOrToast(
              'Move clips to a new track',
              (pr) => {
                const now = Math.min(...d.ids.map((id) => pr.clips[id].start))
                moveToNewTrackAbove(pr, d.ids, ins.trackId, ins.at - now)
              },
              d.key
            )
          else {
            const r = applyOrToast('Insert clip', (pr) => rippleInsertClips(pr, d.ids, ins.trackId, ins.at), d.key)
            if (r.ok) toastInserted(r.value as RippleInsertResult, fpsNow)
          }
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
    [rawTrackIndexAt, seekToClientX, timeAt]
  )

  const onClipContextMenu = useCallback((e: React.MouseEvent, clip: Clip) => {
    const st = editorStore.getState()
    if (!st.selection.clipIds.includes(clip.id)) st.select([clip.id])
    const s2 = editorStore.getState()
    // Sections live in ./menus (other features register more there).
    openContextMenu(e, clipMenu.items({ clip, ids: s2.selection.clipIds, project: s2.project }))
  }, [])

  /** Empty lane space: Paste here, Close gap, marker, In/Out, select track... */
  const onLanesContextMenu = (e: React.MouseEvent) => {
    const el = e.target as HTMLElement
    if (!(el === e.currentTarget || el.classList.contains('lane') || el.classList.contains('gap-selection'))) return
    const p = editorStore.getState().project
    const track = p.tracks[rawTrackIndexAt(e.clientY)]
    if (!track) return
    const t = snapToFrame(timeAt(e.clientX), p.settings.fps)
    if (gapAt(p, track.id, t)) useTimelineUi.getState().selectGap({ trackId: track.id, t })
    openContextMenu(e, laneMenu.items({ trackId: track.id, t, project: p }))
  }
  const onRulerContextMenu = (e: React.MouseEvent) => {
    const p = editorStore.getState().project
    openContextMenu(e, rulerMenu.items({ t: snapToFrame(timeAt(e.clientX), p.settings.fps), project: p }))
  }

  // --- marquee (box) selection on empty lane space ---
  const lanesRef = useRef<HTMLDivElement>(null)
  const onLanesPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    const el = e.target as HTMLElement
    if (!(el === e.currentTarget || el.classList.contains('lane') || el.classList.contains('gap-selection'))) return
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
        // A click (not a box-select drag) on empty track space seeks there,
        // and selects the gap it landed in (Delete closes it).
        if (!additive) editorStore.getState().clearSelection()
        const p = editorStore.getState().project
        const track = p.tracks[rawTrackIndexAt(e.clientY)]
        const t = timeAt(e.clientX)
        useTimelineUi.getState().selectGap(!additive && track && gapAt(p, track.id, t) ? { trackId: track.id, t } : null)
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
    setReplaceHint(null)
    // ⌥ held over a main-track clip: Replace its footage, keeping its length, effects and transitions (TL-047).
    const target = e.altKey ? replaceDropTarget(project, place.preferTrackId, start) : null
    if (target) {
      if (replaceClipWith(target.id, media.id)) toast(`Replaced with ${media.name}`)
      return
    }
    // Onto a taken spot of the main track: insert (push the rest right) or overwrite (TL-047; ⇧ flips the mode).
    const main = mainTrack(project)
    if (main && place.preferTrackId === main.id && !main.locked && media.kind !== 'audio' && mediaDropCollides(project, media, main.id, start)) {
      const mode = effectiveDropMode(e.shiftKey)
      const r = applyOrToast(mode === 'insert' ? `Insert ${media.name}` : `Overwrite with ${media.name}`, (p) => dropMediaOnTrack(p, media, main.id, start, mode))
      if (r.ok) {
        const v = r.value as { ids: Id[]; at: Micros; length: Micros }
        editorStore.getState().select(v.ids)
        if (mode === 'insert') toastInserted(v, fps)
      }
      return
    }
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
    <section className={`panel timeline${tool === 'blade' ? ' timeline--blade' : ''}`} aria-label="Timeline">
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
        <IconButton icon={<ArrowLeftToLine size={15} />} label="Delete left: trim the clip from its start to the playhead" shortcut={sc('deleteLeft')} className="timeline__delete-left" onClick={() => runCommand('deleteLeft')} />
        <IconButton icon={<ArrowRightToLine size={15} />} label="Delete right: trim the clip from the playhead to its end" shortcut={sc('deleteRight')} className="timeline__delete-right" onClick={() => runCommand('deleteRight')} />
        <IconButton icon={<Trash2 size={15} />} label={rippleMode ? 'Delete (ripple)' : 'Delete'} shortcut={sc('delete')} onClick={() => runCommand('delete')} disabled={!selection.length} />
        <IconButton icon={<MapPin size={15} />} label="Add marker" shortcut={sc('addMarker')} onClick={() => runCommand('addMarker')} />
        <AudioToolbarButtons />
        <span className="toolbar__divider" />
        <IconButton icon={<WrapText size={15} />} label={rippleMode ? 'Ripple editing on: trims and deletes close gaps' : 'Ripple editing off'} shortcut={sc('toggleRipple')} active={rippleMode} className="timeline__ripple" onClick={() => runCommand('toggleRipple')} />
        <IconButton icon={<Magnet size={15} />} label={snapping ? 'Snapping on (hold ⌥ to bypass)' : 'Snapping off'} shortcut={sc('toggleSnapping')} active={snapping} className="timeline__snap" onClick={() => runCommand('toggleSnapping')} />
        <IconButton
          icon={<PanelBottom size={15} />}
          label={magnet ? 'Main track magnet on: the main track stays gap-free; drag to reorder' : 'Main track magnet off'}
          shortcut={sc('toggleMagnet')}
          active={magnet}
          className="timeline__magnet"
          onClick={() => runCommand('toggleMagnet')}
        />
        <IconButton
          icon={<Link size={15} />}
          label={linkage ? 'Linkage on: clips above a main-track clip, and separated audio, move with it' : 'Linkage off'}
          shortcut={sc('toggleLinkage')}
          active={linkage}
          className="timeline__linkage"
          onClick={() => runCommand('toggleLinkage')}
        />
        <TimelineToolbarExtras />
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
        <TimecodeField className="timeline__time" value={playhead} fps={fps} label="Playhead" testId="timeline-timecode" onCommit={(t) => editorStore.getState().setPlayhead(t)} />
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
      <CompoundBreadcrumb />
      <div
        className="timeline__scroll"
        ref={scrollRef}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes(ASSET_DRAG_TYPE)) return onAssetDragOver(e)
          if (e.dataTransfer.types.includes(MEDIA_DRAG_TYPE) || e.dataTransfer.types.includes(SOUND_DRAG_TYPE) || e.dataTransfer.types.includes('Files')) {
            e.preventDefault()
            e.dataTransfer.dropEffect = 'copy'
            const rid = e.altKey && e.dataTransfer.types.includes(MEDIA_DRAG_TYPE) ? (replaceDropTarget(project, project.tracks[rawTrackIndexAt(e.clientY)]?.id, snapToFrame(timeAt(e.clientX), fps))?.id ?? null) : null
            if (rid !== replaceHint) setReplaceHint(rid)
          }
        }}
        onDrop={onDrop}
        onPointerMove={(e) => {
          // Skimming / blade preview line (TL-005, TL-006): only while no button is held.
          const modes = useEditModes.getState()
          if (!modes.skimming && modes.tool !== 'blade') return
          const el = scrollRef.current
          const r = el?.getBoundingClientRect()
          if (!el || !r || e.buttons !== 0 || e.clientX - r.left < HEADER_W) return modes.setHover(null)
          modes.setHover(snapToFrame(timeAt(e.clientX), fps), rawTrackIndexAt(e.clientY), e.shiftKey)
        }}
        onPointerLeave={() => useEditModes.getState().setHover(null)}
        onDragLeave={(e) => {
          if (assetHint && !e.currentTarget.contains(e.relatedTarget as Node | null)) setAssetHint(null)
          if (replaceHint && !e.currentTarget.contains(e.relatedTarget as Node | null)) setReplaceHint(null)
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
            <div
              className="timeline__ruler"
              style={{ width: contentWidth }}
              onPointerDown={onRulerDown}
              onContextMenu={onRulerContextMenu}
              ref={rulerRef}
              role="slider"
              tabIndex={0}
              aria-label="Playhead position"
              aria-orientation="horizontal"
              data-testid="timeline-ruler"
            >
              <span className="sr-only" aria-live="polite" ref={rulerLiveRef} data-testid="playhead-live" />
              <RenderBar pps={pps} fps={fps} />
              {range && (
                <div
                  className="ruler-range"
                  data-testid="ruler-range"
                  data-in={range.in}
                  data-out={range.out}
                  style={{ left: toX(range.in, pps), width: Math.max(1, toX(range.out - range.in, pps)) }}
                  title={`In ${formatTimecode(range.in, fps)} · Out ${formatTimecode(range.out, fps)}`}
                />
              )}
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
                  role="img"
                  aria-label={`Marker ${m.label || ''} at ${formatTimecode(m.time, fps)}`.replace('  ', ' ')}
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
            <div className="timeline__lanes" ref={lanesRef} style={{ width: contentWidth }} onPointerDown={onLanesPointerDown} onContextMenu={onLanesContextMenu} data-clip-count={Object.keys(project.clips).length} data-duration={duration}>
              {project.tracks.map((t, ti) => {
                const clips = clipsByTrack.get(t.id) ?? []
                const top = trackTops[ti].top
                // Vertical virtualization: skip lanes far outside the viewport.
                const laneVisible = top + trackTops[ti].height >= view.top - view.height && top <= view.top + 2 * view.height
                const [a, b] = laneVisible ? visibleRange(clips, view0, view1) : [0, -1]
                return (
                  <div key={t.id} className={`lane lane--${t.kind}${t.locked ? ' is-locked' : ''}${t.hidden ? ' is-hidden' : ''}${t.muted ? ' is-muted' : ''}`} style={{ height: trackHeight(t) }} data-track-id={t.id}>
                    {clips.slice(a, b + 1).map((c) => (
                      <ClipView
                        key={c.id}
                        clip={c}
                        media={'mediaId' in c ? project.media[c.mediaId] : undefined}
                        pps={pps}
                        view0={drawView0}
                        view1={drawView1}
                        height={trackHeight(t)}
                        segment={audioSegments.get(c.id) ?? null}
                        selected={selectedSet.has(c.id)}
                        tabStop={c.id === tabStopId}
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
              {gapSel && (() => {
                const ti = project.tracks.findIndex((t) => t.id === gapSel.trackId)
                const g = ti >= 0 ? gapAt(project, gapSel.trackId, gapSel.t) : null
                if (!g) return null
                return (
                  <div
                    className="gap-selection"
                    data-testid="gap-selection"
                    data-start={g.start}
                    data-end={g.end}
                    style={{ left: toX(g.start, pps), width: Math.max(2, toX(g.end - g.start, pps)), top: trackTops[ti].top + 2, height: trackTops[ti].height - 4 }}
                  />
                )
              })()}
              {range && <div className="lanes-range" style={{ left: toX(range.in, pps), width: Math.max(1, toX(range.out - range.in, pps)), height: totalTracksH }} />}
              {newTrackHint && <div className="new-track-hint" style={{ top: newTrackHint === 'above' ? 0 : totalTracksH }} />}
              {replaceHint && project.clips[replaceHint] && (() => {
                const c = project.clips[replaceHint]
                const ti = project.tracks.findIndex((t) => t.id === c.trackId)
                if (ti < 0) return null
                return (
                  <div className="drop-clip drop-replace" data-testid="drop-replace" data-clip-id={c.id} style={{ left: toX(c.start, pps), width: Math.max(4, toX(c.duration, pps)), top: trackTops[ti].top + 2, height: trackTops[ti].height - 4 }}>
                    <span className="drop-replace__label">Replace</span>
                  </div>
                )
              })()}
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
                    <div className={`insert-ghost${insertHint.mode && insertHint.mode !== 'insert' ? ` insert-ghost--${insertHint.mode}` : ''}`} style={{ left: toX(insertHint.at, pps), top: trackTops[ti].top + 2, height: trackTops[ti].height - 4, width: Math.max(4, toX(insertHint.length, pps)) }}>
                      <span>{insertHint.mode === 'overwrite' ? 'Overwrite' : insertHint.mode === 'newTrack' ? 'New track above' : 'Insert here'}</span>
                    </div>
                    <div className="insert-hint" data-testid="insert-hint" data-mode={insertHint.mode ?? 'insert'} data-at={insertHint.at} style={{ left: toX(insertHint.at, pps), top: trackTops[ti].top, height: trackTops[ti].height }} />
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
<HoverLine pps={pps} tracks={trackTops} totalH={totalTracksH} />
          {readout && (
            <div className="drag-readout mono" data-testid="drag-readout" data-start={readout.start} data-duration={readout.duration} style={{ left: readout.x + 14, top: readout.y + 16 }}>
              {readout.text}
            </div>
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

