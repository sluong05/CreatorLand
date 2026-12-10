/**
 * The export worker: runs in a hidden window main opens per job
 * (`index.html#export-worker=<jobId>`). It renders frames with the SAME
 * FrameRenderer / compositor / text code as the preview (`createExportRenderer`
 * → `renderExact`, which awaits exact video seeks) and mixes audio with the
 * preview's own offline mixer (`mixAudioOffline`), then streams both to main,
 * which encodes with FFmpeg. See docs/ARCHITECTURE.md §5.2.
 *
 * Speed: video is decoded sequentially with WebCodecs (each source frame once,
 * see preview/render/sequentialVideo.ts) and up to FRAMES_IN_FLIGHT frames are
 * on their way to FFmpeg while the next one renders.
 */
import { loadBundledFonts } from '../text/bundledFonts'
import { registerUserFonts } from '../text/userFonts'
import { assetIdentity } from '../renderCache/assetIdentity'
import { sampleHlgLutFromFile } from './hdrLut'
import { HLG_LUT_SIZE } from '@core/export/hlgProbe'
import { mediaUrlFor } from '../preview/render/mediaSource'
import type { Project } from '@core/model/types'
import { AUDIO_CHUNK_US, frameOffsetUs, MIX_SAMPLE_RATE, type ExportWorkerInit } from '@shared/export'
import { api } from '../../platform/api'
import { mixAudioOffline } from '../audio/audioEngine'
import { createExportRenderer, FrameRenderer } from '../preview/render/frameRenderer'
import { isDirectBlur, planDirect, renderedFrames, type BlurStage, type DirectPlan } from '@core/export/directPlan'
import type { ResolvedFrame, VisualLayer } from '@core/composition/resolve'
import { gpuExportEnabled, runGpuExport } from './gpuEncode'
import { frameCost, HEAVY_COST, segmentFrameCount, segmentKeyInput, sha256Hex } from '@core/render/renderCache'
import { getSharedProcessor } from '../preview/render/compositor'

/** Frames sent to main but not yet accepted by FFmpeg while the next frame renders. */
const FRAMES_IN_FLIGHT = 3

/** localStorage switch to export with exact seeks instead of sequential decoding (diagnostics, A/B tests). */
export const SEQUENTIAL_OFF_KEY = 'creatorland.export.sequentialOff'

function sequentialEnabled(): boolean {
  try {
    return localStorage.getItem(SEQUENTIAL_OFF_KEY) !== '1'
  } catch {
    return true
  }
}

/** localStorage switch to never use the direct (FFmpeg-native) render (diagnostics, A/B tests). */
export const DIRECT_OFF_KEY = 'creatorland.export.directOff'

function directEnabled(): boolean {
  try {
    return localStorage.getItem(DIRECT_OFF_KEY) !== '1'
  } catch {
    return true
  }
}

const yieldToLoop = () => new Promise<void>((r) => setTimeout(r, 0))

/** EX-029: windows of the current export taken from the render cache instead of rendered. */
const reusedWindows = { windows: 0, frames: 0 }

/**
 * What else decides the pixels of a rendered window besides its content: app and FFmpeg
 * build (FFV1 storage), pixel processor (GPU / CPU) and the decode path.
 */
async function renderVersion(sequential: boolean): Promise<string> {
  const info = await api.app.getInfo().catch(() => null)
  return [info?.version ?? '?', info?.ffmpegVersion ?? '?', getSharedProcessor().kind, sequential ? 'seq' : 'seek'].join('|')
}

/**
 * Render the windows of a direct plan that FFmpeg can't draw alone
 * (transitions, picture-in-picture, effects) with the export renderer, exactly
 * as the frame-by-frame export would, and hand them to main window by window.
 */
