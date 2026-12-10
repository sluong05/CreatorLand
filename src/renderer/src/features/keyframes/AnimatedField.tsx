/**
 * A NumberField bound to an animatable clip property: shows the value at the
 * playhead (keyframes evaluated) and edits through `setAnimatable`, so an
 * animated property gets a keyframe at the playhead instead of losing its
 * animation. A keyframe diamond sits next to it.
 */
import { evaluateProperty } from '@core/model/keyframes'
import { setAnimatable } from '@core/composition/canvasEdit'
import type { Clip, Id, VisualClip } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { NumberField } from '../../ui/NumberField'
import { KeyframeButton } from './KeyframeButton'
import { applyKf, clipLocal } from './keyframeState'
import { noteKeyframeGroup } from './keyframeKeys'

/** Write `value` to `path` on clip `id` at the current playhead (keyframe if animated). */
export function setAnimatedValue(id: Id, label: string, path: string, value: number, mergeKey: string, also?: (c: Clip, local: number) => void): void {
  const playhead = editorStore.getState().playhead
  applyKf(
    label,
    (p) => {
      const c = p.clips[id]
      if (!c) return
      const { local } = clipLocal(c, playhead)
      setAnimatable(c as VisualClip, path, value, local)
      also?.(c, local)
    },
    mergeKey
  )
}

interface Props {
  clip: Clip
  path: string
  label: string
  /** Undo label, defaults to `label`. */
  undoLabel?: string
  /** Paths toggled together by the diamond (defaults to [path]). */
  keyPaths?: readonly string[]
  /** Property name for the diamond's tooltip (defaults to `label`). */
  keyLabel?: string
  /** Show the diamond (default true). Group rows put one diamond on the first field. */
  diamond?: boolean
  min?: number
  max?: number
  step?: number
  precision?: number
  suffix?: string
  displayScale?: number
  /** Custom write (e.g. keep aspect); defaults to setting `path`. */
  onChange?(value: number, gestureKey: string): void
}

export function AnimatedField({ clip, path, label, undoLabel, keyLabel, keyPaths, diamond = true, onChange, ...field }: Props) {
  const playhead = useEditor((s) => s.playhead)
  const { local } = clipLocal(clip, playhead)
  const value = evaluateProperty(clip, path, Math.min(local, Math.max(0, clip.duration - 1))) ?? 0
  return (
    // ⌥K keyframes the group the user last touched (KB-031).
    <div className="kf-field" onFocusCapture={() => noteKeyframeGroup(keyPaths ?? [path], keyLabel ?? label)} onPointerDownCapture={() => noteKeyframeGroup(keyPaths ?? [path], keyLabel ?? label)}>
      <NumberField label={label} value={value} {...field} onChange={onChange ?? ((v, k) => setAnimatedValue(clip.id, undoLabel ?? label, path, v, k))} />
      {diamond && <KeyframeButton clip={clip} paths={keyPaths ?? [path]} label={keyLabel ?? label} nav={false} />}
    </div>
  )
}
