/** Speed: constant speed with "keep pitch", or a smooth speed curve with presets and an editable graph. */
import { useEffect, useRef, useState } from 'react'
import { SPEED_PANEL_EVENT } from '../../app/events3a'
import { clearSpeedCurve, MAX_CLIP_SPEED, MIN_CLIP_SPEED, setClipsReverse, setSpeedCurve, speedForDuration } from '@core/speed/speedOps'
import { MAX_AUDIBLE_SPEED } from '@core/composition/resolve'
import { ensureReversedPreviews, jobKey, useMediaJobs } from '../library/mediaJobs'
import { curveSpeedAt, MAX_CURVE_SPEED, MIN_CURVE_SPEED, normalizeCurve, SPEED_PRESETS } from '@core/speed/speedCurve'
import { setClipSpeed } from '@core/timeline/operations'
import { MAX_FREEZE_DURATION, setFreezeDuration } from '@core/timeline/freezeFrame'
import { setFreezeDurationPref } from '../timeline/freezePref'
import { formatTimecode } from '@core/model/time'
import type { AudibleClip, Project, SpeedPoint } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { NumberField } from '../../ui/NumberField'
import { GroupResetButton } from '../properties/GroupResetButton'

const W = 232
const H = 110
const LOG_MIN = Math.log(MIN_CURVE_SPEED)
const LOG_MAX = Math.log(MAX_CURVE_SPEED)
const yOf = (speed: number) => H - ((Math.log(speed) - LOG_MIN) / (LOG_MAX - LOG_MIN)) * H
const speedOfY = (y: number) => Math.exp(LOG_MIN + (1 - y / H) * (LOG_MAX - LOG_MIN))

function apply(label: string, fn: (p: Project) => void, mergeKey?: string): boolean {
  const r = editorStore.getState().apply(label, fn, mergeKey ? { mergeKey } : undefined)
  if (!r.ok) toast(r.error, 'error')
  return r.ok
}

function pathFor(points: readonly SpeedPoint[], w = W, h = H): string {
  const n = 64
  let d = ''
  for (let i = 0; i <= n; i++) {
    const u = i / n
    const y = (yOf(curveSpeedAt(points, u)) / H) * h
    d += `${i ? 'L' : 'M'}${((u * w) as number).toFixed(1)},${y.toFixed(1)}`
  }
  return d
}

function CurveEditor({ clip }: { clip: AudibleClip }) {
  const curve = clip.speedCurve!
  const svg = useRef<SVGSVGElement>(null)
  const [drag, setDrag] = useState<number | null>(null)
  const gesture = useRef('')
  const toLocal = (e: { clientX: number; clientY: number }) => {
    const r = svg.current!.getBoundingClientRect()
    return { u: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(H, Math.max(0, ((e.clientY - r.top) / r.height) * H)) }
  }
  const commit = (points: SpeedPoint[], label: string, key?: string) => apply(label, (p) => setSpeedCurve(p, clip.id, points, 'custom'), key)
  // KF-016: add / delete a point at the playhead (as an explicit button, besides double-click / Alt-click).
  const playhead = useEditor((s) => s.playhead)
  const atU = clip.duration > 0 ? (playhead - clip.start) / clip.duration : -1
  const inside = atU > 0 && atU < 1
  const near = inside ? curve.points.findIndex((p, i) => i > 0 && i < curve.points.length - 1 && Math.abs(p.u - atU) < 0.03) : -1
  const onMove = (e: React.PointerEvent) => {
    if (drag == null) return
    const { u, y } = toLocal(e)
    const pts = curve.points.map((p) => ({ ...p }))
    const first = drag === 0
    const last = drag === pts.length - 1
    const lo = first ? 0 : pts[drag - 1].u + 0.01
    const hi = last ? 1 : pts[drag + 1].u - 0.01
    pts[drag] = { u: first ? 0 : last ? 1 : Math.min(hi, Math.max(lo, u)), speed: Math.round(speedOfY(y) * 100) / 100 }
    commit(pts, 'Edit speed curve', gesture.current)
  }
  return (
    <div className="speed-curve">
      <svg
        ref={svg}
        className="speed-curve__graph"
        viewBox={`0 0 ${W} ${H}`}
        width={W}
        height={H}
        data-testid="speed-curve-graph"
        onPointerMove={onMove}
        onPointerUp={() => setDrag(null)}
        onPointerLeave={() => setDrag(null)}
        onDoubleClick={(e) => {
          const { u, y } = toLocal(e)
          commit(normalizeCurve([...curve.points, { u, speed: speedOfY(y) }]), 'Add speed point')
        }}
      >
        {[0.25, 0.5, 1, 2, 4].map((s) => (
          <g key={s}>
            <line x1={0} x2={W} y1={yOf(s)} y2={yOf(s)} className={s === 1 ? 'speed-curve__one' : 'speed-curve__grid'} />
            <text x={2} y={yOf(s) - 2} className="speed-curve__label">
              {s}×
            </text>
          </g>
        ))}
        <path d={pathFor(curve.points)} className="speed-curve__line" />
        {inside && <line x1={atU * W} x2={atU * W} y1={0} y2={H} className="speed-curve__playhead" data-testid="speed-curve-playhead" />}
        {curve.points.map((p, i) => (
          <circle
            key={i}
            cx={p.u * W}
            cy={yOf(p.speed)}
            r={5}
            className="speed-curve__point"
            data-tooltip={`${p.speed.toFixed(2)}× (double-click empty space to add, Alt-click to remove)`}
            onPointerDown={(e) => {
              e.stopPropagation()
              if (e.altKey && i > 0 && i < curve.points.length - 1) {
                commit(curve.points.filter((_, k) => k !== i), 'Remove speed point')
                return
              }
              ;(e.target as Element).setPointerCapture?.(e.pointerId)
              gesture.current = `speed-curve-${Date.now()}`
              setDrag(i)
            }}
          />
        ))}
      </svg>
      <div className="prop-row">
        <button
          type="button"
          className="btn btn--small"
          data-testid="speed-point-at-playhead"
          disabled={!inside}
          data-tooltip={inside ? undefined : 'Move the playhead over this clip'}
          onClick={() => {
            if (near >= 0) commit(curve.points.filter((_, k) => k !== near), 'Remove speed point')
            else commit(normalizeCurve([...curve.points, { u: atU, speed: Math.round(curveSpeedAt(curve.points, atU) * 100) / 100 }]), 'Add speed point')
          }}
        >
          {near >= 0 ? 'Delete point at playhead' : 'Add point at playhead'}
        </button>
      </div>
    </div>
  )
}

