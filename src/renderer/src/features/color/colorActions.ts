/**
 * Auto adjust (CO-012 / AI-025) and Colour match (CO-013) in the editor.
 *
 * Frames are sampled by rendering the clip ALONE through the export renderer
 * (same decode + pixel pass as preview and export) into a small canvas:
 *  - 'source': the clip with every colour step neutral (what Auto / Match
 *    solve from),
 *  - 'look': the clip with its own adjustments, grade, LUT and filter (the
 *    reference of a colour match).
 * Transform, mask, effects and animations are dropped so only the clip's own
 * pixels are measured. The solvers (core/effects/colorAnalysis.ts) write
 * ordinary Adjust slider values in ONE undo step.
 */
import {
  AUTO_ADJUST_KEYS,
  MATCH_KEYS,
  joinPixels,
  labStats,
  samplePixels,
  scaleSolved,
  solveAutoAdjust,
  solveColorMatch,
  type PixelSet,
  type PostPixel
} from '@core/effects/colorAnalysis'
import type { AdjustValues } from '@core/effects/adjust'
import { applyGradePixel, gradeUniforms } from '@core/effects/colorGrade'
import { sampleLut } from '@core/effects/lut'
import { createVisualProps } from '@core/model/factories'
import type { Clip, ColorAdjustments, Id, Project, VisualClip } from '@core/model/types'
import type { Micros } from '@core/model/time'
import { create } from 'zustand'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { createExportRenderer } from '../preview/render/frameRenderer'
import { getLut } from '../effects/lutStore'

/** Clips colour tools work on. */
export function isColorClip(c: Clip | undefined): c is Extract<VisualClip, { type: 'video' | 'image' }> {
  return !!c && (c.type === 'video' || c.type === 'image')
}

const SAMPLE_W = 192

/** A one-clip project at a small size that shows only `clip`'s pixels. */
function isolate(project: Project, clip: VisualClip & { mediaId: Id }, mode: 'source' | 'look'): Project {
  const m = project.media[clip.mediaId]
  const aspect = m?.width && m?.height ? m.width / m.height : project.settings.width / project.settings.height
  const crop = clip.visual.crop
  const vis = aspect * Math.max(0.02, 1 - crop.left - crop.right) / Math.max(0.02, 1 - crop.top - crop.bottom)
  const w = SAMPLE_W
  const h = Math.max(16, Math.min(512, Math.round(w / Math.max(0.1, vis))))
  const v = createVisualProps({ fit: 'stretch' })
  v.crop = { ...crop }
  if (mode === 'look') {
    v.adjustments = { ...clip.visual.adjustments, blur: 0, sharpen: 0, vignette: 0 }
    v.color = clip.visual.color ? structuredClone(clip.visual.color) : undefined
    v.filter = clip.visual.filter ? { ...clip.visual.filter } : null
    v.lut = clip.visual.lut ? { ...clip.visual.lut } : null
  }
  const copy = { ...structuredClone(clip), start: 0, keyframes: {}, visual: v } as VisualClip
  const track = project.tracks.find((t) => t.id === clip.trackId)!
  return {
    ...project,
    settings: { ...project.settings, width: w, height: h, background: { type: 'color', color: '#000000' } },
    tracks: [{ ...track, hidden: false, muted: true }],
    clips: { [copy.id]: copy },
    transitions: {},
    markers: []
  }
}

/** Render `clipId` alone at clip-local times and return its sampled pixels per time. */
export async function sampleClip(clipId: Id, times: Micros[], mode: 'source' | 'look', project = editorStore.getState().project): Promise<PixelSet[]> {
  const clip = project.clips[clipId]
  if (!isColorClip(clip)) throw new Error('Select a video or photo clip')
  if (!project.media[clip.mediaId]) throw new Error('The clip has no media')
  const p = isolate(project, clip, mode)
  const r = createExportRenderer(p, 1, { sequentialVideo: false })
  try {
    const out: PixelSet[] = []
    for (const t of times) {
      const local = Math.max(0, Math.min(clip.duration - 1, Math.round(t)))
      const img = await r.renderAt(p, local)
      out.push(samplePixels(img.data, img.width, img.height, 2048))
    }
    return out
  } finally {
    r.dispose()
  }
}

