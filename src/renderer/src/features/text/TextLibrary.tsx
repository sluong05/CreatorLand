/**
 * Left-panel "Text" tab: quick text, templates (built-in + saved), shapes and
 * the subtitle editor with SRT import/export.
 */
import { exportPresets, importPresets } from '../templates/templateFiles'
import { usePrefs } from '../settings/appPrefs'
import { captionStyleFor } from '../ai/aiActions'
import { useCardMotion } from '../../ui/useCardMotion'
import { Circle, Download, Merge, Minus, MoveRight, Plus, Square, Star, Trash2, Triangle, Upload } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createShapeClip, createTextClip } from '@core/model/factories'
import { MATTE_SWATCHES, addColorMatte } from '@core/media/colorMatte'
import { formatTimecode } from '@core/model/time'
import { clipEnd, clipsOnTrack } from '@core/model/queries'
import { addClip, findOrCreateTrackFor } from '@core/timeline/operations'
import { CAPTION_EXPORT_FORMATS, parseSubtitles, serializeCaptions, type CaptionExportFormat } from '@core/text/subtitleFormats'
import { TEMPLATE_CATEGORIES, filterTemplates, usedCategories } from '@core/text/templateSearch'
import type { TemplateCategory } from '@core/text/templates'
import { CaptionTrackTools, CueTimes } from './CaptionTrackTools'
import { addSubtitleCue, applySubtitleStyleToTrack, importSubtitleCues, subtitleCuesFromTrack, subtitleTracks } from '@core/text/subtitles'
import { setTextContent } from '@core/text/words'
import { BUILT_IN_TEMPLATES, insertTemplate, templateDuration, templateFromClips, type GraphicTemplate } from '@core/text/templates'
import type { Id, Project, ShapeKind, TextClip, TextProps } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { api } from '../../platform/api'
import { openContextMenu, type MenuEntry } from '../../ui/ContextMenu'
import { TemplateThumb } from './TemplateThumb'
import { orderedUserTemplates, useUserTemplates } from './userTemplates'
import { assetDragProps } from '../effects/assetDrag'
import { clearHoverPreview, setHoverPreview } from '../effects/hoverPreview'
import { CategoryChips, ChipEmpty, FavoriteStar, isLibraryChip, useCategory, useChipItems } from '../effects/LibraryGrid'
import { libraryMenu } from '../effects/libraryMenu'
import { markUsed, userLib, useUserLibrary } from '../../state/userLibrary'
import { textDurationPref } from '../settings/appPrefs'
import { FindReplace, Resplit, mergeSelected, mergeWithNext, splitCueAtCaret } from './CaptionTools'
import './text.css'

/** Built-in templates are shown in these groups (anything else follows ungrouped). */
const TEMPLATE_GROUPS: [TemplateCategory | 'other', string][] = [
  ['title', 'Titles'],
  ['lower-third', 'Lower thirds'],
  ['scoreboard', 'Scoreboards'],
  ['subtitle', 'Captions & subtitles'],
  ['other', 'More']
]
const GROUPED = new Set<string>(TEMPLATE_GROUPS.map(([c]) => c))

const st = () => editorStore.getState()

/** "Default text": the style saved with "Set as default" (TP-025), else the built-in one. */
export function defaultTextProps(): Partial<TextProps> {
  return { fontSize: 0.07, ...(userLib().defaultTextStyle ?? {}), content: 'Default text' }
}

export function addTextAtPlayhead(text: Partial<TextProps>, label = 'Add text'): void {
  const s = st()
  const r = s.apply(label, (p) => {
    const draft = createTextClip({ trackId: '', start: s.playhead }, text, textDurationPref())
    const track = findOrCreateTrackFor(p, 'text', draft.start, draft.duration)
    return addClip(p, { ...draft, trackId: track.id }).id
  })
  if (r.ok) s.select([r.value])
  else toast(r.error, 'error')
}

