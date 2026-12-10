/**
 * Render cache in the editor (PF-006, KB-047).
 *
 * Keeps a content key for every 2 s segment of the open timeline
 * (core/render/renderCache.ts): after each edit, segments whose inputs changed
 * (`segmentDeps`, by reference) are resolved again and re-keyed in idle
 * slices; then main is asked which keys have a rendered file. The preview
 * (`previewRenderCache`, used by FrameRenderer.drawLive) plays the file of the
 * segment under the playhead instead of compositing live, but only for the
 * exact project object the keys were computed for, so an edit falls back to
 * live drawing at once and the segment turns "needs render" on the ruler bar
 * (RenderBar.tsx) until it is rendered again. Rendering runs in a hidden
 * worker window (renderCacheWorker.ts) with the export renderer.
 */
import { assetIdentity } from './assetIdentity'
import { create } from 'zustand'
import { resolveFrame, type ResolvedFrame } from '@core/composition/resolve'
import type { Micros } from '@core/model/time'
import type { Project } from '@core/model/types'
import { projectDuration } from '@core/model/queries'
import {
  cacheFrameTime,
  cacheSegments,
  frameCost,
  HEAVY_COST,
  previewCacheScale,
  sameDeps,
  segmentDeps,
  segmentIndexAt,
  segmentKeyInput,
  sha256Hex,
  type CacheSegment,
  type SegmentState
} from '@core/render/renderCache'
import type { RenderCacheEvent } from '@shared/renderCache'
import { api } from '../../platform/api'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { measureText } from '../preview/textLayout'

interface SegInfo extends CacheSegment {
  deps: unknown[] | null
  key: string | null
  cost: number
}

export interface SegmentView {
  index: number
  start: Micros
  end: Micros
  state: SegmentState
  /** Part of the running render job, not finished yet. */
  rendering?: boolean
}

export interface RenderJobView {
  id: string
  segmentsDone: number
  segmentsTotal: number
  framesDone: number
  framesTotal: number
  fps?: number
}

interface RenderCacheUiState {
  segments: SegmentView[]
  job: RenderJobView | null
  /** Keys being rendered by the running job. */
  pending: string[]
  /** Last scan finished for the current project (the bar is up to date). */
  current: boolean
}

export const useRenderCache = create<RenderCacheUiState>(() => ({ segments: [], job: null, pending: [], current: false }))

// ---------------------------------------------------------------------------
// Module state
// ---------------------------------------------------------------------------

let segs: SegInfo[] = []
let segFps = 0
/** The project object `segs` keys are valid for (null while scanning). */
let scanned: Project | null = null
const pathByKey = new Map<string, string>()
let scanToken = 0
let scanTimer: ReturnType<typeof setTimeout> | undefined
let scanPromise: Promise<void> | null = null
let jobId: string | null = null
let pendingKeys = new Set<string>()
/** Stats for tests / diagnostics. */
const stats = { scans: 0, framesResolved: 0, segmentsKeyed: 0, lastScanMs: 0 }

const resolveForKey = (p: Project, t: Micros): ResolvedFrame => resolveFrame(p, t, { measureText })

const sliceDeadline = () => performance.now() + 6
const yieldNow = () => new Promise<void>((r) => setTimeout(r, 0))

function cacheScale(p: Project): number {
  return previewCacheScale(p.settings.width, p.settings.height)
}

function keyContext(p: Project, version: string, assets: string) {
  const s = cacheScale(p)
  return { purpose: 'preview' as const, width: Math.round(p.settings.width * s), height: Math.round(p.settings.height * s), fps: p.settings.fps, version, ...(assets ? { assets } : {}) }
}

/** The app build: cache files from another build might draw differently. */
let buildVersion: Promise<string> | null = null
function appBuild(): Promise<string> {
  buildVersion ??= api.app
    .getInfo()
    .then((i) => `${i.version}|${i.electron}`)
    .catch(() => 'unknown')
  return buildVersion
}

/**
 * (Re)key every segment of `p` whose inputs changed. Yields to the event loop
 * every ~10 ms; returns false if a newer scan replaced it.
 */
