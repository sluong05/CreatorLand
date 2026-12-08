/**
 * How this Chromium shows a file's HLG (HDR) footage on an SDR canvas, as a 3D
 * LUT (core/export/hlgProbe.ts). Main encodes the probe picture losslessly in
 * the footage's codec (`export.worker.hlgProbe`); here it is decoded with the
 * export's own sequential WebCodecs decoder (hardware on a Mac, like iPhone
 * HEVC footage) and drawn on a 2D canvas exactly like a frame of the footage.
 * The tone mapping (and anything the decoder path does to colour) is then read
 * back per code value. tests/e2e/gpuexport.e2e.cjs checks fast exports against
 * the frame-by-frame export.
 */
import { lutFromProbe, probeChromaSmooth } from '@core/export/hlgProbe'
import { SequentialVideoSource } from '../preview/render/sequentialVideo'

export async function sampleHlgLutFromFile(url: string): Promise<{ data: Uint8Array; smoothChroma: boolean } | null> {
  const src = await SequentialVideoSource.open(url)
  if (!src) return null
  try {
    const frame = await src.frameAt(0)
    const w = frame.displayWidth
    const h = frame.displayHeight
    const canvas = new OffscreenCanvas(w, h)
    const c = canvas.getContext('2d', { willReadFrequently: true })
    if (!c) return null
    c.drawImage(frame, 0, 0, w, h)
    const rgba = c.getImageData(0, 0, w, h).data
    const data = lutFromProbe(rgba, w)
    return data ? { data, smoothChroma: probeChromaSmooth(rgba, w) } : null
  } catch (err) {
    console.warn('[export] could not sample HLG tone mapping:', err)
    return null
  } finally {
    src.close()
  }
}
