/**
 * Renderer side of the offline AI tools: starts jobs for the current
 * selection, tracks their progress, and applies finished results to the
 * project as normal undoable edits (captions track, speech clip, processed
 * voice, cutout media swap, reframe keyframes).
 */
import { replaceSpeech, speechHash, staleSpeech } from '@core/text/speechLink'
import { setVoiceEffect } from '../audio/AudioEffectsSections'
import { create } from 'zustand'
import { cueOptionsFor, cuesForClip, insertCaptionTrack, quickCaptionLayout, segmentsToCues, type CaptionCue } from '@core/ai/captions'
import { CAPTION_STYLE_PRESETS, QUICK_CAPTION_STYLE, defaultWordStyle, type CaptionStylePreset } from '@core/text/words'
import { clearCaptionsInRange } from '@core/text/captionTools'
import { useTextStyles } from '../text/textStyles'
import { applyReframe, planReframe } from '@core/ai/reframe'
import { MAX_TRANSLATE_CHARS, addTranslatedTrack, translatableCues, type TranslationLayout } from '@core/ai/translate'
import { BODY_EFFECTS, applyBodyEffect, type BodyEffectId, type BodyEffectOptions } from '@core/effects/bodyEffects'
import { ASPECT_PRESETS, createAudioClip, createAudioProps } from '@core/model/factories'
import { exportSourcePath } from '@core/model/mediaPaths'
import { addClip, findOrCreateTrackFor } from '@core/timeline/operations'
import type { AspectPreset, AudioClip, Clip, ClipCutout, Id, ImageClip, MediaAsset, MediaClip, Project } from '@core/model/types'
import { cutoutSpanFor } from '@core/ai/cutout'
import { replaceClipMedia } from '@core/timeline/replaceMedia'
import type { AiJob, AiJobResult, AiJobSpec, AiModelId, AiStatus, CutoutSubject, InpaintStroke, ModelVerifyResult, Photo3dMotion, SourceSpan, TtsVoice, UpscaleFactor, VoicePresetId } from '@shared/ai'
import { editorStore } from '../../state/editor'
import { toast, useUi } from '../../state/ui'
import { api } from '../../platform/api'
import { importPaths } from '../library/importMedia'
import { pcmStore } from '../audio/pcmStore'

interface AiState {
  status: AiStatus | null
  voices: TtsVoice[]
  jobs: Record<string, AiJob>
}

export const useAi = create<AiState>()(() => ({ status: null, voices: [], jobs: {} }))

const waiters = new Map<string, (job: AiJob) => void>()
let subscribed = false

function ensureSubscribed(): void {
  if (subscribed) return
  subscribed = true
  api.ai.onJob((job) => {
    useAi.setState((s) => ({ jobs: { ...s.jobs, [job.id]: job } }))
    if (['done', 'failed', 'cancelled'].includes(job.state)) {
      const w = waiters.get(job.id)
      waiters.delete(job.id)
      w?.(job)
      if (job.kind === 'download') {
        void refreshStatus()
        // AI noise removal served the standard filter until now; read the neural version from here on.
        if (job.state === 'done') pcmStore.forget((k) => k.includes('|nn') || k.includes('|st'))
      }
    }
  })
}

export async function refreshStatus(): Promise<void> {
  ensureSubscribed()
  try {
    const [status, voices, jobs] = await Promise.all([api.ai.status(), api.ai.voices(), api.ai.listJobs()])
    useAi.setState((s) => ({ status, voices, jobs: { ...Object.fromEntries(jobs.map((j) => [j.id, j])), ...s.jobs } }))
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), 'error')
  }
}

/** Start a job and resolve with its result (null when cancelled; failures are toasted). */
async function runJob(spec: AiJobSpec, label: string): Promise<AiJobResult | null> {
  ensureSubscribed()
  const r = await api.ai.startJob(spec, label)
  if (!r.ok) {
    toast(r.error, 'error')
    return null
  }
  useAi.setState((s) => ({ jobs: { ...s.jobs, [r.value.id]: r.value } }))
  const final = await new Promise<AiJob>((resolve) => {
    const cur = useAi.getState().jobs[r.value.id]
    if (cur && ['done', 'failed', 'cancelled'].includes(cur.state)) resolve(cur)
    else waiters.set(r.value.id, resolve)
  })
  if (final.state === 'failed') toast(`${label} failed: ${final.error ?? 'unknown error'}`, 'error')
  return final.state === 'done' ? (final.result ?? null) : null
}

