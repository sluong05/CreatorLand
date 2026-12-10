/**
 * The editor store: the single source of truth for the open project plus
 * editor-only state (selection, playhead, zoom, clipboard).
 *
 * Framework-agnostic (zustand/vanilla) so it is unit-testable in Node; the
 * renderer binds it to React with `useEditor` (renderer/src/state).
 *
 * ALL project mutations go through `apply(label, recipe, opts)`:
 *  - the recipe mutates an immer draft (use core/timeline/operations helpers)
 *  - success => new immutable project + an undo entry labelled `label`
 *  - a thrown TimelineError => no change, returns { ok: false, error }
 * Selection / playhead / zoom are NOT part of undo history.
 */
import { produce, freeze, setAutoFreeze } from 'immer'
import { createStore, type StoreApi } from 'zustand/vanilla'
import { createProject } from '../model/factories'
import type { Micros } from '../model/time'
import type { Clip, Id, MediaAsset, Project, Sequence } from '../model/types'
import { pasteClips, deleteClips, duplicateClips, splitAt } from '../timeline/operations'
import { emptyHistory, pushHistory, redoHistory, undoHistory, type HistoryState } from './history'
import { groupMembers, projectDuration } from '../model/queries'
import { syncTrackingAfterEdit } from '../tracking/attach'
import { afterEditLinkage } from '../timeline/magnet'
import { applyMatchFirstClip } from '../composition/matchFirstClip'
import { assertCanPlaceSequence, importSequences, sequencesFor } from '../timeline/compound'

setAutoFreeze(true)

export type ApplyResult<R> = { ok: true; value: R } | { ok: false; error: string }

export interface ApplyOptions {
  /** Consecutive applies with the same mergeKey become one undo step (drag gestures, slider scrubs). */
  mergeKey?: string
  /**
   * false: the edit already moved linked clips itself (a drag that carries
   * them), so the linkage post-pass must not move them again. The main-track
   * magnet still applies. See core/timeline/magnet.ts.
   */
  linkage?: boolean
}

export interface Selection {
  clipIds: Id[]
  trackId: Id | null
  /** A transition selected on the timeline (exclusive with clipIds; selecting clips clears it). */
  transitionId?: Id | null
}

export interface EditorState {
  project: Project
  history: HistoryState<Project>
  /** Increments on every project change (apply/undo/redo/load). */
  revision: number
  /** Revision at last successful save; dirty = revision !== savedRevision. */
  savedRevision: number
  /** Path of the project file on disk, if saved. */
  projectPath: string | null

  selection: Selection
  playhead: Micros
  playing: boolean
  /** Timeline zoom in pixels per second. */
  pxPerSecond: number
  clipboard: Clip[]
  /** Nested sequences the clipboard's compound clips need (so they paste into other projects too). */
  clipboardSequences?: Record<Id, Sequence>
  /** Ripple editing: trims and deletes shift later clips on the track. */
  rippleMode: boolean
  /** Snap drags to clip edges, markers and the playhead. */
  snapping: boolean
  /**
   * Transport rate for J/K/L shuttle: 1 = normal, 2/4/8 fast forward,
   * negative = reverse. Only read when `playing`.
   */
  playRate: number

  // --- project mutations (undoable) ---
  apply<R>(label: string, recipe: (draft: Project) => R, opts?: ApplyOptions): ApplyResult<R>
  undo(): string | null
  redo(): string | null
  /** Replace the project entirely (open/new). Clears history and selection. */
  loadProject(project: Project, path?: string | null): void
  markSaved(path?: string | null): void
  /**
   * Update generated/derived fields of a media asset (proxyPath, convertedPath,
   * missing, path after relink-on-open) WITHOUT an undo step, in the present
   * project and every history snapshot, so undo/redo never resurrects stale
   * file locations. Marks the project dirty.
   */
  patchMedia(mediaId: Id, patch: Partial<MediaAsset>): void

