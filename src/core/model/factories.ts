/**
 * Constructors with sensible defaults for every model object. Always create
 * model objects through these so new optional fields get defaults in one place.
 */
import { applySourceRange } from '../media/sourceRange'
import { DEFAULT_MASK_FONT } from '../mask/shapes'
import { createColorGrade } from '../effects/colorGrade'
import { createId } from './ids'
import { secondsToUs, type Micros } from './time'
import {
  PROJECT_SCHEMA_VERSION,
  type AdjustmentClip,
  type AspectPreset,
  type AudioClip,
  type AudioProps,
  type ColorAdjustments,
  type Id,
  type ImageClip,
  type MediaAsset,
  type Project,
  type ProjectSettings,
  type ShapeClip,
  type ShapeKind,
  type TextClip,
  type TextProps,
  type Track,
  type TrackKind,
  type VideoClip,
  type VisualProps
} from './types'

export const ASPECT_PRESETS: Record<Exclude<AspectPreset, 'custom'>, { width: number; height: number }> = {
  '16:9': { width: 1920, height: 1080 },
  '9:16': { width: 1080, height: 1920 },
  '1:1': { width: 1080, height: 1080 },
  '4:5': { width: 1080, height: 1350 },
  '4:3': { width: 1440, height: 1080 },
  '21:9': { width: 2560, height: 1080 },
  '3:4': { width: 1080, height: 1440 },
  '2:1': { width: 2160, height: 1080 },
  '2.35:1': { width: 2538, height: 1080 },
  '1.85:1': { width: 1998, height: 1080 }
}

export const DEFAULT_IMAGE_DURATION: Micros = secondsToUs(5)
export const DEFAULT_TEXT_DURATION: Micros = secondsToUs(5)

/** Length of new photo clips: DEFAULT_IMAGE_DURATION unless the app's preference changed it. */
let imageDurationDefault: Micros = DEFAULT_IMAGE_DURATION
export function setDefaultImageDuration(us: Micros): void {
  if (Number.isFinite(us) && us >= 100_000 && us <= 3_600_000_000) imageDurationDefault = Math.round(us)
}
export function defaultImageDuration(): Micros {
  return imageDurationDefault
}

export function nowIso(): string {
  return new Date().toISOString()
}

export function createProjectSettings(overrides: Partial<ProjectSettings> = {}): ProjectSettings {
  return {
    ...ASPECT_PRESETS['16:9'],
    aspectPreset: '16:9',
    fps: 30,
    sampleRate: 48000,
    background: { type: 'color', color: '#000000' },
    masterVolume: 1,
    ...overrides
  }
}

export function createProject(name = 'Untitled Project', settings: Partial<ProjectSettings> = {}): Project {
  const now = nowIso()
  return {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    id: createId('prj'),
    name,
    createdAt: now,
    updatedAt: now,
    settings: createProjectSettings(settings),
    media: {},
    mediaFolders: {},
    // Default layout: one main video track and one audio track.
    tracks: [createTrack('video', 'Main'), createTrack('audio', 'Audio 1')],
    clips: {},
    transitions: {},
    markers: []
  }
}

export function createTrack(kind: TrackKind, name?: string): Track {
  return {
    id: createId('trk'),
    kind,
    name: name ?? (kind === 'video' ? 'Video' : kind === 'text' ? 'Text' : 'Audio'),
    locked: false,
    hidden: false,
    muted: false,
    solo: false,
    volume: 1
  }
}

export function createColorAdjustments(): ColorAdjustments {
  return {
    exposure: 0,
    brightness: 0,
    contrast: 0,
    saturation: 0,
    temperature: 0,
    tint: 0,
    highlights: 0,
    shadows: 0,
    blur: 0,
    sharpen: 0,
    vignette: 0,
    vibrance: 0,
    whites: 0,
    blacks: 0,
    clarity: 0,
    brilliance: 0,
    fade: 0,
    grain: 0,
    skinProtect: 0
  }
}

export function createVisualProps(overrides: Partial<VisualProps> = {}): VisualProps {
  return {
    fit: 'fit',
    transform: { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, lockAspect: true, rotation: 0, flipH: false, flipV: false },
    crop: { left: 0, top: 0, right: 0, bottom: 0 },
    opacity: 1,
    blendMode: 'normal',
    cornerRadius: 0,
    border: { enabled: false, color: '#ffffff', width: 0.005 },
    shadow: { enabled: false, color: '#000000', opacity: 0.5, blur: 0.02, offsetX: 0.005, offsetY: 0.005 },
    backgroundColor: null,
    mask: {
      shape: 'none',
      centerX: 0.5,
      centerY: 0.5,
      width: 0.5,
      height: 0.5,
      rotation: 0,
      feather: 0,
      roundness: 0,
      invert: false,
      expansion: 0,
      sides: 5,
      innerRadius: 0.45,
      text: 'TEXT',
      fontFamily: DEFAULT_MASK_FONT,
      bold: true,
      points: [],
      closed: false
    },
    chromaKey: { enabled: false, color: '#00ff00', similarity: 0.3, smoothness: 0.1, spill: 0.1 },
    adjustments: createColorAdjustments(),
    color: createColorGrade(),
    filter: null,
    lut: null,
    lookOrder: 'adjust-first',
    adjustMix: 1,
    effects: [],
    animationIn: null,
    animationOut: null,
    animationLoop: null,
    ...overrides
  }
}