export function cancelAiJob(id: string): void {
  void api.ai.cancelJob(id)
}

export function clearFinishedJobs(): void {
  useAi.setState((s) => ({ jobs: Object.fromEntries(Object.entries(s.jobs).filter(([, j]) => j.state === 'queued' || j.state === 'running')) }))
}

export async function downloadModel(id: AiModelId): Promise<void> {
  const model = useAi.getState().status?.models.find((m) => m.id === id)
  const r = await runJob({ kind: 'download', modelId: id }, `Download ${model?.label ?? id}`)
  if (r) toast(`${model?.label ?? id} is ready`, 'success')
  await refreshStatus()
}

export async function deleteModel(id: AiModelId): Promise<void> {
  const r = await api.ai.deleteModel(id)
  if (!r.ok) toast(r.error, 'error')
  await refreshStatus()
}

/** Check an installed model's files against their checksums; returns the result shown in the panel. */
export async function verifyModel(id: AiModelId): Promise<ModelVerifyResult | null> {
  const model = useAi.getState().status?.models.find((m) => m.id === id)
  const r = await api.ai.verifyModel(id)
  if (!r.ok) {
    toast(r.error, 'error')
    return null
  }
  if (r.value.intact) toast(`${model?.label ?? id}: all ${r.value.files} files are intact`, 'success')
  else toast(`${model?.label ?? id}: ${r.value.problems[0]}${r.value.problems.length > 1 ? ` (+${r.value.problems.length - 1} more)` : ''}. Download it again to repair it.`, 'error')
  return r.value
}

/** AI-040: install a model from a folder (offline); files are checked against their checksums. */
export async function importModelFolder(id: AiModelId): Promise<boolean> {
  const model = useAi.getState().status?.models.find((m) => m.id === id)
  const r = await api.ai.importModel(id)
  if (!r.ok) {
    toast(`Could not install ${model?.label ?? id}: ${r.error}`, 'error')
    return false
  }
  if (!r.value) return false
  await refreshStatus()
  const how = r.value.checked === 'pinned' ? 'checksums match the published files' : r.value.checked === 'manifest' ? "checksums match the folder's list" : 'checksums recorded for Verify'
  toast(`${model?.label ?? id} installed from the folder (${r.value.files} file${r.value.files === 1 ? '' : 's'}; ${how})`, 'success')
  return true
}

