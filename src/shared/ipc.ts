/**
 * The typed IPC contract between main and renderer.
 *
 * The renderer NEVER gets Node, fs or shell access. It only sees
 * `window.creatorland` (type `CreatorLandApi`), exposed by the preload via
 * contextBridge. Every method maps to one `ipcMain.handle` channel in main,
 * which validates its arguments.
 *
 * To add a capability (e.g. project save, export):
 *  1. add the channel name to IPC and the method to CreatorLandApi here,
 *  2. implement the handler in src/main/ipc/<module>.ts and register it,
 *  3. expose it in src/preload/index.ts.
 */
import type { ProjectToolsApi } from './projectTools'
import type { AppSettingsApi } from './appSettings'
import type { BeatAnalysis, MediaKind, Project, StabilizeAnalysis, TrackSample } from '../core/model/types'
import type { GraphicTemplate } from '../core/text/templates'
import type { SavedTextStyle } from '../core/text/textLook'
import type { EditTemplate } from '../core/templates/editTemplates'
import type { ColorPreset } from '../core/effects/colorPresets'
import type { UserLibrary } from '../core/library/userLibrary'
import type { ExportCapabilities, ExportJob, ExportSettings, ExportWorkerInit } from './export'
import type { AiApi } from './ai'
import type { SmartCutApi } from './smartCut'
import type { RenderCacheApi } from './renderCache'
import type { SfxCatalog } from './sfx'
import type { MenuState } from './menuState'

export const IPC = {
  appGetInfo: 'app:getInfo',
  appNativeEdit: 'app:nativeEdit',
  appCopyText: 'app:copyText',
  appSetTitle: 'app:setDocumentEdited',
  /** Project files macOS asked us to open (Finder double-click, Dock drop) waiting for the renderer. */
  appTakeOpenFiles: 'app:takeOpenFiles',
  /** main -> renderer: a project file is waiting; call takeOpenFiles. */
  appOpenFilesPending: 'app:openFilesPending',
  dialogOpenMedia: 'dialog:openMedia',
  mediaRegister: 'media:register',
  mediaProbe: 'media:probe',
  mediaEncodeSequence: 'media:encodeSequence',
  textListFonts: 'text:listFonts',
  textImportFont: 'text:importFont',
  textUserFonts: 'text:userFonts',
  textReadUserFont: 'text:readUserFont',
  textTemplatesList: 'textTemplates:list',
  textTemplatesSave: 'textTemplates:save',
  textTemplatesDelete: 'textTemplates:delete',
  textStylesList: 'textStyles:list',
  textStylesSave: 'textStyles:save',
  textStylesDelete: 'textStyles:delete',
  subtitlesWriteSidecar: 'subtitles:writeSidecar',
  editTemplatesList: 'editTemplates:list',
  editTemplatesSave: 'editTemplates:save',
  editTemplatesRename: 'editTemplates:rename',
  editTemplatesDelete: 'editTemplates:delete',
  editTemplatesReveal: 'editTemplates:reveal',
  editTemplatesExport: 'editTemplates:export',
  editTemplatesImport: 'editTemplates:import',
  presetsFileSave: 'presetsFile:save',
  presetsFileOpen: 'presetsFile:open',
  colorPresetsList: 'colorPresets:list',
  colorPresetsSave: 'colorPresets:save',
  colorPresetsRename: 'colorPresets:rename',
  colorPresetsDelete: 'colorPresets:delete',
  userLibraryGet: 'userLibrary:get',
  userLibrarySet: 'userLibrary:set',
  userLibraryPickLogos: 'userLibrary:pickLogos',
  subtitlesOpen: 'subtitles:open',
  subtitlesSave: 'subtitles:save',
  mediaPoster: 'media:poster',
  mediaThumbnails: 'media:thumbnails',
  mediaWaveform: 'media:waveform',
  mediaStartJob: 'media:startJob',
  mediaCancelJob: 'media:cancelJob',
  mediaCheckFiles: 'media:checkFiles',
  mediaRelinkFile: 'media:relinkFile',
  mediaRelinkSearch: 'media:relinkSearch',
  mediaReveal: 'media:reveal',
  cacheStats: 'cache:stats',
  cacheClear: 'cache:clear',
  projectList: 'project:list',
  projectListTemplates: 'project:listTemplates',
  projectFolders: 'project:folders',
  projectOpen: 'project:open',
  projectSave: 'project:save',
  projectSaveAs: 'project:saveAs',
  projectRename: 'project:rename',
  projectDuplicate: 'project:duplicate',
  projectDelete: 'project:delete',
  projectReveal: 'project:reveal',
  projectRevealFolder: 'project:revealFolder',
  projectSaveTemplate: 'project:saveTemplate',
  projectFromTemplate: 'project:fromTemplate',
  projectPackage: 'project:package',
  projectAutosave: 'project:autosave',
  projectClearAutosave: 'project:clearAutosave',
  projectRecoverable: 'project:recoverable',
  projectRecover: 'project:recover',
  appForceClose: 'app:forceClose',
  /** renderer -> main: shortcuts and toggle states for the native menu (KB-039). */
  appMenuState: 'app:menuState',
  /** main -> renderer: packaging progress */
  projectPackageProgress: 'project:packageProgress',
  /** main -> renderer: media job progress/state */
  mediaJob: 'media:job',
  audioPcmInfo: 'audio:pcmInfo',
  audioPcmRead: 'audio:pcmRead',
  audioAnalyze: 'audio:analyze',
  audioSpeech: 'audio:speech',
  audioSaveRecording: 'audio:saveRecording',
  audioMicAccess: 'audio:micAccess',
  audioExtract: 'audio:extract',
  exportCapabilities: 'export:capabilities',
  exportChooseOutput: 'export:chooseOutput',
  exportStart: 'export:start',
  exportStartBatch: 'export:startBatch',
  exportCancel: 'export:cancel',
  exportList: 'export:list',
  exportClearHistory: 'export:clearHistory',
  exportReveal: 'export:reveal',
  exportOpen: 'export:open',
  /** main -> renderer: export job state/progress */
  exportUpdate: 'export:update',
  exportWorkerInit: 'export:workerInit',
  exportWorkerAudio: 'export:workerAudio',
  exportWorkerBegin: 'export:workerBegin',
  exportWorkerFrame: 'export:workerFrame',
  exportWorkerFinish: 'export:workerFinish',
  exportWorkerFail: 'export:workerFail',
  exportWorkerOverlay: 'export:workerOverlay',
  exportWorkerDirect: 'export:workerDirect',
  exportWorkerHlgProbe: 'export:workerHlgProbe',
  exportWorkerRenderBegin: 'export:workerRenderBegin',
  exportWorkerRenderFrame: 'export:workerRenderFrame',
  exportWorkerRenderEnd: 'export:workerRenderEnd',
  exportWorkerRenderReuse: 'export:workerRenderReuse',
  exportWorkerFrameSegment: 'export:workerFrameSegment',
  exportWorkerEncodedBegin: 'export:workerEncodedBegin',
  exportWorkerEncodedChunk: 'export:workerEncodedChunk',
  exportWorkerEncodedAbort: 'export:workerEncodedAbort',
  exportWorkerNote: 'export:workerNote',
  analysisBeats: 'analysis:beats',
  analysisSyncAngles: 'analysis:syncAngles',
  trackingFrame: 'tracking:frame',
  trackingStart: 'tracking:start',
  trackingCancel: 'tracking:cancel',
  /** main -> renderer: motion tracking progress/result */
  trackingProgress: 'tracking:progress',
  stabilizeStart: 'stabilize:start',
  stabilizeCancel: 'stabilize:cancel',
  /** main -> renderer: stabilization analysis progress/result */
  stabilizeProgress: 'stabilize:progress',
  librarySoundPath: 'library:soundPath',
  librarySfxCatalog: 'library:sfxCatalog',
  librarySfxPath: 'library:sfxPath',
  libraryStickerPath: 'library:stickerPath',
  libraryStoreSticker: 'library:storeSticker',
  libraryListPacks: 'library:listPacks',
  libraryImportPack: 'library:importPack',
  libraryRemovePack: 'library:removePack',
  libraryRemovePackFile: 'library:removePackFile',
  libraryRenamePackFile: 'library:renamePackFile',
  libraryReadLut: 'library:readLut',
  /** main -> renderer: application menu command */
  menuCommand: 'menu:command',
  recordSources: 'record:sources',
  recordSelectSource: 'record:selectSource',
  recordAccess: 'record:access',
  recordBegin: 'record:begin',
  recordChunk: 'record:chunk',
  recordFinish: 'record:finish',
  recordCancel: 'record:cancel',
  recordSessionStart: 'record:sessionStart',
  recordSessionEnd: 'record:sessionEnd',
  recordStopRequested: 'record:stopRequested',
  recordProgress: 'record:progress'
} as const

