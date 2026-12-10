/**
 * The media library browser: folders, search/filter/sort, posters, rename,
 * preview, proxies/conversions and relinking. Pure library logic lives in
 * core/media/library.ts; this file is UI only.
 */
import { AlertTriangle, Check, ChevronRight, Eraser, Film, Folder, FolderInput, FolderPlus, Gauge, Image as ImageIcon, Monitor, Music, Plus, Search, Star, Trash2, Upload, Video, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { setMediaFavorite, unusedMediaIds, usedMediaIds } from '@core/media/library'
import { useMediaView, type MediaThumbSize } from './mediaView'
import { useThumbnails } from '../timeline/clipVisuals'
import { addLogoPath } from '../brand/BrandKit'
import { withUndoToast } from '../../app/undoToast'
import { childFolders, createFolder, deleteFolder, folderPath, mediaInUse, moveFolder, moveMediaToFolder, queryMedia, rangeSelection, removeMediaAssets, renameFolder, renameMedia, type MediaFilter, type MediaSort } from '@core/media/library'
import { formatDuration } from '@core/model/time'
import { mediaUsageCount } from '@core/model/queries'
import type { Id, MediaAsset, MediaFolder, MediaKind } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { toast, useUi } from '../../state/ui'
import { openContextMenu, type MenuEntry } from '../../ui/ContextMenu'
import { addAudioOnlyToTimeline, extractAudioToLibrary } from './extractAudio'
import { api, isDesktop } from '../../platform/api'
import { MEDIA_DRAG_TYPE } from '../timeline/TimelinePanel'
import { LIBRARY_SELECT_ALL_EVENT } from '../../app/commands'
import { openVideoRecorder } from './RecordVideoDialog'
import { importDroppedFiles, importFolderFromDialog, importMediaFromDialog, placeOnTimeline, setImportFolder } from './importMedia'
import { addMediaToTimeline } from './addMedia'
import { openMediaPreview } from './MediaPreviewDialog'
import { cancelMediaJob, ensureJobSubscription, jobKey, startMediaJob, useMediaJobs } from './mediaJobs'
import { usePoster } from './posters'
import { findMissingInFolder, relinkOne } from './relink'
import '../../styles/library.css'
import { REVEAL_MEDIA_EVENT } from '../timeline/timelineUi'
import { openSlideshowDialog } from '../slideshow/SlideshowDialog'

const FOLDER_DRAG_TYPE = 'application/x-creatorland-folder'

function report(r: { ok: boolean; error?: string }): boolean {
  if (!r.ok && r.error) toast(r.error, 'error')
  return r.ok
}

function InlineRename({ value, onDone }: { value: string; onDone(v: string | null): void }) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    ref.current?.select()
  }, [])
  return (
    <input
      ref={ref}
      className="media-card__rename"
      defaultValue={value}
      aria-label="New name"
      autoFocus
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onBlur={(e) => onDone(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
        if (e.key === 'Escape') onDone(null)
        e.stopPropagation()
      }}
    />
  )
}

/** Video cards scrub through the timeline thumbnail strip under the pointer (MI-008). */
function useHoverScrub(m: MediaAsset) {
  const [frac, setFrac] = useState<number | null>(null)
  const strip = useThumbnails(frac !== null && m.kind === 'video' && !m.missing ? { path: m.path, convertedPath: m.convertedPath } : null)
  const n = strip?.urls.length ?? 0
  const index = frac !== null && n ? Math.min(n - 1, Math.max(0, Math.floor(frac * n))) : null
  return {
    url: index !== null ? strip!.urls[index] : null,
    index,
    frac,
    handlers:
      m.kind === 'video' && !m.missing
        ? {
            onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
              const r = e.currentTarget.getBoundingClientRect()
              setFrac(r.width > 0 ? Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) : 0)
            },
            onPointerLeave: () => setFrac(null)
          }
        : {}
  }
}

