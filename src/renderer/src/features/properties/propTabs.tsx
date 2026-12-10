/**
 * Properties panel tabs (UI-012). Each clip type gets a tab bar (Video: Basic /
 * Cutout / Mask / Adjust / Animation / Effects / Speed / Motion / Audio; Audio:
 * Basic / Voice / Speed; Text: Text / Animation / Captions / Effects ...) plus
 * "All", which shows every section in one scroll as before. Sections declare
 * what they are with <PropSection id>; the table below puts each one in a tab
 * per clip type, so every section stays reachable. The last tab chosen is
 * remembered per clip type (localStorage) and is kept when another clip of
 * that type is selected.
 */
import { createContext, useContext } from 'react'
import { create } from 'zustand'
import type { Clip } from '@core/model/types'
import { isBlurRegion } from '@core/timeline/blurRegion'

export type PropTabId = 'all' | 'basic' | 'cutout' | 'mask' | 'adjust' | 'animation' | 'effects' | 'speed' | 'motion' | 'audio' | 'voice' | 'text' | 'captions'
export type PropKind = 'video' | 'image' | 'audio' | 'text' | 'shape' | 'adjustment' | 'region'

export type SectionId =
  | 'transform'
  | 'layer'
  | 'crop'
  | 'style'
  | 'canvasBg'
  | 'mask'
  | 'chroma'
  | 'adjust'
  | 'color'
  | 'animation'
  | 'keyframes'
  | 'multicam'
  | 'speed'
  | 'smooth'
  | 'stabilize'
  | 'followcam'
  | 'tracking'
  | 'follow'
  | 'beat'
  | 'effects'
  | 'audio'
  | 'audioVoice'
  | 'textStyle'
  | 'shape'
  | 'textAnim'
  | 'captions'
  | 'adjLayer'
  | 'blurRegion'

export const TAB_LABEL: Record<PropTabId, string> = {
  all: 'All',
  basic: 'Basic',
  cutout: 'Cutout',
  mask: 'Mask',
  adjust: 'Adjust',
  animation: 'Animation',
  effects: 'Effects',
  speed: 'Speed',
  motion: 'Motion',
  audio: 'Audio',
  voice: 'Voice',
  text: 'Text',
  captions: 'Captions'
}

/** Tabs per clip type, in order ("All" comes first). */
export const KIND_TABS: Record<PropKind, PropTabId[]> = {
  video: ['basic', 'cutout', 'mask', 'adjust', 'animation', 'effects', 'speed', 'motion', 'audio'],
  image: ['basic', 'cutout', 'mask', 'adjust', 'animation', 'effects', 'motion'],
  audio: ['basic', 'voice', 'speed'],
  text: ['text', 'animation', 'captions', 'effects'],
  shape: ['basic', 'mask', 'animation', 'effects'],
  adjustment: ['basic', 'mask', 'adjust', 'effects'],
  region: ['basic', 'mask']
}

const VISUAL_MEDIA: Partial<Record<SectionId, PropTabId>> = {
  transform: 'basic',
  layer: 'basic',
  crop: 'basic',
  style: 'basic',
  canvasBg: 'basic',
  multicam: 'basic',
  chroma: 'cutout',
  mask: 'mask',
  adjust: 'adjust',
  color: 'adjust',
  animation: 'animation',
  keyframes: 'animation',
  effects: 'effects',
  speed: 'speed',
  beat: 'speed',
  smooth: 'motion',
  stabilize: 'motion',
  followcam: 'motion',
  tracking: 'motion',
  follow: 'motion',
  audio: 'audio',
  audioVoice: 'audio'
}

