import { useEffect, useState, type ReactNode } from 'react'
import { ChevronLeft, Pause, Play, Plus, Redo2, Scissors, Trash2, Copy, Gauge, Upload } from 'lucide-react'
import { formatDuration } from '@core/model/time'
import { projectDuration } from '@core/model/queries'
import { deleteClips, duplicateClips, setClipSpeed, splitAt, splitClip } from '@core/timeline/operations'
import { editorStore, useEditor } from '@renderer/state/editor'
import { Undo2 } from 'lucide-react'
import { Preview } from './Preview'
import { Timeline } from './Timeline'
import { ExportSheet } from './ExportSheet'
import { Toasts, toast } from './toast'
import { pickAndImport } from '../importMedia'
import { saveProject } from '../projects'

export function Editor({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project)
  const playing = useEditor((s) => s.playing)
  const playhead = useEditor((s) => s.playhead)
  const selected = useEditor((s) => s.selection.clipIds)
  const canUndo = useEditor((s) => s.history.past.length > 0)
  const canRedo = useEditor((s) => s.history.future.length > 0)
  const [sheet, setSheet] = useState<'export' | 'speed' | null>(null)
  const duration = projectDuration(project)
  const sel = selected.length === 1 ? project.clips[selected[0]] : undefined

  // Autosave (debounced) once the project has something in it.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const save = () => {
      const p = editorStore.getState().project
      if (Object.keys(p.clips).length) saveProject(p)
    }
    const unsub = editorStore.subscribe((s, prev) => {
      if (s.project === prev.project) return
      clearTimeout(timer)
      timer = setTimeout(save, 600)
    })
    const flush = () => document.visibilityState === 'hidden' && save()
    document.addEventListener('visibilitychange', flush)
    return () => {
      unsub()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', flush)
      save()
    }
  }, [])

  const run = (label: string, recipe: Parameters<ReturnType<typeof editorStore.getState>['apply']>[1]) => {
    const r = editorStore.getState().apply(label, recipe)
    if (!r.ok) toast(r.error)
    return r.ok
  }

  const split = () => {
    const t = editorStore.getState().playhead
    if (sel) run('Split', (p) => {
      if (!splitClip(p, sel.id, t)) throw new Error('Move the playhead inside the clip to split it')
    })
    else run('Split', (p) => {
      if (!splitAt(p, t).length) throw new Error('Nothing to split at the playhead')
    })
  }

  const close = () => {
    editorStore.getState().setPlaying(false)
    onClose()
  }

  return (
    <div className="m-editor">
      <header className="m-top">
        <button type="button" className="m-icon-btn" onClick={close} aria-label="Back to projects" data-testid="m-back">
          <ChevronLeft size={24} />
        </button>
        <div className="m-top__title">{project.name}</div>
        <button type="button" className="m-export-btn" disabled={!duration} onClick={() => setSheet('export')} data-testid="m-export">
          <Upload size={16} /> Export
        </button>
      </header>

      <Preview />

      <div className="m-transport">
        <span className="m-time" data-testid="m-time">
          {formatDuration(playhead)} / {formatDuration(duration)}
        </span>
        <button
          type="button"
          className="m-play"
          aria-label={playing ? 'Pause' : 'Play'}
          data-testid="m-play"
          disabled={!duration}
          onClick={() => editorStore.getState().setPlaying(!editorStore.getState().playing)}
        >
          {playing ? <Pause size={22} /> : <Play size={22} />}
        </button>
        <span className="m-transport__right">
          <button type="button" className="m-icon-btn" aria-label="Undo" disabled={!canUndo} onClick={() => editorStore.getState().undo()} data-testid="m-undo">
            <Undo2 size={20} />
          </button>
          <button type="button" className="m-icon-btn" aria-label="Redo" disabled={!canRedo} onClick={() => editorStore.getState().redo()}>
            <Redo2 size={20} />
          </button>
        </span>
      </div>

      <Timeline />

      <nav className="m-tools" aria-label="Edit tools">
        <Tool icon={<Plus size={22} />} label="Add" testId="m-add" onClick={() => void pickAndImport().then((r) => r.errors.forEach((e) => toast(e)))} />
        <Tool icon={<Scissors size={22} />} label="Split" testId="m-split" disabled={!duration} onClick={split} />
        <Tool icon={<Gauge size={22} />} label="Speed" testId="m-speed" disabled={!sel || (sel.type !== 'video' && sel.type !== 'audio')} onClick={() => setSheet('speed')} />
        <Tool icon={<Copy size={22} />} label="Duplicate" testId="m-duplicate" disabled={!selected.length} onClick={() => run('Duplicate', (p) => void editorStore.getState().select(duplicateClips(p, selected)))} />
        <Tool
          icon={<Trash2 size={22} />}
          label="Delete"
          testId="m-delete"
          disabled={!selected.length}
          onClick={() => {
            if (run('Delete', (p) => deleteClips(p, selected))) editorStore.getState().clearSelection()
          }}
        />
      </nav>

      {sheet === 'export' && <ExportSheet onClose={() => setSheet(null)} />}
      {sheet === 'speed' && sel && (sel.type === 'video' || sel.type === 'audio') && (
        <div className="m-sheet-backdrop" onClick={() => setSheet(null)}>
          <div className="m-sheet" onClick={(e) => e.stopPropagation()}>
            <h3 className="m-sheet__title">Speed</h3>
            <div className="m-chips">
              {[0.25, 0.5, 1, 1.5, 2, 4].map((s) => (
                <button
                  key={s}
                  type="button"
                  className={`m-chip${Math.abs(sel.speed - s) < 1e-6 ? ' m-chip--on' : ''}`}
                  onClick={() => {
                    run(`Speed ${s}×`, (p) => setClipSpeed(p, sel.id, s))
                    setSheet(null)
                  }}
                >
                  {s}×
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      <Toasts />
    </div>
  )
}

function Tool({ icon, label, onClick, disabled, testId }: { icon: ReactNode; label: string; onClick: () => void; disabled?: boolean; testId: string }) {
  return (
    <button type="button" className="m-tool" onClick={onClick} disabled={disabled} data-testid={testId}>
      {icon}
      <span>{label}</span>
    </button>
  )
}
