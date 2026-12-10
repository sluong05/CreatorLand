/**
 * AI-020 AutoCut dialog: pick a music clip (with beats), the clips to use and
 * a style; the clips are cut to the beat with the style's transitions and
 * zoom kicks in one undo step (core/beats/autoCut.ts).
 */
import { X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { AUTO_CUT_STYLES, autoCut } from '@core/beats/autoCut'
import { clipBeats } from '@core/beats/beatOps'
import type { Id, Project } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { AUTO_CUT_DIALOG_EVENT } from '../../app/commands'

const isVisual = (t: string) => t === 'video' || t === 'image' || t === 'compound'

/** Music candidates: audio/video clips that have beats. */
function musicClips(p: Project): Id[] {
  return Object.values(p.clips)
    .filter((c) => (c.type === 'audio' || c.type === 'video') && clipBeats(p, c).length >= 2)
    .sort((a, b) => (a.type === 'audio' ? 0 : 1) - (b.type === 'audio' ? 0 : 1) || a.start - b.start)
    .map((c) => c.id)
}

export function AutoCutDialog() {
  const [open, setOpen] = useState<{ musicId?: Id } | null>(null)
  useEffect(() => {
    const show = (e: Event) => setOpen({ musicId: (e as CustomEvent<{ musicId?: Id } | undefined>).detail?.musicId })
    window.addEventListener(AUTO_CUT_DIALOG_EVENT, show)
    return () => window.removeEventListener(AUTO_CUT_DIALOG_EVENT, show)
  }, [])
  if (!open) return null
  return <AutoCutBody initialMusic={open.musicId} onClose={() => setOpen(null)} />
}

function AutoCutBody({ initialMusic, onClose }: { initialMusic?: Id; onClose(): void }) {
  const project = useEditor((s) => s.project)
  const [startSel] = useState(() => editorStore.getState().selection.clipIds)
  const musics = musicClips(project)
  const [musicId, setMusicId] = useState<Id>(() => (initialMusic && musics.includes(initialMusic) ? initialMusic : startSel.find((id) => musics.includes(id)) ?? musics[0] ?? ''))
  const selVisual = startSel.filter((id) => project.clips[id] && isVisual(project.clips[id].type))
  const [source, setSource] = useState<'selection' | 'track'>(selVisual.length >= 2 ? 'selection' : 'track')
  const tracks = project.tracks.filter((t) => Object.values(project.clips).some((c) => c.trackId === t.id && isVisual(c.type)))
  const [trackId, setTrackId] = useState(tracks[0]?.id ?? '')
  const [styleId, setStyleId] = useState(AUTO_CUT_STYLES[0].id)
  const ids =
    source === 'selection'
      ? selVisual
      : Object.values(project.clips)
          .filter((c) => c.trackId === trackId && isVisual(c.type))
          .map((c) => c.id)
  const style = AUTO_CUT_STYLES.find((s) => s.id === styleId) ?? AUTO_CUT_STYLES[0]
  const go = () => {
    const st = editorStore.getState()
    st.setPlaying(false)
    const r = st.apply('AutoCut', (p) => autoCut(p, ids, musicId, styleId))
    if (!r.ok) return toast(r.error, 'error')
    st.select(r.value.clipIds)
    toast(`AutoCut: ${r.value.clipIds.length} clips cut to the beat (${style.name})`, 'success')
    onClose()
  }
  const name = (id: Id) => {
    const c = project.clips[id]
    const m = c && 'mediaId' in c ? project.media[(c as { mediaId: Id }).mediaId] : undefined
    return m?.name ?? id
  }
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal auto-cut" role="dialog" aria-label="AutoCut" data-testid="auto-cut-dialog" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <header className="modal__header">
          <h2>AutoCut to music</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <X size={15} />
          </button>
        </header>
        {musics.length === 0 ? (
          <p className="library-note">Select a music clip and run “Detect beats” on it first (Beats section of its properties).</p>
        ) : (
          <div className="auto-cut__body">
            <label className="prop-row">
              <span>Music</span>
              <select data-testid="auto-cut-music" value={musicId} onChange={(e) => setMusicId(e.target.value)}>
                {musics.map((id) => (
                  <option key={id} value={id}>
                    {name(id)}
                  </option>
                ))}
              </select>
            </label>
            <label className="prop-row">
              <span>Clips</span>
              <select data-testid="auto-cut-source" value={source === 'selection' ? 'selection' : trackId} onChange={(e) => (e.target.value === 'selection' ? setSource('selection') : (setSource('track'), setTrackId(e.target.value)))}>
                {selVisual.length >= 2 && <option value="selection">Selected clips ({selVisual.length})</option>}
                {tracks.map((t) => (
                  <option key={t.id} value={t.id}>
                    All of {t.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="auto-cut__styles" role="radiogroup" aria-label="Style">
              {AUTO_CUT_STYLES.map((s) => (
                <button key={s.id} type="button" role="radio" aria-checked={s.id === styleId} className={`auto-cut__style${s.id === styleId ? ' is-on' : ''}`} data-testid={`auto-cut-style-${s.id}`} onClick={() => setStyleId(s.id)}>
                  <strong>{s.name}</strong>
                  <span>{s.description}</span>
                </button>
              ))}
            </div>
            <footer className="modal__footer">
              <span className="library-note">{ids.length} clips</span>
              <button type="button" className="btn btn--primary" data-testid="auto-cut-run" disabled={ids.length < 2 || !musicId} onClick={go}>
                AutoCut
              </button>
            </footer>
          </div>
        )}
      </div>
    </div>
  )
}
