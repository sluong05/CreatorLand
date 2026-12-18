/**
 * Reliability of saving and crash recovery: crash-safe writes, ordering of
 * snapshot writes and clears, damaged and stale snapshots, backups, and a real
 * process killed (SIGKILL) in the middle of writing over and over.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createClipForMedia, createProject } from '../../src/core/model/factories'
import { addClip } from '../../src/core/timeline/operations'
import type { MediaAsset, Project } from '../../src/core/model/types'
import { AutosaveStore, RecentList } from '../../src/main/persistence/autosave'
import { KeyedQueue, writeFileAtomic } from '../../src/main/persistence/durableFs'
import { listProjects, readProjectFile, writeProjectFile } from '../../src/main/persistence/projectFiles'
import { VersionStore } from '../../src/main/persistence/versions'

const root = mkdtempSync(join(tmpdir(), 'cl-harden-'))
let n = 0
const fresh = (name: string) => {
  const d = join(root, `${name}-${++n}`)
  mkdirSync(d, { recursive: true })
  return d
}
const tempFiles = (dir: string) => readdirSync(dir).filter((f) => f.endsWith('.tmp'))

function media(path: string): MediaAsset {
  return { id: 'med_v', kind: 'video', path, name: 'a.mp4', folderId: null, importedAt: '2026-01-01T00:00:00.000Z', fileSize: 4, fileMtimeMs: 0, duration: 10_000_000, width: 3840, height: 2160, fps: 30, hasVideo: true, hasAudio: true }
}
function project(name = 'Long 4K'): Project {
  const p = createProject(name)
  p.media.med_v = media('/footage/a.mp4')
  addClip(p, createClipForMedia(p.media.med_v, { trackId: p.tracks.find((t) => t.kind === 'video')!.id, start: 0 }))
  return p
}
const withName = (p: Project, name: string): Project => ({ ...JSON.parse(JSON.stringify(p)), name })

describe('crash-safe writes', () => {
  it('replaces a file and leaves no temp files', async () => {
    const d = fresh('atomic')
    const f = join(d, 'x.json')
    await writeFileAtomic(f, 'one')
    await writeFileAtomic(f, 'two')
    expect(readFileSync(f, 'utf8')).toBe('two')
    expect(tempFiles(d)).toEqual([])
  })
  it('keeps the old file and cleans up when the write fails before the swap', async () => {
    const d = fresh('atomic-fail')
    const f = join(d, 'x.json')
    await writeFileAtomic(f, 'good')
    await expect(writeFileAtomic(f, 'bad', async () => { throw new Error('verify failed') })).rejects.toThrow('verify failed')
    expect(readFileSync(f, 'utf8')).toBe('good')
    expect(readdirSync(d)).toEqual(['x.json'])
  })
  it('runs queued tasks per key in order, even after a failure', async () => {
    const q = new KeyedQueue()
    const seen: string[] = []
    const slow = (ms: number, v: string, fail = false) => () => new Promise<void>((res, rej) => setTimeout(() => (seen.push(v), fail ? rej(new Error(v)) : res()), ms))
    const all = [q.run('a', slow(30, 'a1')), q.run('a', slow(1, 'a2', true)).catch(() => undefined), q.run('a', slow(1, 'a3')), q.run('b', slow(5, 'b1'))]
    await Promise.all(all)
    expect(seen.filter((s) => s.startsWith('a'))).toEqual(['a1', 'a2', 'a3'])
    expect(seen.indexOf('b1')).toBeLessThan(seen.indexOf('a1'))
    await q.idle()
  })
})

describe('recovery snapshots', () => {
  it('many overlapping snapshot writes end with the newest, readable, and no temp files', async () => {
    const d = fresh('overlap')
    const store = new AutosaveStore(d)
    const p = project()
    await Promise.all(Array.from({ length: 25 }, (_, i) => store.write(withName(p, `edit ${i}`), null)))
    expect((await store.read(p.id)).project.name).toBe('edit 24')
    expect(tempFiles(d)).toEqual([])
  })
  it('a snapshot written just before a save is cleared by it, never left behind', async () => {
    const d = fresh('order')
    const store = new AutosaveStore(d)
    const p = project()
    const w = store.write(p, null)
    const c = store.clear(p.id)
    await Promise.all([w, c])
    expect(await store.list()).toEqual([])
    expect(readdirSync(d).filter((f) => f.endsWith('.json'))).toEqual([])
  })
  it('skips rewriting an unchanged snapshot', async () => {
    const store = new AutosaveStore(fresh('skip'))
    const p = project()
    expect(await store.write(p, null)).toBe(true)
    expect(await store.write(p, null)).toBe(false)
    expect(await store.write(withName(p, 'changed'), null)).toBe(true)
    await store.clear(p.id)
    expect(await store.write(withName(p, 'changed'), null)).toBe(true)
  })
  it('falls back to the previous snapshot when the newest is damaged', async () => {
    const d = fresh('prev')
    const store = new AutosaveStore(d)
    const p = project()
    await store.write(withName(p, 'older'), null)
    await store.write(withName(p, 'newest'), null)
    writeFileSync(join(d, `${p.id}.json`), '{"savedAt":"2026-')
    const [s] = await store.list()
    expect(s).toMatchObject({ projectId: p.id, name: 'older', fromPrevious: true, newerThanFile: true })
    expect((await store.read(p.id)).project.name).toBe('older')
  })
  it('recovers when a crash hit between rotating and replacing (only the previous snapshot exists)', async () => {
    const d = fresh('between')
    const store = new AutosaveStore(d)
    const p = project()
    writeFileSync(join(d, `${p.id}.prev.json`), JSON.stringify({ savedAt: new Date().toISOString(), projectPath: null, project: withName(p, 'kept') }))
    expect((await store.list())[0]).toMatchObject({ name: 'kept', fromPrevious: true })
  })
  it('moves unreadable snapshots aside instead of deleting them, and leaves newer-format ones alone', async () => {
    const d = fresh('damaged')
    writeFileSync(join(d, 'prj_garbage.json'), 'not json at all')
    const newer = JSON.stringify({ savedAt: new Date().toISOString(), projectPath: null, project: { ...project(), schemaVersion: 999 } })
    writeFileSync(join(d, 'prj_future.json'), newer)
    const store = new AutosaveStore(d)
    expect(await store.list()).toEqual([])
    expect(existsSync(join(d, 'prj_garbage.json'))).toBe(false)
    expect(readdirSync(join(d, 'Damaged')).some((f) => f.endsWith('prj_garbage.json'))).toBe(true)
    expect(readFileSync(join(d, 'prj_future.json'), 'utf8')).toBe(newer)
  })
  it('a snapshot with exactly the saved content is stale even if written after the save', async () => {
    const d = fresh('race')
    const store = new AutosaveStore(join(d, 'auto'))
    const p = project()
    const file = join(d, 'Long 4K.cland')
    await writeProjectFile(file, p)
    await new Promise((r) => setTimeout(r, 20))
    // The renderer's snapshot raced the save and landed after it (same work, newer clock).
    await store.write({ ...p, updatedAt: new Date().toISOString() }, file)
    expect((await store.list())[0].newerThanFile).toBe(false)
    // Real unsaved work after the save is offered.
    await store.write(withName(p, 'renamed after save'), file)
    expect((await store.list())[0].newerThanFile).toBe(true)
  })
  it('offers a snapshot whose project file was deleted or never written', async () => {
    const d = fresh('nofile')
    const store = new AutosaveStore(d)
    const p = project()
    await store.write(p, join(d, 'gone.cland'))
    expect((await store.list())[0].newerThanFile).toBe(true)
  })
  it('recent list survives a damaged file', async () => {
    const f = join(fresh('recent'), 'recent.json')
    writeFileSync(f, '["/a.cland", ')
    const r = new RecentList(f)
    expect(await r.get()).toEqual([])
    await r.add('/b.cland')
    expect(await r.get()).toEqual(['/b.cland'])
  })
})

describe('project files', () => {
  it('a damaged project file never replaces the good backup', async () => {
    const d = fresh('bak')
    const file = join(d, 'P.cland')
    const p = project('First')
    await writeProjectFile(file, p)
    await writeProjectFile(file, withName(p, 'Second'))
    expect(JSON.parse(readFileSync(`${file}.bak`, 'utf8')).name).toBe('First')
    writeFileSync(file, '') // e.g. zeroed by a power cut on an old version
    await writeProjectFile(file, withName(p, 'Third'))
    expect(JSON.parse(readFileSync(`${file}.bak`, 'utf8')).name).toBe('First')
    expect((await readProjectFile(file)).project.name).toBe('Third')
  })
  it('overlapping saves to one file end with a valid file and no temp files', async () => {
    const d = fresh('concurrent')
    const file = join(d, 'P.cland')
    const p = project()
    await Promise.all(Array.from({ length: 12 }, (_, i) => writeProjectFile(file, withName(p, `v${i}`))))
    expect((await readProjectFile(file)).project.name).toBe('v11')
    expect(tempFiles(d)).toEqual([])
  })
  it('a temp file left by a crash mid-save is ignored, and the project still opens', async () => {
    const d = fresh('leftover')
    const file = join(d, 'P.cland')
    await writeProjectFile(file, project('Intact'))
    writeFileSync(join(d, '.P.cland.123-1-1.tmp'), '{"half": ')
    expect((await readProjectFile(file)).project.name).toBe('Intact')
    expect((await listProjects([d])).map((s) => s.name)).toEqual(['Intact'])
  })
  it('a save and an autosave arriving together record one version, not two', async () => {
    const store = new VersionStore(fresh('versions'), { keep: 20, intervalMs: 60_000 })
    const p = project()
    const ids = await Promise.all([store.record(p, 'save'), store.record(withName(p, 'x'), 'autosave')])
    expect(ids.filter(Boolean)).toHaveLength(1)
    expect(await store.list(p.id)).toHaveLength(1)
  })
})

describe('killed while writing', () => {
  it('a process killed with SIGKILL mid-write always leaves a complete file', async () => {
    const d = fresh('sigkill')
    const target = join(d, 'snapshot.json')
    const mod = resolve(__dirname, '../../src/main/persistence/durableFs.ts')
    // Writes ~2 MB JSON snapshots back to back, each with an increasing counter.
    const script = `
      const { writeFileAtomic } = await import(${JSON.stringify(mod)});
      const pad = 'x'.repeat(2_000_000);
      for (let i = 1; ; i++) { await writeFileAtomic(${JSON.stringify(target)}, JSON.stringify({ i, pad })); if (i === 1) process.stdout.write('go\\n') }
    `
    let lastSeen = 0
    for (let round = 0; round < 6; round++) {
      const child = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'inherit'] })
      await new Promise<void>((res) => child.stdout.once('data', () => res()))
      await new Promise((r) => setTimeout(r, 40 + round * 37))
      child.kill('SIGKILL')
      await new Promise((r) => child.once('exit', r))
      const v = JSON.parse(readFileSync(target, 'utf8'))
      expect(v.pad.length).toBe(2_000_000)
      expect(v.i).toBeGreaterThanOrEqual(1)
      lastSeen = v.i
    }
    expect(lastSeen).toBeGreaterThan(0)
  }, 30_000)
})
