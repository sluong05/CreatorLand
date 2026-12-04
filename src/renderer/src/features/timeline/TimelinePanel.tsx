/**
 * Multitrack timeline (phase-1 version).
 *
 * Implemented here: track headers (lock / hide / mute / rename / reorder /
 * delete), clip rendering, click & shift/cmd selection, drag to move (across
 * tracks, with snapping), edge trimming, ruler scrubbing, playhead, markers,
 * zoom, drag-from-library, and clip context menus. The timeline phase
 * extends this (marquee select, ripple modes, thumbnails, waveforms, ...).
 */
import { Eye, EyeOff, Film, Lock, Music, Scissors, Trash2, Type, Unlock, Volume2, VolumeX, ZoomIn, ZoomOut } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { clipEnd, projectDuration } from '@core/model/queries'
import { createClipForMedia } from '@core/model/factories'
import { formatTimecode, US_PER_SECOND, type Micros } from '@core/model/time'
import type { Clip, Id, Track, TrackKind } from '@core/model/types'
import { addClip, addTrack, findOrCreateTrackFor, groupClips, moveClips, moveTrack, removeTrack, setClipsEnabled, trimClipEnd, trimClipStart, ungroupClips, updateTrack } from '@core/timeline/operations'
import { collectSnapPoints, snapEdges } from '@core/timeline/snapping'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { runCommand } from '../../app/commands'
import { IconButton } from '../../ui/IconButton'
import { openContextMenu, type MenuEntry } from '../../ui/ContextMenu'
import { formatCombo } from '../../platform/shortcuts'
import { ClipKeyframes } from './ClipKeyframes'

export const MEDIA_DRAG_TYPE = 'application/x-creatorland-media'

const HEADER_W = 168
const RULER_H = 28
const TRACK_H: Record<TrackKind, number> = { video: 64, text: 40, audio: 52 }
const SNAP_PX = 8

let gestureSeq = 0

function toX(t: Micros, pps: number): number {
  return (t / US_PER_SECOND) * pps
}
function toT(x: number, pps: number): Micros {
  return Math.round((x / pps) * US_PER_SECOND)
}

/** Pick a "nice" ruler tick interval for the zoom level. */
function tickStep(pps: number): { major: number; minor: number } {
  const candidates = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600]
  const major = candidates.find((s) => s * pps >= 80) ?? 3600
  return { major, minor: major / (major >= 60 ? 6 : 5) }
}