function MediaCard({ m, selected, used, renaming, onSelect, onRename, onRenameDone, batchMenu }: {
  m: MediaAsset
  selected: boolean
  /** A clip on the timeline uses this media (MI-012). */
  used: boolean
  renaming: boolean
  onSelect(e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }): void
  onRename(): void
  onRenameDone(v: string | null): void
  /** Menu for several selected items (when this card is one of them), else null. */
  batchMenu(): MenuEntry[] | null
}) {
  const poster = usePoster(m)
  const scrub = useHoverScrub(m)
  const convert = useMediaJobs((s) => s.jobs[jobKey('convert', m.path)])
  const proxy = useMediaJobs((s) => s.jobs[jobKey('proxy', m.path)])
  const converting = !!m.conversionNote && !m.convertedPath
  const proxyRunning = proxy && (proxy.state === 'running' || proxy.state === 'queued')
  const menu = (): MenuEntry[] => {
    const project = editorStore.getState().project
    const moveTargets = [{ id: null as Id | null, name: 'Media (top level)' }, ...Object.values(project.mediaFolders).map((f) => ({ id: f.id as Id | null, name: folderPath(project, f.id).map((x) => x.name).join(' / ') }))]
      .filter((t) => t.id !== m.folderId)
      .slice(0, 12)
    return [
      { label: 'Add to timeline at playhead', disabled: m.missing, onSelect: () => addMediaToTimeline(m) },
      ...(m.kind === 'video' && m.hasAudio
        ? ([
            { label: 'Add audio only to timeline', disabled: m.missing, testId: 'media-menu-audio-only', onSelect: () => void addAudioOnlyToTimeline(m) },
            { label: 'Extract audio to library', disabled: m.missing, testId: 'media-menu-extract-audio', onSelect: () => void extractAudioToLibrary(m) }
          ] as MenuEntry[])
        : []),
      { label: 'Preview and info', shortcut: 'Space', onSelect: () => openMediaPreview(m.id) },
      { label: m.favorite ? 'Remove from Favorites' : 'Add to Favorites', testId: 'media-menu-favorite', onSelect: () => toggleFavorite([m.id], !m.favorite) },
      { label: 'Rename', shortcut: '↩', onSelect: onRename },
      'separator',
      ...moveTargets.map((t) => ({ label: `Move to ${t.name}`, onSelect: () => report(editorStore.getState().apply('Move media', (p) => moveMediaToFolder(p, [m.id], t.id))) })),
      ...(moveTargets.length ? (['separator'] as MenuEntry[]) : []),
      ...(m.kind === 'video'
        ? ([
            proxyRunning
              ? { label: 'Cancel proxy', onSelect: () => cancelMediaJob('proxy', m.path) }
              : m.proxyPath
                ? { label: 'Remove proxy', onSelect: () => editorStore.getState().patchMedia(m.id, { proxyPath: undefined }) }
                : { label: 'Create proxy for smoother preview', disabled: m.missing, onSelect: () => void startMediaJob('proxy', m) }
          ] as MenuEntry[])
        : []),
      ...(m.missing ? ([{ label: 'Relink…', onSelect: () => void relinkOne(m) }] as MenuEntry[]) : [{ label: 'Replace file…', onSelect: () => void relinkOne(m) } as MenuEntry]),
      { label: 'Show in Finder', disabled: m.missing, onSelect: () => void api.media.reveal(m.path) },
      ...(m.kind === 'image' && !m.missing ? ([{ label: 'Add to brand kit (logo)', onSelect: () => addLogoPath(m.path, m.name.replace(/\.[^.]+$/, '')), testId: 'media-add-brand-logo' }] as MenuEntry[]) : []),
      'separator',
      { label: 'Remove from project', danger: true, onSelect: () => requestRemove([m.id]) }
    ]
  }
  return (
    <div
      className={`media-card${selected ? ' is-selected' : ''}${m.missing ? ' is-missing' : ''}`}
      title={m.path}
      draggable={!renaming}
      tabIndex={0}
      data-media-id={m.id}
      aria-selected={selected}
      onClick={(e) => onSelect(e)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onRename()
        else if (e.key === ' ') {
          e.preventDefault()
          e.stopPropagation()
          openMediaPreview(m.id)
        }
      }}
      onDragStart={(e) => {
        e.dataTransfer.setData(MEDIA_DRAG_TYPE, m.id)
        e.dataTransfer.effectAllowed = 'copyMove'
      }}
      onDoubleClick={() => (m.missing ? void relinkOne(m) : addMediaToTimeline(m))}
      onContextMenu={(e) => {
        const batch = selected ? batchMenu() : null
        if (!batch) onSelect({ metaKey: false, ctrlKey: false, shiftKey: false })
        openContextMenu(e, batch ?? menu())
      }}
    >
      <div className={`media-card__thumb media-card__thumb--${m.kind}`} {...scrub.handlers} data-scrub-index={scrub.index ?? undefined}>
        {poster ? <img src={poster} alt="" draggable={false} className="media-card__poster" /> : m.kind === 'video' ? <Film size={22} /> : m.kind === 'image' ? <ImageIcon size={22} /> : <Music size={22} />}
        {scrub.url && <img src={scrub.url} alt="" draggable={false} className="media-card__scrub" data-testid="media-scrub-frame" />}
        {scrub.frac !== null && scrub.url && <span className="media-card__scrubline" style={{ left: `${scrub.frac * 100}%` }} />}
        {used && (
          <span className="media-card__badge media-card__badge--used" data-testid="media-used-badge" data-tooltip="Used on the timeline">
            <Check size={10} /> Used
          </span>
        )}
        {m.kind !== 'image' && <span className="media-card__duration mono">{formatDuration(m.duration)}</span>}
        {m.missing && (
          <span className="media-card__badge media-card__badge--missing" data-tooltip="File not found. Double-click to relink.">
            <AlertTriangle size={11} /> Missing
          </span>
        )}
        {!m.missing && m.proxyPath && <span className="media-card__badge" data-tooltip="Proxy ready">P</span>}
        {(converting || proxyRunning) && (
          <div className="media-card__progress" data-tooltip={converting ? m.conversionNote : 'Creating proxy'}>
            <span style={{ width: `${Math.round(((converting ? convert?.progress : proxy?.progress) ?? 0) * 100)}%` }} />
          </div>
        )}
        <button
          type="button"
          className={`media-card__star${m.favorite ? ' is-on' : ''}`}
          aria-label={m.favorite ? `Remove ${m.name} from Favorites` : `Add ${m.name} to Favorites`}
          aria-pressed={!!m.favorite}
          data-tooltip={m.favorite ? 'Starred (click to unstar)' : 'Star'}
          data-testid="media-star"
          onClick={(e) => {
            e.stopPropagation()
            toggleFavorite([m.id], !m.favorite)
          }}
        >
          <Star size={12} fill={m.favorite ? 'currentColor' : 'none'} />
        </button>
        {!m.missing && (
          <button type="button" className="media-card__add" aria-label={`Add ${m.name} to timeline`} data-tooltip="Add to timeline" onClick={(e) => { e.stopPropagation(); addMediaToTimeline(m) }}>
            <Plus size={14} />
          </button>
        )}
      </div>
      {renaming ? <InlineRename value={m.name} onDone={onRenameDone} /> : <div className="media-card__name">{m.name}</div>}
      <div className="media-card__meta">
        {m.width && m.height ? `${m.width}×${m.height}` : m.kind === 'audio' && m.sampleRate ? `${m.sampleRate / 1000} kHz` : ''}
        {m.fps ? ` · ${Math.round(m.fps * 100) / 100} fps` : ''}
      </div>
    </div>
  )
}

