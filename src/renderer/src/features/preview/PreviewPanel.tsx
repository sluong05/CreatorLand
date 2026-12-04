import { ChevronLeft, ChevronRight, Maximize, Pause, Play, SkipBack } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { resolveFrame } from '@core/composition/resolve'
import { ASPECT_PRESETS } from '@core/model/factories'
import { projectDuration } from '@core/model/queries'
import { formatTimecode } from '@core/model/time'
import type { AspectPreset } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { runCommand } from '../../app/commands'
import { IconButton } from '../../ui/IconButton'
import { drawFrame } from './drawFrame'
import { measureText } from './textLayout'
import { usePlaybackClock } from './usePlaybackClock'

const ASPECTS: AspectPreset[] = ['16:9', '9:16', '1:1', '4:3', '21:9']

function useElementSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  return size
}

export function PreviewPanel() {
  usePlaybackClock()
  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stage = useElementSize(stageRef)
  const project = useEditor((s) => s.project)
  const playhead = useEditor((s) => s.playhead)
  const playing = useEditor((s) => s.playing)
  const [redraw, setRedraw] = useState(0)
  const { width: W, height: H, fps, aspectPreset } = project.settings
  const duration = projectDuration(project)

  // Fit the canvas into the stage, keeping the project aspect ratio.
  const pad = 16
  const scale = Math.max(0.01, Math.min((stage.width - pad * 2) / W, (stage.height - pad * 2) / H))
  const cssW = Math.floor(W * scale)
  const cssH = Math.floor(H * scale)
  const dpr = window.devicePixelRatio || 1

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx || cssW <= 0) return
    const frame = resolveFrame(project, playhead, { measureText })
    drawFrame(ctx, frame, scale * dpr, {
      pathFor: (id) => project.media[id]?.path,
      invalidate: () => setRedraw((n) => n + 1)
    })
  }, [project, playhead, scale, dpr, cssW, redraw])

  const setAspect = (preset: AspectPreset) => {
    if (preset === 'custom') return
    editorStore.getState().apply(`Aspect ratio ${preset}`, (p) => {
      p.settings.aspectPreset = preset
      p.settings.width = ASPECT_PRESETS[preset].width
      p.settings.height = ASPECT_PRESETS[preset].height
    })
  }

  return (
    <section className="panel preview" aria-label="Preview">
      <div className="panel__header">
        <span className="panel__title">Player</span>
        <div className="panel__header-actions">
          <select value={aspectPreset} onChange={(e) => setAspect(e.target.value as AspectPreset)} aria-label="Aspect ratio" data-tooltip="Project aspect ratio">
            {ASPECTS.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
            {aspectPreset === 'custom' && <option value="custom">Custom</option>}
          </select>
          <span className="preview__res mono">
            {W}×{H} · {fps}fps
          </span>
        </div>
      </div>
      <div className="preview__stage" ref={stageRef} onMouseDown={() => editorStore.getState().clearSelection()}>
        <canvas
          ref={canvasRef}
          className="preview__canvas"
          width={Math.max(1, Math.round(cssW * dpr))}
          height={Math.max(1, Math.round(cssH * dpr))}
          style={{ width: cssW, height: cssH }}
        />
      </div>
      <div className="transport">
        <span className="transport__time mono">
          <span className="transport__current">{formatTimecode(playhead, fps)}</span>
          <span className="transport__total"> / {formatTimecode(duration, fps)}</span>
        </span>
        <div className="transport__controls">
          <IconButton icon={<SkipBack size={15} />} label="Go to start" shortcut="Home" onClick={() => runCommand('jumpStart')} />
          <IconButton icon={<ChevronLeft size={16} />} label="Previous frame" shortcut="←" onClick={() => runCommand('frameBack')} />
          <IconButton
            icon={playing ? <Pause size={18} /> : <Play size={18} />}
            label={playing ? 'Pause' : 'Play'}
            shortcut="Space"
            className="transport__play"
            onClick={() => runCommand('playPause')}
            disabled={duration === 0}
          />
          <IconButton icon={<ChevronRight size={16} />} label="Next frame" shortcut="→" onClick={() => runCommand('frameForward')} />
        </div>
        <div className="transport__right">
          <IconButton
            icon={<Maximize size={14} />}
            label="Fullscreen preview"
            onClick={() => void stageRef.current?.requestFullscreen?.()}
          />
        </div>
      </div>
    </section>
  )
}