/** App cache categories (generated files the app can make again). */
export type CacheCategory = 'thumbnails' | 'waveforms' | 'audio' | 'analysis' | 'proxies' | 'converted' | 'export' | 'derived' | 'render'

export interface CacheCategoryStat {
  id: CacheCategory
  label: string
  description: string
  bytes: number
  files: number
}

export interface CacheClearResult {
  freed: number
  /** Categories left alone because a job is using them. */
  skipped: { id: CacheCategory; reason: string }[]
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: string }

export interface AppInfo {
  version: string
  platform: string
  arch: string
  electron: string
  chrome: string
  node: string
  ffmpegPath: string | null
  ffprobePath: string | null
  ffmpegVersion: string | null
  /** Where app data (projects, caches) lives. */
  userDataPath: string
}

/** Editing commands the native menu forwards to the renderer. */
export type MenuCommand =
  | 'undo'
  | 'redo'
  | 'cut'
  | 'copy'
  | 'paste'
  | 'selectAll'
  | 'duplicate'
  | 'split'
  | 'freezeFrame'
  | 'copyAttributes'
  | 'pasteAttributes'
  | 'removeSilences'
  | 'splitScenes'
  | 'toggleLibraryPanel'
  | 'togglePropertiesPanel'
  | 'toggleTimelinePanel'
  | 'resetLayout'
  | 'createCompound'
  | 'breakApartCompound'
  | 'record'
  | 'recordScreen'
  | 'recordCamera'
  | 'delete'
  | 'save'
  | 'saveAs'
  | 'saveTemplate'
  | 'packageProject'
  | 'home'
  | 'newProject'
  | 'openProject'
  | 'import'
  | 'export'
  | 'exportReels'
  | 'exportTiktok'
  | 'settings'
  | 'importFolder'
  | 'projectVersions'
  | 'editCover'
  | 'uiZoomIn'
  | 'uiZoomOut'
  | 'uiZoomReset'
  | 'shortcutsDialog'
  | 'gettingStarted'
  | 'historyPanel'
  | 'delete'
  | 'rippleDelete'
  | 'deselect'
  | 'splitAll'
  | 'deleteLeft'
  | 'deleteRight'
  | 'insertAtPlayhead'
  | 'separateAudio'
  | 'reverseClip'
  | 'showSpeed'
  | 'showCurveSpeed'
  | 'toggleEnabled'
  | 'group'
  | 'ungroup'
  | 'toggleLink'
  | 'renameClip'
  | 'bringForward'
  | 'bringToFront'
  | 'sendBackward'
  | 'sendToBack'
  | 'toggleMainTrack'
  | 'resetAllProperties'
  | 'volumeUp'
  | 'volumeDown'
  | 'toggleSnapping'
  | 'toggleRipple'
  | 'toggleMagnet'
  | 'toggleLinkage'
  | 'zoomIn'
  | 'zoomOut'
  | 'zoomToFit'
  | 'addMarker'
  | 'addMarkerNextColor'
  | 'nextMarker'
  | 'prevMarker'
  | 'markIn'
  | 'markOut'
  | 'clearRange'
  | 'playPause'
  | 'frameBack'
  | 'frameForward'
  | 'jumpStart'
  | 'jumpEnd'
  | 'goToTime'
  | 'playRange'
  | 'toggleLoop'
  | 'fullscreenPreview'
  | 'snapshotFrame'
  | 'previewZoomIn'
  | 'previewZoomOut'
  | 'previewZoomFit'
  | 'toggleRulers'
  | 'toggleGuides'
  | 'toggleSafeZones'
  | 'toggleScopes'
  | 'toggleFpsMeter'
  | 'focusNextPanel'
  | 'prevEdit'
  | 'nextEdit'

