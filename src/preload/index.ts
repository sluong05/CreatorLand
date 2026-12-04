/**
 * Preload: the ONLY bridge between the sandboxed renderer and the main
 * process. Exposes a narrow, typed API (`window.creatorland`) — no Node,
 * fs, shell or raw ipcRenderer access leaks to the page.
 */
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { ExportJob } from '../shared/export'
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
  audio: {
    pcmInfo: (path) => ipcRenderer.invoke(IPC.audioPcmInfo, path),
    pcmRead: (path, start, count) => ipcRenderer.invoke(IPC.audioPcmRead, path, start, count)
  },
  export: {
    capabilities: () => ipcRenderer.invoke(IPC.exportCapabilities),
    chooseOutput: (name, format) => ipcRenderer.invoke(IPC.exportChooseOutput, name, format),
    start: (project, settings) => ipcRenderer.invoke(IPC.exportStart, project, settings),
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
      fail: (id, msg) => ipcRenderer.invoke(IPC.exportWorkerFail, id, msg)
    }
  },
  menu: {
    onCommand: (cb) => {
      const listener = (_e: unknown, cmd: MenuCommand) => cb(cmd)
      ipcRenderer.on(IPC.menuCommand, listener)
      return () => ipcRenderer.removeListener(IPC.menuCommand, listener)
    }
  }
}

contextBridge.exposeInMainWorld('creatorland', api)
