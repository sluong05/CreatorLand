/** Opening the recorder, and the choices it remembers between recordings. */
import { create } from 'zustand'
import type { RecordInputs } from '@core/media/takePlacement'
import { newProject } from '../../state/session'

export interface RecordChoices extends RecordInputs {
  /** Device ids; '' = system default. */
  cameraId: string
  micId: string
  countdown: boolean
  hide: boolean
}

const KEY = 'creatorland.record.v1'
const DEFAULTS: RecordChoices = { screen: true, camera: true, mic: true, systemAudio: false, cameraId: '', micId: '', countdown: true, hide: true }

function load(): RecordChoices {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>
    const out = { ...DEFAULTS } as Record<string, unknown>
    for (const k of Object.keys(DEFAULTS)) if (typeof v[k] === typeof out[k]) out[k] = v[k]
    return out as unknown as RecordChoices
  } catch {
    return { ...DEFAULTS }
  }
}

export const useRecordState = create<{ open: boolean; choices: RecordChoices }>()(() => ({ open: false, choices: load() }))

export function setRecordChoices(patch: Partial<RecordChoices>): void {
  const choices = { ...useRecordState.getState().choices, ...patch }
  useRecordState.setState({ choices })
  try {
    localStorage.setItem(KEY, JSON.stringify(choices))
  } catch {
    /* storage unavailable */
  }
}

/** Open the recorder; `only` starts with just that picture source turned on. */
export function openVideoRecorder(only?: 'screen' | 'camera'): void {
  if (useRecordState.getState().open) return
  if (only) setRecordChoices({ screen: only === 'screen', camera: only === 'camera' })
  useRecordState.setState({ open: true })
}

/** From the dashboard: a new project with the recorder open. */
export async function recordIntoNewProject(): Promise<void> {
  if (await newProject()) openVideoRecorder()
}
