/** Modal preview of one media file with its full metadata. */
import { FolderOpen, Plus, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { formatDuration, formatTimecode } from '@core/model/time'
import { effectiveSourceRange, setSourceRange } from '@core/media/sourceRange'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { mediaUsageCount } from '@core/model/queries'
import { previewSourcePath } from '@core/model/mediaPaths'
import type { Id } from '@core/model/types'
import { useEditor } from '../../state/editor'
import { api } from '../../platform/api'
import { addMediaToTimeline } from './addMedia'

const usePreview = create<{ mediaId: Id | null }>()(() => ({ mediaId: null }))

export function openMediaPreview(mediaId: Id): void {
  usePreview.setState({ mediaId })
}

function closePreview(): void {
  usePreview.setState({ mediaId: null })
}

export function formatBytes(n: number): string {
  if (!n) return '—'
  const u = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let v = n
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024
    i++
  }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`
}

export function MediaPreviewDialog() {
  const mediaId = usePreview((s) => s.mediaId)
  const asset = useEditor((s) => (mediaId ? s.project.media[mediaId] : undefined))
  const uses = useEditor((s) => (mediaId ? mediaUsageCount(s.project, mediaId) : 0))
  const fps = useEditor((s) => s.project.settings.fps)
  const mediaRef = useRef<HTMLVideoElement & HTMLAudioElement>(null)
  const [time, setTime] = useState(0)
  /** Mark In / Out at the player's current time (MI-009). */
  const mark = (which: 'in' | 'out') => {
    const el = mediaRef.current
    if (!el || !mediaId) return
    const t = Math.round(el.currentTime * 1e6)
    const r = editorStore.getState().apply(which === 'in' ? 'Mark source In' : 'Mark source Out', (p) => setSourceRange(p, mediaId, which === 'in' ? { in: t } : { out: t }))
    if (!r.ok) toast(r.error, 'error')
  }
  const clearMarks = () => {
    if (mediaId) editorStore.getState().apply('Clear source In/Out', (p) => setSourceRange(p, mediaId, null))
  }
  useEffect(() => {
    if (!mediaId) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closePreview()
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement
      if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.key === 'i' || e.key === 'I') mark('in')
        else if (e.key === 'o' || e.key === 'O') mark('out')
        else if (e.key === 'x' || e.key === 'X') clearMarks()
      }
      // Keep editor shortcuts (Space = play timeline, arrows) away while the dialog is open.
      e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [mediaId])
  if (!mediaId || !asset) return null
  const range = effectiveSourceRange(asset)
  const timed = asset.kind !== 'image' && asset.duration > 0
  const pct = (us: number) => `${(100 * us) / Math.max(1, asset.duration)}%`
  const seek = (us: number) => {
    if (mediaRef.current) mediaRef.current.currentTime = us / 1e6
  }
  const src = api.media.urlFor(previewSourcePath(asset))
  const playable = !asset.missing && !(asset.conversionNote && !asset.convertedPath)
  const rows: [string, string][] = [
    ['File', asset.path.split(/[\\/]/).pop() ?? ''],
    ['Location', asset.path],
    ['Type', asset.kind],
    ...(asset.kind !== 'image' ? ([['Duration', formatDuration(asset.duration)]] as [string, string][]) : []),
    ...(asset.width ? ([['Resolution', `${asset.width} × ${asset.height}${asset.rotation ? ` (rotated ${asset.rotation}°)` : ''}`]] as [string, string][]) : []),
    ...(asset.fps ? ([['Frame rate', `${asset.fps} fps`]] as [string, string][]) : []),
    ...(asset.videoCodec && asset.kind !== 'image' ? ([['Video codec', asset.videoCodec]] as [string, string][]) : []),
    ...(asset.audioCodec ? ([['Audio', `${asset.audioCodec}${asset.sampleRate ? `, ${asset.sampleRate / 1000} kHz` : ''}${asset.channels ? `, ${asset.channels === 1 ? 'mono' : asset.channels === 2 ? 'stereo' : `${asset.channels} ch`}` : ''}`]] as [string, string][]) : []),
    ['File size', formatBytes(asset.fileSize)],
    ['Imported', new Date(asset.importedAt).toLocaleString()],
    ['Used on timeline', uses ? `${uses} clip${uses > 1 ? 's' : ''}` : 'Not used'],
    ['Proxy', asset.proxyPath ? 'Ready' : 'None'],
    ...(asset.convertedPath || asset.conversionNote ? ([['Conversion', asset.convertedPath ? 'Converted locally for editing' : (asset.conversionNote ?? '')]] as [string, string][]) : [])
  ]
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closePreview()}>
      <div className="modal media-preview" role="dialog" aria-label={`Preview ${asset.name}`}>
        <header className="modal__header">
          <h2>{asset.name}</h2>
          <button type="button" className="icon-btn" aria-label="Close preview" onClick={closePreview}>
            <X size={16} />
          </button>
        </header>
        <div className="media-preview__stage">
          {!playable ? (
            <div className="empty-state">
              <p>{asset.missing ? 'The original file is missing. Relink it to preview.' : 'Converting for preview…'}</p>
            </div>
          ) : asset.kind === 'video' ? (
            <video ref={mediaRef} src={src} controls autoPlay crossOrigin="anonymous" className="media-preview__media" data-testid="media-preview-video" onTimeUpdate={(e) => setTime(Math.round(e.currentTarget.currentTime * 1e6))} />
          ) : asset.kind === 'image' ? (
            <img src={src} alt={asset.name} crossOrigin="anonymous" className="media-preview__media media-preview__media--checker" />
          ) : (
            <audio ref={mediaRef} src={src} controls autoPlay crossOrigin="anonymous" className="media-preview__audio" onTimeUpdate={(e) => setTime(Math.round(e.currentTarget.currentTime * 1e6))} />
          )}
        </div>
        {timed && playable && (
          <div className="source-range" data-testid="source-range">
            <div
              className="source-range__bar"
              role="slider"
              aria-label="Source position"
              aria-valuemin={0}
              aria-valuemax={asset.duration}
              aria-valuenow={time}
              onPointerDown={(e) => {
                const r = e.currentTarget.getBoundingClientRect()
                seek(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * asset.duration)
              }}
            >
              {range && <span className="source-range__sel" style={{ left: pct(range.in), width: pct(range.out - range.in) }} data-testid="source-range-sel" />}
              <span className="source-range__head" style={{ left: pct(time) }} />
            </div>
            <div className="source-range__row">
              <button type="button" className="btn btn--small" onClick={() => mark('in')} data-testid="source-mark-in" data-tooltip="Mark In at the current frame (I)">
                Mark In
              </button>
              <button type="button" className="btn btn--small" onClick={() => mark('out')} data-testid="source-mark-out" data-tooltip="Mark Out at the current frame (O)">
                Mark Out
              </button>
              <span className="mono source-range__text" data-testid="source-range-text">
                {range ? `In ${formatTimecode(range.in, fps)} · Out ${formatTimecode(range.out, fps)} · ${formatDuration(range.out - range.in)}` : 'Whole file (I / O to mark a part)'}
              </span>
              {range && (
                <>
                  <button type="button" className="btn btn--small" onClick={() => seek(range.in)}>
                    Go to In
                  </button>
                  <button type="button" className="btn btn--small" onClick={clearMarks} data-testid="source-clear" data-tooltip="Use the whole file again (X)">
                    Clear
                  </button>
                </>
              )}
            </div>
          </div>
        )}
        <dl className="media-preview__meta">
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd title={v}>{v}</dd>
            </div>
          ))}
        </dl>
        <footer className="modal__footer">
          <button type="button" className="btn" onClick={() => void api.media.reveal(asset.path)} disabled={asset.missing}>
            <FolderOpen size={14} /> Show in Finder
          </button>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => {
              addMediaToTimeline(asset)
              closePreview()
            }}
          >
            <Plus size={14} /> {range ? 'Add In–Out to timeline' : 'Add to timeline'}
          </button>
        </footer>
      </div>
    </div>
  )
}
