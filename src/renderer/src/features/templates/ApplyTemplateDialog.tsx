/**
 * "Use template" dialog: one row per placeholder (sample footage, how long it
 * is, what goes in it). Clips can be picked from the project's library,
 * dragged in from the Media tab or Finder, or imported with "Add clips…"
 * (new imports fill the empty placeholders in order). Empty placeholders keep
 * the template's sample footage; "Replace clip" swaps it later.
 */
import { FilePlus2, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { projectDuration } from '@core/model/queries'
import { formatDuration } from '@core/model/time'
import type { Id, MediaAsset } from '@core/model/types'
import { applyEditTemplate, autoFill, defaultPlacement, slotAccepts, templateDurationOf, templateSlots, templateTextFields, type EditTemplate, type TemplateSlot } from '@core/templates/editTemplates'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { api } from '../../platform/api'
import { importPaths } from '../library/importMedia'
import { usePoster } from '../library/posters'
import { MEDIA_DRAG_TYPE } from '../timeline/TimelinePanel'
import { useEditTemplates } from './editTemplatesState'

type Placement = 'start' | 'insert' | 'overlay' | 'end'

const PLACEMENTS: { id: Placement; label: string }[] = [
  { id: 'start', label: 'At the start (push the video right)' },
  { id: 'insert', label: 'At the playhead (push later clips right)' },
  { id: 'overlay', label: 'At the playhead, on top (move nothing)' },
  { id: 'end', label: 'After the end' }
]

function placementFor(tpl: EditTemplate): Placement {
  return tpl.kind === 'intro' ? 'start' : tpl.kind === 'outro' ? 'end' : tpl.kind === 'overlay' ? 'overlay' : 'insert'
}

const secs = (us: number) => `${(us / 1e6).toFixed(1)} s`

function Thumb({ media }: { media: MediaAsset | undefined }) {
  const url = usePoster(media ?? { path: '', kind: 'audio', fileMtimeMs: 0 })
  return <span className="tpl-slot__thumb">{url ? <img src={url} alt="" draggable={false} /> : <span className="tpl-slot__thumb-empty">{media?.kind === 'audio' ? '♪' : ''}</span>}</span>
}

function SlotRow({ slot, tpl, fill, choices, onFill, onDropFiles }: { slot: TemplateSlot; tpl: EditTemplate; fill: MediaAsset | undefined; choices: MediaAsset[]; onFill(id: Id | null): void; onDropFiles(files: FileList): void }) {
  const [over, setOver] = useState(false)
  const sample = tpl.project.media[slot.sampleMediaId]
  const short = fill && fill.kind !== 'image' && slot.needs > 0 && fill.duration < slot.needs
  return (
    <li
      className={`tpl-slot${over ? ' is-over' : ''}${fill ? ' is-filled' : ''}`}
      data-testid="tpl-apply-slot"
      data-filled={fill ? fill.id : ''}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(MEDIA_DRAG_TYPE) || e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setOver(true)
        }
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        const id = e.dataTransfer.getData(MEDIA_DRAG_TYPE)
        if (id) onFill(id)
        else if (e.dataTransfer.files.length) onDropFiles(e.dataTransfer.files)
      }}
    >
      <span className="tpl-slot__num">{slot.index}</span>
      <Thumb media={fill ?? sample} />
      <span className="tpl-slot__info">
        <strong>{slot.label}</strong>
        <span>
          {secs(slot.duration)}
          {slot.accepts === 'audio' ? ' · sound' : ' · video or photo'}
          {slot.needs > slot.duration ? ` · needs ${secs(slot.needs)} of video (sped up)` : ''}
        </span>
        {short && <span className="tpl-slot__warn">This video is {secs(slot.needs - fill.duration)} too short; the clip will be shortened.</span>}
        {!fill && <span className="tpl-slot__sample">Keeps sample: {sample?.name ?? 'missing'}{sample?.missing ? ' (offline)' : ''}</span>}
      </span>
      <select className="fx-search tpl-slot__pick" aria-label={`Clip for ${slot.label}`} value={fill?.id ?? ''} onChange={(e) => onFill(e.target.value || null)}>
        <option value="">Keep sample</option>
        {choices.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
            {m.kind !== 'image' ? ` (${secs(m.duration)})` : ' (photo)'}
          </option>
        ))}
      </select>
    </li>
  )
}

