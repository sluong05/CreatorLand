import { describe, expect, it } from 'vitest'
import { createProject, importSubtitleCues, type TextClip } from '@core/index'
import { createEditorStore } from '../../src/core/store/editorStore'
import { addTranslatedTrack, cueTimes, translatableCues, TRANSLATION_PAIRS } from '@core/ai/translate'
import { MODEL_SPECS } from '../../src/main/ai/models'
import { validateSpec } from '../../src/main/ai/validate'
import { runTask } from '../../src/main/ai/tasks'
import { fakeEngines } from '../../src/main/ai/fakeEngines'

const cues = [
  { start: 0, end: 1_500_000, text: 'Hello there' },
  { start: 1_500_000, end: 3_000_000, text: 'How are you?' },
  { start: 4_000_000, end: 5_000_000, text: 'Bye' }
]

function setup() {
  const p = createProject()
  const r = importSubtitleCues(p, cues, { name: 'Captions' })
  return { p, trackId: r.trackId, ids: r.clipIds }
}

describe('caption translation (AI-003)', () => {
  it('bilingual: a new subtitle track with the same cue times, stacked under the original', () => {
    const { p, trackId, ids } = setup()
    const r = addTranslatedTrack(p, trackId, ids, ['Hola', '¿Cómo estás?', 'Adiós'], { layout: 'bilingual', language: 'es' })
    expect(cueTimes(p, r.trackId)).toEqual(cueTimes(p, trackId))
    const t = p.tracks.find((x) => x.id === r.trackId)!
    expect(t.subtitles).toBe(true)
    expect(t.name).toBe('Captions (Spanish)')
    const a = p.clips[ids[0]] as TextClip
    const b = p.clips[r.clipIds[0]] as TextClip
    expect(b.text.content).toBe('Hola')
    expect(b.text.words).toBeUndefined()
    expect(b.text.fontSize).toBeLessThan(a.text.fontSize)
    // Original at the bottom (0.88): no room under it, so it was lifted and the translation took its place.
    expect(r.moved).toBe(3)
    expect(b.visual.transform.y).toBeCloseTo(0.88, 5)
    expect(a.visual.transform.y).toBeLessThan(0.88)
    expect(p.tracks.find((x) => x.id === trackId)!.hidden).toBe(false)
  })

  it('bilingual with room below keeps the original where it is', () => {
    const { p, trackId, ids } = setup()
    for (const id of ids) (p.clips[id] as TextClip).visual.transform.y = 0.5
    const r = addTranslatedTrack(p, trackId, ids, ['a', 'b', 'c'], { layout: 'bilingual', language: 'fr' })
    expect(r.moved).toBe(0)
    expect((p.clips[r.clipIds[0]] as TextClip).visual.transform.y).toBeGreaterThan(0.5)
  })

  it('translation only hides the original track; empty translations are left out', () => {
    const { p, trackId, ids } = setup()
    const r = addTranslatedTrack(p, trackId, ids, ['Hallo', '', 'Tschüss'], { layout: 'replace', language: 'de' })
    expect(r.clipIds).toHaveLength(2)
    expect(p.tracks.find((x) => x.id === trackId)!.hidden).toBe(true)
    expect((p.clips[r.clipIds[0]] as TextClip).visual.transform.y).toBeCloseTo(0.88, 5)
  })

  it('refuses mismatched / empty results and non-text tracks, without leaving a track behind', () => {
    const { p, trackId, ids } = setup()
    const n = p.tracks.length
    expect(() => addTranslatedTrack(p, trackId, ids, ['x'], { layout: 'bilingual', language: 'es' })).toThrow()
    expect(() => addTranslatedTrack(p, trackId, ids, ['', ' ', ''], { layout: 'bilingual', language: 'es' })).toThrow('Nothing was translated')
    expect(p.tracks.length).toBe(n)
    const video = p.tracks.find((t) => t.kind === 'video')!
    expect(() => translatableCues(p, video.id)).toThrow()
  })

  it('is one undoable edit', () => {
    const { p, trackId, ids } = setup()
    const store = createEditorStore(p)
    const before = store.getState().project.tracks.length
    const res = store.getState().apply('Translate captions', (d) => addTranslatedTrack(d, trackId, ids, ['1', '2', '3'], { layout: 'replace', language: 'es' }))
    expect(res.ok).toBe(true)
    expect(store.getState().project.tracks.length).toBe(before + 1)
    store.getState().undo()
    expect(store.getState().project.tracks.length).toBe(before)
    expect(store.getState().project.tracks.find((t) => t.id === trackId)!.hidden).toBe(false)
  })

  it('catalog has an optional, licence-labelled model per language pair; jobs are validated', async () => {
    for (const pair of TRANSLATION_PAIRS) {
      const s = MODEL_SPECS.find((m) => m.id === `opus-mt-${pair.from}-${pair.to}`)!
      expect(s.purpose).toBe('translate')
      expect(s.license).toMatch(/CC-BY-4.0/)
    }
    expect(() => validateSpec({ kind: 'translate', modelId: 'whisper-base', texts: ['a'] })).toThrow()
    expect(() => validateSpec({ kind: 'translate', modelId: 'opus-mt-en-es', texts: [] })).toThrow()
    expect(() => validateSpec({ kind: 'translate', modelId: 'opus-mt-en-es', texts: ['x'.repeat(5000)] })).toThrow()
    expect(validateSpec({ kind: 'translate', modelId: 'opus-mt-en-es', texts: ['a'] })).toEqual({ kind: 'translate', modelId: 'opus-mt-en-es', texts: ['a'] })
    // The main-process-only enhance job is never accepted from the renderer.
    expect(() => validateSpec({ kind: 'enhance', input: '/etc/passwd', output: '/tmp/x', strength: 1, frames: 1 })).toThrow()
    // Without the model installed the job refuses to run.
    const ac = new AbortController()
    await expect(runTask({ kind: 'translate', modelId: 'opus-mt-en-es', texts: ['a'] }, { engines: fakeEngines(), signal: ac.signal, progress: () => undefined })).rejects.toThrow(/not downloaded/)
  })
})
