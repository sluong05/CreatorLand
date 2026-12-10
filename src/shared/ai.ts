/**
 * Shared types for the offline AI tools (auto captions, text-to-speech, voice
 * changer, background removal, auto reframe). See docs/ARCHITECTURE.md §5c.
 *
 * Everything runs locally. Models are OPTIONAL downloads the user starts from
 * the AI panel; nothing is downloaded at install or without a click, and jobs
 * never touch the network (the inference worker runs with remote loading off).
 */

export type AiModelId = 'whisper-tiny' | 'whisper-base' | 'whisper-small' | 'modnet' | 'isnet-general' | 'u2netp' | 'deepfilternet3'
  | 'kokoro-82m'
  | 'spleeter-2stems'
  | 'opus-mt-en-es' | 'opus-mt-en-fr' | 'opus-mt-en-de' | 'opus-mt-en-zh' | 'opus-mt-es-en' | 'opus-mt-fr-en' | 'opus-mt-de-en' | 'opus-mt-zh-en' | 'opus-mt-ja-en'
  | 'realesr-general-x4v3' | 'lama-inpaint' | 'depth-anything-v2-small'

/** What a cutout keeps: people (MODNet) or the main subject of any kind (ISNet / U²-Net). */
export type CutoutSubject = 'people' | 'object'

export type AiModelPurpose = 'speech' | 'cutout' | 'object' | 'enhance' | 'translate' | 'tts' | 'separate' | 'upscale' | 'inpaint' | 'depth'

export interface AiModelInfo {
  id: AiModelId
  /** What it is for, shown in the UI. 'object' = general-object cutout, 'enhance' = speech enhancement. */
  purpose: AiModelPurpose
  label: string
  description: string
  /** Approximate download size in MB (shown before downloading). */
  sizeMb: number
  license: string
  /** Hugging Face repository the files come from (or the project the files belong to). */
  repo: string
  /** Host the download comes from, e.g. "huggingface.co" or "github.com". */
  source?: string
  /** Folder on disk the model's files are (or will be) in. */
  path?: string
  installed: boolean
  /** Bytes on disk when installed. */
  bytesOnDisk?: number
  /**
   * Installed from an older download (speech models from huggingface.co
   * before the GitHub-hosted sherpa-onnx export). Still works from its files.
   */
  outdated?: boolean
}

export type AiJobKind = 'download' | 'captions' | 'cutout' | 'reframe' | 'tts' | 'voice' | 'enhance' | 'translate' | 'separate' | 'upscale' | 'inpaint' | 'photo3d'

/** Voice-changer presets; FFmpeg filter chains live in src/main/ai/voice.ts. */
export const VOICE_PRESETS = [
  { id: 'chipmunk', label: 'Chipmunk' },
  { id: 'deep', label: 'Deep' },
  { id: 'monster', label: 'Monster' },
  { id: 'robot', label: 'Robot' },
  { id: 'alien', label: 'Alien' },
  { id: 'echo', label: 'Echo' },
  { id: 'hall', label: 'Big hall' },
  { id: 'telephone', label: 'Telephone' },
  { id: 'megaphone', label: 'Megaphone' },
  { id: 'whisper', label: 'Whisper' },
  { id: 'vibrato', label: 'Shaky' },
  { id: 'higher', label: 'Higher' },
  { id: 'lower', label: 'Lower' },
  { id: 'giant', label: 'Giant' },
  { id: 'vinyl', label: 'Old record' },
  { id: 'lofi', label: 'Lo-fi' },
  { id: 'underwater', label: 'Underwater' },
  { id: 'radio', label: 'Pocket radio' },
  { id: 'cave', label: 'Cave' },
  { id: 'stadium', label: 'Stadium' },
  { id: 'battery', label: 'Low battery' },
  { id: 'distorted', label: 'Distorted' },
  { id: 'electronic', label: 'Electronic' },
  { id: 'tremble', label: 'Tremble' },
  { id: 'ghost', label: 'Ghost' },
  { id: 'choir', label: 'Choir' },
  { id: 'jet', label: 'Jet' }
] as const

export type VoicePresetId = (typeof VOICE_PRESETS)[number]['id']

export interface SourceSpan {
  /** Media file to read (already allowlisted). */
  path: string
  /** Source start in µs. */
  start: number
  /** Source length in µs (at 1x). */
  duration: number
}

export type AiJobSpec =
  | { kind: 'download'; modelId: AiModelId }
  | { kind: 'captions'; modelId: AiModelId; span: SourceSpan; language?: string; translate?: boolean; /** Keep hesitations ("um", "uh") in the transcript so they can be found and cut (AI-006). */ verbatim?: boolean }
  | {
      kind: 'cutout'
      span: SourceSpan
      image?: boolean
      subject?: CutoutSubject
      /** Matte smoothing over time, 0..0.85 (default 0.25). */ smoothing?: number
      /**
       * MK-012 clip cutout: render at the source's display size (up to 4096 on
       * the long side) with no audio (the clip keeps playing its original sound).
       * Absent = the older ≤1920 px copy with sound (body effects).
       */
      sourceSize?: boolean
    }
  | { kind: 'reframe'; span: SourceSpan; samplesPerSecond?: number }
  | { kind: 'tts'; text: string; voice?: string; rate?: number }
  | { kind: 'voice'; span: SourceSpan; preset: VoicePresetId }
  /**
   * Neural speech enhancement of a decoded PCM file (48 kHz stereo s16le) into `output`.
   * Started by the main process only (main/media/audioPcm.ts), never accepted from the renderer.
   */
  | { kind: 'enhance'; input: string; output: string; strength: number; frames: number }
  /**
   * Vocal isolation ('vocals') or vocal removal ('music') of a decoded PCM file (48 kHz stereo s16le) into
   * `output` (AU-020). Started by the main process only (main/media/audioPcm.ts), never accepted from the renderer.
   */
  | { kind: 'separate'; input: string; output: string; stem: 'vocals' | 'music'; frames: number }
  /** Translate caption texts with an installed translation model (AI-003). */
  | { kind: 'translate'; modelId: AiModelId; texts: string[] }
  /** Real-ESRGAN upscale of a clip span or photo into a new file, `factor` × (capped at 3840 px video / 6144 px photo, long side). */
  | { kind: 'upscale'; span: SourceSpan; image?: boolean; factor: UpscaleFactor }
  /** LaMa object removal: the brushed area is filled in on the photo (or on every frame of the span). */
  | { kind: 'inpaint'; span: SourceSpan; image?: boolean; strokes: InpaintStroke[] }
  /** PH-024 "3D photo": a still turned into a short video with depth parallax (Depth Anything V2 Small). */
  | { kind: 'photo3d'; span: SourceSpan; seconds: number; motion: Photo3dMotion; /** 0.25..2, default 1. */ amount?: number }

