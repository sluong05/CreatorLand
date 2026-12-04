/**
 * Media import: user-chosen paths -> ffprobe -> MediaAsset in the project.
 * HEIC stills arrive already converted (probe returns convertedPath); other
 * formats Chromium can't decode get a background conversion job. Imported
 * media goes into the library folder the user is looking at.
 */
import { createId } from '@core/model/ids'
import type { MediaAsset } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { api } from '../../platform/api'
import { isVideoPlayable, startMediaJob } from './mediaJobs'

/** Folder new imports go into (the library sets this to the folder being viewed). */
let importFolderId: string | null = null
export function setImportFolder(id: string | null): void {
  importFolderId = id
}

export async function importPaths(paths: string[], opts: { quiet?: boolean } = {}): Promise<MediaAsset[]> {
  if (!paths.length) return []
  const registered = await api.media.register(paths)
  const rejected = paths.length - registered.length
  if (rejected > 0) toast(`${rejected} file${rejected > 1 ? 's were' : ' was'} skipped (unsupported type or not found)`, 'error')
  const existing = new Set(Object.values(editorStore.getState().project.media).map((m) => m.path))
  const assets: MediaAsset[] = []
  const errors: string[] = []
  await Promise.all(
    registered
      .filter((p) => !existing.has(p))
      .map(async (path) => {
        const r = await api.media.probe(path)
        if (!r.ok) {
          errors.push(`${path.split(/[\\/]/).pop()}: ${r.error}`)
          return
        }
        const pr = r.value
        assets.push({
          id: createId('med'),
          kind: pr.kind,
          path,
          name: path.split(/[\\/]/).pop() ?? path,
          folderId: importFolderId && editorStore.getState().project.mediaFolders[importFolderId] ? importFolderId : null,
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
          rotation: pr.rotation,
          ...(pr.convertedPath ? { convertedPath: pr.convertedPath } : {}),
          ...(pr.conversionNote ? { conversionNote: pr.conversionNote } : {})
        })
      })
  )
  for (const e of errors) toast(`Could not import ${e}`, 'error')
  if (assets.length) {
    assets.sort((a, b) => a.name.localeCompare(b.name))
    editorStore.getState().apply(`Import ${assets.length} file${assets.length > 1 ? 's' : ''}`, (p) => {
      for (const a of assets) p.media[a.id] = a
    })
    if (!opts.quiet) toast(`Imported ${assets.length} file${assets.length > 1 ? 's' : ''}`, 'success')
    for (const a of assets) if (a.conversionNote) void startMediaJob('convert', a, { videoPlayable: isVideoPlayable(a.videoCodec) })
  }
  return assets
}

export async function importMediaFromDialog(): Promise<void> {
  try {
    await importPaths(await api.dialog.openMediaFiles())
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), 'error')
  }
}

export async function importDroppedFiles(files: FileList | File[]): Promise<void> {
  const paths = Array.from(files)
    .map((f) => api.media.pathForFile(f))
    .filter(Boolean)
  if (!paths.length) {
    toast('Dropped files could not be read', 'error')
    return
  }
  await importPaths(paths)
}
