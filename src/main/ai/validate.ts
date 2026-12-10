/** Validation of AI job requests coming from the renderer (never trust their shape). */
import type { AiJobSpec, SourceSpan } from '../../shared/ai'
import { isAllowed } from '../media/pathPolicy'
import { modelSpec } from './models'
import { isVoicePreset } from './voice'
import { NEURAL_VOICE_PREFIX, PHOTO3D_MOTIONS } from '../../shared/ai'
import { KOKORO_VOICES } from './kokoro'
import { sanitizeStrokes } from '../../core/ai/inpaintMask'
import { MAX_TRANSLATE_CHARS, MAX_TRANSLATE_CUES } from '../../core/ai/translate'

function num(v: unknown, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw new Error('Invalid number')
  return v
}

function validSpan(s: unknown): SourceSpan {
  const span = s as SourceSpan
  if (!span || typeof span.path !== 'string' || !isAllowed(span.path)) throw new Error('That media file has not been imported')
  return { path: span.path, start: Math.round(num(span.start, 0, 1e12)), duration: Math.round(num(span.duration, 0, 1e12)) }
}

export function validateSpec(raw: unknown): AiJobSpec {
  const s = raw as AiJobSpec
  switch (s?.kind) {
    case 'download':
      return { kind: 'download', modelId: modelSpec(s.modelId).id }
    case 'captions':
      return {
        kind: 'captions',
        modelId: modelSpec(s.modelId).id,
        span: validSpan(s.span),
        ...(typeof s.language === 'string' && /^[a-z]{2,3}$/.test(s.language) ? { language: s.language } : {}),
        translate: s.translate === true,
        ...(s.verbatim === true ? { verbatim: true } : {})
      }
    case 'cutout':
      if (s.subject !== undefined && s.subject !== 'people' && s.subject !== 'object') throw new Error('Unknown cutout subject')
      return {
        kind: 'cutout',
        span: validSpan(s.span),
        image: s.image === true,
        ...(s.subject === 'object' ? { subject: 'object' as const } : {}),
        ...(s.smoothing !== undefined ? { smoothing: num(s.smoothing, 0, 0.85) } : {}),
        ...(s.sourceSize === true ? { sourceSize: true } : {})
      }
    case 'reframe':
      return { kind: 'reframe', span: validSpan(s.span), ...(s.samplesPerSecond ? { samplesPerSecond: num(s.samplesPerSecond, 1, 10) } : {}) }
    case 'tts':
      if (typeof s.text !== 'string') throw new Error('Invalid text')
      if (typeof s.voice === 'string' && s.voice.startsWith(NEURAL_VOICE_PREFIX) && !KOKORO_VOICES.some((v) => `${NEURAL_VOICE_PREFIX}${v.id}` === s.voice)) throw new Error('Unknown voice')
      return { kind: 'tts', text: s.text, ...(typeof s.voice === 'string' ? { voice: s.voice } : {}), ...(s.rate !== undefined ? { rate: num(s.rate, 0.5, 2) } : {}) }
    case 'voice':
      if (!isVoicePreset(s.preset)) throw new Error('Unknown voice effect')
      return { kind: 'voice', span: validSpan(s.span), preset: s.preset }
    case 'translate': {
      if (modelSpec(s.modelId).purpose !== 'translate') throw new Error('Choose a translation model')
      if (!Array.isArray(s.texts) || s.texts.length === 0 || s.texts.length > MAX_TRANSLATE_CUES) throw new Error('Invalid captions to translate')
      if (!s.texts.every((t) => typeof t === 'string' && t.length <= MAX_TRANSLATE_CHARS)) throw new Error('A caption is too long to translate')
      return { kind: 'translate', modelId: modelSpec(s.modelId).id, texts: s.texts.slice() }
    }
    case 'upscale':
      if (s.factor !== 2 && s.factor !== 4) throw new Error('Pick 2× or 4×')
      return { kind: 'upscale', span: validSpan(s.span), image: s.image === true, factor: s.factor }
    case 'inpaint': {
      const strokes = sanitizeStrokes(s.strokes)
      if (!strokes.length) throw new Error('Paint over what you want to remove first')
      return { kind: 'inpaint', span: validSpan(s.span), image: s.image === true, strokes }
    }
    case 'photo3d':
      if (!PHOTO3D_MOTIONS.includes(s.motion)) throw new Error('Unknown camera motion')
      return { kind: 'photo3d', span: validSpan(s.span), seconds: num(s.seconds, 1, 20), motion: s.motion, ...(s.amount !== undefined ? { amount: num(s.amount, 0.25, 2) } : {}) }
    default:
      throw new Error('Unknown AI job')
  }
}

