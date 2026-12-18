/**
 * CreatorLand project / timeline data model.
 *
 * This is THE shared contract between every subsystem: the timeline UI edits it,
 * the preview compositor and the FFmpeg exporter both read it through
 * `core/composition` (never by re-interpreting raw fields themselves), and
 * persistence serializes it verbatim as JSON.
 *
 * Rules for changing this file (see docs/ARCHITECTURE.md):
 *  - Everything must be JSON-serializable (no Maps, Dates, class instances).
 *  - Adding an optional field is fine. Renaming/removing a field, or changing
 *    its meaning, requires bumping PROJECT_SCHEMA_VERSION and adding a migration
 *    in core/model/migrations.ts.
 *  - Times are integer microseconds (`Micros`). Clip-local times (keyframes,
 *    fades) are relative to the clip's timeline start.
 *  - Spatial values are normalized to the canvas so a project can change
 *    resolution/aspect ratio without breaking layouts (see Transform).
 */
import type { Micros } from './time'

export type Id = string

/**
 * Project file format version (PM-022). History:
 *  1: first release.
 *  2: batch 1–4 data that a schema-1 build would silently drop or misrender
 *     (compound clips in `sequences`, `visual.masks[]`, clip markers, speed
 *     curves, the separate LUT slot, stable imported-LUT ids, non-destructive
 *     cutouts…). The 1 → 2 step is structural only (see migrations.ts); its
 *     purpose is that older builds refuse these files instead of damaging them.
 */
export const PROJECT_SCHEMA_VERSION = 2

// ---------------------------------------------------------------------------
// Project
// ---------------------------------------------------------------------------

export interface Project {
  schemaVersion: number
  id: Id
  name: string
  /** ISO-8601 timestamps. */
  createdAt: string
  updatedAt: string
  settings: ProjectSettings
  /** Imported media, keyed by id. Clips reference media by id. */
  media: Record<Id, MediaAsset>
  mediaFolders: Record<Id, MediaFolder>
  /**
   * Tracks in timeline display order, TOP FIRST. For visual tracks, a track
   * that appears earlier in this array is composited ABOVE later tracks
   * (CapCut convention: higher track = on top).
   */
  tracks: Track[]
  /** All clips keyed by id; each clip names its `trackId`. */
  clips: Record<Id, Clip>
  transitions: Record<Id, Transition>
  markers: Marker[]
  /** Multi-camera groups (core/multicam). Optional; absent in older projects. */
  multicams?: Record<Id, MulticamGroup>
  /**
   * Timeline In/Out range (I / O keys, core/timeline/range.ts): shaded on the
   * ruler, the default export range, and what "Play range" plays.
   * Absent or null = no range. Always in < out when set.
   */
  range?: TimelineRange | null
  /**
   * Cover / thumbnail (core/cover/cover.ts): a frame of the timeline or an imported
   * photo, with optional text. Shown on the dashboard card, embedded in MP4 exports.
   * Absent or null = automatic (first visual clip).
   */
  cover?: ProjectCover | null
  /**
   * Nested sequences referenced by compound clips (core/timeline/compound.ts),
   * keyed by id. Optional; absent in older projects.
   */
  sequences?: Record<Id, Sequence>
  /**
   * Compound clips opened for editing, outermost first. While non-empty, the
   * top-level `tracks` / `clips` / `transitions` / `markers` / `range` hold the
   * innermost open sequence and each frame keeps its parent's content. Never
   * persisted: saves and exports use `rootView()` (core/timeline/compound.ts).
   */
  openSequences?: OpenSequenceFrame[]
}

export interface ProjectCover {
  source: 'frame' | 'image'
  /** source 'frame': timeline time (µs) of the frame. */
  time: Micros
  /** source 'image': an imported photo. */
  mediaId?: Id
  text?: CoverText | null
}

export type CoverTextStyle = 'plain' | 'outline' | 'banner'

export interface CoverText {
  text: string
  style: CoverTextStyle
  /** #rrggbb */
  color: string
  /** Font size as a fraction of the canvas height (0.03 … 0.3). */
  size: number
  /** Vertical centre of the text block, fraction of the canvas height (0 … 1). */
  y: number
  bold: boolean
}

/**
 * A nested timeline (compound clip contents). Same shape as the project's own
 * timeline; its canvas is the project canvas. Time 0 is the sequence start.
 */
export interface Sequence {
  id: Id
  name: string
  tracks: Track[]
  clips: Record<Id, Clip>
  transitions: Record<Id, Transition>
  markers: Marker[]
}

/** One level of compound-clip editing: which sequence is open and the parent's stashed timeline. */
export interface OpenSequenceFrame {
  sequenceId: Id
  /** The compound clip (in the parent) that was opened. */
  clipId: Id
  /** Parent playhead when it was opened (restored on close). */
  parentPlayhead: Micros
  parent: {
    tracks: Track[]
    clips: Record<Id, Clip>
    transitions: Record<Id, Transition>
    markers: Marker[]
    range: TimelineRange | null
  }
}

/** A span of the timeline, [in, out) in µs. */
export interface TimelineRange {
  in: Micros
  out: Micros
}

export type AspectPreset = '16:9' | '9:16' | '1:1' | '4:5' | '4:3' | '21:9' | '3:4' | '2:1' | '2.35:1' | '1.85:1' | 'custom'

export interface ProjectSettings {
  /** Output/canvas resolution in pixels. */
  width: number
  height: number
  aspectPreset: AspectPreset
  /** Timeline frame rate, e.g. 30, 29.97, 60. */
  fps: number
  /** Audio sample rate used by preview mixing and export, e.g. 48000. */
  sampleRate: number
  background: CanvasBackground
  /** Master output gain, linear (1 = unity). */
  masterVolume: number
  /** Auto-ducking of clips marked `duckUnderVoice` while voice-over tracks play (defaults in core/audio/ducking.ts). */
  ducking?: DuckingSettings
  /**
   * Main-track magnet (P): the main track (core/timeline/rippleInsert.ts
   * mainTrack) stays packed from 0 with no gaps. Absent = off.
   */
  mainMagnet?: boolean
  /**
   * Linkage: clips on upper tracks that start inside a main-track clip, and
   * separated audio, move with that clip (core/timeline/magnet.ts). Absent = on.
   */
  linkage?: boolean
  /**
   * New project "match first clip" (PR-008, core/composition/matchFirstClip.ts): the first
   * video/photo added sets the canvas size and frame rate ('format') or only the frame
   * rate ('fps'), then this is cleared. Absent = fixed settings.
   */
  matchFirstClip?: 'format' | 'fps' | null
  /** Player guides (KB-034) dragged out of the rulers; layers snap to them. Absent = none. */
  guides?: CanvasGuide[]
}

/** A user guide on the canvas: a vertical line at x = pos·width ('x') or a horizontal one at y = pos·height ('y'). */
export interface CanvasGuide {
  id: Id
  axis: 'x' | 'y'
  /** 0..1 of the canvas width / height. */
  pos: number
}

export interface DuckingSettings {
  /** How far ducked clips are lowered, in dB (negative, e.g. -12). */
  amountDb: number
  /** Ramp down before the voice starts (µs). */
  attack: Micros
  /** Ramp back up after the voice ends (µs). */
  release: Micros
}

