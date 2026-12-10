/** Renderer-only diagnostics for the 2D audio e2e test (no privileged access). */
import { mixAudioOffline } from './audioEngine'
import { editorStore } from '../../state/editor'
import { playback } from '../preview/playback'
import { useAudioPrefs } from './audioPrefs'

/** Level (dBFS of a full-scale sine) of frequency `hz` in samples (Goertzel, Hann window). */
export function toneDb(d: Float32Array, sampleRate: number, hz: number): number {
  const n = d.length
  if (!n) return -200
  const w = (2 * Math.PI * hz) / sampleRate
  const coeff = 2 * Math.cos(w)
  let s1 = 0
  let s2 = 0
  for (let i = 0; i < n; i++) {
    const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / Math.max(1, n - 1))
    const s0 = d[i] * win + coeff * s1 - s2
    s2 = s1
    s1 = s0
  }
  const power = s1 * s1 + s2 * s2 - coeff * s1 * s2
  const amp = (2 * Math.sqrt(Math.max(0, power))) / (n * 0.5)
  return 20 * Math.log10(Math.max(amp, 1e-10))
}

const hooks = {
  /** Level of `hz` in the offline (export) mix over [from, to) µs, per channel (dB). */
  async mixToneDb(from: number, to: number, hz: number) {
    const buf = await mixAudioOffline(editorStore.getState().project, from, to)
    return [0, 1].map((c) => toneDb(buf.getChannelData(c), buf.sampleRate, hz))
  },
  /** Live master levels (also while scrubbing). */
  levels: () => playback.levels(),
  scrubOn: () => useAudioPrefs.getState().scrub,
  setScrub: (on: boolean) => useAudioPrefs.getState().set({ scrub: on }),
  setRecordOffset: (ms: number) => useAudioPrefs.getState().set({ recordOffsetMs: ms })
}
;(window as unknown as { __clAudio2: typeof hooks }).__clAudio2 = hooks
