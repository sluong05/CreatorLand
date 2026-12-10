/**
 * Render bar under the ruler (PF-006): rendered sections (played from the
 * render cache), heavy sections that would play smoother rendered, and the
 * sections a running render job is working on. Each run has a text label
 * (title / aria) so the state doesn't depend on colour alone.
 */
import { stateRuns } from '@core/render/renderCache'
import { formatTimecode } from '@core/model/time'
import { toX } from '../timeline/geometry'
import { useRenderCache } from './renderCacheStore'
import './renderCache.css'
import './renderMenus'

const LABEL = { cached: 'Rendered', heavy: 'Heavy, not rendered (Render preview plays it smoothly)', rendering: 'Rendering…' } as const

export function RenderBar({ pps, fps }: { pps: number; fps: number }) {
  const segments = useRenderCache((s) => s.segments)
  const current = useRenderCache((s) => s.current)
  if (!current || !segments.length) return null
  const runs = stateRuns(
    segments
      .filter((s) => s.rendering || s.state === 'cached' || s.state === 'heavy')
      .map((s) => ({ start: s.start, end: s.end, state: s.rendering ? ('unknown' as const) : s.state }))
  )
  if (!runs.length) return null
  return (
    <div className="render-bar" data-testid="render-bar" aria-label="Render status">
      {runs.map((r) => {
        const kind = r.state === 'unknown' ? 'rendering' : (r.state as 'cached' | 'heavy')
        const title = `${LABEL[kind]} · ${formatTimecode(r.start, fps)} – ${formatTimecode(r.end, fps)}`
        return (
          <div
            key={`${r.start}-${kind}`}
            className={`render-bar__run render-bar__run--${kind}`}
            data-state={kind}
            data-start={r.start}
            data-end={r.end}
            style={{ left: toX(r.start, pps), width: Math.max(1, toX(r.end - r.start, pps)) }}
            title={title}
            aria-label={title}
          />
        )
      })}
    </div>
  )
}
