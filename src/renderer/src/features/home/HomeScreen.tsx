/**
 * Home dashboard: create a project (aspect presets), recover unsaved work,
 * browse projects and templates, and rename/duplicate/delete/package them.
 */
import { ArrowLeft, Clapperboard, Copy, FolderOpen, LayoutGrid, LayoutTemplate, List, MonitorPlay, Plus, RotateCcw, Search, Smartphone, Sparkles, Square, Trash2, Tv, Video, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { formatDuration } from '@core/model/time'
import type { AspectPreset } from '@core/model/types'
import type { ProjectListing, RecoverySnapshot } from '@shared/ipc'
import { api } from '../../platform/api'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { openContextMenu } from '../../ui/ContextMenu'
import { backToEditor, newFromTemplate, newProject, openProject, packageProject, recoverProject, refreshHome, setAutosaveEnabled, useSession } from '../../state/session'
import { usePrefs } from '../settings/appPrefs'
import { recordIntoNewProject } from '../library/recordState'
import { sortProjects, type ProjectSort } from './homeSort'
import '../../styles/home.css'

const SORT_KEY = 'creatorland.home.sort'
/** PM-003: grid or list (details) view. */
const VIEW_KEY = 'creatorland.home.view'
const SORTS: { id: ProjectSort; label: string }[] = [
  { id: 'updated', label: 'Last edited' },
  { id: 'created', label: 'Date created' },
  { id: 'name', label: 'Name' },
  { id: 'duration', label: 'Duration' },
  { id: 'size', label: 'File size' }
]
const fmtSize = (n?: number) => (n == null ? '' : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)

const PRESETS: { preset: Exclude<AspectPreset, 'custom'>; label: string; hint: string; icon: React.ReactNode }[] = [
  { preset: '16:9', label: 'Landscape', hint: '16:9 · YouTube', icon: <MonitorPlay size={18} /> },
  { preset: '9:16', label: 'Portrait', hint: '9:16 · Shorts, TikTok, Reels', icon: <Smartphone size={18} /> },
  { preset: '1:1', label: 'Square', hint: '1:1 · Feed posts', icon: <Square size={18} /> },
  { preset: '4:3', label: 'Classic', hint: '4:3', icon: <Tv size={18} /> },
  { preset: '21:9', label: 'Cinema', hint: '21:9 · Widescreen', icon: <Clapperboard size={18} /> }
]

function timeAgo(iso: string): string {
  const s = (Date.now() - Date.parse(iso)) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} d ago`
  return new Date(iso).toLocaleDateString()
}

function ProjectCard({
  p,
  template,
  renaming,
  onRename,
  onRenameDone,
  selected,
  onSelect,
  list
}: {
  p: ProjectListing
  template: boolean
  renaming: boolean
  onRename(): void
  onRenameDone(v: string | null): void
  selected?: boolean
  /** ⌘/Ctrl-click toggles, Shift-click extends (projects only). Returns true when the click was a selection click. */
  onSelect?(e: React.MouseEvent): boolean
  /** List view: one row with details columns (PM-003). */
  list?: boolean
}) {
  const run = async (r: Promise<{ ok: boolean; error?: string }>, done?: string) => {
    const res = await r
    if (!res.ok) toast(res.error ?? 'Failed', 'error')
    else if (done) toast(done, 'success')
    refreshHome()
  }
  const open = () => void (template ? newFromTemplate(p.path) : openProject(p.path))
  const menu = (e: React.MouseEvent) =>
    openContextMenu(e, [
      { label: template ? 'New project from template' : 'Open', onSelect: open },
      ...(template ? [] : [{ label: 'New project from this (as template)', onSelect: () => void newFromTemplate(p.path) }]),
      { label: 'Rename', onSelect: onRename },
      ...(template ? [] : [{ label: 'Duplicate', onSelect: () => void run(api.project.duplicate(p.path), `Duplicated “${p.name}”`) }]),
      ...(template
        ? []
        : [
            {
              label: 'Package with media…',
              onSelect: async () => {
                const r = await api.project.open(p.path)
                if (!r.ok || !r.value) return toast(r.ok ? 'Could not read project' : r.error, 'error')
                await packageProject(r.value.project)
              }
            }
          ]),
      { label: 'Show in Finder', onSelect: () => void api.project.reveal(p.path) },
      'separator',
      {
        label: 'Move to Trash',
        danger: true,
        onSelect: () => {
          if (editorStore.getState().projectPath === p.path) editorStore.setState({ projectPath: null })
          void run(api.project.delete(p.path), `Moved “${p.name}” to the Trash`)
        }
      }
    ])
  return (
    <div
      className={`project-card${selected ? ' is-selected' : ''}`}
      tabIndex={0}
      data-project-path={p.path}
      aria-selected={selected || undefined}
      onClickCapture={(e) => {
        if (onSelect?.(e)) {
          e.preventDefault()
          e.stopPropagation()
        }
      }}
      onDoubleClick={open}
      onKeyDown={(e) => e.key === 'Enter' && !renaming && open()}
      onContextMenu={menu}
    >
      <div className="project-card__cover" onClick={open}>
        {p.coverUrl ? <img src={p.coverUrl} alt="" draggable={false} /> : <Clapperboard size={26} />}
        {p.duration > 0 && <span className="project-card__duration mono">{formatDuration(p.duration)}</span>}
        <span className="project-card__aspect">{p.aspectPreset === 'custom' ? `${p.width}×${p.height}` : p.aspectPreset}</span>
      </div>
      {renaming ? (
        <input
          className="project-card__rename"
          autoFocus
          defaultValue={p.name}
          aria-label="Project name"
          onFocus={(e) => e.target.select()}
          onBlur={(e) => onRenameDone(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
            if (e.key === 'Escape') onRenameDone(null)
            e.stopPropagation()
          }}
        />
      ) : (
        <div className="project-card__name" title={p.path}>
          {p.name}
        </div>
      )}
      {list && (
        <>
          <span className="project-card__col mono" data-col="duration">
            {p.duration > 0 ? formatDuration(p.duration) : '–'}
          </span>
          <span className="project-card__col" data-col="modified" title={new Date(p.updatedAt).toLocaleString()}>
            {new Date(p.updatedAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}{' '}
            {new Date(p.updatedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
          </span>
          <span className="project-card__col mono" data-col="size">
            {fmtSize(p.fileSize) || '–'}
          </span>
          <span className="project-card__col" data-col="clips">
            {p.clipCount} clip{p.clipCount === 1 ? '' : 's'}
          </span>
        </>
      )}
      <div className="project-card__meta">
        {timeAgo(p.updatedAt)} · {p.clipCount} clip{p.clipCount === 1 ? '' : 's'}
        {p.fileSize != null ? ` · ${fmtSize(p.fileSize)}` : ''}
        {!p.inProjectsFolder && !template ? ' · elsewhere' : ''}
      </div>
    </div>
  )
}

export function HomeScreen() {
  const homeRevision = useSession((s) => s.homeRevision)
  const hasProject = useSession((s) => s.hasProject)
  const autosaveEnabled = useSession((s) => s.autosaveEnabled)
  const [tab, setTab] = useState<'projects' | 'templates'>('projects')
  const [projects, setProjects] = useState<ProjectListing[] | null>(null)
  const [templates, setTemplates] = useState<ProjectListing[]>([])
  const [recoverable, setRecoverable] = useState<RecoverySnapshot[]>([])
  const [query, setQuery] = useState('')
  const [renaming, setRenaming] = useState<string | null>(null)
  const [sort, setSortState] = useState<ProjectSort>(() => {
    const v = localStorage.getItem(SORT_KEY)
    return SORTS.some((s) => s.id === v) ? (v as ProjectSort) : 'updated'
  })
  const setSort = (s: ProjectSort) => {
    setSortState(s)
    localStorage.setItem(SORT_KEY, s)
  }
  const [view, setViewState] = useState<'grid' | 'list'>(() => (localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid'))
  const setView = (v: 'grid' | 'list') => {
    setViewState(v)
    try {
      localStorage.setItem(VIEW_KEY, v)
    } catch {
      /* storage unavailable */
    }
  }
  const [selected, setSelected] = useState<string[]>([])
  const [anchor, setAnchor] = useState<string | null>(null)
  const [confirmTrash, setConfirmTrash] = useState(false)
  const defaultAspect = usePrefs((s) => s.newProjectAspect)
  const defaultFps = usePrefs((s) => s.newProjectFps)

  useEffect(() => {
    let alive = true
    void Promise.all([api.project.list(), api.project.listTemplates(), api.project.recoverable()]).then(([p, t, r]) => {
      if (!alive) return
      setProjects(p.ok ? p.value : [])
      if (!p.ok) toast(p.error, 'error')
      setTemplates(t.ok ? t.value : [])
      setRecoverable(r.ok ? r.value.filter((s) => s.newerThanFile) : [])
      // Snapshots older than their saved file are stale leftovers.
      if (r.ok) for (const s of r.value) if (!s.newerThanFile) void api.project.clearAutosave(s.projectId)
    })
    return () => {
      alive = false
    }
  }, [homeRevision])

  const list = tab === 'projects' ? projects ?? [] : templates
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return sortProjects(q ? list.filter((p) => p.name.toLowerCase().includes(q)) : list, sort)
  }, [list, query, sort])
  // Selection only for projects that are still listed.
  useEffect(() => {
    setSelected((sel) => sel.filter((s) => shown.some((p) => p.path === s)))
    setConfirmTrash(false)
  }, [shown, tab])
  const selectClick = (p: ProjectListing, e: React.MouseEvent): boolean => {
    if (tab !== 'projects') return false
    if (e.metaKey || e.ctrlKey) {
      setSelected((sel) => (sel.includes(p.path) ? sel.filter((x) => x !== p.path) : [...sel, p.path]))
      setAnchor(p.path)
      return true
    }
    if (e.shiftKey) {
      const order = shown.map((x) => x.path)
      const a = order.indexOf(anchor ?? p.path)
      const b = order.indexOf(p.path)
      setSelected(order.slice(Math.min(a, b), Math.max(a, b) + 1))
      return true
    }
    if (selected.length) {
      setSelected([])
      return false
    }
    return false
  }
  const trashSelected = async () => {
    setConfirmTrash(false)
    let n = 0
    for (const path of selected) {
      if (editorStore.getState().projectPath === path) editorStore.setState({ projectPath: null })
      const r = await api.project.delete(path)
      if (r.ok) n++
      else toast(r.error, 'error')
    }
    setSelected([])
    if (n) toast(`Moved ${n} project${n === 1 ? '' : 's'} to the Trash`, 'success')
    refreshHome()
  }

  /** PM-004: duplicate every selected project (each copy is a new file next to its original). */
  const duplicateSelected = async () => {
    let n = 0
    for (const path of selected) {
      const r = await api.project.duplicate(path)
      if (r.ok) n++
      else toast(r.error, 'error')
    }
    setSelected([])
    if (n) toast(`Duplicated ${n} project${n === 1 ? '' : 's'}`, 'success')
    refreshHome()
  }

  const renameDone = async (p: ProjectListing, v: string | null) => {
    setRenaming(null)
    if (v === null || !v.trim() || v.trim() === p.name) return
    const r = await api.project.rename(p.path, v.trim())
    if (!r.ok) toast(r.error, 'error')
    else if (editorStore.getState().projectPath === p.path) {
      // Renamed the project that is open in the editor: follow the file.
      editorStore.setState({ projectPath: r.value })
      editorStore.getState().apply('Rename project', (d) => void (d.name = v.trim()))
    }
    refreshHome()
  }

  return (
    <div className="home">
      <header className="home__header">
        <div className="brand" aria-label="CreatorLand">
          <span className="brand__mark" />
          <span className="brand__name">
            Creator<span className="brand__accent">Land</span>
          </span>
        </div>
        <div className="home__header-right">
          <label className="home__toggle" data-tooltip="Save projects automatically while you edit">
            <input type="checkbox" checked={autosaveEnabled} onChange={(e) => setAutosaveEnabled(e.target.checked)} /> Auto-save
          </label>
          {hasProject && (
            <button type="button" className="btn" onClick={backToEditor}>
              <ArrowLeft size={14} /> Back to editor
            </button>
          )}
        </div>
      </header>
      <div className="home__body">
        <section className="home__create">
          <button type="button" className="home__new" data-testid="home-new-project" onClick={() => void newProject()}>
            <span className="home__new-icon">
              <Plus size={26} />
            </span>
            <span>
              <strong>New project</strong>
              <small>
                {defaultAspect === 'auto' ? 'Matches your first clip' : `${defaultAspect}`} · {defaultFps === 'match' ? 'frame rate of first video' : `${defaultFps} fps`} (Settings › General)
              </small>
            </span>
          </button>
          <button type="button" className="home__new home__new--record" data-testid="home-record" onClick={() => void recordIntoNewProject()}>
            <span className="home__new-icon">
              <Video size={24} />
            </span>
            <span>
              <strong>Record</strong>
              <small>Screen, camera and voice, then edit</small>
            </span>
          </button>
          <div className="home__presets">
            {PRESETS.map((p) => (
              <button key={p.preset} type="button" className="home__preset" data-testid={`home-new-${p.preset}`} onClick={() => void newProject(p.preset)} data-tooltip={p.hint}>
                {p.icon}
                <span>{p.label}</span>
                <small>{p.preset}</small>
              </button>
            ))}
            <button type="button" className="home__preset" data-testid="home-new-auto" onClick={() => void newProject('auto')} data-tooltip="Size and frame rate follow the first video or photo you add">
              <Sparkles size={18} />
              <span>Auto</span>
              <small>match first clip</small>
            </button>
            <button type="button" className="home__preset" onClick={() => void openProject()}>
              <FolderOpen size={18} />
              <span>Open…</span>
              <small>.cland file</small>
            </button>
          </div>
        </section>

        {recoverable.length > 0 && (
          <section className="home__recovery" role="status">
            <RotateCcw size={16} />
            <div className="home__recovery-list">
              <strong>CreatorLand didn’t close normally. Unsaved work can be recovered:</strong>
              {recoverable.map((s) => (
                <div key={s.projectId} className="home__recovery-item">
                  <span>
                    “{s.name}” · {timeAgo(s.savedAt)}
                    {s.fromPrevious ? ' (the last few seconds could not be read)' : ''}
                  </span>
                  <button type="button" className="btn btn--primary btn--small" onClick={() => void recoverProject(s.projectId)}>
                    Recover
                  </button>
                  <button
                    type="button"
                    className="btn btn--small"
                    onClick={() => {
                      void api.project.clearAutosave(s.projectId)
                      setRecoverable((r) => r.filter((x) => x.projectId !== s.projectId))
                    }}
                  >
                    <X size={12} /> Discard
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        <section className="home__list">
          <div className="home__list-bar">
            <nav className="home__tabs" role="tablist">
              <button type="button" role="tab" aria-selected={tab === 'projects'} className={tab === 'projects' ? 'is-active' : ''} onClick={() => setTab('projects')}>
                Projects {projects ? `(${projects.length})` : ''}
              </button>
              <button type="button" role="tab" aria-selected={tab === 'templates'} className={tab === 'templates' ? 'is-active' : ''} onClick={() => setTab('templates')}>
                <LayoutTemplate size={13} /> Templates ({templates.length})
              </button>
            </nav>
            <label className="home__sort">
              <span>Sort</span>
              <select value={sort} onChange={(e) => setSort(e.target.value as ProjectSort)} aria-label="Sort projects" data-testid="home-sort">
                {SORTS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="home__view" role="group" aria-label="View">
              <button type="button" className={`icon-btn${view === 'grid' ? ' is-active' : ''}`} aria-label="Grid view" aria-pressed={view === 'grid'} data-testid="home-view-grid" onClick={() => setView('grid')}>
                <LayoutGrid size={14} />
              </button>
              <button type="button" className={`icon-btn${view === 'list' ? ' is-active' : ''}`} aria-label="List view" aria-pressed={view === 'list'} data-testid="home-view-list" onClick={() => setView('list')}>
                <List size={14} />
              </button>
            </div>
            <div className="search home__search">
              <Search size={13} />
              <input placeholder={`Search ${tab}`} value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search projects" />
            </div>
          </div>
          {selected.length > 0 && (
            <div className="home__selbar" role="status" data-testid="home-selection">
              {confirmTrash ? (
                <>
                  <span>
                    Move {selected.length} project{selected.length === 1 ? '' : 's'} to the Trash? You can put {selected.length === 1 ? 'it' : 'them'} back from the Trash in Finder.
                  </span>
                  <button type="button" className="btn btn--primary btn--small" data-testid="home-trash-confirm" onClick={() => void trashSelected()}>
                    Move to Trash
                  </button>
                  <button type="button" className="btn btn--small" onClick={() => setConfirmTrash(false)}>
                    Cancel
                  </button>
                </>
              ) : (
                <>
                  <span>{selected.length} selected</span>
                  <button type="button" className="btn btn--small" data-testid="home-duplicate-selected" onClick={() => void duplicateSelected()}>
                    <Copy size={12} /> Duplicate
                  </button>
                  <button type="button" className="btn btn--small" data-testid="home-trash-selected" onClick={() => setConfirmTrash(true)}>
                    <Trash2 size={12} /> Move to Trash…
                  </button>
                  <button type="button" className="btn btn--small" onClick={() => setSelected([])}>
                    Clear selection
                  </button>
                </>
              )}
            </div>
          )}
          {projects === null ? null : shown.length === 0 ? (
            <div className="empty-state">
              <p>
                {query
                  ? 'Nothing matches your search.'
                  : tab === 'projects'
                    ? 'No projects yet. Create one above; it is saved to Movies/CreatorLand automatically.'
                    : 'No templates yet. In the editor, choose File › Save as Template to reuse a project’s layout.'}
              </p>
            </div>
          ) : (
            <div className={`project-grid${view === 'list' ? ' project-grid--list' : ''}`} data-view={view} data-testid="project-grid">
              {view === 'list' && (
                <div className="project-list__head" aria-hidden="true">
                  <span />
                  <span>Name</span>
                  <span>Duration</span>
                  <span>Modified</span>
                  <span>Size</span>
                  <span>Clips</span>
                </div>
              )}
              {shown.map((p) => (
                <ProjectCard
                  key={p.path}
                  p={p}
                  template={tab === 'templates'}
                  renaming={renaming === p.path}
                  onRename={() => setRenaming(p.path)}
                  onRenameDone={(v) => void renameDone(p, v)}
                  selected={selected.includes(p.path)}
                  onSelect={(e) => selectClick(p, e)}
                  list={view === 'list'}
                />
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