/** Full-canvas colour matte at the playhead (MI-028, core/media/colorMatte.ts). */
export function addColorMatteAtPlayhead(color = '#000000'): void {
  const s = st()
  const r = s.apply('Add colour matte', (p) => addColorMatte(p, s.playhead, color))
  if (r.ok) s.select([r.value])
  else toast(r.error, 'error')
}

function ColorMatteSection() {
  const [custom, setCustom] = useState('#1a1a1a')
  return (
    <Section title="Colour mattes">
      <div className="shape-grid" data-testid="color-mattes">
        {MATTE_SWATCHES.map((c) => (
          <button key={c} type="button" className="shape-btn" data-testid={`matte-${c.slice(1)}`} onClick={() => addColorMatteAtPlayhead(c)} aria-label={`Add ${c} colour matte`} data-tooltip="Full-frame colour clip">
            <span className="matte-swatch" style={{ background: c }} />
            <span>{c}</span>
          </button>
        ))}
        <label className="shape-btn" data-tooltip="Pick any colour, then add">
          <input type="color" value={custom} aria-label="Matte colour" onChange={(e) => setCustom(e.target.value)} />
          <button type="button" className="btn btn--small" onClick={() => addColorMatteAtPlayhead(custom)}>
            Add
          </button>
        </label>
      </div>
    </Section>
  )
}

function addShapeAtPlayhead(kind: ShapeKind, rounded = false): void {
  const s = st()
  const r = s.apply(`Add ${kind}`, (p) => {
    const draft = createShapeClip({ trackId: '', start: s.playhead }, kind)
    if (rounded) {
      draft.shape.cornerRadius = 0.2
      draft.name = 'Rounded rectangle'
    }
    if (kind === 'line') {
      draft.visual.transform.scaleY = 0.006
      draft.visual.transform.scaleX = 0.4
      draft.shape.fill = '#ffffff'
    }
    if (kind === 'ellipse' || kind === 'star') {
      // Square-ish on a 16:9 canvas.
      const ar = p.settings.width / p.settings.height
      draft.visual.transform.scaleY = draft.visual.transform.scaleX * ar
    }
    if (kind === 'arrow') draft.visual.transform.scaleY = 0.15
    const track = findOrCreateTrackFor(p, 'shape', draft.start, draft.duration)
    return addClip(p, { ...draft, trackId: track.id }).id
  })
  if (r.ok) s.select([r.value])
  else toast(r.error, 'error')
}

function useInsertTemplate() {
  return (tpl: GraphicTemplate) => {
    clearHoverPreview()
    const s = st()
    const r = s.apply(`Add ${tpl.name}`, (p) => insertTemplate(p, tpl, s.playhead))
    if (r.ok) {
      s.select(r.value)
      markUsed('textTemplate', tpl.id)
    } else toast(r.error, 'error')
  }
}

/** Player preview of a template at the playhead (TP-024): loops its first seconds, no undo step. */
function templatePreview(tpl: GraphicTemplate, key: string) {
  const at = st().playhead
  return { key, clipIds: [], animate: false, loop: { start: at, duration: Math.max(1, Math.min(templateDuration(tpl), 3_000_000)) }, recipe: (p: Project) => void insertTemplate(p, tpl, at) }
}

