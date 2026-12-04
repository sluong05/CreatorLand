/** Stereo peak/RMS level meter for the master output, fed by the playback engine's analysers. */
import { useEffect, useRef } from 'react'
import { playback } from './playback'

const W = 56
const H = 14

function toMeter(lin: number): number {
  // -60 dBFS .. 0 dBFS -> 0..1
  const db = 20 * Math.log10(Math.max(lin, 1e-6))
  return Math.max(0, Math.min(1, (db + 60) / 60))
}

export function AudioMeter() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current?.getContext('2d')
    if (!c) return
    const held = [0, 0]
    let raf = 0
    const draw = () => {
      const lv = playback.levels()
      const dpr = window.devicePixelRatio || 1
      c.setTransform(dpr, 0, 0, dpr, 0, 0)
      c.clearRect(0, 0, W, H)
      for (let ch = 0; ch < 2; ch++) {
        const y = ch * 7 + 1
        c.fillStyle = '#24262b'
        c.fillRect(0, y, W, 5)
        if (!lv) {
          held[ch] = 0
          continue
        }
        const rms = toMeter(lv.rms[ch])
        const peak = toMeter(lv.peak[ch])
        held[ch] = Math.max(peak, held[ch] - 0.01)
        const grad = c.createLinearGradient(0, 0, W, 0)
        grad.addColorStop(0, '#22d3c5')
        grad.addColorStop(0.75, '#a3e635')
        grad.addColorStop(0.9, '#f5a524')
        grad.addColorStop(1, '#f05252')
        c.fillStyle = grad
        c.fillRect(0, y, W * rms, 5)
        c.fillStyle = held[ch] > 0.99 ? '#f05252' : '#f2f3f5'
        c.fillRect(Math.min(W - 1, W * held[ch]), y, 1.5, 5)
      }
      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [])
  const dpr = window.devicePixelRatio || 1
  return <canvas ref={ref} className="audio-meter" width={W * dpr} height={H * dpr} style={{ width: W, height: H }} data-tooltip="Master level (L/R)" aria-label="Audio level meter" />
}
