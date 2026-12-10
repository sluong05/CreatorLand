/**
 * App-level audio preferences (not part of a project), kept in localStorage:
 *  - scrub: hear short audio snippets while dragging the playhead (AU-044)
 *  - recordOffsetMs: extra voice-over latency compensation on top of the
 *    measured input latency (AU-033); positive = the recording is moved earlier
 */
import { create } from 'zustand'

const KEY = 'creatorland.audioPrefs.v1'

export interface AudioPrefs {
  scrub: boolean
  recordOffsetMs: number
}

const DEFAULTS: AudioPrefs = { scrub: true, recordOffsetMs: 0 }

/** Largest manual recording offset accepted (ms). */
export const MAX_RECORD_OFFSET_MS = 500

export function sanitizeAudioPrefs(raw: unknown): AudioPrefs {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof AudioPrefs, unknown>>
  const off = typeof r.recordOffsetMs === 'number' && Number.isFinite(r.recordOffsetMs) ? Math.round(Math.max(-MAX_RECORD_OFFSET_MS, Math.min(MAX_RECORD_OFFSET_MS, r.recordOffsetMs))) : DEFAULTS.recordOffsetMs
  return { scrub: typeof r.scrub === 'boolean' ? r.scrub : DEFAULTS.scrub, recordOffsetMs: off }
}

function load(): AudioPrefs {
  try {
    return sanitizeAudioPrefs(JSON.parse(localStorage.getItem(KEY) ?? 'null'))
  } catch {
    return DEFAULTS
  }
}

interface AudioPrefsState extends AudioPrefs {
  set(patch: Partial<AudioPrefs>): void
}

export const useAudioPrefs = create<AudioPrefsState>()((set, get) => ({
  ...load(),
  set(patch) {
    const next = sanitizeAudioPrefs({ scrub: get().scrub, recordOffsetMs: get().recordOffsetMs, ...patch })
    set(next)
    try {
      localStorage.setItem(KEY, JSON.stringify(next))
    } catch {
      /* storage unavailable */
    }
  }
}))
