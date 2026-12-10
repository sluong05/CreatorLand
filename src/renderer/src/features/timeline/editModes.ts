/**
 * Timeline edit modes (stream 2C), kept out of the project (they are editor
 * preferences, not edits):
 *  - `tool`: 'select' (move/trim) or 'blade' (click a clip to cut it there).
 *  - `skimming`: hovering over the timeline shows that frame in the player
 *    without moving the playhead (`hoverT` while the pointer is over the
 *    lanes or ruler; null when it leaves).
 *  - `dropMode`: what a drop onto an occupied spot on the main track does:
 *    'insert' pushes the rest right, 'overwrite' replaces what is there.
 *    Holding Shift while dropping uses the other mode.
 * Skimming and the drop mode persist in localStorage.
 */
import { create } from 'zustand'
import type { Micros } from '@core/model/time'

export type TimelineTool = 'select' | 'blade'
export type DropMode = 'insert' | 'overwrite'

interface EditModes {
  tool: TimelineTool
  skimming: boolean
  dropMode: DropMode
  /** Frame-snapped timeline time under the pointer (lanes or ruler), or null. */
  hoverT: Micros | null
  /** Track index under the pointer (-1 = ruler). */
  hoverTrack: number
  /** Shift is held while hovering (blade: cut every track). */
  hoverShift: boolean
  setTool(tool: TimelineTool): void
  setSkimming(on: boolean): void
  setDropMode(mode: DropMode): void
  setHover(t: Micros | null, track?: number, shift?: boolean): void
}

const KEY = 'creatorland.timelineModes.v1'

function load(): { skimming: boolean; dropMode: DropMode } {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>
    return { skimming: raw.skimming === true, dropMode: raw.dropMode === 'overwrite' ? 'overwrite' : 'insert' }
  } catch {
    return { skimming: false, dropMode: 'insert' }
  }
}

function save(s: { skimming: boolean; dropMode: DropMode }): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s))
  } catch {
    /* storage unavailable */
  }
}

export const useEditModes = create<EditModes>()((set, get) => ({
  tool: 'select',
  ...load(),
  hoverT: null,
  hoverTrack: -1,
  hoverShift: false,
  setTool: (tool) => set({ tool }),
  setSkimming: (skimming) => {
    set({ skimming })
    save({ skimming, dropMode: get().dropMode })
  },
  setDropMode: (dropMode) => {
    set({ dropMode })
    save({ skimming: get().skimming, dropMode })
  },
  setHover: (hoverT, hoverTrack = -1, hoverShift = false) => {
    const s = get()
    if (s.hoverT === hoverT && s.hoverTrack === hoverTrack && s.hoverShift === hoverShift) return
    set({ hoverT, hoverTrack, hoverShift })
  }
}))

/** The time the player should show instead of the playhead while skimming (paused only), or null. */
export function skimTime(playing: boolean): Micros | null {
  const s = useEditModes.getState()
  return s.skimming && !playing ? s.hoverT : null
}

/** Drop mode for a drop with Shift held or not. */
export function effectiveDropMode(shift: boolean): DropMode {
  const m = useEditModes.getState().dropMode
  return shift ? (m === 'insert' ? 'overwrite' : 'insert') : m
}