function formatRuler(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  const h = Math.floor(m / 60)
  const ss = Number.isInteger(s) ? String(s).padStart(2, '0') : s.toFixed(1).padStart(4, '0')
  return h ? `${h}:${String(m % 60).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

function trackIcon(kind: TrackKind) {
  return kind === 'video' ? <Film size={13} /> : kind === 'text' ? <Type size={13} /> : <Music size={13} />
}

function apply<R>(label: string, fn: Parameters<ReturnType<typeof editorStore.getState>['apply']>[1], mergeKey?: string) {
  const r = editorStore.getState().apply<R>(label, fn as never, mergeKey ? { mergeKey } : undefined)
  if (!r.ok) toast(r.error, 'error')
  return r
}

function TrackHeader({ track, index, count }: { track: Track; index: number; count: number }) {
  const [renaming, setRenaming] = useState(false)
  const selected = useEditor((s) => s.selection.trackId === track.id)
  const set = (label: string, patch: Partial<Track>) => apply(label, (p) => updateTrack(p, track.id, patch))
  const menu: MenuEntry[] = [
    { label: 'Rename', onSelect: () => setRenaming(true) },
    { label: 'Move up', disabled: index === 0, onSelect: () => apply('Move track', (p) => moveTrack(p, track.id, index - 1)) },
    { label: 'Move down', disabled: index === count - 1, onSelect: () => apply('Move track', (p) => moveTrack(p, track.id, index + 1)) },
    'separator',
    { label: 'Delete track', danger: true, onSelect: () => apply('Delete track', (p) => removeTrack(p, track.id)) }
  ]
  return (
    <div
      className={`track-header track-header--${track.kind}${selected ? ' is-selected' : ''}`}
      style={{ height: TRACK_H[track.kind] }}
      onMouseDown={() => editorStore.getState().selectTrack(track.id)}
      onContextMenu={(e) => openContextMenu(e, menu)}
    >
      <span className="track-header__icon">{trackIcon(track.kind)}</span>
      {renaming ? (
        <input
          autoFocus
          className="track-header__rename"
          defaultValue={track.name}
          onBlur={(e) => {
            setRenaming(false)
            if (e.target.value.trim() && e.target.value !== track.name) set('Rename track', { name: e.target.value.trim() })
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
            if (e.key === 'Escape') setRenaming(false)
          }}
        />
      ) : (
        <span className="track-header__name" onDoubleClick={() => setRenaming(true)} title={track.name}>
          {track.name}
        </span>
      )}
      <span className="track-header__buttons">
        <IconButton icon={track.locked ? <Lock size={12} /> : <Unlock size={12} />} label={track.locked ? 'Unlock track' : 'Lock track'} active={track.locked} onClick={() => set(track.locked ? 'Unlock track' : 'Lock track', { locked: !track.locked })} />
        {track.kind !== 'audio' && (
          <IconButton icon={track.hidden ? <EyeOff size={12} /> : <Eye size={12} />} label={track.hidden ? 'Show track' : 'Hide track'} active={track.hidden} onClick={() => set(track.hidden ? 'Show track' : 'Hide track', { hidden: !track.hidden })} />
        )}
        {track.kind !== 'text' && (
          <IconButton icon={track.muted ? <VolumeX size={12} /> : <Volume2 size={12} />} label={track.muted ? 'Unmute track' : 'Mute track'} active={track.muted} onClick={() => set(track.muted ? 'Unmute track' : 'Mute track', { muted: !track.muted })} />
        )}
      </span>
    </div>
  )
}

interface DragState {
  kind: 'move' | 'trim-start' | 'trim-end'
  ids: Id[]
  originX: number
  originY: number
  originTrackIndex: number
  appliedDelta: Micros
  appliedTrackDelta: number
  key: string
  edges: Micros[]
  snapPoints: Micros[]
  clipStart: Micros
  clipEnd: Micros
  moved: boolean
}

function ClipView({ clip, pps, selected, onPointerDown, onContextMenu }: { clip: Clip; pps: number; selected: boolean; onPointerDown(e: React.PointerEvent, kind: DragState['kind']): void; onContextMenu(e: React.MouseEvent): void }) {
  const left = toX(clip.start, pps)
  const width = Math.max(2, toX(clip.duration, pps))
  return (
    <div
      className={`clip clip--${clip.type}${selected ? ' is-selected' : ''}${clip.enabled ? '' : ' is-disabled'}${clip.groupId ? ' is-grouped' : ''}`}
      style={{ left, width }}
      onPointerDown={(e) => onPointerDown(e, 'move')}
      onContextMenu={onContextMenu}
      data-clip-id={clip.id}
    >
      <div className="clip__handle clip__handle--start" onPointerDown={(e) => onPointerDown(e, 'trim-start')} />
      <span className="clip__label">{clip.name}</span>
      {'speed' in clip && clip.speed !== 1 && <span className="clip__badge">{clip.speed}×</span>}
      {selected && <ClipKeyframes clip={clip} pps={pps} />}
      <div className="clip__handle clip__handle--end" onPointerDown={(e) => onPointerDown(e, 'trim-end')} />
    </div>
  )
}

export function TimelinePanel() {
  const project = useEditor((s) => s.project)
  const pps = useEditor((s) => s.pxPerSecond)
  const playhead = useEditor((s) => s.playhead)
  const selection = useEditor((s) => s.selection.clipIds)
  const scrollRef = useRef<HTMLDivElement>(null)
  const drag = useRef<DragState | null>(null)
  const [snapLine, setSnapLine] = useState<Micros | null>(null)
  const fps = project.settings.fps
  const duration = projectDuration(project)
  const selectedSet = useMemo(() => new Set(selection), [selection])
  const contentWidth = Math.max(toX(duration, pps) + 600, 2000)

  const clipsByTrack = useMemo(() => {
    const m = new Map<Id, Clip[]>()
    for (const c of Object.values(project.clips)) m.set(c.trackId, [...(m.get(c.trackId) ?? []), c])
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

  // Keep the playhead in view while playing.
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !editorStore.getState().playing) return
    const x = toX(playhead, pps)
    if (x > el.scrollLeft + el.clientWidth - HEADER_W - 40) el.scrollLeft = x - 80
  }, [playhead, pps])

  /** Timeline time under a clientX (accounts for scroll and header). */
  const timeAt = (clientX: number) => {
    const el = scrollRef.current!
    const r = el.getBoundingClientRect()
    return Math.max(0, toT(clientX - r.left - HEADER_W + el.scrollLeft, pps))
  }
  const trackIndexAt = (clientY: number) => {
    const el = scrollRef.current!
    const y = clientY - el.getBoundingClientRect().top - RULER_H + el.scrollTop
    const i = trackTops.findIndex((t) => y >= t.top && y < t.top + t.height)
    return i < 0 ? (y < 0 ? 0 : trackTops.length - 1) : i
  }

  // --- ruler scrubbing ---
  const onRulerDown = (e: React.PointerEvent) => {
    e.preventDefault()
    const st = editorStore.getState()
    st.setPlaying(false)
    st.setPlayhead(timeAt(e.clientX))
    const move = (ev: PointerEvent) => st.setPlayhead(timeAt(ev.clientX))
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  // --- clip drag (move / trim) ---
  const onClipPointerDown = (clip: Clip) => (e: React.PointerEvent, kind: DragState['kind']) => {
    if (e.button !== 0) return
    e.stopPropagation()
    const st = editorStore.getState()
    const additive = e.shiftKey || e.metaKey || e.ctrlKey
    if (additive) {
      st.select([clip.id], { additive: true })
      return
    }
    if (!selectedSet.has(clip.id)) st.select([clip.id])
    const ids = kind === 'move' ? editorStore.getState().selection.clipIds : [clip.id]
    const clips = ids.map((id) => project.clips[id])
    const exclude = new Set(ids)
    drag.current = {
      kind,
      ids,
      originX: e.clientX,
      originY: e.clientY,
      originTrackIndex: project.tracks.findIndex((t) => t.id === clip.trackId),
      appliedDelta: 0,
      appliedTrackDelta: 0,
      key: `drag-${++gestureSeq}`,
      edges: kind === 'move' ? clips.flatMap((c) => [c.start, clipEnd(c)]) : kind === 'trim-start' ? [clip.start] : [clipEnd(clip)],
      snapPoints: collectSnapPoints(project, { playhead: st.playhead, exclude }),
      clipStart: clip.start,
      clipEnd: clipEnd(clip),
      moved: false
    }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    const target = e.currentTarget as HTMLElement
    const move = (ev: PointerEvent) => {
      const d = drag.current
      if (!d) return
      if (!d.moved && Math.abs(ev.clientX - d.originX) < 3 && Math.abs(ev.clientY - d.originY) < 3) return
      d.moved = true
      let delta = toT(ev.clientX - d.originX, pps)
      const snap = ev.altKey ? { delta: 0, point: null } : snapEdges(d.edges.map((x) => x + delta), d.snapPoints, toT(SNAP_PX, pps))
      delta += snap.delta
      setSnapLine(snap.point)
      if (d.kind === 'move') {
        const trackDelta = trackIndexAt(ev.clientY) - d.originTrackIndex
        const dd = delta - d.appliedDelta
        const dt = trackDelta - d.appliedTrackDelta
        if (dd === 0 && dt === 0) return
        const r = editorStore.getState().apply('Move clips', (p) => moveClips(p, d.ids, dd, dt), { mergeKey: d.key })
        if (r.ok) {
          d.appliedDelta = delta
          d.appliedTrackDelta = trackDelta
        } else if (dt !== 0) {
          // Track change blocked: try horizontal only.
          const r2 = editorStore.getState().apply('Move clips', (p) => moveClips(p, d.ids, dd, 0), { mergeKey: d.key })
          if (r2.ok) d.appliedDelta = delta
        }
      } else if (d.kind === 'trim-start') {
        editorStore.getState().apply('Trim clip', (p) => trimClipStart(p, d.ids[0], d.clipStart + delta), { mergeKey: d.key })
      } else {
        editorStore.getState().apply('Trim clip', (p) => trimClipEnd(p, d.ids[0], d.clipEnd + delta), { mergeKey: d.key })
      }
    }
    const up = () => {
      drag.current = null
      setSnapLine(null)
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', up)
      target.removeEventListener('pointercancel', up)
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', up)
    target.addEventListener('pointercancel', up)
  }

  const clipMenu = (clip: Clip) => (e: React.MouseEvent) => {
    const st = editorStore.getState()
    if (!selectedSet.has(clip.id)) st.select([clip.id])
    const ids = editorStore.getState().selection.clipIds
    const grouped = ids.some((id) => project.clips[id]?.groupId)
    openContextMenu(e, [
      { label: 'Split at playhead', shortcut: formatCombo('Mod+B'), onSelect: () => runCommand('split') },
      { label: 'Duplicate', shortcut: formatCombo('Mod+D'), onSelect: () => runCommand('duplicate') },
      { label: 'Copy', shortcut: formatCombo('Mod+C'), onSelect: () => runCommand('copy') },
      'separator',
      { label: clip.enabled ? 'Disable clip' : 'Enable clip', onSelect: () => apply(clip.enabled ? 'Disable clip' : 'Enable clip', (p) => setClipsEnabled(p, ids, !clip.enabled)) },
      grouped ? { label: 'Ungroup', onSelect: () => apply('Ungroup', (p) => ungroupClips(p, ids)) } : { label: 'Group', disabled: ids.length < 2, onSelect: () => apply('Group', (p) => void groupClips(p, ids)) },
      'separator',
      { label: 'Delete', shortcut: '⌫', danger: true, onSelect: () => runCommand('delete') },
      { label: 'Ripple delete', shortcut: '⇧⌫', danger: true, onSelect: () => runCommand('rippleDelete') }
    ])
  }

  // --- drop media from the library ---
  const onDrop = (e: React.DragEvent) => {
    const mediaId = e.dataTransfer.getData(MEDIA_DRAG_TYPE)
    if (!mediaId) return
    e.preventDefault()
    const media = project.media[mediaId]
    if (!media) return
    const start = timeAt(e.clientX)
    const preferred = project.tracks[trackIndexAt(e.clientY)]?.id
    const r = apply<Id>(`Add ${media.name}`, (p) => {
      const c = createClipForMedia(media, { trackId: '', start })
      const track = findOrCreateTrackFor(p, c.type, start, c.duration, preferred)
      return addClip(p, { ...c, trackId: track.id }).id
    })
    if (r.ok) editorStore.getState().select([r.value])
  }

  const ticks = useMemo(() => {
    const { major, minor } = tickStep(pps)
    const end = contentWidth / pps
    const out: { x: number; label?: string }[] = []
    for (let s = 0; s <= end; s += minor) {
      const isMajor = Math.abs(s / major - Math.round(s / major)) < 1e-6
      out.push({ x: s * pps, label: isMajor ? formatRuler(Math.round(s * 10) / 10) : undefined })
    }
    return out
  }, [pps, contentWidth])

  const totalTracksH = trackTops.reduce((h, t) => h + t.height, 0)

  return (
    <section className="panel timeline" aria-label="Timeline">
      <div className="timeline__toolbar">
        <IconButton icon={<Scissors size={15} />} label="Split" shortcut={formatCombo('Mod+B')} onClick={() => runCommand('split')} />
        <IconButton icon={<Trash2 size={15} />} label="Delete" shortcut="⌫" onClick={() => runCommand('delete')} disabled={!selection.length} />
        <span className="toolbar__divider" />
        <button type="button" className="btn" onClick={() => apply('Add video track', (p) => void addTrack(p, 'video'))} data-tooltip="Add a video/photo track on top">
          <Film size={13} /> Video track
        </button>
        <button type="button" className="btn" onClick={() => apply('Add text track', (p) => void addTrack(p, 'text'))} data-tooltip="Add a text track on top">
          <Type size={13} /> Text track
        </button>
        <button type="button" className="btn" onClick={() => apply('Add audio track', (p) => void addTrack(p, 'audio'))} data-tooltip="Add an audio track at the bottom">
          <Music size={13} /> Audio track
        </button>
        <span className="timeline__spacer" />
        <span className="timeline__time mono">{formatTimecode(playhead, fps)}</span>
        <IconButton icon={<ZoomOut size={15} />} label="Zoom out" shortcut={formatCombo('Mod+-')} onClick={() => runCommand('zoomOut')} />
        <input
          type="range"
          className="timeline__zoom"
          min={0}
          max={100}
          step={0.5}
          aria-label="Timeline zoom"
          value={Math.log(pps / 2) / Math.log(1000) * 100}
          onChange={(e) => editorStore.getState().setZoom(2 * Math.pow(1000, Number(e.target.value) / 100))}
        />
        <IconButton icon={<ZoomIn size={15} />} label="Zoom in" shortcut={formatCombo('Mod+=')} onClick={() => runCommand('zoomIn')} />
      </div>
      <div
        className="timeline__scroll"
        ref={scrollRef}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes(MEDIA_DRAG_TYPE)) {
            e.preventDefault()
            e.dataTransfer.dropEffect = 'copy'
          }
        }}
        onDrop={onDrop}
        onWheel={(e) => {
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault()
            editorStore.getState().setZoom(pps * Math.pow(1.0015, -e.deltaY))
          }
        }}
      >
        <div className="timeline__content" style={{ width: contentWidth + HEADER_W, minHeight: RULER_H + totalTracksH + 60 }}>
          <div className="timeline__ruler-row" style={{ height: RULER_H }}>
            <div className="timeline__corner" style={{ width: HEADER_W }} />
            <div className="timeline__ruler" style={{ width: contentWidth }} onPointerDown={onRulerDown}>
              {ticks.map((t, i) => (
                <div key={i} className={`tick${t.label ? ' tick--major' : ''}`} style={{ left: t.x }}>
                  {t.label && <span>{t.label}</span>}
                </div>
              ))}
              {project.markers.map((m) => (
                <div key={m.id} className="marker" style={{ left: toX(m.time, pps), borderTopColor: m.color }} title={m.label || formatTimecode(m.time, fps)} />
              ))}
            </div>
          </div>
          <div className="timeline__body">
            <div className="timeline__headers" style={{ width: HEADER_W }}>
              {project.tracks.map((t, i) => (
                <TrackHeader key={t.id} track={t} index={i} count={project.tracks.length} />
              ))}
            </div>
            <div
              className="timeline__lanes"
              style={{ width: contentWidth }}
              onPointerDown={(e) => {
                if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('lane')) editorStore.getState().clearSelection()
              }}
            >
              {project.tracks.map((t) => (
                <div key={t.id} className={`lane lane--${t.kind}${t.locked ? ' is-locked' : ''}${t.hidden ? ' is-hidden' : ''}`} style={{ height: TRACK_H[t.kind] }}>
                  {(clipsByTrack.get(t.id) ?? []).map((c) => (
                    <ClipView key={c.id} clip={c} pps={pps} selected={selectedSet.has(c.id)} onPointerDown={onClipPointerDown(c)} onContextMenu={clipMenu(c)} />
                  ))}
                </div>
              ))}
              {project.tracks.length === 0 && <div className="timeline__empty">Add a track to start editing.</div>}
              {Object.keys(project.clips).length === 0 && project.tracks.length > 0 && (
                <div className="timeline__empty">Drag media here from the library, or double-click a media item.</div>
              )}
            </div>
          </div>
          {snapLine !== null && <div className="snap-line" style={{ left: HEADER_W + toX(snapLine, pps), top: RULER_H, height: totalTracksH }} />}
          <div className="playhead" style={{ left: HEADER_W + toX(playhead, pps), height: RULER_H + totalTracksH + 40 }}>
            <div className="playhead__head" onPointerDown={onRulerDown} />
          </div>
        </div>
      </div>
    </section>
  )
}
