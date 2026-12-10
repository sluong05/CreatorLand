/**
 * Deterministic stand-in engines for end-to-end tests of the AI pipeline
 * (worker process, IPC, UI, applying results) where the real models can't be
 * downloaded. Enabled only in unpackaged dev/test runs with
 * CREATORLAND_AI_FAKE_ENGINES=1 (see ipc.ts). "Speech" is reported wherever
 * the audio is loud; the "person" is every strongly red pixel.
 */
import type { CaptionSegment } from '../../shared/ai'
import type { Engines } from './engine'
import { markInstalled } from './models'
import { erbWidths } from '../../core/audio/deepFilter'

export function fakeEngines(): Engines {
  return {
    async speech() {
      return {
        async transcribe(pcm, opts) {
          const segments: CaptionSegment[] = []
          const win = 1600 // 0.1 s
          let startAt = -1
          for (let i = 0; i <= pcm.length; i += win) {
            let e = 0
            for (let j = i; j < Math.min(pcm.length, i + win); j++) e = Math.max(e, Math.abs(pcm[j]))
            const loud = i < pcm.length && e > 0.05
            if (loud && startAt < 0) startAt = i
            if (!loud && startAt >= 0) {
              const start = startAt / 16000
              const end = i / 16000
              const n = segments.length + 1
              // Verbatim (keep fillers): a hesitation leads each phrase, as a real verbatim transcript would show it.
              const parts = opts.verbatim ? ['Um,', 'test', 'caption', `${n}.`] : ['Test', 'caption', `${n}.`]
              const seg: CaptionSegment = { text: ` ${parts.join(' ')}`, start, end }
              // Word times: the words share the loud stretch equally.
              if (opts.words) seg.words = parts.map((text, k) => ({ text: ` ${text}`, start: start + ((end - start) * k) / parts.length, end: start + ((end - start) * (k + 1)) / parts.length }))
              segments.push(seg)
              startAt = -1
            }
          }
          return { segments, language: 'en' }
        }
      }
    },
    async matting() {
      return {
        async matte(rgba, w, h) {
          const out = new Uint8Array(w * h)
          for (let i = 0; i < w * h; i++) out[i] = rgba[i * 4] > 150 && rgba[i * 4 + 1] < 110 && rgba[i * 4 + 2] < 110 ? 255 : 0
          return out
        }
      }
    },
    async objectMatting() {
      // Stand-in "any object": every pixel clearly different from the top-left corner colour.
      return {
        async matte(rgba, w, h) {
          const out = new Uint8Array(w * h)
          const [r, g, b] = [rgba[0], rgba[1], rgba[2]]
          for (let i = 0; i < w * h; i++) out[i] = Math.abs(rgba[i * 4] - r) + Math.abs(rgba[i * 4 + 1] - g) + Math.abs(rgba[i * 4 + 2] - b) > 90 ? 255 : 0
          return out
        }
      }
    },
    async enhancer() {
      // Stand-in "network": an ERB-band gate (bands less than 6 dB over their running mean,
      // i.e. steady noise, are muted) with a pass-through deep filter, run through the real DSP path.
      return async (featErb, _featSpec, frames) => {
        const mask = new Float32Array(frames * 32)
        for (let i = 0; i < mask.length; i++) mask[i] = featErb[i] * 40 > 6 ? 1 : 0
        const band: number[] = []
        erbWidths().forEach((w, b) => band.push(...new Array<number>(w).fill(b)))
        const coefs = new Float32Array(frames * 96 * 10)
        for (let t = 0; t < frames; t++) for (let f = 0; f < 96; f++) coefs[(t * 96 + f) * 10 + 4] = mask[t * 32 + band[f]] // tap at frame t
        return { mask, coefs }
      }
    },
    async kokoro() {
      // Test stand-in: a 0.25 s tone per word with 0.1 s gaps (never offered outside tests).
      return {
        async speak(text) {
          const words = text.split(/\s+/).filter(Boolean).length
          const rate = 24000
          const out = new Float32Array(Math.max(1, words) * Math.round(rate * 0.35))
          for (let w = 0; w < words; w++) for (let i = 0; i < rate * 0.25; i++) out[w * Math.round(rate * 0.35) + i] = 0.3 * Math.sin((2 * Math.PI * 220 * i) / rate)
          return out
        }
      }
    },
    async separator() {
      // Stand-in "networks": the voice is everything between 250 Hz and 4 kHz, the music the rest
      // (bins of 44100 / 4096 Hz). Runs through the real STFT / mask / inverse STFT path.
      return async (mag) => {
        const vocals = new Float32Array(mag.length)
        const accompaniment = new Float32Array(mag.length)
        const lo = Math.round(250 / (44100 / 4096))
        const hi = Math.round(4000 / (44100 / 4096))
        for (let i = 0; i < mag.length; i++) {
          const f = i % 1024
          if (f >= lo && f < hi) vocals[i] = mag[i]
          else accompaniment[i] = mag[i]
        }
        return { vocals, accompaniment }
      }
    },
    async translator(id) {
      // Test stand-in: tags each text with the target language (never offered outside tests).
      const to = id.split('-').pop()
      return { translate: async (texts) => texts.map((t) => `[${to}] ${t}`) }
    },
    async download(id, onProgress) {
      for (let i = 1; i <= 4; i++) {
        await new Promise((r) => setTimeout(r, 50))
        onProgress(i / 4, 'Downloading model.onnx (test)')
      }
      await markInstalled(id)
    }
  }
}
