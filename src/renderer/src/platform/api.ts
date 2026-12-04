/**
 * Access to the main-process API. In Electron this is `window.creatorland`
 * (see src/preload). When the UI is opened in a plain browser for development,
 * a stub is returned whose desktop-only features fail with a clear message.
 */
import type { CreatorLandApi } from '@shared/ipc'
import { mediaUrl } from '@shared/mediaFormats'

const unavailable = () => Promise.reject(new Error('This feature needs the desktop app'))

const browserStub: CreatorLandApi = {
  app: {
    getInfo: unavailable,
    nativeEdit: async () => undefined,
    setDocumentEdited: async () => undefined
  },
  dialog: { openMediaFiles: unavailable },
  media: {
    register: async () => [],
    probe: async () => ({ ok: false, error: 'This feature needs the desktop app' }),
    urlFor: mediaUrl,
    pathForFile: () => ''
  },
  menu: { onCommand: () => () => undefined },
  text: {
    listFonts: async () => [],
    listTemplates: async () => [],
    saveTemplate: async () => ({ ok: false, error: 'This feature needs the desktop app' }),
    deleteTemplate: async () => false,
    openSubtitleFile: async () => ({ ok: false, error: 'This feature needs the desktop app' }),
    saveSubtitleFile: async () => ({ ok: false, error: 'This feature needs the desktop app' })
  }
}

export const api: CreatorLandApi = window.creatorland ?? browserStub
export const isDesktop = !!window.creatorland
