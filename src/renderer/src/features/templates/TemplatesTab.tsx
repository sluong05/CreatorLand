/**
 * Left-panel "Templates" tab: save the selection (or the whole timeline) as a
 * reusable edit template, and browse saved templates. Clicking a template opens
 * the "Use template" dialog where new clips go into its placeholders.
 */
import { exportEditTemplate, importEditTemplates } from './templateFiles'
import { orderedEditTemplates } from './editTemplatesState'
import { Download, Film, FolderOpen, Image as ImageIcon, LayoutTemplate, Music, Save } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { formatDuration } from '@core/model/time'
import {
  EDIT_TEMPLATE_KINDS,
  createEditTemplate,
  defaultSlotIds,
  templateClipIds,
  templateDurationOf,
  templateSlots,
  type EditTemplate,
  type EditTemplateKind
} from '@core/templates/editTemplates'
import type { Clip } from '@core/model/types'
import { useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { api } from '../../platform/api'
import { openContextMenu } from '../../ui/ContextMenu'
import { usePoster } from '../library/posters'
import { useEditTemplates } from './editTemplatesState'
import './templates.css'

const KIND_LABEL = Object.fromEntries(EDIT_TEMPLATE_KINDS.map((k) => [k.id, k.label])) as Record<EditTemplateKind, string>

function clipIcon(c: Clip) {
  if (c.type === 'audio') return <Music size={12} />
  if (c.type === 'image') return <ImageIcon size={12} />
  return <Film size={12} />
}

function SaveSection() {
  const project = useEditor((s) => s.project)
  const selection = useEditor((s) => s.selection.clipIds)
  const save = useEditTemplates((s) => s.save)
  const [name, setName] = useState('')
  const [kind, setKind] = useState<EditTemplateKind>('intro')
  // Media clips the user switched away from their default (placeholder <-> keep).
  const [flipped, setFlipped] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)

  const ids = useMemo(() => templateClipIds(project, selection), [project, selection])
  const mediaClips = useMemo(() => ids.map((id) => project.clips[id]).filter((c) => 'mediaId' in c).sort((a, b) => a.start - b.start), [ids, project])
  const defaults = useMemo(() => new Set(defaultSlotIds(project, ids)), [project, ids])
  const isSlot = (id: string) => defaults.has(id) !== flipped.has(id)
  const slots = mediaClips.filter((c) => isSlot(c.id))

  const toggle = (id: string) => {
    const next = new Set(flipped)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setFlipped(next)
  }

  const onSave = async () => {
    setBusy(true)
    try {
      const tpl = createEditTemplate(project, selection, { name: name || `${KIND_LABEL[kind]} template`, kind, slots: slots.map((c) => c.id) })
      const r = await save(tpl)
      if (r.ok) {
        toast(`Saved template “${tpl.name}” with ${tpl.slots.length} placeholder${tpl.slots.length === 1 ? '' : 's'}`, 'success')
        setName('')
        setFlipped(new Set())
      } else toast(r.error, 'error')
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="tpl-save" data-testid="tpl-save-section">
      <header className="tpl-save__head">
        <Save size={14} />
        <span>Save as template</span>
      </header>
      <p className="fx-hint">
        {selection.length ? `${ids.length} selected clip${ids.length === 1 ? '' : 's'}` : ids.length ? `The whole timeline (${ids.length} clips). Select clips to save only part of it.` : 'Add clips to the timeline first.'}
      </p>
      <input className="fx-search" data-testid="tpl-name" placeholder="Template name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
      <div className="fx-chips" role="radiogroup" aria-label="Template type">
        {EDIT_TEMPLATE_KINDS.map((k) => (
          <button key={k.id} type="button" role="radio" aria-checked={kind === k.id} className={`fx-chip${kind === k.id ? ' is-active' : ''}`} data-tooltip={k.hint} data-testid={`tpl-kind-${k.id}`} onClick={() => setKind(k.id)}>
            {k.label}
          </button>
        ))}
      </div>
      {mediaClips.length > 0 && (
        <div className="tpl-save__slots">
          <div className="tpl-save__sub">Placeholders (new clips go here when you use it)</div>
          {mediaClips.slice(0, 24).map((c) => (
            <label key={c.id} className="tpl-save__slot" data-testid="tpl-slot-toggle">
              <input type="checkbox" checked={isSlot(c.id)} onChange={() => toggle(c.id)} />
              {clipIcon(c)}
              <span className="tpl-save__slot-name">{c.name}</span>
              <span className="tpl-save__slot-len">{(c.duration / 1e6).toFixed(1)} s</span>
            </label>
          ))}
          {mediaClips.length > 24 && <p className="fx-hint">…and {mediaClips.length - 24} more</p>}
          <p className="fx-hint">Unticked clips (like music) stay in the template as they are.</p>
        </div>
      )}
      <button type="button" className="btn btn--primary" data-testid="tpl-save" disabled={busy || !ids.length} onClick={() => void onSave()}>
        Save template
      </button>
    </section>
  )
}

function TemplateCover({ tpl }: { tpl: EditTemplate }) {
  const first = templateSlots(tpl)[0]
  const sample = first ? tpl.project.media[first.sampleMediaId] : Object.values(tpl.project.media).find((m) => m.kind !== 'audio')
  const url = usePoster(sample ?? { path: '', kind: 'audio', fileMtimeMs: 0 })
  return url ? <img className="tpl-card__img" src={url} alt="" draggable={false} /> : <LayoutTemplate className="tpl-card__icon" size={26} />
}

function TemplateCard({ tpl }: { tpl: EditTemplate }) {
  const openApply = useEditTemplates((s) => s.openApply)
  const remove = useEditTemplates((s) => s.remove)
  const rename = useEditTemplates((s) => s.rename)
  const duplicate = useEditTemplates((s) => s.duplicate)
  const move = useEditTemplates((s) => s.move)
  const [renaming, setRenaming] = useState(false)
  const n = tpl.slots.length
  const menu = (e: React.MouseEvent) =>
    openContextMenu(e, [
      { label: 'Use template…', onSelect: () => openApply(tpl) },
      { label: 'Rename', testId: 'tpl-menu-rename', onSelect: () => setRenaming(true) },
      { label: 'Duplicate', testId: 'tpl-menu-duplicate', onSelect: () => void duplicate(tpl.id).then((r) => (r.ok ? toast(`Saved “${r.value.name}”`, 'success') : toast(r.error, 'error'))) },
      { label: 'Move to front', testId: 'tpl-menu-first', onSelect: () => void move(tpl.id, -Infinity) },
      { label: 'Move earlier', testId: 'tpl-menu-earlier', onSelect: () => void move(tpl.id, -1) },
      { label: 'Move later', testId: 'tpl-menu-later', onSelect: () => void move(tpl.id, 1) },
      { label: 'Export template…', testId: 'tpl-menu-export', onSelect: () => void exportEditTemplate(tpl) },
      { label: 'Show in Finder', onSelect: () => void api.editTemplates.reveal() },
      'separator',
      { label: 'Delete template', danger: true, onSelect: () => void remove(tpl.id) }
    ])
  return (
    <div className="tpl-card" data-testid="tpl-card" data-template-id={tpl.id} onContextMenu={menu}>
      <button type="button" className="tpl-card__main" onClick={() => openApply(tpl)} data-tooltip="Use this template">
        <span className="tpl-card__thumb">
          <TemplateCover tpl={tpl} />
          <span className="tpl-card__kind">{KIND_LABEL[tpl.kind]}</span>
          <span className="tpl-card__dur">{formatDuration(templateDurationOf(tpl))}</span>
        </span>
        {!renaming && <span className="tpl-card__name">{tpl.name}</span>}
        <span className="tpl-card__meta">{n ? `${n} clip${n === 1 ? '' : 's'} to fill` : 'No placeholders'}</span>
      </button>
      {renaming && (
        <input
          className="fx-search tpl-card__rename"
          autoFocus
          defaultValue={tpl.name}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
            if (e.key === 'Escape') setRenaming(false)
          }}
          onBlur={(e) => {
            setRenaming(false)
            const v = e.target.value.trim()
            if (v && v !== tpl.name) void rename(tpl.id, v).then((r) => !r.ok && toast(r.error, 'error'))
          }}
        />
      )}
    </div>
  )
}