async function scan(p: Project, token: number): Promise<boolean> {
  const started = performance.now()
  const fps = p.settings.fps
  const layout = cacheSegments(projectDuration(p), fps)
  const ctx = keyContext(p, await appBuild(), await assetIdentity(p))
  if (token !== scanToken) return false
  const ctxSig = JSON.stringify(ctx)
  const old = fps === segFps && ctxSig === lastCtx ? segs : []
  const next: SegInfo[] = []
  let deadline = sliceDeadline()
  for (const s of layout) {
    const prev = old[s.index]
    const deps = segmentDeps(p, s)
    if (prev && prev.start === s.start && prev.frames === s.frames && sameDeps(prev.deps, deps)) {
      next.push(prev)
      continue
    }
    const frames: ResolvedFrame[] = []
    let cost = 0
    for (let i = 0; i < s.frames; i++) {
      const f = resolveForKey(p, cacheFrameTime(s.startFrame + i, fps))
      cost = Math.max(cost, frameCost(f))
      frames.push(f)
      // Big timelines resolve slowly: yield inside a segment too, so scrolling and playback stay smooth.
      if (performance.now() > deadline) {
        await yieldNow()
        if (token !== scanToken) return false
        deadline = sliceDeadline()
      }
    }
    stats.framesResolved += s.frames
    const key = await sha256Hex(segmentKeyInput(p, frames, ctx))
    stats.segmentsKeyed++
    next.push({ ...s, deps, key, cost })
    if (token !== scanToken) return false
    if (performance.now() > deadline) {
      await yieldNow()
      if (token !== scanToken) return false
      deadline = sliceDeadline()
    }
  }
  // Which keys have a file (files can be pruned or cleared at any time, so always ask).
  const keys = [...new Set(next.map((s) => s.key!).filter(Boolean))]
  const found = keys.length ? await api.renderCache.lookup(keys) : {}
  if (token !== scanToken) return false
  pathByKey.clear()
  for (const [k, v] of Object.entries(found)) pathByKey.set(k, v)
  segs = next
  segFps = fps
  lastCtx = ctxSig
  scanned = p
  stats.scans++
  stats.lastScanMs = Math.round(performance.now() - started)
  publish()
  return true
}
let lastCtx = ''

function stateOf(s: SegInfo): SegmentState {
  if (!s.key) return 'unknown'
  if (pathByKey.has(s.key)) return 'cached'
  return s.cost >= HEAVY_COST ? 'heavy' : 'plain'
}

function publish(): void {
  const current = scanned === editorStore.getState().project
  useRenderCache.setState({
    segments: segs.map((s) => ({ index: s.index, start: s.start, end: s.end, state: stateOf(s), ...(s.key && pendingKeys.has(s.key) && !pathByKey.has(s.key) ? { rendering: true } : {}) })),
    pending: [...pendingKeys],
    current
  })
}

/** Scan the current project (now, or after `delay` ms of quiet). Resolves when the keys are current. */
export function scheduleScan(delay = 400): void {
  clearTimeout(scanTimer)
  scanTimer = setTimeout(() => void ensureScanned(), delay)
}

/** Keys for the editor's current project (waits for a running scan, starts one if needed). */
export async function ensureScanned(): Promise<boolean> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const p = editorStore.getState().project
    if (scanned === p) return true
    const token = ++scanToken
    scanPromise = scan(p, token).then(() => undefined)
    await scanPromise
    if (scanned === editorStore.getState().project) return true
  }
  return scanned === editorStore.getState().project
}

// ---------------------------------------------------------------------------
// Preview lookups (FrameRenderer)
// ---------------------------------------------------------------------------

export interface CachedSegment {
  key: string
  path: string
  start: Micros
  end: Micros
  fps: number
}

function cachedSeg(s: SegInfo | undefined): CachedSegment | null {
  if (!s?.key) return null
  const path = pathByKey.get(s.key)
  return path ? { key: s.key, path, start: s.start, end: s.end, fps: segFps } : null
}