/** Delete and download a model again (repairs a damaged install). */
export async function redownloadModel(id: AiModelId): Promise<void> {
  const r = await api.ai.deleteModel(id)
  if (!r.ok) {
    toast(r.error, 'error')
    return
  }
  await refreshStatus()
  await downloadModel(id)
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const project = (): Project => editorStore.getState().project
const fileName = (p: string) => p.split(/[\\/]/).pop() ?? p

function selectedClips(): Clip[] {
  const p = project()
  return editorStore
    .getState()
    .selection.clipIds.map((id) => p.clips[id])
    .filter((c): c is Clip => !!c)
}

function mediaOf(clip: Clip): MediaAsset | undefined {
  return 'mediaId' in clip ? project().media[clip.mediaId] : undefined
}

function spanOf(clip: MediaClip, asset: MediaAsset): SourceSpan {
  // A speed curve is normalised (its mean is the clip's speed), so the source span is duration × speed with or without one.
  return { path: exportSourcePath(asset), start: clip.sourceIn, duration: Math.round(clip.duration * clip.speed) }
}

/** The project's media asset for a generated file, importing it if needed. */
async function mediaForPath(path: string): Promise<MediaAsset | null> {
  const found = Object.values(project().media).find((m) => m.path === path)
  if (found) return found
  const [asset] = await importPaths([path], { quiet: true })
  return asset ?? Object.values(project().media).find((m) => m.path === path) ?? null
}

function audibleTargets(): { clip: MediaClip; asset: MediaAsset }[] {
  const p = project()
  const pick = (c: Clip) => {
    if (c.type !== 'video' && c.type !== 'audio') return null
    if (c.type === 'video' && c.audioDetached) return null
    const asset = p.media[c.mediaId]
    return asset?.hasAudio && !asset.missing ? { clip: c as MediaClip, asset } : null
  }
  const sel = selectedClips().map(pick).filter((x): x is { clip: MediaClip; asset: MediaAsset } => !!x)
  if (sel.length) return sel
  const audibleTracks = new Set(p.tracks.filter((t) => !t.muted && !t.hidden).map((t) => t.id))
  return Object.values(p.clips)
    .filter((c) => c.enabled && audibleTracks.has(c.trackId))
    .map(pick)
    .filter((x): x is { clip: MediaClip; asset: MediaAsset } => !!x)
    .sort((a, b) => a.clip.start - b.clip.start)
}

/** What auto captions would transcribe right now (for the panel's hint). */
export function captionScope(): { count: number; selected: boolean } {
  const selected = selectedClips().some((c) => c.type === 'video' || c.type === 'audio')
  return { count: audibleTargets().length, selected }
}

// ---------------------------------------------------------------------------
// Auto captions
// ---------------------------------------------------------------------------

export async function generateCaptions(opts: { modelId: AiModelId; language?: string; translate?: boolean; styleId?: string; length?: string; maxChars?: number | null; replace?: boolean; verbatim?: boolean; quick?: boolean }): Promise<void> {
  const targets = audibleTargets()
  if (!targets.length) {
    toast('Add a video or audio clip with sound first (or select the clips to caption)', 'error')
    return
  }
  const cues: CaptionCue[] = []
  for (const { clip, asset } of targets) {
    const r = await runJob({ kind: 'captions', modelId: opts.modelId, span: spanOf(clip, asset), language: opts.language || undefined, translate: opts.translate, ...(opts.verbatim ? { verbatim: true } : {}) }, `Captions for ${asset.name}`)
    if (!r) return
    if (r.kind !== 'captions') continue
    cues.push(...cuesForClip(segmentsToCues(r.segments, r.seconds, cueOptionsFor(opts.length ?? 'standard', opts.maxChars)), clip))
  }
  if (!cues.length) {
    toast('No speech was found', 'info')
    return
  }
  const st = editorStore.getState()
  const style = captionStyleFor(opts.styleId)
  const span = { start: Math.min(...targets.map((t) => t.clip.start)), end: Math.max(...targets.map((t) => t.clip.start + t.clip.duration)) }
  const res = st.apply('Auto captions', (p) => {
    // TX-035: regenerating replaces the old captions in the same span (same undo step).
    if (opts.replace) clearCaptionsInRange(p, span)
    return insertCaptionTrack(p, cues, 'Captions', style, opts.quick ? quickCaptionLayout(p.settings) : undefined)
  })
  if (res.ok) {
    st.select(res.value.clipIds.slice(0, 1))
    toast(`Added ${res.value.clipIds.length} captions. Click one to edit its text.`, 'success')
  } else toast(res.error, 'error')
}

/**
 * AI-003: translate a caption / subtitle track with an installed translation
 * model and add the result as a new subtitle track with the same cue times
 * (bilingual: stacked under the original; replace: original track hidden).
 */
export async function translateCaptions(opts: { trackId: Id; modelId: AiModelId; layout: TranslationLayout }): Promise<boolean> {
  const p0 = editorStore.getState().project
  let cues
  try {
    cues = translatableCues(p0, opts.trackId)
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), 'error')
    return false
  }
  if (!cues.length) {
    toast('That track has no captions to translate', 'error')
    return false
  }
  const ids = cues.map((c) => c.id)
  const track = p0.tracks.find((t) => t.id === opts.trackId)
  const r = await runJob({ kind: 'translate', modelId: opts.modelId, texts: cues.map((c) => c.text.content.slice(0, MAX_TRANSLATE_CHARS)) }, `Translating ${track?.name ?? 'captions'}`)
  if (!r || r.kind !== 'translate') return false
  const language = opts.modelId.split('-').pop() ?? ''
  const st = editorStore.getState()
  const res = st.apply('Translate captions', (p) => addTranslatedTrack(p, opts.trackId, ids, r.texts, { layout: opts.layout, language }))
  if (!res.ok) {
    toast(res.error, 'error')
    return false
  }
  toast(`Added ${res.value.clipIds.length} translated captions on a new track.`, 'success')
  return true
}

