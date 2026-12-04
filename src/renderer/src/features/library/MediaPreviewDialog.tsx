/** Modal preview of one media file with its full metadata. */
import { FolderOpen, Plus, X } from 'lucide-react'
import { useEffect } from 'react'
import { create } from 'zustand'
import { formatDuration } from '@core/model/time'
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
  useEffect(() => {
    if (!mediaId) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closePreview()
      // Keep editor shortcuts (Space = play timeline, arrows) away while the dialog is open.
      e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [mediaId])
  if (!mediaId || !asset) return null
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
            <video src={src} controls autoPlay crossOrigin="anonymous" className="media-preview__media" />
          ) : asset.kind === 'image' ? (
            <img src={src} alt={asset.name} crossOrigin="anonymous" className="media-preview__media media-preview__media--checker" />
          ) : (
            <audio src={src} controls autoPlay crossOrigin="anonymous" className="media-preview__audio" />
          )}
        </div>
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
            <Plus size={14} /> Add to timeline
          </button>
        </footer>
      </div>
    </div>
  )
}
