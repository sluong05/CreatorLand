/**
 * Loudness analysis for normalization (FFmpeg's EBU R128 meter in main).
 * Results are cached on the media asset with `patchMedia` (derived data: no
 * undo step, present in every history snapshot).
 */
import { loudnessKey, loudnessSpan, needsLoudness, withLoudness } from '@core/audio/loudness'
import type { AudibleClip, LoudnessMeasurement, MediaAsset, Project } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { api } from '../../platform/api'
import { exportAudioPath } from '../preview/render/mediaSource'

const running = new Map<string, Promise<LoudnessMeasurement>>()

/** Measure (once) the span a clip needs. Stores the result on the media asset when `store` is true. */
export function measureClip(media: MediaAsset, clip: AudibleClip, store = true): Promise<LoudnessMeasurement> {
  const span = loudnessSpan(clip)
  const key = loudnessKey(span)
  const jobKey = `${media.id}|${key}`
  let job = running.get(jobKey)
  if (!job) {
    job = (async () => {
      const proc =
        span.denoise != null || span.enhance != null || span.neural != null || span.stem
          ? { denoise: span.denoise, enhance: span.enhance ?? null, ...(span.neural != null ? { neural: span.neural } : {}), ...(span.stem ? { stem: span.stem } : {}) }
          : null
      const r = await api.audio.analyze(exportAudioPath(media), span.sourceIn, span.sourceOut, proc)
      if (!r.ok) throw new Error(r.error)
      const m: LoudnessMeasurement = { lufs: r.value.lufs, truePeakDb: Number.isFinite(r.value.truePeakDb) ? r.value.truePeakDb : -99 }
      if (store) {
        const cur = editorStore.getState().project.media[media.id]
        if (cur) editorStore.getState().patchMedia(media.id, { loudness: withLoudness(cur, key, m) })
      }
      return m
    })()
    running.set(jobKey, job)
    void job.then(
      () => running.delete(jobKey),
      () => running.delete(jobKey)
    )
  }
  return job
}

export function clipNeedsLoudness(project: Project, clip: AudibleClip): boolean {
  return needsLoudness(project.media[clip.mediaId], clip)
}

/**
 * A project whose media carry every loudness measurement its normalized clips
 * need (measuring the missing ones). Used by the offline mix so an export is
 * always normalized even if the panel never measured a span.
 */
export async function withMeasuredLoudness(project: Project): Promise<Project> {
  const missing: { media: MediaAsset; clip: AudibleClip }[] = []
  for (const c of Object.values(project.clips)) {
    if ((c.type === 'audio' || c.type === 'video') && c.enabled && clipNeedsLoudness(project, c)) {
      const media = project.media[c.mediaId]
      if (media && !media.missing) missing.push({ media, clip: c })
    }
  }
  if (!missing.length) return project
  const results = await Promise.all(missing.map(({ media, clip }) => measureClip(media, clip, false).then((m) => ({ media, clip, m }), () => null)))
  const media = { ...project.media }
  for (const r of results) {
    if (!r) continue
    const cur = media[r.media.id]
    media[r.media.id] = { ...cur, loudness: withLoudness(cur, loudnessKey(loudnessSpan(r.clip)), r.m) }
  }
  return { ...project, media }
}