async function renderWindows(init: ExportWorkerInit, project: Project, dp: DirectPlan): Promise<'ok' | 'cancelled' | { fallback: string }> {
  const w = api.export.worker
  const { plan } = init
  const total = renderedFrames(dp)
  const seqOn = sequentialEnabled()
  const r = createExportRenderer(project, plan.renderScale, { sequentialVideo: seqOn })
  const version = await renderVersion(seqOn)
  const assets = await assetIdentity(project)
  try {
    let index = 0
    for (const s of dp.segments) {
      if (s.kind !== 'render') continue
      const size = { width: r.canvas.width, height: r.canvas.height }
      // EX-029: a window with exactly this content was rendered by an earlier export → reuse its file.
      const frames: ResolvedFrame[] = []
      for (let i = s.startFrame; i < s.startFrame + s.frames; i++) frames.push(r.renderer.resolve(project, plan.start + frameOffsetUs(i, plan.fps)))
      const key = await sha256Hex(segmentKeyInput(project, frames, { purpose: 'export', ...size, fps: plan.fps, version, ...(assets ? { assets } : {}) }))
      const reuse = await w.renderReuse(init.jobId, index, s.frames, total, size, key)
      if (reuse === false) return 'cancelled'
      if (reuse === 'reused') {
        index++
        reusedWindows.frames += s.frames
        reusedWindows.windows++
        continue
      }
      if (!(await w.renderBegin(init.jobId, index++, s.frames, total, size, key))) return 'cancelled'
      const inFlight: Promise<boolean>[] = []
      for (let i = s.startFrame; i < s.startFrame + s.frames; i++) {
        const px = await r.renderAt(project, plan.start + frameOffsetUs(i, plan.fps))
        const sent = w.renderFrame(init.jobId, new Uint8Array(px.data.buffer, px.data.byteOffset, px.data.byteLength))
        sent.catch(() => undefined)
        inFlight.push(sent)
        if (inFlight.length >= FRAMES_IN_FLIGHT && !(await inFlight.shift()!)) return 'cancelled'
      }
      for (const p of inFlight) if (!(await p)) return 'cancelled'
      const end = await w.renderEnd(init.jobId)
      if (end !== 'ok') return end
    }
    return 'ok'
  } finally {
    r.dispose()
  }
}

/**
 * Try the direct render (core/export/directPlan.ts, main/export/direct.ts):
 * FFmpeg decodes, cuts and encodes the footage itself; only the distinct
 * states of the titles / images above it are drawn here (once each) and sent
 * as PNGs, and windows FFmpeg can't draw (transitions, ...) are rendered here
 * frame by frame and spliced in. Returns 'done' / 'cancelled', or the reason
 * it can't be used.
 */
