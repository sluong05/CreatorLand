import { createProject, secondsToUs, type MediaAsset, type Project } from '@core/index'

export const S = secondsToUs

export function videoMedia(id = 'med_v', seconds = 10, extra: Partial<MediaAsset> = {}): MediaAsset {
  return {
    id,
    kind: 'video',
    path: `/tmp/${id}.mp4`,
    name: `${id}.mp4`,
    folderId: null,
    importedAt: '2026-01-01T00:00:00.000Z',
    fileSize: 1000,
    fileMtimeMs: 0,
    duration: S(seconds),
    width: 1920,
    height: 1080,
    fps: 30,
    hasVideo: true,
    hasAudio: true,
    ...extra
  }
}

export function audioMedia(id = 'med_a', seconds = 30): MediaAsset {
  return { ...videoMedia(id, seconds), kind: 'audio', hasVideo: false, width: undefined, height: undefined, path: `/tmp/${id}.mp3` }
}

export function imageMedia(id = 'med_i', w = 1000, h = 1000): MediaAsset {
  return { ...videoMedia(id, 0), kind: 'image', duration: 0, width: w, height: h, hasAudio: false, path: `/tmp/${id}.png` }
}

/** Mutable (unfrozen) project with one video track, one audio track and media registered. */
export function baseProject(): Project {
  const p = createProject('Test')
  for (const m of [videoMedia(), audioMedia(), imageMedia()]) p.media[m.id] = m
  return p
}

export function videoTrack(p: Project): string {
  return p.tracks.find((t) => t.kind === 'video')!.id
}
export function audioTrack(p: Project): string {
  return p.tracks.find((t) => t.kind === 'audio')!.id
}
