/**
 * Which encoders the bundled FFmpeg offers, and which hardware encoders
 * actually work on this machine (VideoToolbox on Apple Silicon). A hardware
 * encoder is only offered after a tiny test encode succeeds, so a Mac without
 * the encoder (or an FFmpeg build without VideoToolbox) falls back to software
 * before the export starts instead of failing midway.
 */
import type { ExportCapabilities } from '../../shared/export'
import { runTool } from '../services/ffmpeg'

const HW_CANDIDATES = ['h264_videotoolbox', 'hevc_videotoolbox', 'prores_videotoolbox']

/** Parse `ffmpeg -encoders` output into encoder names. */
export function parseEncoders(out: string): string[] {
  const names: string[] = []
  let started = false
  for (const line of out.split('\n')) {
    if (/^\s*-{3,}/.test(line)) {
      started = true
      continue
    }
    if (!started) continue
    const m = /^\s*[VAS][.A-Z]{5}\s+(\S+)/.exec(line)
    if (m) names.push(m[1])
  }
  return names
}

async function hardwareWorks(encoder: string): Promise<boolean> {
  try {
    await runTool(
      'ffmpeg',
      ['-hide_banner', '-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=256x256:r=30:d=0.2', '-c:v', encoder, ...(encoder === 'prores_videotoolbox' ? [] : ['-allow_sw', '0']), '-f', 'null', '-'],
      { timeoutMs: 15_000 }
    )
    return true
  } catch {
    return false
  }
}

let cached: Promise<ExportCapabilities> | null = null

export function exportCapabilities(): Promise<ExportCapabilities> {
  if (!cached) {
    cached = (async () => {
      let encoders: string[] = []
      try {
        encoders = parseEncoders(await runTool('ffmpeg', ['-hide_banner', '-encoders'], { timeoutMs: 15_000 }))
      } catch {
        encoders = []
      }
      const hardware: string[] = []
      if (process.platform === 'darwin' || process.env.CREATORLAND_TEST_HW) {
        for (const enc of HW_CANDIDATES) if (encoders.includes(enc) && (await hardwareWorks(enc))) hardware.push(enc)
      }
      return { platform: process.platform, arch: process.arch, encoders, hardware }
    })()
  }
  return cached
}
