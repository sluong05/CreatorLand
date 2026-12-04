import type { CreatorLandApi } from '../shared/ipc'

declare global {
  interface Window {
    /** Undefined when the renderer runs in a plain browser (UI development / tests). */
    creatorland?: CreatorLandApi
  }
}

export {}
