/**
 * Project session: which screen is showing (home dashboard or editor), and the
 * open/new/save/autosave/recovery flow around the editor store.
 *
 * Saving model (CapCut-like): a project is saved to
 * ~/Movies/CreatorLand/Projects/<Name>.cland on the first ⌘S or the first
 * auto-save after an edit. With auto-save on (default) the file is written
 * every AUTOSAVE_FILE_MS while there are changes, and before leaving the editor.
 * Independently, a crash-recovery snapshot is written every RECOVERY_MS while
 * dirty and cleared on every successful save, so a crash loses at most a few
 * seconds of work.
 */
import { rootView } from '@core/timeline/compound'
import { create } from 'zustand'
import { ASPECT_PRESETS, createProject } from '@core/model/factories'
import { isDirty } from '@core/store/editorStore'
import type { AspectPreset, Project } from '@core/model/types'
import type { OpenedProject } from '@shared/ipc'
import { editorStore } from './editor'
import { toast } from './ui'
import { api, isDesktop } from '../platform/api'
import { isVideoPlayable, startMediaJob } from '../features/library/mediaJobs'
import { autosaveFileMs, prefs } from '../features/settings/appPrefs'
import { syncProjectCover } from '../features/cover/renderCover'
import { animatedMimeFor, probeAnimation } from '../features/preview/render/animatedImage'

export const RECOVERY_MS = 5_000
export const AUTOSAVE_FILE_MS = 30_000
const AUTOSAVE_KEY = 'creatorland.autosave'

export type View = 'home' | 'editor'
type UnsavedChoice = 'save' | 'discard' | 'cancel'

interface SessionState {
  view: View
  /** True once a project has been opened/created in this window (enables "Back to editor"). */
  hasProject: boolean
  autosaveEnabled: boolean
  saving: boolean
  /** Pending "save changes?" question (only used when auto-save is off). */
  unsavedPrompt: { name: string; resolve(c: UnsavedChoice): void } | null
  homeRevision: number
}

function loadAutosaveFlag(): boolean {
  try {
    return localStorage.getItem(AUTOSAVE_KEY) !== '0'
  } catch {
    return true
  }
}

export const useSession = create<SessionState>()(() => ({
  view: isDesktop ? 'home' : 'editor',
  hasProject: !isDesktop,
  autosaveEnabled: loadAutosaveFlag(),
  saving: false,
  unsavedPrompt: null,
  homeRevision: 0
}))

export function setAutosaveEnabled(on: boolean): void {
  useSession.setState({ autosaveEnabled: on })
  try {
    localStorage.setItem(AUTOSAVE_KEY, on ? '1' : '0')
  } catch {
    /* ignore */
  }
}

/** Something worth saving: edited since the last save (a brand-new empty project is not). */
function needsSave(): boolean {
  return isDirty(editorStore.getState())
}

export function refreshHome(): void {
  useSession.setState((s) => ({ homeRevision: s.homeRevision + 1 }))
}

export function goHome(): Promise<void> {
  return leaveCurrent().then((ok) => {
    if (ok) {
      useSession.setState({ view: 'home' })
      refreshHome()
    }
  })
}

export function backToEditor(): void {
  if (useSession.getState().hasProject) useSession.setState({ view: 'editor' })
}

// ---------------------------------------------------------------------------
// Save
// ---------------------------------------------------------------------------

let saveChain: Promise<unknown> = Promise.resolve()

/** Save to the current file (or a new one in the projects folder). Returns false on failure. */
export function saveProject(opts: { quiet?: boolean } = {}): Promise<boolean> {
  const run = async (): Promise<boolean> => {
    const st = editorStore.getState()
    const revision = st.revision
    // Saved at the root timeline (any open compound clip closed); the editor stays where it is.
    const project = rootView(st.project)
    useSession.setState({ saving: true })
    try {
      const r = await api.project.save(project, st.projectPath)
      if (!r.ok) {
        toast(`Could not save: ${r.error}`, 'error')
        return false
      }
      // Only mark clean if nothing changed while the file was being written.
      if (editorStore.getState().revision === revision) editorStore.getState().markSaved(r.value)
      else editorStore.setState({ projectPath: r.value })
      // Keep the dashboard card's cover in step with the saved project (frame covers follow edits).
      if (project.cover) void syncProjectCover(project).catch(() => undefined)
      if (!opts.quiet) toast('Saved', 'success')
      return true
    } finally {
      useSession.setState({ saving: false })
    }
  }
  const p = saveChain.then(run, run)
  saveChain = p
  return p
}

