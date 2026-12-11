/**
 * Installs the phone's CreatorLandApi as `window.creatorland` BEFORE any shared
 * renderer module is evaluated (main.tsx imports this first). The shared
 * preview/export/audio code only talks to the platform through
 * `@renderer/platform/api`, so it runs unchanged on top of this.
 * Everything the phone app doesn't implement keeps the browser stub's
 * "needs the desktop app" answers.
 */
import type { CreatorLandApi } from '@shared/ipc'
import { browserStub } from '@renderer/platform/browserStub'
import { backend } from './backend'

const mobileApi: CreatorLandApi = {
  ...browserStub,
  media: {
    ...browserStub.media,
    register: async (paths) => paths,
    probe: (path) => backend.probe(path),
    urlFor: (path) => backend.urlFor(path),
    checkFiles: async (files) => files.map(() => 'ok' as const)
  },
  audio: {
    ...browserStub.audio,
    pcmInfo: (path) => backend.pcmInfo(path),
    pcmRead: (path, start, count) => backend.pcmRead(path, start, count)
  }
}

window.creatorland = mobileApi
