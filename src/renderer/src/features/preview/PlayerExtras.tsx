/**
 * Player additions of stream 3A:
 *  - EX-015 snapshot: a camera button that saves the frame at the playhead as
 *    a PNG through the export queue (the same render as a PNG export of that
 *    frame, so the files are identical).
 *  - PF-016 fps meter: frames drawn per second and frames skipped while playing.
 *  - KB-034 rulers and guides: rulers along the top and left of the canvas in
 *    project pixels; drag from a ruler to add a guide, drag a guide to move it,
 *    drag it off the canvas (or double-click it) to remove it. Guides are saved
 *    in the project and layers snap to them.
 */
import { Camera } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { addGuide, moveGuide, removeGuide } from '@core/composition/guides'
import { defaultExportSettings, normalizeSettings } from '@shared/export'
import { formatTimecode, US_PER_SECOND } from '@core/model/time'
import { rootView } from '@core/timeline/compound'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { api } from '../../platform/api'
import { IconButton } from '../../ui/IconButton'
import { useExport } from '../export/exportStore'
import { SNAPSHOT_EVENT } from '../../app/events3a'
import { usePreviewSettings } from './previewSettings'
import { playerFrameStats } from './frameStats'

/** Save the frame at the playhead as PNG (one-frame PNG export, queued like any export). */
export async function snapshotFrame(): Promise<boolean> {
  const st = editorStore.getState()
  st.setPlaying(false)
  const project = rootView(st.project)
  const fps = project.settings.fps
  const t = Math.min(st.playhead, Math.max(0, Object.values(project.clips).reduce((e, c) => Math.max(e, c.start + c.duration), 0) - 1))
  const frame = Math.max(1, Math.round(US_PER_SECOND / fps))
  const settings = normalizeSettings({ ...defaultExportSettings(project, { start: Math.max(0, t), end: Math.max(0, t) + frame }), format: 'png', frameMode: 'single', includeAudio: false })
  const name = `${project.name || 'Frame'} ${formatTimecode(t, fps).replace(/:/g, '-')}`
  const out = await api.export.chooseOutput(name, 'png')
  if (!out) return false
  const r = await api.export.start(project, { ...settings, outputPath: out })
  if (!r.ok) {
    toast(r.error, 'error')
    return false
  }
  toast(`Saving frame ${formatTimecode(t, fps)} as ${r.value.name}`, 'success')
  void useExport.getState().refresh()
  return true
}

export function SnapshotButton() {
  useEffect(() => {
    const h = () => void snapshotFrame()
    window.addEventListener(SNAPSHOT_EVENT, h)
    return () => window.removeEventListener(SNAPSHOT_EVENT, h)
  }, [])
  return <IconButton icon={<Camera size={14} />} label="Save this frame as PNG" className="preview__snapshot" onClick={() => void snapshotFrame()} />
}

export function FpsMeter() {
  const show = usePreviewSettings((s) => s.showFps === true)
  const playing = useEditor((s) => s.playing)
  const fps = useEditor((s) => s.project.settings.fps)
  const [v, setV] = useState({ fps: 0, dropped: 0 })
  useEffect(() => {
    if (!show) return
    const id = setInterval(() => setV({ fps: playerFrameStats.fps(performance.now()), dropped: playerFrameStats.dropped }), 400)
    return () => clearInterval(id)
  }, [show])
  if (!show) return null
  const low = playing && v.fps > 0 && v.fps < fps * 0.9
  return (
    <div className={`preview__fps mono${low ? ' is-low' : ''}`} data-testid="fps-meter" data-fps={v.fps.toFixed(1)} data-dropped={v.dropped} title="Frames the player drew per second while playing, and timeline frames it skipped">
      {playing ? `${v.fps.toFixed(1)} / ${fps} fps` : `${fps} fps`} · {v.dropped} dropped
    </div>
  )
}

const RULER = 14

/** Tick step in project px so labels are ~60 css px apart. */
function rulerStep(viewScale: number): number {
  const target = 60 / Math.max(1e-3, viewScale)
  return [10, 20, 50, 100, 200, 250, 500, 1000, 2000].find((s) => s >= target) ?? 5000
}

