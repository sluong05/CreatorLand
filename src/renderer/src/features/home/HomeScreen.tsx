/**
 * Home dashboard: create a project (aspect presets), recover unsaved work,
 * browse projects and templates, and rename/duplicate/delete/package them.
 */
import { ArrowLeft, Clapperboard, FolderOpen, LayoutTemplate, MonitorPlay, Plus, RotateCcw, Search, Smartphone, Square, Tv, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { formatDuration } from '@core/model/time'
import type { AspectPreset } from '@core/model/types'
import type { ProjectListing, RecoverySnapshot } from '@shared/ipc'
import { api } from '../../platform/api'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { openContextMenu } from '../../ui/ContextMenu'
import { backToEditor, newFromTemplate, newProject, openProject, packageProject, recoverProject, refreshHome, setAutosaveEnabled, useSession } from '../../state/session'
import '../../styles/home.css'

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

function ProjectCard({ p, template, renaming, onRename, onRenameDone }: { p: ProjectListing; template: boolean; renaming: boolean; onRename(): void; onRenameDone(v: string | null): void }) {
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
    <div className="project-card" tabIndex={0} data-project-path={p.path} onDoubleClick={open} onKeyDown={(e) => e.key === 'Enter' && !renaming && open()} onContextMenu={menu}>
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
      <div className="project-card__meta">
        {timeAgo(p.updatedAt)} · {p.clipCount} clip{p.clipCount === 1 ? '' : 's'}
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
    return q ? list.filter((p) => p.name.toLowerCase().includes(q)) : list
  }, [list, query])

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
          <button type="button" className="home__new" data-testid="home-new-project" onClick={() => void newProject('16:9')}>
            <span className="home__new-icon">
              <Plus size={26} />
            </span>
            <span>
              <strong>New project</strong>
              <small>16:9 landscape, change any time</small>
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
            <div className="search home__search">
              <Search size={13} />
              <input placeholder={`Search ${tab}`} value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search projects" />
            </div>
          </div>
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
            <div className="project-grid">
              {shown.map((p) => (
                <ProjectCard key={p.path} p={p} template={tab === 'templates'} renaming={renaming === p.path} onRename={() => setRenaming(p.path)} onRenameDone={(v) => void renameDone(p, v)} />
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
