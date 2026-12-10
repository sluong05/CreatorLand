/**
 * Photo slideshow builder (PH-022, core/timeline/slideshow.ts): pick photos,
 * a length per photo (or cut to a music clip's beats), a transition for every
 * cut and an optional slow zoom; builds it at the playhead in one undo step.
 * Opened by the `slideshow` command (also from the library's multi-select menu,
 * which preselects the selected photos).
 */
import { Images, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { hasBeats } from '@core/beats/beatOps'
import { TRANSITIONS } from '@core/effects/transitions'
import { secondsToUs } from '@core/model/time'
import type { Id, TransitionType } from '@core/model/types'
import { buildSlideshow } from '@core/timeline/slideshow'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'

export const SLIDESHOW_DIALOG_EVENT = 'creatorland:slideshow-dialog'

/** Open the dialog, optionally with these media preselected. */
export function openSlideshowDialog(mediaIds?: readonly Id[]): void {
  window.dispatchEvent(new CustomEvent(SLIDESHOW_DIALOG_EVENT, { detail: mediaIds ?? null }))
}

export function SlideshowDialog() {
  const [open, setOpen] = useState<{ preset: Id[] | null } | null>(null)
  useEffect(() => {
    const show = (e: Event) => setOpen({ preset: ((e as CustomEvent).detail as Id[] | null) ?? null })
    window.addEventListener(SLIDESHOW_DIALOG_EVENT, show)
    return () => window.removeEventListener(SLIDESHOW_DIALOG_EVENT, show)
  }, [])
  if (!open) return null
  return <SlideshowBody preset={open.preset} onClose={() => setOpen(null)} />
}

function SlideshowBody({ preset, onClose }: { preset: Id[] | null; onClose(): void }) {
  const media = useEditor((s) => s.project.media)
  const clips = useEditor((s) => s.project.clips)
  const photos = useMemo(() => Object.values(media).filter((m) => m.kind === 'image' && !m.missing), [media])
  const music = useMemo(() => Object.values(clips).filter((c) => (c.type === 'audio' || c.type === 'video') && hasBeats(media[c.mediaId])), [clips, media])
  const [picked, setPicked] = useState<Set<Id>>(() => new Set((preset ?? photos.map((m) => m.id)).filter((id) => media[id]?.kind === 'image')))
  const [seconds, setSeconds] = useState(3)
  const [transition, setTransition] = useState<TransitionType | 'none'>('cross-dissolve')
  const [trSeconds, setTrSeconds] = useState(0.5)
  const [motion, setMotion] = useState(true)
  const [musicId, setMusicId] = useState<Id | ''>('')
  const [beats, setBeats] = useState(2)
  const order = photos.filter((m) => picked.has(m.id)).map((m) => m.id)
  const build = () => {
    const st = editorStore.getState()
    const r = st.apply('Photo slideshow', (p) =>
      buildSlideshow(p, order, {
        start: st.playhead,
        photoDuration: secondsToUs(seconds),
        transition: transition === 'none' ? null : { type: transition, duration: secondsToUs(trSeconds) },
        motion,
        music: musicId ? { clipId: musicId, beatsPerPhoto: beats } : null
      })
    )
    if (!r.ok) return toast(r.error, 'error')
    editorStore.getState().select(r.value as Id[])
    toast(`Slideshow of ${order.length} photos added`, 'success')
    onClose()
  }
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal slideshow-dialog" role="dialog" aria-label="Photo slideshow" data-testid="slideshow-dialog" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <header className="modal__header">
          <Images size={15} />
          <h2>Photo slideshow</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <X size={15} />
          </button>
        </header>
        <div className="modal__body">
          {photos.length < 2 ? (
            <p className="cl-hint">Import at least two photos first.</p>
          ) : (
            <>
              <div className="prop-row">
                <span className="library-note">
                  {order.length} of {photos.length} photos, in library order
                </span>
                <button type="button" className="btn btn--small" onClick={() => setPicked(new Set(picked.size === photos.length ? [] : photos.map((m) => m.id)))}>
                  {picked.size === photos.length ? 'Select none' : 'Select all'}
                </button>
              </div>
              <ul className="slideshow-dialog__list">
                {photos.map((m) => (
                  <li key={m.id}>
                    <label className="prop-check">
                      <input
                        type="checkbox"
                        checked={picked.has(m.id)}
                        onChange={(e) => {
                          const next = new Set(picked)
                          if (e.target.checked) next.add(m.id)
                          else next.delete(m.id)
                          setPicked(next)
                        }}
                      />
                      {m.name}
                    </label>
                  </li>
                ))}
              </ul>
              <div className="prop-kv">
                <span>Music</span>
                <select aria-label="Cut to the beats of" data-testid="slideshow-music" value={musicId} onChange={(e) => setMusicId(e.target.value)}>
                  <option value="">None (same length each)</option>
                  {music.map((c) => (
                    <option key={c.id} value={c.id}>
                      Beats of {c.name}
                    </option>
                  ))}
                </select>
                {musicId ? (
                  <>
                    <span>Beats per photo</span>
                    <input type="number" min={1} max={16} step={1} value={beats} aria-label="Beats per photo" onChange={(e) => setBeats(Math.max(1, Math.min(16, Math.round(Number(e.target.value) || 1))))} />
                  </>
                ) : (
                  <>
                    <span>Photo length (s)</span>
                    <input type="number" min={0.2} max={60} step={0.1} value={seconds} aria-label="Photo length in seconds" data-testid="slideshow-seconds" onChange={(e) => setSeconds(Number(e.target.value))} />
                  </>
                )}
                <span>Transition</span>
                <select aria-label="Transition" data-testid="slideshow-transition" value={transition} onChange={(e) => setTransition(e.target.value as TransitionType | 'none')}>
                  <option value="none">None</option>
                  {TRANSITIONS.map((t) => (
                    <option key={t.type} value={t.type}>
                      {t.name}
                    </option>
                  ))}
                </select>
                {transition !== 'none' && (
                  <>
                    <span>Transition length (s)</span>
                    <input type="number" min={0.1} max={5} step={0.1} value={trSeconds} aria-label="Transition length in seconds" onChange={(e) => setTrSeconds(Math.max(0.1, Math.min(5, Number(e.target.value) || 0.5)))} />
                  </>
                )}
              </div>
              <label className="prop-check">
                <input type="checkbox" checked={motion} data-testid="slideshow-motion" onChange={(e) => setMotion(e.target.checked)} />
                Slow zoom on each photo
              </label>
            </>
          )}
        </div>
        <footer className="modal__footer">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" data-testid="slideshow-build" disabled={order.length < 2 || !(seconds >= 0.2 && seconds <= 60)} onClick={build}>
            Add slideshow
          </button>
        </footer>
      </div>
    </div>
  )
}
