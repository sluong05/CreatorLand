/** Properties panel tab table (UI-012): which tab shows each section, per clip type. Pure; the UI is propTabs.tsx. */
import type { Clip } from '@core/model/types'
import { isBlurRegion } from '@core/timeline/blurRegion'

export type PropTabId = 'all' | 'basic' | 'cutout' | 'mask' | 'adjust' | 'animation' | 'effects' | 'speed' | 'motion' | 'audio' | 'voice' | 'text' | 'captions'
export type PropKind = 'video' | 'image' | 'audio' | 'text' | 'shape' | 'adjustment' | 'region' | 'compound'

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
  region: ['basic', 'mask'],
  compound: ['basic', 'cutout', 'mask', 'adjust', 'animation', 'effects', 'speed', 'motion', 'audio']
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
  compound: VISUAL_MEDIA,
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

