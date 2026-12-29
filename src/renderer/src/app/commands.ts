/**
 * Editor commands: the single place that turns a user intent (shortcut, menu,
 * toolbar button) into store calls. Shortcuts and the native menu both route
 * through `runCommand`.
 */
import { breakApartCompound, closeCompound, createCompound, openCompound } from '@core/timeline/compound'
import { openSlideshowDialog } from '../features/slideshow/SlideshowDialog'
import { runCancelRender, runRenderPreview } from '../features/renderCache/renderCommands'
import { compoundTimeAt } from '@core/composition/resolve'
import { setClipsReverse } from '@core/speed/speedOps'
import { ensureReversedPreviews } from '../features/library/mediaJobs'
import { freezeTarget, insertFreezeFrame } from '@core/timeline/freezeFrame'
import { mainTrack, rippleInsertClips, type RippleInsertResult } from '@core/timeline/rippleInsert'
import { freezeDurationPref } from '../features/timeline/freezePref'
import { editPoints, markerTimes, nextPoint, prevPoint } from '@core/timeline/navigation'
import { projectDuration, trackAcceptsClip } from '@core/model/queries'
import { formatTimecode, snapToFrame, stepFrames } from '@core/model/time'
import type { MenuCommand } from '@shared/ipc'
import { editorStore } from '../state/editor'
import { toast, useUi } from '../state/ui'
import { usePreviewSettings } from '../features/preview/previewSettings'
import { api } from '../platform/api'
import { isEditableTarget, type CommandId } from '../platform/shortcuts'
import { importFolderFromDialog, importMediaFromDialog } from '../features/library/importMedia'
import { usePrefs } from '../features/settings/appPrefs'
import { UI_SCALES, shiftStepUs } from '../features/settings/prefsModel'
import { useExport } from '../features/export/exportStore'
import { deleteSelectedKeyframes } from '../features/keyframes/keyframeState'
import { copyAttributes, requestPasteAttributes } from '../features/attributes/attributesState'
import { applySelectedTransitionToAll, removeSelectedTransition } from '../features/timeline/transitionActions'
import { removeSilencesCommand, splitScenesCommand } from '../features/smartcut/smartCutActions'
import { photo3dSelection, quickCaptions, upscaleSelection } from '../features/ai/aiActions'
import { openRemoveObject } from '../features/ai/RemoveObjectDialog'
import { isColorClip, runAutoAdjust } from '../features/color/colorActions'
import { goHome, newProject, openProject, packageProject, saveAsTemplate, saveProject, saveProjectAs, useSession } from '../state/session'
import { deleteSelectedGap, isTimelineCommand, runTimelineCommand, timelineCommandLabels } from './timelineCommands'
import { editCommandLabels, isEditCommand, runEditCommand } from './editCommands'
import { copySelectedKeyframes, noteClipsCopied, pasteKeyframesIfCopied } from '../features/keyframes/keyframeKeys'
import { useEditModes } from '../features/timeline/editModes'
import { audioCommandLabels, isAudioCommand, runAudioCommand } from './audioCommands'
import { withUndoToast } from './undoToast'
import { GETTING_STARTED_EVENT } from './events3a'
import { isEchoOfKey } from './menuSync'
import { addMarkerAtPlayhead, isTimeline3aCommand, runTimeline3aCommand, timeline3aCommandLabels } from './timeline3aCommands'
import { isTimeline4aCommand, runTimeline4aCommand, timeline4aCommandLabels } from './timeline4aCommands'
import { openVideoRecorder, recordIntoNewProject } from '../features/library/recordState'
import { addColorMatteAtPlayhead } from '../features/text/TextLibrary'

const s = () => editorStore.getState()

/** Tell the user what a ripple insert did (everything after the insert point moved right). */
export function toastInserted(r: RippleInsertResult, fps: number): void {
  toast(`Inserted at ${formatTimecode(r.at, fps)}: everything after it moved right by ${formatTimecode(r.length, fps)}`)
}

/**
 * Insert the selected clips at the playhead, pushing everything after it right
 * on every track. Video/photo clips go on the main track; others stay on their
 * own track. A clip under the playhead there is split.
 */
