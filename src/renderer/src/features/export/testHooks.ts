/**
 * Diagnostic hooks used by tests/e2e/export.e2e.cjs (renderer-only, no
 * privileged access): renders a frame in the EDITOR window with the export
 * render path, so tests can compare it to the frames the export worker window
 * produced and FFmpeg encoded.
 */
import { defaultExportSettings } from '@shared/export'
import { editorStore } from '../../state/editor'
import { createExportRenderer } from '../preview/render/frameRenderer'

function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

export function installExportTestHooks(): void {
  const hooks = {
    /** RGBA (base64) of time t rendered at `scale` × project size, plus its size. */
    async renderFrame(t: number, scale = 1) {
      const p = editorStore.getState().project
      const r = createExportRenderer(p, scale)
      try {
        const img = await r.renderAt(p, t)
        return { width: img.width, height: img.height, rgba: toBase64(new Uint8Array(img.data.buffer)) }
      } finally {
        r.dispose()
      }
    },
    project: () => editorStore.getState().project,
    /** Default settings for the current project over [start, end) µs. */
    defaults: (start: number, end: number) => defaultExportSettings(editorStore.getState().project, { start, end })
  }
  ;(window as unknown as { __clExport: typeof hooks }).__clExport = hooks
}
