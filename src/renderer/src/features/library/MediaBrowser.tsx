/**
 * The media library browser: folders, search/filter/sort, posters, rename,
 * preview, proxies/conversions and relinking. Pure library logic lives in
 * core/media/library.ts; this file is UI only.
 */
import { AlertTriangle, ChevronRight, Film, Folder, FolderPlus, Gauge, Image as ImageIcon, Music, Plus, Search, Upload } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { childFolders, createFolder, deleteFolder, folderPath, moveFolder, moveMediaToFolder, queryMedia, renameFolder, renameMedia, type MediaFilter, type MediaSort } from '@core/media/library'
import { formatDuration } from '@core/model/time'
import { mediaUsageCount } from '@core/model/queries'
import type { Id, MediaAsset, MediaFolder, MediaKind } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { toast, useUi } from '../../state/ui'
import { openContextMenu, type MenuEntry } from '../../ui/ContextMenu'
import { api, isDesktop } from '../../platform/api'
import { MEDIA_DRAG_TYPE } from '../timeline/TimelinePanel'
import { importDroppedFiles, importMediaFromDialog, setImportFolder } from './importMedia'
import { addMediaToTimeline } from './addMedia'
import { openMediaPreview } from './MediaPreviewDialog'
import { cancelMediaJob, ensureJobSubscription, jobKey, startMediaJob, useMediaJobs } from './mediaJobs'
import { usePoster } from './posters'
import { findMissingInFolder, relinkOne } from './relink'
import '../../styles/library.css'
import { REVEAL_MEDIA_EVENT } from '../timeline/timelineUi'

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

function MediaCard({ m, selected, renaming, onSelect, onRename, onRenameDone }: {
  m: MediaAsset
  selected: boolean
  renaming: boolean
  onSelect(): void
  onRename(): void
  onRenameDone(v: string | null): void
}) {
  const poster = usePoster(m)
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
      { label: 'Preview and info', shortcut: 'Space', onSelect: () => openMediaPreview(m.id) },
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
      'separator',
      { label: 'Remove from project', danger: true, onSelect: () => removeMedia(m) }
    ]
  }
  return (
    <div
      className={`media-card${selected ? ' is-selected' : ''}${m.missing ? ' is-missing' : ''}`}
      title={m.path}
      draggable={!renaming}
      tabIndex={0}
      data-media-id={m.id}
      onClick={onSelect}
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
        onSelect()
        openContextMenu(e, menu())
      }}
    >
      <div className={`media-card__thumb media-card__thumb--${m.kind}`}>
        {poster ? <img src={poster} alt="" draggable={false} className="media-card__poster" /> : m.kind === 'video' ? <Film size={22} /> : m.kind === 'image' ? <ImageIcon size={22} /> : <Music size={22} />}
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

function removeMedia(m: MediaAsset): void {
  const project = editorStore.getState().project
  if (mediaUsageCount(project, m.id) > 0) {
    toast('This media is used on the timeline. Delete those clips first.', 'error')
    return
  }
  editorStore.getState().apply(`Remove ${m.name}`, (p) => void delete p.media[m.id])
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
          { label: 'Delete folder (keeps its media)', danger: true, onSelect: () => report(editorStore.getState().apply('Delete folder', (p) => deleteFolder(p, f.id))) }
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
  const [selected, setSelected] = useState<Id | null>(null)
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
      setSelected(id)
      requestAnimationFrame(() => document.querySelector(`.media-card[data-media-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' }))
    }
    window.addEventListener(REVEAL_MEDIA_EVENT, reveal)
    return () => window.removeEventListener(REVEAL_MEDIA_EVENT, reveal)
  }, [kinds])
  // The folder may be deleted (or undone away) while open.
  const currentFolder = folderId && project.mediaFolders[folderId] ? folderId : null
  useEffect(() => setImportFolder(currentFolder), [currentFolder])

  const searching = query.trim().length > 0 || filter === 'missing'
  const items = useMemo(() => queryMedia(project, { query, sort, filter, kinds, folderId: searching ? undefined : currentFolder }), [project, query, sort, filter, kinds, currentFolder, searching])
  const folders = useMemo(() => (searching || kinds.length < 3 ? [] : childFolders(project, currentFolder)), [project, currentFolder, searching, kinds])
  const crumbs = folderPath(project, currentFolder)
  const missingCount = useMemo(() => Object.values(project.media).filter((m) => m.missing).length, [project.media])
  const countIn = (id: Id) => Object.values(project.media).filter((m) => m.folderId === id).length + Object.values(project.mediaFolders).filter((f) => f.parentId === id).length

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
        </select>
        <select value={sort} onChange={(e) => setSort(e.target.value as MediaSort)} aria-label="Sort media">
          <option value="date">Newest</option>
          <option value="name">Name</option>
          <option value="duration">Duration</option>
          <option value="size">File size</option>
          <option value="type">Type</option>
        </select>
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
      {items.length === 0 && folders.length === 0 ? (
        <div className="empty-state">
          <Upload size={28} />
          <p>{Object.keys(project.media).length ? (searching ? 'No matching media' : 'This folder is empty') : 'Drop video, image or audio files here, or click Import.'}</p>
        </div>
      ) : (
        <div className="media-grid" onClick={(e) => e.target === e.currentTarget && setSelected(null)}>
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
              selected={selected === m.id}
              renaming={renaming === m.id}
              onSelect={() => setSelected(m.id)}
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