function Dialog({ tpl }: { tpl: EditTemplate }) {
  const close = () => useEditTemplates.getState().openApply(null)
  const media = useEditor((s) => s.project.media)
  const settings = useEditor((s) => s.project.settings)
  const slots = useMemo(() => templateSlots(tpl), [tpl])
  const [fills, setFills] = useState<Record<Id, Id>>({})
  // TP-007: the template's text, retyped here (empty keeps the template's words).
  const textFields = useMemo(() => templateTextFields(tpl), [tpl])
  const [texts, setTexts] = useState<Record<Id, string>>({})
  const [placement, setPlacement] = useState<Placement>(placementFor(tpl))
  const library = useMemo(() => Object.values(media).filter((m) => !m.missing).sort((a, b) => a.name.localeCompare(b.name)), [media])

  const fillEmpty = (assets: MediaAsset[]) => {
    const empty = slots.filter((s) => !fills[s.clipId])
    setFills({ ...fills, ...autoFill(empty, assets) })
  }
  const importAndFill = async (paths: string[], into?: TemplateSlot) => {
    const assets = await importPaths(paths, { includeExisting: true, quiet: true })
    if (into && assets[0]) {
      if (slotAccepts(into, assets[0])) setFills({ ...fills, [into.clipId]: assets[0].id })
      else toast(`“${assets[0].name}” can't go in ${into.label}`, 'error')
    } else fillEmpty(assets)
  }
  const setFill = (slot: TemplateSlot, id: Id | null) => {
    const next = { ...fills }
    if (!id) delete next[slot.clipId]
    else if (media[id] && slotAccepts(slot, media[id])) next[slot.clipId] = id
    else return toast(`That can't go in ${slot.label}`, 'error')
    setFills(next)
  }

  const apply = () => {
    const st = editorStore.getState()
    const base = defaultPlacement(placement === 'start' ? 'intro' : placement === 'end' ? 'outro' : placement === 'overlay' ? 'overlay' : 'edit', st.project, st.playhead)
    const r = st.apply(`Use template “${tpl.name}”`, (p) => applyEditTemplate(p, tpl, { ...base, fills, texts }))
    if (!r.ok) return toast(r.error, 'error')
    st.select(r.value.clipIds)
    st.setPlayhead(r.value.at)
    for (const w of r.value.warnings) toast(w, 'info')
    const missing = slots.filter((s) => !fills[s.clipId]).length
    toast(missing ? `Added “${tpl.name}”. ${missing} placeholder${missing === 1 ? '' : 's'} still show${missing === 1 ? 's' : ''} sample footage: right-click › Replace clip to swap.` : `Added “${tpl.name}”`, 'success')
    close()
  }

  const tplSettings = tpl.project.settings
  const aspectDiffers = Math.abs(tplSettings.width / tplSettings.height - settings.width / settings.height) > 0.01
  const filled = Object.keys(fills).length

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal tpl-apply" role="dialog" aria-label={`Use template ${tpl.name}`} data-testid="tpl-apply-dialog">
        <header className="modal__header">
          <h2>
            Use “{tpl.name}” · {formatDuration(templateDurationOf(tpl))}
          </h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={close}>
            <X size={16} />
          </button>
        </header>
        <div className="modal__body">
          {slots.length ? (
            <>
              <p className="fx-hint">Pick a clip for each placeholder, or drag one in from the Media tab or Finder. Each keeps the template's length, effects and animation.</p>
              <button type="button" className="btn tpl-apply__import" data-testid="tpl-apply-import" onClick={() => void api.dialog.openMediaFiles().then((p) => importAndFill(p))}>
                <FilePlus2 size={14} /> Add clips… (fills empty placeholders in order)
              </button>
              <ol className="tpl-slots">
                {slots.map((s) => (
                  <SlotRow
                    key={s.clipId}
                    slot={s}
                    tpl={tpl}
                    fill={fills[s.clipId] ? media[fills[s.clipId]] : undefined}
                    choices={library.filter((m) => slotAccepts(s, m))}
                    onFill={(id) => setFill(s, id)}
                    onDropFiles={(files) => void importAndFill([...files].map((f) => api.media.pathForFile(f)).filter(Boolean), s)}
                  />
                ))}
              </ol>
            </>
          ) : (
            <p className="fx-hint">This template has no placeholders; it is added exactly as it was saved.</p>
          )}
          {textFields.length > 0 && (
            <div className="tpl-texts" data-testid="tpl-apply-texts">
              <p className="fx-hint">Text in this template. Leave a field as it is to keep the template's words.</p>
              {textFields.map((f) => (
                <label key={f.clipId} className="tpl-text">
                  <span>
                    {f.label} <em>at {secs(f.offset)}</em>
                  </span>
                  <textarea
                    rows={f.text.includes('\n') ? 2 : 1}
                    value={texts[f.clipId] ?? f.text}
                    maxLength={2000}
                    aria-label={f.label}
                    data-testid="tpl-apply-text"
                    onChange={(e) => setTexts({ ...texts, [f.clipId]: e.target.value })}
                    onKeyDown={(e) => e.stopPropagation()}
                  />
                </label>
              ))}
            </div>
          )}
          <label className="tpl-apply__where">
            <span>Where</span>
            <select className="fx-search" data-testid="tpl-apply-where" value={placement} onChange={(e) => setPlacement(e.target.value as Placement)}>
              {PLACEMENTS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          {aspectDiffers && (
            <p className="fx-hint">
              Made for a {tplSettings.width}×{tplSettings.height} canvas. Positions and sizes are relative, so it adapts to this {settings.width}×{settings.height} project.
            </p>
          )}
          {placement === 'end' && projectDuration(editorStore.getState().project) === 0 && <p className="fx-hint">The timeline is empty, so it starts at 0.</p>}
        </div>
        <footer className="modal__footer tpl-apply__footer">
          <span>
            {filled}/{slots.length} placeholders filled
          </span>
          <span style={{ flex: 1 }} />
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" data-testid="tpl-apply-confirm" onClick={apply}>
            Add to timeline
          </button>
        </footer>
      </div>
    </div>
  )
}

export function ApplyTemplateDialog() {
  const tpl = useEditTemplates((s) => s.applying)
  return tpl ? <Dialog key={tpl.id} tpl={tpl} /> : null
}
