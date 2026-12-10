/**
 * Timeline commands added for CapCut-style editing (stream 1A): delete
 * left/right of the playhead, In/Out range, main-track magnet and linkage
 * toggles, J/K/L shuttle, rename, separate audio, and closing a selected gap.
 * `runCommand` (commands.ts) routes these ids here.
 */
import { restoreAudio, separateAudio } from '@core/audio/operations'
import { projectDuration } from '@core/model/queries'
import { formatTimecode } from '@core/model/time'
import type { Id } from '@core/model/types'
import { closeGap } from '@core/timeline/operations'
import { linkageOn, magnetOn, setLinkage, setMainMagnet } from '@core/timeline/magnet'
import { gapAt, trimTargets, trimToPlayhead, type TrimSide } from '@core/timeline/playheadEdits'
import { clearRange, setRangeIn, setRangeOut, timelineRange } from '@core/timeline/range'
import { mainTrack } from '@core/timeline/rippleInsert'
import { editorStore } from '../state/editor'
import { toast } from '../state/ui'
import type { CommandId } from '../platform/shortcuts'
import { useTimelineUi } from '../features/timeline/timelineUi'
import { playback } from '../features/preview/playback'

const s = () => editorStore.getState()

export const TIMELINE_COMMANDS = [
  'deleteLeft',
  'deleteRight',
  'markIn',
  'markOut',
  'clearRange',
  'playRange',
  'toggleMagnet',
  'toggleLinkage',
  'shuttleReverse',
  'shuttleStop',
  'shuttleForward',
  'renameClip',
  'separateAudio'
] as const satisfies readonly CommandId[]

export type TimelineCommandId = (typeof TIMELINE_COMMANDS)[number]

export const timelineCommandLabels: Record<TimelineCommandId, string> = {
  deleteLeft: 'Delete left of playhead (trim start to playhead)',
  deleteRight: 'Delete right of playhead (trim end to playhead)',
  markIn: 'Set In point',
  markOut: 'Set Out point',
  clearRange: 'Clear In/Out',
  playRange: 'Play In/Out range',
  toggleMagnet: 'Toggle main-track magnet',
  toggleLinkage: 'Toggle linkage',
  shuttleReverse: 'Shuttle: play backwards (repeat for faster)',
  shuttleStop: 'Shuttle: stop',
  shuttleForward: 'Shuttle: play forwards (repeat for faster)',
  renameClip: 'Rename clip',
  separateAudio: 'Separate / restore audio'
}

const SET = new Set<string>(TIMELINE_COMMANDS)
export function isTimelineCommand(cmd: CommandId): cmd is TimelineCommandId {
  return SET.has(cmd)
}

function report(r: { ok: boolean; error?: string }): boolean {
  if (!r.ok && r.error) toast(r.error, 'error')
  return r.ok
}

/** Q / W: trim the selected clip(s), or the clip under the playhead, to the playhead. */
export function deleteToPlayhead(side: TrimSide): void {
  const st = s()
  st.setPlaying(false)
  const t = st.playhead
  const p = st.project
  const ids = trimTargets(p, t, st.selection.clipIds, st.selection.trackId)
  if (!ids.length) return toast(st.selection.clipIds.length ? 'Put the playhead inside the selected clip' : 'Put the playhead over a clip to trim it')
  const magnet = magnetOn(p)
  const mainId = mainTrack(p)?.id
  const ripples = new Set<Id>()
  const r = st.apply(side === 'left' ? 'Delete left' : 'Delete right', (d) =>
    trimToPlayhead(d, ids, t, side, {
      ripple: (c) => {
        const on = st.rippleMode || (magnet && c.trackId === mainId)
        if (on) ripples.add(c.id)
        return on
      }
    })
  )
  if (!report(r)) return
  // After a ripple Delete left, what was under the playhead now starts the clip: follow it.
  if (side === 'left' && ripples.size) {
    const starts = [...ripples].map((id) => s().project.clips[id]?.start).filter((x): x is number => x !== undefined)
    if (starts.length) s().setPlayhead(Math.min(...starts))
  }
}

