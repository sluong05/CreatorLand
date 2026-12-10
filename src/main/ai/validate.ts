/** Validation of AI job requests coming from the renderer (never trust their shape). */
import type { AiJobSpec, SourceSpan } from '../../shared/ai'
import { isAllowed } from '../media/pathPolicy'
import { modelSpec } from './models'
import { isVoicePreset } from './voice'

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
        translate: s.translate === true
      }
    case 'cutout':
      if (s.subject !== undefined && s.subject !== 'people' && s.subject !== 'object') throw new Error('Unknown cutout subject')
      return {
        kind: 'cutout',
        span: validSpan(s.span),
        image: s.image === true,
        ...(s.subject === 'object' ? { subject: 'object' as const } : {}),
        ...(s.smoothing !== undefined ? { smoothing: num(s.smoothing, 0, 0.85) } : {})
      }
    case 'reframe':
      return { kind: 'reframe', span: validSpan(s.span), ...(s.samplesPerSecond ? { samplesPerSecond: num(s.samplesPerSecond, 1, 10) } : {}) }
    case 'tts':
      if (typeof s.text !== 'string') throw new Error('Invalid text')
      return { kind: 'tts', text: s.text, ...(typeof s.voice === 'string' ? { voice: s.voice } : {}), ...(s.rate !== undefined ? { rate: num(s.rate, 0.5, 2) } : {}) }
    case 'voice':
      if (!isVoicePreset(s.preset)) throw new Error('Unknown voice effect')
      return { kind: 'voice', span: validSpan(s.span), preset: s.preset }
    default:
      throw new Error('Unknown AI job')
  }
}

