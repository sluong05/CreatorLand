import { describe, expect, it } from 'vitest'
import { createEditorStore } from '@core/store/editorStore'
import { validateProject } from '@core/model/validate'
import { previewSourcePath, exportSourcePath } from '@core/model/mediaPaths'
import { checkRelink, childFolders, createFolder, deleteFolder, folderPath, mediaUsedUntil, moveFolder, moveMediaToFolder, queryMedia, relinkMedia, renameFolder, renameMedia } from '@core/media/library'
import { addClip } from '@core/timeline/operations'
import { createClipForMedia } from '@core/model/factories'
import { S, audioMedia, baseProject, imageMedia, videoMedia, videoTrack } from './fixtures'

describe('media folders', () => {
  it('creates, nests, renames with unique names and deletes without losing media', () => {
    const p = baseProject()
    const a = createFolder(p, 'Footage')
    const b = createFolder(p, 'Footage')
    expect(b.name).toBe('Footage 2')
    const inner = createFolder(p, 'Day 1', a.id)
    moveMediaToFolder(p, ['med_v'], inner.id)
    expect(folderPath(p, inner.id).map((f) => f.name)).toEqual(['Footage', 'Day 1'])
    expect(() => moveFolder(p, a.id, inner.id)).toThrow(/itself/)
    renameFolder(p, b.id, 'footage')
    expect(p.mediaFolders[b.id].name).toBe('footage 2')
    deleteFolder(p, a.id)
    expect(p.mediaFolders[inner.id].parentId).toBeNull()
    expect(p.media.med_v.folderId).toBe(inner.id)
    deleteFolder(p, inner.id)
    expect(p.media.med_v.folderId).toBeNull()
    expect(childFolders(p, null).map((f) => f.name)).toEqual(['footage 2'])
    expect(validateProject(p)).toEqual([])
  })
  it('renames media display names only', () => {
    const p = baseProject()
    renameMedia(p, 'med_v', '  Tennis final  ')
    expect(p.media.med_v.name).toBe('Tennis final')
    expect(p.media.med_v.path).toBe('/tmp/med_v.mp4')
    expect(() => renameMedia(p, 'med_v', ' ')).toThrow()
  })
})

describe('queryMedia', () => {
  const p = baseProject()
  p.media.med_v.name = 'b-roll 10.mp4'
  p.media.med_a.name = 'B-roll 9.mp3'
  p.media.med_i.name = 'logo.png'
  p.media.med_i.importedAt = '2026-02-01T00:00:00.000Z'
  p.media.med_a.missing = true
  p.media.med_a.fileSize = 5000
  it('searches, filters and sorts', () => {
    expect(queryMedia(p, { query: 'ROLL', sort: 'name' }).map((m) => m.id)).toEqual(['med_a', 'med_v'])
    expect(queryMedia(p, { filter: 'image' }).map((m) => m.id)).toEqual(['med_i'])
    expect(queryMedia(p, { filter: 'missing' }).map((m) => m.id)).toEqual(['med_a'])
    expect(queryMedia(p, { sort: 'date' })[0].id).toBe('med_i')
    expect(queryMedia(p, { sort: 'duration' })[0].id).toBe('med_a')
    expect(queryMedia(p, { sort: 'size' })[0].id).toBe('med_a')
    expect(queryMedia(p, { sort: 'type' }).map((m) => m.kind)).toEqual(['video', 'image', 'audio'])
    expect(queryMedia(p, { kinds: ['audio'] })).toHaveLength(1)
  })
  it('limits to a folder unless searching everywhere', () => {
    const q = baseProject()
    const f = createFolder(q, 'F')
    moveMediaToFolder(q, ['med_i'], f.id)
    expect(queryMedia(q, { folderId: null })).toHaveLength(2)
    expect(queryMedia(q, { folderId: f.id })).toHaveLength(1)
    expect(queryMedia(q, {})).toHaveLength(3)
  })
})

describe('relink', () => {
  it('rejects wrong kinds and files shorter than what the timeline uses', () => {
    const p = baseProject()
    addClip(p, { ...createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 }), duration: S(8) })
    const used = mediaUsedUntil(p, 'med_v')
    expect(used).toBe(S(8))
    const base = { path: '/new/clip.mp4', kind: 'video' as const, fileSize: 1, fileMtimeMs: 1, hasVideo: true, hasAudio: true }
    expect(checkRelink(p.media.med_v, { ...base, kind: 'audio', duration: S(10) }, used).error).toMatch(/video/)
    expect(checkRelink(p.media.med_v, { ...base, duration: S(5) }, used).error).toMatch(/shorter/)
    expect(checkRelink(p.media.med_v, { ...base, duration: S(9), width: 1280, height: 720 }, used).warnings).toHaveLength(2)
    expect(checkRelink(p.media.med_v, { ...base, duration: S(10), width: 1920, height: 1080 }, used)).toEqual({ warnings: [] })
  })
  it('updates the asset in place and keeps clips valid', () => {
    const p = baseProject()
    p.media.med_v.missing = true
    p.media.med_v.proxyPath = '/cache/old.mp4'
    addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 }))
    relinkMedia(p, 'med_v', { path: '/new/clip.mp4', kind: 'video', fileSize: 9, fileMtimeMs: 2, duration: S(10), hasVideo: true, hasAudio: true })
    expect(p.media.med_v.path).toBe('/new/clip.mp4')
    expect(p.media.med_v.missing).toBeUndefined()
    expect(p.media.med_v.proxyPath).toBeUndefined()
    expect(validateProject(p)).toEqual([])
  })
})

describe('media source paths', () => {
  it('prefers proxy (preview only), then conversion, then original', () => {
    const v = videoMedia('v', 10, { proxyPath: '/c/p.mp4', convertedPath: '/c/x.mp4' })
    expect(previewSourcePath(v, { useProxies: true })).toBe('/c/p.mp4')
    expect(previewSourcePath(v)).toBe('/c/x.mp4')
    expect(exportSourcePath(v)).toBe(v.path)
    const heic = { ...imageMedia('h'), path: '/a/IMG.HEIC', convertedPath: '/c/h.png' }
    expect(exportSourcePath(heic)).toBe('/c/h.png')
    expect(previewSourcePath(audioMedia())).toBe('/tmp/med_a.mp3')
  })
})

describe('editorStore.patchMedia', () => {
  it('updates derived fields everywhere without an undo step', () => {
    const st = createEditorStore(baseProject())
    st.getState().apply('Rename', (p) => renameMedia(p, 'med_v', 'X'))
    const undoDepth = st.getState().history.past.length
    st.getState().patchMedia('med_v', { proxyPath: '/c/p.mp4' })
    expect(st.getState().history.past.length).toBe(undoDepth)
    expect(st.getState().project.media.med_v.proxyPath).toBe('/c/p.mp4')
    st.getState().undo()
    expect(st.getState().project.media.med_v.name).toBe('med_v.mp4')
    expect(st.getState().project.media.med_v.proxyPath).toBe('/c/p.mp4')
    st.getState().patchMedia('med_v', { proxyPath: undefined })
    st.getState().redo()
    expect(st.getState().project.media.med_v.proxyPath).toBeUndefined()
    expect(st.getState().project.media.med_v.name).toBe('X')
  })
})