async function tryDirect(init: ExportWorkerInit, project: Project): Promise<'done' | 'cancelled' | { fallback: string }> {
  const w = api.export.worker
  const { plan } = init
  const r = new FrameRenderer({ purpose: 'export' })
  try {
    const timeAt = (i: number) => plan.start + frameOffsetUs(i, plan.fps)
    // Resolves every output frame once (a few seconds for an hour of 60 fps video).
    await yieldToLoop()
    const planned = planDirect(plan.frames, (i) => r.resolve(project, timeAt(i)), timeAt)
    if (!planned.ok) return { fallback: planned.reason }
    const dp: DirectPlan = planned.plan
    const width = Math.round(project.settings.width * plan.renderScale)
    const height = Math.round(project.settings.height * plan.renderScale)
    // One PNG per distinct overlay state (+ a blank one for stretches with nothing on top).
    const imageOf = new Map<string, number>()
    const overlays: { frames: number; image: number }[] = []
    let note = 'Fast export: footage cut and encoded by FFmpeg.'
    const rendered = renderedFrames(dp)
    reusedWindows.windows = reusedWindows.frames = 0
    if (rendered) {
      const res = await renderWindows(init, project, dp)
      if (res !== 'ok') return res
    }
    const windows = dp.segments.filter((s) => s.kind === 'render').length
    const reusedNote = reusedWindows.windows ? ` ${reusedWindows.windows} of them (${reusedWindows.frames} frames) reused from the render cache.` : ''
    const windowNote = rendered ? ` ${windows} transition/effect window${windows === 1 ? '' : 's'} (${rendered} frame${rendered === 1 ? '' : 's'}) rendered by the app.${reusedNote}` : ''
    const anyOverlay = dp.overlays.some((g) => g.renderFrame != null)
    if (anyOverlay) {
      const canvas = new OffscreenCanvas(width, height)
      const c = canvas.getContext('2d', { alpha: true }) as unknown as CanvasRenderingContext2D
      let next = 0
      for (const g of dp.overlays) {
        let idx = imageOf.get(g.key)
        if (idx == null) {
          idx = next++
          imageOf.set(g.key, idx)
          c.setTransform(1, 0, 0, 1, 0, 0)
          c.clearRect(0, 0, width, height)
          if (g.renderFrame != null) {
            const f = r.resolve(project, timeAt(g.renderFrame))
            const base = f.layers[0]?.type === 'video' ? 1 : 0
            // Blur regions right above the footage are FFmpeg's (below); the rest is the overlay.
            let rest = f.layers.slice(base)
            if (base) while (rest.length && isDirectBlur(rest[0], f)) rest = rest.slice(1)
            await r.drawOverlay(c, project, f, rest, plan.renderScale)
          }
          const blob = await canvas.convertToBlob({ type: 'image/png' })
          if (!(await w.overlay(init.jobId, idx, new Uint8Array(await blob.arrayBuffer())))) return 'cancelled'
        }
        overlays.push({ frames: g.frames, image: idx })
      }
      note = `Fast export: footage cut and encoded by FFmpeg, ${imageOf.size} title/overlay image${imageOf.size === 1 ? '' : 's'} drawn once each.`
    }
    note += windowNote
    // Blur regions (e.g. over a burned-in scoreboard): FFmpeg blurs them; the app draws each mask once.
    let blurStates: { stages: BlurStage[] }[] | undefined
    let blurs: { frames: number; state: number }[] | undefined
    if (dp.blurs?.length) {
      const stateOf = new Map<string, number>()
      blurStates = []
      blurs = []
      let nextImage = imageOf.size
      for (const g of dp.blurs) {
        let state = -1
        if (g.renderFrame != null) {
          const known = stateOf.get(g.key)
          if (known != null) state = known
          else {
            const f = r.resolve(project, timeAt(g.renderFrame))
            const stages: BlurStage[] = []
            for (const L of f.layers.slice(1)) {
              if (!isDirectBlur(L, f)) break
              const st = await blurStage(r, project, f, L, plan.renderScale, width, height)
              if (!st) continue
              const idx = nextImage++
              if (!(await w.overlay(init.jobId, idx, st.png))) return 'cancelled'
              stages.push({ ...st.stage, image: idx })
            }
            state = blurStates.length
            blurStates.push({ stages })
            stateOf.set(g.key, state)
          }
        }
        blurs.push({ frames: g.frames, state })
      }
      const n = blurStates.reduce((k, s) => k + s.stages.length, 0)
      if (n) note += ` ${n} blur region${n === 1 ? '' : 's'} blurred by FFmpeg.`
    }
    // HLG footage: how Chromium tone-maps it through its own decoder, so FFmpeg can match the preview.
    const hdrLuts: { size: number; data: Uint8Array; smoothChroma?: boolean }[] = []
    const hdrLutOf: Record<string, number> = {}
    const lutOfProbe = new Map<string, number>()
    for (const mediaId of new Set(dp.segments.flatMap((s) => (s.kind === 'video' ? [s.mediaId] : [])))) {
      const probe = await w.hlgProbe(init.jobId, mediaId)
      if (!probe) continue
      let li = lutOfProbe.get(probe)
      if (li == null) {
        const lut = await sampleHlgLutFromFile(mediaUrlFor(probe))
        if (!lut) continue
        li = hdrLuts.push({ size: HLG_LUT_SIZE, ...lut }) - 1
        lutOfProbe.set(probe, li)
      }
      hdrLutOf[mediaId] = li
    }
    return await w.direct(init.jobId, { width, height, fps: plan.fps, segments: dp.segments, overlays, note, hdrLuts, hdrLutOf, blurStates, blurs })
  } finally {
    r.dispose()
  }
}

/**
 * One blur region for FFmpeg: its strength, the crop it can affect and its mask.
 * The mask comes from the compositor itself (drawAdjustmentLayer): the layer is
 * drawn without its blur but turned black over white, so 255 − red = mask
 * coverage × opacity, feather, invert and every shape included.
 */
