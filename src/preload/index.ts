/**
 * Preload: the ONLY bridge between the sandboxed renderer and the main
 * process. Exposes a narrow, typed API (`window.creatorland`) — no Node,
 * fs, shell or raw ipcRenderer access leaks to the page.
 */
import { contextBridge, ipcRenderer, webFrame, webUtils } from 'electron'
import type { ExportJob } from '../shared/export'
import { IPC, type CreatorLandApi, type MediaJob, type MenuCommand, type PackageProgress, type StabilizeEvent, type TrackingEvent } from '../shared/ipc'
import { mediaUrl } from '../shared/mediaFormats'
import { AI_IPC, type AiJob } from '../shared/ai'
import { SMART_CUT_IPC, type SceneProgress } from '../shared/smartCut'
import { PROJECT_TOOLS_IPC } from '../shared/projectTools'
import { APP_SETTINGS_IPC } from '../shared/appSettings'
import { RENDER_CACHE_IPC, type RenderCacheEvent } from '../shared/renderCache'

const api: CreatorLandApi = {
  app: {
    getInfo: () => ipcRenderer.invoke(IPC.appGetInfo),
    nativeEdit: (cmd) => ipcRenderer.invoke(IPC.appNativeEdit, cmd),
    copyText: (text) => ipcRenderer.invoke(IPC.appCopyText, text),
    setDocumentEdited: (edited) => ipcRenderer.invoke(IPC.appSetTitle, edited),
    forceClose: () => ipcRenderer.invoke(IPC.appForceClose),
    setMenuState: (state) => ipcRenderer.invoke(IPC.appMenuState, state),
    takeOpenFiles: () => ipcRenderer.invoke(IPC.appTakeOpenFiles),
    onOpenFilesPending: (cb) => {
      const listener = () => cb()
      ipcRenderer.on(IPC.appOpenFilesPending, listener)
      return () => ipcRenderer.removeListener(IPC.appOpenFilesPending, listener)
    }
  },
  project: {
    list: () => ipcRenderer.invoke(IPC.projectList),
    listTemplates: () => ipcRenderer.invoke(IPC.projectListTemplates),
    folders: () => ipcRenderer.invoke(IPC.projectFolders),
    open: (path) => ipcRenderer.invoke(IPC.projectOpen, path ?? null),
    save: (project, path) => ipcRenderer.invoke(IPC.projectSave, project, path),
    saveAs: (project) => ipcRenderer.invoke(IPC.projectSaveAs, project),
    rename: (path, name) => ipcRenderer.invoke(IPC.projectRename, path, name),
    duplicate: (path) => ipcRenderer.invoke(IPC.projectDuplicate, path),
    delete: (path) => ipcRenderer.invoke(IPC.projectDelete, path),
    reveal: (path) => ipcRenderer.invoke(IPC.projectReveal, path),
    revealFolder: () => ipcRenderer.invoke(IPC.projectRevealFolder),
    saveTemplate: (project, name) => ipcRenderer.invoke(IPC.projectSaveTemplate, project, name),
    fromTemplate: (path) => ipcRenderer.invoke(IPC.projectFromTemplate, path),
    package: (project) => ipcRenderer.invoke(IPC.projectPackage, project),
    onPackageProgress: (cb) => {
      const listener = (_e: unknown, p: PackageProgress) => cb(p)
      ipcRenderer.on(IPC.projectPackageProgress, listener)
      return () => ipcRenderer.removeListener(IPC.projectPackageProgress, listener)
    },
    autosave: (project, path) => ipcRenderer.invoke(IPC.projectAutosave, project, path),
    clearAutosave: (id) => ipcRenderer.invoke(IPC.projectClearAutosave, id),
    recoverable: () => ipcRenderer.invoke(IPC.projectRecoverable),
    recover: (id) => ipcRenderer.invoke(IPC.projectRecover, id)
  },
  dialog: {
    openMediaFiles: () => ipcRenderer.invoke(IPC.dialogOpenMedia)
  },
  media: {
    register: (paths) => ipcRenderer.invoke(IPC.mediaRegister, paths),
    probe: (path) => ipcRenderer.invoke(IPC.mediaProbe, path),
    encodeSequence: (paths, fps) => ipcRenderer.invoke(IPC.mediaEncodeSequence, paths, fps),
    urlFor: (path) => mediaUrl(path),
    pathForFile: (file) => webUtils.getPathForFile(file),
    poster: (path, opts) => ipcRenderer.invoke(IPC.mediaPoster, path, opts),
    thumbnails: (path, opts) => ipcRenderer.invoke(IPC.mediaThumbnails, path, opts),
    waveform: (path, opts) => ipcRenderer.invoke(IPC.mediaWaveform, path, opts),
    startJob: (kind, path, opts) => ipcRenderer.invoke(IPC.mediaStartJob, kind, path, opts),
    cancelJob: (id) => ipcRenderer.invoke(IPC.mediaCancelJob, id),
    onJob: (cb) => {
      const listener = (_e: unknown, job: MediaJob) => cb(job)
      ipcRenderer.on(IPC.mediaJob, listener)
      return () => ipcRenderer.removeListener(IPC.mediaJob, listener)
    },
    checkFiles: (files) => ipcRenderer.invoke(IPC.mediaCheckFiles, files),
    relinkFile: (name) => ipcRenderer.invoke(IPC.mediaRelinkFile, name),
    relinkSearch: (files) => ipcRenderer.invoke(IPC.mediaRelinkSearch, files),
    reveal: (path) => ipcRenderer.invoke(IPC.mediaReveal, path),
    cacheStats: () => ipcRenderer.invoke(IPC.cacheStats),
    clearCache: (categories) => ipcRenderer.invoke(IPC.cacheClear, categories)
  },
  audio: {
    pcmInfo: (path, proc) => ipcRenderer.invoke(IPC.audioPcmInfo, path, proc ?? null),
    pcmRead: (path, start, count, proc) => ipcRenderer.invoke(IPC.audioPcmRead, path, start, count, proc ?? null),
    analyze: (path, fromUs, toUs, proc) => ipcRenderer.invoke(IPC.audioAnalyze, path, fromUs, toUs, proc ?? null),
    speech: (path) => ipcRenderer.invoke(IPC.audioSpeech, path),
    saveRecording: (bytes, mimeType) => ipcRenderer.invoke(IPC.audioSaveRecording, bytes, mimeType),
    micAccess: () => ipcRenderer.invoke(IPC.audioMicAccess),
    extract: (path) => ipcRenderer.invoke(IPC.audioExtract, path)
  },
  export: {
    capabilities: () => ipcRenderer.invoke(IPC.exportCapabilities),
    chooseOutput: (name, format) => ipcRenderer.invoke(IPC.exportChooseOutput, name, format),
    start: (project, settings) => ipcRenderer.invoke(IPC.exportStart, project, settings),
    startBatch: (project, settings, items) => ipcRenderer.invoke(IPC.exportStartBatch, project, settings, items),
    cancel: (id) => ipcRenderer.invoke(IPC.exportCancel, id),
    list: () => ipcRenderer.invoke(IPC.exportList),
    clearHistory: () => ipcRenderer.invoke(IPC.exportClearHistory),
    reveal: (path) => ipcRenderer.invoke(IPC.exportReveal, path),
    open: (path) => ipcRenderer.invoke(IPC.exportOpen, path),
    onUpdate: (cb) => {
      const listener = (_e: unknown, job: ExportJob) => cb(job)
      ipcRenderer.on(IPC.exportUpdate, listener)
      return () => ipcRenderer.removeListener(IPC.exportUpdate, listener)
    },
    worker: {
      init: (id) => ipcRenderer.invoke(IPC.exportWorkerInit, id),
      audio: (id, data) => ipcRenderer.invoke(IPC.exportWorkerAudio, id, data),
      begin: (id, size) => ipcRenderer.invoke(IPC.exportWorkerBegin, id, size),
      frame: (id, data) => ipcRenderer.invoke(IPC.exportWorkerFrame, id, data),
      finish: (id) => ipcRenderer.invoke(IPC.exportWorkerFinish, id),
      fail: (id, msg) => ipcRenderer.invoke(IPC.exportWorkerFail, id, msg),
      overlay: (id, index, png) => ipcRenderer.invoke(IPC.exportWorkerOverlay, id, index, png),
      direct: (id, spec) => ipcRenderer.invoke(IPC.exportWorkerDirect, id, spec),
      hlgProbe: (id, mediaId) => ipcRenderer.invoke(IPC.exportWorkerHlgProbe, id, mediaId),
      renderBegin: (id, index, frames, total, size, key) => ipcRenderer.invoke(IPC.exportWorkerRenderBegin, id, index, frames, total, size, key),
      renderReuse: (id, index, frames, total, size, key) => ipcRenderer.invoke(IPC.exportWorkerRenderReuse, id, index, frames, total, size, key),
      frameSegment: (id, key, frames, store) => ipcRenderer.invoke(IPC.exportWorkerFrameSegment, id, key, frames, store),
      renderFrame: (id, data) => ipcRenderer.invoke(IPC.exportWorkerRenderFrame, id, data),
      renderEnd: (id) => ipcRenderer.invoke(IPC.exportWorkerRenderEnd, id),
      encodedBegin: (id, info) => ipcRenderer.invoke(IPC.exportWorkerEncodedBegin, id, info),
      encodedChunk: (id, data, frames) => ipcRenderer.invoke(IPC.exportWorkerEncodedChunk, id, data, frames),
      encodedAbort: (id) => ipcRenderer.invoke(IPC.exportWorkerEncodedAbort, id),
      note: (id, note) => ipcRenderer.invoke(IPC.exportWorkerNote, id, note)
    }
  },
  record: {
    sources: () => ipcRenderer.invoke(IPC.recordSources),
    selectSource: (id) => ipcRenderer.invoke(IPC.recordSelectSource, id),
    access: (kind) => ipcRenderer.invoke(IPC.recordAccess, kind),
    begin: (kind) => ipcRenderer.invoke(IPC.recordBegin, kind),
    chunk: (id, bytes) => ipcRenderer.invoke(IPC.recordChunk, id, bytes),
    finish: (id, durationMs) => ipcRenderer.invoke(IPC.recordFinish, id, durationMs),
    cancel: (id) => ipcRenderer.invoke(IPC.recordCancel, id),
    startSession: (hide) => ipcRenderer.invoke(IPC.recordSessionStart, hide),
    endSession: () => ipcRenderer.invoke(IPC.recordSessionEnd),
    onStopRequested: (cb) => {
      const listener = () => cb()
      ipcRenderer.on(IPC.recordStopRequested, listener)
      return () => ipcRenderer.removeListener(IPC.recordStopRequested, listener)
    },
    onProgress: (cb) => {
      const listener = (_e: unknown, id: string, ratio: number) => cb(id, ratio)
      ipcRenderer.on(IPC.recordProgress, listener)
      return () => ipcRenderer.removeListener(IPC.recordProgress, listener)
    }
  },
  analysis: {
    beats: (path) => ipcRenderer.invoke(IPC.analysisBeats, path),
    syncAngles: (paths) => ipcRenderer.invoke(IPC.analysisSyncAngles, paths)
  },
  tracking: {
    frame: (path, sec) => ipcRenderer.invoke(IPC.trackingFrame, path, sec),
    start: (path, req) => ipcRenderer.invoke(IPC.trackingStart, path, req),
    cancel: (id) => ipcRenderer.invoke(IPC.trackingCancel, id),
    onEvent: (cb) => {
      const listener = (_e: unknown, ev: TrackingEvent) => cb(ev)
      ipcRenderer.on(IPC.trackingProgress, listener)
      return () => ipcRenderer.removeListener(IPC.trackingProgress, listener)
    }
  },
  stabilize: {
    start: (path, req) => ipcRenderer.invoke(IPC.stabilizeStart, path, req),
    cancel: (id) => ipcRenderer.invoke(IPC.stabilizeCancel, id),
    onEvent: (cb) => {
      const listener = (_e: unknown, ev: StabilizeEvent) => cb(ev)
      ipcRenderer.on(IPC.stabilizeProgress, listener)
      return () => ipcRenderer.removeListener(IPC.stabilizeProgress, listener)
    }
  },
  library: {
    soundPath: (id) => ipcRenderer.invoke(IPC.librarySoundPath, id),
    sfxCatalog: () => ipcRenderer.invoke(IPC.librarySfxCatalog),
    sfxPath: (id, purpose) => ipcRenderer.invoke(IPC.librarySfxPath, id, purpose),
    stickerPath: (id) => ipcRenderer.invoke(IPC.libraryStickerPath, id),
    storeSticker: (id, png) => ipcRenderer.invoke(IPC.libraryStoreSticker, id, png),
    listPacks: (kind) => ipcRenderer.invoke(IPC.libraryListPacks, kind),
    importPack: (kind) => ipcRenderer.invoke(IPC.libraryImportPack, kind),
    removePack: (kind, name) => ipcRenderer.invoke(IPC.libraryRemovePack, kind, name),
    removePackFile: (kind, pack, file) => ipcRenderer.invoke(IPC.libraryRemovePackFile, kind, pack, file),
    renamePackFile: (kind, pack, file, name) => ipcRenderer.invoke(IPC.libraryRenamePackFile, kind, pack, file, name),
    readLut: (id) => ipcRenderer.invoke(IPC.libraryReadLut, id)
  },
  menu: {
    onCommand: (cb) => {
      const listener = (_e: unknown, cmd: MenuCommand) => cb(cmd)
      ipcRenderer.on(IPC.menuCommand, listener)
      return () => ipcRenderer.removeListener(IPC.menuCommand, listener)
    }
  },
  text: {
    listFonts: () => ipcRenderer.invoke(IPC.textListFonts),
    importFont: () => ipcRenderer.invoke(IPC.textImportFont),
    listUserFonts: () => ipcRenderer.invoke(IPC.textUserFonts),
    readUserFont: (file) => ipcRenderer.invoke(IPC.textReadUserFont, file),
    listTemplates: () => ipcRenderer.invoke(IPC.textTemplatesList),
    saveTemplate: (t) => ipcRenderer.invoke(IPC.textTemplatesSave, t),
    deleteTemplate: (id) => ipcRenderer.invoke(IPC.textTemplatesDelete, id),
    openSubtitleFile: () => ipcRenderer.invoke(IPC.subtitlesOpen),
    saveSubtitleFile: (content, name, format) => ipcRenderer.invoke(IPC.subtitlesSave, content, name, format),
    writeCaptionSidecar: (videoPath, format, content) => ipcRenderer.invoke(IPC.subtitlesWriteSidecar, videoPath, format, content),
    listStyles: () => ipcRenderer.invoke(IPC.textStylesList),
    saveStyle: (s) => ipcRenderer.invoke(IPC.textStylesSave, s),
    deleteStyle: (id) => ipcRenderer.invoke(IPC.textStylesDelete, id)
  },
  editTemplates: {
    list: () => ipcRenderer.invoke(IPC.editTemplatesList),
    save: (t) => ipcRenderer.invoke(IPC.editTemplatesSave, t),
    rename: (id, name) => ipcRenderer.invoke(IPC.editTemplatesRename, id, name),
    delete: (id) => ipcRenderer.invoke(IPC.editTemplatesDelete, id),
    reveal: () => ipcRenderer.invoke(IPC.editTemplatesReveal),
    exportPack: (id) => ipcRenderer.invoke(IPC.editTemplatesExport, id),
    importPacks: () => ipcRenderer.invoke(IPC.editTemplatesImport)
  },
  presetsFile: {
    save: (json, name) => ipcRenderer.invoke(IPC.presetsFileSave, json, name),
    open: () => ipcRenderer.invoke(IPC.presetsFileOpen)
  },
  colorPresets: {
    list: () => ipcRenderer.invoke(IPC.colorPresetsList),
    save: (p) => ipcRenderer.invoke(IPC.colorPresetsSave, p),
    rename: (id, name) => ipcRenderer.invoke(IPC.colorPresetsRename, id, name),
    delete: (id) => ipcRenderer.invoke(IPC.colorPresetsDelete, id)
  },
  userLibrary: {
    get: () => ipcRenderer.invoke(IPC.userLibraryGet),
    set: (lib) => ipcRenderer.invoke(IPC.userLibrarySet, lib),
    pickLogos: () => ipcRenderer.invoke(IPC.userLibraryPickLogos)
  },
  ai: {
    status: () => ipcRenderer.invoke(AI_IPC.status),
    voices: () => ipcRenderer.invoke(AI_IPC.voices),
    deleteModel: (id) => ipcRenderer.invoke(AI_IPC.deleteModel, id),
    startJob: (spec, label) => ipcRenderer.invoke(AI_IPC.startJob, spec, label),
    cancelJob: (id) => ipcRenderer.invoke(AI_IPC.cancelJob, id),
    listJobs: () => ipcRenderer.invoke(AI_IPC.listJobs),
    onJob: (cb) => {
      const listener = (_e: unknown, job: AiJob) => cb(job)
      ipcRenderer.on(AI_IPC.job, listener)
      return () => ipcRenderer.removeListener(AI_IPC.job, listener)
    },
    revealModels: () => ipcRenderer.invoke(AI_IPC.revealModels),
    verifyModel: (id) => ipcRenderer.invoke(AI_IPC.verifyModel, id),
    importModel: (id) => ipcRenderer.invoke(AI_IPC.importModel, id)
  },
  smartCut: {
    levels: (path) => ipcRenderer.invoke(SMART_CUT_IPC.levels, path),
    scenes: (req) => ipcRenderer.invoke(SMART_CUT_IPC.scenes, req),
    cancelScenes: (id) => ipcRenderer.invoke(SMART_CUT_IPC.cancelScenes, id),
    onSceneProgress: (cb) => {
      const listener = (_e: unknown, p: SceneProgress) => cb(p)
      ipcRenderer.on(SMART_CUT_IPC.sceneProgress, listener)
      return () => ipcRenderer.removeListener(SMART_CUT_IPC.sceneProgress, listener)
    }
  },
  projectTools: {
    writeCover: (id, jpeg) => ipcRenderer.invoke(PROJECT_TOOLS_IPC.writeCover, id, jpeg),
    saveCoverImage: (bytes, name, ext) => ipcRenderer.invoke(PROJECT_TOOLS_IPC.saveCoverImage, bytes, name, ext),
    versions: (id) => ipcRenderer.invoke(PROJECT_TOOLS_IPC.versions, id),
    restoreVersion: (id, versionId) => ipcRenderer.invoke(PROJECT_TOOLS_IPC.restoreVersion, id, versionId),
    setVersionPolicy: (p) => ipcRenderer.invoke(PROJECT_TOOLS_IPC.setVersionPolicy, p),
    location: () => ipcRenderer.invoke(PROJECT_TOOLS_IPC.location),
    chooseLocation: () => ipcRenderer.invoke(PROJECT_TOOLS_IPC.chooseLocation),
    resetLocation: () => ipcRenderer.invoke(PROJECT_TOOLS_IPC.resetLocation),
    openMediaFolder: () => ipcRenderer.invoke(PROJECT_TOOLS_IPC.openMediaFolder),
    expandFolders: (paths) => ipcRenderer.invoke(PROJECT_TOOLS_IPC.expandFolders, paths),
    copyIntoProject: (paths, id, name) => ipcRenderer.invoke(PROJECT_TOOLS_IPC.copyIntoProject, paths, id, name),
    setZoom: (f) => {
      if (Number.isFinite(f)) webFrame.setZoomFactor(Math.min(1.5, Math.max(0.8, f)))
    },
    getZoom: () => webFrame.getZoomFactor()
  },
  appSettings: {
    get: () => ipcRenderer.invoke(APP_SETTINGS_IPC.get),
    setHardwareDecoding: (on) => ipcRenderer.invoke(APP_SETTINGS_IPC.setHardwareDecoding, on),
    chooseProxyFolder: () => ipcRenderer.invoke(APP_SETTINGS_IPC.chooseProxyFolder),
    resetProxyFolder: () => ipcRenderer.invoke(APP_SETTINGS_IPC.resetProxyFolder),
    setTheme: (source) => ipcRenderer.invoke(APP_SETTINGS_IPC.setTheme, source),
    relaunch: () => ipcRenderer.invoke(APP_SETTINGS_IPC.relaunch),
    reset: () => ipcRenderer.invoke(APP_SETTINGS_IPC.reset)
  },
  renderCache: {
    start: (req) => ipcRenderer.invoke(RENDER_CACHE_IPC.start, req),
    cancel: (id) => ipcRenderer.invoke(RENDER_CACHE_IPC.cancel, id),
    lookup: (keys) => ipcRenderer.invoke(RENDER_CACHE_IPC.lookup, keys),
    status: () => ipcRenderer.invoke(RENDER_CACHE_IPC.status),
    onEvent: (cb) => {
      const listener = (_e: unknown, ev: RenderCacheEvent) => cb(ev)
      ipcRenderer.on(RENDER_CACHE_IPC.event, listener)
      return () => ipcRenderer.removeListener(RENDER_CACHE_IPC.event, listener)
    },
    worker: {
      init: (id) => ipcRenderer.invoke(RENDER_CACHE_IPC.workerInit, id),
      begin: (id, key, frames, size) => ipcRenderer.invoke(RENDER_CACHE_IPC.workerBegin, id, key, frames, size),
      frame: (id, data) => ipcRenderer.invoke(RENDER_CACHE_IPC.workerFrame, id, data),
      end: (id) => ipcRenderer.invoke(RENDER_CACHE_IPC.workerEnd, id),
      done: (id) => ipcRenderer.invoke(RENDER_CACHE_IPC.workerDone, id),
      fail: (id, msg) => ipcRenderer.invoke(RENDER_CACHE_IPC.workerFail, id, msg)
    }
  }
}

contextBridge.exposeInMainWorld('creatorland', api)
