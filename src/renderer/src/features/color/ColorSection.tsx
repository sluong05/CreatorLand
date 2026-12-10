/**
 * "Color" section of the properties panel: HSL per-hue controls, tone curves
 * and lift / gamma / gain color wheels for a visual clip
 * (`VisualProps.color`, math in core/effects/colorGrade.ts). HSL values and
 * wheels are keyframable; curves are a static shape per clip.
 */
import { useRef, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import {
  COLOR_ANIMATABLE_PATHS,
  createColorGrade,
  CURVE_CHANNELS,
  gradeIsNeutral,
  HSL_HUES,
  makeCurve,
  normalizeCurve,
  WHEELS,
  type CurveChannel,
  type WheelKey
} from '@core/effects/colorGrade'
import { evaluateProperty } from '@core/model/keyframes'
import { setAnimatable } from '@core/composition/canvasEdit'
import type { Clip, ColorGrade, CurvePoint, HslHue, Id, VisualClip } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { IconButton } from '../../ui/IconButton'
import { AnimatedField } from '../keyframes/AnimatedField'
import { KeyframeButton } from '../keyframes/KeyframeButton'
import { applyKf, clipLocal } from '../keyframes/keyframeState'
import { ColorMatchPanel } from './ColorTools'
import { ColorPresetsPanel } from './ColorPresets'
import './color.css'

type Tab = 'hsl' | 'curves' | 'wheels' | 'match' | 'presets'

/** Make sure the clip has a color grade object (projects from before color tools have none). */
function ensureColor(c: Clip): ColorGrade | null {
  if (!('visual' in c)) return null
  if (!c.visual.color) c.visual.color = createColorGrade()
  // Grades made before the offset wheel (CO-009) get a neutral one.
  c.visual.color.wheels.offset ??= { x: 0, y: 0, luma: 0 }
  return c.visual.color
}

/** Write an animatable color value at the playhead (keyframe if animated). */
export function setColorValue(id: Id, label: string, path: string, value: number, mergeKey: string): void {
  const playhead = editorStore.getState().playhead
  applyKf(
    label,
    (p) => {
      const c = p.clips[id]
      if (!c || !ensureColor(c)) return
      setAnimatable(c as VisualClip, path, value, clipLocal(c, playhead).local)
    },
    mergeKey
  )
}

export function ColorSection({ clip }: { clip: VisualClip }) {
  const [tab, setTab] = useState<Tab>('hsl')
  const changed = !gradeIsNeutral(clip.visual.color) || COLOR_ANIMATABLE_PATHS.some((p) => clip.keyframes[p]?.length)
  return (
    <div className="prop-section" data-testid="color-section">
      <div className="prop-row">
        <span className="prop-section__title">Color</span>
        <span style={{ marginLeft: 'auto' }}>
          <IconButton
            icon={<RotateCcw size={13} />}
            label="Reset color"
            disabled={!changed}
            onClick={() =>
              applyKf('Reset color', (p) => {
                const c = p.clips[clip.id]
                if (!c || !('visual' in c)) return
                for (const path of COLOR_ANIMATABLE_PATHS) delete c.keyframes[path]
                c.visual.color = createColorGrade()
              })
            }
          />
        </span>
      </div>
      <div className="color-tabs" role="tablist">
        {(
          [
            ['hsl', 'HSL'],
            ['curves', 'Curves'],
            ['wheels', 'Wheels'],
            ['match', 'Match'],
            ['presets', 'Presets']
          ] as const
        ).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'is-on' : ''} data-testid={`color-tab-${k}`} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'hsl' && <HslPanel clip={clip} />}
      {tab === 'curves' && <CurvesPanel clip={clip} />}
      {tab === 'wheels' && <WheelsPanel clip={clip} />}
      {tab === 'match' && <ColorMatchPanel clip={clip} />}
      {tab === 'presets' && <ColorPresetsPanel clip={clip} />}
    </div>
  )
}

