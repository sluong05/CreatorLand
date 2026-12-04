import { Clapperboard, Film, Music, Sparkles, SlidersHorizontal, Type, Wand2 } from 'lucide-react'
import { createTextClip } from '@core/model/factories'
import { findOrCreateTrackFor, addClip } from '@core/timeline/operations'
import type { MediaKind } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast, useUi, type LibraryTab } from '../../state/ui'
import { MediaBrowser } from './MediaBrowser'
import { VoiceoverRecorder } from '../audio/VoiceoverRecorder'

const ALL_KINDS: MediaKind[] = ['video', 'image', 'audio']
const AUDIO_KINDS: MediaKind[] = ['audio']

const TABS: { id: LibraryTab; label: string; icon: React.ReactNode }[] = [
  { id: 'media', label: 'Media', icon: <Film size={18} /> },
  { id: 'audio', label: 'Audio', icon: <Music size={18} /> },
  { id: 'text', label: 'Text', icon: <Type size={18} /> },
  { id: 'transitions', label: 'Transitions', icon: <Clapperboard size={18} /> },
  { id: 'effects', label: 'Effects', icon: <Sparkles size={18} /> },
  { id: 'filters', label: 'Filters', icon: <SlidersHorizontal size={18} /> }
]

export { addMediaToTimeline } from './addMedia'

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
        {tab === 'media' && <MediaBrowser kinds={ALL_KINDS} />}
        {tab === 'audio' && (
          <div className="library__audio">
            <VoiceoverRecorder />
            <MediaBrowser kinds={AUDIO_KINDS} />
          </div>
        )}
        {tab === 'text' && <TextTab />}
        {tab === 'transitions' && <ComingSoon what="Transitions" phase={7} />}
        {tab === 'effects' && <ComingSoon what="Effects" phase={7} />}
        {tab === 'filters' && <ComingSoon what="Filters and presets" phase={7} />}
      </div>
    </section>
  )
}