/** Star / unstar media (MI-021), one undo step. */
function toggleFavorite(ids: Id[], on: boolean): void {
  report(editorStore.getState().apply(on ? 'Star media' : 'Unstar media', (p) => setMediaFavorite(p, ids, on)))
}

/** MI-013: remove every media item nothing in the project uses (one undo step). */
function removeAllUnused(kinds: MediaKind[]): void {
  const st = editorStore.getState()
  const ids = unusedMediaIds(st.project, kinds)
  if (!ids.length) {
    toast('Every file in the library is used in the project')
    return
  }
  const r = st.apply(`Remove ${ids.length} unused file${ids.length === 1 ? '' : 's'}`, (p) => removeMediaAssets(p, ids))
  if (!r.ok) {
    report(r)
    return
  }
  toast(`Removed ${ids.length} unused file${ids.length === 1 ? '' : 's'} from the project. Undo brings them back.`, 'success')
}

/** Asks MediaBrowser to remove media (it confirms first when clips use any of it). */
const REMOVE_EVENT = 'creatorland:library-remove'
function requestRemove(ids: Id[]): void {
  window.dispatchEvent(new CustomEvent<Id[]>(REMOVE_EVENT, { detail: ids }))
}

function removeNow(ids: Id[], withClips: boolean): void {
  const project = editorStore.getState().project
  const label = ids.length === 1 ? `Remove ${project.media[ids[0]]?.name ?? 'media'}` : `Remove ${ids.length} files`
  report(withUndoToast(editorStore.getState().apply(label, (p) => void removeMediaAssets(p, ids, { withClips })), `${label.replace(/^Remove /, 'Removed ')}`))
}

