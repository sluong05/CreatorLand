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
import type { MediaKind } from '../core/model/types'
import type { GraphicTemplate } from '../core/text/templates'

export const IPC = {
  appGetInfo: 'app:getInfo',
  appNativeEdit: 'app:nativeEdit',
  appSetTitle: 'app:setDocumentEdited',
  dialogOpenMedia: 'dialog:openMedia',
  mediaRegister: 'media:register',
  mediaProbe: 'media:probe',
  textListFonts: 'text:listFonts',
  textTemplatesList: 'textTemplates:list',
  textTemplatesSave: 'textTemplates:save',
  textTemplatesDelete: 'textTemplates:delete',
  subtitlesOpen: 'subtitles:open',
  subtitlesSave: 'subtitles:save',
  /** main -> renderer: application menu command */
  menuCommand: 'menu:command'
} as const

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
  | 'delete'
  | 'save'
  | 'saveAs'
  | 'newProject'
  | 'openProject'
  | 'import'
  | 'export'
  | 'settings'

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
  /** Container/format name as reported by ffprobe. */
  format?: string
  /** Non-fatal issues, e.g. "HEIC needs conversion for preview". */
  warnings: string[]
}

/** A subtitle file the user picked: base name (no extension) and decoded text. */
export interface SubtitleFile {
  name: string
  content: string
}

export interface CreatorLandApi {
  app: {
    getInfo(): Promise<AppInfo>
    /** Run a native edit command on the focused text field (used when an input has focus). */
    nativeEdit(cmd: NativeEditCommand): Promise<void>
    /** Tell macOS whether the document has unsaved changes (dot in the close button). */
    setDocumentEdited(edited: boolean): Promise<void>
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
    /** URL usable in <video>/<img>/<audio>/fetch for a registered path. */
    urlFor(path: string): string
    /** Absolute path of a File from a drop event. */
    pathForFile(file: File): string
  }
  menu: {
    onCommand(cb: (cmd: MenuCommand) => void): () => void
  }
  text: {
    /** Installed font family names (scanned locally, cached). */
    listFonts(): Promise<string[]>
    /** The user's saved text/graphic templates (stored in the app data folder). */
    listTemplates(): Promise<GraphicTemplate[]>
    saveTemplate(template: GraphicTemplate): Promise<Result<GraphicTemplate>>
    deleteTemplate(id: string): Promise<boolean>
    /** Pick and read an .srt file. value null = cancelled. */
    openSubtitleFile(): Promise<Result<SubtitleFile | null>>
    /** Save dialog + write an .srt. value = written path, null = cancelled. */
    saveSubtitleFile(content: string, suggestedName: string): Promise<Result<string | null>>
  }
}