export type CanvasBackground =
  | { type: 'color'; color: string }
  /** Blurred, scaled copy of the bottom-most visible video layer. */
  | { type: 'blur'; amount: number }
  /**
   * No background: the preview shows a checkerboard, transparent exports (PNG, ProRes 4444,
   * WebM VP9 alpha) keep alpha 0 there, opaque exports show black.
   */
  | { type: 'transparent' }
  /** Built-in generated pattern in two colours (VE-024). */
  | { type: 'pattern'; pattern: BackgroundPatternId; color: string; color2: string }
  /** An imported photo, scaled to fill the canvas (VE-024). Missing media = black. */
  | { type: 'image'; mediaId: Id }

/** Decorative photo frame styles (PH-018). */
export type PhotoFrameStyle = 'instant' | 'film' | 'gallery' | 'card'
export interface PhotoFrame {
  style: PhotoFrameStyle
  /** Main frame colour (#rrggbb). */
  color: string
}

/** Generated canvas background patterns (core/composition/canvasBackground.ts). */
export type BackgroundPatternId = 'stripes' | 'diagonal' | 'dots' | 'grid' | 'checks' | 'linear-gradient' | 'radial-gradient'

// ---------------------------------------------------------------------------
// Media
// ---------------------------------------------------------------------------

export type MediaKind = 'video' | 'image' | 'audio'

export interface MediaAsset {
  id: Id
  kind: MediaKind
  /** Absolute path of the ORIGINAL file. Never written to. */
  path: string
  /** Display name inside the project (renamable; does not rename the file). */
  name: string
  folderId: Id | null
  importedAt: string
  /** File size and mtime at import, used to detect changed/moved files. */
  fileSize: number
  fileMtimeMs: number
  /** Duration in µs (0 for still images). */
  duration: Micros
  width?: number
  height?: number
  /** Native frame rate of a video stream. */
  fps?: number
  hasVideo: boolean
  hasAudio: boolean
  videoCodec?: string
  audioCodec?: string
  sampleRate?: number
  channels?: number
  /** Display rotation from container metadata (0/90/180/270). */
  rotation?: number
  /** Live Photo (PH-023): path of the movie saved next to this still. */
  livePhotoMotion?: string
  /** Optional low-res proxy generated locally (absolute path in app cache). Preview only. */
  proxyPath?: string
  /**
   * Optional reversed copy of the video stream (app cache, main/media/reverse.ts):
   * live preview plays it for reversed clips. Preview only; derived data.
   */
  reversedPath?: string
  /**
   * Cached derived renders (noise reduction, optical-flow slow-mo) of spans of
   * this video, used by preview and export (core/media/derivedVideo.ts). Derived data.
   */
  derived?: DerivedVideo[]
  /**
   * Full-quality local conversion for formats Chromium cannot decode (HEIC → PNG,
   * ProRes → H.264, ALAC → FLAC), in the app cache. Use core/model/mediaPaths.ts.
   */
  convertedPath?: string
  /** Why a conversion is needed (shown in the library while it runs). */
  conversionNote?: string
  /** Loudness measurements of source spans, for normalization (key: core/audio/loudness.ts `loudnessKey`). Derived data. */
  loudness?: Record<string, LoudnessMeasurement>
  /**
   * Path of the original relative to the project file's folder, written on
   * save. Lets moved or packaged projects find their media automatically.
   */
  relativePath?: string
  /** Set when the original can no longer be found; UI offers relink. */
  missing?: boolean
  /** Starred in the library (MI-021): shown under the Favorites filter. Absent = not starred. */
  favorite?: boolean
  /** Detected beats of the audio (core/audio/beats.ts), source times. */
  beats?: BeatAnalysis | null
  /** Beats added / removed by hand (AU-037), source µs. Applied on top of `beats`. */
  beatEdits?: BeatEdits
  /** Detected speech of the audio (core/audio/speech.ts), for speech-driven ducking. Derived data. */
  speech?: SpeechAnalysis | null
  /**
   * Animated image (GIF / WebP with more than one frame): frame count and the
   * length of one loop in µs. Image clips play it in a loop (see resolve.ts
   * `imageTime`). Absent = a still image.
   */
  animation?: { frames: number; duration: Micros }
  /**
   * Source In/Out marked in the media preview (MI-009, core/media/sourceRange.ts): new clips
   * of this video/audio use only [in, out) of the file. Absent/null = the whole file.
   */
  sourceRange?: { in: Micros; out: Micros } | null
}

export interface SpeechAnalysis {
  /** Speech spans in SOURCE µs, flat: [start0, end0, start1, end1, ...]. */
  regions: number[]
  /** Detection version (SPEECH_VERSION), so old results are recomputed. */
  version: number
}

/** Manual beat edits of a media file (core/beats/beatOps.ts `mediaBeats`). */
export interface BeatEdits {
  /** Beats added by hand, source µs, sorted. */
  added: Micros[]
  /** Detected beats removed by hand, source µs, sorted. */
  removed: Micros[]
}

export interface BeatAnalysis {
  /** Estimated tempo, beats per minute. */
  bpm: number
  /** Beat times in SOURCE µs. */
  beats: Micros[]
  /** Every n-th beat that starts a bar (downbeat), indexes into `beats`. */
  downbeats: number[]
  /** Onset strength of each beat 0..1 (analysis v2+; absent on older results). AU-038 sensitivity. */
  strengths?: number[]
  /** Beat mean ÷ overall mean onset strength (analysis v3+); low = no real pulse (core/audio/beats MIN_BEAT_CLARITY). */
  clarity?: number
  /** Analysis algorithm version, so old results can be recomputed. */
  version: number
}

export interface MediaFolder {
  id: Id
  name: string
  parentId: Id | null
}

// ---------------------------------------------------------------------------
// Tracks
// ---------------------------------------------------------------------------

/**
 * `video` tracks hold video/image clips, `text` tracks hold text/shape clips,
 * `audio` tracks hold audio clips. Visual clips may be moved between any two
 * visual tracks (video <-> text); the kind is mainly a default/label.
 */
export type TrackKind = 'video' | 'text' | 'audio'

export interface Track {
  id: Id
  kind: TrackKind
  name: string
  locked: boolean
  /** Visual tracks: not composited. */
  hidden: boolean
  /** Audio contribution muted (applies to video tracks' embedded audio too). */
  muted: boolean
  solo: boolean
  /** Track gain, linear (1 = unity). */
  volume: number
  /** Audio tracks: voice-over track. Its clips trigger auto-ducking of clips marked `duckUnderVoice`. */
  voiceover?: boolean
  /** Text track that holds subtitles (SRT import/export, subtitle editor). */
  subtitles?: boolean
  /** Visual track created for adjustment layers (label/icon only; any visual track may hold them). */
  adjustment?: boolean
  /**
   * Subtitle tracks: moving one caption on the canvas moves every caption on
   * the track by the same amount (absent = on for subtitle tracks; false = off).
   */
  linkCaptionPositions?: boolean
  /** Lane height in px when resized by the user (AU-043); absent = the default for its kind. */
  height?: number
}

// ---------------------------------------------------------------------------
// Clips
// ---------------------------------------------------------------------------

export type ClipType = 'video' | 'image' | 'audio' | 'text' | 'shape' | 'adjustment' | 'compound'

