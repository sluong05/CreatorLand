import { describe, expect, it } from 'vitest'
import { addClip, createClipForMedia, createEditorStore, isDirty, moveClip } from '@core/index'
import { S, baseProject, videoTrack } from './fixtures'

function setup() {
  const store = createEditorStore(baseProject())
  const r = store.getState().apply('Add clip', (p) => addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 })).id)
  if (!r.ok) throw new Error(r.error)
  return { store, clipId: r.value }
}

describe('editor store', () => {
  it('applies, undoes and redoes', () => {
    const { store, clipId } = setup()
    const s = store.getState
    s().apply('Move', (p) => moveClip(p, clipId, S(2)))
    expect(s().project.clips[clipId].start).toBe(S(2))
    expect(s().undo()).toBe('Move')
    expect(s().project.clips[clipId].start).toBe(0)
    expect(s().undo()).toBe('Add clip')
    expect(s().project.clips[clipId]).toBeUndefined()
    expect(s().undo()).toBeNull()
    s().redo()
    s().redo()
    expect(s().project.clips[clipId].start).toBe(S(2))
    expect(s().redo()).toBeNull()
  })

  it('returns errors without changing state or history', () => {
    const { store } = setup()
    const before = store.getState().project
    const r = store.getState().apply('Bad', () => {
      throw new Error('nope')
    })
    expect(r).toEqual({ ok: false, error: 'nope' })
    expect(store.getState().project).toBe(before)
    expect(store.getState().history.past).toHaveLength(1)
  })

  it('merges consecutive applies with the same mergeKey into one undo step', () => {
    const { store, clipId } = setup()
    const s = store.getState
    for (let i = 1; i <= 5; i++) s().apply('Drag', (p) => moveClip(p, clipId, S(i)), { mergeKey: 'drag-1' })
    expect(s().history.past).toHaveLength(2)
    s().undo()
    expect(s().project.clips[clipId].start).toBe(0)
  })

  it('keeps previous snapshots immutable (structural sharing)', () => {
    const { store, clipId } = setup()
    const p0 = store.getState().project
    store.getState().apply('Move', (p) => moveClip(p, clipId, S(3)))
    expect(p0.clips[clipId].start).toBe(0)
    expect(Object.isFrozen(store.getState().project)).toBe(true)
    expect(store.getState().project.media).toBe(p0.media)
  })

  it('tracks dirty state and prunes selection', () => {
    const { store, clipId } = setup()
    const s = store.getState
    expect(isDirty(s())).toBe(true)
    s().markSaved('/x.creatorland')
    expect(isDirty(s())).toBe(false)
    s().select([clipId])
    s().undo()
    expect(s().selection.clipIds).toEqual([])
    expect(isDirty(s())).toBe(true)
  })

  it('copy/paste, duplicate, split and delete selection', () => {
    const { store, clipId } = setup()
    const s = store.getState
    s().select([clipId])
    expect(s().copySelection()).toBe(1)
    s().setPlayhead(S(10))
    expect(s().paste().ok).toBe(true)
    expect(Object.keys(s().project.clips)).toHaveLength(2)
    s().select([clipId])
    s().setPlayhead(S(4))
    const split = s().splitAtPlayhead()
    if (!split.ok) throw new Error(split.error)
    expect(split.ok && split.value).toHaveLength(1)
    s().selectAll()
    s().deleteSelection()
    expect(Object.keys(s().project.clips)).toHaveLength(0)
    s().undo()
    expect(Object.keys(s().project.clips)).toHaveLength(3)
  })
})
