/**
 * Diagnostic hooks used by tests/e2e/export.e2e.cjs (renderer-only, no
 * privileged access): renders a frame in the EDITOR window with the export
 * render path, so tests can compare it to the frames the export worker window
 * produced and FFmpeg encoded.
 */
import { defaultExportSettings } from '@shared/export'
import { editorStore } from '../../state/editor'
import { createExportRenderer } from '../preview/render/frameRenderer'
import { HDR_LUT_SIZE, lutProbePicture, sampleHlgLut } from './hdrLut'

function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

export function installExportTestHooks(): void {
  const hooks = {
    /** The HLG tone-map LUT the export worker samples (base64 size³×3 bytes), or null. */
    hlgLut() {
      const l = sampleHlgLut()
      return l ? toBase64(l) : null
    },
    /** The I420P10 picture it samples from (base64 little-endian 16-bit), for decode-path checks. */
    hlgProbePicture() {
      const pic = lutProbePicture(HDR_LUT_SIZE)
      return { width: pic.width, height: pic.height, data: toBase64(new Uint8Array(pic.data.buffer)) }
    },
    /** RGBA (base64) of time t rendered at `scale` × project size, plus its size. */
    async renderFrame(t: number, scale = 1, sequentialVideo = false) {
      const p = editorStore.getState().project
      // The reference is the paused preview: exact <video> seeks, unless the export's sequential decoder is asked for.
      const r = createExportRenderer(p, scale, { sequentialVideo })
      try {
        const img = await r.renderAt(p, t)
        return { width: img.width, height: img.height, rgba: toBase64(new Uint8Array(img.data.buffer)) }
      } finally {
        r.dispose()
      }
    },
    /**
     * Render each time (µs) with the export's sequential decoder and with exact
     * seeks (the paused preview), in order; returns the PSNR (dB) per frame and how many frames each path decoded which way.
     */
    async compareSequential(times: number[], scale = 1, probe: [number, number] = [0, 0]) {
      const p = editorStore.getState().project
      const seq = createExportRenderer(p, scale, { sequentialVideo: true })
      const ref = createExportRenderer(p, scale, { sequentialVideo: false })
      const diffs: number[] = []
      /** Red channel at (`probe`) in both renders, for frame-number test patterns. */
      const probes: [number, number][] = []
      try {
        for (const t of times) {
          const a = (await seq.renderAt(p, t)).data
          const b = (await ref.renderAt(p, t)).data
          // PSNR: the decoders upsample chroma slightly differently at hard colour edges,
          // but a wrong frame (or wrong colour matrix) drops it far below 35 dB.
          let se = 0
          for (let i = 0; i < a.length; i += 4) {
            for (let c = 0; c < 3; c++) {
              const d = a[i + c] - b[i + c]
              se += d * d
            }
          }
          const pi = (Math.round(probe[1] * scale) * Math.round(p.settings.width * scale) + Math.round(probe[0] * scale)) * 4
          probes.push([a[pi], b[pi]])
          const mse = se / ((a.length / 4) * 3)
          diffs.push(mse === 0 ? 99 : Math.round(10 * Math.log10((255 * 255) / mse) * 10) / 10)
        }
        return { diffs, probes, stats: { ...seq.renderer.stats } }
      } finally {
        seq.dispose()
        ref.dispose()
      }
    },
    project: () => editorStore.getState().project,
    /** Default settings for the current project over [start, end) µs. */
    defaults: (start: number, end: number) => defaultExportSettings(editorStore.getState().project, { start, end })
  }
  ;(window as unknown as { __clExport: typeof hooks }).__clExport = hooks
}