let quickRunning = false

/**
 * One-press captions (⌘P): transcribe the selected clips (or everything with
 * sound) into 2-3 word captions in the Classic look near the bottom third.
 * Shows the AI tab, where the job's progress and the speech models live.
 */
export async function quickCaptions(): Promise<void> {
  if (quickRunning) return toast('Captions are already being made')
  if (!audibleTargets().length) return toast('Add a video or audio clip with sound first', 'error')
  quickRunning = true
  try {
    useUi.getState().setLibraryTab('ai')
    if (!useAi.getState().status) await refreshStatus()
    const speech = (useAi.getState().status?.models ?? []).filter((m) => m.purpose === 'speech' && m.installed)
    const model = speech.find((m) => m.id === 'whisper-base') ?? speech[0]
    if (!model) return toast('Download a speech model in the AI tab first (Whisper Base is a good start), then press the shortcut again', 'error')
    toast('Making captions…')
    await generateCaptions({ modelId: model.id, styleId: QUICK_CAPTION_STYLE, length: 'short', replace: true, quick: true })
  } finally {
    quickRunning = false
  }
}

/** A built-in caption style, or one the user saved (`user:<id>`, TP-013). */
export function captionStyleFor(id: string | undefined): CaptionStylePreset | null {
  if (id?.startsWith('user:')) {
    const saved = useTextStyles.getState().styles.find((s) => s.id === id.slice(5))
    if (!saved) return null
    return { id: saved.id, label: saved.name, text: saved.style, wordStyle: saved.wordStyle ?? { ...defaultWordStyle('none') } }
  }
  return CAPTION_STYLE_PRESETS.find((p) => p.id === id) ?? null
}

// ---------------------------------------------------------------------------
// Text to speech
// ---------------------------------------------------------------------------

async function placeSpeech(text: string, at: number, opts: { voice?: string; rate?: number }, label: string, textClipId?: Id): Promise<Id | null> {
  const r = await runJob({ kind: 'tts', text, voice: opts.voice, rate: opts.rate }, label)
  if (!r || r.kind !== 'tts') return null
  const asset = await mediaForPath(r.path)
  if (!asset) return null
  const st = editorStore.getState()
  const res = st.apply('Add speech', (p) => {
    const draft = createAudioClip(asset, { trackId: '', start: at })
    draft.name = `Speech: ${text.slice(0, 30)}`
    // TX-030: remember which text this reads, so it can be updated after edits.
    if (textClipId) draft.ttsSource = { textClipId, ...(opts.voice ? { voice: opts.voice } : {}), ...(opts.rate ? { rate: opts.rate } : {}), contentHash: speechHash(text) }
    const track = findOrCreateTrackFor(p, 'audio', draft.start, draft.duration)
    return addClip(p, { ...draft, trackId: track.id }).id
  })
  if (!res.ok) {
    toast(res.error, 'error')
    return null
  }
  return res.value
}

/** Read the selected text clips (each at its own start), or `text` at the playhead. */
export async function speak(text: string, opts: { voice?: string; rate?: number; fromSelection: boolean }): Promise<void> {
  if (opts.fromSelection) {
    const texts = selectedClips().filter((c) => c.type === 'text')
    if (!texts.length) {
      toast('Select one or more text clips (or captions) to read out', 'error')
      return
    }
    const ids: Id[] = []
    for (const c of texts) {
      if (c.type !== 'text' || !c.text.content.trim()) continue
      const id = await placeSpeech(c.text.content, c.start, opts, `Speech for "${c.text.content.slice(0, 24)}"`, c.id)
      if (id) ids.push(id)
    }
    if (ids.length) toast(`Added ${ids.length} speech clip${ids.length > 1 ? 's' : ''}`, 'success')
    return
  }
  if (!text.trim()) {
    toast('Type the text to read out', 'error')
    return
  }
  const id = await placeSpeech(text, editorStore.getState().playhead, opts, `Speech "${text.slice(0, 24)}"`)
  if (id) {
    editorStore.getState().select([id])
    toast('Speech added at the playhead', 'success')
  }
}