export type NativeEditCommand = 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll' | 'delete'

/** ffprobe-derived description of a media file. Times in µs. */
export interface MediaProbe {
  path: string
  kind: MediaKind
  fileSize: number
  fileMtimeMs: number
  duration: number
  width?: number
  height?: number
  fps?: number
  hasVideo: boolean
  hasAudio: boolean
  videoCodec?: string
  audioCodec?: string
  sampleRate?: number
  channels?: number
  rotation?: number
  /** EXIF orientation of a still (PH-026, 2..8; absent = upright). `rotation` holds its 90° steps. */
  orientation?: number
  /** Live Photo: the movie next to this still (same name, .MOV), PH-023. */
  livePhotoMotion?: string
  /** Container/format name as reported by ffprobe. */
  format?: string
  /** Non-fatal issues, e.g. "HEIC needs conversion for preview". */
  warnings: string[]
  /** Set when the file was converted during import (HEIC → PNG). */
  convertedPath?: string
  /** Set when the file needs a background conversion job before it can be previewed. */
  conversionNote?: string
}

/** 'reverse': a reversed copy of a video for smooth live preview of reversed clips (main/media/reverse.ts). */
/** 'derived': noise-reduced / motion-interpolated render of a span (core/media/derivedVideo.ts). */
export type MediaJobKind = 'proxy' | 'convert' | 'reverse' | 'derived'

/** What a 'derived' job renders, and (when done) the source time of the file's time 0. */
export interface DerivedJobSpec {
  denoise?: 'low' | 'medium' | 'high'
  flowFps?: number
  /** Deflicker window level (VE-030). */
  deflicker?: 'low' | 'medium' | 'high'
  startUs: number
  endUs: number
  /** Set by main when the job is done: source time (µs) of the output's first frame. */
  fileStartUs?: number
}

export interface MediaJob {
  id: string
  kind: MediaJobKind
  /** Original media path. */
  path: string
  /** Where the result will be (in the app cache). */
  outputPath: string
  state: 'queued' | 'running' | 'done' | 'failed' | 'cancelled'
  /** 0..1 */
  progress: number
  error?: string
  /** 'derived' jobs: the render settings. */
  derived?: DerivedJobSpec
  /** Proxy made of key frames only (PF-017): every frame decodes on its own, so seeks are instant. */
  intra?: boolean
}

export interface ThumbnailStripResult {
  /** Actual spacing; may be larger than requested for long media (max ~600 frames). */
  intervalSec: number
  /** urls[i] is a clmedia:// image of the frame at source time i * intervalSec. */
  urls: string[]
}

export interface WaveformResult {
  peaksPerSecond: number
  /** Max absolute amplitude per bucket of the mono mix, 0..1. */
  peaks: number[]
}

export interface ProjectListing {
  path: string
  id: string
  name: string
  updatedAt: string
  createdAt: string
  /** µs */
  duration: number
  width: number
  height: number
  aspectPreset: string
  mediaCount: number
  clipCount: number
  coverMediaPath?: string
  /** clmedia:// URL of a cover image, if one could be made. */
  coverUrl?: string
  /** A cover was chosen in the editor (Cover button). */
  hasCover?: boolean
  /** Size of the project file in bytes. */
  fileSize?: number
  /** False for recent projects stored elsewhere. */
  inProjectsFolder: boolean
}

