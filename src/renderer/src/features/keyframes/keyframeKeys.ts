/**
 * Keyboard keyframing (KB-031) and the keyframe clipboard (KF-010).
 *  - The property group the user last touched in the properties panel (a
 *    field or its diamond) is remembered; ⌥K adds or removes a keyframe for
 *    that group at the playhead on the selected clip. With nothing touched
 *    yet it uses the clip's main group (transform for visuals, volume for sound).
 *  - ⌥[ / ⌥] jump to the selected clip's previous / next keyframe.
 *  - ⌘C with timeline diamonds selected copies those keys; ⌘V then pastes
 *    them on the selected clip at the playhead (same relative timing).
 */
import { adjacentKeyframeTime, keyframeAt } from '@core/model/keyframes'
import { toggleKeyframes } from '@core/timeline/keyframeOps'
import { copyKeyframes, pasteKeyframes, type CopiedKeyframe } from '@core/timeline/keyframeClipboard'
import type { Clip } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { applyKf, useKeyframeSelection } from './keyframeState'

export interface KeyframeGroup {
  paths: readonly string[]
  label: string
}

let lastGroup: KeyframeGroup | null = null

/** Remember the property group the user is working on (called by fields and diamonds). */
export function noteKeyframeGroup(paths: readonly string[], label: string): void {
  if (paths.length) lastGroup = { paths: [...paths], label }
}

export function lastKeyframeGroup(): KeyframeGroup | null {
  return lastGroup
}

const TRANSFORM: KeyframeGroup = {
  paths: ['visual.transform.x', 'visual.transform.y', 'visual.transform.scaleX', 'visual.transform.scaleY', 'visual.transform.rotation', 'visual.opacity'],
  label: 'Transform'
}
const VOLUME: KeyframeGroup = { paths: ['audio.volume'], label: 'Volume' }

/** The group ⌥K acts on for `clip`: the last touched one if this clip has it, else a sensible default. */
export function keyframeGroupFor(clip: Clip): KeyframeGroup | null {
  const has = (path: string) => path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), clip) !== undefined
  if (lastGroup && lastGroup.paths.every((p) => has(p) || (p.startsWith('visual.color.') && 'visual' in clip))) return lastGroup
  if ('visual' in clip && clip.type !== 'adjustment') return TRANSFORM
  if ('audio' in clip) return VOLUME
  return null
}

function selectedClip(): Clip | null {
  const st = editorStore.getState()
  const ids = st.selection.clipIds
  if (ids.length !== 1) return null
  return st.project.clips[ids[0]] ?? null
}

/** ⌥K: add (or remove, when all keyed) keyframes for the active group at the playhead. */
export function toggleKeyframeAtPlayhead(): void {
  const clip = selectedClip()
  if (!clip) return toast('Select one clip to keyframe')
  const st = editorStore.getState()
  const local = st.playhead - clip.start
  if (local < 0 || local > clip.duration) return toast('Move the playhead over the selected clip')
  const group = keyframeGroupFor(clip)
  if (!group) return toast('This clip has nothing to keyframe')
  const allKeyed = group.paths.every((p) => keyframeAt(clip.keyframes[p], local))
  const added = applyKf(allKeyed ? 'Remove keyframe' : 'Add keyframe', (p) => toggleKeyframes(p, clip.id, group.paths, local))
  if (added !== undefined) toast(added ? `${group.label} keyframe added` : `${group.label} keyframe removed`)
}

/** ⌥[ / ⌥]: move the playhead to the selected clip's previous / next keyframe (any property). */
export function jumpToKeyframe(dir: -1 | 1): void {
  const clip = selectedClip()
  if (!clip) return toast('Select a clip to step through its keyframes')
  const st = editorStore.getState()
  const t = adjacentKeyframeTime(clip.keyframes, Object.keys(clip.keyframes), st.playhead - clip.start, dir)
  if (t === undefined) return toast(Object.keys(clip.keyframes).length ? (dir < 0 ? 'No earlier keyframe' : 'No later keyframe') : 'This clip has no keyframes')
  st.setPlaying(false)
  st.setPlayhead(clip.start + t)
}

// ---------------------------------------------------------------------------
// Clipboard
// ---------------------------------------------------------------------------

let clipboard: CopiedKeyframe[] = []
/** What ⌘V pastes: the last thing copied (clips or keyframes). */
let lastCopied: 'clips' | 'keyframes' = 'clips'

export function keyframeClipboard(): readonly CopiedKeyframe[] {
  return clipboard
}

/** Clips were copied (⌘C, ⌘X): ⌘V pastes clips again. */
export function noteClipsCopied(): void {
  lastCopied = 'clips'
}

/** ⌘C with diamonds selected: copy them. Returns false when no keys are selected. */
export function copySelectedKeyframes(): boolean {
  const { clipId, refs } = useKeyframeSelection.getState()
  const clip = clipId ? editorStore.getState().project.clips[clipId] : undefined
  if (!clip || !refs.length) return false
  const keys = copyKeyframes(clip, refs)
  if (!keys.length) return false
  clipboard = keys
  lastCopied = 'keyframes'
  toast(`Copied ${keys.length} keyframe${keys.length > 1 ? 's' : ''}`)
  return true
}

/** ⌘V after copying keyframes: paste them on the selected clip at the playhead. Returns false when clips should paste instead. */
export function pasteKeyframesIfCopied(): boolean {
  if (lastCopied !== 'keyframes' || !clipboard.length) return false
  const st = editorStore.getState()
  const clip = selectedClip()
  if (!clip) {
    toast('Select one clip, then paste the keyframes at the playhead')
    return true
  }
  const r = applyKf('Paste keyframes', (p) => pasteKeyframes(p, clip.id, clipboard, st.playhead - clip.start))
  if (r) toast(`Pasted ${r.pasted} keyframe${r.pasted > 1 ? 's' : ''}${r.skipped ? ` (${r.skipped} skipped: not on this clip or past its end)` : ''}`)
  return true
}
