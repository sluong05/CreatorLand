/** "Cover" tile in the main track's header (TL-029): thumbnail of the cover; click opens the cover designer. */
import { ImageIcon } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { effectiveCover } from '@core/cover/cover'
import { editorStore, useEditor } from '../../state/editor'
import { COVER_DIALOG_EVENT } from '../../app/commands'
import { renderCoverCanvas } from './renderCover'

export function CoverTile() {
  const cover = useEditor((s) => s.project.cover ?? null)
  const ref = useRef<HTMLSpanElement>(null)
  const key = JSON.stringify(cover)
  useEffect(() => {
    let alive = true
    const p = editorStore.getState().project
    if (!effectiveCover(p)) {
      ref.current?.replaceChildren()
      return
    }
    const id = window.setTimeout(() => {
      void renderCoverCanvas(p, 96).then((c) => alive && ref.current?.replaceChildren(c))
    }, 150)
    return () => {
      alive = false
      window.clearTimeout(id)
    }
  }, [key])
  return (
    <button
      type="button"
      className={`cover-tile${cover ? ' has-cover' : ''}`}
      data-testid="cover-tile"
      data-tooltip={cover ? 'Edit the cover' : 'Choose a cover (frame or photo, with text)'}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={() => window.dispatchEvent(new Event(COVER_DIALOG_EVENT))}
    >
      <span className="cover-tile__thumb">
        {!cover && <ImageIcon size={12} />}
        {/* Filled imperatively with the rendered canvas; no React children inside. */}
        <span className="cover-tile__img" ref={ref} />
      </span>
      <span className="cover-tile__label">Cover</span>
    </button>
  )
}
