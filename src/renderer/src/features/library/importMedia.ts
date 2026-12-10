/**
 * Media import: user-chosen paths -> ffprobe -> MediaAsset in the project.
 * HEIC stills arrive already converted (probe returns convertedPath); other
 * formats Chromium can't decode get a background conversion job. Imported
 * media goes into the library folder the user is looking at.
 */
import { createId } from '@core/model/ids'
import { snapToFrame, type Micros } from '@core/model/time'
import type { Id, MediaAsset } from '@core/model/types'
import { placeMediaSequence } from '@core/timeline/placement'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { api } from '../../platform/api'
import { isVideoPlayable, startMediaJob } from './mediaJobs'
import { autoProxyReason } from '../settings/appPrefs'
import { animatedMimeFor, probeAnimation } from '../preview/render/animatedImage'

/** Folder new imports go into (the library sets this to the folder being viewed). */
let importFolderId: string | null = null
export function setImportFolder(id: string | null): void {
  importFolderId = id
}

/**
 * Import files into the library. Returns the newly imported assets, or with
 * `includeExisting` every requested file's asset (already-imported ones too),
 * in the order the paths were given.
 */
export async function importPaths(paths: string[], opts: { quiet?: boolean; includeExisting?: boolean } = {}): Promise<MediaAsset[]> {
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
        // Animated GIF / WebP: measure the loop so image clips play it (preview and export).
        const mime = pr.kind === 'image' ? animatedMimeFor(path) : null
        const animation = mime ? await probeAnimation(api.media.urlFor(path), mime) : null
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
          ...(pr.conversionNote ? { conversionNote: pr.conversionNote } : {}),
          ...(animation ? { animation } : {})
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
    // Settings > Playback: proxies for heavy video right away (queued after any conversion).
    const heavy = assets.filter((a) => autoProxyReason(a))
    for (const a of heavy) void startMediaJob('proxy', a)
    if (heavy.length && !opts.quiet) toast(`Creating proxies for ${heavy.length} large video${heavy.length > 1 ? 's' : ''} (Settings > Playback)`, 'info')
  }
  if (!opts.includeExisting) return assets
  const byPath = new Map(Object.values(editorStore.getState().project.media).map((m) => [m.path, m]))
  return registered.map((p) => byPath.get(p)).filter((m): m is MediaAsset => !!m)
}

export async function importMediaFromDialog(): Promise<void> {
  try {
    await importPaths(await api.dialog.openMediaFiles())
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), 'error')
  }
}

/** Where files dropped from Finder go on the timeline (omit for library-only import). */
export type DropPlacement =
  | { at: 'playhead' }
  | { at: Micros; preferTrackId?: Id; newTrack?: 'above' | 'below' }

/**
 * Files dropped from Finder: import them and, with `place`, put them on the
 * timeline one after another (at the playhead, or where they were dropped).
 */
export async function importDroppedFiles(files: FileList | File[], place?: DropPlacement): Promise<Id[]> {
  const paths = Array.from(files)
    .map((f) => api.media.pathForFile(f))
    .filter(Boolean)
  if (!paths.length) {
    toast('Dropped files could not be read', 'error')
    return []
  }
  const assets = await importPaths(paths, { includeExisting: !!place, quiet: !!place })
  if (!place || !assets.length) return []
  return placeOnTimeline(assets, place)
}

/** Add clips for already-imported media to the timeline and select them. */
export function placeOnTimeline(assets: readonly MediaAsset[], place: DropPlacement): Id[] {
  const st = editorStore.getState()
  const fps = st.project.settings.fps
  const start = snapToFrame(place.at === 'playhead' ? st.playhead : place.at, fps)
  const opts = place.at === 'playhead' ? {} : { preferTrackId: place.preferTrackId, newTrack: place.newTrack }
  const label = assets.length === 1 ? `Add ${assets[0].name}` : `Add ${assets.length} clips`
  const r = st.apply(label, (p) => placeMediaSequence(p, assets, start, opts))
  if (!r.ok) {
    toast(r.error, 'error')
    return []
  }
  const ids = r.value as Id[]
  editorStore.getState().select(ids)
  toast(`Added ${assets.length} file${assets.length > 1 ? 's' : ''} to the timeline`, 'success')
  return ids
}