function insertSelectionAtPlayhead(): void {
  const st = s()
  const ids = st.selection.clipIds.filter((id) => st.project.clips[id])
  if (!ids.length) return toast('Select the clip to insert, then put the playhead where it should go')
  const clips = ids.map((id) => st.project.clips[id])
  const main = mainTrack(st.project)
  const visual = clips.every((c) => c.type === 'video' || c.type === 'image')
  const ownTracks = new Set(clips.map((c) => c.trackId))
  const trackId = visual && main && clips.every((c) => trackAcceptsClip(main.kind, c.type)) ? main.id : ownTracks.size === 1 ? clips[0].trackId : null
  if (!trackId) return toast('Insert clips from one track at a time', 'error')
  st.setPlaying(false)
  const r = st.apply('Insert at playhead', (p) => rippleInsertClips(p, ids, trackId, st.playhead, { inside: 'split' }))
  if (r.ok) toastInserted(r.value, st.project.settings.fps)
  else report(r)
}

/** Reverse the selected video/audio clips, or play them forwards again when all are reversed. */
export function toggleReverseSelection(ids: readonly string[] = s().selection.clipIds): void {
  const st = s()
  const media = ids.map((id) => st.project.clips[id]).filter((c) => (c?.type === 'video' && !c.freezeFrame) || c?.type === 'audio') as { reverse: boolean }[]
  if (!media.length) return toast('Select a video or audio clip to reverse')
  const on = media.some((c) => !c.reverse)
  const r = st.apply(on ? 'Reverse clip' : 'Play clip forwards', (p) => setClipsReverse(p, ids, on))
  if (!r.ok) return report(r)
  if (on) ensureReversedPreviews(s().project)
}

/** Replace the selected clips by one compound clip (one undo step) and select it. */
export function createCompoundFromSelection(ids: readonly string[] = s().selection.clipIds): void {
  const st = s()
  const live = ids.filter((id) => st.project.clips[id])
  if (!live.length) return toast('Select the clips to combine into a compound clip')
  st.setPlaying(false)
  const r = st.apply('Create compound clip', (p) => createCompound(p, live))
  if (!r.ok) return report(r)
  s().select([r.value], { expandGroups: false })
}

/** Restore the clips of the selected compound clips at their times. */
export function breakApartSelection(ids: readonly string[] = s().selection.clipIds): void {
  const st = s()
  const targets = ids.filter((id) => st.project.clips[id]?.type === 'compound')
  if (!targets.length) return toast('Select a compound clip to break apart')
  st.setPlaying(false)
  const r = st.apply('Break apart compound clip', (p) => targets.flatMap((id) => breakApartCompound(p, id)))
  if (!r.ok) return report(r)
  s().select(r.value, { expandGroups: false })
}

/** Open a compound clip for editing: the timeline shows its contents (breadcrumb to go back). */
export function openCompoundClip(id: string): void {
  const st = s()
  const c = st.project.clips[id]
  if (c?.type !== 'compound') return
  st.setPlaying(false)
  const playhead = st.playhead
  const r = st.apply('Open compound clip', (p) => openCompound(p, id, playhead))
  if (!r.ok) return report(r)
  // Keep the same picture under the playhead: parent time → sequence time.
  const local = Math.min(Math.max(0, playhead - c.start), Math.max(0, c.duration - 1))
  s().clearSelection()
  s().setPlayhead(compoundTimeAt(c, local))
}

/** Leave `levels` open compound clips (Infinity = back to the main timeline). */
export function closeCompoundLevels(levels: number): void {
  const st = s()
  const depth = st.project.openSequences?.length ?? 0
  if (!depth) return toast('No compound clip is open')
  const n = Math.min(depth, levels)
  st.setPlaying(false)
  let back: { clipId: string; parentPlayhead: number } | null = null
  const r = st.apply(n > 1 ? 'Back to main timeline' : 'Close compound clip', (p) => {
    for (let i = 0; i < n; i++) back = closeCompound(p) ?? back
    return back
  })
  if (!r.ok) return report(r)
  const res = r.value as { clipId: string; parentPlayhead: number } | null
  s().clearSelection()
  if (res) {
    s().setPlayhead(res.parentPlayhead)
    if (s().project.clips[res.clipId]) s().select([res.clipId], { expandGroups: false })
  }
}

const deletedMessage = (n: number, ripple: boolean) => `Deleted ${n} clip${n === 1 ? '' : 's'}${ripple ? ' and closed the gap' : ''}`

function report(r: { ok: boolean; error?: string }): void {
  if (!r.ok && r.error) toast(r.error, 'error')
}