/** A freeze-frame clip has no speed; it shows its hold length instead. Changing it ripples the rest of the track. */
function FreezeSection({ clip, project }: { clip: AudibleClip; project: Project }) {
  const fps = project.settings.fps
  return (
    <div className="prop-section" data-testid="freeze-section">
      <div className="prop-section__title">Freeze frame</div>
      <div className="prop-grid">
        <NumberField
          label="Length"
          value={clip.duration / 1e6}
          suffix="s"
          precision={2}
          min={Math.max(0.1, 1 / fps)}
          max={MAX_FREEZE_DURATION / 1e6}
          step={0.1}
          onChange={(v, k) => {
            if (apply('Change freeze length', (p) => setFreezeDuration(p, clip.id, Math.round(v * 1e6)), k)) setFreezeDurationPref(Math.round(v * 1e6))
          }}
        />
      </div>
      <p className="library-note">Holds source frame {formatTimecode(clip.sourceIn, fps)}. Later clips on this track move with the length.</p>
    </div>
  )
}

/** Play the clip backwards; shows progress of the reversed copy that makes live playback smooth. */
function ReverseToggle({ clip, project }: { clip: AudibleClip; project: Project }) {
  const media = project.media[clip.mediaId]
  const job = useMediaJobs((s) => (media ? s.jobs[jobKey('reverse', media.path)] : undefined))
  const preparing = clip.reverse && media && !media.reversedPath && (job?.state === 'running' || job?.state === 'queued')
  return (
    <>
      <label className="prop-check">
        <input
          type="checkbox"
          data-testid="reverse-toggle"
          checked={clip.reverse}
          onChange={(e) => {
            const on = e.target.checked
            if (apply(on ? 'Reverse clip' : 'Play clip forwards', (p) => void setClipsReverse(p, [clip.id], on)) && on) ensureReversedPreviews(editorStore.getState().project)
          }}
        />
        Reverse (play backwards)
      </label>
      {preparing && (
        <p className="library-note" data-testid="reverse-preparing">
          Preparing smooth reversed playback… {Math.round((job?.progress ?? 0) * 100)}%
        </p>
      )}
    </>
  )
}