function TemplateCard({ tpl, onInsert, onDelete }: { tpl: GraphicTemplate; onInsert(): void; onDelete?(): void }) {
  const [hovered, setHover] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const motion = useCardMotion(hovered)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const key = `tpl:${tpl.id}`
  const stop = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    clearHoverPreview(key)
  }
  useEffect(() => stop, []) // eslint-disable-line react-hooks/exhaustive-deps
  // TP-005: rename / duplicate / reorder the user's own templates.
  const mine = !tpl.builtIn
  const userItems: MenuEntry[] = mine
    ? [
        'separator',
        { label: 'Rename…', testId: 'text-tpl-rename', onSelect: () => setRenaming(true) },
        { label: 'Duplicate', testId: 'text-tpl-duplicate', onSelect: () => void useUserTemplates.getState().duplicate(tpl.id).then((r) => (r.ok ? toast(`Saved “${r.name}”`, 'success') : toast(r.error, 'error'))) },
        { label: 'Move to front', testId: 'text-tpl-first', onSelect: () => void useUserTemplates.getState().move(tpl.id, -Infinity) },
        { label: 'Move earlier', testId: 'text-tpl-earlier', onSelect: () => void useUserTemplates.getState().move(tpl.id, -1) },
        { label: 'Move later', testId: 'text-tpl-later', onSelect: () => void useUserTemplates.getState().move(tpl.id, 1) }
      ]
    : []
  if (renaming)
    return (
      <div className="template-card template-card--renaming" data-testid={`template-${tpl.id}`}>
        <TemplateThumb template={tpl} />
        <input
          className="template-card__rename"
          autoFocus
          defaultValue={tpl.name}
          aria-label="Template name"
          data-testid="text-tpl-rename-input"
          onFocus={(e) => e.target.select()}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
            if (e.key === 'Escape') setRenaming(false)
          }}
          onBlur={(e) => {
            setRenaming(false)
            const v = e.target.value.trim()
            if (v && v !== tpl.name) void useUserTemplates.getState().rename(tpl.id, v).then((r) => !r.ok && toast(r.error, 'error'))
          }}
        />
      </div>
    )
  return (
    <button
      type="button"
      className="template-card"
      data-testid={`template-${tpl.id}`}
      {...assetDragProps({ kind: 'textTemplate', id: tpl.id })}
      onClick={() => {
        motion.onPointerDown()
        onInsert()
      }}
      data-tooltip={`Add “${tpl.name}” at the playhead`}
      onMouseEnter={() => {
        setHover(true)
        timer.current = setTimeout(() => setHoverPreview(templatePreview(tpl, key)), 150)
      }}
      onMouseLeave={() => {
        setHover(false)
        stop()
      }}
      onContextMenu={(e) =>
        openContextMenu(
          e,
          libraryMenu({
            kind: 'textTemplate',
            id: tpl.id,
            name: tpl.name,
            addToTimeline: { run: onInsert },
            preview: {
              run: () => {
                const p = templatePreview(tpl, `menu:${key}`)
                setHoverPreview(p)
                const end = () => {
                  clearHoverPreview(p.key)
                  window.removeEventListener('pointerdown', end, true)
                }
                setTimeout(() => window.addEventListener('pointerdown', end, true), 0)
              }
            },
            extra: [...userItems, ...(onDelete ? (['separator', { label: 'Delete template', danger: true, onSelect: onDelete }] as MenuEntry[]) : [])]
          })
        )
      }
    >
      <TemplateThumb template={tpl} playing={motion.animate} />
      <FavoriteStar kind="textTemplate" id={tpl.id} name={tpl.name} />
      <span className="template-card__name">{tpl.name}</span>
    </button>
  )
}

function Section({ title, children, actions }: { title: string; children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <section className="text-lib__section">
      <header className="text-lib__header">
        <span>{title}</span>
        {actions}
      </header>
      {children}
    </section>
  )
}

