/**
 * Access to the main-process API. In Electron this is `window.creatorland`
 * (see src/preload). When the UI is opened in a plain browser for development,
 * a stub is returned whose desktop-only features fail with a clear message.
 */
import type { CreatorLandApi } from '@shared/ipc'
import { browserStub } from './browserStub'

export const api: CreatorLandApi = window.creatorland ?? browserStub
export const isDesktop = !!window.creatorland
