/**
 * Renderer side of speech-driven editing and scene detection: what the
 * "Smart cut" tab works on (the selected video/audio clips), cached analysis
 * (audio levels, scene scores) and the edits, each one undo step through
 * `editorStore.apply`.
 */
import { create } from 'zustand'
import { DEFAULT_SILENCE, silenceCuts, type SilenceOptions } from '@core/audio/silence'
import { DEFAULT_SCENE_THRESHOLD, sceneCutTimes, sceneSplitTimes, splitClipAtTimes, type SceneScore } from '@core/ai/scenes'
import { findFillers, spansForWords, transcriptWords, type FillerMatch, type TranscriptWord } from '@core/ai/transcript'
import { clipEnd } from '@core/model/queries'
import type { AudibleClip, Id, MediaAsset, Project } from '@core/model/types'
import { cutTracksFor, rippleRemoveSpans, type Span } from '@core/timeline/rippleCut'
import { formatTimecode } from '@core/model/time'
import { editorStore } from '../../state/editor'
import { toast, useUi } from '../../state/ui'
import { api } from '../../platform/api'
import { exportAudioPath } from '../preview/render/mediaSource'
import { generateCaptions } from '../ai/aiActions'
import type { AiModelId } from '@shared/ai'

const PREFS_KEY = 'creatorland.smartcut.v1'

interface Prefs {
  silence: SilenceOptions
  sceneThreshold: number
  /** Cut every unlocked track, not just the clip's own tracks + captions. */
  allTracks: boolean
  softFillers: boolean
}

function loadPrefs(): Prefs {
  const d: Prefs = { silence: { ...DEFAULT_SILENCE }, sceneThreshold: DEFAULT_SCENE_THRESHOLD, allTracks: false, softFillers: false }
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null') as Partial<Prefs> | null
    if (raw && typeof raw === 'object') return { ...d, ...raw, silence: { ...d.silence, ...(raw.silence ?? {}) } }
  } catch {
    /* ignore */
  }
  return d
}

interface SmartCutState extends Prefs {
  /** Media ids whose levels are loaded (re-render trigger). */
  levelsReady: Record<Id, boolean>
  analyzing: boolean
  /** Silence cuts the user unticked in the preview list ("start-end"). */
  excluded: Record<string, boolean>
  /** Transcript words picked for deletion (TranscriptWord.key). */
  chosen: Record<string, boolean>
  anchor: string | null
  fillers: FillerMatch[] | null
  scenes: { running: boolean; progress: number; requestId: string | null }
  /** Clip ids whose scene scores are loaded. */
  scenesReady: Record<Id, boolean>
  set(patch: Partial<SmartCutState>): void
}

export const useSmartCut = create<SmartCutState>()((setState) => ({
  ...loadPrefs(),
  levelsReady: {},
  analyzing: false,
  excluded: {},
  chosen: {},
  anchor: null,
  fillers: null,
  scenes: { running: false, progress: 0, requestId: null },
  scenesReady: {},
  set(patch) {
    setState(patch)
    if ('silence' in patch || 'sceneThreshold' in patch || 'allTracks' in patch || 'softFillers' in patch) {
      const s = useSmartCut.getState()
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify({ silence: s.silence, sceneThreshold: s.sceneThreshold, allTracks: s.allTracks, softFillers: s.softFillers }))
      } catch {
        /* ignore */
      }
    }
  }
}))

const st = () => editorStore.getState()
const sc = () => useSmartCut.getState()

// ---------------------------------------------------------------------------
// Target
// ---------------------------------------------------------------------------

/** Selected video/audio clips in time order (the clips Smart cut works on). */
export function targetClips(p: Project, selection: readonly Id[]): AudibleClip[] {
  return selection
    .map((id) => p.clips[id])
    .filter((c): c is AudibleClip => !!c && (c.type === 'video' || c.type === 'audio'))
    .sort((a, b) => a.start - b.start)
}

/** The clip whose sound to analyse for a target clip (a video's separated audio when it has one), and its media. */
export function audioSourceFor(p: Project, clip: AudibleClip): { clip: AudibleClip; media: MediaAsset } | null {
  let src: AudibleClip = clip
  if (clip.type === 'video' && clip.audioDetached) {
    const linked = Object.values(p.clips).find((c): c is AudibleClip => c.type === 'audio' && c.linkedClipId === clip.id)
    if (!linked) return null
    src = linked
  }
  const media = p.media[src.mediaId]
  if (!media || !media.hasAudio || media.missing) return null
  return { clip: src, media }
}