/** Present on a visual clip whose position follows a motion track (keyframes are generated from it). */
export interface TrackingLink {
  /** The video clip that owns the tracking data. */
  sourceClipId: Id
  /** Offset from the tracked point to this layer's center, fraction of canvas. */
  offsetX: number
  offsetY: number
  /** Also follow the tracked region's size changes. */
  followScale: boolean
  /**
   * What follows the track: the layer's position ('transform', default) or its
   * mask (adjustment layers / blur regions, whose box is the whole canvas).
   */
  target?: 'transform' | 'mask'
  /** Tracked size and the follower's scale when it was attached (for followScale). */
  refSize?: number
  baseScaleX?: number
  baseScaleY?: number
  /** Also turn with the tracked region (KF-020); the offset turns with it. */
  followRotation?: boolean
  /** Tracked angle (canvas degrees) and the follower's rotation when attached (for followRotation). */
  refRotation?: number
  baseRotation?: number
}

interface ClipBase {
  id: Id
  type: ClipType
  trackId: Id
  name: string
  /** Position on the timeline (µs). */
  start: Micros
  /** Length on the timeline (µs), i.e. after speed is applied. */
  duration: Micros
  /** Disabled clips stay on the timeline but are not rendered/heard. */
  enabled: boolean
  /** Clips sharing a groupId move/select together. */
  groupId: Id | null
  /** Per-property keyframe tracks. Keys are `AnimatableProperty` paths. */
  keyframes: KeyframeMap
  /** Follows a motion track (visual clips); the generated keyframes are the source of truth for rendering. */
  trackingLink?: TrackingLink | null  /** Clip markers (TL-034): times are clip-local µs, so they move with the clip. Absent = none. */
  markers?: Marker[]
}

/** Fields shared by clips that play a slice of a media file. */
interface MediaClipFields {
  mediaId: Id
  /** Source time (µs) that plays at the clip's start. */
  sourceIn: Micros
  /** Playback rate; 2 = twice as fast. Timeline duration = source span / speed. */
  speed: number
  /** Play the source slice backwards. */
  reverse: boolean
  /**
   * Smooth speed ramp (see core/speed/speedCurve.ts). When set, `speed` is the
   * AVERAGE rate (so `duration × speed` is still the source span) and the
   * instantaneous rate at clip position u is `speed × v(u) / mean(v)`.
   */
  speedCurve?: SpeedCurve | null
}

/** A point of a speed curve: clip position u (0..1 of the timeline duration) → speed multiplier. */
export interface SpeedPoint {
  u: number
  speed: number
}

export interface SpeedCurve {
  /** Preset the curve came from ('custom' once edited). */
  preset: string
  /** Sorted by u; first u = 0, last u = 1. Speeds within [0.1, 10]. Smoothly interpolated. */
  points: SpeedPoint[]
}

/** How slowed-down footage fills the frames between source frames. */
export type SlowMoMode = 'off' | 'blend' | 'flow'

/** Video noise reduction strength (core/media/derivedVideo.ts). */
export type DenoiseLevel = 'low' | 'medium' | 'high'

/**
 * A cached derived render of part of a video (core/media/derivedVideo.ts):
 * noise-reduced and/or motion-interpolated. Its time 0 is source time `startUs`.
 */
export interface DerivedVideo {
  path: string
  startUs: Micros
  endUs: Micros
  denoise?: DenoiseLevel
  /** Frame rate of a motion-interpolated (optical flow) render. */
  flowFps?: number
  /** Deflicker window level (VE-030). */
  deflicker?: DenoiseLevel
}

/**
 * Motion blur from movement: the layer is averaged over a shutter window that
 * follows its own transform/keyframes/animations, and fast footage (speed
 * ramps) averages the source frames it skips (core/composition/temporal.ts).
 */
export interface MotionBlur {
  enabled: boolean
  /** Shutter open time as a fraction of one timeline frame (0.5 = 180°). 0..1. */
  shutter: number
}

export interface VideoClip extends ClipBase, MediaClipFields {
  type: 'video'
  visual: VisualProps
  /** Embedded audio of the video. Ignored if `audioDetached`. */
  audio: AudioProps
  /** True once "separate audio" created a linked audio clip. */
  audioDetached: boolean
  /** Freeze on a single source frame (freeze-frame clip). */
  freezeFrame: boolean
  /**
   * Smooth slow-mo: while the clip plays slower than its source, blend the two
   * neighbouring source frames by position instead of repeating each frame
   * (core/composition/temporal.ts). Absent/'off' = repeat frames (default).
   */
  slowMo?: SlowMoMode
  /**
   * Reduce video noise: preview and export decode a cached denoised render of
   * the clip's span (core/media/derivedVideo.ts). Absent = original.
   */
  noiseReduction?: DenoiseLevel
  /**
   * Deflicker (VE-030 / FX-024 / AI-032): preview and export decode a cached
   * render with each frame's brightness evened out against its neighbours
   * (core/media/derivedVideo.ts). Level = averaging window. Absent = original.
   */
  deflicker?: DenoiseLevel
  /** Motion-tracking result for this clip's footage (core/tracking). */
  tracking?: TrackingData | null
  /**
   * Follow-cam (core/ai/followCam.ts): the clip's x/y keyframes are a smooth
   * virtual camera that keeps the tracked player (`tracking`) in frame.
   * Changing these settings regenerates the keyframes from the track.
   */
  followCam?: FollowCam | null
  /**
   * Tennis ball track for the "Follow ball" camera (core/tracking/ballTracker.ts),
   * in the same form as `tracking`; confidence 0 = ball not seen at that time.
   */
  ballTrack?: TrackingData | null
  /** Video stabilization (core/stabilize): strength and the analysed camera motion. */
  stabilization?: Stabilization | null
  /** Set on program clips of a multi-camera edit: which multicam group and angle this clip shows. */
  multicam?: { groupId: Id; angle: number } | null
}

export interface ImageClip extends ClipBase {
  type: 'image'
  mediaId: Id
  visual: VisualProps
}

export interface AudioClip extends ClipBase, MediaClipFields {
  type: 'audio'
  audio: AudioProps
  /** If this audio was separated from a video clip, that clip's id. */
  linkedClipId: Id | null
  /** Generated speech (TX-030): the text clip it reads and the text it was made from. */
  ttsSource?: TtsSource
}

export interface TtsSource {
  textClipId: Id
  voice?: string
  rate?: number
  /** Hash of the text the speech was generated from (core/text/speechLink.ts). */
  contentHash: string
}

export interface TextClip extends ClipBase {
  type: 'text'
  visual: VisualProps
  text: TextProps
  /** Emoji added by "Add emoji" (TX-045), so it can be taken off again. */
  autoEmoji?: { emoji: string; position: 'start' | 'end' }
}

export interface ShapeClip extends ClipBase {
  type: 'shape'
  visual: VisualProps
  shape: ShapeProps
}

/**
 * Adjustment layer (CapCut-style): draws nothing itself. For its duration, its
 * colour adjustments, filter and effects are applied to everything composited
 * BELOW it (lower tracks), mixed in by `visual.opacity` and limited by
 * `visual.mask`. Only `opacity`, `adjustments`, `filter`, `effects`, `mask` and
 * motion from effects/animations are used; the rest of VisualProps is ignored.
 */
export interface AdjustmentClip extends ClipBase {
  type: 'adjustment'
  visual: VisualProps
  /**
   * Set on adjustment clips made with the Blur region tool
   * (core/timeline/blurRegion.ts): the region is `visual.mask`, the look is its
   * Blur or Pixelate effect. Absent on ordinary adjustment layers.
   */
  blurRegion?: { style: BlurRegionStyle } | null
  /**
   * What the layer grades (FX-004): 'below' = every layer composited below it
   * (default; absent in older projects), 'main' = only the main track (it is
   * composited right above the main track's layers, so overlays stay untouched).
   */
  applyTo?: AdjustmentApplyTo
}