export function SpeedSection({ clip, project }: { clip: AudibleClip; project: Project }) {
  const curved = !!clip.speedCurve
  const [mode, setMode] = useState<'normal' | 'curve'>(curved ? 'curve' : 'normal')
  const sectionRef = useRef<HTMLDivElement>(null)
  // ⌘R / ⌥⇧B (KB-025): bring this section into view, on the Normal or Curve tab.
  useEffect(() => {
    const onShow = (e: Event) => {
      const want = (e as CustomEvent<string>).detail === 'curve' ? 'curve' : 'normal'
      setMode(want)
      sectionRef.current?.scrollIntoView({ block: 'start', behavior: 'auto' })
      sectionRef.current?.querySelector<HTMLElement>(`[data-speed-mode="${want}"]`)?.focus()
    }
    window.addEventListener(SPEED_PANEL_EVENT, onShow)
    return () => window.removeEventListener(SPEED_PANEL_EVENT, onShow)
  }, [])
  const frozen = clip.type === 'video' && clip.freezeFrame
  if (frozen) return <FreezeSection clip={clip} project={project} />
  const fps = project.settings.fps
  return (
    <div className="prop-section" data-testid="speed-section" data-mode={mode} ref={sectionRef}>
      <div className="prop-title-row">
        <span className="prop-section__title">Speed</span>
        <GroupResetButton clipId={clip.id} group="speed" />
      </div>
      <div className="seg-toggle" role="tablist">
        <button type="button" role="tab" data-speed-mode="normal" aria-selected={mode === 'normal'} className={mode === 'normal' ? 'is-on' : ''} onClick={() => setMode('normal')}>
          Normal
        </button>
        <button type="button" role="tab" data-speed-mode="curve" aria-selected={mode === 'curve'} className={mode === 'curve' ? 'is-on' : ''} onClick={() => setMode('curve')}>
          Curve
        </button>
      </div>
      {mode === 'normal' ? (
        <>
        <div className="prop-grid">
          <NumberField
            label="Speed"
            value={curved ? 1 : clip.speed}
            suffix="×"
            precision={2}
            min={MIN_CLIP_SPEED}
            max={MAX_CLIP_SPEED}
            step={0.05}
            onChange={(v, k) => apply('Change speed', (p) => setClipSpeed(p, clip.id, v), k)}
          />
          <NumberField
            label="Duration"
            value={clip.duration / 1e6}
            suffix="s"
            precision={2}
            min={Math.max(0.01, (clip.duration * clip.speed) / MAX_CLIP_SPEED / 1e6)}
            max={(clip.duration * clip.speed) / MIN_CLIP_SPEED / 1e6}
            step={0.1}
            onChange={(v, k) => apply('Change duration', (p) => setClipSpeed(p, clip.id, speedForDuration(p.clips[clip.id] as AudibleClip, Math.round(v * 1e6))), k)}
          />
        </div>
        {clip.speed > MAX_AUDIBLE_SPEED && !curved && <p className="library-note" data-testid="speed-muted-note">Sound is muted above {MAX_AUDIBLE_SPEED}×.</p>}
        </>
      ) : (
        <>
          <div className="speed-presets">
            {SPEED_PRESETS.map((pr) => (
              <button
                key={pr.id}
                type="button"
                className={`speed-preset${clip.speedCurve?.preset === pr.id ? ' is-on' : ''}`}
                data-tooltip={pr.description}
                aria-label={`Speed curve ${pr.name}`}
                onClick={() => apply(`Speed curve: ${pr.name}`, (p) => setSpeedCurve(p, clip.id, pr.points, pr.id))}
              >
                <svg viewBox={`0 0 ${W} ${H}`} width={52} height={26}>
                  <path d={pathFor(pr.points)} className="speed-curve__line" />
                </svg>
                <span>{pr.name}</span>
              </button>
            ))}
          </div>
          {curved ? (
            <>
              <CurveEditor clip={clip} />
              <div className="prop-row">
                <span className="library-note">
                  Length {formatTimecode(clip.duration, fps)} · average {clip.speed.toFixed(2)}×
                </span>
                <button type="button" className="btn btn--small" onClick={() => apply('Remove speed curve', (p) => clearSpeedCurve(p, clip.id))}>
                  Reset
                </button>
              </div>
            </>
          ) : (
            <p className="library-note">Pick a preset to ramp the speed smoothly, then drag the points to shape it.</p>
          )}
        </>
      )}
      {clip.type === 'video' && <ReverseToggle clip={clip} project={project} />}
      <label className="prop-check">
        <input
          type="checkbox"
          checked={clip.audio.preservePitch}
          onChange={(e) => apply(e.target.checked ? 'Keep pitch' : "Don't keep pitch", (p) => void ((p.clips[clip.id] as AudibleClip).audio.preservePitch = e.target.checked))}
        />
        Keep audio pitch when speed changes
      </label>
      <div className="prop-grid">
        <NumberField
          label="Pitch"
          value={clip.audio.pitchSemitones}
          suffix=" st"
          precision={1}
          min={-12}
          max={12}
          step={0.5}
          onChange={(v, k) => apply('Pitch', (p) => void ((p.clips[clip.id] as AudibleClip).audio.pitchSemitones = v), k)}
        />
      </div>
    </div>
  )
}
