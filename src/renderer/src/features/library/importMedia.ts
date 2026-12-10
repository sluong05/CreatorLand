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
import { detectImageSequences } from '@core/media/imageSequence'
import { replaceClipMedia, type ReplaceResult } from '@core/timeline/replaceMedia'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { api } from '../../platform/api'
import { isVideoPlayable, startMediaJob } from './mediaJobs'
import { autoProxyReason } from '../settings/appPrefs'
import { animatedMimeFor, probeAnimation } from '../preview/render/animatedImage'
import { ensureFolderPath } from '@core/media/folderImport'
import type { FolderImport } from '@shared/projectTools'
import { prefs } from '../settings/appPrefs'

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
export async function importPaths(
  paths: string[],
  opts: { quiet?: boolean; includeExisting?: boolean; folderFor?: (path: string) => Id | null; mergeKey?: string } = {}
): Promise<MediaAsset[]> {
  if (!paths.length) return []
  paths = await sequencesToVideos(paths, opts.quiet)
  if (!paths.length) return []
  let registered = await api.media.register(paths)
  const rejected = paths.length - registered.length
  if (rejected > 0) toast(`${rejected} file${rejected > 1 ? 's were' : ' was'} skipped (unsupported type or not found)`, 'error')
  // Settings > General: copy media into the project folder so the project keeps working
  // when the original drive is gone (MI-022). Clips then point at the copies.
  const originalOf = new Map<string, string>()
  if (prefs().copyMediaOnImport && registered.length) {
    const st = editorStore.getState().project
    const r = await api.projectTools.copyIntoProject(registered, st.id, st.name)
    if (!r.ok) toast(`Could not copy media into the project: ${r.error}`, 'error')
    else {
      registered = registered.map((p) => {
        const copy = r.value[p]
        if (copy) originalOf.set(copy, p)
        return copy ?? p
      })
      if (!opts.quiet) toast(`Copied ${registered.length} file${registered.length === 1 ? '' : 's'} into the project folder`, 'info')
    }
  }
  const folderOf = (path: string): Id | null => {
    const id = opts.folderFor ? opts.folderFor(originalOf.get(path) ?? path) : importFolderId
    return id && editorStore.getState().project.mediaFolders[id] ? id : null
  }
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
          folderId: folderOf(path),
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
          ...(pr.livePhotoMotion ? { livePhotoMotion: pr.livePhotoMotion } : {}),
          ...(pr.convertedPath ? { convertedPath: pr.convertedPath } : {}),
          ...(pr.conversionNote ? { conversionNote: pr.conversionNote } : {}),
          ...(animation ? { animation } : {})
        })
      })
  )
  for (const e of errors) toast(`Could not import ${e}`, 'error')
  if (assets.length) {
    assets.sort((a, b) => a.name.localeCompare(b.name))
    editorStore.getState().apply(
      `Import ${assets.length} file${assets.length > 1 ? 's' : ''}`,
      (p) => {
        for (const a of assets) p.media[a.id] = a
      },
      opts.mergeKey ? { mergeKey: opts.mergeKey } : undefined
    )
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

/**
 * Numbered stills among `paths` (PH-023): after a confirm, each run is encoded
 * into one video at the project frame rate, which replaces its stills in the
 * returned list. Declined (or failed) runs import as separate stills.
 */
async function sequencesToVideos(paths: string[], quiet?: boolean): Promise<string[]> {
  const { sequences } = detectImageSequences(paths)
  if (!sequences.length) return paths
  const fps = editorStore.getState().project.settings.fps || 30
  const replaced = new Map<string, string | null>()
  for (const s of sequences) {
    const secs = (s.paths.length / fps).toFixed(1)
    if (!window.confirm(`Import the ${s.paths.length} numbered images “${s.name}” as one ${secs} s video clip at ${fps} fps?\n\nCancel imports them as separate photos.`)) continue
    const reg = await api.media.register(s.paths)
    if (reg.length !== s.paths.length) {
      toast(`Some images of ${s.name} could not be read`, 'error')
      continue
    }
    if (!quiet) toast(`Building a video from ${s.paths.length} images…`, 'info')
    const r = await api.media.encodeSequence(reg, fps)
    if (!r.ok) {
      toast(`Could not build a video from ${s.name}: ${r.error}`, 'error')
      continue
    }
    s.paths.forEach((p, i) => replaced.set(p, i === 0 ? r.value : null))
  }
  const out: string[] = []
  for (const p of paths) {
    if (!replaced.has(p)) out.push(p)
    else if (replaced.get(p)) out.push(replaced.get(p)!)
  }
  return out
}

/**
 * Live Photo (PH-023): import the movie saved with a photo clip's still and
 * make the clip play it (same place, effects and keyframes; one undo step).
 */
export async function playLivePhotoMotion(clipId: Id): Promise<boolean> {
  const st = editorStore.getState()
  const clip = st.project.clips[clipId]
  const still = clip && clip.type === 'image' ? st.project.media[clip.mediaId] : undefined
  if (!still?.livePhotoMotion) {
    toast('This photo has no Live Photo movie next to it', 'error')
    return false
  }
  const [movie] = await importPaths([still.livePhotoMotion], { includeExisting: true, quiet: true, mergeKey: `live-${clipId}` })
  if (!movie || !movie.hasVideo) {
    toast('The Live Photo movie could not be imported', 'error')
    return false
  }
  const r = editorStore.getState().apply('Play Live Photo', (p) => replaceClipMedia(p, clipId, movie.id), { mergeKey: `live-${clipId}` })
  if (!r.ok) toast(r.error, 'error')
  else if ((r.value as ReplaceResult).warning) toast((r.value as ReplaceResult).warning!, 'info')
  return r.ok
}

export async function importMediaFromDialog(): Promise<void> {
  try {
    await importPaths(await api.dialog.openMediaFiles())
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), 'error')
  }
}