/** Order of the colour stages of a clip (CO-025). */
export type LookOrder = 'adjust-first' | 'filter-first'

/** Target of an adjustment layer / effect segment. */
export type AdjustmentApplyTo = 'below' | 'main'

/** How a blur region hides what is under it. */
export type BlurRegionStyle = 'blur' | 'pixelate'

/**
 * Compound clip (core/timeline/compound.ts): plays a span of a nested
 * sequence (`project.sequences[sequenceId]`) like a video clip plays a span of
 * its file. `sourceIn` / `speed` map timeline time to sequence time exactly as
 * for media clips, so trim / split / speed work unchanged; the sequence is
 * rendered to a canvas-sized picture that then gets this clip's visual props,
 * and its audio is mixed under this clip's volume / fades.
 */
export interface CompoundClip extends ClipBase {
  type: 'compound'
  sequenceId: Id
  /** Sequence time (µs) shown at the clip's start. */
  sourceIn: Micros
  /** Playback rate of the sequence (2 = twice as fast). */
  speed: number
  /** Always false (reverse playback of a compound is not supported); kept for media-clip helpers. */
  reverse: boolean
  visual: VisualProps
  audio: AudioProps
}

export type Clip = VideoClip | ImageClip | AudioClip | TextClip | ShapeClip | AdjustmentClip | CompoundClip
export type VisualClip = VideoClip | ImageClip | TextClip | ShapeClip | AdjustmentClip | CompoundClip
export type MediaClip = VideoClip | AudioClip
export type AudibleClip = VideoClip | AudioClip

// ---------------------------------------------------------------------------
// Visual properties
// ---------------------------------------------------------------------------

/**
 * How the layer's source is sized into the canvas BEFORE `scale` applies.
 * fit: whole source visible (letterbox) · fill: covers canvas (crops) ·
 * stretch: exactly canvas size (distorts) · none: 1 source px = 1 canvas px.
 */
export type FitMode = 'fit' | 'fill' | 'stretch' | 'none'

export interface Transform {
  /** Layer center, as a fraction of canvas width/height. 0.5,0.5 = centered. */
  x: number
  y: number
  /** Multipliers on the fitted size. Negative values are NOT used; use flip*. */
  scaleX: number
  scaleY: number
  /** When true, UI keeps scaleX === scaleY. */
  lockAspect: boolean
  /** Clockwise, degrees. */
  rotation: number
  flipH: boolean
  flipV: boolean
  /**
   * Straighten (VE-012), degrees clockwise, -45..45: rotates the picture on top
   * of `rotation` and zooms it just enough to cover its own box (no empty
   * corners). Keyframable. Absent = 0.
   */
  straighten?: number
}

/** Fractions (0..1) of the source removed from each side. */
export interface Crop {
  left: number
  top: number
  right: number
  bottom: number
}

export type BlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'color-burn'
  | 'hard-light'
  | 'soft-light'
  | 'difference'
  | 'exclusion'
  | 'add'
  /** Non-separable modes (W3C compositing): hue / saturation / colour of the layer with the other components of what is below. */
  | 'hue'
  | 'saturation'
  | 'color'
  | 'luminosity'
  /** Two-input modes computed per pixel against the backdrop (MK-002). */
  | 'linear-burn'
  | 'subtract'
  | 'divide'

export interface Border {
  enabled: boolean
  color: string
  /** Width as a fraction of canvas height. */
  width: number
}

export interface Shadow {
  enabled: boolean
  color: string
  opacity: number
  /** Blur radius / offsets as fractions of canvas height. */
  blur: number
  offsetX: number
  offsetY: number
}

export type MaskShape = 'none' | 'rectangle' | 'ellipse' | 'linear' | 'mirror' | 'star' | 'polygon' | 'heart' | 'text' | 'pen'

/**
 * One anchor of a pen (bezier) mask. x/y are in the mask's own unit space
 * (0..1, mapped through the mask's center/size/rotation like the other shapes,
 * so a pen mask with center 0.5,0.5 and size 1×1 is drawn in layer space);
 * in/out are the bezier handle OFFSETS from the anchor (0 = sharp corner).
 */
export interface MaskPoint {
  x: number
  y: number
  inX: number
  inY: number
  outX: number
  outY: number
}

/** Mask geometry is in the LAYER's local space (0..1 of layer box). */
export interface Mask {
  shape: MaskShape
  centerX: number
  centerY: number
  width: number
  height: number
  rotation: number
  /** Edge softness, fraction of the layer's smaller dimension. */
  feather: number
  /** Corner roundness 0..1 (rectangle, star, polygon). */
  roundness: number
  invert: boolean
  // Fields below were added with the extra shapes; older projects lack them
  // (core/mask/shapes.ts maskWithDefaults fills them in).
  /** Grow (+) or shrink (-) the shape, fraction of the layer's smaller dimension. */
  expansion?: number
  /** Star points / polygon sides (3..24). */
  sides?: number
  /** Star inner radius as a fraction of the outer radius (0.05..1). */
  innerRadius?: number
  /** Text mask: the text (\n for line breaks), font family and weight. */
  text?: string
  fontFamily?: string
  bold?: boolean
  /** Pen mask anchors (see MaskPoint). Keyframable per coordinate: 'visual.mask.points.<i>.x' etc. */
  points?: MaskPoint[]
  /** Pen mask: the path has been closed (clicking no longer adds points). */
  closed?: boolean
}

/** How an extra mask combines with the masks before it (MK-017). */
export type MaskCombine = 'add' | 'subtract' | 'intersect'

/**
 * An extra mask after `visual.mask` (MK-017). Keyframable as
 * `visual.masks.<id>.<field>` (centerX, centerY, width, height, rotation,
 * feather, expansion, roundness, innerRadius). Pen paths are only supported on
 * the first mask (`visual.mask`).
 */
export interface ExtraMask extends Mask {
  id: string
  mode: MaskCombine
}

/** Use the layer directly above as this layer's matte (MK-020); that layer is then not drawn. */
export interface TrackMatte {
  mode: 'alpha' | 'luma'
  invert: boolean
}

/** Key out dark (or, inverted, bright) pixels by luminance (MK-021). Keyframable as `visual.lumaKey.<field>`. */
export interface LumaKey {
  enabled: boolean
  /** Luma 0..1 at and below which pixels are transparent. */
  threshold: number
  /** 0..1 width of the soft ramp above the threshold. */
  softness: number
  /** Key out the bright pixels instead. */
  invert: boolean
}

export interface ChromaKey {
  enabled: boolean
  /** Key color, CSS hex. */
  color: string
  /** 0..1 how far from the key color still counts as key. */
  similarity: number
  /** 0..1 edge softness. */
  smoothness: number
  /** 0..1 spill suppression. */
  spill: number
}