export function createAudioProps(overrides: Partial<AudioProps> = {}): AudioProps {
  return {
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    pitchSemitones: 0,
    preservePitch: true,
    eq: [],
    denoise: { enabled: false, strength: 0.5 },
    normalizeLufs: null,
    duckUnderVoice: false,
    pan: 0,
    channels: 'stereo',
    ...overrides
  }
}

interface PlaceArgs {
  trackId: Id
  start: Micros
}

export function createVideoClip(media: MediaAsset, at: PlaceArgs): VideoClip {
  return {
    id: createId('clp'),
    type: 'video',
    trackId: at.trackId,
    name: media.name,
    start: at.start,
    duration: media.duration,
    enabled: true,
    groupId: null,
    keyframes: {},
    mediaId: media.id,
    sourceIn: 0,
    speed: 1,
    reverse: false,
    visual: createVisualProps(),
    audio: createAudioProps(),
    audioDetached: !media.hasAudio,
    freezeFrame: false
  }
}

export function createImageClip(media: MediaAsset, at: PlaceArgs, duration = imageDurationDefault): ImageClip {
  return {
    id: createId('clp'),
    type: 'image',
    trackId: at.trackId,
    name: media.name,
    start: at.start,
    duration,
    enabled: true,
    groupId: null,
    keyframes: {},
    mediaId: media.id,
    visual: createVisualProps()
  }
}

export function createAudioClip(media: MediaAsset, at: PlaceArgs): AudioClip {
  return {
    id: createId('clp'),
    type: 'audio',
    trackId: at.trackId,
    name: media.name,
    start: at.start,
    duration: media.duration,
    enabled: true,
    groupId: null,
    keyframes: {},
    mediaId: media.id,
    sourceIn: 0,
    speed: 1,
    reverse: false,
    audio: createAudioProps(),
    linkedClipId: null
  }
}

/** Create the right clip type for a media asset. */
export function createClipForMedia(media: MediaAsset, at: PlaceArgs): VideoClip | ImageClip | AudioClip {
  switch (media.kind) {
    case 'video':
      // The source In/Out marked in the media preview (MI-009) limits new clips.
      return applySourceRange(createVideoClip(media, at), media)
    case 'image':
      return createImageClip(media, at)
    case 'audio':
      return applySourceRange(createAudioClip(media, at), media)
  }
}

export function createTextProps(overrides: Partial<TextProps> = {}): TextProps {
  return {
    content: 'Text',
    fontFamily: 'Helvetica Neue',
    fontSize: 0.07,
    fontWeight: 700,
    italic: false,
    underline: false,
    color: '#ffffff',
    align: 'center',
    letterSpacing: 0,
    lineHeight: 1.2,
    stroke: { enabled: false, color: '#000000', width: 0.08 },
    background: { enabled: false, color: '#000000', opacity: 0.6, padding: 0.2, radius: 0.2 },
    shadow: { enabled: false, color: '#000000', opacity: 0.6, blur: 0.01, offsetX: 0.003, offsetY: 0.003 },
    ...overrides
  }
}

export function createTextClip(at: PlaceArgs, text: Partial<TextProps> = {}, duration = DEFAULT_TEXT_DURATION): TextClip {
  const props = createTextProps(text)
  return {
    id: createId('clp'),
    type: 'text',
    trackId: at.trackId,
    name: props.content.slice(0, 40) || 'Text',
    start: at.start,
    duration,
    enabled: true,
    groupId: null,
    keyframes: {},
    // Text is sized by its font, so 'none' fit (scale 1 = natural size).
    visual: createVisualProps({ fit: 'none' }),
    text: props
  }
}

export function createShapeClip(at: PlaceArgs, kind: ShapeKind = 'rectangle', duration = DEFAULT_TEXT_DURATION): ShapeClip {
  return {
    id: createId('clp'),
    type: 'shape',
    trackId: at.trackId,
    name: kind[0].toUpperCase() + kind.slice(1),
    start: at.start,
    duration,
    enabled: true,
    groupId: null,
    keyframes: {},
    // Shapes use the canvas as their base box, so scale 0.3 = 30% of the canvas.
    visual: createVisualProps({
      fit: 'stretch',
      transform: { x: 0.5, y: 0.5, scaleX: 0.3, scaleY: 0.3, lockAspect: false, rotation: 0, flipH: false, flipV: false }
    }),
    shape: { kind, fill: '#3b82f6', stroke: { enabled: false, color: '#ffffff', width: 0.005 }, cornerRadius: 0 }
  }
}

/**
 * An adjustment layer: covers the canvas and applies its adjustments, filter
 * and effects to everything below it (see AdjustmentClip). Full-canvas box
 * (stretch fit, scale 1) so masks are in canvas space.
 */
export function createAdjustmentClip(at: PlaceArgs, duration = DEFAULT_TEXT_DURATION): AdjustmentClip {
  return {
    id: createId('clp'),
    type: 'adjustment',
    trackId: at.trackId,
    name: 'Adjustment',
    start: at.start,
    duration,
    enabled: true,
    groupId: null,
    keyframes: {},
    visual: createVisualProps({ fit: 'stretch' }),
    applyTo: 'below'
  }
}
