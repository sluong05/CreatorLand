/** Beat detection on music clips: markers on beats/bars and cutting clips to the beat. */
import { useState } from 'react'
import { addBeatMarkers, applyBeatMode, clearBeatEdits, clearBeatMarkers, clipBeats, cutToBeats, hasBeatStrengths, type BeatDensity } from '@core/beats/beatOps'
import { fitMusicToLength, videoEnd } from '@core/beats/fitMusic'
import { formatTimecode } from '@core/model/time'
import { addBeatAtPlayhead } from '../../app/audioCommands'
import { shortcutLabel } from '../timeline/menus'
import { isVisualTrackKind } from '@core/model/queries'
import type { AudibleClip, Project } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { detectBeatsFor, useBeatJobs } from './autoBeats'
import { snapCutsNow } from './beatSync'
import { AUTO_CUT_DIALOG_EVENT } from '../../app/commands'

export { detectBeatsFor }

function run(label: string, fn: (p: Project) => unknown): void {
  const r = editorStore.getState().apply(label, fn)
  if (!r.ok) toast(r.error, 'error')
  else if (typeof r.value === 'number') toast(`${label}: ${r.value}`, 'info')
}

export function BeatSection({ clip, project }: { clip: AudibleClip; project: Project }) {
  const media = project.media[clip.mediaId]
  const [clicked, setClicked] = useState(false)
  const autoRunning = useBeatJobs((s) => !!s.running[clip.mediaId])
  const busy = clicked || autoRunning
  const [per, setPer] = useState(2)
  // AU-038 beat modes: density and sensitivity for marks and cut-to-beat.
  const [density, setDensity] = useState<BeatDensity>('normal')
  const [sensitivity, setSensitivity] = useState(1)
  const tracks = project.tracks.filter((t) => isVisualTrackKind(t.kind) && Object.values(project.clips).some((c) => c.trackId === t.id))
  const [trackId, setTrackId] = useState('')
  if (!media?.hasAudio) return null
  const beats = media.beats
  const inClip = clipBeats(project, clip).length
  const mode = { density, sensitivity: hasBeatStrengths(media) ? sensitivity : 1 }
  const inMode = applyBeatMode(clipBeats(project, clip), mode).length
  const edits = (media.beatEdits?.added.length ?? 0) + (media.beatEdits?.removed.length ?? 0)
  const fitTarget = videoEnd(project) - clip.start
  const fit = () => {
    const st = editorStore.getState()
    st.setPlaying(false)
    const r = st.apply('Fit music to video', (p) => fitMusicToLength(p, clip.id))
    if (!r.ok) return toast(r.error, 'error')
    const { plan, ids } = r.value
    st.select(ids)
    const fps = project.settings.fps
    toast(
      plan.mode === 'trim'
        ? `Music ends with the video (${formatTimecode(fitTarget, fps)}) with a fade-out`
        : `Music ${plan.mode === 'shorten' ? 'shortened' : 'lengthened'} on the bars to ${formatTimecode(fitTarget, fps)} (${ids.length} parts, crossfaded)`,
      'success'
    )
  }
  const cut = () => {
    const tid = trackId || tracks[0]?.id
    if (!tid) return
    const ids = Object.values(project.clips)
      .filter((c) => c.trackId === tid && c.start + c.duration > clip.start)
      .map((c) => c.id)
    run('Cut to the beat', (p) => cutToBeats(p, ids, clip.id, { beatsPerClip: per, ...mode }))
  }
  return (
    <div className="prop-section" data-testid="beat-section">
      <div className="prop-section__title">Beats</div>
      {beats ? (
        <p className="library-note" data-testid="beat-summary">
          {beats.bpm} BPM · {inClip} beats in this clip{edits ? ` · ${edits} edited by hand` : ''}
        </p>
      ) : (
        <p className="library-note" data-testid={busy ? 'beat-detecting' : undefined}>
          {busy ? 'Finding the beats of this music…' : 'Find the beats of this music to cut and place clips in time with it.'}
        </p>
      )}
      <div className="prop-row">
        <button
          type="button"
          className="btn btn--small"
          disabled={busy}
          onClick={async () => {
            setClicked(true)
            await detectBeatsFor(clip.mediaId)
            setClicked(false)
          }}
        >
          {busy ? 'Detecting…' : beats ? 'Detect again' : 'Detect beats'}
        </button>
        <button
          type="button"
          className="btn btn--small"
          data-testid="beat-add"
          data-tooltip={`Add a beat at the playhead (${shortcutLabel('addBeat') || 'B'}; press it in time while playing). Click a beat mark on the selected clip to remove it.`}
          onClick={() => addBeatAtPlayhead()}
        >
          Add beat
        </button>
        {edits > 0 && (
          <button type="button" className="btn btn--small" data-testid="beat-reset" onClick={() => run('Reset hand-edited beats', (p) => clearBeatEdits(p, clip.id))}>
            Reset edits
          </button>
        )}
      </div>
      {!beats && inClip > 0 && <p className="library-note">{inClip} beats added by hand.</p>}
      {clip.type === 'audio' && (beats || inClip > 0) && (
        <div className="prop-row">
          <button
            type="button"
            className="btn btn--small"
            data-testid="fit-music"
            disabled={fitTarget < 500_000}
            data-tooltip="Shorten or lengthen the music to end with the video, cutting on bar lines with short crossfades and keeping the song's real ending when it can"
            onClick={fit}
          >
            Fit to video{fitTarget >= 500_000 ? ` (${formatTimecode(fitTarget, project.settings.fps)})` : ''}
          </button>
        </div>
      )}
      {beats && (
        <>
          <div className="prop-row" data-testid="beat-mode">
            <select aria-label="Beat density" data-testid="beat-density" value={density} onChange={(e) => setDensity(e.target.value as BeatDensity)}>
              <option value="half">Half (every other beat)</option>
              <option value="normal">Normal</option>
              <option value="double">Double (add off-beats)</option>
            </select>
            <label className="prop-check" title={hasBeatStrengths(media) ? 'Lower to skip weak beats (bars are kept)' : 'Detect beats again to use sensitivity'}>
              Sensitivity
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={sensitivity}
                disabled={!hasBeatStrengths(media)}
                aria-label="Beat sensitivity"
                data-testid="beat-sensitivity"
                onChange={(e) => setSensitivity(Number(e.target.value))}
              />
            </label>
            <span className="mono" data-testid="beat-mode-count">{inMode}</span>
          </div>
          <div className="prop-row">
            <button type="button" className="btn btn--small" onClick={() => run('Add beat markers', (p) => addBeatMarkers(p, clip.id, mode))}>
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
              <button
                type="button"
                className="btn btn--small"
                data-testid="beat-snap-cuts"
                data-tooltip="Move each cut on this track to the nearest beat, keeping your clips and their order (rolling edits; transitions stay on their cuts)"
                onClick={() => void snapCutsNow({ trackId: trackId || tracks[0].id, musicId: clip.id, ...mode })}
              >
                Snap cuts
              </button>
              <button
                type="button"
                className="btn btn--small"
                data-testid="auto-cut-open"
                data-tooltip="AutoCut: cut clips to this music with a style (transitions and zoom kicks)"
                onClick={() => window.dispatchEvent(new CustomEvent(AUTO_CUT_DIALOG_EVENT, { detail: { musicId: clip.id } }))}
              >
                AutoCut…
              </button>
            </div>
          )}
          <p className="library-note">Clips and the playhead also snap to beats while dragging.</p>
        </>
      )}
    </div>
  )
}