  // --- editor state (not undoable) ---
  select(clipIds: Id[], opts?: { additive?: boolean; expandGroups?: boolean }): void
  selectTrack(trackId: Id | null): void
  clearSelection(): void
  /** Select one transition (clears the clip selection); null deselects it. */
  selectTransition(id: Id | null): void
  selectAll(): void
  setPlayhead(t: Micros): void
  setPlaying(playing: boolean): void
  setZoom(pxPerSecond: number): void
  setRippleMode(on: boolean): void
  setSnapping(on: boolean): void
  setPlayRate(rate: number): void

  // --- clipboard & common commands ---
  copySelection(): number
  paste(): ApplyResult<Id[]>
  duplicateSelection(): ApplyResult<Id[]>
  deleteSelection(ripple?: boolean): ApplyResult<void>
  splitAtPlayhead(): ApplyResult<Id[]>
}

export const MIN_ZOOM = 2
export const MAX_ZOOM = 2000

export function isDirty(s: Pick<EditorState, 'revision' | 'savedRevision'>): boolean {
  return s.revision !== s.savedRevision
}

function pruneSelection(project: Project, sel: Selection): Selection {
  return {
    clipIds: sel.clipIds.filter((id) => project.clips[id]),
    trackId: sel.trackId && project.tracks.some((t) => t.id === sel.trackId) ? sel.trackId : null,
    transitionId: sel.transitionId && project.transitions[sel.transitionId] ? sel.transitionId : null
  }
}

export type EditorStore = StoreApi<EditorState>

