/**
 * Beat detection for music: on demand ("Detect beats") and automatically as
 * soon as music is on the timeline (Settings › Find beats in music), so clips
 * snap to the beat and cuts can be synced without a trip to the Beats section.
 *
 * Automatic detection looks at audio clips (music, sound effects, voice-overs)
 * whose file has sound and no beats yet, one file at a time, once per file per
 * session; audio without a clear pulse (a steady tone, noise) keeps no beats
 * ("Detect beats" still stores them). Results are derived data: stored on the media without an undo step.
 */
import { create } from 'zustand'
import type { Id, Project } from '@core/model/types'
import { exportSourcePath } from '@core/model/mediaPaths'
import { MIN_BEAT_CLARITY } from '@core/audio/beats'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { api } from '../../platform/api'
import { usePrefs } from '../settings/appPrefs'

interface BeatJobs {
  /** Media ids being analysed now. */
  running: Record<Id, true>
}

export const useBeatJobs = create<BeatJobs>()(() => ({ running: {} }))

function setRunning(mediaId: Id, on: boolean): void {
  useBeatJobs.setState((s) => {
    const running = { ...s.running }
    if (on) running[mediaId] = true
    else delete running[mediaId]
    return { running }
  })
}

const inFlight = new Map<Id, Promise<boolean>>()

/** Detect the beats of a media file (shared by the button and auto detection). */
export function detectBeatsFor(mediaId: Id, opts: { quiet?: boolean; needPulse?: boolean } = {}): Promise<boolean> {
  const running = inFlight.get(mediaId)
  // A button press during an automatic run still stores what that run found without a pulse.
  if (running) return opts.needPulse ? running : running.then((ok) => ok || detectBeatsFor(mediaId, opts))
  const job = (async () => {
    const asset = editorStore.getState().project.media[mediaId]
    if (!asset) return false
    setRunning(mediaId, true)
    try {
      const r = await api.analysis.beats(exportSourcePath(asset))
      if (!r.ok) {
        if (!opts.quiet) toast(r.error, 'error')
        return false
      }
      // Automatic runs keep beats only for audio with a real pulse (a steady tone or noise
      // still yields evenly spaced "beats" that would become stray snap points).
      if (opts.needPulse && r.value.clarity !== undefined && r.value.clarity < MIN_BEAT_CLARITY) return false
      // The file may have been removed from the project while it was analysed.
      if (!editorStore.getState().project.media[mediaId]) return false
      editorStore.getState().patchMedia(mediaId, { beats: r.value })
      return true
    } catch (e) {
      if (!opts.quiet) toast(e instanceof Error ? e.message : String(e), 'error')
      return false
    } finally {
      setRunning(mediaId, false)
      inFlight.delete(mediaId)
    }
  })()
  inFlight.set(mediaId, job)
  return job
}

/** Longest file analysed automatically (longer ones still work with "Detect beats"). */
export const AUTO_BEATS_MAX_US = 20 * 60 * 1_000_000

/** Media of audio clips on the timeline that automatic detection should analyse, in timeline order. */
export function autoBeatCandidates(p: Project, tried: ReadonlySet<Id> = new Set()): Id[] {
  const out: Id[] = []
  const clips = Object.values(p.clips).sort((a, b) => a.start - b.start)
  for (const c of clips) {
    if (c.type !== 'audio' || c.ttsSource) continue
    const m = p.media[c.mediaId]
    if (!m || !m.hasAudio || m.beats || m.missing || tried.has(m.id) || out.includes(m.id)) continue
    if (m.duration > AUTO_BEATS_MAX_US) continue
    out.push(m.id)
  }
  return out
}

let started = false
const tried = new Set<Id>()
let pumping = false

async function pump(): Promise<void> {
  if (pumping) return
  pumping = true
  try {
    for (;;) {
      if (!usePrefs.getState().autoBeats) return
      const next = autoBeatCandidates(editorStore.getState().project, tried)[0]
      if (!next) return
      tried.add(next)
      await detectBeatsFor(next, { quiet: true, needPulse: true })
    }
  } finally {
    pumping = false
  }
}

/** Start automatic beat detection (once, at app start). */
export function startAutoBeats(): void {
  if (started) return
  started = true
  editorStore.subscribe((s, prev) => {
    if (s.project.clips !== prev.project.clips || s.project.media !== prev.project.media) void pump()
  })
  usePrefs.subscribe((s, prev) => {
    if (s.autoBeats && !prev.autoBeats) void pump()
  })
  void pump()
}
