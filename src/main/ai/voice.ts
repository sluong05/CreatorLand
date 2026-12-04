/**
 * Voice changer: renders a clip's audio through an FFmpeg filter preset into a
 * new FLAC file (the original is never touched). Pitch shifting uses
 * asetrate + atempo, available in every FFmpeg build.
 */
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { VOICE_PRESETS, type SourceSpan, type VoicePresetId } from '../../shared/ai'
import { produceAtomically } from '../media/cache'
import { timedAudioFilter } from '../media/audioTiming'
import { spawnFfmpeg } from '../services/ffmpeg'
import { CancelledError, generatedDir } from './streams'
import { generatedName } from './tasks'

const RATE = 48000

/** Pitch shift by `semitones` keeping duration: resample to change pitch, then re-time with atempo (0.5..2 per stage). */
export function pitchFilter(semitones: number): string {
  if (!semitones) return 'anull'
  const r = Math.pow(2, semitones / 12)
  const tempo: number[] = []
  let t = 1 / r
  while (t < 0.5) {
    tempo.push(0.5)
    t /= 0.5
  }
  while (t > 2) {
    tempo.push(2)
    t /= 2
  }
  tempo.push(t)
  return [`asetrate=${Math.round(RATE * r)}`, `aresample=${RATE}`, ...tempo.map((x) => `atempo=${x.toFixed(6)}`)].join(',')
}

export function voiceFilter(preset: VoicePresetId): string {
  const chain = ((): string[] => {
    switch (preset) {
      case 'chipmunk':
        return [pitchFilter(7), 'highpass=f=120']
      case 'deep':
        return [pitchFilter(-5), 'bass=g=3']
      case 'monster':
        return [pitchFilter(-9), 'bass=g=5', 'aecho=0.8:0.6:40:0.3', 'acrusher=bits=10:mix=0.15']
      case 'robot':
        // Zero the phase of every FFT bin: the classic flat "robot" voice.
        return ["afftfilt=real='hypot(re,im)':imag='0':win_size=512:overlap=0.75", 'aecho=0.8:0.5:12:0.4']
      case 'alien':
        return [pitchFilter(3), 'vibrato=f=7:d=0.35', 'aphaser=type=t:speed=0.6']
      case 'echo':
        return ['aecho=0.8:0.85:150|300:0.4|0.22']
      case 'hall':
        return ['aecho=0.8:0.88:60|120|240|480|780:0.3|0.25|0.2|0.15|0.1']
      case 'telephone':
        return ['highpass=f=300', 'lowpass=f=3400', 'acompressor=threshold=0.1:ratio=4', 'volume=1.6']
      case 'megaphone':
        return ['highpass=f=500', 'lowpass=f=3800', 'acrusher=bits=8:mix=0.25', 'volume=2.2']
      case 'whisper':
        // Randomize the phase of each bin: keeps the words, removes the pitch.
        return ["afftfilt=real='hypot(re,im)*cos((random(0)*2-1)*2*3.14)':imag='hypot(re,im)*sin((random(1)*2-1)*2*3.14)':win_size=128:overlap=0.8", 'volume=1.5']
      case 'vibrato':
        return ['vibrato=f=5:d=0.6', 'tremolo=f=4:d=0.3']
    }
  })()
  // apad + the output -t keep the result exactly as long as the source span (echoes don't run over).
  return [`aresample=${RATE}`, ...chain, 'alimiter=limit=0.95:level=disabled', 'apad'].join(',')
}

export function isVoicePreset(v: unknown): v is VoicePresetId {
  return VOICE_PRESETS.some((p) => p.id === v)
}

export async function renderVoice(span: SourceSpan, preset: VoicePresetId, signal?: AbortSignal, onProgress?: (f: number) => void): Promise<string> {
  if (!(span.duration > 0)) throw new Error('The clip has no length')
  const st = await stat(span.path)
  const out = join(generatedDir('Voice'), generatedName(span.path, preset, [st.size, st.mtimeMs, span.start, span.duration], 'flac'))
  return produceAtomically(out, async (tmp) => {
    const args = ['-v', 'error', '-y', '-nostdin', '-progress', 'pipe:1']
    if (span.start > 0) args.push('-ss', (span.start / 1e6).toFixed(6))
    if (span.duration > 0) args.push('-t', (span.duration / 1e6).toFixed(6))
    args.push('-i', span.path, '-map', '0:a:0', '-vn', ...timedAudioFilter(voiceFilter(preset)), '-ac', '2', '-ar', String(RATE), '-c:a', 'flac', '-t', (span.duration / 1e6).toFixed(6), tmp)
    const proc = spawnFfmpeg(args)
    let stderr = ''
    proc.stderr!.on('data', (c: Buffer) => (stderr = (stderr + c.toString()).slice(-3000)))
    proc.stdout!.on('data', (c: Buffer) => {
      const m = [...c.toString().matchAll(/out_time_us=(\d+)/g)].pop()
      if (m && span.duration > 0) onProgress?.(Math.min(0.99, Number(m[1]) / span.duration))
    })
    const kill = () => proc.kill('SIGKILL')
    signal?.addEventListener('abort', kill, { once: true })
    const code: number = await new Promise((resolve, reject) => {
      proc.on('error', reject)
      proc.on('close', (c) => resolve(c ?? 1))
    })
    signal?.removeEventListener('abort', kill)
    if (signal?.aborted) throw new CancelledError()
    if (code !== 0) throw new Error(stderr.trim().split('\n').pop() || 'Voice effect failed')
  })
}