export const commandLabels: Record<CommandId, string> = {
  undo: 'Undo',
  redo: 'Redo',
  save: 'Save project',
  copy: 'Copy',
  paste: 'Paste',
  cut: 'Cut',
  duplicate: 'Duplicate',
  split: 'Split at playhead',
  freezeFrame: 'Freeze frame',
  insertAtPlayhead: 'Insert at playhead (push the rest right)',
  delete: 'Delete',
  rippleDelete: 'Ripple delete',
  selectAll: 'Select all',
  export: 'Export',
  playPause: 'Play / pause',
  frameBack: 'Previous frame',
  frameForward: 'Next frame',
  jumpStart: 'Go to start',
  jumpEnd: 'Go to end',
  addMarker: 'Add marker',
  zoomIn: 'Zoom in timeline',
  zoomOut: 'Zoom out timeline',
  import: 'Import media',
  prevEdit: 'Previous edit point',
  nextEdit: 'Next edit point',
  prevMarker: 'Previous marker',
  nextMarker: 'Next marker',
  secondBack: 'Step back (1 s, or the step set in Settings)',
  secondForward: 'Step forward (1 s, or the step set in Settings)',
  zoomToFit: 'Zoom timeline to fit',
  toggleRipple: 'Toggle ripple editing',
  toggleSnapping: 'Toggle snapping',
  deselect: 'Deselect all',
  shortcutsDialog: 'Keyboard shortcuts…',
  ...timelineCommandLabels,
  copyAttributes: 'Copy attributes',
  pasteAttributes: 'Paste attributes…',
  applyTransitionToAll: 'Apply selected transition to all cuts on its track',
  removeSilences: 'Remove silences from selected clip',
  splitScenes: 'Split selected clip by scene',
  autoAdjust: 'Auto adjust colour of the selected clip',
  reverseClip: 'Reverse clip (play backwards)',
  toggleLibraryPanel: 'Show / hide the library panel',
  togglePropertiesPanel: 'Show / hide the properties panel',
  toggleTimelinePanel: 'Show / hide the timeline',
  resetLayout: 'Reset layout (sizes and hidden panels)',
  goToTime: 'Go to time (type a timecode)',
  toggleSafeZones: 'Show / hide safe zones in the player',
  ...editCommandLabels,
  ...audioCommandLabels,
  toggleScopes: 'Show or hide video scopes',
  toggleCompare: 'Before / after compare in the player',
  editCover: 'Edit project cover…',
  projectVersions: 'Version history…',
  importFolder: 'Import a folder of media…',
  uiZoomIn: 'Larger interface',
  uiZoomOut: 'Smaller interface',
  uiZoomReset: 'Actual interface size',
  createCompound: 'Create compound clip',
  breakApartCompound: 'Break apart compound clip',
  openCompound: 'Edit compound clip contents',
  closeCompound: 'Leave compound clip (back to parent timeline)',
  ...timeline3aCommandLabels,
  slideshow: 'Photo slideshow…',
  autoCut: 'AutoCut clips to the music beat…',
  record: 'Record screen, camera or audio…',
  recordScreen: 'Record screen…',
  recordCamera: 'Record camera…',
  addColorMatte: 'Add colour matte at playhead',
  renderPreview: 'Render preview (In/Out range, selection or heavy sections)',
  cancelRender: 'Cancel render preview',
  ...timeline4aCommandLabels,
  upscaleClip: 'Upscale selected clip 2× (AI)',
  removeObject: 'Remove object from selected clip (AI)…',
  photo3d: 'Make 3D photo from selected photo (AI)',
  quickCaptions: 'Generate captions (2-3 words, Classic style)'
}

/** Opens the cover designer (features/cover/CoverDialog.tsx). */
export const COVER_DIALOG_EVENT = 'creatorland:cover-dialog'
/** Opens version history (features/versions/VersionsDialog.tsx). */
export const VERSIONS_DIALOG_EVENT = 'creatorland:versions-dialog'
/** Opens AutoCut (features/motion/AutoCutDialog.tsx); detail { musicId? }. */
export const AUTO_CUT_DIALOG_EVENT = 'creatorland:auto-cut-dialog'

/** UI-level requests that a panel handles (it knows its own size/DOM). */
export const TIMELINE_ZOOM_FIT_EVENT = 'creatorland:timeline-zoom-fit'
export const SHORTCUTS_DIALOG_EVENT = 'creatorland:shortcuts-dialog'
/** Opens Settings (features/settings/SettingsDialog.tsx) on its General page. */
export const SETTINGS_DIALOG_EVENT = 'creatorland:settings-dialog'
/** Select every item in the media library (features/library/MediaBrowser.tsx). */
export const LIBRARY_SELECT_ALL_EVENT = 'creatorland:library-select-all'