export function TemplatesTab() {
  const templates = useEditTemplates((s) => s.templates)
  const loaded = useEditTemplates((s) => s.loaded)
  const load = useEditTemplates((s) => s.load)
  useEffect(() => void load(true), [load])
  // UI-007: search saved templates by name or kind.
  const [q, setQ] = useState('')
  const needle = q.trim().toLowerCase()
  const shown = needle ? templates.filter((t) => t.name.toLowerCase().includes(needle) || t.kind.toLowerCase().includes(needle)) : templates
  return (
    <div className="fx-tab tpl-tab" data-testid="templates-tab">
      <SaveSection />
      <header className="tpl-list__head">
        <span>My templates</span>
        <button type="button" className="tpl-link" onClick={() => void importEditTemplates()} data-testid="tpl-import" data-tooltip="Import .cltemplatepack or .cltemplate files">
          <Download size={12} /> Import…
        </button>
        <button type="button" className="tpl-link" onClick={() => void api.editTemplates.reveal()} data-tooltip="Templates are files in Movies › CreatorLand › Templates › Edit Templates">
          <FolderOpen size={12} /> Folder
        </button>
      </header>
      {loaded && !templates.length && <p className="fx-hint">No templates yet. Finish an intro, outro or a whole edit, select it (or nothing for everything) and save it above. Then click it here to reuse it with new clips.</p>}
      {templates.length > 0 && <input className="fx-search" type="search" value={q} placeholder="Search my templates" aria-label="Search my templates" data-testid="tpl-search" onChange={(e) => setQ(e.target.value)} />}
      {needle && !shown.length && <p className="fx-hint">No template matches “{q.trim()}”.</p>}
      <div className="tpl-grid">
        {orderedEditTemplates(shown).map((t) => (
          <TemplateCard key={t.id} tpl={t} />
        ))}
      </div>
    </div>
  )
}
