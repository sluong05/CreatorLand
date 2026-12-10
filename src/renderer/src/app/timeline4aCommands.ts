/**
 * Commands added in stream 4A: loop playback (UI-019). `runCommand`
 * (commands.ts) routes these ids here.
 */
import type { CommandId } from '../platform/shortcuts'
import { toast } from '../state/ui'
import { editorStore } from '../state/editor'
import { timelineRange } from '@core/timeline/range'
import { usePreviewSettings } from '../features/preview/previewSettings'

export const TIMELINE4A_COMMANDS = ['toggleLoop'] as const satisfies readonly CommandId[]

export type Timeline4aCommandId = (typeof TIMELINE4A_COMMANDS)[number]

export const timeline4aCommandLabels: Record<Timeline4aCommandId, string> = {
  toggleLoop: 'Loop playback (In/Out range or whole timeline)'
}

const SET = new Set<string>(TIMELINE4A_COMMANDS)
export function isTimeline4aCommand(cmd: CommandId): cmd is Timeline4aCommandId {
  return SET.has(cmd)
}

/** Turn loop playback on or off (persists in preview settings). */
export function toggleLoop(): void {
  const ps = usePreviewSettings.getState()
  const on = ps.loop !== true
  ps.set({ loop: on })
  const range = timelineRange(editorStore.getState().project)
  toast(on ? (range ? 'Loop on: playback repeats the In/Out range' : 'Loop on: playback repeats the whole timeline') : 'Loop off')
}

export function runTimeline4aCommand(cmd: Timeline4aCommandId): void {
  switch (cmd) {
    case 'toggleLoop':
      return toggleLoop()
  }
}