/**
 * TX-030 "Update speech": regenerate the speech of a text clip whose text
 * changed, with the same voice and rate, and swap it in at the same start.
 * Importing the new file and swapping it are one undo step.
 */
export async function updateSpeech(textClipId: Id): Promise<boolean> {
  const p = project()
  const text = p.clips[textClipId]
  if (text?.type !== 'text') return false
  const stale = staleSpeech(p, text)
  if (!stale.length) return false
  const content = text.text.content
  if (!content.trim()) {
    toast('The text is empty; there is nothing to read out', 'error')
    return false
  }
  const key = `update-speech-${textClipId}-${Date.now()}`
  let done = 0
  for (const c of stale) {
    const src = c.ttsSource!
    const r = await runJob({ kind: 'tts', text: content, voice: src.voice, rate: src.rate }, `Update speech "${content.slice(0, 24)}"`)
    if (!r || r.kind !== 'tts') continue
    const existing = Object.values(project().media).find((m) => m.path === r.path)
    const asset = existing ?? (await importPaths([r.path], { quiet: true, mergeKey: key }))[0]
    if (!asset) continue
    const res = editorStore.getState().apply('Update speech', (p) => void replaceSpeech(p, c.id, asset.id, content), { mergeKey: key })
    if (!res.ok) toast(res.error, 'error')
    else done++
  }
  if (done) toast('Speech updated', 'success')
  return done > 0
}

// ---------------------------------------------------------------------------
// Voice changer
// ---------------------------------------------------------------------------

/**
 * Voice changer from the AI tab: sets the effect on the selected clips with
 * sound (non-destructive, AU-023; see features/audio/AudioEffectsSections.tsx).
 * A video whose sound was separated changes its separated audio clip.
 */
export async function applyVoiceEffect(preset: VoicePresetId | null, label: string): Promise<void> {
  const ids = selectedClips()
    .map((c) => {
      if (c.type === 'audio') return c
      if (c.type === 'video') return c.audioDetached ? Object.values(project().clips).find((a) => a.type === 'audio' && a.linkedClipId === c.id) ?? null : c
      return null
    })
    .filter((c): c is MediaClip => !!c && !!mediaOf(c)?.hasAudio)
    .map((c) => c.id)
  if (!ids.length) {
    toast('Select a clip with sound to change its voice', 'error')
    return
  }
  const ok = setVoiceEffect(ids, preset ? { preset, pitch: 0, timbre: 0, intensity: 1 } : null, preset ? `${label} voice` : 'Remove voice effect')
  if (ok) toast(preset ? `${label} voice on. Fine-tune it or pick None in the clip's Audio properties.` : 'Original voice back', 'success')
}

// ---------------------------------------------------------------------------
// Background removal (person cutout)
// ---------------------------------------------------------------------------

/**
 * MK-012: cut out the selected video / photo clips, non-destructively. The clip
 * keeps its original media (full resolution, its sound, its trim handles);
 * `visual.cutout` points at a transparent render made at the source's size
 * (up to 4096 px) of the whole file, or of the clip's span plus 10 s handles
 * for long videos. Switch it off and on in the clip's Cutout tab.
 */