export type Photo3dMotion = 'push-in' | 'sweep' | 'orbit'
export const PHOTO3D_MOTIONS: readonly Photo3dMotion[] = ['push-in', 'sweep', 'orbit']

export type UpscaleFactor = 2 | 4

/**
 * One brush stroke of an object-removal mask, in the picture's upright
 * (displayed) frame: `pts` = x0, y0, x1, y1, … normalized 0..1 to its width
 * and height, `r` = brush radius as a fraction of the picture's short side.
 */
export interface InpaintStroke {
  r: number
  pts: number[]
}

export interface AiJob {
  id: string
  kind: AiJobKind
  /** Short human label, e.g. "Captions for Interview.mov". */
  label: string
  state: 'queued' | 'running' | 'done' | 'failed' | 'cancelled'
  /** 0..1 */
  progress: number
  /** Current step, e.g. "Downloading encoder_model.onnx" or "Transcribing". */
  detail?: string
  error?: string
  result?: AiJobResult
}

export interface CaptionSegment {
  text: string
  /** Seconds relative to the span start. */
  start: number
  end: number | null
  /** Word timestamps (seconds relative to the span start) when the model gives them. */
  words?: { text: string; start: number; end: number }[]
}

export interface ReframeSampleOut {
  t: number
  x: number
  y: number
  weight: number
}

export type AiJobResult =
  | { kind: 'download'; modelId: AiModelId }
  | { kind: 'captions'; segments: CaptionSegment[]; seconds: number; language?: string; /** Word times came from the model (false = estimated later). */ wordTimes?: boolean }
  /** A new media file (cutout video/PNG, TTS speech, processed voice) in the Generated folder. */
  | { kind: 'cutout' | 'tts' | 'voice' | 'enhance' | 'separate' | 'upscale' | 'inpaint' | 'photo3d'; path: string; /** Cutouts: picture size of the render. */ width?: number; height?: number }
  | { kind: 'reframe'; samples: ReframeSampleOut[]; width: number; height: number; method: 'person' | 'motion' | 'object' }
  /** One translation per input text, same order. */
  | { kind: 'translate'; texts: string[] }

/** Voice names starting with this are Kokoro neural voices (the AI worker reads them). */
export const NEURAL_VOICE_PREFIX = 'kokoro:'

export interface TtsVoice {
  /** macOS voice name, or `kokoro:<id>` for a neural voice. */
  name: string
  /** Display name (neural voices). */
  label?: string
  locale: string
  sample: string
}

export interface AiStatus {
  /** Text to speech is available: the voices built into macOS (`say`) or the Kokoro neural voices. */
  ttsAvailable: boolean
  models: AiModelInfo[]
  /** Where downloaded models live (shown in the UI). */
  modelsDir: string
}

export const AI_IPC = {
  status: 'ai:status',
  voices: 'ai:voices',
  deleteModel: 'ai:deleteModel',
  startJob: 'ai:startJob',
  cancelJob: 'ai:cancelJob',
  listJobs: 'ai:listJobs',
  revealModels: 'ai:revealModels',
  verifyModel: 'ai:verifyModel',
  importModel: 'ai:importModel',
  /** main -> renderer: job progress/state */
  job: 'ai:job'
} as const

/** `window.creatorland.ai` */
export interface AiApi {
  status(): Promise<AiStatus>
  voices(): Promise<TtsVoice[]>
  deleteModel(id: AiModelId): Promise<{ ok: true; value: true } | { ok: false; error: string }>
  startJob(spec: AiJobSpec, label: string): Promise<{ ok: true; value: AiJob } | { ok: false; error: string }>
  cancelJob(id: string): Promise<boolean>
  listJobs(): Promise<AiJob[]>
  onJob(cb: (job: AiJob) => void): () => void
  revealModels(): Promise<void>
  /** Check an installed model's files against their recorded SHA-256 checksums. */
  verifyModel(id: AiModelId): Promise<{ ok: true; value: ModelVerifyResult } | { ok: false; error: string }>
  /**
   * AI-040: pick a folder and install the model from it without the network
   * (files checked against the published / listed checksums). value null = cancelled.
   */
  importModel(id: AiModelId): Promise<{ ok: true; value: ModelImportResult | null } | { ok: false; error: string }>
}

export interface ModelImportResult {
  files: number
  /** 'pinned': published checksums matched; 'manifest': the folder's checksum list matched; 'recorded': nothing to check against, checksums recorded now. */
  checked: 'pinned' | 'manifest' | 'recorded'
}

export interface ModelVerifyResult {
  /** True when every file is present and matches its checksum. */
  intact: boolean
  /** Files checked. */
  files: number
  /** Human-readable problems (missing / changed files). */
  problems: string[]
}
