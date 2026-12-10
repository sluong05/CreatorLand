/**
 * Media library operations on a Project draft (use inside editorStore.apply).
 * Folders are a tree (`parentId`); media sits in one folder (`folderId`, null = root).
 * None of this touches files on disk: renaming media only changes its display name.
 */
import { createId } from '../model/ids'
import type { Micros } from '../model/time'
import type { Clip, Id, MediaAsset, MediaFolder, MediaKind, Project } from '../model/types'
import { TimelineError, deleteClips } from '../timeline/operations'
import { backgroundMediaIds, dropBackgroundMedia } from '../composition/canvasBackground'

export function createFolder(p: Project, name: string, parentId: Id | null = null): MediaFolder {
  if (parentId && !p.mediaFolders[parentId]) throw new TimelineError('Parent folder not found')
  const folder: MediaFolder = { id: createId('fld'), name: uniqueFolderName(p, name.trim() || 'New Folder', parentId), parentId }
  p.mediaFolders[folder.id] = folder
  return folder
}

function uniqueFolderName(p: Project, name: string, parentId: Id | null, except?: Id): string {
  const taken = new Set(Object.values(p.mediaFolders).filter((f) => f.parentId === parentId && f.id !== except).map((f) => f.name.toLowerCase()))
  if (!taken.has(name.toLowerCase())) return name
  for (let i = 2; ; i++) if (!taken.has(`${name} ${i}`.toLowerCase())) return `${name} ${i}`
}

export function renameFolder(p: Project, id: Id, name: string): void {
  const f = p.mediaFolders[id]
  if (!f) throw new TimelineError('Folder not found')
  const v = name.trim()
  if (!v) throw new TimelineError('Folder name cannot be empty')
  f.name = uniqueFolderName(p, v, f.parentId, id)
}

/** Delete a folder; its media and sub-folders move up to its parent (nothing is removed from the project). */
export function deleteFolder(p: Project, id: Id): void {
  const f = p.mediaFolders[id]
  if (!f) throw new TimelineError('Folder not found')
  for (const m of Object.values(p.media)) if (m.folderId === id) m.folderId = f.parentId
  for (const c of Object.values(p.mediaFolders)) if (c.parentId === id) c.parentId = f.parentId
  delete p.mediaFolders[id]
}

export function isFolderInside(p: Project, folderId: Id | null, ancestorId: Id): boolean {
  for (let cur = folderId, n = 0; cur && n < 1000; n++) {
    if (cur === ancestorId) return true
    cur = p.mediaFolders[cur]?.parentId ?? null
  }
  return false
}

export function moveFolder(p: Project, id: Id, parentId: Id | null): void {
  const f = p.mediaFolders[id]
  if (!f) throw new TimelineError('Folder not found')
  if (parentId && !p.mediaFolders[parentId]) throw new TimelineError('Folder not found')
  if (parentId && isFolderInside(p, parentId, id)) throw new TimelineError('A folder cannot be moved into itself')
  f.parentId = parentId
  f.name = uniqueFolderName(p, f.name, parentId, id)
}

export function moveMediaToFolder(p: Project, mediaIds: Id[], folderId: Id | null): void {
  if (folderId && !p.mediaFolders[folderId]) throw new TimelineError('Folder not found')
  for (const id of mediaIds) {
    const m = p.media[id]
    if (!m) throw new TimelineError('Media not found')
    m.folderId = folderId
  }
}

export function renameMedia(p: Project, id: Id, name: string): void {
  const m = p.media[id]
  if (!m) throw new TimelineError('Media not found')
  const v = name.trim()
  if (!v) throw new TimelineError('Name cannot be empty')
  m.name = v.slice(0, 255)
}

export function folderPath(p: Project, folderId: Id | null): MediaFolder[] {
  const out: MediaFolder[] = []
  for (let cur = folderId, n = 0; cur && n < 1000; n++) {
    const f = p.mediaFolders[cur]
    if (!f) break
    out.unshift(f)
    cur = f.parentId
  }
  return out
}

/** What a replacement file must look like to be accepted when relinking. */
export interface RelinkCandidate {
  path: string
  kind: MediaKind
  fileSize: number
  fileMtimeMs: number
  duration: Micros
  width?: number
  height?: number
  fps?: number
  hasVideo: boolean
  hasAudio: boolean
  videoCodec?: string
  audioCodec?: string
  sampleRate?: number
  channels?: number
  rotation?: number
  convertedPath?: string
}

/**
 * Check a replacement file. Returns an error for incompatible files (different
 * kind, or too short for the clips that use it) and warnings for smaller
 * differences the user should know about.
 */