export async function removeBackground(opts: { subject?: CutoutSubject; smoothing?: number; clipIds?: Id[] } = {}): Promise<void> {
  const pool = opts.clipIds ? opts.clipIds.map((id) => project().clips[id]).filter((c): c is Clip => !!c) : selectedClips()
  const targets = pool.filter((c) => (c.type === 'video' || c.type === 'image') && mediaOf(c)?.hasVideo !== false)
  if (!targets.length) {
    toast('Select a video or photo clip to remove its background', 'error')
    return
  }
  const subject: 'people' | 'object' = opts.subject === 'object' ? 'object' : 'people'
  for (const clip of targets) {
    const asset = mediaOf(clip)!
    const image = clip.type === 'image'
    const span: SourceSpan = image ? { path: exportSourcePath(asset), start: 0, duration: 0 } : { path: exportSourcePath(asset), ...cutoutSpanFor(clip as MediaClip, asset) }
    const smoothing = opts.smoothing !== undefined && !image ? opts.smoothing : undefined
    const r = await runJob(
      { kind: 'cutout', span, image, sourceSize: true, ...(subject === 'object' ? { subject: 'object' as const } : {}), ...(smoothing !== undefined ? { smoothing } : {}) },
      `Remove background: ${asset.name}`
    )
    if (!r || r.kind !== 'cutout') return
    const cutout: ClipCutout = {
      enabled: true,
      subject,
      ...(smoothing !== undefined ? { smoothing } : {}),
      path: r.path,
      startUs: span.start,
      endUs: span.start + span.duration,
      ...(r.width && r.height ? { width: r.width, height: r.height } : {})
    }
    const st = editorStore.getState()
    const res = st.apply('Remove background', (p) => {
      const c = p.clips[clip.id]
      if (!c || (c.type !== 'video' && c.type !== 'image') || c.mediaId !== asset.id) throw new Error('The clip changed while its background was being removed. Try again.')
      c.visual.cutout = cutout
    })
    if (res.ok) toast('Background removed. Switch it off or on in the clip’s Cutout tab; put another clip on a lower track to show behind it.', 'success')
    else toast(res.error, 'error')
  }
}

/** Switch a clip's background removal off / on (MK-012); the render is kept. */
export function setCutoutEnabled(clipId: Id, enabled: boolean): void {
  const r = editorStore.getState().apply(enabled ? 'Background removal on' : 'Background removal off', (p) => {
    const c = p.clips[clipId]
    if (!c || (c.type !== 'video' && c.type !== 'image') || !c.visual.cutout) throw new Error('This clip has no background removal')
    c.visual.cutout.enabled = enabled
  })
  if (!r.ok) toast(r.error, 'error')
}

/** Forget a clip's background removal (the clip shows its original picture). */
export function clearCutout(clipId: Id): void {
  const r = editorStore.getState().apply('Remove background removal', (p) => {
    const c = p.clips[clipId]
    if (c && (c.type === 'video' || c.type === 'image')) delete c.visual.cutout
  })
  if (!r.ok) toast(r.error, 'error')
}

// ---------------------------------------------------------------------------
// Body effects (built on the person cutout)
// ---------------------------------------------------------------------------

/** Cut out the player in the selected clip (cached per clip span) and build body effect `id` on top of it. */
export async function applyBodyEffectToSelection(id: BodyEffectId, opts: BodyEffectOptions = {}): Promise<void> {
  const def = BODY_EFFECTS.find((d) => d.id === id)!
  const clip = selectedClips().find((c) => (c.type === 'video' || c.type === 'image') && mediaOf(c)?.hasVideo !== false)
  if (!clip) {
    toast('Select a video or photo clip with a person in it', 'error')
    return
  }
  const asset = mediaOf(clip)!
  const image = clip.type === 'image'
  const span: SourceSpan = image ? { path: exportSourcePath(asset), start: 0, duration: 0 } : spanOf(clip as MediaClip, asset)
  // Person model first; without it, an installed general-object model finds the subject (AI-028).
  const models = useAi.getState().status?.models ?? []
  const people = models.some((m) => m.id === 'modnet' && m.installed)
  const object = !people && models.some((m) => m.purpose === 'object' && m.installed)
  const r = await runJob({ kind: 'cutout', span, image, ...(object ? { subject: 'object' as const } : {}) }, `${def.name}: ${asset.name}`)
  if (!r || r.kind !== 'cutout') return
  const out = await mediaForPath(r.path)
  if (!out) return
  const res = editorStore.getState().apply(def.name, (p) => {
    const c = p.clips[clip.id]
    if (!c || (c.type !== 'video' && c.type !== 'image') || c.mediaId !== asset.id) throw new Error('The clip changed while the player was being cut out. Try again.')
    return applyBodyEffect(p, clip.id, out.id, id, opts)
  })
  if (res.ok) toast(`${def.name} added. Its layers are grouped with the clip; select a layer to fine-tune it.`, 'success')
  else toast(res.error, 'error')
}

