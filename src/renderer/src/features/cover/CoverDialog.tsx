/**
 * Cover designer (EX-022, PH-021, TL-029): pick a frame of the timeline or an
 * imported photo, add text, see it as it will be exported, save it as an
 * image. Every change is an undoable project edit (`project.cover`); closing
 * the dialog stores the rendered cover for the dashboard card and MP4 exports.
 */
import { ImagePlus, Save, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { COVER_TEXT_MAX, COVER_TEXT_STYLES, DEFAULT_COVER_TEXT, defaultCoverTime, effectiveCover, setProjectCover } from '@core/cover/cover'
import { projectDuration } from '@core/model/queries'
import { formatTimecode, snapToFrame } from '@core/model/time'
import type { CoverText, ProjectCover } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { api } from '../../platform/api'
import { COVER_DIALOG_EVENT } from '../../app/commands'
import { importPaths } from '../library/importMedia'
import { renderCoverCanvas, saveCoverImageAs, syncProjectCover } from './renderCover'

/** Preview size in the dialog (long side, px). */
const PREVIEW_SIDE = 520

export function CoverDialog() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const show = () => setOpen(true)
    window.addEventListener(COVER_DIALOG_EVENT, show)
    return () => window.removeEventListener(COVER_DIALOG_EVENT, show)
  }, [])
  if (!open) return null
  return <CoverDialogBody onClose={() => setOpen(false)} />
}

function apply(label: string, cover: ProjectCover | null, mergeKey?: string): boolean {
  const r = editorStore.getState().apply(label, (p) => setProjectCover(p, cover), mergeKey ? { mergeKey } : undefined)
  if (!r.ok) toast(r.error, 'error')
  return r.ok
}

