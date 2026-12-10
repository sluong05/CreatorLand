/**
 * The keyframe diamond shown next to an animatable property (CapCut-style):
 *  - filled: every property in `paths` has a key at the playhead (click removes them)
 *  - outlined accent: the property is animated, no key here (click adds one)
 *  - grey outline: not animated (click starts animating it)
 * Small arrows jump the playhead to the previous/next key of these properties.
 */
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { adjacentKeyframeTime, keyframeAt } from '@core/model/keyframes'
import { toggleKeyframes } from '@core/timeline/keyframeOps'
import type { Clip } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { applyKf, clipLocal } from './keyframeState'
import { noteKeyframeGroup } from './keyframeKeys'
import './keyframes.css'

export function DiamondIcon({ filled, size = 11 }: { filled: boolean; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" aria-hidden="true">
      <path d="M6 1 L11 6 L6 11 L1 6 Z" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  )
}

interface Props {
  clip: Clip
  paths: readonly string[]
  /** Property name for tooltips, e.g. "Position". */
  label: string
  /** Show previous/next key arrows when the property is animated. */
  nav?: boolean
}

export function KeyframeButton({ clip, paths, label, nav = true }: Props) {
  const playhead = useEditor((s) => s.playhead)
  const { local, inside } = clipLocal(clip, playhead)
  const animated = paths.some((p) => (clip.keyframes[p]?.length ?? 0) > 0)
  const here = animated && paths.every((p) => keyframeAt(clip.keyframes[p], local))
  const prev = animated ? adjacentKeyframeTime(clip.keyframes, paths, local, -1) : undefined
  const next = animated ? adjacentKeyframeTime(clip.keyframes, paths, local, 1) : undefined
  const state = here ? 'on' : animated ? 'animated' : 'off'
  const tip = !inside ? 'Move the playhead over this clip to add keyframes' : here ? `Remove ${label} keyframe` : `Add ${label} keyframe`
  const jump = (t: number | undefined) => t !== undefined && editorStore.getState().setPlayhead(clip.start + t)
  return (
    <span className="kf-btn-group">
      {nav && animated && (
        <button type="button" className="kf-nav" disabled={prev === undefined} onClick={() => jump(prev)} aria-label={`Previous ${label} keyframe`} data-tooltip={`Previous ${label} keyframe`}>
          <ChevronLeft size={11} />
        </button>
      )}
      <button
        type="button"
        className={`kf-btn kf-btn--${state}`}
        disabled={!inside}
        aria-pressed={here}
        aria-label={tip}
        data-tooltip={tip}
        data-kf-paths={paths.join(',')}
        onClick={() => {
          noteKeyframeGroup(paths, label)
          applyKf(here ? 'Remove keyframe' : 'Add keyframe', (p) => toggleKeyframes(p, clip.id, paths, local))
        }}
      >
        <DiamondIcon filled={here} />
      </button>
      {nav && animated && (
        <button type="button" className="kf-nav" disabled={next === undefined} onClick={() => jump(next)} aria-label={`Next ${label} keyframe`} data-tooltip={`Next ${label} keyframe`}>
          <ChevronRight size={11} />
        </button>
      )}
    </span>
  )
}