/** Sample times spread over a clip (clip-local µs). */
export function spreadTimes(duration: Micros, n: number): Micros[] {
  if (n <= 1 || duration <= 1) return [Math.floor(duration / 2)]
  return Array.from({ length: n }, (_, i) => Math.round((duration * (i + 0.5)) / n))
}

/** CPU model of what follows the adjustments for `clip`: colour grade, imported LUT, filter. */
export function postModel(clip: VisualClip): PostPixel | null {
  const g = gradeUniforms(clip.visual.color)
  const luts: { lut: NonNullable<ReturnType<typeof getLut>>; mix: number }[] = []
  for (const ref of [clip.visual.lut, clip.visual.filter]) {
    if (!ref || ref.intensity <= 0) continue
    const lut = getLut(ref.presetId)
    if (lut) luts.push({ lut, mix: Math.min(1, ref.intensity) })
  }
  if (!g && !luts.length) return null
  const o = [0, 0, 0]
  return (px) => {
    if (g) {
      applyGradePixel(g, px)
      for (let c = 0; c < 3; c++) px[c] = px[c] < 0 ? 0 : px[c] > 1 ? 1 : px[c]
    }
    for (const { lut, mix } of luts) {
      sampleLut(lut, px[0], px[1], px[2], o)
      for (let c = 0; c < 3; c++) px[c] += (o[c] - px[c]) * mix
    }
  }
}

/** Joined pixels capped to `max` (regular decimation). */
function capPixels(sets: PixelSet[], max: number): PixelSet {
  const all = joinPixels(sets)
  const n = all.length / 3
  if (n <= max) return all
  const out = new Float32Array(max * 3)
  for (let i = 0; i < max; i++) {
    const j = Math.floor((i * n) / max) * 3
    out[i * 3] = all[j]
    out[i * 3 + 1] = all[j + 1]
    out[i * 3 + 2] = all[j + 2]
  }
  return out
}

/** Let the UI paint (busy state) before a blocking solve. */
const yieldFrame = () => new Promise<void>((r) => setTimeout(r, 0))

/** Analyse the clip and return the Auto adjust values at full strength. */
export async function analyzeAuto(clipId: Id): Promise<Partial<AdjustValues>> {
  const project = editorStore.getState().project
  const clip = project.clips[clipId]
  if (!isColorClip(clip)) throw new Error('Select a video or photo clip')
  const n = clip.type === 'video' ? 5 : 1
  const px = capPixels(await sampleClip(clipId, spreadTimes(clip.duration, n), 'source', project), 4096)
  await yieldFrame()
  return solveAutoAdjust(px, clip.visual.adjustments, postModel(clip))
}

/**
 * Analyse `clipId` against `refId` at the reference's frame `refLocal`
 * (clip-local µs) and return the matching values at full strength.
 */
export async function analyzeMatch(clipId: Id, refId: Id, refLocal: Micros): Promise<Partial<AdjustValues>> {
  const project = editorStore.getState().project
  const clip = project.clips[clipId]
  const ref = project.clips[refId]
  if (!isColorClip(clip)) throw new Error('Select a video or photo clip')
  if (!isColorClip(ref)) throw new Error('Pick a video or photo clip as the reference')
  if (clipId === refId) throw new Error('Pick a different clip as the reference')
  const [refPx] = await sampleClip(refId, [refLocal], 'look', project)
  const n = clip.type === 'video' ? 3 : 1
  const src = capPixels(await sampleClip(clipId, spreadTimes(clip.duration, n), 'source', project), 2048)
  await yieldFrame()
  return solveColorMatch(src, labStats(refPx), clip.visual.adjustments, postModel(clip))
}

/**
 * Write solved values (scaled by `strength`) to the clip's adjustments in one
 * undo step. Keyframes on the written sliders are replaced by the value.
 * `mergeKey` lets a strength slider drag merge into the same step.
 */
