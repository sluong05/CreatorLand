/**
 * Preload: the ONLY bridge between the sandboxed renderer and the main
 * process. Exposes a narrow, typed API (`window.creatorland`) — no Node,
 * fs, shell or raw ipcRenderer access leaks to the page.
 */
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { IPC, type CreatorLandApi, type MediaJob, type MenuCommand } from '../shared/ipc'
import { mediaUrl } from '../shared/mediaFormats'

const api: CreatorLandApi = {
  app: {
    getInfo: () => ipcRenderer.invoke(IPC.appGetInfo),
    nativeEdit: (cmd) => ipcRenderer.invoke(IPC.appNativeEdit, cmd),
    setDocumentEdited: (edited) => ipcRenderer.invoke(IPC.appSetTitle, edited)
  },
  dialog: {
    openMediaFiles: () => ipcRenderer.invoke(IPC.dialogOpenMedia)
  },
  media: {
    register: (paths) => ipcRenderer.invoke(IPC.mediaRegister, paths),
    probe: (path) => ipcRenderer.invoke(IPC.mediaProbe, path),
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
    reveal: (path) => ipcRenderer.invoke(IPC.mediaReveal, path)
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
    listTemplates: () => ipcRenderer.invoke(IPC.textTemplatesList),
    saveTemplate: (t) => ipcRenderer.invoke(IPC.textTemplatesSave, t),
    deleteTemplate: (id) => ipcRenderer.invoke(IPC.textTemplatesDelete, id),
    openSubtitleFile: () => ipcRenderer.invoke(IPC.subtitlesOpen),
    saveSubtitleFile: (content, name) => ipcRenderer.invoke(IPC.subtitlesSave, content, name)
  }
}

contextBridge.exposeInMainWorld('creatorland', api)
