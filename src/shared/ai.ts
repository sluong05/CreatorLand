/**
 * Shared types for the offline AI tools (auto captions, text-to-speech, voice
 * changer, background removal, auto reframe). See docs/ARCHITECTURE.md §5c.
 *
 * Everything runs locally. Models are OPTIONAL downloads the user starts from
 * the AI panel; nothing is downloaded at install or without a click, and jobs
 * never touch the network (the inference worker runs with remote loading off).
 */

export type AiModelId = 'whisper-tiny' | 'whisper-base' | 'whisper-small' | 'modnet'

export interface AiModelInfo {
  id: AiModelId
  /** What it is for, shown in the UI. */
  purpose: 'speech' | 'cutout'
  label: string
  description: string
  /** Approximate download size in MB (shown before downloading). */
  sizeMb: number
  license: string
  /** Hugging Face repository the files come from. */
  repo: string
  installed: boolean
  /** Bytes on disk when installed. */
  bytesOnDisk?: number
  /**
   * Installed from an older download that has no word timestamps (speech
   * models before word-by-word captions). Still works; word timing is estimated.
   */
  outdated?: boolean
}

export type AiJobKind = 'download' | 'captions' | 'cutout' | 'reframe' | 'tts' | 'voice'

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
  | { kind: 'captions'; modelId: AiModelId; span: SourceSpan; language?: string; translate?: boolean }
  | { kind: 'cutout'; span: SourceSpan; image?: boolean }
  | { kind: 'reframe'; span: SourceSpan; samplesPerSecond?: number }
  | { kind: 'tts'; text: string; voice?: string; rate?: number }
  | { kind: 'voice'; span: SourceSpan; preset: VoicePresetId }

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
  | { kind: 'cutout' | 'tts' | 'voice'; path: string }
  | { kind: 'reframe'; samples: ReframeSampleOut[]; width: number; height: number; method: 'person' | 'motion' }

export interface TtsVoice {
  name: string
  locale: string
  sample: string
}

export interface AiStatus {
  /** Text-to-speech uses the voices built into macOS (`say`). */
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
}