/** Commands not built yet in this phase; they report clearly instead of silently doing nothing. */
const NOT_YET: Partial<Record<CommandId, string>> = {
}

/** Playhead when Space last started playback (PR-012 return-to-start). */
let playStartedAt: number | null = null

export function runCommand(cmd: CommandId): void {
  const st = s()
  const fps = st.project.settings.fps
  // On the home screen there is no open editor to act on.
  if (useSession.getState().view !== 'editor') return
  if (NOT_YET[cmd]) {
    toast(NOT_YET[cmd]!, 'info')
    return
  }
  if (isTimelineCommand(cmd)) return runTimelineCommand(cmd)
  if (isEditCommand(cmd)) return runEditCommand(cmd)
  if (isAudioCommand(cmd)) return runAudioCommand(cmd)
  if (isTimeline3aCommand(cmd)) return runTimeline3aCommand(cmd)
  if (isTimeline4aCommand(cmd)) return runTimeline4aCommand(cmd)
  switch (cmd) {
    case 'save':
      return void saveProject()
    case 'undo': {
      const label = st.undo()
      if (label) toast(`Undo ${label}`)
      return
    }
    case 'redo': {
      const label = st.redo()
      if (label) toast(`Redo ${label}`)
      return
    }
    case 'copy': {
      // Timeline diamonds selected: copy those keyframes (KF-010).
      if (copySelectedKeyframes()) return
      const n = st.copySelection()
      if (n) noteClipsCopied()
      if (n) toast(`Copied ${n} clip${n > 1 ? 's' : ''}`)
      return
    }
    case 'cut': {
      if (copySelectedKeyframes()) return void deleteSelectedKeyframes()
      if (st.copySelection()) {
        noteClipsCopied()
        report(st.deleteSelection())
      }
      return
    }
    case 'paste':
      if (pasteKeyframesIfCopied()) return
      return report(st.paste())
    case 'duplicate':
      return report(st.duplicateSelection())
    case 'split': {
      const r = st.splitAtPlayhead()
      if (r.ok && r.value.length === 0) toast('Nothing under the playhead to split')
      return report(r)
    }
    case 'freezeFrame': {
      st.setPlaying(false)
      const target = freezeTarget(st.project, st.playhead, st.selection.clipIds)
      if (!target) return toast('Put the playhead over a video clip to freeze a frame')
      const r = st.apply('Freeze frame', (p) => insertFreezeFrame(p, target.id, st.playhead, freezeDurationPref()))
      if (r.ok) st.select([r.value.freezeId])
      return report(r)
    }
    case 'insertAtPlayhead':
      return insertSelectionAtPlayhead()
    case 'delete':
      if (deleteSelectedKeyframes()) return
      if (deleteSelectedGap()) return
      if (!st.selection.clipIds.length && st.selection.transitionId) return removeSelectedTransition()
      // In ripple mode a plain delete closes the gap too.
      if (st.selection.clipIds.length) report(withUndoToast(st.deleteSelection(st.rippleMode), deletedMessage(st.selection.clipIds.length, st.rippleMode)))
      return
    case 'rippleDelete':
      if (deleteSelectedKeyframes()) return
      if (deleteSelectedGap()) return
      if (!st.selection.clipIds.length && st.selection.transitionId) return removeSelectedTransition()
      if (st.selection.clipIds.length) report(withUndoToast(st.deleteSelection(true), deletedMessage(st.selection.clipIds.length, true)))
      return
    case 'selectAll':
      return st.selectAll()
    case 'playPause':
      if (!st.playing && st.playhead >= projectDuration(st.project)) st.setPlayhead(0)
      // Space always plays at normal speed (J/K/L shuttle changes the rate).
      if (st.playing) {
        st.setPlaying(false)
        st.setPlayRate(1)
        // PR-012: "Return to start when stopped" puts the playhead back where playing began.
        if (usePrefs.getState().stopReturnsToStart && playStartedAt !== null) st.setPlayhead(playStartedAt)
        playStartedAt = null
        return
      }
      playStartedAt = s().playhead
      st.setPlayRate(1)
      return st.setPlaying(true)
    case 'frameBack':
      st.setPlaying(false)
      return st.setPlayhead(stepFrames(st.playhead, -1, fps))
    case 'frameForward':
      st.setPlaying(false)
      return st.setPlayhead(stepFrames(st.playhead, 1, fps))
    case 'jumpStart':
      return st.setPlayhead(0)
    case 'jumpEnd':
      return st.setPlayhead(projectDuration(st.project))
    case 'addMarker':
      // With one clip selected under the playhead, the marker goes on the clip (TL-034).
      return addMarkerAtPlayhead()
    case 'zoomIn':
      return st.setZoom(st.pxPerSecond * 1.25)
    case 'zoomOut':
      return st.setZoom(st.pxPerSecond / 1.25)
    case 'import':
      return void importMediaFromDialog()
    case 'export':
      return useExport.getState().show('settings')
    case 'prevEdit':
    case 'nextEdit':
    case 'prevMarker':
    case 'nextMarker': {
      const pts = cmd.endsWith('Edit') ? editPoints(st.project) : markerTimes(st.project)
      const t = cmd.startsWith('prev') ? prevPoint(pts, st.playhead) : nextPoint(pts, st.playhead)
      if (t === null) return
      st.setPlaying(false)
      return st.setPlayhead(t)
    }
    case 'secondBack':
    case 'secondForward': {
      st.setPlaying(false)
      // PR-012: the step is a preference (frames or seconds, default 1 s).
      const pr = usePrefs.getState()
      const dir = cmd === 'secondBack' ? -1 : 1
      if (pr.shiftStepUnit === 'frames') return st.setPlayhead(Math.max(0, stepFrames(st.playhead, dir * pr.shiftStepAmount, fps)))
      const t = st.playhead + dir * shiftStepUs(pr, fps)
      return st.setPlayhead(snapToFrame(Math.max(0, t), fps))
    }
    case 'zoomToFit':
      return void window.dispatchEvent(new Event(TIMELINE_ZOOM_FIT_EVENT))
    case 'toggleRipple':
      st.setRippleMode(!st.rippleMode)
      return toast(st.rippleMode ? 'Ripple editing off' : 'Ripple editing on')
    case 'toggleSnapping':
      st.setSnapping(!st.snapping)
      return toast(st.snapping ? 'Snapping off' : 'Snapping on')
    case 'deselect':
      useEditModes.getState().setTool('select')
      return st.clearSelection()
    case 'shortcutsDialog':
      return void window.dispatchEvent(new Event(SHORTCUTS_DIALOG_EVENT))
    case 'copyAttributes':
      return copyAttributes()
    case 'pasteAttributes':
      return requestPasteAttributes()
    case 'applyTransitionToAll':
      return applySelectedTransitionToAll()
    case 'removeSilences':
      return void removeSilencesCommand()
    case 'splitScenes':
      return void splitScenesCommand()
    case 'autoAdjust': {
      const id = st.selection.clipIds.find((i) => isColorClip(st.project.clips[i]))
      if (!id) return toast('Select a video or photo clip to auto adjust')
      return void runAutoAdjust(id)
    }
    case 'reverseClip':
      return toggleReverseSelection()
    case 'toggleLibraryPanel':
      return useUi.getState().togglePanel('library')
    case 'togglePropertiesPanel':
      return useUi.getState().togglePanel('properties')
    case 'toggleTimelinePanel':
      return useUi.getState().togglePanel('timeline')
    case 'resetLayout':
      useUi.getState().resetLayout()
      return toast('Layout reset')
    case 'goToTime':
      return void window.dispatchEvent(new Event(GO_TO_TIME_EVENT))
    case 'toggleSafeZones': {
      const ps = usePreviewSettings.getState()
      return ps.set({ showSafeAreas: !ps.showSafeAreas })
    }
    case 'toggleScopes': {
      const ps = usePreviewSettings.getState()
      return ps.set({ showScopes: !ps.showScopes })
    }
    case 'toggleCompare': {
      const ps = usePreviewSettings.getState()
      return ps.set({ compare: !ps.compare })
    }
    case 'autoCut':
      return void window.dispatchEvent(new CustomEvent(AUTO_CUT_DIALOG_EVENT))
    case 'editCover':
      return void window.dispatchEvent(new Event(COVER_DIALOG_EVENT))
    case 'projectVersions':
      return void window.dispatchEvent(new Event(VERSIONS_DIALOG_EVENT))
    case 'importFolder':
      return void importFolderFromDialog()
    case 'uiZoomIn':
    case 'uiZoomOut':
    case 'uiZoomReset':
      return stepUiScale(cmd)
    case 'createCompound':
      return createCompoundFromSelection()
    case 'breakApartCompound':
      return breakApartSelection()
    case 'openCompound': {
      const id = st.selection.clipIds.find((i) => st.project.clips[i]?.type === 'compound')
      if (!id) return toast('Select a compound clip to edit its contents')
      return openCompoundClip(id)
    }
    case 'closeCompound':
      return closeCompoundLevels(1)
    case 'slideshow':
      return openSlideshowDialog()
    case 'record':
      return openVideoRecorder()
    case 'recordScreen':
      return openVideoRecorder('screen')
    case 'recordCamera':
      return openVideoRecorder('camera')
    case 'addColorMatte':
      return addColorMatteAtPlayhead()
    case 'renderPreview':
      return runRenderPreview()
    case 'cancelRender':
      return runCancelRender()
    case 'upscaleClip':
      return void upscaleSelection(2)
    case 'removeObject':
      return openRemoveObject()
    case 'photo3d':
      return void photo3dSelection('push-in')
    case 'quickCaptions':
      return void quickCaptions()
  }
}