export function checkRelink(old: MediaAsset, c: RelinkCandidate, usedUntil: Micros = 0): { error?: string; warnings: string[] } {
  const warnings: string[] = []
  if (c.kind !== old.kind) return { error: `Expected a${old.kind === 'image' ? 'n' : ''} ${old.kind} file, got ${c.kind}`, warnings }
  if (old.kind !== 'image' && c.duration + 1000 < usedUntil) return { error: 'The new file is shorter than the parts used on the timeline', warnings }
  if (old.kind !== 'image' && Math.abs(c.duration - old.duration) > 500_000) warnings.push('Duration differs from the original')
  if (old.width && c.width && (old.width !== c.width || old.height !== c.height)) warnings.push('Resolution differs from the original')
  return { warnings }
}

/** Point an asset at a new file (relink). Keeps id, name, folder and clips. */
export function relinkMedia(p: Project, id: Id, c: RelinkCandidate): void {
  const m = p.media[id]
  if (!m) throw new TimelineError('Media not found')
  Object.assign(m, {
    path: c.path,
    fileSize: c.fileSize,
    fileMtimeMs: c.fileMtimeMs,
    duration: m.kind === 'image' ? 0 : c.duration,
    width: c.width,
    height: c.height,
    fps: c.fps,
    hasVideo: c.hasVideo,
    hasAudio: c.hasAudio,
    videoCodec: c.videoCodec,
    audioCodec: c.audioCodec,
    sampleRate: c.sampleRate,
    channels: c.channels,
    rotation: c.rotation
  })
  delete m.missing
  delete m.proxyPath
  delete m.reversedPath
  delete m.derived
  delete m.relativePath
  if (c.convertedPath) m.convertedPath = c.convertedPath
  else delete m.convertedPath
}

/** Latest source time any clip reads from this media (to validate relinks). */
export function mediaUsedUntil(p: Project, mediaId: Id): Micros {
  let max = 0
  for (const c of Object.values(p.clips)) {
    if (!('mediaId' in c) || c.mediaId !== mediaId) continue
    if (c.type === 'video' || c.type === 'audio') max = Math.max(max, c.sourceIn + Math.round(c.duration * c.speed))
  }
  return max
}

export type MediaSort = 'date' | 'name' | 'duration' | 'size' | 'type'
export type MediaFilter = 'all' | MediaKind | 'missing' | 'used' | 'unused' | 'favorites'

export interface LibraryQuery {
  query?: string
  filter?: MediaFilter
  sort?: MediaSort
  /** Only media directly in this folder (null = root). `undefined` = everywhere (used while searching). */
  folderId?: Id | null
  /** Restrict to these kinds (e.g. the Audio tab). */
  kinds?: MediaKind[]
}

const KIND_ORDER: Record<MediaKind, number> = { video: 0, image: 1, audio: 2 }

export function queryMedia(p: Project, q: LibraryQuery): MediaAsset[] {
  const text = q.query?.trim().toLowerCase() ?? ''
  const used = q.filter === 'used' || q.filter === 'unused' ? usedMediaIds(p) : null
  const list = Object.values(p.media).filter((m) => {
    if (q.kinds && !q.kinds.includes(m.kind)) return false
    if (used) {
      if (used.has(m.id) !== (q.filter === 'used')) return false
    } else if (q.filter === 'favorites') {
      if (!m.favorite) return false
    } else if (q.filter === 'missing' ? !m.missing : q.filter && q.filter !== 'all' && m.kind !== q.filter) return false
    if (q.folderId !== undefined && m.folderId !== q.folderId) return false
    if (text && !m.name.toLowerCase().includes(text) && !(m.path.split(/[\\/]/).pop() ?? '').toLowerCase().includes(text)) return false
    return true
  })
  const byName = (a: MediaAsset, b: MediaAsset) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
  const sort = q.sort ?? 'date'
  list.sort((a, b) => {
    switch (sort) {
      case 'name':
        return byName(a, b)
      case 'duration':
        return b.duration - a.duration || byName(a, b)
      case 'size':
        return b.fileSize - a.fileSize || byName(a, b)
      case 'type':
        return KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || byName(a, b)
      default:
        return b.importedAt.localeCompare(a.importedAt) || byName(a, b)
    }
  })
  return list
}

export function childFolders(p: Project, parentId: Id | null): MediaFolder[] {
  return Object.values(p.mediaFolders)
    .filter((f) => f.parentId === parentId)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
}

/**
 * Library multi-select: the items between `anchor` and `target` in display
 * order (inclusive), as for a Shift-click. Falls back to just `target` when
 * the anchor is no longer listed.
 */