export function PreviewRulers({ width, height, viewScale }: { width: number; height: number; viewScale: number }) {
  const show = usePreviewSettings((s) => s.showRulers === true)
  const showGuides = usePreviewSettings((s) => s.showGuides !== false)
  const guides = useEditor((s) => s.project.settings.guides)
  const W = useEditor((s) => s.project.settings.width)
  const H = useEditor((s) => s.project.settings.height)
  const wrap = useRef<HTMLDivElement>(null)
  const [ghost, setGhost] = useState<{ axis: 'x' | 'y'; pos: number } | null>(null)
  if (!show && !(showGuides && guides?.length)) return null

  /** Pointer → 0..1 along the axis (may fall outside). */
  const posOf = (e: { clientX: number; clientY: number }, axis: 'x' | 'y') => {
    const r = wrap.current!.getBoundingClientRect()
    return axis === 'x' ? (e.clientX - r.left) / Math.max(1, r.width) : (e.clientY - r.top) / Math.max(1, r.height)
  }
  const inside = (v: number) => v >= 0 && v <= 1

  /** Drag from a ruler: a new guide where the pointer is released on the canvas. */
  const fromRuler = (axis: 'x' | 'y') => (e: React.PointerEvent) => {
    e.preventDefault()
    e.stopPropagation()
    const el = e.currentTarget as HTMLElement
    el.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent) => setGhost({ axis, pos: posOf(ev, axis) })
    const up = (ev: PointerEvent) => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      setGhost(null)
      const pos = posOf(ev, axis)
      if (!inside(pos)) return
      const r = editorStore.getState().apply('Add guide', (p) => void addGuide(p, axis, pos))
      if (!r.ok) toast(r.error, 'error')
      else if (usePreviewSettings.getState().showGuides === false) usePreviewSettings.getState().set({ showGuides: true })
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
  }

  /** Drag an existing guide; off the canvas removes it. One undo step per drag. */
  const dragGuide = (id: string, axis: 'x' | 'y') => (e: React.PointerEvent) => {
    e.preventDefault()
    e.stopPropagation()
    const el = e.currentTarget as HTMLElement
    el.setPointerCapture(e.pointerId)
    const key = `guide-${id}-${Date.now()}`
    const move = (ev: PointerEvent) => {
      const pos = posOf(ev, axis)
      if (inside(pos)) editorStore.getState().apply('Move guide', (p) => moveGuide(p, id, pos), { mergeKey: key })
      setGhost(inside(pos) ? null : { axis, pos })
    }
    const up = (ev: PointerEvent) => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      setGhost(null)
      if (!inside(posOf(ev, axis))) editorStore.getState().apply('Remove guide', (p) => removeGuide(p, id), { mergeKey: key })
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
  }

  const step = rulerStep(viewScale)
  const ticks = (len: number) => {
    const out: number[] = []
    for (let v = 0; v <= len; v += step) out.push(v)
    return out
  }
  return (
    <div className="preview-rulers" ref={wrap} style={{ width, height }} data-testid="preview-rulers">
      {show && (
        <>
          <div className="preview-rulers__top" style={{ height: RULER, top: -RULER }} onPointerDown={fromRuler('y')} data-testid="ruler-top" title="Drag down onto the picture to add a horizontal guide">
            {ticks(W).map((v) => (
              <span key={v} className="preview-rulers__tick" style={{ left: v * viewScale }}>
                {v}
              </span>
            ))}
          </div>
          <div className="preview-rulers__left" style={{ width: RULER, left: -RULER }} onPointerDown={fromRuler('x')} data-testid="ruler-left" title="Drag right onto the picture to add a vertical guide">
            {ticks(H).map((v) => (
              <span key={v} className="preview-rulers__tick preview-rulers__tick--v" style={{ top: v * viewScale }}>
                {v}
              </span>
            ))}
          </div>
        </>
      )}
      {showGuides &&
        (guides ?? []).map((g) => (
          <div
            key={g.id}
            className={`preview-guide preview-guide--${g.axis}`}
            style={g.axis === 'x' ? { left: g.pos * width } : { top: g.pos * height }}
            data-testid="preview-guide"
            data-axis={g.axis}
            data-pos={g.pos}
            title={`${g.axis === 'x' ? 'x' : 'y'} = ${Math.round(g.pos * (g.axis === 'x' ? W : H))} px. Drag to move, drag off the picture or double-click to remove`}
            onPointerDown={dragGuide(g.id, g.axis)}
            onDoubleClick={() => editorStore.getState().apply('Remove guide', (p) => removeGuide(p, g.id))}
          />
        ))}
      {ghost && <div className={`preview-guide preview-guide--${ghost.axis} is-ghost${inside(ghost.pos) ? '' : ' is-out'}`} style={ghost.axis === 'x' ? { left: ghost.pos * width } : { top: ghost.pos * height }} />}
    </div>
  )
}