export function createEditorStore(initial?: Project): EditorStore {
  return createStore<EditorState>()((set, get) => ({
    project: freeze(initial ?? createProject(), true),
    history: emptyHistory(),
    revision: 0,
    savedRevision: 0,
    projectPath: null,
    selection: { clipIds: [], trackId: null },
    playhead: 0,
    playing: false,
    pxPerSecond: 60,
    clipboard: [],
    rippleMode: false,
    snapping: true,
    playRate: 1,

    apply(label, recipe, opts = {}) {
      const prev = get().project
      let value: unknown
      let next: Project
      try {
        next = produce(prev, (draft) => {
          value = recipe(draft as Project)
        })
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) }
      }
      if (next === prev) return { ok: true, value: value as never }
      // Opening / closing a compound clip swaps whole timelines: nothing was edited, so no post-pass.
      const navigated = prev.openSequences !== next.openSequences && (prev.openSequences?.length ?? 0) !== (next.openSequences?.length ?? 0)
      if (!navigated) next = produce(next, (d) => {
        d.updatedAt = new Date().toISOString()
        // Clips following a motion track get fresh keyframes when the tracked clip changes.
        syncTrackingAfterEdit(prev, d as Project)
        // Main-track magnet (no gaps on Main) and linkage (overlays follow their main clip).
        afterEditLinkage(prev, d as Project, { linkage: opts.linkage })
        // New "match first clip" projects take the first video/photo's size and frame rate.
        if (d.settings.matchFirstClip) applyMatchFirstClip(d as Project)
      })
      set((s) => ({
        project: next,
        history: pushHistory(s.history, prev, label, opts.mergeKey),
        revision: s.revision + 1,
        selection: pruneSelection(next, s.selection)
      }))
      return { ok: true, value: value as never }
    },

    undo() {
      const s = get()
      const r = undoHistory(s.history, s.project)
      if (!r) return null
      set({ project: r.state, history: r.history, revision: s.revision + 1, selection: pruneSelection(r.state, s.selection) })
      return r.label
    },

    redo() {
      const s = get()
      const r = redoHistory(s.history, s.project)
      if (!r) return null
      set({ project: r.state, history: r.history, revision: s.revision + 1, selection: pruneSelection(r.state, s.selection) })
      return r.label
    },

    loadProject(project, path = null) {
      set((s) => ({
        project: freeze(project, true),
        history: emptyHistory(),
        revision: s.revision + 1,
        savedRevision: s.revision + 1,
        projectPath: path,
        selection: { clipIds: [], trackId: null },
        playhead: 0,
        playing: false
      }))
    },

    patchMedia(mediaId, patch) {
      const fix = (p: Project): Project =>
        p.media[mediaId]
          ? produce(p, (d) => {
              const m = d.media[mediaId]
              for (const [k, v] of Object.entries(patch)) {
                if (v === undefined) delete (m as unknown as Record<string, unknown>)[k]
                else (m as unknown as Record<string, unknown>)[k] = v
              }
            })
          : p
      set((s) => {
        const project = fix(s.project)
        if (project === s.project) return {}
        return {
          project,
          history: {
            ...s.history,
            past: s.history.past.map((e) => ({ ...e, state: fix(e.state) })),
            future: s.history.future.map((e) => ({ ...e, state: fix(e.state) }))
          },
          revision: s.revision + 1
        }
      })
    },

    markSaved(path) {
      set((s) => ({ savedRevision: s.revision, projectPath: path === undefined ? s.projectPath : path }))
    },

    select(clipIds, opts = {}) {
      const { project, selection } = get()
      let ids = clipIds.filter((id) => project.clips[id])
      if (opts.expandGroups !== false) ids = [...new Set(ids.flatMap((id) => groupMembers(project, id)))]
      if (opts.additive) {
        const cur = new Set(selection.clipIds)
        // additive toggles: if all requested are already selected, deselect them
        if (ids.every((id) => cur.has(id))) ids.forEach((id) => cur.delete(id))
        else ids.forEach((id) => cur.add(id))
        ids = [...cur]
      }
      set({ selection: { ...selection, clipIds: ids, transitionId: null } })
    },

    selectTrack(trackId) {
      set((s) => ({ selection: { ...s.selection, trackId } }))
    },

    clearSelection() {
      set({ selection: { clipIds: [], trackId: null } })
    },

    selectTransition(id) {
      const ok = id && get().project.transitions[id] ? id : null
      set((s) => ({ selection: { ...s.selection, clipIds: [], transitionId: ok } }))
    },

    selectAll() {
      set((s) => ({ selection: { ...s.selection, clipIds: Object.keys(s.project.clips), transitionId: null } }))
    },

    setPlayhead(t) {
      set({ playhead: Math.max(0, Math.round(t)) })
    },

    setPlaying(playing) {
      if (playing && projectDuration(get().project) === 0) return
      set({ playing })
    },

    setZoom(px) {
      set({ pxPerSecond: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, px)) })
    },

    setRippleMode(rippleMode) {
      set({ rippleMode })
    },

    setSnapping(snapping) {
      set({ snapping })
    },

    setPlayRate(rate) {
      const r = Number.isFinite(rate) && rate !== 0 ? Math.max(-16, Math.min(16, rate)) : 1
      set({ playRate: r })
    },

    copySelection() {
      const { project, selection } = get()
      const clips = selection.clipIds.map((id) => project.clips[id]).filter(Boolean)
      set({ clipboard: clips, clipboardSequences: sequencesFor(project, clips) })
      return clips.length
    },

    paste() {
      const { clipboard, clipboardSequences, playhead } = get()
      if (!clipboard.length) return { ok: false, error: 'Clipboard is empty' }
      const r = get().apply('Paste', (p) => {
        // Compound clips: bring their sequences along (other project) and refuse cycles / too deep nesting.
        importSequences(p, clipboardSequences)
        for (const c of clipboard) if (c.type === 'compound') assertCanPlaceSequence(p, c.sequenceId)
        return pasteClips(p, clipboard, playhead)
      })
      if (r.ok) get().select(r.value, { expandGroups: false })
      return r
    },

    duplicateSelection() {
      const ids = get().selection.clipIds
      if (!ids.length) return { ok: false, error: 'Nothing selected' }
      const r = get().apply('Duplicate', (p) => duplicateClips(p, ids))
      if (r.ok) get().select(r.value, { expandGroups: false })
      return r
    },

    deleteSelection(ripple = false) {
      const ids = get().selection.clipIds
      if (!ids.length) return { ok: false, error: 'Nothing selected' }
      const r = get().apply(ripple ? 'Ripple delete' : 'Delete', (p) => deleteClips(p, ids, { ripple }))
      if (r.ok) get().clearSelection()
      return r
    },

    splitAtPlayhead() {
      const { selection, playhead } = get()
      const ids = selection.clipIds.length ? selection.clipIds : undefined
      return get().apply('Split', (p) => splitAt(p, playhead, ids))
    }
  }))
}