async function blurStage(
  r: FrameRenderer,
  project: Project,
  f: ResolvedFrame,
  L: VisualLayer,
  scale: number,
  width: number,
  height: number
): Promise<{ stage: Omit<BlurStage, 'image'>; png: Uint8Array } | null> {
  const sigma = (L.effects[0]?.params.radius ?? 0) * height
  if (!(sigma > 0.05)) return null
  const canvas = new OffscreenCanvas(width, height)
  const c = canvas.getContext('2d', { willReadFrequently: true }) as unknown as CanvasRenderingContext2D
  const maskOnly: VisualLayer = { ...L, effects: [], adjustments: { ...L.adjustments, brightness: -4 } }
  await r.drawOverlay(c, project, { ...f, background: { type: 'color', color: '#ffffff' } }, [maskOnly], scale, false)
  const px = c.getImageData(0, 0, width, height).data
  let x0 = width
  let y0 = height
  let x1 = -1
  let y1 = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (px[(y * width + x) * 4] < 255) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
    }
  }
  if (x1 < 0) return null
  // The blur inside the mask reads the picture ~3σ around it; crops must be even for 4:2:0.
  const pad = Math.ceil(3 * sigma) + 2
  const x = Math.max(0, (x0 - pad) & ~1)
  const y = Math.max(0, (y0 - pad) & ~1)
  const w = Math.min(width - x, (x1 + pad + 2 - x) & ~1) & ~1
  const h = Math.min(height - y, (y1 + pad + 2 - y) & ~1) & ~1
  if (w < 2 || h < 2) return null
  const out = new OffscreenCanvas(w, h)
  const oc = out.getContext('2d') as unknown as CanvasRenderingContext2D
  const img = oc.createImageData(w, h)
  for (let yy = 0; yy < h; yy++) {
    for (let xx = 0; xx < w; xx++) {
      const o = (yy * w + xx) * 4
      img.data[o] = img.data[o + 1] = img.data[o + 2] = 255
      img.data[o + 3] = 255 - px[((y + yy) * width + x + xx) * 4]
    }
  }
  oc.putImageData(img, 0, 0)
  const blob = await out.convertToBlob({ type: 'image/png' })
  return { stage: { x, y, w, h, sigma }, png: new Uint8Array(await blob.arrayBuffer()) }
}

export function exportWorkerJobId(hash = location.hash): string | null {
  const m = /^#export-worker=([0-9a-f-]{36})$/.exec(hash)
  return m ? m[1] : null
}

/** Interleave a stereo AudioBuffer into float32 frames, padded/truncated to `frames`. */
export function interleave(buf: AudioBuffer, frames: number): Float32Array {
  const out = new Float32Array(frames * 2)
  const l = buf.getChannelData(0)
  const r = buf.numberOfChannels > 1 ? buf.getChannelData(1) : l
  const n = Math.min(frames, buf.length)
  for (let i = 0; i < n; i++) {
    out[2 * i] = l[i]
    out[2 * i + 1] = r[i]
  }
  return out
}

async function mixAudio(init: ExportWorkerInit, project: Project): Promise<boolean> {
  const w = api.export.worker
  const chunkFrames = (AUDIO_CHUNK_US * MIX_SAMPLE_RATE) / 1e6
  for (let done = 0; done < init.plan.audioFrames; done += chunkFrames) {
    const frames = Math.min(chunkFrames, init.plan.audioFrames - done)
    const from = init.plan.start + (done / chunkFrames) * AUDIO_CHUNK_US
    const to = from + Math.ceil((frames * 1e6) / MIX_SAMPLE_RATE)
    const buf = await mixAudioOffline(project, from, to)
    const data = interleave(buf, frames)
    if (!(await w.audio(init.jobId, new Uint8Array(data.buffer)))) return false
  }
  return true
}