/** Timeline range the targets cover. */
export function targetRange(clips: readonly AudibleClip[]): [number, number] | null {
  if (!clips.length) return null
  return [Math.min(...clips.map((c) => c.start)), Math.max(...clips.map(clipEnd))]
}

/** Tracks a cut of the targets touches. */
function cutTracks(p: Project, clips: readonly AudibleClip[]): Id[] {
  const ids = new Set<Id>()
  for (const c of clips) for (const t of cutTracksFor(p, c.id, { allTracks: sc().allTracks })) ids.add(t)
  return p.tracks.filter((t) => ids.has(t.id)).map((t) => t.id)
}

/** After a ripple cut, select what is left of the targets (pieces on their tracks inside the shrunk range). */
function reselect(before: readonly AudibleClip[], removed: number): void {
  const range = targetRange(before)
  if (!range) return
  const tracks = new Set(before.map((c) => c.trackId))
  const p = st().project
  const ids = Object.values(p.clips)
    .filter((c) => tracks.has(c.trackId) && (c.type === 'video' || c.type === 'audio') && c.start >= range[0] && clipEnd(c) <= range[1] - removed + 1)
    .map((c) => c.id)
  st().select(ids, { expandGroups: false })
}

// ---------------------------------------------------------------------------
// Remove silences
// ---------------------------------------------------------------------------

const levelCache = new Map<Id, Promise<number[]>>()
const levelValues = new Map<Id, number[]>()

/** Speech-band levels of a media file (fetched once per session). */
function levelsFor(media: MediaAsset): Promise<number[]> {
  const key = `${media.id}:${exportAudioPath(media)}`
  let job = levelCache.get(key)
  if (!job) {
    job = api.smartCut.levels(exportAudioPath(media)).then((r) => {
      if (!r.ok) throw new Error(r.error)
      levelValues.set(media.id, r.value)
      return r.value
    })
    levelCache.set(key, job)
    job.catch(() => levelCache.delete(key))
  }
  return job
}

/** Load the audio levels of every target (shows a spinner). False when something failed (toasted). */
export async function analyzeSilences(): Promise<boolean> {
  const p = st().project
  const clips = targetClips(p, st().selection.clipIds)
  if (!clips.length) {
    toast('Select a video or audio clip with speech first', 'error')
    return false
  }
  const sources = clips.map((c) => audioSourceFor(p, c)).filter((x): x is NonNullable<typeof x> => !!x)
  if (!sources.length) {
    toast('The selected clip has no sound to analyse', 'error')
    return false
  }
  sc().set({ analyzing: true })
  try {
    await Promise.all(sources.map((s) => levelsFor(s.media)))
    const ready = { ...sc().levelsReady }
    for (const s of sources) ready[s.media.id] = true
    sc().set({ levelsReady: ready })
    return true
  } catch (e) {
    toast(`Couldn't analyse the audio: ${e instanceof Error ? e.message : String(e)}`, 'error')
    return false
  } finally {
    sc().set({ analyzing: false })
  }
}

export interface PlannedCut {
  key: string
  span: Span
  clipId: Id
}

/** Silence cuts for the targets with the current settings (only for clips whose audio is analysed). */
export function plannedSilenceCuts(p: Project, clips: readonly AudibleClip[], opts: SilenceOptions): PlannedCut[] {
  const out: PlannedCut[] = []
  for (const c of clips) {
    const src = audioSourceFor(p, c)
    if (!src) continue
    const levels = levelValues.get(src.media.id)
    if (!levels) continue
    // Pauses are measured on the audio clip but cut where the target clip plays them (same timeline span).
    for (const span of silenceCuts(src.clip, levels, opts)) {
      const a = Math.max(span[0], c.start)
      const b = Math.min(span[1], clipEnd(c))
      if (b > a) out.push({ key: `${a}-${b}`, span: [a, b], clipId: c.id })
    }
  }
  return out.sort((x, y) => x.span[0] - y.span[0])
}

