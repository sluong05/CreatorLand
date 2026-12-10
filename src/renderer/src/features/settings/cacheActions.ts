/**
 * Settings > Storage: clear app cache categories, then make the open project
 * whole again. Thumbnails/waveforms/posters are asked for again (main makes
 * them on demand); proxies and conversions the project uses are queued again.
 */
import type { CacheCategory, CacheClearResult } from '@shared/ipc'
import { conversionReason } from '@shared/mediaSupport'
import { editorStore } from '../../state/editor'
import { api } from '../../platform/api'
import { invalidateAllClipVisuals } from '../timeline/clipVisuals'
import { invalidatePosters } from '../library/posters'
import { ensureDerivedVideos, forgetDerivedRequests, isVideoPlayable, startMediaJob } from '../library/mediaJobs'
import { forgetRenderCacheFiles } from '../renderCache/renderCacheStore'

export async function clearCacheCategories(categories: CacheCategory[]): Promise<{ ok: true; value: CacheClearResult } | { ok: false; error: string }> {
  // Remember what the project had before the files go away.
  const before = Object.values(editorStore.getState().project.media)
  const r = await api.media.clearCache(categories)
  if (!r.ok) return r
  const cleared = new Set(categories.filter((c) => !r.value.skipped.some((s) => s.id === c)))
  if (cleared.has('thumbnails') || cleared.has('waveforms')) invalidateAllClipVisuals({ thumbs: cleared.has('thumbnails'), waves: cleared.has('waveforms') })
  if (cleared.has('thumbnails') || cleared.has('converted')) invalidatePosters()
  const st = editorStore.getState()
  if (cleared.has('proxies')) {
    for (const m of before) {
      if (!m.proxyPath || !st.project.media[m.id]) continue
      st.patchMedia(m.id, { proxyPath: undefined })
      // The user made this proxy: make it again.
      if (!m.missing) void startMediaJob('proxy', m)
    }
  }
  if (cleared.has('derived')) {
    // Drop the records; the preview asks for the renders again (blend / original meanwhile).
    for (const m of before) if (m.derived?.length && st.project.media[m.id]) st.patchMedia(m.id, { derived: undefined })
    forgetDerivedRequests()
    ensureDerivedVideos(editorStore.getState().project)
  }
  if (cleared.has('render')) forgetRenderCacheFiles()
  if (cleared.has('converted')) {
    for (const m of before) {
      if (!m.convertedPath || !st.project.media[m.id]) continue
      const note = conversionReason({ path: m.path, kind: m.kind, videoCodec: m.videoCodec, audioCodec: m.audioCodec, hasVideo: m.hasVideo, hasAudio: m.hasAudio }) ?? 'Converted for editing'
      st.patchMedia(m.id, { convertedPath: undefined, conversionNote: note })
      if (m.missing) continue
      if (m.kind === 'image') {
        void api.media.probe(m.path).then((p) => {
          if (p.ok && p.value.convertedPath) editorStore.getState().patchMedia(m.id, { convertedPath: p.value.convertedPath, conversionNote: undefined })
        })
      } else void startMediaJob('convert', m, { videoPlayable: isVideoPlayable(m.videoCodec) })
    }
  }
  return r
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${(n / 1024 ** 3).toFixed(2)} GB`
}
