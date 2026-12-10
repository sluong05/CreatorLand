/**
 * Render preview commands (PF-006, KB-047): what "Render preview" renders.
 * In/Out range if one is set, else the selected clips' spans, else every
 * heavy section of the timeline.
 */
import { clipEnd } from '@core/model/queries'
import type { Id } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { cancelRender, renderHeavy, renderRange, useRenderCache } from './renderCacheStore'

export function runRenderPreview(): void {
  const st = editorStore.getState()
  const range = st.project.range
  if (range) {
    void renderRange(range.in, range.out, { label: 'Rendering the In/Out range for smooth playback' })
    return
  }
  if (st.selection.clipIds.length) {
    void renderClips(st.selection.clipIds)
    return
  }
  void renderHeavy()
}

/** Render the span of these clips (KB-047 "Pre-process" of a compound clip). */
export function renderClips(ids: readonly Id[], label = 'Rendering the selected clips for smooth playback'): Promise<unknown> {
  const clips = ids.map((id) => editorStore.getState().project.clips[id]).filter((c) => !!c)
  if (!clips.length) return Promise.resolve(toast('Select clips to render'))
  const from = Math.min(...clips.map((c) => c.start))
  const to = Math.max(...clips.map((c) => clipEnd(c)))
  return renderRange(from, to, { label })
}

export function runCancelRender(): void {
  if (!useRenderCache.getState().job) return toast('No render is running')
  cancelRender()
}
