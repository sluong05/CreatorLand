/**
 * Multi-camera: create a synced group from selected video clips, and switch
 * angles with a live angle viewer (click or press 1–9 to cut to an angle at the playhead).
 */
import { useEffect, useRef, useState } from 'react'
import { angleCoverage, createMulticam, setClipAngle, switchAngleAt } from '@core/multicam/multicam'
import { exportSourcePath, previewSourcePath } from '@core/model/mediaPaths'
import type { Id, MulticamGroup, Project, VideoClip } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { api } from '../../platform/api'
import { startMediaJob } from '../library/mediaJobs'
import { isEditableTarget } from '../../platform/shortcuts'

/** Sync the selected video clips' media by audio and build a multicam edit. */
export async function createMulticamFromSelection(): Promise<boolean> {
  const st = editorStore.getState()
  const clips = st.selection.clipIds.map((id) => st.project.clips[id]).filter((c): c is VideoClip => c?.type === 'video')
  const mediaIds = [...new Set(clips.map((c) => c.mediaId))]
  if (mediaIds.length < 2) {
    toast('Select at least two video clips from different cameras', 'error')
    return false
  }
  const paths = mediaIds.map((id) => exportSourcePath(st.project.media[id]))
  const r = await api.analysis.syncAngles(paths)
  if (!r.ok) {
    toast(r.error, 'error')
    return false
  }
  const weak = r.value.filter((x, i) => i > 0 && x.confidence < 1.3).length
  const at = Math.min(...clips.map((c) => c.start))
  const res = editorStore.getState().apply('Create multi-camera clip', (p) => {
    const id = createMulticam(
      p,
      mediaIds.map((mediaId, i) => ({ mediaId, syncSec: r.value[i].offsetSec })),
      { at: Math.max(0, at) }
    )
    for (const c of clips) delete p.clips[c.id]
    return id
  })
  if (!res.ok) {
    toast(res.error, 'error')
    return false
  }
  // PF-017: angles play side by side and cut anywhere: give them intra-frame proxies (instant seeks).
  for (const id of mediaIds) {
    const m = editorStore.getState().project.media[id]
    if (m && !m.missing && !m.proxyPath?.includes('-intra')) void startMediaJob('proxy', m, { intra: true })
  }
  toast(weak ? `Multi-camera clip created. ${weak} angle(s) didn't match clearly by audio; check their sync.` : 'Multi-camera clip created and synced by audio', 'info')
  return true
}

export function MultiSelectionTools({ project, ids }: { project: Project; ids: Id[] }) {
  const videos = ids.map((id) => project.clips[id]).filter((c) => c?.type === 'video')
  const [busy, setBusy] = useState(false)
  if (videos.length < 2) return null
  return (
    <div className="prop-section" data-testid="multicam-create">
      <div className="prop-section__title">Multi-camera</div>
      <p className="library-note">Sync these {videos.length} camera angles by their audio and switch between them while you watch.</p>
      <button
        type="button"
        className="btn btn--small"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          await createMulticamFromSelection()
          setBusy(false)
        }}
      >
        {busy ? 'Syncing…' : 'Create multi-camera clip'}
      </button>
    </div>
  )
}

function AngleTile({ g, index, project, active, onPick }: { g: MulticamGroup; index: number; project: Project; active: boolean; onPick: () => void }) {
  const ref = useRef<HTMLVideoElement>(null)
  const angle = g.angles[index]
  const media = project.media[angle.mediaId]
  const playhead = useEditor((s) => s.playhead)
  const programStart = useEditor((s) => {
    // Timeline time of multicam time 0 for this group (from any program clip).
    const c = Object.values(s.project.clips).find((x): x is VideoClip => x.type === 'video' && x.multicam?.groupId === g.id)
    if (!c) return 0
    const a = g.angles[c.multicam!.angle]
    return c.start - (c.sourceIn - a.offset)
  })
  const m = playhead - programStart
  const [lo, hi] = angleCoverage(project, g, index)
  const has = m >= lo && m < hi
  useEffect(() => {
    const v = ref.current
    if (!v || !has) return
    const want = (m + angle.offset) / 1e6
    if (Math.abs(v.currentTime - want) > 0.04) v.currentTime = want
  }, [m, has, angle.offset])
  return (
    <button type="button" className={`angle-tile${active ? ' is-on' : ''}`} onClick={onPick} aria-label={`Switch to ${angle.name}`} disabled={!has}>
      {media && <video ref={ref} src={api.media.urlFor(previewSourcePath(media, { useProxies: true }))} muted preload="auto" />}
      <span className="angle-tile__label">
        {index + 1} · {angle.name}
        {!has && ' (no footage)'}
      </span>
    </button>
  )
}

export function MulticamSection({ clip, project }: { clip: VideoClip; project: Project }) {
  const g = clip.multicam ? project.multicams?.[clip.multicam.groupId] : undefined
  useEffect(() => {
    if (!g) return
    const onKey = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target) || e.metaKey || e.ctrlKey || e.altKey) return
      const n = Number(e.key)
      if (Number.isInteger(n) && n >= 1 && n <= g.angles.length) {
        e.preventDefault()
        e.stopPropagation()
        cut(n - 1)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })
  if (!g || !clip.multicam) return null
  function cut(angle: number) {
    const st = editorStore.getState()
    const r = st.apply(`Switch to ${g!.angles[angle].name}`, (p) => switchAngleAt(p, g!.id, st.playhead, angle))
    if (!r.ok) toast(r.error, 'error')
    else st.select([r.value])
  }
  return (
    <div className="prop-section" data-testid="multicam-section">
      <div className="prop-section__title">Multi-camera · {g.name}</div>
      <div className="angle-grid">
        {g.angles.map((_, i) => (
          <AngleTile key={i} g={g} index={i} project={project} active={clip.multicam!.angle === i} onPick={() => cut(i)} />
        ))}
      </div>
      <p className="library-note">Click an angle or press 1–{g.angles.length} to cut to it at the playhead. Audio comes from {g.angles[g.audioAngle].name}.</p>
      <label className="prop-inline">
        <span>This clip</span>
        <select
          aria-label="Angle of this clip"
          value={clip.multicam.angle}
          onChange={(e) => {
            const r = editorStore.getState().apply('Change angle', (p) => setClipAngle(p, clip.id, Number(e.target.value)))
            if (!r.ok) toast(r.error, 'error')
          }}
        >
          {g.angles.map((a, i) => (
            <option key={i} value={i}>
              {a.name}
            </option>
          ))}
        </select>
      </label>
    </div>
  )
}
