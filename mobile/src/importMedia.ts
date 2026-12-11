/**
 * Phone import: Photos picker → probe → MediaAsset → appended to the main track
 * (the same core placement the Mac app uses). One undo step.
 */
import { createId } from '@core/model/ids'
import { projectDuration } from '@core/model/queries'
import type { MediaAsset } from '@core/model/types'
import { placeMediaSequence } from '@core/timeline/placement'
import { editorStore } from '@renderer/state/editor'
import { playback } from '@renderer/features/preview/playback'
import { backend } from './platform/backend'

export interface ImportResult {
  added: number
  errors: string[]
}

export async function importPaths(paths: string[]): Promise<ImportResult> {
  const errors: string[] = []
  const assets: MediaAsset[] = []
  for (const path of paths) {
    const r = await backend.probe(path)
    const name = path.split('/').pop() ?? path
    if (!r.ok) {
      errors.push(`${name}: ${r.error}`)
      continue
    }
    const pr = r.value
    if (pr.kind !== 'image' && !(pr.duration > 0)) {
      errors.push(`${name}: no playable content`)
      continue
    }
    assets.push({
      id: createId('med'),
      kind: pr.kind,
      path,
      name,
      folderId: null,
      importedAt: new Date().toISOString(),
      fileSize: pr.fileSize,
      fileMtimeMs: pr.fileMtimeMs,
      duration: pr.duration,
      width: pr.width,
      height: pr.height,
      fps: pr.fps,
      hasVideo: pr.hasVideo,
      hasAudio: pr.hasAudio,
      videoCodec: pr.videoCodec,
      audioCodec: pr.audioCodec,
      sampleRate: pr.sampleRate,
      channels: pr.channels,
      rotation: pr.rotation
    })
  }
  if (assets.length) {
    const st = editorStore.getState()
    const res = st.apply(`Add ${assets.length} item${assets.length > 1 ? 's' : ''}`, (p) => {
      for (const a of assets) p.media[a.id] = a
      return placeMediaSequence(p, assets, projectDuration(p))
    })
    if (!res.ok) errors.push(res.error)
    else playback.prefetch(editorStore.getState().project)
  }
  return { added: assets.length, errors }
}

export async function pickAndImport(): Promise<ImportResult> {
  const paths = await backend.pick()
  if (!paths.length) return { added: 0, errors: [] }
  return importPaths(paths)
}