function CoverDialogBody({ onClose }: { onClose(): void }) {
  const project = useEditor((s) => s.project)
  const playhead = useEditor((s) => s.playhead)
  const canvasRef = useRef<HTMLDivElement>(null)
  const [busy, setBusy] = useState(false)
  const duration = projectDuration(project)
  const fps = project.settings.fps
  const cover = effectiveCover(project)
  const photos = Object.values(project.media).filter((m) => m.kind === 'image' && !m.missing)
  const text: CoverText = cover?.text ?? DEFAULT_COVER_TEXT
  const startCover: ProjectCover = cover ?? { source: 'frame', time: defaultCoverTime(project, playhead) }

  // Live preview: re-render (debounced) whenever the cover or the timeline changes.
  useEffect(() => {
    let alive = true
    const id = window.setTimeout(() => {
      void renderCoverCanvas(editorStore.getState().project, PREVIEW_SIDE).then((c) => {
        if (!alive || !canvasRef.current) return
        c.className = 'cover-dialog__canvas'
        c.setAttribute('data-testid', 'cover-preview')
        canvasRef.current.replaceChildren(c)
      })
    }, 60)
    return () => {
      alive = false
      window.clearTimeout(id)
    }
  }, [project])

  const close = async () => {
    onClose()
    try {
      await syncProjectCover(editorStore.getState().project)
    } catch (e) {
      toast(`Could not store the cover: ${e instanceof Error ? e.message : String(e)}`, 'error')
    }
  }
  const setText = (patch: Partial<CoverText>, key?: string) => apply('Cover text', { ...startCover, text: { ...text, ...patch } }, key)

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && void close()}>
      <div className="modal cover-dialog" role="dialog" aria-label="Project cover" data-testid="cover-dialog" onKeyDown={(e) => e.key === 'Escape' && void close()}>
        <header className="modal__header">
          <h2>Cover</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={() => void close()} data-testid="cover-close">
            <X size={15} />
          </button>
        </header>
        <div className="cover-dialog__body">
          <div className="cover-dialog__stage" ref={canvasRef} />
          <div className="cover-dialog__controls">
            <div className="seg-toggle" role="tablist" aria-label="Cover source">
              <button type="button" role="tab" aria-selected={startCover.source === 'frame'} className={startCover.source === 'frame' ? 'is-on' : ''} data-testid="cover-source-frame" onClick={() => apply('Cover from a frame', { ...startCover, source: 'frame', time: startCover.source === 'frame' ? startCover.time : defaultCoverTime(project, playhead) })}>
                Frame
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={startCover.source === 'image'}
                className={startCover.source === 'image' ? 'is-on' : ''}
                data-testid="cover-source-image"
                disabled={!photos.length}
                data-tooltip={photos.length ? undefined : 'Import a photo first'}
                onClick={() => photos[0] && apply('Cover from a photo', { ...startCover, source: 'image', mediaId: startCover.mediaId && project.media[startCover.mediaId] ? startCover.mediaId : photos[0].id })}
              >
                Photo
              </button>
            </div>
            {startCover.source === 'frame' ? (
              <>
                <label className="cover-row">
                  <span>Frame</span>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(0, duration - 1)}
                    step={Math.round(1e6 / fps)}
                    value={startCover.time}
                    disabled={duration <= 0}
                    aria-label="Cover frame"
                    data-testid="cover-time"
                    onChange={(e) => apply('Cover frame', { ...startCover, time: snapToFrame(Number(e.target.value), fps) }, 'cover-time')}
                  />
                  <em className="mono">{formatTimecode(startCover.time, fps)}</em>
                </label>
                <button type="button" className="btn btn--small" data-testid="cover-use-playhead" onClick={() => apply('Cover frame', { ...startCover, time: defaultCoverTime(project, playhead) })}>
                  Use playhead ({formatTimecode(defaultCoverTime(project, playhead), fps)})
                </button>
              </>
            ) : (
              <label className="cover-row">
                <span>Photo</span>
                <select value={startCover.mediaId ?? ''} onChange={(e) => apply('Cover photo', { ...startCover, mediaId: e.target.value })} data-testid="cover-photo">
                  {photos.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button
              type="button"
              className="btn btn--small"
              onClick={async () => {
                const assets = await importPaths(await api.dialog.openMediaFiles(), { includeExisting: true, quiet: true })
                const photo = assets.find((a) => a.kind === 'image')
                if (photo) apply('Cover photo', { ...startCover, source: 'image', mediaId: photo.id })
                else if (assets.length) toast('Choose a photo (JPG, PNG, HEIC…)', 'error')
              }}
            >
              <ImagePlus size={13} /> Import photo…
            </button>

            <div className="cover-dialog__section">Text</div>
            <textarea
              className="cover-dialog__text"
              rows={2}
              maxLength={COVER_TEXT_MAX}
              placeholder="Title on the cover (optional)"
              value={cover?.text?.text ?? ''}
              data-testid="cover-text"
              onChange={(e) => setText({ text: e.target.value }, 'cover-text')}
              onKeyDown={(e) => e.stopPropagation()}
            />
            <label className="cover-row">
              <span>Style</span>
              <select value={text.style} onChange={(e) => setText({ style: e.target.value as CoverText['style'] })} data-testid="cover-text-style">
                {COVER_TEXT_STYLES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
              <input type="color" value={text.color} aria-label="Text colour" onChange={(e) => setText({ color: e.target.value }, 'cover-color')} />
              <label className="cover-check">
                <input type="checkbox" checked={text.bold} onChange={(e) => setText({ bold: e.target.checked })} /> Bold
              </label>
            </label>
            <label className="cover-row">
              <span>Size</span>
              <input type="range" min={0.03} max={0.3} step={0.005} value={text.size} aria-label="Text size" onChange={(e) => setText({ size: Number(e.target.value) }, 'cover-size')} />
            </label>
            <label className="cover-row">
              <span>Position</span>
              <input type="range" min={0} max={1} step={0.01} value={text.y} aria-label="Text position (top to bottom)" onChange={(e) => setText({ y: Number(e.target.value) }, 'cover-y')} />
            </label>
            <p className="cl-hint">The cover shows on the Home screen and is embedded in MP4 exports (Finder and players use it as the thumbnail).</p>
          </div>
        </div>
        <footer className="modal__footer cover-dialog__footer">
          <button type="button" className="btn btn--small" disabled={!project.cover} onClick={() => apply('Remove cover', null)} data-testid="cover-remove">
            <Trash2 size={12} /> Automatic cover
          </button>
          <span style={{ flex: 1 }} />
          {(['jpg', 'png'] as const).map((ext) => (
            <button
              key={ext}
              type="button"
              className="btn btn--small"
              disabled={busy}
              data-testid={`cover-save-${ext}`}
              onClick={async () => {
                setBusy(true)
                try {
                  const p = await saveCoverImageAs(editorStore.getState().project, ext)
                  if (p) toast(`Saved ${p.split(/[\\/]/).pop()}`, 'success')
                } catch (e) {
                  toast(e instanceof Error ? e.message : String(e), 'error')
                } finally {
                  setBusy(false)
                }
              }}
            >
              <Save size={12} /> Save {ext.toUpperCase()}…
            </button>
          ))}
          <button type="button" className="btn btn--primary btn--small" onClick={() => void close()} data-testid="cover-done">
            Done
          </button>
        </footer>
      </div>
    </div>
  )
}
