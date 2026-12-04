/**
 * Deterministic stand-in engines for end-to-end tests of the AI pipeline
 * (worker process, IPC, UI, applying results) where the real models can't be
 * downloaded. Enabled only in unpackaged dev/test runs with
 * CREATORLAND_AI_FAKE_ENGINES=1 (see ipc.ts). "Speech" is reported wherever
 * the audio is loud; the "person" is every strongly red pixel.
 */
import type { Engines } from './engine'
import { markInstalled } from './models'

export function fakeEngines(): Engines {
  return {
    async speech() {
      return {
        async transcribe(pcm) {
          const segments: { text: string; start: number; end: number }[] = []
          const win = 1600 // 0.1 s
          let startAt = -1
          for (let i = 0; i <= pcm.length; i += win) {
            let e = 0
            for (let j = i; j < Math.min(pcm.length, i + win); j++) e = Math.max(e, Math.abs(pcm[j]))
            const loud = i < pcm.length && e > 0.05
            if (loud && startAt < 0) startAt = i
            if (!loud && startAt >= 0) {
              segments.push({ text: ` Test caption ${segments.length + 1}.`, start: startAt / 16000, end: i / 16000 })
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
    async download(id, onProgress) {
      for (let i = 1; i <= 4; i++) {
        await new Promise((r) => setTimeout(r, 50))
        onProgress(i / 4, 'Downloading model.onnx (test)')
      }
      await markInstalled(id)
    }
  }
}