export interface OpenedProject {
  project: Project
  /** null for an unsaved project (template instance, recovered unsaved work). */
  path: string | null
  /** Media whose originals were not found (flagged `missing`). */
  missing: number
  /** Media found again next to the project after it was moved. */
  relinked: number
}

export interface RecoverySnapshot {
  projectId: string
  name: string
  savedAt: string
  projectPath: string | null
  newerThanFile: boolean
  /** The newest snapshot was damaged; this one is a few seconds older. */
  fromPrevious?: boolean
}

export interface PackageResult {
  dir: string
  projectPath: string
  copied: number
  /** Names of media that were missing and could not be copied. */
  skipped: string[]
}

export interface PackageProgress {
  copiedBytes: number
  totalBytes: number
  file: string
}

export type FileCheckStatus = 'ok' | 'missing' | 'changed'

export interface RelinkMatch {
  /** Caller-supplied id (media asset id). */
  id: string
  path: string
}

/** A subtitle file the user picked: base name (no extension), extension (lower case, no dot) and decoded text. */
export interface SubtitleFile {
  ext?: string
  name: string
  content: string
}

/** Decoded audio available for a media file (48 kHz stereo s16le). */
export interface PcmInfo {
  sampleRate: number
  channels: number
  frames: number
}

/** Processing baked into decoded PCM (see main/media/audioPcm.ts). */
export interface PcmProcessing {
  /** Noise reduction strength 0..1; null/undefined = off. */
  denoise?: number | null
  /** Voice enhance amount 0..1 (after denoise); null/undefined = off. */
  enhance?: number | null
  /**
   * Neural speech enhancement (DeepFilterNet 3) strength 0..1, applied first; null/undefined = off.
   * Without the model installed, main uses afftdn at the same strength instead.
   */
  neural?: number | null
  /** Voice changer effect (core/audio/voiceEffects.ts), applied last; null/undefined = off. */
  voice?: { preset: string; pitch: number; timbre: number; intensity: number } | null
  /**
   * AU-020 vocal isolation ('vocals') / removal ('music') with Spleeter, applied first; null/undefined = off.
   * Without the model installed, main serves the full mix instead.
   */
  stem?: 'vocals' | 'music' | null
}

export interface LoudnessResult {
  /** Integrated loudness (LUFS), null for silence. */
  lufs: number | null
  /** True peak (dBTP). */
  truePeakDb: number
}

export type MicAccess = 'granted' | 'denied' | 'restricted' | 'not-determined' | 'unknown'

/** Screen / camera recording (MI-023 / MI-024, main/media/capture.ts). */
export type CaptureKind = 'screen' | 'camera' | 'audio'
/** Stops a running recording from any app. */
export const RECORD_STOP_ACCELERATOR = 'CommandOrControl+Alt+R'
export interface RecordSessionInfo {
  /** The CreatorLand window was hidden for the recording. */
  hidden: boolean
  /** RECORD_STOP_ACCELERATOR works (another app may own it). */
  shortcut: boolean
}
export interface CaptureSource {
  id: string
  name: string
  kind: 'screen' | 'window'
  /** PNG data URL ('' when unavailable). */
  thumbnail: string
}
/** Audio-sync result for one camera angle relative to the first: A time = this time + offsetSec. */
export interface AngleSyncResult {
  offsetSec: number
  /** > ~1.5 = confident; lower means the audio did not clearly match. */
  confidence: number
}

export interface TrackingRequest {
  /** Source time range to analyse (s) and the time the region was drawn at. */
  fromSec: number
  toSec: number
  pickSec: number
  /**
   * Fractions of the displayed frame: centre x/y and size w/h. In 'player'
   * mode w/h may be 0: the player is found around the clicked point.
   */
  region: { x: number; y: number; w: number; h: number }
  /** Displayed media size (rotation applied) and frame rate. */
  width: number
  height: number
  fps: number
  /**
   * 'region' (default) = template tracker for any object; 'player' = person
   * tracker for the follow-cam; 'ball' = tennis ball over the whole range
   * (no pick needed: region and pickSec are ignored).
   */
  mode?: 'region' | 'player' | 'ball'
  /** Only track from the pick time onward (re-picking the player part-way through). */
  forwardOnly?: boolean
}

export interface TrackingEvent {
  id: string
  state: 'running' | 'done' | 'error' | 'cancelled'
  progress: number
  /** Latest sample while running; every sample when done. */
  samples: TrackSample[]
  /** Player mode: the player's box at the pick time (fractions), once found. */
  region?: { x: number; y: number; w: number; h: number }
  error?: string
}

export interface StabilizeRequest {
  /** Source time range to analyse (s). */
  fromSec: number
  toSec: number
  /** Displayed media size (rotation applied) and frame rate. */
  width: number
  height: number
  fps: number
}

export interface StabilizeEvent {
  id: string
  state: 'running' | 'done' | 'error' | 'cancelled'
  progress: number
  /** Set when done. */
  analysis?: StabilizeAnalysis
  /** True when the result came from the analysis cache. */
  cached?: boolean
  error?: string
}