/** Cut the planned pauses (minus the ones unticked) as one undo step. */
export function applySilenceCuts(): boolean {
  const p = st().project
  const clips = targetClips(p, st().selection.clipIds)
  const cuts = plannedSilenceCuts(p, clips, sc().silence).filter((c) => !sc().excluded[c.key])
  if (!cuts.length) {
    toast('No pauses to remove with these settings', 'info')
    return false
  }
  st().setPlaying(false)
  const r = st().apply('Remove silences', (d) => rippleRemoveSpans(d, cuts.map((c) => c.span), cutTracks(d, clips)))
  if (!r.ok) {
    toast(r.error, 'error')
    return false
  }
  sc().set({ excluded: {} })
  reselect(clips, r.value.removed)
  toast(`Removed ${cuts.length} pause${cuts.length > 1 ? 's' : ''} (${(r.value.removed / 1e6).toFixed(1)} s)`, 'success')
  return true
}

/** Command: analyse and remove silences from the selected clips with the saved settings. */
export async function removeSilencesCommand(): Promise<void> {
  useUi.getState().setLibraryTab('smartcut')
  if (await analyzeSilences()) applySilenceCuts()
}

// ---------------------------------------------------------------------------
// Transcript
// ---------------------------------------------------------------------------

/** Words of the targets' captions. */
export function targetWords(p: Project, clips: readonly AudibleClip[]): TranscriptWord[] {
  const range = targetRange(clips)
  return range ? transcriptWords(p, range[0], range[1]) : []
}

/** Caption the selected clips (plain style) so they get a transcript; the clips stay selected. */
export async function transcribeSelection(modelId: AiModelId, length: string): Promise<void> {
  const keep = [...st().selection.clipIds]
  await generateCaptions({ modelId, styleId: 'plain', length })
  const p = st().project
  const still = keep.filter((id) => p.clips[id])
  if (still.length) st().select(still, { expandGroups: false })
}

/** Click on a word: seek there; Shift extends the selection from the last click, Cmd/Ctrl toggles. */
export function pickWord(words: readonly TranscriptWord[], key: string, mode: 'only' | 'range' | 'toggle'): void {
  const w = words.find((x) => x.key === key)
  if (!w) return
  const s = sc()
  let chosen: Record<string, boolean>
  if (mode === 'toggle') {
    chosen = { ...s.chosen }
    if (chosen[key]) delete chosen[key]
    else chosen[key] = true
  } else if (mode === 'range' && s.anchor && words.some((x) => x.key === s.anchor)) {
    const i0 = words.findIndex((x) => x.key === s.anchor)
    const i1 = words.findIndex((x) => x.key === key)
    chosen = {}
    for (let i = Math.min(i0, i1); i <= Math.max(i0, i1); i++) chosen[words[i].key] = true
  } else chosen = { [key]: true }
  s.set({ chosen, anchor: mode === 'range' ? s.anchor : key })
  st().setPlaying(false)
  st().setPlayhead(w.start)
}

/** Delete the given words from the video (and captions) as one undo step. */
export function deleteWords(keys: readonly string[], label = 'Delete words'): boolean {
  const p = st().project
  const clips = targetClips(p, st().selection.clipIds)
  const words = targetWords(p, clips)
  const spans = spansForWords(words, new Set(keys))
  if (!spans.length) {
    toast('Pick the words to delete first', 'info')
    return false
  }
  st().setPlaying(false)
  const r = st().apply(label, (d) => rippleRemoveSpans(d, spans, cutTracks(d, clips)))
  if (!r.ok) {
    toast(r.error, 'error')
    return false
  }
  sc().set({ chosen: {}, anchor: null, fillers: null })
  reselect(clips, r.value.removed)
  toast(`Cut ${(r.value.removed / 1e6).toFixed(2)} s from the video`, 'success')
  return true
}

export function deleteChosenWords(): boolean {
  return deleteWords(Object.keys(sc().chosen))
}

/** Mark fillers in the targets' transcript (shown in the panel). */
export function markFillers(): FillerMatch[] {
  const p = st().project
  const words = targetWords(p, targetClips(p, st().selection.clipIds))
  const f = findFillers(words, { soft: sc().softFillers })
  sc().set({ fillers: f })
  if (!f.length) toast('No filler words or repeats found', 'info')
  return f
}

