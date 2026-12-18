import { useEffect } from 'react'
import { isDirty } from '@core/store/editorStore'
import { Toolbar } from '../features/toolbar/Toolbar'
import { startMenuSync } from './menuSync'
import { HistoryDialog } from '../features/history/HistoryDialog'
import { GettingStartedDialog } from '../features/help/GettingStartedDialog'
import { LibraryPanel } from '../features/library/LibraryPanel'
import { PreviewPanel } from '../features/preview/PreviewPanel'
import { PropertiesPanel } from '../features/properties/PropertiesPanel'
import { TimelinePanel } from '../features/timeline/TimelinePanel'
import { importDroppedFiles } from '../features/library/importMedia'
import { Resizer } from '../ui/Resizer'
import { TooltipLayer } from '../ui/Tooltip'
import { ContextMenuLayer } from '../ui/ContextMenu'
import { Toasts } from '../ui/Toasts'
import { SettingsDialog } from '../features/settings/SettingsDialog'
import { CoverDialog } from '../features/cover/CoverDialog'
import { AutoCutDialog } from '../features/motion/AutoCutDialog'
import { RecordVideoDialog } from '../features/library/RecordVideoDialog'
import { VersionsDialog } from '../features/versions/VersionsDialog'
import { SlideshowDialog } from '../features/slideshow/SlideshowDialog'
import { applyPrefsAtStartup } from '../features/settings/appPrefs'
import { startAutoBeats } from '../features/motion/autoBeats'
import { loadUserLibrary } from '../state/userLibrary'
import '../styles/userLibrary.css'
import { ExportDialog } from '../features/export/ExportDialog'
import { subscribeExportUpdates } from '../features/export/exportStore'
import { installExportTestHooks } from '../features/export/testHooks'
import { MediaPreviewDialog } from '../features/library/MediaPreviewDialog'
import { TrackingDialog } from '../features/motion/TrackingDialog'
import { ApplyTemplateDialog } from '../features/templates/ApplyTemplateDialog'
import { ReplaceClipDialog } from '../features/templates/ReplaceClipDialog'
import { FollowCamDialog } from '../features/motion/FollowCamDialog'
import { RemoveObjectDialog } from '../features/ai/RemoveObjectDialog'
import { PasteAttributesDialog } from '../features/attributes/PasteAttributesDialog'
import { MissingFontsWatcher } from '../features/text/MissingFonts'
import { registerUserFonts } from '../features/text/userFonts'
import { HomeScreen } from '../features/home/HomeScreen'
import { UnsavedDialog } from '../features/home/UnsavedDialog'
import { openProject, startSessionServices, useSession } from '../state/session'
import { toast, useUi } from '../state/ui'
import { useEditor } from '../state/editor'
import { api, isDesktop } from '../platform/api'
import { runMenuCommand } from './commands'
import { useGlobalShortcuts } from './useGlobalShortcuts'
import '../styles/app.css'

export function App() {
  const layout = useUi((s) => s.layout)
  const setLayout = useUi((s) => s.setLayout)
  const dirty = useEditor(isDirty)
  useGlobalShortcuts(isDesktop)
  useEffect(() => startMenuSync(), [])

  useEffect(() => api.menu.onCommand(runMenuCommand), [])
  useEffect(() => {
    installExportTestHooks()
    subscribeExportUpdates((job) => {
      if (job.state === 'done') toast(`Exported ${job.name}`, 'success')
      else if (job.state === 'failed') toast(`Export failed: ${job.error ?? 'unknown error'}`, 'error')
    })
  }, [])
  useEffect(startSessionServices, [])
  useEffect(applyPrefsAtStartup, [])
  useEffect(startAutoBeats, [])
  useEffect(loadUserLibrary, [])
  useEffect(() => void registerUserFonts(), [])
  // Project files opened from Finder / the Dock (queued by main until we are ready).
  useEffect(() => {
    const take = async () => {
      const files = await api.app.takeOpenFiles()
      const last = files[files.length - 1]
      if (last) await openProject(last)
    }
    void take()
    return api.app.onOpenFilesPending(() => void take())
  }, [])
  const view = useSession((s) => s.view)
  useEffect(() => void api.app.setDocumentEdited(dirty), [dirty])
  useEffect(() => {
    // Files dropped anywhere in the editor (preview, panels...) are imported AND
    // added to the timeline at the playhead. The library (import only) and the
    // timeline (place at the drop point) handle their own drops. Never navigate.
    const over = (e: DragEvent) => {
      e.preventDefault()
      if (e.dataTransfer && e.dataTransfer.types.includes('Files')) e.dataTransfer.dropEffect = 'copy'
    }
    const drop = (e: DragEvent) => {
      e.preventDefault()
      if (useSession.getState().view !== 'editor') return
      if (e.dataTransfer?.files.length) void importDroppedFiles(e.dataTransfer.files, { at: 'playhead' })
    }
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
    }
  }, [])

  const maxSide = Math.max(240, window.innerWidth * 0.4)
  if (view === 'home')
    return (
      <>
        <HomeScreen />
        <TooltipLayer />
        <ContextMenuLayer />
        <UnsavedDialog />
        <SettingsDialog />
        <GettingStartedDialog />
        <Toasts />
      </>
    )
  return (
    <div
      className={`app${layout.hideLibrary ? ' app--hide-library' : ''}${layout.hideProperties ? ' app--hide-properties' : ''}${layout.hideTimeline ? ' app--hide-timeline' : ''}`}
      style={{ gridTemplateRows: layout.hideTimeline ? '44px minmax(220px, 1fr) 0px 0px' : `44px minmax(220px, 1fr) 4px ${layout.timelineHeight}px` }}
      onContextMenu={(e) => {
        // Text fields keep the native menu (spelling suggestions, cut / copy / paste; TX-056).
        const el = e.target as HTMLElement
        if (el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && el.type === 'text') || el.isContentEditable) return
        e.preventDefault()
      }}
    >
      <Toolbar />
      <div
        className="workspace"
        style={{ gridTemplateColumns: `${layout.hideLibrary ? '0px 0px' : `${layout.leftWidth}px 4px`} minmax(320px, 1fr) ${layout.hideProperties ? '0px 0px' : `4px ${layout.rightWidth}px`}` }}
      >
        <LibraryPanel />
        <Resizer direction="vertical" label="Resize library" size={layout.leftWidth} min={220} max={maxSide} sign={1} onResize={(leftWidth) => setLayout({ leftWidth })} />
        <PreviewPanel />
        <Resizer direction="vertical" label="Resize properties" size={layout.rightWidth} min={240} max={maxSide} sign={-1} onResize={(rightWidth) => setLayout({ rightWidth })} />
        <PropertiesPanel />
      </div>
      <Resizer direction="horizontal" label="Resize timeline" size={layout.timelineHeight} min={160} max={Math.max(200, window.innerHeight - 320)} sign={-1} onResize={(timelineHeight) => setLayout({ timelineHeight })} />
      <TimelinePanel />
      <MissingFontsWatcher />
      <TooltipLayer />
      <ContextMenuLayer />
      <ExportDialog />
      <MediaPreviewDialog />
      <TrackingDialog />
      <ApplyTemplateDialog />
      <ReplaceClipDialog />
      <FollowCamDialog />
      <RemoveObjectDialog />
      <UnsavedDialog />
      <Toasts />
      <PasteAttributesDialog />
      <SettingsDialog />
      <CoverDialog />
      <AutoCutDialog />
      <VersionsDialog />
      <HistoryDialog />
      <GettingStartedDialog />
      <SlideshowDialog />
      <RecordVideoDialog />
    </div>
  )
}