export interface CreatorLandApi {
  app: {
    getInfo(): Promise<AppInfo>
    /** Run a native edit command on the focused text field (used when an input has focus). */
    nativeEdit(cmd: NativeEditCommand): Promise<void>
    /** Put plain text on the system clipboard (e.g. the chapter list, EX-025). */
    copyText(text: string): Promise<boolean>
    /** Tell macOS whether the document has unsaved changes (dot in the close button). */
    setDocumentEdited(edited: boolean): Promise<void>
    /** Close the window without asking again (after the renderer handled unsaved changes). */
    forceClose(): Promise<void>
    /** Native menu accelerators, key hints and checkmarks (KB-039; see shared/menuState.ts). */
    setMenuState(state: MenuState): Promise<void>
    /** Take (and clear) the project files the OS asked CreatorLand to open, oldest first. */
    takeOpenFiles(): Promise<string[]>
    /** Called when the OS hands over another project file (then call takeOpenFiles). */
    onOpenFilesPending(cb: () => void): () => void
  }
  project: {
    /** Projects in ~/Movies/CreatorLand/Projects plus recent ones elsewhere, newest first. */
    list(): Promise<Result<ProjectListing[]>>
    listTemplates(): Promise<Result<ProjectListing[]>>
    folders(): Promise<Result<{ projects: string; templates: string }>>
    /** Open a listed/known project, or show the open dialog when `path` is omitted (value null = cancelled). */
    open(path?: string): Promise<Result<OpenedProject | null>>
    /** Save to `path`, or to a new file in the projects folder when null. Returns the path. Clears the autosave. */
    save(project: Project, path: string | null): Promise<Result<string>>
    /** Save dialog. Value null = cancelled. */
    saveAs(project: Project): Promise<Result<string | null>>
    rename(path: string, name: string): Promise<Result<string>>
    duplicate(path: string): Promise<Result<string>>
    /** Moves the file to the Trash. */
    delete(path: string): Promise<Result<void>>
    reveal(path: string): Promise<Result<void>>
    /** Open the projects folder in Finder. */
    revealFolder(): Promise<Result<void>>
    saveTemplate(project: Project, name: string): Promise<Result<string>>
    /** New unsaved project from a template. */
    fromTemplate(path: string): Promise<Result<OpenedProject>>
    /** Folder dialog, then copy project + media there. Value null = cancelled. */
    package(project: Project): Promise<Result<PackageResult | null>>
    onPackageProgress(cb: (p: PackageProgress) => void): () => void
    /** Crash-recovery snapshot of unsaved work. */
    autosave(project: Project, path: string | null): Promise<Result<void>>
    clearAutosave(projectId: string): Promise<Result<void>>
    recoverable(): Promise<Result<RecoverySnapshot[]>>
    recover(projectId: string): Promise<Result<OpenedProject>>
  }
  dialog: {
    /** Native multi-select file picker filtered to supported media. Returns absolute paths (already registered). */
    openMediaFiles(): Promise<string[]>
  }
  media: {
    /**
     * Grant the renderer read access to files the USER chose (drag & drop,
     * project load). Main validates each path (absolute, regular file,
     * supported extension). Returns the accepted paths.
     */
    register(paths: string[]): Promise<string[]>
    probe(path: string): Promise<Result<MediaProbe>>
    /** Encode registered numbered stills (one run) into a video at `fps` (PH-023); returns its path, registered. */
    encodeSequence(paths: string[], fps: number): Promise<Result<string>>
    /** URL usable in <video>/<img>/<audio>/fetch for a registered path. */
    urlFor(path: string): string
    /** Absolute path of a File from a drop event. */
    pathForFile(file: File): string
    /** Small cover image for library cards (video frame or downscaled image). */
    poster(path: string, opts?: { height?: number; decodePath?: string }): Promise<string>
    /** Timeline thumbnail strip. Rejects on error. */
    thumbnails(path: string, opts: { intervalSec: number; height: number; decodePath?: string }): Promise<ThumbnailStripResult>
    /** Audio peaks (100/s). Rejects on error. */
    waveform(path: string, opts?: { decodePath?: string }): Promise<WaveformResult>
    /** Start (or join) a background proxy/conversion job. */
    startJob(kind: MediaJobKind, path: string, opts?: { videoPlayable?: boolean; derived?: DerivedJobSpec; /** Proxy short side: 540 (default), 720 or 1080 (PF-003). */ proxyHeight?: number; /** All-intra proxy (PF-017). */ intra?: boolean }): Promise<Result<MediaJob>>
    cancelJob(jobId: string): Promise<boolean>
    onJob(cb: (job: MediaJob) => void): () => void
    /** Whether originals still exist unchanged (size compared). Registers the ones found. */
    checkFiles(files: { path: string; fileSize: number }[]): Promise<FileCheckStatus[]>
    /** Let the user pick a replacement for one missing file. Returns the registered path, or null if cancelled. */
    relinkFile(name: string): Promise<string | null>
    /** Let the user pick a folder; searches it (recursively) for the named files. Found paths are registered. */
    relinkSearch(files: { id: string; name: string; fileSize?: number }[]): Promise<RelinkMatch[]>
    /** Show a registered file in Finder. */
    reveal(path: string): Promise<void>
    /** Size of each app cache category (Settings > Storage). */
    cacheStats(): Promise<CacheCategoryStat[]>
    /** Delete the generated files of these cache categories. Never touches user media or projects. */
    clearCache(categories: CacheCategory[]): Promise<Result<CacheClearResult>>
  }
  audio: {
    /** Decode a media file's audio to the PCM cache (once) and describe it. */
    pcmInfo(path: string, proc?: PcmProcessing | null): Promise<Result<PcmInfo>>
    /** Interleaved s16le frames [start, start+count) (fewer at end of file). */
    pcmRead(path: string, start: number, count: number, proc?: PcmProcessing | null): Promise<Uint8Array>
    /** EBU R128 loudness of the source span [fromUs, toUs), as the mix hears it (denoise, upmix). */
    analyze(path: string, fromUs: number, toUs: number, proc?: PcmProcessing | null): Promise<Result<LoudnessResult>>
    /** Speech spans of the whole file (source µs, flat [start, end, ...]), see core/audio/speech.ts. */
    speech(path: string): Promise<Result<number[]>>
    /** Save a microphone recording (MediaRecorder output) as WAV in <projects root>/Recordings. Returns the registered path. */
    saveRecording(bytes: Uint8Array, mimeType: string): Promise<Result<string>>
    /** Ask macOS for microphone access (prompts the first time). Other platforms: 'granted'. */
    micAccess(): Promise<MicAccess>
    /** Save a video's sound as a lossless FLAC in <projects root>/Generated/Audio (MI-025). Returns the registered path. */
    extract(path: string): Promise<Result<string>>
  }
  export: {
    capabilities(): Promise<ExportCapabilities>
    /** Native save dialog; the returned path is the only kind `start` accepts. Null if cancelled. */
    chooseOutput(suggestedName: string, format: ExportSettings['format']): Promise<string | null>
    /** Queue an export of a project snapshot. */
    start(project: unknown, settings: ExportSettings): Promise<Result<ExportJob>>
    /** EX-031: one job per range, named `<chosen name> - <label>` next to the chosen file. */
    startBatch(project: unknown, settings: ExportSettings, items: { start: number; end: number; label: string }[]): Promise<Result<ExportJob[]>>
    cancel(jobId: string): Promise<boolean>
    /** Active/queued jobs and the persisted history (newest first). */
    list(): Promise<{ jobs: ExportJob[]; history: ExportJob[] }>
    clearHistory(): Promise<void>
    /** Show / open an exported file (only files listed in the history). */
    reveal(path: string): Promise<void>
    open(path: string): Promise<void>
    onUpdate(cb: (job: ExportJob) => void): () => void
    /** Used only by the hidden export worker window; main checks the sender. */
    worker: {
      init(jobId: string): Promise<ExportWorkerInit | null>
      /** Interleaved float32 stereo 48 kHz. False = cancelled. */
      audio(jobId: string, data: Uint8Array): Promise<boolean>
      begin(jobId: string, size: { width: number; height: number } | null): Promise<boolean>
      /** One RGBA frame of the size passed to begin. False = cancelled. */
      /** 'restart': the encoder was replaced; begin again and send every frame from the first. */
      frame(jobId: string, data: Uint8Array): Promise<boolean | 'restart'>
      finish(jobId: string): Promise<void | 'restart'>
      fail(jobId: string, message: string): Promise<void>
      /** Direct render: one overlay PNG (index = position in the overlay list). False = cancelled. */
      overlay(jobId: string, index: number, png: Uint8Array): Promise<boolean>
      /**
       * Direct render: FFmpeg renders the whole video from the sources plus the
       * overlay PNGs and finishes the job. 'fallback' = main can't (e.g. HDR
       * source); the worker then renders frames as usual.
       */
      direct(jobId: string, spec: unknown): Promise<'done' | 'cancelled' | { fallback: string }>
      /** Direct render: path of a lossless HLG probe in this source's codec (core/export/hlgProbe.ts), or null when it isn't HLG / can't be probed. */
      hlgProbe(jobId: string, mediaId: string): Promise<string | null>
      /**
       * Direct render: frames the app renders itself (transitions, PiP, effects), one window
       * at a time, in timeline order: renderBegin, renderFrame × frames (RGBA of `size`),
       * renderEnd. `total` = rendered frames in the whole export (progress). False = cancelled.
       */
      renderBegin(jobId: string, index: number, frames: number, total: number, size: { width: number; height: number }, key?: string): Promise<boolean>
      renderFrame(jobId: string, data: Uint8Array): Promise<boolean>
      renderEnd(jobId: string): Promise<'ok' | 'cancelled' | { fallback: string }>
      /**
       * EX-029: window `index` has content key `key` (core/render/renderCache.ts); if a window with
       * that key was rendered by an earlier export it is reused ('reused', nothing to send), else
       * 'miss' (render it with renderBegin; pass the key there so it is kept). False = cancelled.
       */
      renderReuse(jobId: string, index: number, frames: number, total: number, size: { width: number; height: number }, key: string): Promise<'reused' | 'miss' | false>
      /**
       * EX-029, frame-by-frame export: the next `frames` frames (one heavy 2 s segment) have
       * content key `key`. If an earlier export stored them, main feeds them to the encoder
       * itself ('reused': skip them; bit-identical lossless RGBA). Else 'miss': send them with
       * frame() as usual; with `store` main also keeps them losslessly for later exports.
       * False = cancelled.
       */
      frameSegment(jobId: string, key: string, frames: number, store: boolean): Promise<'reused' | 'miss' | 'restart' | false>
      /**
       * GPU export path: the worker encodes with WebCodecs (hardware encoder) and main only
       * muxes. encodedBegin once the first chunk exists, encodedChunk per chunk (Annex B,
       * `frames` = frames it completes), then `finish`. encodedAbort drops the run (the worker
       * then renders frames the usual way). False = cancelled.
       */
      encodedBegin(
        jobId: string,
        info: { codec: 'h264' | 'hevc'; hardware: boolean; width: number; height: number; color: { primaries: number; transfer: number; matrix: number; fullRange: boolean } }
      ): Promise<boolean>
      encodedChunk(jobId: string, data: Uint8Array, frames: number): Promise<boolean>
      encodedAbort(jobId: string): Promise<boolean>
      /** Add a diagnostic note to the job (shown in the export queue). */
      note(jobId: string, note: string): Promise<void>
    }
  }
  record: {
    /** Screens and windows that can be recorded. */
    sources(): Promise<Result<CaptureSource[]>>
    /** The source the next getDisplayMedia call records. */
    selectSource(id: string): Promise<boolean>
    /** macOS privacy status (asks for camera / microphone the first time). */
    access(kind: 'screen' | 'camera' | 'microphone'): Promise<MicAccess>
    /** Start streaming a take to disk; returns its id. */
    begin(kind: CaptureKind): Promise<Result<string>>
    chunk(id: string, bytes: Uint8Array): Promise<Result<true>>
    /**
     * Convert the take to MP4 (audio takes: WAV) in <projects root>/Recordings; returns the registered path.
     * `durationMs` = how long it recorded: a still picture sends no frames, so its last one is held to the end.
     */
    finish(id: string, durationMs: number): Promise<Result<string>>
    cancel(id: string): Promise<void>
    /** Recording begins: keep the display awake, add the menu bar item and (with `hide`) hide the window. */
    startSession(hide: boolean): Promise<RecordSessionInfo>
    endSession(): Promise<void>
    /** Stop was chosen outside the window (menu bar item, global shortcut). */
    onStopRequested(cb: () => void): () => void
    /** Conversion progress (0..1) of a take being finished. */
    onProgress(cb: (id: string, ratio: number) => void): () => void
  }
  analysis: {
    /** Detect tempo and beats of a file's audio (cached). Beat times are source µs. */
    beats(path: string): Promise<Result<BeatAnalysis>>
    /** Offsets of each file relative to the first, from their audio (multi-camera sync). */
    syncAngles(paths: string[]): Promise<Result<AngleSyncResult[]>>
  }
  tracking: {
    /** JPEG data URL of the frame at `sec`, for drawing the region to track. */
    frame(path: string, sec: number): Promise<Result<string>>
    /** Start tracking; progress and the result arrive through onEvent. */
    start(path: string, req: TrackingRequest): Promise<Result<{ id: string }>>
    cancel(id: string): Promise<void>
    onEvent(cb: (e: TrackingEvent) => void): () => void
  }
  stabilize: {
    /** Analyse camera motion of a source span (cached per file and span); progress and the result arrive through onEvent. */
    start(path: string, req: StabilizeRequest): Promise<Result<{ id: string }>>
    cancel(id: string): Promise<void>
    onEvent(cb: (e: StabilizeEvent) => void): () => void
  }
  library: {
    /** Path of a built-in synthesized sound (rendered to WAV in the cache on first use; registered). */
    soundPath(id: string): Promise<Result<string>>
    /** The bundled CC0 sound-effects library (empty catalog if the app was built without it). */
    sfxCatalog(): Promise<SfxCatalog>
    /**
     * Registered path of a bundled sound effect. 'preview' plays it from the app bundle;
     * 'project' copies it into ~/Movies/CreatorLand/Library/Sound Effects first so projects keep working.
     */
    sfxPath(id: string, purpose: 'preview' | 'project'): Promise<Result<string>>
    /** Cached PNG of a built-in sticker (registered), or null if not rendered yet. */
    stickerPath(id: string): Promise<string | null>
    /** Save the renderer-rasterized PNG of a built-in sticker; returns its registered path. */
    storeSticker(id: string, png: Uint8Array): Promise<Result<string>>
    /** User packs (copied into ~/Movies/CreatorLand/Library/<Kind>/<pack>/). File paths are registered. */
    listPacks(kind: LibraryPackKind): Promise<PackInfo[]>
    /** Let the user pick a folder (or files) and copy them in as a pack. Null when cancelled. */
    importPack(kind: LibraryPackKind): Promise<Result<PackInfo> | null>
    removePack(kind: LibraryPackKind, name: string): Promise<boolean>
    /** Delete one file of a pack (CO-011). */
    removePackFile(kind: LibraryPackKind, pack: string, file: string): Promise<boolean>
    /** Rename one file of a pack, keeping its extension; returns the new file name (CO-011). */
    renamePackFile(kind: LibraryPackKind, pack: string, file: string, name: string): Promise<Result<string>>
    /** Text of an imported .cube LUT, by FilterRef id: `user:#<uuid>` (stable, CO-011) or legacy `user:<pack>/<file>`. */
    readLut(id: string): Promise<Result<string>>
  }
  menu: {
    onCommand(cb: (cmd: MenuCommand) => void): () => void
  }
  text: {
    /** Installed font family names (scanned locally, cached) plus the user's imported fonts. */
    listFonts(): Promise<string[]>
    /** TX-006: pick .ttf/.otf files and copy them into Library/Fonts. value null = cancelled. */
    importFont(): Promise<Result<UserFont[] | null>>
    /** Imported fonts (family + file name in Library/Fonts). */
    listUserFonts(): Promise<UserFont[]>
    /** Bytes of an imported font file (for FontFace). */
    readUserFont(file: string): Promise<Result<Uint8Array>>
    /** The user's saved text/graphic templates (stored in the app data folder). */
    listTemplates(): Promise<GraphicTemplate[]>
    saveTemplate(template: GraphicTemplate): Promise<Result<GraphicTemplate>>
    deleteTemplate(id: string): Promise<boolean>
    /** Pick and read a subtitle file (.srt, .vtt, .ass, .ssa, .lrc, .txt). value null = cancelled. */
    openSubtitleFile(): Promise<Result<SubtitleFile | null>>
    /** Save dialog + write captions (format = file extension, default srt). value = written path, null = cancelled. */
    saveSubtitleFile(content: string, suggestedName: string, format?: 'srt' | 'vtt' | 'txt'): Promise<Result<string | null>>
    /** Write captions next to an exported file: `<video path without extension>.<format>`. value = written path. */
    writeCaptionSidecar(videoPath: string, format: 'srt' | 'vtt' | 'txt', content: string): Promise<Result<string>>
    /** The user's saved text / caption styles (stored in the app data folder). */
    listStyles(): Promise<SavedTextStyle[]>
    saveStyle(style: SavedTextStyle): Promise<Result<SavedTextStyle>>
    deleteStyle(id: string): Promise<boolean>
  }
  /**
   * Edit templates: saved edits (intro, outro, a whole edit, an overlay) with
   * placeholder clips, stored as files in ~/Movies/CreatorLand/Templates/Edit Templates.
   * Listing grants read access to each template's sample media (missing files are flagged).
   */
  editTemplates: {
    list(): Promise<Result<EditTemplate[]>>
    save(template: EditTemplate): Promise<Result<EditTemplate>>
    rename(id: string, name: string): Promise<Result<EditTemplate>>
    delete(id: string): Promise<boolean>
    /** Open the templates folder in Finder. */
    reveal(): Promise<void>
    /** TP-023: save dialog, then write the template and copies of its media as one .cltemplatepack file. Value null = cancelled. */
    exportPack(id: string): Promise<Result<{ path: string; files: number; missing: number } | null>>
    /** TP-023: open dialog for .cltemplatepack / .cltemplate files; imports them (media unpacked next to the templates). Value null = cancelled. */
    importPacks(): Promise<Result<{ imported: EditTemplate[]; failed: string[] } | null>>
  }
  /** TP-023: presets and text templates as a JSON file (.clpresets). */
  presetsFile: {
    /** Save dialog, then write `json`. Value = path, null = cancelled. */
    save(json: string, suggestedName: string): Promise<Result<string | null>>
    /** Open dialog; value = the file's text, null = cancelled. */
    open(): Promise<Result<{ name: string; text: string } | null>>
  }
  /** Offline AI tools (captions, text-to-speech, voice changer, cutout, reframe). */
  ai: AiApi
  /** Speech-driven cuts (silences, transcript) and scene detection (shared/smartCut.ts). */
  smartCut: SmartCutApi
  /** Covers, version history, projects folder, folder import, copy media into project, UI zoom (shared/projectTools.ts). */
  projectTools: ProjectToolsApi
  /** Main-process settings: hardware decoding, proxy folder, native theme (shared/appSettings.ts). */
  appSettings: AppSettingsApi
  renderCache: RenderCacheApi
  /** Saved colour presets (Adjust + grade + LUT + filter), stored in the app data folder. */
  colorPresets: {
    list(): Promise<ColorPreset[]>
    save(preset: ColorPreset): Promise<Result<ColorPreset>>
    rename(id: string, name: string): Promise<Result<ColorPreset>>
    delete(id: string): Promise<boolean>
  }
  /**
   * The user's library data (favourites, recents, saved presets, brand kit,
   * default text style): one JSON file in the app data folder, validated on
   * read and write. Brand logo files are registered for reading on get.
   */
  userLibrary: {
    get(): Promise<UserLibrary>
    /** Replace the stored library; returns the validated copy that was saved. */
    set(lib: UserLibrary): Promise<Result<UserLibrary>>
    /** Choose image files for the brand kit (registered for reading). Empty when cancelled. */
    pickLogos(): Promise<string[]>
  }
}

/** Kinds of user content packs. */
export type LibraryPackKind = 'stickers' | 'sounds' | 'luts'

export interface PackInfo {
  name: string
  /** `id`: stable LUT id (`user:#<uuid>`, CO-011); LUT packs only. */
  files: { name: string; path: string; id?: string }[]
}

/** A font the user imported (TX-006). */
export interface UserFont {
  family: string
  file: string
}