/** All values are neutral at 0 unless noted. Ranges are -1..1 unless noted. */
export interface ColorAdjustments {
  exposure: number
  brightness: number
  contrast: number
  saturation: number
  temperature: number
  tint: number
  highlights: number
  shadows: number
  /** 0..1 */
  blur: number
  /** 0..1 */
  sharpen: number
  /** 0..1 */
  vignette: number
  /** Saturation weighted toward muted colours (absent in older projects = 0). */
  vibrance?: number
  /** Soft-knee lift/cut of the brightest tones (absent = 0). */
  whites?: number
  /** Soft-knee lift/cut of the darkest tones (absent = 0). */
  blacks?: number
  /** Local (midtone) contrast: large-radius unsharp mask on luma, -1..1 (absent = 0). CO-004. */
  clarity?: number
  /** "Light sensation": adaptive lift of shadows/midtones that eases off in highlights, -1..1 (absent = 0). CO-004. */
  brilliance?: number
  /** Fade: lifts the black point toward grey (matte look), 0..1; 0.3 raises black to ~0.1 (CO-005). Absent = 0. */
  fade?: number
  /** Film grain amount 0..1, drawn by the `film-grain` kernel (CO-005). Absent = 0. */
  grain?: number
  /** Skin tone protection 0..1: saturation, vibrance and HSL changes skip skin hues (CO-022). Absent = 0. */
  skinProtect?: number
}

/** The eight hue ranges of the HSL tool, in hue order. */
export type HslHue = 'red' | 'orange' | 'yellow' | 'green' | 'aqua' | 'blue' | 'purple' | 'magenta'

/** Per-hue HSL change, each -1..1 (0 = unchanged). */
export interface HslAdjust {
  /** Shifts the hue, ±1 = ±30°. */
  hue: number
  /** -1 = grey, +1 = double saturation. */
  saturation: number
  lightness: number
}

/** A curve control point, both coordinates 0..1. */
export interface CurvePoint {
  x: number
  y: number
}

/** Tone curves: `master` (RGB) applies first, then the per-channel curve. Points sorted by x. */
export interface ColorCurves {
  master: CurvePoint[]
  red: CurvePoint[]
  green: CurvePoint[]
  blue: CurvePoint[]
}

/**
 * One color wheel. (x, y) is the puck inside the unit disk: angle = hue
 * (0° red at the right, counter-clockwise), radius = strength. `luma` -1..1 is
 * the wheel's brightness slider. All 0 = neutral.
 */
export interface ColorWheel {
  x: number
  y: number
  luma: number
}

/** Lift (shadows), gamma (midtones) and gain (highlights), plus a global offset (CO-009; absent in older projects = neutral). */
export interface ColorWheels {
  lift: ColorWheel
  gamma: ColorWheel
  gain: ColorWheel
  offset?: ColorWheel
}

/**
 * Color grading tools (core/effects/colorGrade.ts). Applied after the basic
 * adjustments: wheels, then curves, then HSL. HSL values and wheels are
 * keyframable (`visual.color.hsl.<hue>.<field>`, `visual.color.wheels.<wheel>.<x|y|luma>`); curves are not.
 */
export interface ColorGrade {
  hsl: Record<HslHue, HslAdjust>
  curves: ColorCurves
  wheels: ColorWheels
}

/** Built-in effects. Definitions (names, params, ranges): `core/effects/catalog.ts`. */
export type EffectType =
  | 'matte-refine'
  | 'grayscale'
  | 'sepia'
  | 'invert'
  | 'posterize'
  | 'threshold'
  | 'duotone'
  | 'solarize'
  | 'hue-cycle'
  | 'vignette'
  | 'film-grain'
  | 'scanlines'
  | 'vhs'
  | 'old-film'
  | 'light-leak'
  | 'strobe'
  | 'glow'
  | 'pixelate'
  | 'mirror'
  | 'kaleidoscope'
  | 'swirl'
  | 'bulge'
  | 'wave'
  | 'rgb-split'
  | 'glitch'
  | 'gaussian-blur'
  | 'zoom-blur'
  | 'motion-blur'
  | 'edge-detect'
  | 'emboss'
  | 'halftone'
  | 'tv-static'
  | 'shake'
  | 'zoom-pulse'
  | 'body-outline'
  | 'body-aura'
  | 'silhouette'
  // Frames, light and particles (batch 2: FX-008, FX-009, FX-012, FX-013)
  | 'cinema-bars'
  | 'film-frame'
  | 'round-frame'
  | 'split-screen'
  | 'lens-flare'
  | 'bokeh'
  | 'light-rays'
  | 'snow'
  | 'rain'
  | 'confetti'
  | 'hearts'
  | 'sparkles'
  // Batch 3C: cutout stroke styles (MK-015) and stylize (FX-016)
  | 'body-offset'
  | 'body-dashed'
  | 'sketch'
  | 'cartoon'
  | 'oil-paint'
  // Internal (not in the Effects library): Adjust > Clarity runs as this multi-pass look step.
  | 'clarity'
  /** Legacy placeholder from the first schema; renders nothing. Use `VisualProps.filter` for LUTs. */
  | 'lut'

export interface Effect {
  id: Id
  type: EffectType
  enabled: boolean
  /** Effect-specific numeric params; keyframable as `effects.<id>.<param>`. */
  params: Record<string, number>
}

/**
 * A color look applied as a 3D LUT. `presetId` is a built-in preset id
 * (`core/effects/filters.ts`) or `user:<id>` for an imported .cube LUT.
 */
export interface FilterRef {
  presetId: string
  /** 0..1 mix of the filter. */
  intensity: number
}

export type AnimationPreset =
  | 'none'
  | 'fade'
  | 'slide-left'
  | 'slide-right'
  | 'slide-up'
  | 'slide-down'
  | 'zoom-in'
  | 'zoom-out'
  | 'ken-burns'
  /** Text only: characters appear (in) / disappear (out) one by one. */
  | 'typewriter'
  /** Scale up from 50% with a small overshoot, fading in. */
  | 'pop'
  /** Short upward slide (6% of canvas height) with a fade. */
  | 'rise'
  // Continuous loop presets (for animationLoop; see core/effects/animations.ts)
  | 'pulse'
  | 'bounce'
  | 'spin'
  | 'wiggle'
  | 'float'
  | 'swing'
  | 'heartbeat'
  | 'flicker'
  // Text only: per-character / per-word In / Out presets (core/text/charAnim.ts)
  | 'chars-fade'
  | 'chars-rise'
  | 'chars-pop'
  | 'chars-blur'
  | 'chars-wave'
  | 'chars-drop'
  | 'chars-spin'
  | 'typewriter-cursor'
  | 'scramble'
  | 'words-slide'
  // More In / Out presets (core/effects/animations.ts inOutMotion)
  | 'turn'
  | 'spin-zoom'
  | 'sway'
  | 'hop'
  | 'blur'
  | 'shake'
  | 'drop'
  // Combo presets: animationLoop over the whole clip (core/effects/animations.ts comboMotion)
  | 'combo-zoom-wave'
  | 'combo-sway'
  | 'combo-tumble'
  | 'combo-shake'
  | 'combo-drift'
  | 'combo-pop'

export interface ClipAnimation {
  preset: AnimationPreset
  duration: Micros
}