export function writeSolved(clipId: Id, label: string, solved: Partial<AdjustValues>, strength: number, mergeKey?: string): boolean {
  const values = scaleSolved(solved, strength)
  const r = editorStore.getState().apply(
    label,
    (p) => {
      const c = p.clips[clipId]
      if (!isColorClip(c)) return
      const a = c.visual.adjustments as unknown as Record<string, number>
      for (const [k, v] of Object.entries(values)) {
        a[k] = v as number
        delete c.keyframes[`visual.adjustments.${k}`]
      }
    },
    mergeKey ? { mergeKey } : undefined
  )
  return r.ok
}

export const AUTO_KEYS: readonly (keyof ColorAdjustments)[] = AUTO_ADJUST_KEYS
export const MATCH_ADJUST_KEYS: readonly (keyof ColorAdjustments)[] = MATCH_KEYS

// ---------------------------------------------------------------------------
// Session state of the last Auto / Match result (drives the strength sliders)
// ---------------------------------------------------------------------------

export interface SolvedResult {
  clipId: Id
  solved: Partial<AdjustValues>
  strength: number
  /** Undo merge key: strength changes merge into the step that applied the result. */
  mergeKey: string
  refId?: Id
}

interface ColorToolsState {
  busy: { clipId: Id; what: 'auto' | 'match' } | null
  auto: SolvedResult | null
  match: SolvedResult | null
}

export const useColorTools = create<ColorToolsState>(() => ({ busy: null, auto: null, match: null }))

let seq = 0

/** Auto adjust `clipId` (one undo step). Resolves false when it could not run. */
export async function runAutoAdjust(clipId: Id, strength = 1): Promise<boolean> {
  if (useColorTools.getState().busy) return false
  useColorTools.setState({ busy: { clipId, what: 'auto' } })
  try {
    const solved = await analyzeAuto(clipId)
    const mergeKey = `auto-adjust-${++seq}`
    if (!writeSolved(clipId, 'Auto adjust', solved, strength, mergeKey)) return false
    useColorTools.setState({ auto: { clipId, solved, strength, mergeKey } })
    return true
  } catch (e) {
    toast(`Auto adjust failed: ${e instanceof Error ? e.message : String(e)}`, 'error')
    return false
  } finally {
    useColorTools.setState({ busy: null })
  }
}

/** Match `clipId` to `refId` at the reference's frame `refLocal` (one undo step). */
export async function runColorMatch(clipId: Id, refId: Id, refLocal: Micros, strength = 1): Promise<boolean> {
  if (useColorTools.getState().busy) return false
  useColorTools.setState({ busy: { clipId, what: 'match' } })
  try {
    const solved = await analyzeMatch(clipId, refId, refLocal)
    const mergeKey = `color-match-${++seq}`
    if (!writeSolved(clipId, 'Colour match', solved, strength, mergeKey)) return false
    useColorTools.setState({ match: { clipId, solved, strength, mergeKey, refId } })
    return true
  } catch (e) {
    toast(`Colour match failed: ${e instanceof Error ? e.message : String(e)}`, 'error')
    return false
  } finally {
    useColorTools.setState({ busy: null })
  }
}

/** Change the strength of the last Auto / Match result on its clip (merges into its undo step). */
export function setSolvedStrength(kind: 'auto' | 'match', strength: number): void {
  const r = useColorTools.getState()[kind]
  if (!r) return
  const s = Math.min(1, Math.max(0, strength))
  if (writeSolved(r.clipId, kind === 'auto' ? 'Auto adjust' : 'Colour match', r.solved, s, r.mergeKey)) useColorTools.setState({ [kind]: { ...r, strength: s } })
}

/** Test/diagnostic hooks (renderer-only, no privileged access): what the analysis sees. */
;(window as unknown as { __clColor: unknown }).__clColor = {
  async sampleMean(clipId: Id, local: Micros, mode: 'source' | 'look') {
    const [px] = await sampleClip(clipId, [local], mode)
    const m = [0, 0, 0]
    for (let i = 0; i < px.length; i++) m[i % 3] += px[i]
    return { n: px.length / 3, mean: m.map((v) => (v * 3) / px.length) }
  },
  analyzeAuto,
  analyzeMatch
}
