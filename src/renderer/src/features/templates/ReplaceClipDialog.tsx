/**
 * "Replace clip" picker (clip right-click menu): swap a clip's footage for
 * another file and keep its place, length, effects, keyframes and transitions.
 * This is also how a template placeholder that still shows sample footage gets
 * filled later.
 */
import { FilePlus2, X } from 'lucide-react'
import { useMemo } from 'react'
import { canReplaceWith, replaceClipMedia } from '@core/timeline/replaceMedia'
import type { Clip, MediaAsset } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { api } from '../../platform/api'
import { importPaths } from '../library/importMedia'
import { usePoster } from '../library/posters'
import { useEditTemplates } from './editTemplatesState'

function Choice({ m, onPick }: { m: MediaAsset; onPick(): void }) {
  const url = usePoster(m)
  return (
    <button type="button" className="tpl-replace__item" data-testid="tpl-replace-choice" data-media-id={m.id} onClick={onPick}>
      <span className="tpl-slot__thumb">{url ? <img src={url} alt="" draggable={false} /> : <span className="tpl-slot__thumb-empty">{m.kind === 'audio' ? '♪' : ''}</span>}</span>
      <span className="tpl-replace__name">{m.name}</span>
      <span className="tpl-replace__len">{m.kind === 'image' ? 'photo' : `${(m.duration / 1e6).toFixed(1)} s`}</span>
    </button>
  )
}

export function replaceClipWith(clipId: string, mediaId: string): boolean {
  const st = editorStore.getState()
  const r = st.apply('Replace clip', (p) => replaceClipMedia(p, clipId, mediaId))
  if (!r.ok) {
    toast(r.error, 'error')
    return false
  }
  if (r.value.warning) toast(r.value.warning, 'info')
  st.select([clipId])
  return true
}

function Dialog({ clip }: { clip: Clip }) {
  const close = () => useEditTemplates.getState().openReplace(null)
  const media = useEditor((s) => s.project.media)
  const choices = useMemo(() => Object.values(media).filter((m) => !m.missing && canReplaceWith(clip, m) && !('mediaId' in clip && clip.mediaId === m.id)), [media, clip])
  const pick = (id: string) => replaceClipWith(clip.id, id) && close()
  const importOne = async () => {
    const assets = await importPaths(await api.dialog.openMediaFiles(), { includeExisting: true, quiet: true })
    const m = assets.find((a) => canReplaceWith(clip, a))
    if (m) pick(m.id)
    else if (assets.length) toast(`Pick a ${clip.type === 'audio' ? 'file with sound' : 'video or photo'}`, 'error')
  }
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal tpl-replace" role="dialog" aria-label="Replace clip" data-testid="tpl-replace-dialog">
        <header className="modal__header">
          <h2>Replace “{clip.name}” · {(clip.duration / 1e6).toFixed(1)} s</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={close}>
            <X size={16} />
          </button>
        </header>
        <div className="modal__body">
          <p className="fx-hint">The new clip keeps this clip's place, length, effects, keyframes and transitions.</p>
          <button type="button" className="btn tpl-apply__import" onClick={() => void importOne()}>
            <FilePlus2 size={14} /> Import a file…
          </button>
          {choices.length ? (
            <div className="tpl-replace__grid">
              {choices.map((m) => (
                <Choice key={m.id} m={m} onPick={() => pick(m.id)} />
              ))}
            </div>
          ) : (
            <p className="fx-hint">Nothing in the library fits yet. Import a file.</p>
          )}
        </div>
      </div>
    </div>
  )
}

export function ReplaceClipDialog() {
  const id = useEditTemplates((s) => s.replacing)
  const clip = useEditor((s) => (id ? s.project.clips[id] : undefined))
  return clip ? <Dialog key={clip.id} clip={clip} /> : null
}
