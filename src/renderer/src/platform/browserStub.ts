/**
 * The CreatorLandApi used when the UI runs without the Electron preload (plain
 * browser dev): desktop-only features fail with a clear message. The iOS app
 * (mobile/) spreads it and overrides what it implements natively.
 */
import type { CreatorLandApi } from '@shared/ipc'
import { mediaUrl } from '@shared/mediaFormats'
import { emptyUserLibrary } from '@core/library/userLibrary'

const NEEDS_DESKTOP = { ok: false as const, error: 'This feature needs the desktop app' }
const unavailable = () => Promise.reject(new Error('This feature needs the desktop app'))

const WEB_APP_SETTINGS = { hardwareDecoding: true, hardwareDecodingActive: true, proxyFolder: '', proxyFolderCustom: false, proxyFolderUnavailable: false }

export const browserStub: CreatorLandApi = {
  app: {
    getInfo: unavailable,
    nativeEdit: async () => undefined,
    copyText: async (text) => navigator.clipboard.writeText(text).then(() => true, () => false),
    setDocumentEdited: async () => undefined,
    forceClose: async () => window.close(),
    setMenuState: async () => undefined,
    takeOpenFiles: async () => [],
    onOpenFilesPending: () => () => undefined
  },
  project: {
    list: async () => ({ ok: true, value: [] }),
    listTemplates: async () => ({ ok: true, value: [] }),
    folders: async () => NEEDS_DESKTOP,
    open: async () => NEEDS_DESKTOP,
    save: async () => NEEDS_DESKTOP,
    saveAs: async () => NEEDS_DESKTOP,
    rename: async () => NEEDS_DESKTOP,
    duplicate: async () => NEEDS_DESKTOP,
    delete: async () => NEEDS_DESKTOP,
    reveal: async () => NEEDS_DESKTOP,
    revealFolder: async () => NEEDS_DESKTOP,
    saveTemplate: async () => NEEDS_DESKTOP,
    fromTemplate: async () => NEEDS_DESKTOP,
    package: async () => NEEDS_DESKTOP,
    onPackageProgress: () => () => undefined,
    autosave: async () => ({ ok: true, value: undefined }),
    clearAutosave: async () => ({ ok: true, value: undefined }),
    recoverable: async () => ({ ok: true, value: [] }),
    recover: async () => NEEDS_DESKTOP
  },
  dialog: { openMediaFiles: unavailable },
  media: {
    register: async () => [],
    probe: async () => ({ ok: false, error: 'This feature needs the desktop app' }),
    encodeSequence: async () => ({ ok: false, error: 'This feature needs the desktop app' }),
    urlFor: mediaUrl,
    pathForFile: () => '',
    poster: unavailable,
    thumbnails: unavailable,
    waveform: unavailable,
    startJob: async () => ({ ok: false, error: 'This feature needs the desktop app' }),
    cancelJob: async () => false,
    onJob: () => () => undefined,
    checkFiles: async (files) => files.map(() => 'missing' as const),
    relinkFile: async () => null,
    relinkSearch: async () => [],
    reveal: async () => undefined,
    cacheStats: async () => [],
    clearCache: async () => ({ ok: false, error: 'This feature needs the desktop app' })
  },
  audio: {
    pcmInfo: async () => ({ ok: false, error: 'This feature needs the desktop app' }),
    pcmRead: unavailable,
    analyze: async () => ({ ok: false, error: 'This feature needs the desktop app' }),
    speech: async () => ({ ok: false, error: 'This feature needs the desktop app' }),
    saveRecording: async () => ({ ok: false, error: 'This feature needs the desktop app' }),
    micAccess: async () => 'unknown' as const,
    extract: async () => ({ ok: false, error: 'This feature needs the desktop app' })
  },
  export: {
    capabilities: async () => ({ platform: 'browser', arch: '', encoders: [], hardware: [] }),
    chooseOutput: unavailable,
    start: async () => ({ ok: false, error: 'This feature needs the desktop app' }),
    startBatch: async () => ({ ok: false, error: 'This feature needs the desktop app' }),
    cancel: async () => false,
    list: async () => ({ jobs: [], history: [] }),
    clearHistory: async () => undefined,
    reveal: async () => undefined,
    open: async () => undefined,
    onUpdate: () => () => undefined,
    worker: { init: unavailable, audio: unavailable, begin: unavailable, frame: unavailable, finish: unavailable, fail: unavailable, overlay: unavailable, direct: unavailable, hlgProbe: unavailable, renderBegin: unavailable, renderFrame: unavailable, renderEnd: unavailable, renderReuse: unavailable, frameSegment: unavailable, encodedBegin: unavailable, encodedChunk: unavailable, encodedAbort: unavailable, note: unavailable }
  },
  record: { sources: async () => NEEDS_DESKTOP, selectSource: async () => false, access: async () => 'unknown', begin: async () => NEEDS_DESKTOP, chunk: async () => NEEDS_DESKTOP, finish: async () => NEEDS_DESKTOP, cancel: async () => undefined, startSession: async () => ({ hidden: false, shortcut: false }), endSession: async () => undefined, onStopRequested: () => () => undefined, onProgress: () => () => undefined },
  analysis: { beats: async () => NEEDS_DESKTOP, syncAngles: async () => NEEDS_DESKTOP },
  tracking: { frame: async () => NEEDS_DESKTOP, start: async () => NEEDS_DESKTOP, cancel: async () => undefined, onEvent: () => () => undefined },
  stabilize: { start: async () => NEEDS_DESKTOP, cancel: async () => undefined, onEvent: () => () => undefined },
  menu: { onCommand: () => () => undefined },
  text: {
    listFonts: async () => [],
    importFont: async () => ({ ok: false, error: 'This feature needs the desktop app' }),
    listUserFonts: async () => [],
    readUserFont: async () => ({ ok: false, error: 'This feature needs the desktop app' }),
    listTemplates: async () => [],
    saveTemplate: async () => ({ ok: false, error: 'This feature needs the desktop app' }),
    deleteTemplate: async () => false,
    openSubtitleFile: async () => ({ ok: false, error: 'This feature needs the desktop app' }),
    saveSubtitleFile: async () => ({ ok: false, error: 'This feature needs the desktop app' }),
    writeCaptionSidecar: async () => ({ ok: false, error: 'This feature needs the desktop app' }),
    listStyles: async () => [],
    saveStyle: async () => ({ ok: false, error: 'This feature needs the desktop app' }),
    deleteStyle: async () => false
  },
  editTemplates: {
    list: async () => ({ ok: true, value: [] }),
    save: async () => NEEDS_DESKTOP,
    rename: async () => NEEDS_DESKTOP,
    delete: async () => false,
    reveal: async () => undefined,
    exportPack: async () => NEEDS_DESKTOP,
    importPacks: async () => NEEDS_DESKTOP
  },
  presetsFile: {
    save: async () => NEEDS_DESKTOP,
    open: async () => NEEDS_DESKTOP
  },
  colorPresets: {
    list: async () => [],
    save: async () => NEEDS_DESKTOP,
    rename: async () => NEEDS_DESKTOP,
    delete: async () => false
  },
  userLibrary: {
    get: async () => emptyUserLibrary(),
    set: async (lib) => ({ ok: true, value: lib }),
    pickLogos: async () => []
  },
  ai: {
    status: unavailable,
    voices: async () => [],
    deleteModel: async () => ({ ok: false, error: 'This feature needs the desktop app' }),
    startJob: async () => ({ ok: false, error: 'This feature needs the desktop app' }),
    cancelJob: async () => false,
    listJobs: async () => [],
    onJob: () => () => undefined,
    revealModels: async () => undefined,
    verifyModel: async () => ({ ok: false, error: 'This feature needs the desktop app' }),
    importModel: async () => ({ ok: false, error: 'This feature needs the desktop app' })
  },
  smartCut: {
    levels: async () => NEEDS_DESKTOP,
    scenes: async () => NEEDS_DESKTOP,
    cancelScenes: async () => false,
    onSceneProgress: () => () => undefined
  },
  projectTools: {
    writeCover: async () => NEEDS_DESKTOP,
    saveCoverImage: async () => NEEDS_DESKTOP,
    versions: async () => ({ ok: true, value: [] }),
    restoreVersion: async () => NEEDS_DESKTOP,
    setVersionPolicy: async () => undefined,
    location: async () => NEEDS_DESKTOP,
    chooseLocation: async () => NEEDS_DESKTOP,
    resetLocation: async () => NEEDS_DESKTOP,
    openMediaFolder: async () => null,
    expandFolders: async () => ({ files: [], skipped: 0 }),
    copyIntoProject: async () => NEEDS_DESKTOP,
    setZoom: () => undefined,
    getZoom: () => 1
  },
  appSettings: {
    get: async () => WEB_APP_SETTINGS,
    setHardwareDecoding: async () => WEB_APP_SETTINGS,
    chooseProxyFolder: async () => null,
    resetProxyFolder: async () => WEB_APP_SETTINGS,
    setTheme: async () => undefined,
    relaunch: async () => undefined,
    reset: async () => WEB_APP_SETTINGS
  },
  renderCache: {
    start: async () => ({ ok: false, error: 'This feature needs the desktop app' }),
    cancel: async () => false,
    lookup: async () => ({}),
    status: async () => ({ job: null, preview: { bytes: 0, files: 0, capBytes: 0 }, export: { bytes: 0, files: 0, capBytes: 0 } }),
    onEvent: () => () => undefined,
    worker: { init: unavailable, begin: unavailable, frame: unavailable, end: unavailable, done: unavailable, fail: unavailable }
  },
  library: {
    soundPath: async () => ({ ok: false, error: 'This feature needs the desktop app' }),
    sfxCatalog: async () => ({ version: 0, license: '', categories: [], sources: {}, sounds: [] }),
    sfxPath: async () => ({ ok: false, error: 'This feature needs the desktop app' }),
    stickerPath: async () => null,
    storeSticker: async () => ({ ok: false, error: 'This feature needs the desktop app' }),
    listPacks: async () => [],
    importPack: async () => null,
    removePack: async () => false,
    removePackFile: async () => false,
    renamePackFile: async () => ({ ok: false, error: 'This feature needs the desktop app' }),
    readLut: async () => ({ ok: false, error: 'This feature needs the desktop app' })
  }
}