/** Batch actions on the library selection (in selection order). */
function addSelectionToTimeline(ids: Id[]): void {
  const media = editorStore.getState().project.media
  const assets = ids.map((id) => media[id]).filter((m): m is MediaAsset => !!m)
  const missing = assets.filter((m) => m.missing)
  if (missing.length) toast(`${missing.length} missing file${missing.length > 1 ? 's were' : ' was'} skipped. Relink first.`, 'error')
  const ok = assets.filter((m) => !m.missing)
  if (ok.length) placeOnTimeline(ok, { at: 'playhead' })
}

function proxiesForSelection(ids: Id[]): number {
  const media = editorStore.getState().project.media
  const videos = ids.map((id) => media[id]).filter((m): m is MediaAsset => !!m && m.kind === 'video' && !m.missing && !m.proxyPath)
  for (const m of videos) void startMediaJob('proxy', m)
  if (!videos.length) toast('No selected video needs a proxy')
  else toast(`Creating ${videos.length} prox${videos.length > 1 ? 'ies' : 'y'}`, 'success')
  return videos.length
}

function FolderCard({ f, count, renaming, onOpen, onRename, onRenameDone }: { f: MediaFolder; count: number; renaming: boolean; onOpen(): void; onRename(): void; onRenameDone(v: string | null): void }) {
  const [over, setOver] = useState(false)
  return (
    <div
      className={`media-card media-card--folder${over ? ' is-drop-target' : ''}`}
      tabIndex={0}
      draggable={!renaming}
      data-folder-id={f.id}
      onDoubleClick={onOpen}
      onKeyDown={(e) => e.key === 'Enter' && onOpen()}
      onDragStart={(e) => e.dataTransfer.setData(FOLDER_DRAG_TYPE, f.id)}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(MEDIA_DRAG_TYPE) || e.dataTransfer.types.includes(FOLDER_DRAG_TYPE)) {
          e.preventDefault()
          e.stopPropagation()
          setOver(true)
        }
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false)
        const mediaId = e.dataTransfer.getData(MEDIA_DRAG_TYPE)
        const folderId = e.dataTransfer.getData(FOLDER_DRAG_TYPE)
        if (!mediaId && !folderId) return
        e.preventDefault()
        e.stopPropagation()
        if (mediaId) report(editorStore.getState().apply('Move media', (p) => moveMediaToFolder(p, [mediaId], f.id)))
        else if (folderId !== f.id) report(editorStore.getState().apply('Move folder', (p) => moveFolder(p, folderId, f.id)))
      }}
      onContextMenu={(e) =>
        openContextMenu(e, [
          { label: 'Open', onSelect: onOpen },
          { label: 'Rename', onSelect: onRename },
          'separator',
          { label: 'Delete folder (keeps its media)', danger: true, onSelect: () => report(withUndoToast(editorStore.getState().apply('Delete folder', (p) => deleteFolder(p, f.id)), `Deleted folder ${f.name}`)) }
        ])
      }
    >
      <div className="media-card__thumb media-card__thumb--folder">
        <Folder size={30} />
        <span className="media-card__duration">{count}</span>
      </div>
      {renaming ? <InlineRename value={f.name} onDone={onRenameDone} /> : <div className="media-card__name">{f.name}</div>}
      <div className="media-card__meta">Folder</div>
    </div>
  )
}