/** Asks the player timecode to switch to typing mode (UI-018). */
export const GO_TO_TIME_EVENT = 'creatorland:go-to-time'

/** View > Larger / Smaller / Actual interface size (PR-010): steps through Settings' sizes. */
export function stepUiScale(cmd: 'uiZoomIn' | 'uiZoomOut' | 'uiZoomReset'): void {
  const cur = usePrefs.getState().uiScale
  const up = UI_SCALES.find((s) => s > cur + 1e-6) ?? UI_SCALES[UI_SCALES.length - 1]
  const down = [...UI_SCALES].reverse().find((s) => s < cur - 1e-6) ?? UI_SCALES[0]
  const next = cmd === 'uiZoomReset' ? 1 : cmd === 'uiZoomIn' ? up : down
  usePrefs.getState().set({ uiScale: next })
  toast(`Interface size ${Math.round(next * 100)}%`)
}

/** Native menu items arrive here. Edit commands go to a focused text field first. */
export function runMenuCommand(cmd: MenuCommand): void {
  const editing = isEditableTarget(document.activeElement)
  if (editing && (cmd === 'undo' || cmd === 'redo' || cmd === 'cut' || cmd === 'copy' || cmd === 'paste' || cmd === 'selectAll')) {
    void api.app.nativeEdit(cmd)
    return
  }
  // ⌘A with the media library focused selects all media there, not all clips.
  if (cmd === 'selectAll' && document.activeElement instanceof Element && document.activeElement.closest('.media-grid')) {
    window.dispatchEvent(new Event(LIBRARY_SELECT_ALL_EVENT))
    return
  }
  switch (cmd) {
    case 'newProject':
      return void newProject()
    case 'openProject':
      return void openProject()
    case 'home':
      return void goHome()
    case 'saveAs':
      if (useSession.getState().view === 'editor') void saveProjectAs()
      return
    case 'saveTemplate':
      if (useSession.getState().view === 'editor') void saveAsTemplate()
      return
    case 'packageProject':
      if (useSession.getState().view === 'editor') void packageProject()
      return
    case 'record':
      if (useSession.getState().view === 'editor') openVideoRecorder()
      else void recordIntoNewProject()
      return
    case 'settings':
      window.dispatchEvent(new Event(SETTINGS_DIALOG_EVENT))
      return
    case 'gettingStarted':
      // Help menu: works on the home screen too.
      window.dispatchEvent(new Event(GETTING_STARTED_EVENT))
      return
    case 'shortcutsDialog':
      window.dispatchEvent(new Event(SHORTCUTS_DIALOG_EVENT))
      return
    case 'uiZoomIn':
    case 'uiZoomOut':
    case 'uiZoomReset':
      return stepUiScale(cmd)
    case 'exportReels':
    case 'exportTiktok':
      if (useSession.getState().view === 'editor') useExport.getState().show('settings', cmd === 'exportReels' ? 'builtin:instagram-reels' : 'builtin:tiktok')
      return
    default:
      // The menu accelerator and the keyboard handler saw the same press: run it once (KB-039).
      if (isEchoOfKey(cmd)) return
      runCommand(cmd as CommandId)
  }
}
