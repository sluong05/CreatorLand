import { BrainCircuit, Clapperboard, Film, Music, Sparkles, SlidersHorizontal, Type, Wand2 } from 'lucide-react'
import type { MediaKind } from '@core/model/types'
import { useUi, type LibraryTab } from '../../state/ui'
import { MediaBrowser } from './MediaBrowser'
import { VoiceoverRecorder } from '../audio/VoiceoverRecorder'
import { TextLibrary } from '../text/TextLibrary'
import { AiPanel } from '../ai/AiPanel'

const ALL_KINDS: MediaKind[] = ['video', 'image', 'audio']
const AUDIO_KINDS: MediaKind[] = ['audio']

const TABS: { id: LibraryTab; label: string; icon: React.ReactNode }[] = [
  { id: 'media', label: 'Media', icon: <Film size={18} /> },
  { id: 'audio', label: 'Audio', icon: <Music size={18} /> },
  { id: 'text', label: 'Text', icon: <Type size={18} /> },
  { id: 'transitions', label: 'Transitions', icon: <Clapperboard size={18} /> },
  { id: 'effects', label: 'Effects', icon: <Sparkles size={18} /> },
  { id: 'filters', label: 'Filters', icon: <SlidersHorizontal size={18} /> },
  { id: 'ai', label: 'AI', icon: <BrainCircuit size={18} /> }
]

export { addMediaToTimeline } from './addMedia'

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
        {tab === 'text' && <TextLibrary />}
        {tab === 'ai' && <AiPanel />}
        {tab === 'transitions' && <ComingSoon what="Transitions" phase={7} />}
        {tab === 'effects' && <ComingSoon what="Effects" phase={7} />}
        {tab === 'filters' && <ComingSoon what="Filters and presets" phase={7} />}
      </div>
    </section>
  )
}