// ---------------------------------------------------------------------------
// HSL
// ---------------------------------------------------------------------------

function HslPanel({ clip }: { clip: VisualClip }) {
  const [hue, setHue] = useState<HslHue>('red')
  const playhead = useEditor((s) => s.playhead)
  const { local } = clipLocal(clip, playhead)
  const t = Math.min(local, Math.max(0, clip.duration - 1))
  const def = HSL_HUES.find((h) => h.key === hue)!
  const fields = (['hue', 'saturation', 'lightness'] as const).map((f) => `visual.color.hsl.${hue}.${f}`)
  return (
    <div className="color-hsl">
      <div className="color-hsl__swatches">
        {HSL_HUES.map((h) => {
          const edited = (['hue', 'saturation', 'lightness'] as const).some((f) => {
            const p = `visual.color.hsl.${h.key}.${f}`
            return Math.abs(evaluateProperty(clip, p, t) ?? 0) > 1e-4 || clip.keyframes[p]?.length
          })
          return (
            <button
              key={h.key}
              className={`color-swatch${hue === h.key ? ' is-on' : ''}${edited ? ' is-edited' : ''}`}
              style={{ background: h.swatch }}
              aria-label={h.label}
              data-tooltip={h.label}
              data-testid={`hsl-hue-${h.key}`}
              onClick={() => setHue(h.key)}
            />
          )
        })}
      </div>
      <div className="kf-list">
        {(['hue', 'saturation', 'lightness'] as const).map((f, i) => (
          <AnimatedField
            key={`${hue}-${f}`}
            clip={clip}
            path={fields[i]}
            label={f[0].toUpperCase() + f.slice(1)}
            undoLabel={`${def.label} ${f}`}
            keyLabel={`${def.label} ${f}`}
            displayScale={100}
            min={-1}
            max={1}
            suffix=""
            onChange={(v, k) => setColorValue(clip.id, `${def.label} ${f}`, fields[i], v, k)}
          />
        ))}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Curves
// ---------------------------------------------------------------------------

const CURVE_COLORS: Record<CurveChannel, string> = { master: 'var(--text-0)', red: '#ff5a5a', green: '#3ddc84', blue: '#4f8bff' }
const CURVE_LABELS: Record<CurveChannel, string> = { master: 'RGB', red: 'R', green: 'G', blue: 'B' }
const SIZE = 216
const PAD = 6

function curvePath(pts: CurvePoint[]): string {
  const f = makeCurve(pts)
  const inner = SIZE - PAD * 2
  let d = ''
  for (let i = 0; i <= 64; i++) {
    const x = i / 64
    d += `${i ? 'L' : 'M'}${(PAD + x * inner).toFixed(1)},${(PAD + (1 - f(x)) * inner).toFixed(1)}`
  }
  return d
}

let curveGesture = 0

function CurvesPanel({ clip }: { clip: VisualClip }) {
  const [ch, setCh] = useState<CurveChannel>('master')
  const svgRef = useRef<SVGSVGElement>(null)
  const grade = clip.visual.color ?? createColorGrade()
  const pts = normalizeCurve(grade.curves[ch])
  const inner = SIZE - PAD * 2

  const write = (next: CurvePoint[], label: string, mergeKey: string) =>
    applyKf(
      label,
      (p) => {
        const c = p.clips[clip.id]
        const g = c && ensureColor(c)
        if (g) g.curves[ch] = next
      },
      mergeKey
    )

  const toCurve = (e: { clientX: number; clientY: number }) => {
    const r = svgRef.current!.getBoundingClientRect()
    const sx = (SIZE / r.width) * (e.clientX - r.left)
    const sy = (SIZE / r.height) * (e.clientY - r.top)
    return { x: Math.min(1, Math.max(0, (sx - PAD) / inner)), y: Math.min(1, Math.max(0, 1 - (sy - PAD) / inner)) }
  }

  /** Drag point `idx` of `start` (endpoints move vertically only; others stay between neighbours). */
  const drag = (e: React.PointerEvent, start: CurvePoint[], idx: number) => {
    e.preventDefault()
    e.stopPropagation()
    const key = `curve-${++curveGesture}`
    const label = `Edit ${CURVE_LABELS[ch]} curve`
    const move = (ev: PointerEvent) => {
      const q = toCurve(ev)
      const next = start.map((p) => ({ ...p }))
      const last = next.length - 1
      if (idx === 0) next[0].y = q.y
      else if (idx === last) next[last].y = q.y
      else {
        const lo = next[idx - 1].x + 0.01
        const hi = next[idx + 1].x - 0.01
        next[idx] = { x: Math.min(hi, Math.max(lo, q.x)), y: q.y }
      }
      write(next, label, key)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const addPoint = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    const q = toCurve(e)
    const y = makeCurve(pts)(q.x)
    let idx = pts.findIndex((p) => p.x > q.x)
    if (idx <= 0) return
    if (q.x - pts[idx - 1].x < 0.02 || pts[idx].x - q.x < 0.02) return
    const next = [...pts.slice(0, idx), { x: q.x, y }, ...pts.slice(idx)]
    write(next, `Add ${CURVE_LABELS[ch]} curve point`, `curve-${++curveGesture}`)
    drag(e, next, idx)
  }

  const removePoint = (idx: number) => {
    if (idx === 0 || idx === pts.length - 1) return
    write(
      pts.filter((_, i) => i !== idx),
      `Remove ${CURVE_LABELS[ch]} curve point`,
      `curve-${++curveGesture}`
    )
  }

  return (
    <div className="color-curves">
      <div className="color-tabs color-tabs--small">
        {CURVE_CHANNELS.map((k) => (
          <button key={k} className={ch === k ? 'is-on' : ''} style={{ color: ch === k ? CURVE_COLORS[k] : undefined }} data-testid={`curve-ch-${k}`} onClick={() => setCh(k)}>
            {CURVE_LABELS[k]}
          </button>
        ))}
        <span style={{ marginLeft: 'auto' }}>
          <IconButton
            icon={<RotateCcw size={12} />}
            label={`Reset ${CURVE_LABELS[ch]} curve`}
            disabled={pts.length === 2 && pts[0].y === 0 && pts[1].y === 1}
            onClick={() =>
              write(
                [
                  { x: 0, y: 0 },
                  { x: 1, y: 1 }
                ],
                `Reset ${CURVE_LABELS[ch]} curve`,
                `curve-${++curveGesture}`
              )
            }
          />
        </span>
      </div>
      <svg
        ref={svgRef}
        className="color-curves__graph"
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        data-testid="curve-editor"
        onPointerDown={addPoint}
        onContextMenu={(e) => e.preventDefault()}
      >
        {[0.25, 0.5, 0.75].map((g) => (
          <g key={g} className="color-curves__grid">
            <line x1={PAD + g * inner} y1={PAD} x2={PAD + g * inner} y2={SIZE - PAD} />
            <line x1={PAD} y1={PAD + g * inner} x2={SIZE - PAD} y2={PAD + g * inner} />
          </g>
        ))}
        <line className="color-curves__diag" x1={PAD} y1={SIZE - PAD} x2={SIZE - PAD} y2={PAD} />
        {CURVE_CHANNELS.filter((k) => k !== ch).map((k) => (
          <path key={k} d={curvePath(normalizeCurve(grade.curves[k]))} stroke={CURVE_COLORS[k]} className="color-curves__other" />
        ))}
        <path d={curvePath(pts)} stroke={CURVE_COLORS[ch]} className="color-curves__line" data-testid="curve-line" />
        {pts.map((p, i) => (
          <circle
            key={i}
            cx={PAD + p.x * inner}
            cy={PAD + (1 - p.y) * inner}
            r={5}
            className="color-curves__pt"
            stroke={CURVE_COLORS[ch]}
            data-testid={`curve-pt-${i}`}
            onPointerDown={(e) => {
              if (e.button === 2) {
                e.stopPropagation()
                removePoint(i)
              } else drag(e, pts, i)
            }}
            onDoubleClick={() => removePoint(i)}
          />
        ))}
      </svg>
      <div className="color-hint">Click to add a point, drag to shape, double-click a point to remove it.</div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Wheels
// ---------------------------------------------------------------------------

const WHEEL_LABELS: Record<WheelKey, string> = { lift: 'Shadows', gamma: 'Midtones', gain: 'Highlights', offset: 'Offset' }
const WHEEL_PX = 92

let wheelGesture = 0

function WheelsPanel({ clip }: { clip: VisualClip }) {
  return (
    <div className="color-wheels">
      {WHEELS.map((w) => (
        <Wheel key={w} clip={clip} wheel={w} />
      ))}
    </div>
  )
}

function Wheel({ clip, wheel }: { clip: VisualClip; wheel: WheelKey }) {
  const playhead = useEditor((s) => s.playhead)
  const { local } = clipLocal(clip, playhead)
  const t = Math.min(local, Math.max(0, clip.duration - 1))
  const base = `visual.color.wheels.${wheel}`
  const x = evaluateProperty(clip, `${base}.x`, t) ?? 0
  const y = evaluateProperty(clip, `${base}.y`, t) ?? 0
  const ref = useRef<HTMLDivElement>(null)
  const label = WHEEL_LABELS[wheel]

  const setXY = (nx: number, ny: number, key: string) => {
    const playheadNow = editorStore.getState().playhead
    applyKf(
      `${label} wheel`,
      (p) => {
        const c = p.clips[clip.id]
        if (!c || !ensureColor(c)) return
        const l = clipLocal(c, playheadNow).local
        setAnimatable(c as VisualClip, `${base}.x`, nx, l)
        setAnimatable(c as VisualClip, `${base}.y`, ny, l)
      },
      key
    )
  }

  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.preventDefault()
    const key = `wheel-${++wheelGesture}`
    const el = ref.current!
    const at = (ev: { clientX: number; clientY: number }) => {
      const r = el.getBoundingClientRect()
      let nx = ((ev.clientX - r.left) / r.width) * 2 - 1
      let ny = -(((ev.clientY - r.top) / r.height) * 2 - 1)
      const len = Math.hypot(nx, ny)
      if (len > 1) {
        nx /= len
        ny /= len
      }
      setXY(Math.round(nx * 1000) / 1000, Math.round(ny * 1000) / 1000, key)
    }
    at(e)
    const move = (ev: PointerEvent) => at(ev)
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const r = WHEEL_PX / 2
  return (
    <div className="color-wheel" data-testid={`wheel-${wheel}`}>
      <div className="color-wheel__head">
        <span>{label}</span>
        <KeyframeButton clip={clip} paths={[`${base}.x`, `${base}.y`, `${base}.luma`]} label={`${label} wheel`} nav={false} />
      </div>
      <div
        ref={ref}
        className="color-wheel__disc"
        style={{ width: WHEEL_PX, height: WHEEL_PX }}
        data-testid={`wheel-disc-${wheel}`}
        onPointerDown={onDown}
        onDoubleClick={() => setXY(0, 0, `wheel-${++wheelGesture}`)}
        data-tooltip="Drag to tint, double-click to reset"
      >
        <span className="color-wheel__puck" style={{ left: r + x * r, top: r - y * r }} />
      </div>
      <AnimatedField
        clip={clip}
        path={`${base}.luma`}
        label="Bright"
        undoLabel={`${label} brightness`}
        diamond={false}
        displayScale={100}
        min={-1}
        max={1}
        suffix=""
        onChange={(v, k) => setColorValue(clip.id, `${label} brightness`, `${base}.luma`, v, k)}
      />
    </div>
  )
}
