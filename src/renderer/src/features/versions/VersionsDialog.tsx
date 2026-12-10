/**
 * Version history (PM-009): snapshots main keeps while you edit and save
 * (main/persistence/versions.ts). Opening one loads it as a new, unsaved copy;
 * the current project is never overwritten.
 */
import { History, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { formatDuration } from '@core/model/time'
import type { ProjectVersionInfo } from '@shared/projectTools'
import { api } from '../../platform/api'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { leaveCurrent, loadOpened } from '../../state/session'
import { VERSIONS_DIALOG_EVENT } from '../../app/commands'

export function VersionsDialog() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const show = () => setOpen(true)
    window.addEventListener(VERSIONS_DIALOG_EVENT, show)
    return () => window.removeEventListener(VERSIONS_DIALOG_EVENT, show)
  }, [])
  if (!open) return null
  return <VersionsBody onClose={() => setOpen(false)} />
}

/** Open a saved version as an unsaved copy (asks about unsaved changes first). */
export async function restoreVersionAsCopy(projectId: string, versionId: string): Promise<boolean> {
  if (!(await leaveCurrent())) return false
  const r = await api.projectTools.restoreVersion(projectId, versionId)
  if (!r.ok) {
    toast(`Could not open this version: ${r.error}`, 'error')
    return false
  }
  loadOpened(r.value, { dirty: true })
  toast(`Opened “${r.value.project.name}” as a copy. Save to keep it.`, 'success')
  return true
}

function VersionsBody({ onClose }: { onClose(): void }) {
  const projectId = useEditor((s) => s.project.id)
  const name = useEditor((s) => s.project.name)
  const [list, setList] = useState<ProjectVersionInfo[] | null>(null)
  useEffect(() => {
    let alive = true
    void api.projectTools.versions(projectId).then((r) => {
      if (!alive) return
      if (!r.ok) toast(r.error, 'error')
      setList(r.ok ? r.value : [])
    })
    return () => {
      alive = false
    }
  }, [projectId])
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal versions-dialog" role="dialog" aria-label="Version history" data-testid="versions-dialog" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <header className="modal__header">
          <History size={15} />
          <h2>Versions of “{name}”</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <X size={15} />
          </button>
        </header>
        <div className="modal__body">
          {list === null ? (
            <p className="cl-hint">Loading…</p>
          ) : list.length === 0 ? (
            <p className="cl-hint">No earlier versions yet. CreatorLand keeps one when you save and every few minutes while you edit (Settings › General).</p>
          ) : (
            <ul className="versions-list">
              {list.map((v) => (
                <li key={v.id} className="versions-list__row" data-testid="version-row">
                  <div>
                    <strong>{new Date(v.savedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</strong>
                    <span className="cl-hint">
                      {' '}
                      · {v.reason === 'save' ? 'saved' : 'while editing'} · {v.clipCount} clip{v.clipCount === 1 ? '' : 's'} · {v.trackCount} track{v.trackCount === 1 ? '' : 's'} · {formatDuration(v.duration)}
                      {v.name !== name ? ` · “${v.name}”` : ''}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn btn--small"
                    data-testid="version-restore"
                    onClick={async () => {
                      if (await restoreVersionAsCopy(editorStore.getState().project.id, v.id)) onClose()
                    }}
                  >
                    Open as copy
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <footer className="modal__footer">Opening a version never changes the current project: it opens as a new, unsaved copy.</footer>
      </div>
    </div>
  )
}