export interface VisualProps {
  fit: FitMode
  transform: Transform
  crop: Crop
  /** 0..1 */
  opacity: number
  blendMode: BlendMode
  /** Corner radius, fraction of the layer's smaller side (0..0.5). */
  cornerRadius: number
  border: Border
  shadow: Shadow
  /** Fill drawn behind the layer box (e.g. for letterboxed images); null = none. */
  backgroundColor: string | null
  mask: Mask
  /** Extra masks combined with `mask` in order (MK-017); absent/empty = just `mask`. */
  masks?: ExtraMask[]
  /** Track matte from the layer above (MK-020); absent/null = none. */
  trackMatte?: TrackMatte | null
  chromaKey: ChromaKey
  /** Luma key (MK-021); absent = off. */
  lumaKey?: LumaKey | null
  adjustments: ColorAdjustments
  /** HSL / curves / color wheels; absent = neutral (projects saved before color tools). */
  color?: ColorGrade
  filter: FilterRef | null
  /**
   * Imported LUT (`user:<pack>/<file>`, .cube 3D/1D or .3dl) applied before
   * `filter`, so a clip can carry a LUT and a built-in filter at once, each
   * with its own intensity. Absent/null = none.
   */
  lut?: FilterRef | null
  /**
   * Stacking order of the colour stages (CO-025): 'adjust-first' (default:
   * Adjust → colour grade → LUT slot → filter → effects) or 'filter-first'
   * (LUT slot → filter → Adjust → colour grade → effects).
   */
  lookOrder?: LookOrder
  /** Intensity of the Adjust section 0..1 (scales every Adjust slider; absent = 1). CO-025. */
  adjustMix?: number
  effects: Effect[]
  animationIn: ClipAnimation | null
  animationOut: ClipAnimation | null
  /** Continuous animation over the whole clip (e.g. Ken Burns). */
  animationLoop: ClipAnimation | null
  /** Motion blur from movement and speed (absent in older projects = off). */
  motionBlur?: MotionBlur | null
  /**
   * Canvas background while this clip is the bottom-most picture (letterbox
   * areas): overrides `settings.background`. Absent/null = the project's.
   */
  canvasBackground?: ClipCanvasBackground | null
  /** Decorative frame drawn around the picture (PH-018, core/composition/photoFrame.ts). Absent = none. */
  photoFrame?: PhotoFrame | null
  /**
   * Edge refinement of the layer's transparency (cutouts, chroma key; MK-013),
   * in canvas px at project resolution: `choke` > 0 shrinks the edge, < 0
   * grows it; `feather` softens it (Gaussian sigma). Absent = untouched.
   */
  matte?: MatteRefine | null
  /**
   * Background removal (MK-012), non-destructive: the clip keeps its original
   * media; while `enabled`, preview and export decode the generated cutout
   * (transparent WebM / PNG) for source times it covers, the original elsewhere.
   * Absent = never cut out.
   */
  cutout?: ClipCutout | null
}

/** A clip's generated background-removal render (MK-012). */
export interface ClipCutout {
  enabled: boolean
  /** What was kept: people, or the main subject of any kind. */
  subject: 'people' | 'object'
  /** Matte smoothing over time used for the render (0..0.85). */
  smoothing?: number
  /** The generated file (Generated/Cutouts). Absent = missing (e.g. project from another Mac): render again. */
  path?: string
  /** Source span the file covers (µs; its time 0 = source time `startUs`). 0/0 for photos. */
  startUs: Micros
  endUs: Micros
  /** Pixel size of the render (the source's display size, capped at 4096 on the long side). */
  width?: number
  height?: number
}

export interface MatteRefine {
  choke: number
  feather: number
}

/** Per-clip canvas background: 'none' is plain black (no fill, no blur). */
export type ClipCanvasBackground = CanvasBackground | { type: 'none' }

// ---------------------------------------------------------------------------
// Audio properties
// ---------------------------------------------------------------------------

export type EqBandType = 'peaking' | 'lowshelf' | 'highshelf' | 'highpass' | 'lowpass'

export interface EqBand {
  /** Filter shape; default 'peaking'. Same meaning as Web Audio BiquadFilterNode types. */
  type?: EqBandType
  /** Center frequency in Hz. */
  frequency: number
  /** Gain in dB. */
  gain: number
  q: number
}

/**
 * Result of a loudness analysis of a source span (see audio:analyze), cached
 * on the media asset under `loudnessKey(...)` (core/audio/loudness.ts).
 */
export interface LoudnessMeasurement {
  /** Integrated loudness (LUFS), or null if the span is silent. */
  lufs: number | null
  /** True peak (dBTP). */
  truePeakDb: number
}

export interface AudioProps {
  /** Linear gain (1 = unity, 0 = silent, up to 50 = +34 dB, see core/audio/limiter.ts). Keyframable as `audio.volume`. */
  volume: number
  muted: boolean
  fadeIn: Micros
  fadeOut: Micros
  /** Pitch shift in semitones independent of speed. */
  pitchSemitones: number
  /** When true, speed changes keep original pitch. */
  preservePitch: boolean
  eq: EqBand[]
  /**
   * Noise reduction. `ai` = the optional DeepFilterNet 3 neural model (AU-015 / AI-013) instead of
   * FFmpeg's afftdn; falls back to afftdn while the model isn't installed. Absent = false.
   */
  denoise: { enabled: boolean; strength: number; ai?: boolean }
  /**
   * Voice enhance (rumble cut, de-mud, presence, gentle compression), baked
   * into the decoded audio like denoise (main/media/audioPcm.ts). Amount 0..1.
   */
  voiceEnhance?: { enabled: boolean; amount: number }
  /**
   * This clip is speech: it lowers clips that have `duckUnderVoice` on while
   * someone actually talks in it (detected, core/audio/speech.ts), on any track.
   */
  speech?: boolean
  /** Loudness normalization target (LUFS) or null when off. */
  normalizeLufs: number | null
  /** Name of the EQ preset the bands came from ('custom' after manual edits). UI only. */
  eqPreset?: string
  /** Duck (lower) this clip when voice-over clips play. */
  duckUnderVoice: boolean
  /** Per-clip ducking depth in dB (negative) overriding `settings.ducking.amountDb`; absent = project default (AU-022). */
  duckDb?: number
  /** Stereo pan -1 (left) .. 1 (right), 0 = centre. Keyframable as `audio.pan`. */
  pan?: number
  /** Which source channels are heard (applied before pan). Default 'stereo'. */
  channels?: AudioChannelMode
  /**
   * Voice changer effect (core/audio/voiceEffects.ts), baked into a processed
   * copy of the decoded audio like denoise. Null/absent = none.
   */
  voiceEffect?: VoiceEffect | null
  /**
   * AU-020: keep only the voice ('vocals') or remove it ('music'), with the optional Spleeter model
   * (main/ai/separateTask.ts), baked into a processed copy of the decoded audio like denoise, so
   * preview and export hear the same. The original file is untouched. Null/absent = the full mix.
   */
  stem?: 'vocals' | 'music' | null
  /**
   * Live audio effects (filter, echo, reverb, distortion) applied in the mix
   * graph, same for preview and export (core/audio/audioFx.ts). Null/absent = none.
   * Keyframable: `audio.fx.filter.cutoff`, `audio.fx.mix`.
   */
  fx?: AudioFx | null
}

/** A voice changer setting (AU-023 / AU-024). */
export interface VoiceEffect {
  /** Preset id from VOICE_EFFECTS. */
  preset: string
  /** Extra pitch shift, semitones (-12..12). */
  pitch: number
  /** Formant ("timbre") shift -1..1. */
  timbre: number
  /** Wet/dry 0..1 (1 = effect only). */
  intensity: number
}