/** Which tab shows a section, per clip type. Sections not listed go to the type's first tab. */
export const SECTION_TAB: Record<PropKind, Partial<Record<SectionId, PropTabId>>> = {
  video: VISUAL_MEDIA,
  image: VISUAL_MEDIA,
  audio: { audio: 'basic', keyframes: 'basic', audioVoice: 'voice', speed: 'speed', beat: 'speed' },
  text: { transform: 'text', layer: 'text', crop: 'text', textStyle: 'text', textAnim: 'animation', animation: 'animation', keyframes: 'animation', smooth: 'animation', follow: 'animation', captions: 'captions', effects: 'effects' },
  shape: { transform: 'basic', layer: 'basic', crop: 'basic', style: 'basic', shape: 'basic', mask: 'mask', textAnim: 'animation', animation: 'animation', keyframes: 'animation', smooth: 'animation', follow: 'animation', effects: 'effects' },
  adjustment: { adjLayer: 'basic', layer: 'basic', keyframes: 'basic', follow: 'basic', mask: 'mask', adjust: 'adjust', color: 'adjust', effects: 'effects' },
  region: { blurRegion: 'basic', layer: 'basic', keyframes: 'basic', follow: 'basic', mask: 'mask', effects: 'basic' }
}

export function propKindOf(c: Clip): PropKind {
  if (isBlurRegion(c)) return 'region'
  return c.type
}

/** The tab a section appears in for a clip type. */
export function sectionTab(kind: PropKind, section: SectionId): PropTabId {
  const t = SECTION_TAB[kind][section]
  return t && KIND_TABS[kind].includes(t) ? t : KIND_TABS[kind][0]
}

export function sectionVisible(kind: PropKind, tab: PropTabId, section: SectionId): boolean {
  return tab === 'all' || sectionTab(kind, section) === tab
}

const KEY = 'creatorland.propTabs.v1'

function load(): Partial<Record<PropKind, PropTabId>> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, string>
    const out: Partial<Record<PropKind, PropTabId>> = {}
    for (const k of Object.keys(KIND_TABS) as PropKind[]) {
      const t = raw[k] as PropTabId | undefined
      if (t && (t === 'all' || KIND_TABS[k].includes(t))) out[k] = t
    }
    return out
  } catch {
    return {}
  }
}

export const usePropTabs = create<{ byKind: Partial<Record<PropKind, PropTabId>>; set(kind: PropKind, tab: PropTabId): void }>()((set, get) => ({
  byKind: load(),
  set(kind, tab) {
    const byKind = { ...get().byKind, [kind]: tab }
    set({ byKind })
    try {
      localStorage.setItem(KEY, JSON.stringify(byKind))
    } catch {
      /* storage unavailable */
    }
  }
}))

/** The chosen tab for a clip type ("All" until the user picks one). */
export function usePropTab(kind: PropKind): PropTabId {
  return usePropTabs((s) => s.byKind[kind] ?? 'all')
}

interface Ctx {
  kind: PropKind
  tab: PropTabId
}
const PropTabCtx = createContext<Ctx | null>(null)
export const PropTabProvider = PropTabCtx.Provider

/** A properties section: rendered only when its tab (for this clip type) is showing. Outside a tab context it always renders. */
export function PropSection({ id, children }: { id: SectionId; children: React.ReactNode }) {
  const ctx = useContext(PropTabCtx)
  if (ctx && !sectionVisible(ctx.kind, ctx.tab, id)) return null
  return <>{children}</>
}

export function PropTabBar({ kind, tab }: { kind: PropKind; tab: PropTabId }) {
  const set = usePropTabs((s) => s.set)
  return (
    <div className="prop-tabs" role="tablist" aria-label="Property groups" data-testid="prop-tabs">
      {(['all', ...KIND_TABS[kind]] as PropTabId[]).map((t) => (
        <button key={t} type="button" role="tab" aria-selected={tab === t} className={`prop-tabs__tab${tab === t ? ' is-active' : ''}`} data-testid={`prop-tab-${t}`} onClick={() => set(kind, t)}>
          {TAB_LABEL[t]}
        </button>
      ))}
    </div>
  )
}