function TemplatesSection() {
  const userRaw = useUserTemplates((s) => s.templates)
  const user = useMemo(() => orderedUserTemplates(userRaw), [userRaw])
  const load = useUserTemplates((s) => s.load)
  const save = useUserTemplates((s) => s.save)
  const remove = useUserTemplates((s) => s.remove)
  const selection = useEditor((s) => s.selection.clipIds)
  const project = useEditor((s) => s.project)
  const insert = useInsertTemplate()
  const [name, setName] = useState('')
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<TemplateCategory | 'all'>('all')
  const everything = useMemo(() => [...BUILT_IN_TEMPLATES, ...user], [user])
  const shown = useMemo(() => filterTemplates(everything, query, category), [everything, query, category])
  const shownBuiltIn = shown.filter((t) => t.builtIn)
  const shownMine = shown.filter((t) => !t.builtIn)
  const [chip, setChip] = useCategory<never>()
  useEffect(() => void load(), [load])

  const savable = selection.filter((id) => {
    const c = project.clips[id]
    return c && (c.type === 'text' || c.type === 'shape')
  })

  const saveSelection = async () => {
    try {
      const tpl = templateFromClips(project, savable, name || 'My template')
      const r = await save(tpl)
      if (r.ok) {
        toast(`Saved template “${tpl.name}”`, 'success')
        setName('')
      } else toast(r.error, 'error')
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  const card = (tpl: GraphicTemplate) => <TemplateCard key={tpl.id} tpl={tpl} onInsert={() => insert(tpl)} onDelete={tpl.builtIn ? undefined : () => void remove(tpl.id)} />
  const all = useMemo(() => [...BUILT_IN_TEMPLATES, ...user], [user])
  const chosen = useChipItems(all, chip, 'textTemplate', (t) => t.id, () => true)

  return (
    <Section title="Templates">
      <div className="template-filter">
        <input type="search" value={query} placeholder="Search templates" onChange={(e) => setQuery(e.target.value)} aria-label="Search templates" data-testid="template-search" />
        <div className="template-cats" role="tablist" aria-label="Template categories">
          {usedCategories(everything).map((c) => (
            <button key={c.id} type="button" role="tab" aria-selected={category === c.id} className={category === c.id ? 'is-active' : ''} onClick={() => setCategory(c.id)} data-testid={`template-cat-${c.id}`}>
              {c.label}
            </button>
          ))}
        </div>
      </div>
      <CategoryChips<never> items={[]} value={chip} onChange={setChip} library="textTemplate" />
      <ChipEmpty chip={chip} count={chosen.length} />
      {isLibraryChip(chip) && <div className="template-grid">{chosen.filter((t) => shown.includes(t)).map(card)}</div>}
      {!isLibraryChip(chip) &&
        TEMPLATE_GROUPS.map(([cat, label]) => {
          const list = shownBuiltIn.filter((t) => (cat === 'other' ? !GROUPED.has(t.category) : t.category === cat))
          return list.length ? (
            <div key={cat} data-testid={`template-group-${cat}`}>
              {category === 'all' && <div className="text-lib__sub">{label}</div>}
              <div className="template-grid">{list.map(card)}</div>
            </div>
          ) : null
        })}
      {!isLibraryChip(chip) && shownMine.length > 0 && (
        <>
          <div className="text-lib__sub">My templates</div>
          <div className="template-grid">{shownMine.map(card)}</div>
        </>
      )}
      {!shown.length && <p className="library-note">No templates match{query ? ` “${query}”` : ''} in {TEMPLATE_CATEGORIES.find((c) => c.id === category)?.label ?? 'this category'}.</p>}
      <div className="text-lib__save">
        <input
          value={name}
          placeholder={savable.length ? 'Template name' : 'Select text/shapes to save'}
          onChange={(e) => setName(e.target.value)}
          disabled={!savable.length}
          aria-label="Template name"
          onKeyDown={(e) => e.key === 'Enter' && savable.length && void saveSelection()}
        />
        <button type="button" className="btn" disabled={!savable.length} onClick={() => void saveSelection()} data-tooltip="Save the selected text and shape clips as a reusable template">
          Save
        </button>
      </div>
      <div className="text-lib__share">
        <button type="button" className="btn btn--small" disabled={!user.length} data-testid="text-tpl-export" onClick={() => void exportPresets(['textTemplates'], 'Text templates')} data-tooltip="Save your templates to a .clpresets file">
          Export…
        </button>
        <button type="button" className="btn btn--small" data-testid="text-tpl-import" onClick={() => void importPresets()} data-tooltip="Add templates and presets from a .clpresets file">
          Import…
        </button>
      </div>
    </Section>
  )
}

const SHAPES: { kind: ShapeKind; label: string; icon: React.ReactNode; rounded?: boolean }[] = [
  { kind: 'rectangle', label: 'Rectangle', icon: <Square size={18} /> },
  { kind: 'rectangle', label: 'Rounded', icon: <Square size={18} style={{ borderRadius: 5 }} />, rounded: true },
  { kind: 'ellipse', label: 'Ellipse', icon: <Circle size={18} /> },
  { kind: 'triangle', label: 'Triangle', icon: <Triangle size={18} /> },
  { kind: 'star', label: 'Star', icon: <Star size={18} /> },
  { kind: 'arrow', label: 'Arrow', icon: <MoveRight size={18} /> },
  { kind: 'line', label: 'Line', icon: <Minus size={18} /> }
]

function SubtitlesSection() {
  const project = useEditor((s) => s.project)
  const playhead = useEditor((s) => s.playhead)
  const selection = useEditor((s) => s.selection.clipIds)
  const tracks = subtitleTracks(project)
  const [trackId, setTrackId] = useState<Id | null>(null)
  const track = tracks.find((t) => t.id === trackId) ?? tracks[0]
  const cues = useMemo(() => (track ? clipsOnTrack(project, track.id).filter((c): c is TextClip => c.type === 'text') : []), [project, track])
  const fps = project.settings.fps
  const [format, setFormat] = useState<CaptionExportFormat>('srt')

  const importSrt = async () => {
    const r = await api.text.openSubtitleFile()
    if (!r.ok) return toast(r.error, 'error')
    if (!r.value) return
    const file = r.value
    const ext = file.ext || 'srt'
    const cuesIn = parseSubtitles(file.content, ext)
    // PR-022: imported subtitles take the default caption style's look (Settings › Editing).
    const style = captionStyleFor(usePrefs.getState().defaultCaptionStyle)
    const res = st().apply(`Import ${file.name}.${ext}`, (p) => importSubtitleCues(p, cuesIn, { name: file.name, ...(style ? { style: style.text } : {}) }))
    if (!res.ok) return toast(res.error, 'error')
    setTrackId(res.value.trackId)
    toast(`Imported ${res.value.clipIds.length} subtitles${res.value.adjusted ? ` (${res.value.adjusted} retimed to avoid overlaps)` : ''}`, 'success')
  }

  const exportSrt = async () => {
    if (!track) return
    const cuesOut = subtitleCuesFromTrack(project, track.id)
    if (!cuesOut.length) return toast('This subtitle track is empty', 'error')
    const r = await api.text.saveSubtitleFile(serializeCaptions(format, cuesOut), `${project.name} - ${track.name}`, format)
    if (!r.ok) toast(r.error, 'error')
    else if (r.value) toast(`Exported ${cuesOut.length} subtitles`, 'success')
  }

  const addCue = () => {
    const s = st()
    const r = s.apply('Add subtitle', (p) => addSubtitleCue(p, s.playhead, { trackId: track?.id }).id)
    if (r.ok) s.select([r.value])
    else toast(r.error, 'error')
  }

  const editCue = (id: Id, content: string) =>
    st().apply(
      'Edit subtitle',
      (p) => {
        const c = p.clips[id]
        if (c?.type === 'text') {
          setTextContent(c, content)
          c.name = content.slice(0, 40) || 'Subtitle'
        }
      },
      { mergeKey: `sub-${id}` }
    )

  const deleteCue = (id: Id) => st().apply('Delete subtitle', (p) => void delete p.clips[id])
  const chosen = cues.filter((c) => selection.includes(c.id))
  const deleteChosen = () => {
    const ids = chosen.map((c) => c.id)
    const r = st().apply(`Delete ${ids.length} subtitles`, (p) => {
      for (const id of ids) delete p.clips[id]
    })
    if (!r.ok) toast(r.error, 'error')
  }
  /** Cmd/Ctrl-click toggles a cue in the selection, Shift-click selects a run from the last selected cue. */
  const pickCue = (e: React.MouseEvent, c: TextClip) => {
    st().setPlayhead(c.start)
    if (e.metaKey || e.ctrlKey) return st().select(selection.includes(c.id) ? selection.filter((id) => id !== c.id) : [...selection, c.id])
    const last = [...selection].reverse().find((id) => cues.some((x) => x.id === id))
    if (e.shiftKey && last) {
      const i0 = cues.findIndex((x) => x.id === last)
      const i1 = cues.findIndex((x) => x.id === c.id)
      return st().select(cues.slice(Math.min(i0, i1), Math.max(i0, i1) + 1).map((x) => x.id))
    }
    st().select([c.id])
  }

  return (
    <Section
      title="Subtitles"
      actions={
        <div className="text-lib__actions">
          <button type="button" className="icon-btn" onClick={() => void importSrt()} data-tooltip="Import subtitles (.srt, .vtt, .ass, .lrc, .txt)" aria-label="Import SRT">
            <Upload size={14} />
          </button>
          <select value={format} onChange={(e) => setFormat(e.target.value as CaptionExportFormat)} aria-label="Caption export format" data-testid="caption-export-format">
            {CAPTION_EXPORT_FORMATS.map((f) => (
              <option key={f.id} value={f.id}>
                .{f.id}
              </option>
            ))}
          </select>
          <button type="button" className="icon-btn" onClick={() => void exportSrt()} disabled={!track || !cues.length} data-tooltip={`Export .${format}`} aria-label="Export SRT">
            <Download size={14} />
          </button>
        </div>
      }
    >
      {tracks.length > 1 && (
        <select value={track?.id} onChange={(e) => setTrackId(e.target.value)} aria-label="Subtitle track">
          {tracks.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      )}
      <button type="button" className="btn" onClick={addCue} data-testid="add-subtitle">
        <Plus size={14} /> Add subtitle at playhead
      </button>
      {cues.length > 0 && <FindReplace project={project} trackId={track?.id ?? null} />}
      {track && cues.length > 0 && <Resplit trackId={track.id} />}
      {track && cues.length > 0 && <CaptionTrackTools project={project} trackId={track.id} firstCue={cues[0]} />}
      {cues.length > 0 && (
        <div className="cap-find__row" data-testid="caption-batch">
          <button type="button" className="btn" onClick={() => st().select(cues.map((c) => c.id))} data-testid="caption-select-all">
            Select all
          </button>
          <button type="button" className="btn" disabled={!chosen.length} onClick={deleteChosen} data-testid="caption-delete-selected">
            Delete {chosen.length || ''} selected
          </button>
          {chosen.length > 1 && (
            <button type="button" className="btn" onClick={() => mergeSelected(chosen.map((c) => c.id))} data-testid="caption-merge-selected">
              Merge
            </button>
          )}
          {chosen.length > 1 && (
            <button
              type="button"
              className="btn"
              data-testid="caption-style-selected"
              data-tooltip="Give the selected subtitles the look of the first one"
              onClick={() => {
                const r = st().apply('Apply style to selected subtitles', (p) => applySubtitleStyleToTrack(p, chosen[0].id, chosen.slice(1).map((c) => c.id)))
                if (r.ok) toast(`Styled ${r.value} subtitles like the first one`, 'success')
                else toast(r.error, 'error')
              }}
            >
              Match style
            </button>
          )}
        </div>
      )}
      {cues.length === 0 ? (
        <p className="library-note">Add subtitles one by one at the playhead, or import a subtitle file (.srt, .vtt, .ass, .lrc or .txt). They go on a Subtitles track and export with the video. In the list, Enter splits a subtitle at the cursor.</p>
      ) : (
        <ol className="cue-list" aria-label="Subtitle list">
          {cues.map((c) => {
            const active = c.start <= playhead && playhead < clipEnd(c)
            return (
              <li key={c.id} className={`cue${active ? ' is-active' : ''}${selection.includes(c.id) ? ' is-selected' : ''}`}>
                <button
                  type="button"
                  className="cue__time mono"
                  onClick={(e) => pickCue(e, c)}
                  data-tooltip="Jump to this subtitle (⇧ / ⌘ to select several)"
                  data-testid="cue-time"
                >
                  {formatTimecode(c.start, fps)}
                  <span>{formatTimecode(clipEnd(c), fps)}</span>
                </button>
                <CueTimes clip={c} />
                <textarea
                  className="cue__text"
                  rows={Math.min(3, c.text.content.split('\n').length)}
                  value={c.text.content}
                  onChange={(e) => editCue(c.id, e.target.value)}
                  onKeyDown={(e) => {
                    // Enter splits the caption at the cursor; Shift+Enter or ⌘Enter is a line break (KB-036).
                    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      const el = e.currentTarget
                      const a = el.selectionStart
                      const b = el.selectionEnd
                      editCue(c.id, el.value.slice(0, a) + '\n' + el.value.slice(b))
                      requestAnimationFrame(() => el.setSelectionRange(a + 1, a + 1))
                      return
                    }
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      splitCueAtCaret(c, e.currentTarget.selectionStart)
                    }
                  }}
                  aria-label="Subtitle text"
                  data-testid="cue-text"
                />
                <div className="cue__actions">
                  <button type="button" className="icon-btn cue__del" onClick={() => deleteCue(c.id)} aria-label="Delete subtitle" data-tooltip="Delete subtitle">
                    <Trash2 size={13} />
                  </button>
                  <button type="button" className="icon-btn cue__del" onClick={() => mergeWithNext(project, c)} aria-label="Merge with next subtitle" data-tooltip="Merge with the next subtitle" data-testid="cue-merge-next">
                    <Merge size={13} />
                  </button>
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </Section>
  )
}

export function TextLibrary() {
  const defaultStyle = useUserLibrary((s) => s.lib.defaultTextStyle)
  return (
    <div className="text-lib">
      <Section title="Text">
        <div className="library-presets library-presets--flush">
          <button type="button" className="preset-card" data-testid="text-preset-default" {...assetDragProps(() => ({ kind: 'text', text: defaultTextProps(), label: 'Add text' }))} onClick={() => addTextAtPlayhead(defaultTextProps())}>
            <span className="preset-card__preview" style={{ fontSize: 18, fontWeight: 700, fontFamily: defaultStyle?.fontFamily, color: defaultStyle?.color }}>
              Default text
            </span>
            <span>Add text</span>
          </button>
          <button type="button" className="preset-card" data-testid="text-preset-title" {...assetDragProps({ kind: 'text', text: { content: 'Title', fontSize: 0.12, fontWeight: 800 }, label: 'Add title' })} onClick={() => addTextAtPlayhead({ content: 'Title', fontSize: 0.12, fontWeight: 800 }, 'Add title')}>
            <span className="preset-card__preview" style={{ fontSize: 24, fontWeight: 800 }}>
              Title
            </span>
            <span>Title</span>
          </button>
        </div>
      </Section>
      <TemplatesSection />
      <Section title="Shapes">
        <div className="shape-grid">
          {SHAPES.map((s) => (
            <button key={s.label} type="button" className="shape-btn" onClick={() => addShapeAtPlayhead(s.kind, s.rounded)} data-tooltip={`Add ${s.label.toLowerCase()}`} aria-label={`Add ${s.label}`}>
              {s.icon}
              <span>{s.label}</span>
            </button>
          ))}
        </div>
      </Section>
      <ColorMatteSection />
      <SubtitlesSection />
    </div>
  )
}
