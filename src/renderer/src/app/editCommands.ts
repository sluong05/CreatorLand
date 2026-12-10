/**
 * Editing commands added in stream 2C: skimming, select/blade tools, select
 * left/right of the playhead, split all tracks, frame nudge, group/ungroup,
 * enable/disable, link/unlink audio, insert/overwrite drop mode, keyframe
 * keys and fullscreen preview. `runCommand` (commands.ts) routes these ids here.
 */
import { formatTimecode } from '@core/model/time'
import { groupClips, setClipsEnabled, ungroupClips } from '@core/timeline/operations'
import { clipsBeside, linkAction, linkAudio, nudgeClips, splitAllAt, unlinkAudio } from '@core/timeline/editTools'
import { editorStore } from '../state/editor'
import { toast } from '../state/ui'
import type { CommandId } from '../platform/shortcuts'
import { useEditModes } from '../features/timeline/editModes'
import { jumpToKeyframe, toggleKeyframeAtPlayhead } from '../features/keyframes/keyframeKeys'

const s = () => editorStore.getState()

export const EDIT_COMMANDS = [
  'toggleSkimming',
  'toolSelect',
  'toolBlade',
  'selectLeft',
  'selectRight',
  'splitAll',
  'nudgeLeft',
  'nudgeRight',
  'nudgeLeftMore',
  'nudgeRightMore',
  'group',
  'ungroup',
  'toggleEnabled',
  'toggleLink',
  'toggleDropMode',
  'toggleKeyframe',
  'prevKeyframe',
  'nextKeyframe',
  'fullscreenPreview'
] as const satisfies readonly CommandId[]

export type EditCommandId = (typeof EDIT_COMMANDS)[number]

export const editCommandLabels: Record<EditCommandId, string> = {
  toggleSkimming: 'Toggle skimming (preview the frame under the pointer)',
  toolSelect: 'Select tool',
  toolBlade: 'Blade tool (click a clip to cut it; ⇧ cuts every track)',
  selectLeft: 'Select everything left of the playhead',
  selectRight: 'Select everything right of the playhead',
  splitAll: 'Split all tracks at playhead',
  nudgeLeft: 'Nudge clip one frame left',
  nudgeRight: 'Nudge clip one frame right',
  nudgeLeftMore: 'Nudge clip ten frames left',
  nudgeRightMore: 'Nudge clip ten frames right',
  group: 'Group clips',
  ungroup: 'Ungroup clips',
  toggleEnabled: 'Enable / disable clip',
  toggleLink: 'Link / unlink video and its separated audio',
  toggleDropMode: 'Toggle insert / overwrite on the main track',
  toggleKeyframe: 'Add / remove keyframe at playhead',
  prevKeyframe: 'Previous keyframe',
  nextKeyframe: 'Next keyframe',
  fullscreenPreview: 'Fullscreen preview'
}

/** Ask the player to enter or leave fullscreen (PreviewPanel handles it). */
export const FULLSCREEN_PREVIEW_EVENT = 'creatorland:fullscreen-preview'

const SET = new Set<string>(EDIT_COMMANDS)
export function isEditCommand(cmd: CommandId): cmd is EditCommandId {
  return SET.has(cmd)
}

function report(r: { ok: boolean; error?: string }): boolean {
  if (!r.ok && r.error) toast(r.error, 'error')
  return r.ok
}

function nudge(frames: number): void {
  const st = s()
  const ids = st.selection.clipIds.filter((id) => st.project.clips[id])
  if (!ids.length) return toast('Select a clip to nudge')
  st.setPlaying(false)
  // Repeated presses on the same clips are one undo step.
  report(st.apply(Math.abs(frames) > 1 ? `Nudge ${Math.abs(frames)} frames` : 'Nudge one frame', (p) => void nudgeClips(p, ids, frames, p.settings.fps), { mergeKey: `nudge:${[...ids].sort().join(',')}` }))
}

export function runEditCommand(cmd: EditCommandId): void {
  const st = s()
  const fps = st.project.settings.fps
  const ids = st.selection.clipIds.filter((id) => st.project.clips[id])
  const modes = useEditModes.getState()
  switch (cmd) {
    case 'toggleSkimming': {
      const on = !modes.skimming
      modes.setSkimming(on)
      if (!on) modes.setHover(null)
      return toast(on ? 'Skimming on: hover over the timeline to preview' : 'Skimming off')
    }
    case 'toolSelect':
      return modes.setTool('select')
    case 'toolBlade':
      modes.setTool(modes.tool === 'blade' ? 'select' : 'blade')
      if (useEditModes.getState().tool === 'blade') toast('Blade: click a clip to cut it there (⇧ cuts every track). A or Esc returns to Select')
      return
    case 'selectLeft':
    case 'selectRight': {
      const side = cmd === 'selectLeft' ? 'left' : 'right'
      const found = clipsBeside(st.project, st.playhead, side)
      st.select(found, { expandGroups: false })
      return toast(found.length ? `Selected ${found.length} clip${found.length > 1 ? 's' : ''} ${side} of ${formatTimecode(st.playhead, fps)}` : `Nothing ${side} of the playhead`)
    }
    case 'splitAll': {
      st.setPlaying(false)
      const r = st.apply('Split all tracks', (p) => splitAllAt(p, st.playhead))
      if (r.ok && !r.value.length) toast('Nothing under the playhead to split')
      return void report(r)
    }
    case 'nudgeLeft':
      return nudge(-1)
    case 'nudgeRight':
      return nudge(1)
    case 'nudgeLeftMore':
      return nudge(-10)
    case 'nudgeRightMore':
      return nudge(10)
    case 'group':
      if (ids.length < 2) return toast('Select at least two clips to group')
      if (report(st.apply('Group', (p) => void groupClips(p, ids)))) toast(`Grouped ${ids.length} clips`)
      return
    case 'ungroup':
      if (!ids.some((id) => st.project.clips[id].groupId)) return toast('The selection is not grouped')
      if (report(st.apply('Ungroup', (p) => ungroupClips(p, ids)))) toast('Ungrouped')
      return
    case 'toggleEnabled': {
      if (!ids.length) return toast('Select a clip to enable or disable')
      const enable = !ids.every((id) => st.project.clips[id].enabled)
      report(st.apply(enable ? 'Enable clip' : 'Disable clip', (p) => setClipsEnabled(p, ids, enable)))
      return
    }
    case 'toggleLink': {
      const a = linkAction(st.project, ids)
      if (!a) return toast('Select a video and its separated audio to link or unlink them')
      if (a.kind === 'unlink') {
        if (report(st.apply('Unlink audio', (p) => void unlinkAudio(p, ids)))) toast('Audio unlinked: it now moves on its own')
      } else if (report(st.apply('Link audio', (p) => void linkAudio(p, ids)))) toast('Audio linked to its video')
      return
    }
    case 'toggleDropMode': {
      const next = modes.dropMode === 'insert' ? 'overwrite' : 'insert'
      modes.setDropMode(next)
      return toast(next === 'insert' ? 'Main track drops insert (push the rest right). Hold ⇧ to overwrite' : 'Main track drops overwrite what is there. Hold ⇧ to insert')
    }
    case 'toggleKeyframe':
      return toggleKeyframeAtPlayhead()
    case 'prevKeyframe':
      return jumpToKeyframe(-1)
    case 'nextKeyframe':
      return jumpToKeyframe(1)
    case 'fullscreenPreview':
      return void window.dispatchEvent(new Event(FULLSCREEN_PREVIEW_EVENT))
  }
}
