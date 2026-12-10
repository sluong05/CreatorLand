/**
 * Export feedback outside the window (EX-023 / UI-022): the Dock/taskbar
 * progress bar and badge while jobs run, a system notification when a job
 * ends (click = show the file in Finder), and a Dock bounce when the app is in
 * the background. All local (no network). `globalThis.__clExportNotices`
 * records what was shown, for the e2e test.
 */
import { app, BrowserWindow, Notification, shell } from 'electron'
import type { ExportJob } from '../../shared/export'

export interface ExportNotice {
  title: string
  body: string
  jobId: string
  state: ExportJob['state']
  shown: boolean
}

const g = globalThis as unknown as { __clExportNotices?: ExportNotice[]; __clExportProgress?: number[] }

function editorWindows(workerIds: Set<number>): BrowserWindow[] {
  return BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && !workerIds.has(w.webContents.id))
}

/** Progress of the running job (0..1), or null when nothing runs; `queued` = jobs waiting. */
export function showExportProgress(progress: number | null, queued: number, workerIds: Set<number>): void {
  const value = progress == null ? -1 : Math.min(1, Math.max(0, progress))
  for (const w of editorWindows(workerIds)) w.setProgressBar(value)
  ;(g.__clExportProgress ??= []).push(value)
  if (g.__clExportProgress.length > 500) g.__clExportProgress.splice(0, 250)
  if (process.platform === 'darwin') app.dock?.setBadge(progress == null ? '' : String(queued + 1))
}

/** Text of the notification for a finished job (pure, unit-tested). */
export function noticeFor(job: Pick<ExportJob, 'state' | 'name' | 'error' | 'fileSize' | 'startedAt' | 'finishedAt'>): { title: string; body: string } | null {
  if (job.state === 'done') {
    const secs = job.startedAt != null && job.finishedAt != null ? Math.max(1, Math.round((job.finishedAt - job.startedAt) / 1000)) : null
    const size = job.fileSize != null ? (job.fileSize >= 1024 * 1024 ? `${(job.fileSize / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(job.fileSize / 1024))} KB`) : ''
    return { title: 'Export finished', body: [job.name, size, secs != null ? `${secs} s` : ''].filter(Boolean).join(' · ') }
  }
  if (job.state === 'failed') return { title: 'Export failed', body: `${job.name}: ${(job.error ?? 'unknown error').slice(0, 160)}` }
  return null
}

export function notifyExportFinished(job: ExportJob): void {
  const n = noticeFor(job)
  if (!n) return
  const focused = BrowserWindow.getFocusedWindow() != null
  let shown = false
  // Only when CreatorLand is in the background (the in-app queue already says it otherwise).
  if (!focused && Notification.isSupported()) {
    const note = new Notification({ title: n.title, body: n.body, silent: false })
    const file = job.outputFiles[0]
    if (job.state === 'done' && file) note.on('click', () => shell.showItemInFolder(file))
    note.show()
    shown = true
  }
  if (!focused && process.platform === 'darwin') app.dock?.bounce('informational')
  ;(g.__clExportNotices ??= []).push({ ...n, jobId: job.id, state: job.state, shown })
}