/** Live audio effect chain of a clip (AU-061). Each stage is optional. */
export interface AudioFx {
  /** Low-pass ("muffled"), high-pass ("thin") or band-pass ("phone / radio"). */
  filter?: { type: 'lowpass' | 'highpass' | 'bandpass'; cutoff: number; resonance: number } | null
  /** Repeating echo: delay (s), feedback 0..0.9, wet level 0..1. */
  echo?: { delay: number; feedback: number; mix: number } | null
  /** Room reverb: decay time (s) 0.2..6, wet level 0..1. */
  reverb?: { decay: number; mix: number } | null
  /** Saturation / distortion: drive 0..1, wet level 0..1. */
  distortion?: { drive: number; mix: number } | null
  /** Overall wet/dry of echo, reverb and distortion 0..1 (keyframable `audio.fx.mix`). Default 1. */
  mix?: number
}

/** Source channel selection of an audible clip (core/audio/envelope.ts `channelMatrix`). */
export type AudioChannelMode = 'stereo' | 'left' | 'right' | 'mono' | 'swap'

// ---------------------------------------------------------------------------
// Text & shapes
// ---------------------------------------------------------------------------

export interface TextProps {
  content: string
  /** A locally installed font family name. */
  fontFamily: string
  /** Font size as a fraction of canvas height (0.05 ≈ 54px at 1080p). */
  fontSize: number
  fontWeight: number
  italic: boolean
  underline: boolean
  color: string
  align: 'left' | 'center' | 'right'
  /** Extra spacing between letters, em units. */
  letterSpacing: number
  /** Line height multiplier. */
  lineHeight: number
  stroke: { enabled: boolean; color: string; width: number }
  background: { enabled: boolean; color: string; opacity: number; padding: number; radius: number }
  shadow: Shadow
  /** Draw the text in capitals (content keeps its original case). */
  uppercase?: boolean
  /**
   * Wrap lines longer than this width (fraction of canvas WIDTH). 0 or
   * undefined = only explicit line breaks. Used by subtitles and lower thirds.
   */
  wrapWidth?: number
  /**
   * 'center' (default): transform.x/y is the center of the text box.
   * 'align': for left/right aligned text, transform.x is the left/right EDGE,
   * so editing the text grows it away from the anchor (scoreboards, lower thirds).
   */
  anchor?: 'center' | 'align'
  /**
   * Bend the text along a circular arc (CapCut "Curve"). -1..1, 0 or undefined
   * = straight. Positive arches up (like a rainbow), negative bends down (a smile).
   * ±1 wraps the widest line around 270° of a circle.
   */
  curve?: number
  /**
   * Word timing (auto captions): one entry per whitespace-separated word of
   * `content`, in order, times CLIP-LOCAL (µs from the clip start). Kept in
   * step with the content by core/text/words.ts when the text is edited.
   */
  words?: CaptionWord[]
  /** Animated caption style (the spoken word highlights / pops). Needs `words` (estimated if missing). */
  wordStyle?: WordStyle
  /** Linear gradient fill of the glyphs; replaces `color` when set (core/text/textLook.ts). */
  gradient?: TextGradient | null
  /** More outlines outside the main stroke (double / triple outline), innermost first. */
  extraStrokes?: TextStrokeLayer[]
  /** Soft coloured glow around the glyphs (neon). */
  glow?: TextGlow | null
  /** Speech bubble / frame drawn behind the text that follows the text box. */
  bubble?: TextBubble | null
  /** Colour of caption words marked `emphasis` (keyword highlight). Default #FFD43B. */
  emphasisColor?: string
  /**
   * Style runs: parts of the text with their own colour / font / size
   * (core/text/runs.ts). Offsets are UTF-16 indices into `content`, half-open,
   * sorted and non-overlapping; kept in step with edits by `setTextContent`.
   */
  runs?: TextRun[]
  /** Letter case transform (supersedes the legacy `uppercase` flag when set). */
  textCase?: TextCase
  /** 'vertical': one character per row, lines become columns (left to right). */
  direction?: 'horizontal' | 'vertical'
  /** Word-art extras (core/text/wordArt.ts): pseudo-3D extrude and texture fill. */
  extrude?: TextExtrude | null
  texture?: TextTexture | null
}

export type TextCase = 'none' | 'upper' | 'lower' | 'title'

/** Overrides a style run can carry (each optional: unset = the clip's own style). */
export interface TextRunStyle {
  color?: string
  fontFamily?: string
  fontWeight?: number
  italic?: boolean
  underline?: boolean
  /** Size multiplier of the clip's font size (0.25..4). */
  scale?: number
}

export interface TextRun extends TextRunStyle {
  start: number
  end: number
}

/** Pseudo-3D extrusion: the glyphs repeated `depth` times along `angle`, in `color`. */
export interface TextExtrude {
  color: string
  /** Depth, fraction of the font size (0..1). */
  depth: number
  /** Degrees; 45 = down-right. */
  angle: number
}

export type TextTextureKind = 'stripes' | 'dots' | 'checker' | 'metal' | 'noise'

/** Procedural texture fill of the glyphs (two colours). */
export interface TextTexture {
  kind: TextTextureKind
  colorA: string
  colorB: string
  /** Pattern cell size, fraction of the font size. */
  scale: number
}

export interface TextGradient {
  /** 2..4 colours spread evenly along the gradient. */
  colors: string[]
  /** Degrees; 0 = left to right, 90 = top to bottom. */
  angle: number
}

export interface TextStrokeLayer {
  color: string
  /** Extra thickness beyond the layer inside it, fraction of the font size (like `stroke.width`). */
  width: number
}

export interface TextGlow {
  color: string
  /** Glow radius, fraction of the font size. */
  radius: number
  /** 0..1 */
  strength: number
}

export type TextBubbleKind = 'speech' | 'thought' | 'shout' | 'tag' | 'frame' | 'ribbon'

export interface TextBubble {
  kind: TextBubbleKind
  fill: string
  /** Outline colour; width 0 = no outline. */
  stroke: string
  /** Outline width, fraction of the font size. */
  strokeWidth: number
  /** Space around the text, fraction of the font size. */
  padding: number
  /** Where the tail points: -1 (left) .. 1 (right) along the bottom edge (speech / thought). */
  tail: number
}

export interface CaptionWord {
  text: string
  start: Micros
  end: Micros
  /** Keyword: drawn in `TextProps.emphasisColor` for the whole caption. */
  emphasis?: boolean
}

export type WordAnimation = 'none' | 'highlight' | 'pop' | 'box' | 'karaoke' | 'reveal' | 'bounce' | 'single'

export interface WordStyle {
  animation: WordAnimation
  /** Colour of the spoken word (spoken words, for karaoke). */
  color: string
  /** Box colour behind the spoken word ('box' animation). */
  boxColor: string
  /** Peak size of a popped word (1 = no growth). */
  scale: number
}

export type ShapeKind = 'rectangle' | 'ellipse' | 'line' | 'triangle' | 'star' | 'arrow'

export interface ShapeProps {
  kind: ShapeKind
  fill: string | null
  stroke: { enabled: boolean; color: string; width: number }
  /** Rectangle corner radius as fraction of smaller side. */
  cornerRadius: number
}

// ---------------------------------------------------------------------------
// Keyframes
// ---------------------------------------------------------------------------

export type Easing = 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out' | 'hold' | 'bezier'

/**
 * Custom easing curve for `easing: 'bezier'`, CSS cubic-bezier style:
 * [x1, y1, x2, y2] are the two handles of a curve from (0,0) to (1,1) where x
 * is the fraction of time between this key and the next and y the fraction of
 * the value change. x1/x2 are kept in 0..1; y may leave 0..1 for overshoot.
 */