/**
 * Import the media found in folders (MI-003): the folder tree is recreated as
 * library folders under the folder being viewed; non-media files were already
 * skipped by main. Folders + media are one undo step.
 */
export async function importFolderResult(r: FolderImport, opts: { quiet?: boolean; includeExisting?: boolean } = {}): Promise<MediaAsset[]> {
  if (!r.files.length) {
    toast(r.skipped ? `No media found (${r.skipped} other file${r.skipped === 1 ? '' : 's'} skipped)` : 'No media found', 'error')
    return []
  }
  const mergeKey = `import-folder-${Date.now()}`
  const folderOf = new Map<string, Id | null>()
  if (r.files.some((f) => f.folders.length)) {
    editorStore.getState().apply(
      'Import folder',
      (p) => {
        for (const f of r.files) folderOf.set(f.path, f.folders.length ? ensureFolderPath(p, f.folders, importFolderId) : importFolderId)
      },
      { mergeKey }
    )
  }
  const assets = await importPaths(
    r.files.map((f) => f.path),
    { ...opts, mergeKey, quiet: true, folderFor: (p) => (folderOf.has(p) ? folderOf.get(p)! : importFolderId) }
  )
  if (!opts.quiet) toast(`Imported ${assets.length} file${assets.length === 1 ? '' : 's'}${r.skipped ? ` (${r.skipped} other file${r.skipped === 1 ? '' : 's'} skipped)` : ''}`, 'success')
  return assets
}

export async function importFolderFromDialog(): Promise<void> {
  try {
    const r = await api.projectTools.openMediaFolder()
    if (r) await importFolderResult(r)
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
  // Dropped folders are walked (MI-003); loose files pass through unchanged.
  const expanded = await api.projectTools.expandFolders(paths).catch(() => null)
  const hasFolders = !!expanded?.files.some((f) => f.folders.length)
  const assets = hasFolders ? await importFolderResult(expanded!, { includeExisting: !!place, quiet: !!place }) : await importPaths(paths, { includeExisting: !!place, quiet: !!place })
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
