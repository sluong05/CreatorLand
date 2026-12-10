/** Track header: name (double-click to rename), lock / hide / mute / solo, context menu, drag to reorder. */
import { Eye, EyeOff, Film, GripVertical, Headphones, Lock, Music, SlidersHorizontal, Type, Unlock, Volume2, VolumeX } from 'lucide-react'
import { memo, useState } from 'react'
import type { Track, TrackKind } from '@core/model/types'
import { addTrack, moveTrack, removeTrack, updateTrack } from '@core/timeline/operations'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { IconButton } from '../../ui/IconButton'
import { openContextMenu, type MenuEntry } from '../../ui/ContextMenu'
import { clampTrackHeight, trackHeight } from '@core/model/trackHeight'
import '../../styles/audioTools.css'
import { TRACK_H } from './geometry'
import { mainTrack } from '@core/timeline/rippleInsert'
import { CoverTile } from '../cover/CoverTile'
import { withUndoToast } from '../../app/undoToast'
import { usePrefs } from '../settings/appPrefs'

export function applyOrToast(label: string, recipe: Parameters<ReturnType<typeof editorStore.getState>['apply']>[1], mergeKey?: string) {
  const r = editorStore.getState().apply(label, recipe as never, mergeKey ? { mergeKey } : undefined)
  if (!r.ok) toast(r.error, 'error')
  return r
}

function trackIcon(kind: TrackKind) {
  return kind === 'video' ? <Film size={13} /> : kind === 'text' ? <Type size={13} /> : <Music size={13} />
}

interface Props {
  track: Track
  index: number
  count: number
  /** Start a drag-to-reorder gesture from the grip. */
  onReorderStart(e: React.PointerEvent, track: Track): void
}

function TrackHeaderImpl({ track, index, count, onReorderStart }: Props) {
  const [renaming, setRenaming] = useState(false)
  // Re-render when the track height preset changes (TL-050; trackHeight reads it).
  usePrefs((s) => s.trackDensity)
  const selected = useEditor((s) => s.selection.trackId === track.id)
  const isMain = useEditor((s) => mainTrack(s.project)?.id === track.id)
  const set = (label: string, patch: Partial<Track>) => applyOrToast(label, (p) => updateTrack(p, track.id, patch))
  const menu: MenuEntry[] = [
    { label: 'Rename', onSelect: () => setRenaming(true) },
    { label: 'Move up', disabled: index === 0, onSelect: () => applyOrToast('Move track', (p) => moveTrack(p, track.id, index - 1)) },
    { label: 'Move down', disabled: index === count - 1, onSelect: () => applyOrToast('Move track', (p) => moveTrack(p, track.id, index + 1)) },
    { label: 'Add track above', onSelect: () => applyOrToast('Add track', (p) => void addTrack(p, track.kind, index)) },
    { label: 'Add track below', onSelect: () => applyOrToast('Add track', (p) => void addTrack(p, track.kind, index + 1)) },
    { label: 'Select all clips on track', onSelect: () => editorStore.getState().select(Object.values(editorStore.getState().project.clips).filter((c) => c.trackId === track.id).map((c) => c.id)) },
    'separator',
    {
      label: 'Delete track',
      danger: true,
      testId: 'track-menu-delete',
      onSelect: () => {
        const n = Object.values(editorStore.getState().project.clips).filter((c) => c.trackId === track.id).length
        withUndoToast(applyOrToast('Delete track', (p) => removeTrack(p, track.id)), n ? `Deleted ${track.name} and its ${n} clip${n === 1 ? '' : 's'}` : `Deleted ${track.name}`)
      }
    }
  ]
  return (
    <div
      className={`track-header track-header--${track.kind}${selected ? ' is-selected' : ''}`}
      style={{ height: trackHeight(track) }}
      data-track-id={track.id}
      onMouseDown={() => editorStore.getState().selectTrack(track.id)}
      onContextMenu={(e) => openContextMenu(e, menu)}
    >
      <span className="track-header__grip" data-tooltip="Drag to reorder" onPointerDown={(e) => onReorderStart(e, track)}>
        <GripVertical size={12} />
      </span>
      <span className="track-header__icon">{track.adjustment ? <SlidersHorizontal size={13} /> : trackIcon(track.kind)}</span>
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
      {isMain && <CoverTile />}
      <span className="track-header__buttons">
        <IconButton icon={track.locked ? <Lock size={12} /> : <Unlock size={12} />} label={track.locked ? 'Unlock track' : 'Lock track'} active={track.locked} onClick={() => set(track.locked ? 'Unlock track' : 'Lock track', { locked: !track.locked })} />
        {track.kind !== 'audio' && (
          <IconButton icon={track.hidden ? <EyeOff size={12} /> : <Eye size={12} />} label={track.hidden ? 'Show track' : 'Hide track'} active={track.hidden} onClick={() => set(track.hidden ? 'Show track' : 'Hide track', { hidden: !track.hidden })} />
        )}
        {track.kind !== 'text' && (
          <>
            <IconButton icon={track.muted ? <VolumeX size={12} /> : <Volume2 size={12} />} label={track.muted ? 'Unmute track' : 'Mute track'} active={track.muted} onClick={() => set(track.muted ? 'Unmute track' : 'Mute track', { muted: !track.muted })} />
            <IconButton icon={<Headphones size={12} />} label={track.solo ? 'Unsolo track' : 'Solo track (hear only soloed tracks)'} active={track.solo} className="track-header__solo" onClick={() => set(track.solo ? 'Unsolo track' : 'Solo track', { solo: !track.solo })} />
          </>
        )}
      </span>
      <span
        className="track-header__resize"
        data-testid="track-resize"
        data-tooltip="Drag to make the track taller or shorter (double-click: default height)"
        onPointerDown={(e) => startResize(e, track)}
        onDoubleClick={() => applyOrToast('Track height', (p) => updateTrack(p, track.id, { height: undefined }))}
      />
    </div>
  )
}

/** Drag the bottom edge of a track header to change the lane height (AU-043). One undo step per drag. */
function startResize(e: React.PointerEvent, track: Track): void {
  if (e.button !== 0) return
  e.preventDefault()
  e.stopPropagation()
  const y0 = e.clientY
  const h0 = trackHeight(track)
  const key = `track-height-${track.id}-${Date.now()}`
  const move = (ev: PointerEvent) => {
    const h = clampTrackHeight(track.kind, h0 + ev.clientY - y0)
    if ((editorStore.getState().project.tracks.find((t) => t.id === track.id)?.height ?? undefined) === h) return
    applyOrToast('Track height', (p) => updateTrack(p, track.id, { height: h }), key)
  }
  const up = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
}

export const TrackHeader = memo(TrackHeaderImpl)