// ---------------------------------------------------------------------------
// Auto reframe
// ---------------------------------------------------------------------------

export async function autoReframe(aspect: Exclude<AspectPreset, 'custom'>, smoothing: number): Promise<void> {
  const st0 = editorStore.getState()
  if (st0.project.settings.aspectPreset !== aspect) {
    const size = ASPECT_PRESETS[aspect]
    const r = st0.apply(`Aspect ratio ${aspect}`, (p) => {
      p.settings.aspectPreset = aspect
      p.settings.width = size.width
      p.settings.height = size.height
    })
    if (!r.ok) {
      toast(r.error, 'error')
      return
    }
  }
  const p0 = project()
  let targets = selectedClips().filter((c): c is Extract<Clip, { type: 'video' }> => c.type === 'video')
  if (!targets.length) {
    const visible = new Set(p0.tracks.filter((t) => !t.hidden && t.kind === 'video').map((t) => t.id))
    targets = Object.values(p0.clips).filter((c): c is Extract<Clip, { type: 'video' }> => c.type === 'video' && c.enabled && visible.has(c.trackId))
  }
  if (!targets.length) {
    toast(`Canvas set to ${aspect}. Add a video clip to reframe it.`, 'info')
    return
  }
  let done = 0
  for (const clip of targets) {
    const asset = mediaOf(clip)
    if (!asset || asset.missing) continue
    const r = await runJob({ kind: 'reframe', span: spanOf(clip, asset), samplesPerSecond: 4 }, `Auto reframe: ${asset.name}`)
    if (!r) return
    if (r.kind !== 'reframe') continue
    const st = editorStore.getState()
    const res = st.apply('Auto reframe', (p) => {
      const c = p.clips[clip.id]
      if (!c || c.type !== 'video') throw new Error('The clip was removed while it was being analysed')
      const plan = planReframe(c, r.samples, r.width, r.height, p.settings.width, p.settings.height, { smoothing })
      applyReframe(p, c.id, plan)
      return plan.x.length + plan.y.length
    })
    if (!res.ok) toast(res.error, 'error')
    else {
      done++
      if (r.method === 'motion') toast('Reframed by following motion. Download the person cutout model (or an object cutout model) to follow the subject more precisely.', 'info')
    }
  }
  if (done) toast(`Reframed ${done} clip${done > 1 ? 's' : ''} for ${aspect}`, 'success')
}

// ---------------------------------------------------------------------------
// Upscale (Real-ESRGAN) and object removal (LaMa): new media swapped in, one undo step
// ---------------------------------------------------------------------------

function pictureTargets(): VisualMediaClip[] {
  return selectedClips().filter((c): c is VisualMediaClip => (c.type === 'video' || c.type === 'image') && mediaOf(c)?.hasVideo !== false && !mediaOf(c)?.missing)
}

type VisualMediaClip = Extract<Clip, { type: 'video' | 'image' }>

/** Job span of a picture clip: the whole photo, or the video's used source range. */
function pictureSpan(clip: VisualMediaClip, asset: MediaAsset): { span: SourceSpan; image: boolean } {
  const image = clip.type === 'image'
  return { image, span: image ? { path: exportSourcePath(asset), start: 0, duration: 0 } : spanOf(clip as MediaClip, asset) }
}

/** Swap a clip's media for a generated file (new picture of the same span) as one undoable edit. */
async function swapInResult(clip: VisualMediaClip, asset: MediaAsset, path: string, label: string, suffix: string): Promise<boolean> {
  const out = await mediaForPath(path)
  if (!out) return false
  const res = editorStore.getState().apply(label, (p) => {
    const c = p.clips[clip.id]
    if (!c || (c.type !== 'video' && c.type !== 'image') || c.mediaId !== asset.id) throw new Error(`The clip changed while it was being processed (${label}). Try again.`)
    c.mediaId = out.id
    if (c.type === 'video') c.sourceIn = 0
    c.name = `${c.name.replace(/ \((upscaled \d×|object removed)\)$/, '')} (${suffix})`
  })
  if (!res.ok) toast(res.error, 'error')
  return res.ok
}