export function removeFillers(): boolean {
  const f = sc().fillers ?? markFillers()
  if (!f.length) return false
  return deleteWords(
    f.map((m) => m.key),
    'Remove filler words'
  )
}

// ---------------------------------------------------------------------------
// Scenes
// ---------------------------------------------------------------------------

const sceneScores = new Map<string, SceneScore[]>()
let sceneSeq = 0

function sceneKey(c: AudibleClip, media: MediaAsset): string {
  return `${media.id}:${c.sourceIn}:${Math.round(c.duration * c.speed)}`
}

function videoTargets(p: Project): { clip: AudibleClip; media: MediaAsset }[] {
  return targetClips(p, st().selection.clipIds)
    .filter((c) => c.type === 'video' && !c.freezeFrame)
    .map((c) => ({ clip: c, media: p.media[c.mediaId] }))
    .filter((x) => x.media?.hasVideo && !x.media.missing)
}

/** Scene scores for every selected video clip (FFmpeg in main, cached). False when cancelled/failed. */
export async function detectScenes(): Promise<boolean> {
  const p = st().project
  const targets = videoTargets(p)
  if (!targets.length) {
    toast('Select a video clip to split by scene', 'error')
    return false
  }
  if (sc().scenes.running) return false
  const unsubscribe = api.smartCut.onSceneProgress((ev) => {
    const s = sc().scenes
    if (ev.requestId === s.requestId) sc().set({ scenes: { ...s, progress: ev.progress } })
  })
  try {
    const ready = { ...sc().scenesReady }
    for (const [i, { clip, media }] of targets.entries()) {
      const key = sceneKey(clip, media)
      if (!sceneScores.has(key)) {
        const requestId = `scn_${++sceneSeq}`
        sc().set({ scenes: { running: true, progress: i / targets.length, requestId } })
        const r = await api.smartCut.scenes({ requestId, path: exportAudioPath(media), start: clip.sourceIn, duration: Math.max(1, Math.round(clip.duration * clip.speed)) })
        if (!r.ok) {
          if (r.error !== 'Cancelled') toast(`Scene detection failed: ${r.error}`, 'error')
          return false
        }
        sceneScores.set(key, r.value)
      }
      ready[clip.id] = true
    }
    sc().set({ scenesReady: ready })
    return true
  } finally {
    unsubscribe()
    sc().set({ scenes: { running: false, progress: 0, requestId: null } })
  }
}

export function cancelScenes(): void {
  const id = sc().scenes.requestId
  if (id) void api.smartCut.cancelScenes(id)
}

/** Planned split times per selected video clip with the current threshold (only clips already analysed). */
export function plannedSceneSplits(p: Project, clips: readonly AudibleClip[], threshold: number): { clipId: Id; times: number[] }[] {
  const out: { clipId: Id; times: number[] }[] = []
  for (const c of clips) {
    if (c.type !== 'video') continue
    const media = p.media[c.mediaId]
    const scores = media ? sceneScores.get(sceneKey(c, media)) : undefined
    if (!scores) continue
    out.push({ clipId: c.id, times: sceneSplitTimes(c, sceneCutTimes(scores, threshold)) })
  }
  return out
}

export function applySceneSplits(): boolean {
  const p = st().project
  const clips = targetClips(p, st().selection.clipIds)
  const plan = plannedSceneSplits(p, clips, sc().sceneThreshold).filter((x) => x.times.length)
  const n = plan.reduce((t, x) => t + x.times.length, 0)
  if (!n) {
    toast('No scene changes found at this sensitivity', 'info')
    return false
  }
  const r = st().apply('Split by scene', (d) => plan.flatMap((x) => splitClipAtTimes(d, x.clipId, x.times)))
  if (!r.ok) {
    toast(r.error, 'error')
    return false
  }
  st().select(r.value, { expandGroups: false })
  toast(`Split into ${r.value.length} clips at ${n} scene change${n > 1 ? 's' : ''}`, 'success')
  return true
}

/** Command: detect and split the selected video clips by scene with the saved sensitivity. */
export async function splitScenesCommand(): Promise<void> {
  useUi.getState().setLibraryTab('smartcut')
  if (await detectScenes()) applySceneSplits()
}

export const fmt = (t: number, fps: number) => formatTimecode(t, fps)