export function MediaBrowser({ kinds }: { kinds: MediaKind[] }) {
  const project = useEditor((s) => s.project)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<MediaSort>('date')
  const [filter, setFilter] = useState<MediaFilter>('all')
  const [folderId, setFolderId] = useState<Id | null>(null)
  /** Selected media, in the order it was selected. */
  const [selected, setSelected] = useState<Id[]>([])
  const [anchor, setAnchor] = useState<Id | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<{ ids: Id[]; used: Id[] } | null>(null)
  const [renaming, setRenaming] = useState<Id | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const useProxies = useUi((s) => s.useProxies)
  const setUseProxies = useUi((s) => s.setUseProxies)

  useEffect(ensureJobSubscription, [])
  // Clip menu "Show in media library": open the item's folder, select it and scroll to it.
  useEffect(() => {
    const reveal = (e: Event) => {
      const id = (e as CustomEvent<Id>).detail
      const m = editorStore.getState().project.media[id]
      if (!m || !kinds.includes(m.kind)) return
      setQuery('')
      setFilter('all')
      setFolderId(m.folderId ?? null)
      setSelected([id])
      requestAnimationFrame(() => document.querySelector(`.media-card[data-media-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' }))
    }
    window.addEventListener(REVEAL_MEDIA_EVENT, reveal)
    return () => window.removeEventListener(REVEAL_MEDIA_EVENT, reveal)
  }, [kinds])
  // The folder may be deleted (or undone away) while open.
  const currentFolder = folderId && project.mediaFolders[folderId] ? folderId : null
  useEffect(() => setImportFolder(currentFolder), [currentFolder])

  const searching = query.trim().length > 0 || filter === 'missing' || filter === 'used' || filter === 'unused' || filter === 'favorites'
  const usedIds = useMemo(() => usedMediaIds(project), [project])
  const unusedCount = useMemo(() => Object.values(project.media).filter((m) => !usedIds.has(m.id) && kinds.includes(m.kind)).length, [project.media, usedIds, kinds])
  const view = useMediaView()
  const items = useMemo(() => queryMedia(project, { query, sort, filter, kinds, folderId: searching ? undefined : currentFolder }), [project, query, sort, filter, kinds, currentFolder, searching])
  const folders = useMemo(() => (searching || kinds.length < 3 ? [] : childFolders(project, currentFolder)), [project, currentFolder, searching, kinds])
  const crumbs = folderPath(project, currentFolder)
  const missingCount = useMemo(() => Object.values(project.media).filter((m) => m.missing).length, [project.media])
  const countIn = (id: Id) => Object.values(project.media).filter((m) => m.folderId === id).length + Object.values(project.mediaFolders).filter((f) => f.parentId === id).length

  // Forget selected media that was removed (or undone away).
  const liveSelected = useMemo(() => selected.filter((id) => project.media[id]), [selected, project.media])
  const selectedSet = useMemo(() => new Set(liveSelected), [liveSelected])
  useEffect(() => {
    const onRemove = (e: Event) => {
      const ids = ((e as CustomEvent<Id[]>).detail ?? []).filter((id) => editorStore.getState().project.media[id])
      if (!ids.length) return
      const used = mediaInUse(editorStore.getState().project, ids)
      if (used.length) setConfirmRemove({ ids, used })
      else removeNow(ids, false)
    }
    window.addEventListener(REMOVE_EVENT, onRemove)
    return () => window.removeEventListener(REMOVE_EVENT, onRemove)
  }, [])
  const itemsRef = useRef(items)
  itemsRef.current = items
  useEffect(() => {
    const all = () => {
      setSelected(itemsRef.current.map((m) => m.id))
      setAnchor(itemsRef.current[0]?.id ?? null)
    }
    window.addEventListener(LIBRARY_SELECT_ALL_EVENT, all)
    return () => window.removeEventListener(LIBRARY_SELECT_ALL_EVENT, all)
  }, [])

  const selectCard = (id: Id, e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }) => {
    if (e.shiftKey) {
      const range = rangeSelection(items.map((m) => m.id), anchor, id)
      setSelected(e.metaKey || e.ctrlKey ? [...liveSelected.filter((x) => !range.includes(x)), ...range] : range)
      return
    }
    setAnchor(id)
    if (e.metaKey || e.ctrlKey) setSelected(liveSelected.includes(id) ? liveSelected.filter((x) => x !== id) : [...liveSelected, id])
    else setSelected([id])
  }

  const batchMenu = (): MenuEntry[] | null => {
    if (liveSelected.length < 2) return null
    const ids = liveSelected
    const n = ids.length
    const project = editorStore.getState().project
    const videos = ids.filter((id) => project.media[id]?.kind === 'video' && !project.media[id].proxyPath).length
    const moveTargets = [{ id: null as Id | null, name: 'Media (top level)' }, ...Object.values(project.mediaFolders).map((f) => ({ id: f.id as Id | null, name: folderPath(project, f.id).map((x) => x.name).join(' / ') }))].slice(0, 12)
    return [
      { label: `Add ${n} to timeline at playhead`, onSelect: () => addSelectionToTimeline(ids) },
      { label: `Add ${n} to Favorites`, onSelect: () => toggleFavorite(ids, true) },
      { label: `Remove ${n} from Favorites`, onSelect: () => toggleFavorite(ids, false) },
      ...(ids.filter((id) => project.media[id]?.kind === 'image').length >= 2 ? [{ label: 'Make a slideshow…', onSelect: () => openSlideshowDialog(ids) }] : []),
      { label: `Create proxies (${videos} video${videos === 1 ? '' : 's'})`, disabled: videos === 0, onSelect: () => void proxiesForSelection(ids) },
      'separator',
      ...(kinds.length === 3 ? moveTargets.map((t) => ({ label: `Move ${n} to ${t.name}`, onSelect: () => report(editorStore.getState().apply(`Move ${n} files`, (p) => moveMediaToFolder(p, ids, t.id))) })) : []),
      ...(kinds.length === 3 && moveTargets.length ? (['separator'] as MenuEntry[]) : []),
      { label: `Remove ${n} from project`, danger: true, onSelect: () => requestRemove(ids) }
    ]
  }

  const onGridKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault()
      e.stopPropagation()
      setSelected(items.map((m) => m.id))
      setAnchor(items[0]?.id ?? null)
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && liveSelected.length) {
      e.preventDefault()
      e.stopPropagation()
      requestRemove(liveSelected)
    } else if (e.key === 'Escape' && liveSelected.length) {
      e.stopPropagation()
      setSelected([])
    }
  }

  const newFolder = () => {
    const r = editorStore.getState().apply('New folder', (p) => createFolder(p, 'New Folder', currentFolder).id)
    if (report(r) && r.ok) setRenaming(r.value)
  }

  const dropOnCrumb = (e: React.DragEvent, target: Id | null) => {
    const mediaId = e.dataTransfer.getData(MEDIA_DRAG_TYPE)
    const fid = e.dataTransfer.getData(FOLDER_DRAG_TYPE)
    if (!mediaId && !fid) return
    e.preventDefault()
    e.stopPropagation()
    if (mediaId) report(editorStore.getState().apply('Move media', (p) => moveMediaToFolder(p, [mediaId], target)))
    else if (fid !== target) report(editorStore.getState().apply('Move folder', (p) => moveFolder(p, fid, target)))
  }

  return (
    <div
      className={`library-media${dragOver ? ' is-drop-target' : ''}`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setDragOver(true)
        }
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        setDragOver(false)
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        e.stopPropagation()
        void importDroppedFiles(e.dataTransfer.files)
      }}
    >
      <div className="library-media__bar">
        <button type="button" className="btn btn--primary" onClick={() => void importMediaFromDialog()} data-tooltip={isDesktop ? 'Import files (⌘I)' : 'Import needs the desktop app'}>
          <Upload size={14} /> Import
        </button>
        {kinds.length === 3 && (
          <button type="button" className="icon-btn" aria-label="Import a folder" data-tooltip="Import a folder (all media inside, with its subfolders)" data-testid="import-folder" onClick={() => void importFolderFromDialog()}>
            <FolderInput size={15} />
          </button>
        )}
        {kinds.length === 3 && isDesktop && (
          <>
            <button type="button" className="icon-btn" aria-label="Record screen" data-tooltip="Record the screen into the project" data-testid="record-screen" onClick={() => openVideoRecorder('screen')}>
              <Monitor size={15} />
            </button>
            <button type="button" className="icon-btn" aria-label="Record camera" data-tooltip="Record from the camera into the project" data-testid="record-camera" onClick={() => openVideoRecorder('camera')}>
              <Video size={15} />
            </button>
          </>
        )}
        {kinds.length === 3 && (
          <button type="button" className="icon-btn" aria-label="New folder" data-tooltip="New folder" onClick={newFolder}>
            <FolderPlus size={15} />
          </button>
        )}
        <button
          type="button"
          className={`icon-btn${useProxies ? ' is-active' : ''}`}
          aria-label="Use proxies in preview"
          aria-pressed={useProxies}
          data-tooltip={useProxies ? 'Preview uses proxies when available (click to use originals)' : 'Preview uses original files (click to use proxies)'}
          onClick={() => setUseProxies(!useProxies)}
        >
          <Gauge size={15} />
        </button>
        <div className="search">
          <Search size={13} />
          <input placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search media" />
        </div>
      </div>
      <div className="library-media__bar library-media__bar--secondary">
        <select value={filter} onChange={(e) => setFilter(e.target.value as MediaFilter)} aria-label="Filter media">
          <option value="all">All</option>
          {kinds.includes('video') && <option value="video">Videos</option>}
          {kinds.includes('image') && <option value="image">Images</option>}
          {kinds.includes('audio') && <option value="audio">Audio</option>}
          <option value="missing">Missing</option>
          <option value="used">Used on timeline</option>
          <option value="unused">Not used yet</option>
          <option value="favorites">Favorites</option>
        </select>
        <select value={sort} onChange={(e) => setSort(e.target.value as MediaSort)} aria-label="Sort media">
          <option value="date">Newest</option>
          <option value="name">Name</option>
          <option value="duration">Duration</option>
          <option value="size">File size</option>
          <option value="type">Type</option>
        </select>
        <button type="button" className="icon-btn" aria-label="Remove all unused media" data-tooltip={`Remove all unused media (${unusedCount})`} disabled={unusedCount === 0} onClick={() => removeAllUnused(kinds)} data-testid="media-remove-all-unused">
          <Eraser size={14} />
        </button>
        <span className="media-view-options">
          <select value={view.mode === 'list' ? 'list' : view.size} onChange={(e) => (e.target.value === 'list' ? view.set({ mode: 'list' }) : view.set({ mode: 'grid', size: e.target.value as MediaThumbSize }))} aria-label="Media view" data-testid="media-view-select" data-tooltip="Thumbnail size or list view">
            <option value="small">Small</option>
            <option value="medium">Medium</option>
            <option value="large">Large</option>
            <option value="list">List</option>
          </select>
        </span>
      </div>
      {missingCount > 0 && (
        <div className="library-banner" role="status">
          <AlertTriangle size={14} />
          <span>
            {missingCount} file{missingCount > 1 ? 's' : ''} missing
          </span>
          <button type="button" className="btn btn--small" onClick={() => void findMissingInFolder()}>
            Find missing media…
          </button>
        </div>
      )}
      {!searching && kinds.length === 3 && crumbs.length > 0 && (
        <nav className="library-crumbs" aria-label="Folder path">
          <button type="button" onClick={() => setFolderId(null)} onDragOver={(e) => e.preventDefault()} onDrop={(e) => dropOnCrumb(e, null)}>
            Media
          </button>
          {crumbs.map((f, i) => (
            <span key={f.id}>
              <ChevronRight size={12} />
              <button type="button" disabled={i === crumbs.length - 1} onClick={() => setFolderId(f.id)} onDragOver={(e) => e.preventDefault()} onDrop={(e) => dropOnCrumb(e, f.id)}>
                {f.name}
              </button>
            </span>
          ))}
        </nav>
      )}
      {liveSelected.length > 1 && (
        <div className="library-selection" role="status" data-testid="media-selection-bar">
          <span>
            <strong>{liveSelected.length}</strong> selected
          </span>
          <button type="button" className="btn btn--small btn--primary" onClick={() => addSelectionToTimeline(liveSelected)} data-testid="media-batch-add">
            <Plus size={12} /> Add to timeline
          </button>
          <button type="button" className="btn btn--small" onClick={() => void proxiesForSelection(liveSelected)} data-testid="media-batch-proxy">
            <Gauge size={12} /> Proxies
          </button>
          <button type="button" className="icon-btn" aria-label={`Remove ${liveSelected.length} from project`} data-tooltip="Remove from project" onClick={() => requestRemove(liveSelected)} data-testid="media-batch-remove">
            <Trash2 size={13} />
          </button>
          <button type="button" className="icon-btn" aria-label="Clear selection" data-tooltip="Clear selection" onClick={() => setSelected([])}>
            <X size={13} />
          </button>
        </div>
      )}
      {confirmRemove && (
        <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setConfirmRemove(null)}>
          <div className="modal library-confirm" role="alertdialog" aria-modal="true" aria-label="Remove media" data-testid="media-remove-confirm" onKeyDown={(e) => e.key === 'Escape' && setConfirmRemove(null)}>
            <header className="modal__header">
              <AlertTriangle size={16} />
              <h2>
                {confirmRemove.used.length} of {confirmRemove.ids.length} file{confirmRemove.ids.length > 1 ? 's are' : ' is'} used on the timeline
              </h2>
            </header>
            <div className="modal__body">
              <ul className="library-confirm__list">
                {confirmRemove.used.map((id) => (
                  <li key={id}>
                    {project.media[id]?.name} <em>({mediaUsageCount(project, id)} clip{mediaUsageCount(project, id) === 1 ? '' : 's'})</em>
                  </li>
                ))}
              </ul>
              <p>Removing them also deletes those clips. You can undo this.</p>
            </div>
            <footer className="library-confirm__actions">
              <button type="button" className="btn" autoFocus onClick={() => setConfirmRemove(null)}>
                Cancel
              </button>
              {confirmRemove.used.length < confirmRemove.ids.length && (
                <button
                  type="button"
                  className="btn"
                  data-testid="media-remove-unused"
                  onClick={() => {
                    removeNow(confirmRemove.ids.filter((id) => !confirmRemove.used.includes(id)), false)
                    setConfirmRemove(null)
                  }}
                >
                  Remove unused only
                </button>
              )}
              <button
                type="button"
                className="btn btn--primary"
                data-testid="media-remove-all"
                onClick={() => {
                  removeNow(confirmRemove.ids, true)
                  setConfirmRemove(null)
                }}
              >
                Remove and delete clips
              </button>
            </footer>
          </div>
        </div>
      )}
      {items.length === 0 && folders.length === 0 ? (
        <div className="empty-state">
          <Upload size={28} />
          <p>{Object.keys(project.media).length ? (searching ? 'No matching media' : 'This folder is empty') : 'Drop video, image or audio files here, or click Import.'}</p>
        </div>
      ) : (
        <div className={`media-grid${view.mode === 'list' ? ' media-grid--list' : view.size !== 'medium' ? ` media-grid--${view.size}` : ''}`} data-testid="media-grid" role="listbox" aria-multiselectable="true" aria-label="Media" onKeyDown={onGridKey} onClick={(e) => e.target === e.currentTarget && setSelected([])}>
          {folders.map((f) => (
            <FolderCard
              key={f.id}
              f={f}
              count={countIn(f.id)}
              renaming={renaming === f.id}
              onOpen={() => setFolderId(f.id)}
              onRename={() => setRenaming(f.id)}
              onRenameDone={(v) => {
                setRenaming(null)
                if (v !== null && v.trim() && v.trim() !== f.name) report(editorStore.getState().apply('Rename folder', (p) => renameFolder(p, f.id, v)))
              }}
            />
          ))}
          {items.map((m) => (
            <MediaCard
              key={m.id}
              m={m}
              selected={selectedSet.has(m.id)}
              used={usedIds.has(m.id)}
              renaming={renaming === m.id}
              onSelect={(e) => selectCard(m.id, e)}
              batchMenu={batchMenu}
              onRename={() => setRenaming(m.id)}
              onRenameDone={(v) => {
                setRenaming(null)
                if (v !== null && v.trim() && v.trim() !== m.name) report(editorStore.getState().apply('Rename media', (p) => renameMedia(p, m.id, v)))
              }}
            />
          ))}
        </div>
      )}
    </div>
  )
}