/** What the preview's FrameRenderer asks: a rendered file for `project` at `t`, and the one after it. */
export const previewRenderCache = {
  /** Off = always composite live (A/B comparisons in tests and diagnostics). */
  enabled: true,
  at(project: Project, t: Micros): CachedSegment | null {
    if (!previewRenderCache.enabled || project !== scanned || !segs.length) return null
    return cachedSeg(segs[segmentIndexAt(t, segFps)])
  },
  /** The segment right after the one at `t` (pre-rolled near the end), cached or not. */
  after(project: Project, t: Micros): { cached: CachedSegment | null; start: Micros } | null {
    if (project !== scanned || !segs.length) return null
    const s = segs[segmentIndexAt(t, segFps) + 1]
    return s ? { cached: cachedSeg(s), start: s.start } : null
  }
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/** Render the segments overlapping [from, to) (all of them, or only heavy ones) that have no file yet. */
export async function renderRange(from: Micros, to: Micros, opts: { onlyHeavy?: boolean; label?: string } = {}): Promise<{ ok: boolean; segments: number; error?: string }> {
  if (!(await ensureScanned())) return { ok: false, segments: 0, error: 'The timeline changed while preparing; try again' }
  const p = scanned!
  const want = segs.filter((s) => s.key && s.end > from && s.start < to && !pathByKey.has(s.key) && (!opts.onlyHeavy || s.cost >= HEAVY_COST))
  if (!want.length) {
    const any = segs.some((s) => s.end > from && s.start < to)
    toast(any ? (opts.onlyHeavy ? 'No heavy sections need rendering' : 'Already rendered') : 'Nothing to render here')
    return { ok: true, segments: 0 }
  }
  const r = await api.renderCache.start({
    project: p,
    fps: p.settings.fps,
    scale: cacheScale(p),
    segments: want.map((s) => ({ key: s.key!, startFrame: s.startFrame, frames: s.frames }))
  })
  if (!r.ok) {
    toast(`Render failed: ${r.error}`, 'error')
    return { ok: false, segments: 0, error: r.error }
  }
  jobId = r.jobId
  pendingKeys = new Set(want.map((s) => s.key!))
  useRenderCache.setState({ job: { id: r.jobId, segmentsDone: 0, segmentsTotal: want.length, framesDone: 0, framesTotal: want.reduce((n, s) => n + s.frames, 0) } })
  publish()
  if (opts.label) toast(opts.label)
  return { ok: true, segments: want.length }
}

/** Render every heavy section of the timeline. */
export function renderHeavy(): Promise<{ ok: boolean; segments: number; error?: string }> {
  return renderRange(0, Number.MAX_SAFE_INTEGER, { onlyHeavy: true, label: 'Rendering heavy sections for smooth playback' })
}

export function cancelRender(): void {
  if (jobId) void api.renderCache.cancel(jobId)
}

function onEvent(e: RenderCacheEvent): void {
  if (e.jobId !== jobId) return
  for (const r of e.ready) pathByKey.set(r.key, r.path)
  if (e.state === 'running') {
    useRenderCache.setState({ job: { id: e.jobId, segmentsDone: e.segmentsDone, segmentsTotal: e.segmentsTotal, framesDone: e.framesDone, framesTotal: e.framesTotal, fps: e.fps } })
  } else {
    jobId = null
    pendingKeys = new Set()
    useRenderCache.setState({ job: null })
    if (e.state === 'done') toast(`Render preview finished (${e.segmentsTotal} section${e.segmentsTotal === 1 ? '' : 's'})`)
    else if (e.state === 'failed') toast(`Render preview failed: ${e.error ?? 'unknown error'}`, 'error')
  }
  publish()
}

/** Settings › Storage cleared the render cache: every file is gone. */
export function forgetRenderCacheFiles(): void {
  pathByKey.clear()
  publish()
  scheduleScan(0)
}

// ---------------------------------------------------------------------------
// Lifetime
// ---------------------------------------------------------------------------

let started = 0
let stopFns: (() => void)[] = []

/** Track the open project (PreviewPanel mounts this). Returns a stop function. */
export function startRenderCacheTracking(): () => void {
  if (started++ === 0) {
    stopFns = [
      editorStore.subscribe((s, prev) => {
        if (s.project !== prev.project) {
          publish()
          scheduleScan()
        }
      }),
      api.renderCache.onEvent(onEvent)
    ]
    scheduleScan(0)
    ;(window as unknown as { __clRenderCache: typeof testHooks }).__clRenderCache = testHooks
  }
  return () => {
    if (--started > 0) return
    stopFns.forEach((f) => f())
    stopFns = []
    clearTimeout(scanTimer)
    scanToken++
  }
}

const testHooks = {
  ensureScanned,
  renderRange: (from: number, to: number) => renderRange(from, to),
  renderHeavy,
  cancel: cancelRender,
  state: () => ({ ...useRenderCache.getState(), stats: { ...stats }, current: scanned === editorStore.getState().project, keys: segs.map((s) => s.key), costs: segs.map((s) => s.cost) }),
  status: () => api.renderCache.status(),
  /** Use cached renders in the preview (default on); off = live compositing for A/B measurements. */
  setEnabled: (on: boolean) => void (previewRenderCache.enabled = on)
}
