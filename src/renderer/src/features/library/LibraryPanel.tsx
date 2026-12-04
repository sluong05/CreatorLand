import { Clapperboard, Film, Image as ImageIcon, Music, Plus, Search, Sparkles, SlidersHorizontal, Type, Upload, Wand2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { createClipForMedia, createTextClip } from '@core/model/factories'
import { formatDuration } from '@core/model/time'
import { mediaUsageCount } from '@core/model/queries'
import { findOrCreateTrackFor, addClip } from '@core/timeline/operations'
import type { MediaAsset, MediaKind } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { toast, useUi, type LibraryTab } from '../../state/ui'
import { importDroppedFiles, importMediaFromDialog } from './importMedia'
import { openContextMenu } from '../../ui/ContextMenu'
import { isDesktop } from '../../platform/api'
import { MEDIA_DRAG_TYPE } from '../timeline/TimelinePanel'

const TABS: { id: LibraryTab; label: string; icon: React.ReactNode }[] = [
  { id: 'media', label: 'Media', icon: <Film size={18} /> },
  { id: 'audio', label: 'Audio', icon: <Music size={18} /> },
  { id: 'text', label: 'Text', icon: <Type size={18} /> },
  { id: 'transitions', label: 'Transitions', icon: <Clapperboard size={18} /> },
  { id: 'effects', label: 'Effects', icon: <Sparkles size={18} /> },
  { id: 'filters', label: 'Filters', icon: <SlidersHorizontal size={18} /> }
]

/** Insert a clip for `media` at the playhead on the first free compatible track. */
export function addMediaToTimeline(media: MediaAsset): void {
  const st = editorStore.getState()
  const r = st.apply(`Add ${media.name}`, (p) => {
    const probe = createClipForMedia(media, { trackId: '', start: st.playhead })
    const track = findOrCreateTrackFor(p, probe.type, probe.start, probe.duration)
    return addClip(p, { ...probe, trackId: track.id }).id
  })
  if (r.ok) st.select([r.value])
  else toast(r.error, 'error')
}

function MediaTab({ kinds }: { kinds: MediaKind[] }) {
  const media = useEditor((s) => s.project.media)
  const project = useEditor((s) => s.project)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<'name' | 'date' | 'duration'>('date')
  const [dragOver, setDragOver] = useState(false)
  const items = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = Object.values(media).filter((m) => kinds.includes(m.kind) && (!q || m.name.toLowerCase().includes(q)))
    list.sort((a, b) =>
      sort === 'name' ? a.name.localeCompare(b.name) : sort === 'duration' ? b.duration - a.duration : b.importedAt.localeCompare(a.importedAt)
    )
    return list
  }, [media, query, sort, kinds])

  const removeMedia = (m: MediaAsset) => {
    if (mediaUsageCount(project, m.id) > 0) {
      toast('This media is used on the timeline. Delete those clips first.', 'error')
      return
    }
    editorStore.getState().apply(`Remove ${m.name}`, (p) => void delete p.media[m.id])
  }

  return (
    <div
      className={`library-media${dragOver ? ' is-drop-target' : ''}`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setDragOver(true)
        }
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragOver(false)
        if (e.dataTransfer.files.length) void importDroppedFiles(e.dataTransfer.files)
      }}
    >
      <div className="library-media__bar">
        <button type="button" className="btn btn--primary" onClick={() => void importMediaFromDialog()} data-tooltip={isDesktop ? 'Import files (⌘I)' : 'Import needs the desktop app'}>
          <Upload size={14} /> Import
        </button>
        <div className="search">
          <Search size={13} />
          <input placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search media" />
        </div>
        <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Sort media">
          <option value="date">Newest</option>
          <option value="name">Name</option>
          <option value="duration">Duration</option>
        </select>
      </div>
      {items.length === 0 ? (
        <div className="empty-state">
          <Upload size={28} />
          <p>{Object.keys(media).length ? 'No matching media' : 'Drop video, image or audio files here, or click Import.'}</p>
        </div>
      ) : (
        <div className="media-grid">
          {items.map((m) => (
            <div
              key={m.id}
              className="media-card"
              title={m.path}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(MEDIA_DRAG_TYPE, m.id)
                e.dataTransfer.effectAllowed = 'copy'
              }}
              onDoubleClick={() => addMediaToTimeline(m)}
              onContextMenu={(e) =>
                openContextMenu(e, [
                  { label: 'Add to timeline at playhead', onSelect: () => addMediaToTimeline(m) },
                  'separator',
                  { label: 'Remove from project', danger: true, onSelect: () => removeMedia(m) }
                ])
              }
            >
              <div className={`media-card__thumb media-card__thumb--${m.kind}`}>
                {m.kind === 'video' ? <Film size={22} /> : m.kind === 'image' ? <ImageIcon size={22} /> : <Music size={22} />}
                {m.kind !== 'image' && <span className="media-card__duration mono">{formatDuration(m.duration)}</span>}
                <button type="button" className="media-card__add" aria-label={`Add ${m.name} to timeline`} data-tooltip="Add to timeline" onClick={() => addMediaToTimeline(m)}>
                  <Plus size={14} />
                </button>
              </div>
              <div className="media-card__name">{m.name}</div>
              <div className="media-card__meta">{m.width && m.height ? `${m.width}×${m.height}` : m.kind === 'audio' ? `${(m.sampleRate ?? 0) / 1000} kHz` : ''}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function TextTab() {
  const addText = (content: string, fontSize: number) => {
    const st = editorStore.getState()
    const r = st.apply('Add text', (p) => {
      const draftClip = createTextClip({ trackId: '', start: st.playhead }, { content, fontSize })
      const track = findOrCreateTrackFor(p, 'text', draftClip.start, draftClip.duration)
      return addClip(p, { ...draftClip, trackId: track.id }).id
    })
    if (r.ok) st.select([r.value])
    else toast(r.error, 'error')
  }
  return (
    <div className="library-presets">
      <button type="button" className="preset-card" onClick={() => addText('Default text', 0.07)}>
        <span className="preset-card__preview" style={{ fontSize: 18, fontWeight: 700 }}>
          Default text
        </span>
        <span>Add text</span>
      </button>
      <button type="button" className="preset-card" onClick={() => addText('Title', 0.12)}>
        <span className="preset-card__preview" style={{ fontSize: 24, fontWeight: 800 }}>
          Title
        </span>
        <span>Title</span>
      </button>
      <p className="library-note">Styles, templates, subtitles and SRT import arrive in phase 7.</p>
    </div>
  )
}

function ComingSoon({ what, phase }: { what: string; phase: number }) {
  return (
    <div className="empty-state">
      <Wand2 size={26} />
      <p>
        {what} arrive in phase {phase}.
      </p>
    </div>
  )
}

export function LibraryPanel() {
  const tab = useUi((s) => s.libraryTab)
  const setTab = useUi((s) => s.setLibraryTab)
  return (
    <section className="panel library" aria-label="Library">
      <nav className="library__tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={`library__tab${tab === t.id ? ' is-active' : ''}`} onClick={() => setTab(t.id)}>
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
      <div className="library__content">
        {tab === 'media' && <MediaTab kinds={['video', 'image', 'audio']} />}
        {tab === 'audio' && <MediaTab kinds={['audio']} />}
        {tab === 'text' && <TextTab />}
        {tab === 'transitions' && <ComingSoon what="Transitions" phase={7} />}
        {tab === 'effects' && <ComingSoon what="Effects" phase={7} />}
        {tab === 'filters' && <ComingSoon what="Filters and presets" phase={7} />}
      </div>
    </section>
  )
}