/** PH-013 / VE-031 / AI-023: upscale the selected photos and videos 2× or 4× (capped at 4K for video). */
export async function upscaleSelection(factor: UpscaleFactor): Promise<void> {
  const targets = pictureTargets()
  if (!targets.length) {
    toast('Select a video or photo clip to upscale', 'error')
    return
  }
  if (!useAi.getState().status?.models.some((m) => m.id === 'realesr-general-x4v3' && m.installed)) {
    toast('Download the Real-ESRGAN upscaler in the AI panel first', 'error')
    return
  }
  for (const clip of targets) {
    const asset = mediaOf(clip)!
    const { span, image } = pictureSpan(clip, asset)
    const r = await runJob({ kind: 'upscale', span, image, factor }, `Upscale ${factor}×: ${asset.name}`)
    if (!r || r.kind !== 'upscale') return
    if (await swapInResult(clip, asset, r.path, `Upscale ${factor}×`, `upscaled ${factor}×`)) toast(`${asset.name} upscaled ${factor}×. Undo puts the original back.`, 'success')
  }
}

/** PH-011 / AI-030: fill in the brushed area of a photo, or of every frame of a video clip. */
export async function removeObject(clipId: Id, strokes: InpaintStroke[]): Promise<boolean> {
  const clip = project().clips[clipId]
  if (!clip || (clip.type !== 'video' && clip.type !== 'image')) {
    toast('Select a video or photo clip', 'error')
    return false
  }
  if (!strokes.length) {
    toast('Paint over what you want to remove first', 'error')
    return false
  }
  const asset = mediaOf(clip)
  if (!asset) return false
  const { span, image } = pictureSpan(clip, asset)
  const r = await runJob({ kind: 'inpaint', span, image, strokes }, `Remove object: ${asset.name}`)
  if (!r || r.kind !== 'inpaint') return false
  const ok = await swapInResult(clip, asset, r.path, 'Remove object', 'object removed')
  if (ok) toast('Object removed. Undo puts the original back.', 'success')
  return ok
}

/** PH-024: turn the selected photo clips into "3D photo" videos (depth parallax), same place and length (≤ 20 s). */
export async function photo3dSelection(motion: Photo3dMotion, amount = 1): Promise<void> {
  const targets = selectedClips().filter((c): c is ImageClip => c.type === 'image' && !mediaOf(c)?.missing)
  if (!targets.length) {
    toast('Select a photo clip to turn into a 3D photo', 'error')
    return
  }
  if (!useAi.getState().status?.models.some((m) => m.id === 'depth-anything-v2-small' && m.installed)) {
    toast('Download the Depth Anything model in the AI panel first', 'error')
    return
  }
  for (const clip of targets) {
    const asset = mediaOf(clip)!
    const seconds = Math.min(20, Math.max(1, Math.round((clip.duration / 1e6) * 30) / 30))
    const r = await runJob({ kind: 'photo3d', span: { path: exportSourcePath(asset), start: 0, duration: 0 }, seconds, motion, amount }, `3D photo: ${asset.name}`)
    if (!r || r.kind !== 'photo3d') return
    const out = await mediaForPath(r.path)
    if (!out) return
    const res = editorStore.getState().apply('3D photo', (p) => {
      const c = p.clips[clip.id]
      if (!c || c.type !== 'image' || c.mediaId !== asset.id) throw new Error('The clip changed while the 3D photo was being made. Try again.')
      const rr = replaceClipMedia(p, c.id, out.id)
      p.clips[c.id].name = `${asset.name} (3D)`
      return rr
    })
    if (res.ok) toast(res.value.warning ?? 'Photo turned into a 3D video. Undo puts the photo back.', res.value.warning ? 'info' : 'success')
    else toast(res.error, 'error')
  }
}