export async function saveProjectAs(): Promise<void> {
  const r = await api.project.saveAs(rootView(editorStore.getState().project))
  if (!r.ok) toast(`Could not save: ${r.error}`, 'error')
  else if (r.value) {
    editorStore.getState().markSaved(r.value)
    toast('Saved', 'success')
  }
}

export async function saveAsTemplate(name?: string): Promise<void> {
  const project = rootView(editorStore.getState().project)
  const r = await api.project.saveTemplate(project, name ?? project.name)
  if (r.ok) toast(`Saved template “${name ?? project.name}”`, 'success')
  else toast(r.error, 'error')
}

export async function packageProject(project: Project = editorStore.getState().project): Promise<void> {
  const stop = api.project.onPackageProgress((p) => {
    if (p.file) toast(`Packaging… ${p.totalBytes ? Math.round((p.copiedBytes / p.totalBytes) * 100) : 0}% (${p.file})`)
  })
  try {
    const r = await api.project.package(rootView(project))
    if (!r.ok) toast(`Packaging failed: ${r.error}`, 'error')
    else if (r.value) {
      const skipped = r.value.skipped.length ? `, ${r.value.skipped.length} missing file${r.value.skipped.length > 1 ? 's' : ''} skipped` : ''
      toast(`Packaged ${r.value.copied} file${r.value.copied === 1 ? '' : 's'} into ${r.value.dir}${skipped}`, 'success')
    }
  } finally {
    stop()
  }
}

// ---------------------------------------------------------------------------
// Leaving the current project (open another, home, close window)
// ---------------------------------------------------------------------------

function askUnsaved(name: string): Promise<UnsavedChoice> {
  return new Promise((resolve) => useSession.setState({ unsavedPrompt: { name, resolve } }))
}

export function answerUnsaved(c: UnsavedChoice): void {
  const p = useSession.getState().unsavedPrompt
  useSession.setState({ unsavedPrompt: null })
  p?.resolve(c)
}

/** Make sure unsaved work is saved or deliberately discarded. Returns false if the user cancelled. */
export async function leaveCurrent(): Promise<boolean> {
  if (!useSession.getState().hasProject || !needsSave()) return true
  const st = editorStore.getState()
  if (useSession.getState().autosaveEnabled) return saveProject({ quiet: true })
  const choice = await askUnsaved(st.project.name)
  if (choice === 'cancel') return false
  if (choice === 'save') return saveProject({ quiet: true })
  await api.project.clearAutosave(st.project.id)
  // Discarded: don't ask again (e.g. opening a project from the dashboard right after).
  useSession.setState({ hasProject: false })
  return true
}

// ---------------------------------------------------------------------------
// Open / new
// ---------------------------------------------------------------------------

/** Load an opened/recovered/template project into the editor and finish media setup. */
export function loadOpened(o: OpenedProject, opts: { dirty?: boolean } = {}): void {
  editorStore.getState().loadProject(o.project, o.path)
  if (opts.dirty) editorStore.setState((s) => ({ revision: s.revision + 1 }))
  useSession.setState({ view: 'editor', hasProject: true })
  if (o.missing) toast(`${o.missing} media file${o.missing > 1 ? 's are' : ' is'} missing. Relink from the Media panel.`, 'error')
  if (o.relinked) toast(`Found ${o.relinked} moved media file${o.relinked > 1 ? 's' : ''} next to the project`, 'info')
  // Animated GIF / WebP from projects saved before animation support: measure them now.
  for (const m of Object.values(o.project.media)) {
    const mime = m.kind === 'image' && !m.missing && !m.animation ? animatedMimeFor(m.path) : null
    if (mime) void probeAnimation(api.media.urlFor(m.path), mime).then((a) => a && editorStore.getState().patchMedia(m.id, { animation: a }))
  }
  // Regenerate conversions that were lost (e.g. cache cleared, project from another Mac).
  for (const m of Object.values(o.project.media)) {
    if (m.missing || m.convertedPath || !m.conversionNote) continue
    if (m.kind === 'image') {
      void api.media.probe(m.path).then((r) => {
        if (r.ok && r.value.convertedPath) editorStore.getState().patchMedia(m.id, { convertedPath: r.value.convertedPath, conversionNote: undefined })
      })
    } else void startMediaJob('convert', m, { videoPlayable: isVideoPlayable(m.videoCodec) })
  }
}

/**
 * New project. `preset` 'auto' = match the first clip added (size + frame rate);
 * omitted = the default from Settings > General (PR-008). The frame rate comes
 * from Settings too ('match' = the first video's rate).
 */
