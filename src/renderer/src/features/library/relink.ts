/** Relinking missing or moved media from the library. */
import { checkRelink, mediaUsedUntil, relinkMedia } from '@core/media/library'
import type { MediaAsset } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { api } from '../../platform/api'
import { startMediaJob, isVideoPlayable } from './mediaJobs'

async function relinkTo(asset: MediaAsset, path: string, quiet = false): Promise<boolean> {
  const r = await api.media.probe(path)
  if (!r.ok) {
    if (!quiet) toast(`Could not read ${path.split(/[\\/]/).pop()}: ${r.error}`, 'error')
    return false
  }
  const st = editorStore.getState()
  const check = checkRelink(asset, r.value, mediaUsedUntil(st.project, asset.id))
  if (check.error) {
    if (!quiet) toast(check.error, 'error')
    return false
  }
  const res = st.apply(`Relink ${asset.name}`, (p) => relinkMedia(p, asset.id, r.value))
  if (!res.ok) {
    toast(res.error, 'error')
    return false
  }
  if (r.value.conversionNote) {
    st.patchMedia(asset.id, { conversionNote: r.value.conversionNote })
    void startMediaJob('convert', r.value, { videoPlayable: isVideoPlayable(r.value.videoCodec) })
  }
  if (!quiet && check.warnings.length) toast(`Relinked. ${check.warnings.join('. ')}.`, 'info')
  return true
}

export async function relinkOne(asset: MediaAsset): Promise<void> {
  const path = await api.media.relinkFile(asset.path.split(/[\\/]/).pop() ?? asset.name)
  if (!path) return
  if (await relinkTo(asset, path)) {
    toast(`Relinked ${asset.name}`, 'success')
    // Moved folders usually move together: try the same folder for the others.
    const others = Object.values(editorStore.getState().project.media).filter((m) => m.missing)
    if (others.length) toast(`${others.length} more missing. Use “Find missing media” to search a folder.`, 'info')
  }
}

export async function findMissingInFolder(): Promise<void> {
  const missing = Object.values(editorStore.getState().project.media).filter((m) => m.missing)
  if (!missing.length) {
    toast('No missing media', 'info')
    return
  }
  const found = await api.media.relinkSearch(missing.map((m) => ({ id: m.id, name: m.path.split(/[\\/]/).pop() ?? m.name, fileSize: m.fileSize })))
  let ok = 0
  for (const f of found) {
    const asset = editorStore.getState().project.media[f.id]
    if (asset && (await relinkTo(asset, f.path, true))) ok++
  }
  const left = missing.length - ok
  toast(ok ? `Relinked ${ok} file${ok > 1 ? 's' : ''}${left ? `, ${left} still missing` : ''}` : 'No matching files found in that folder', ok ? 'success' : 'info')
}
