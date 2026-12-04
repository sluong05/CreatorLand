/** Beat detection on music clips: markers on beats/bars and cutting clips to the beat. */
import { useState } from 'react'
import { addBeatMarkers, clearBeatMarkers, clipBeats, cutToBeats } from '@core/beats/beatOps'
import { exportSourcePath } from '@core/model/mediaPaths'
import { isVisualTrackKind } from '@core/model/queries'
import type { AudibleClip, Project } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { api } from '../../platform/api'

export async function detectBeatsFor(mediaId: string): Promise<boolean> {
  const asset = editorStore.getState().project.media[mediaId]
  if (!asset) return false
  const r = await api.analysis.beats(exportSourcePath(asset))
  if (!r.ok) {
    toast(r.error, 'error')
    return false
  }
  // Analysis results are derived data: stored without an undo step.
  editorStore.getState().patchMedia(mediaId, { beats: r.value })
  return true
}

function run(label: string, fn: (p: Project) => unknown): void {
  const r = editorStore.getState().apply(label, fn)
  if (!r.ok) toast(r.error, 'error')
  else if (typeof r.value === 'number') toast(`${label}: ${r.value}`, 'info')
}

export function BeatSection({ clip, project }: { clip: AudibleClip; project: Project }) {
  const media = project.media[clip.mediaId]
  const [busy, setBusy] = useState(false)
  const [per, setPer] = useState(2)
  const tracks = project.tracks.filter((t) => isVisualTrackKind(t.kind) && Object.values(project.clips).some((c) => c.trackId === t.id))
  const [trackId, setTrackId] = useState('')
  if (!media?.hasAudio) return null
  const beats = media.beats
  const inClip = beats ? clipBeats(project, clip).length : 0
  const cut = () => {
    const tid = trackId || tracks[0]?.id
    if (!tid) return
    const ids = Object.values(project.clips)
      .filter((c) => c.trackId === tid && c.start + c.duration > clip.start)
      .map((c) => c.id)
    run('Cut to the beat', (p) => cutToBeats(p, ids, clip.id, { beatsPerClip: per }))
  }
  return (
    <div className="prop-section" data-testid="beat-section">
      <div className="prop-section__title">Beats</div>
      {beats ? (
        <p className="library-note" data-testid="beat-summary">
          {beats.bpm} BPM · {inClip} beats in this clip
        </p>
      ) : (
        <p className="library-note">Find the beats of this music to cut and place clips in time with it.</p>
      )}
      <div className="prop-row">
        <button
          type="button"
          className="btn btn--small"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            await detectBeatsFor(clip.mediaId)
            setBusy(false)
          }}
        >
          {busy ? 'Detecting…' : beats ? 'Detect again' : 'Detect beats'}
        </button>
      </div>
      {beats && (
        <>
          <div className="prop-row">
            <button type="button" className="btn btn--small" onClick={() => run('Add beat markers', (p) => addBeatMarkers(p, clip.id))}>
              Mark beats
            </button>
            <button type="button" className="btn btn--small" onClick={() => run('Add bar markers', (p) => addBeatMarkers(p, clip.id, { downbeatsOnly: true }))}>
              Mark bars
            </button>
            <button type="button" className="btn btn--small" onClick={() => run('Clear beat markers', (p) => clearBeatMarkers(p))}>
              Clear
            </button>
          </div>
          {tracks.length > 0 && (
            <div className="prop-row beat-cut">
              <select aria-label="Track to cut to the beat" value={trackId || tracks[0].id} onChange={(e) => setTrackId(e.target.value)}>
                {tracks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              <select aria-label="Beats per clip" value={per} onChange={(e) => setPer(Number(e.target.value))}>
                {[1, 2, 4, 8].map((n) => (
                  <option key={n} value={n}>
                    {n} beat{n > 1 ? 's' : ''} each
                  </option>
                ))}
              </select>
              <button type="button" className="btn btn--small" onClick={cut}>
                Cut to beat
              </button>
            </div>
          )}
          <p className="library-note">Clips and the playhead also snap to beats while dragging.</p>
        </>
      )}
    </div>
  )
}