/** Returns false when the user chose to stay in the current project. */
export async function newProject(preset?: Exclude<AspectPreset, 'custom'> | 'auto'): Promise<boolean> {
  if (!(await leaveCurrent())) return false
  const pr = prefs()
  const choice = preset ?? pr.newProjectAspect
  const aspect: Exclude<AspectPreset, 'custom'> = choice === 'auto' ? '16:9' : choice
  const fps = pr.newProjectFps === 'match' ? 30 : pr.newProjectFps
  const project = createProject('Untitled Project', { aspectPreset: aspect, ...ASPECT_PRESETS[aspect], fps })
  if (choice === 'auto') project.settings.matchFirstClip = 'format'
  else if (pr.newProjectFps === 'match') project.settings.matchFirstClip = 'fps'
  project.name = await uniqueUntitledName()
  editorStore.getState().loadProject(project, null)
  useSession.setState({ view: 'editor', hasProject: true })
  return true
}

async function uniqueUntitledName(): Promise<string> {
  const r = await api.project.list()
  const names = new Set(r.ok ? r.value.map((p) => p.name) : [])
  const d = new Date()
  const base = `Project ${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
  if (!names.has(base)) return base
  for (let i = 2; ; i++) if (!names.has(`${base} (${i})`)) return `${base} (${i})`
}

export async function openProject(path?: string): Promise<void> {
  if (!(await leaveCurrent())) return
  const r = await api.project.open(path)
  if (!r.ok) toast(`Could not open project: ${r.error}`, 'error')
  else if (r.value) loadOpened(r.value)
}

export async function newFromTemplate(path: string): Promise<void> {
  if (!(await leaveCurrent())) return
  const r = await api.project.fromTemplate(path)
  if (!r.ok) toast(`Could not use template: ${r.error}`, 'error')
  else {
    r.value.project.name = await uniqueUntitledName()
    loadOpened(r.value)
  }
}

export async function recoverProject(projectId: string): Promise<void> {
  if (!(await leaveCurrent())) return
  const r = await api.project.recover(projectId)
  if (!r.ok) toast(`Could not recover: ${r.error}`, 'error')
  else {
    loadOpened(r.value, { dirty: true })
    toast(`Recovered “${r.value.project.name}”. Save to keep it.`, 'success')
  }
}

// ---------------------------------------------------------------------------
// Background autosave + close handling
// ---------------------------------------------------------------------------

let started = false
let lastFileSave = Date.now()
/** Editor revision + project id of the last recovery snapshot written (nothing new → no rewrite). */
let lastSnapshot = ''
let snapshotInFlight = false
let snapshotFailing = false

/**
 * Write a crash-recovery snapshot if the project changed since the last one.
 * Skipped while a previous snapshot or a file save is still being written
 * (big projects), so they never pile up. A failure (disk full, permissions) is
 * shown once, and again only after snapshots worked in between.
 */
export async function writeRecoverySnapshot(): Promise<void> {
  const st = editorStore.getState()
  if (!useSession.getState().hasProject || !needsSave() || snapshotInFlight || useSession.getState().saving) return
  const stamp = `${st.project.id}@${st.revision}@${st.projectPath ?? ''}`
  if (stamp === lastSnapshot) return
  snapshotInFlight = true
  try {
    const r = await api.project.autosave(rootView(st.project), st.projectPath)
    if (r.ok) {
      lastSnapshot = stamp
      snapshotFailing = false
    } else if (!snapshotFailing) {
      snapshotFailing = true
      toast(`Crash recovery can't save a backup of your changes: ${r.error}. Save the project to keep your work.`, 'error')
    }
  } finally {
    snapshotInFlight = false
  }
}

export function startSessionServices(): void {
  if (started || !isDesktop) return
  started = true
  setInterval(() => {
    if (!useSession.getState().hasProject || !needsSave()) return
    void writeRecoverySnapshot()
    if (useSession.getState().autosaveEnabled && Date.now() - lastFileSave > autosaveFileMs() && !useSession.getState().saving) {
      lastFileSave = Date.now()
      void saveProject({ quiet: true })
    }
  }, RECOVERY_MS)
  editorStore.subscribe((s, prev) => {
    if (s.savedRevision !== prev.savedRevision) lastFileSave = Date.now()
  })
  window.addEventListener('beforeunload', (e) => {
    if (!closing && useSession.getState().hasProject && needsSave()) {
      e.preventDefault()
      e.returnValue = ''
      void leaveCurrent().then((ok) => {
        if (ok) {
          closing = true
          void api.app.forceClose()
        }
      })
    }
  })
}

let closing = false