export type BezierHandles = [number, number, number, number]

export interface Keyframe {
  id: Id
  /** Clip-local time (µs from clip start). */
  time: Micros
  value: number
  /** Interpolation used from THIS keyframe to the next one. */
  easing: Easing
  /** Curve handles, used when `easing` is 'bezier' (graph editor). */
  bezier?: BezierHandles
}

/**
 * Dot paths of numeric properties that can be keyframed, e.g.
 * 'visual.transform.x', 'visual.opacity', 'audio.volume',
 * 'visual.adjustments.brightness', 'visual.crop.left', 'visual.mask.feather',
 * 'visual.effects.<effectId>.<param>'.
 */
export type AnimatableProperty = string

export type KeyframeMap = Record<AnimatableProperty, Keyframe[]>

// ---------------------------------------------------------------------------
// Transitions & markers
// ---------------------------------------------------------------------------

export type TransitionType =
  | 'cross-dissolve'
  | 'fade-black'
  | 'fade-white'
  | 'slide-left'
  | 'slide-right'
  | 'push-left'
  | 'push-right'
  | 'wipe-left'
  | 'wipe-right'
  | 'zoom'
  | 'blur'
  // Extended set (core/effects/transitions.ts)
  | 'slide-up'
  | 'slide-down'
  | 'push-up'
  | 'push-down'
  | 'wipe-up'
  | 'wipe-down'
  | 'zoom-in'
  | 'zoom-out'
  | 'spin'
  | 'iris'
  | 'clock'
  | 'diagonal'
  | 'blinds'
  | 'flash'
  | 'glitch'
  | 'whip-left'
  | 'whip-right'
  | 'pixelate'
  | 'dissolve-zoom'
  // Shader transitions (core/effects/shaderTransitions.ts): blend both clips per pixel
  | 'film-burn'
  | 'light-leak'
  | 'light-flash'
  | 'ink'
  | 'burn-away'
  | 'luma-fade'
  | 'wind'
  | 'liquid'
  | 'ripple'
  | 'swirl'
  | 'morph'
  | 'zoom-punch'
  | 'chromatic-split'
  | 'block-glitch'
  | 'mosaic'
  // Batch 2 shader transitions: camera moves (TR-004), shape reveals (TR-006), 3D (TR-007)
  | 'zoom-blur-in'
  | 'zoom-blur-out'
  | 'pull-in'
  | 'spin-blur'
  | 'heart-reveal'
  | 'star-reveal'
  | 'diamond-reveal'
  | 'split-open'
  | 'split-panels'
  | 'cube'
  | 'flip'
  | 'door'
  | 'page-curl'

/**
 * A transition between two ADJACENT clips on the same visual track
 * (`fromClipId` ends exactly where `toClipId` starts). It is centered on the
 * cut and spans `duration` (half before, half after). Both pictures play at
 * 1x into the source footage beyond the cut ("handles") where it exists, like
 * the audio crossfade, so sound and picture stay in sync; where there is none
 * the clip eases to a stop on its last available frame (see
 * core/composition/resolve.ts transitionClock).
 */
export interface Transition {
  id: Id
  type: TransitionType
  trackId: Id
  fromClipId: Id
  toClipId: Id
  duration: Micros
  /** Style options (TR-016): dip colour, strength. Unset = the style's defaults. */
  params?: TransitionParams
  /** Progress curve (TR-017). Unset = linear (each style keeps its own shape on top). */
  easing?: TransitionEasing
}

export interface TransitionParams {
  /** Colour of dips and flashes (Dip to Black / White, Flash). */
  color?: string
  /** Strength multiplier 0..2 (blur amount, zoom amount). */
  strength?: number
}

export type TransitionEasing = 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out' | 'snap'

export interface Marker {
  id: Id
  time: Micros
  label: string
  color: string
}

// ---------------------------------------------------------------------------
// Motion tracking
// ---------------------------------------------------------------------------

/** One tracked position, in the SOURCE frame (fractions of the media's displayed width/height). */
export interface TrackSample {
  /** Source time (µs). */
  t: Micros
  /** Region center. */
  x: number
  y: number
  /** Region size. */
  w: number
  h: number
  /** 0..1 match quality; low values mean the target was probably lost. */
  confidence: number
  /** Region rotation since the picked frame, degrees clockwise (KF-020; absent in older tracks = 0). */
  rot?: number
}

/** Settings of a clip's follow-cam (the path itself lives in the clip's keyframes). */
export interface FollowCam {
  /** 0 (snappy) .. 1 (calm, like a broadcast operator). */
  smoothing: number
  /** Extra zoom on top of filling the canvas (1 = fill, 2 = twice as close). */
  zoom: number
  /**
   * What the camera follows: the tracked player (default), the ball
   * (`ballTrack`), or the ball while keeping the tracked player (`tracking`)
   * in the shot when both fit.
   */
  subject?: 'player' | 'ball' | 'ball-player'
}

export interface TrackingData {
  /** The region the user picked, at source time `startTime`. */
  region: { x: number; y: number; w: number; h: number }
  startTime: Micros
  /** Sorted by t. Covers the clip's source span that was analysed. */
  samples: TrackSample[]
}

// ---------------------------------------------------------------------------
// Stabilization
// ---------------------------------------------------------------------------

/** Off, or how hard to smooth the camera path (stronger = steadier but zooms in more). */
export type StabilizeLevel = 'off' | 'minimal' | 'recommended' | 'max'

/** Camera motion of a span of the source, frame to frame (core/stabilize/motion.ts). */
export interface StabilizeAnalysis {
  /** Layout version of `motion`. */
  version: 1
  /** Source time (µs) of frame 0, and the analysis frame rate. */
  start: Micros
  fps: number
  frames: number
  /** Size (px) of the frames that were analysed (displayed orientation). */
  width: number
  height: number
  /**
   * Base64 of little-endian Float32 [dx, dy, da, ds] per frame: motion of the
   * content from the previous frame (dx/dy px of the analysis frame, da
   * radians, ds log zoom). Frame 0 is all zero.
   */
  motion: string
  /**
   * Base64 of little-endian Float32 [shx, shy] per frame: rolling-shutter
   * shear of each frame pair (bottom row minus top row, px of the analysis
   * frame). Missing in analyses made before rolling-shutter correction.
   */
  shear?: string
}

/**
 * Rolling-shutter correction of a stabilized clip: 'auto' measures the
 * camera's readout time from the footage, a number is the readout in ms
 * (time the sensor takes to read the frame from top to bottom).
 */
export type RollingShutter = 'auto' | 'off' | number

export interface Stabilization {
  level: StabilizeLevel
  analysis: StabilizeAnalysis | null
  /** Rolling-shutter (wobble / skew) correction; missing = 'auto'. */
  rollingShutter?: RollingShutter
}

// ---------------------------------------------------------------------------
// Multi-camera
// ---------------------------------------------------------------------------

export interface MulticamAngle {
  mediaId: Id
  name: string
  /** Source time of this angle at multicam time 0 (from audio sync, editable). */
  offset: Micros
}

export interface MulticamGroup {
  id: Id
  name: string
  angles: MulticamAngle[]
  /** Angle whose sound is used for the whole edit. */
  audioAngle: number
  /** Multicam time range covered by every angle, µs (0 = earliest angle start). */
  duration: Micros
}