export async function runExportWorker(jobId: string): Promise<void> {
  const w = api.export.worker
  try {
    const init = await w.init(jobId)
    if (!init) return
    const project = init.project as Project
    // Text is measured/drawn with the same fonts as the preview; wait until they're loaded.
    await loadBundledFonts()
    await registerUserFonts()
    await document.fonts?.ready
    if (init.plan.hasAudio && !(await mixAudio(init, project))) return
    if (!init.plan.hasVideo) {
      await w.begin(jobId, null)
      await w.finish(jobId)
      return
    }
    // PNG / JPG exports stay RGB copies of the render; GIF needs every frame for its palette;
    // transparent (alpha) exports need the renderer's alpha channel.
    const framesOnly = init.settings.format === 'png' || init.settings.format === 'jpg' || init.settings.format === 'gif' || !!init.settings.alpha
    if (directEnabled() && !framesOnly) {
      const res = await tryDirect(init, project)
      if (res === 'done' || res === 'cancelled') return
      console.info(`[export] direct render not used: ${res.fallback}`)
      await w.note(jobId, `Frame-by-frame export (fast export not possible: ${res.fallback}).`)
    }
    const r = createExportRenderer(project, init.plan.renderScale, { sequentialVideo: sequentialEnabled(), alpha: !!init.settings.alpha })
    try {
      // GPU path: draw on the GPU and encode with the hardware encoder (no pixel readback).
      if (gpuExportEnabled() && !framesOnly) {
        const res = await runGpuExport(init, project, r)
        if (res === 'cancelled') return
        if (res === 'done') {
          const st = r.renderer.stats
          console.info(`[export] gpu path: ${st.sequential} frames decoded sequentially, ${st.seeked} by seeking`)
          return
        }
        console.info(`[export] gpu path not used: ${res.fallback}`)
        await w.note(jobId, `CPU frame export (GPU encoding not possible: ${res.fallback}).`)
      }
      // Normally one pass. If the hardware encoder fails, main switches to the software
      // encoder and answers 'restart': begin again and send every frame from the first.
      for (let pass = 0; pass < 3; pass++) {
        if (!(await w.begin(jobId, { width: r.canvas.width, height: r.canvas.height }))) return
        // IPC messages arrive in order, so frames reach FFmpeg in order even with several in flight.
        const inFlight: Promise<boolean | 'restart'>[] = []
        let restart = false
        const segFrames = segmentFrameCount(init.plan.fps)
        const assets = await assetIdentity(project)
        const keyCtx = { purpose: 'export' as const, width: r.canvas.width, height: r.canvas.height, fps: init.plan.fps, version: `${await renderVersion(sequentialEnabled())}|rgba${init.settings.alpha ? '+alpha' : ''}`, ...(assets ? { assets } : {}) }
        for (let i = 0; i < init.plan.frames && !restart; i++) {
          const t = init.plan.start + frameOffsetUs(i, init.plan.fps)
          // EX-029: at each 2 s segment, a heavy one (effects, blur, ...) an earlier export
          // kept is fed to the encoder by main instead of being rendered again.
          if (i % segFrames === 0) {
            const n = Math.min(segFrames, init.plan.frames - i)
            const frames: ResolvedFrame[] = []
            let cost = 0
            for (let k = i; k < i + n; k++) {
              const f = r.renderer.resolve(project, init.plan.start + frameOffsetUs(k, init.plan.fps))
              cost = Math.max(cost, frameCost(f))
              frames.push(f)
            }
            if (cost >= HEAVY_COST) {
              // Frames already sent reach FFmpeg first.
              for (const p of inFlight.splice(0)) {
                const ok = await p
                if (!ok) return
                if (ok === 'restart') restart = true
              }
              if (restart) break
              const key = await sha256Hex(segmentKeyInput(project, frames, keyCtx))
              const res = await w.frameSegment(jobId, key, n, true)
              if (res === false) return
              if (res === 'restart') {
                restart = true
                break
              }
              if (res === 'reused') {
                i += n - 1
                continue
              }
            }
          }
          const px = await r.renderAt(project, t)
          const sent = w.frame(jobId, new Uint8Array(px.data.buffer, px.data.byteOffset, px.data.byteLength))
          sent.catch(() => undefined) // awaited below; avoid an unhandled rejection if we stop early
          inFlight.push(sent)
          if (inFlight.length >= FRAMES_IN_FLIGHT) {
            const ok = await inFlight.shift()!
            if (!ok) return
            if (ok === 'restart') restart = true
          }
        }
        for (const p of inFlight) {
          const ok = await p
          if (!ok) return
          if (ok === 'restart') restart = true
        }
        if (restart) continue
        const st = r.renderer.stats
        console.info(`[export] video frames: ${st.sequential} decoded sequentially, ${st.seeked} by seeking`)
        if (st.seeked > 0) await w.note(jobId, `${st.seeked} of ${st.sequential + st.seeked} video frames needed slow seeking${r.renderer.seqProblems.length ? ` (${r.renderer.seqProblems.join('; ')})` : ''}.`)
        if ((await w.finish(jobId)) !== 'restart') break
      }
    } finally {
      r.dispose()
    }
  } catch (err) {
    await w.fail(jobId, err instanceof Error ? err.message : String(err)).catch(() => undefined)
  }
}