export function rangeSelection(order: readonly Id[], anchor: Id | null, target: Id): Id[] {
  const b = order.indexOf(target)
  if (b < 0) return []
  const a = anchor ? order.indexOf(anchor) : -1
  if (a < 0) return [target]
  return a <= b ? order.slice(a, b + 1) : order.slice(b, a + 1).reverse()
}

/** Media ids used by clips in `clips` into `acc`. */
function collectMedia(clips: Record<Id, Clip> | undefined, acc: Set<Id>): void {
  for (const c of Object.values(clips ?? {})) if ('mediaId' in c && c.mediaId) acc.add(c.mediaId)
}

/**
 * Ids of media the project uses (MI-012 "used" badge and filter, MI-013): clips
 * on the timeline, inside compound clips (nested sequences, and the parent
 * timelines stashed while one is open), and the cover photo.
 */
export function usedMediaIds(p: Project): Set<Id> {
  // Photos used as a canvas background (VE-024) count as used too.
  const used = backgroundMediaIds(p)
  collectMedia(p.clips, used)
  for (const s of Object.values(p.sequences ?? {})) collectMedia(s.clips, used)
  for (const f of p.openSequences ?? []) collectMedia(f.parent.clips, used)
  if (p.cover?.source === 'image' && p.cover.mediaId) used.add(p.cover.mediaId)
  return used
}

/** Ids among `mediaIds` that the project uses (see usedMediaIds). */
export function mediaInUse(p: Project, mediaIds: readonly Id[]): Id[] {
  const used = usedMediaIds(p)
  return mediaIds.filter((id) => used.has(id))
}

/** Media nothing in the project uses (MI-013), optionally only of some kinds. */
export function unusedMediaIds(p: Project, kinds?: readonly MediaKind[]): Id[] {
  const used = usedMediaIds(p)
  return Object.values(p.media)
    .filter((m) => !used.has(m.id) && (!kinds || kinds.includes(m.kind)))
    .map((m) => m.id)
}

/** Star or unstar media (MI-021). */
export function setMediaFavorite(p: Project, mediaIds: readonly Id[], on: boolean): void {
  for (const id of mediaIds) {
    const m = p.media[id]
    if (!m) continue
    if (on) m.favorite = true
    else delete m.favorite
  }
}

/**
 * Remove media from the project. Media used on the timeline is refused
 * unless `withClips`, which also deletes the clips that use it.
 */
export function removeMediaAssets(p: Project, mediaIds: readonly Id[], opts: { withClips?: boolean } = {}): number {
  const ids = mediaIds.filter((id) => p.media[id])
  const used = mediaInUse(p, ids)
  if (used.length && !opts.withClips) throw new TimelineError(`${used.length} of these files ${used.length === 1 ? 'is' : 'are'} used on the timeline`)
  if (used.length) {
    const set = new Set(used)
    const clipIds = Object.values(p.clips)
      .filter((c) => 'mediaId' in c && set.has(c.mediaId))
      .map((c) => c.id)
    deleteClips(p, clipIds)
    dropBackgroundMedia(p, set)
    // Still used inside a compound clip or by the cover: removing it would break those.
    const still = mediaInUse(p, ids)
    if (still.length) throw new TimelineError(`${still.length === 1 ? 'This file is' : `${still.length} of these files are`} also used inside a compound clip or as the cover; remove it there first`)
  }
  for (const id of ids) delete p.media[id]
  return ids.length
}

/**
 * Media an export of [start, end) needs: assets of enabled clips overlapping
 * the range (clips on hidden tracks count only for their audio, muted tracks
 * only for their picture). Ordered by first use.
 */
export function mediaUsedInRange(p: Project, range: { start: Micros; end: Micros }): MediaAsset[] {
  const tracks = new Map(p.tracks.map((t) => [t.id, t]))
  const clips = Object.values(p.clips)
    .filter((c) => 'mediaId' in c && c.enabled !== false && c.start < range.end && c.start + c.duration > range.start)
    .sort((a, b) => a.start - b.start)
  const out: MediaAsset[] = []
  const seen = new Set<Id>()
  for (const c of clips) {
    const m = p.media[(c as { mediaId: Id }).mediaId]
    const t = tracks.get(c.trackId)
    if (!m || seen.has(m.id) || !t) continue
    const visible = !t.hidden && c.type !== 'audio'
    const audible = !t.muted && (c.type === 'audio' || (c.type === 'video' && m.hasAudio))
    if (!visible && !audible) continue
    seen.add(m.id)
    out.push(m)
  }
  // Canvas background photos (VE-024).
  for (const id of backgroundMediaIds(p)) if (p.media[id] && !seen.has(id)) out.push(p.media[id])
  return out
}
