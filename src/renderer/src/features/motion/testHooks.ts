/** Renderer-only diagnostics for the motion e2e test (no privileged access). */
import { mixAudioOffline } from '../audio/audioEngine'
import { editorStore } from '../../state/editor'

const hooks = {
  /** Dominant frequency (zero-crossing rate, Hz) and RMS of the offline (export) mix over [from, to) µs, left channel. */
  async mixTone(from: number, to: number) {
    const buf = await mixAudioOffline(editorStore.getState().project, from, to)
    const d = buf.getChannelData(0)
    let zc = 0
    let s = 0
    for (let i = 1; i < d.length; i++) {
      if (d[i - 1] < 0 && d[i] >= 0) zc++
      s += d[i] * d[i]
    }
    return { hz: zc / buf.duration, rms: Math.sqrt(s / Math.max(1, d.length)) }
  }
}
;(window as unknown as { __clMotion: typeof hooks }).__clMotion = hooks