/** Delete with a gap selected (and no clips): close the gap. Returns true if it handled the key. */
export function deleteSelectedGap(): boolean {
  const gap = useTimelineUi.getState().gap
  const st = s()
  if (!gap || st.selection.clipIds.length) return false
  useTimelineUi.getState().selectGap(null)
  if (!gapAt(st.project, gap.trackId, gap.t)) return false
  report(st.apply('Close gap', (d) => closeGap(d, gap.trackId, gap.t)))
  return true
}

function shuttle(dir: 1 | -1): void {
  const st = s()
  const rate = st.playRate
  if (!st.playing || Math.sign(rate) !== dir) {
    const end = projectDuration(st.project)
    if (dir < 0 && st.playhead <= 0) return toast('Already at the start')
    if (dir > 0 && st.playhead >= end) st.setPlayhead(0)
    st.setPlayRate(dir)
    if (!st.playing) st.setPlaying(true)
  } else {
    st.setPlayRate(dir * Math.min(8, Math.abs(rate) * 2))
  }
  const now = s().playRate
  if (now !== 1) toast(now < 0 ? `Playing backwards ${-now}×` : `Playing ${now}×`)
}

/** Separate the audio of the selected videos, or restore it when every selected video's audio is already separate. */
function toggleSeparateAudio(): void {
  const st = s()
  const vids = st.selection.clipIds.map((id) => st.project.clips[id]).filter((c) => c?.type === 'video')
  if (!vids.length) return toast('Select a video clip to separate its audio')
  const attached = vids.filter((v) => v.type === 'video' && !v.audioDetached && !v.freezeFrame)
  if (attached.length) report(st.apply('Separate audio', (d) => attached.forEach((v) => void separateAudio(d, v.id))))
  else report(st.apply('Restore audio', (d) => vids.forEach((v) => restoreAudio(d, v.id))))
}

export function runTimelineCommand(cmd: TimelineCommandId): void {
  const st = s()
  const fps = st.project.settings.fps
  switch (cmd) {
    case 'deleteLeft':
      return deleteToPlayhead('left')
    case 'deleteRight':
      return deleteToPlayhead('right')
    case 'markIn': {
      const r = st.apply('Set In', (d) => setRangeIn(d, st.playhead))
      if (report(r) && r.ok) toast(`In ${formatTimecode(r.value.in, fps)} · Out ${formatTimecode(r.value.out, fps)}`)
      return
    }
    case 'markOut': {
      const r = st.apply('Set Out', (d) => setRangeOut(d, st.playhead))
      if (report(r) && r.ok) toast(`In ${formatTimecode(r.value.in, fps)} · Out ${formatTimecode(r.value.out, fps)}`)
      return
    }
    case 'clearRange':
      if (!timelineRange(st.project)) return
      report(st.apply('Clear In/Out', (d) => clearRange(d)))
      return toast('In/Out cleared')
    case 'playRange': {
      const range = timelineRange(st.project)
      if (!range) return toast('Set an In point (I) and an Out point (O) first')
      st.setPlaying(false)
      st.setPlayRate(1)
      st.setPlayhead(range.in)
      playback.stopAt = range.out
      st.setPlaying(true)
      // Playback stops at the Out point (it clears stopAt when it stops or the user seeks).
      if (!s().playing) playback.stopAt = null
      return
    }
    case 'toggleMagnet': {
      const on = !magnetOn(st.project)
      if (report(st.apply(on ? 'Main track magnet on' : 'Main track magnet off', (d) => setMainMagnet(d, on))))
        toast(on ? 'Main track magnet on: the main track stays gap-free' : 'Main track magnet off')
      return
    }
    case 'toggleLinkage': {
      const on = !linkageOn(st.project)
      if (report(st.apply(on ? 'Linkage on' : 'Linkage off', (d) => setLinkage(d, on))))
        toast(on ? 'Linkage on: clips above a main-track clip move with it' : 'Linkage off')
      return
    }
    case 'shuttleForward':
      return shuttle(1)
    case 'shuttleReverse':
      return shuttle(-1)
    case 'shuttleStop':
      st.setPlaying(false)
      st.setPlayRate(1)
      return
    case 'renameClip': {
      const ids = st.selection.clipIds
      if (ids.length !== 1) return toast('Select one clip to rename')
      return useTimelineUi.getState().startRename(ids[0])
    }
    case 'separateAudio':
      return toggleSeparateAudio()
  }
}
