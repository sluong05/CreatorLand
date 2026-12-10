import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createProject, createClipForMedia } from '../../src/core/model/factories'
import { addClip } from '../../src/core/timeline/operations'
import { PROJECT_SCHEMA_VERSION, type MediaAsset, type Project } from '../../src/core/model/types'
import { duplicateProjectFile, listProjects, packageProject, readProjectFile, renameProjectFile, safeFileName, uniquePath, withNewIdentity, writeProjectFile, isProjectPath } from '../../src/main/persistence/projectFiles'
import { AutosaveStore, RecentList } from '../../src/main/persistence/autosave'

const root = mkdtempSync(join(tmpdir(), 'cl-persist-'))

function media(path: string, id = 'med_v'): MediaAsset {
  return { id, kind: 'video', path, name: path.split('/').pop()!, folderId: null, importedAt: '2026-01-01T00:00:00.000Z', fileSize: 4, fileMtimeMs: 0, duration: 10_000_000, width: 1920, height: 1080, fps: 30, hasVideo: true, hasAudio: true }
}

function projectWith(mediaPath: string, name = 'Tennis'): Project {
  const p = createProject(name)
  p.media.med_v = media(mediaPath)
  addClip(p, createClipForMedia(p.media.med_v, { trackId: p.tracks.find((t) => t.kind === 'video')!.id, start: 0 }))
  return p
}

describe('file names', () => {
  it('sanitizes and de-duplicates', async () => {
    expect(safeFileName('a/b:c?')).toBe('a-b-c-')
    expect(safeFileName('...')).toBe('Untitled Project')
    const d = join(root, 'names')
    mkdirSync(d)
    writeFileSync(join(d, 'X.cland'), '{}')
    expect(await uniquePath(d, 'X')).toBe(join(d, 'X 2.cland'))
    expect(isProjectPath('/a/b.cland')).toBe(true)
    expect(isProjectPath('b.cland')).toBe(false)
    expect(isProjectPath('/a/b.json')).toBe(false)
  })
})

describe('save and open', () => {
  it('round-trips a project and stores relative media paths', async () => {
    const dir = join(root, 'rt')
    mkdirSync(join(dir, 'footage'), { recursive: true })
    writeFileSync(join(dir, 'footage', 'match.mp4'), 'data')
    const p = projectWith(join(dir, 'footage', 'match.mp4'))
    const file = join(dir, 'Tennis.cland')
    await writeProjectFile(file, p)
    const raw = JSON.parse(readFileSync(file, 'utf8'))
    expect(raw.schemaVersion).toBe(PROJECT_SCHEMA_VERSION)
    expect(raw.media.med_v.relativePath).toBe('footage/match.mp4')
    const loaded = await readProjectFile(file)
    expect(loaded.missing).toBe(0)
    expect(Object.keys(loaded.project.clips)).toEqual(Object.keys(p.clips))
    expect(loaded.project.media.med_v.path).toBe(join(dir, 'footage', 'match.mp4'))
  })
  it('keeps a .bak and falls back to it when the file is damaged', async () => {
    const dir = join(root, 'bak')
    mkdirSync(dir)
    const file = join(dir, 'P.cland')
    const p = projectWith('/nowhere/a.mp4')
    await writeProjectFile(file, p)
    p.name = 'Second save'
    await writeProjectFile(file, p)
    expect(JSON.parse(readFileSync(`${file}.bak`, 'utf8')).name).toBe('Tennis')
    writeFileSync(file, '{"broken": ')
    const loaded = await readProjectFile(file)
    expect(loaded.project.name).toBe('Tennis')
  })
  it('refuses invalid projects and newer schema versions', async () => {
    const dir = join(root, 'bad')
    mkdirSync(dir)
    const p = projectWith('/x.mp4')
    Object.values(p.clips)[0].duration = -1
    await expect(writeProjectFile(join(dir, 'a.cland'), p)).rejects.toThrow(/invalid/)
    writeFileSync(join(dir, 'b.cland'), JSON.stringify({ ...projectWith('/x.mp4'), schemaVersion: 999 }))
    await expect(readProjectFile(join(dir, 'b.cland'))).rejects.toThrow(/newer/)
    // PM-022: an older backup next to a newer-format file must not open in its place, and the file stays untouched.
    const newer = JSON.stringify({ ...projectWith('/x.mp4'), schemaVersion: 999 })
    writeFileSync(join(dir, 'n.cland'), newer)
    writeFileSync(join(dir, 'n.cland.bak'), JSON.stringify(projectWith('/x.mp4')))
    await expect(readProjectFile(join(dir, 'n.cland'))).rejects.toThrow(/newer version of CreatorLand.*Update CreatorLand/)
    expect(readFileSync(join(dir, 'n.cland'), 'utf8')).toBe(newer)
    writeFileSync(join(dir, 'c.cland'), 'nonsense')
    await expect(readProjectFile(join(dir, 'c.cland'))).rejects.toThrow(/damaged/)
  })
  it('flags missing media, and finds media that moved together with the project', async () => {
    const a = join(root, 'moveA')
    mkdirSync(join(a, 'Media'), { recursive: true })
    writeFileSync(join(a, 'Media', 'clip.mp4'), 'data')
    const p = projectWith(join(a, 'Media', 'clip.mp4'))
    p.media.med_v.proxyPath = join(root, 'no-proxy.mp4')
    p.media.med_gone = { ...media('/definitely/missing.mp4', 'med_gone') }
    await writeProjectFile(join(a, 'P.cland'), p)
    const b = join(root, 'moveB')
    renameSync(a, b)
    const loaded = await readProjectFile(join(b, 'P.cland'))
    expect(loaded.relinked).toBe(1)
    expect(loaded.missing).toBe(1)
    expect(loaded.project.media.med_v.path).toBe(join(b, 'Media', 'clip.mp4'))
    expect(loaded.project.media.med_v.proxyPath).toBeUndefined()
    expect(loaded.project.media.med_gone.missing).toBe(true)
  })
})

describe('dashboard operations', () => {
  it('lists, duplicates and renames projects', async () => {
    const dir = join(root, 'dash')
    mkdirSync(dir)
    await writeProjectFile(join(dir, 'One.cland'), projectWith('/a.mp4', 'One'))
    writeFileSync(join(dir, 'Broken.cland'), 'x')
    const outside = join(root, 'elsewhere.cland')
    await writeProjectFile(outside, projectWith('/a.mp4', 'Elsewhere'))
    let list = await listProjects([dir], [outside])
    expect(list.map((s) => s.name).sort()).toEqual(['Elsewhere', 'One'])
    expect(list.find((s) => s.name === 'One')!.coverMediaPath).toBe('/a.mp4')
    expect(list[0].duration).toBe(10_000_000)
    const dup = await duplicateProjectFile(join(dir, 'One.cland'))
    expect(dup).toBe(join(dir, 'One copy.cland'))
    const a = await readProjectFile(join(dir, 'One.cland'))
    const b = await readProjectFile(dup)
    expect(b.project.id).not.toBe(a.project.id)
    const renamed = await renameProjectFile(dup, 'Final cut')
    expect(renamed).toBe(join(dir, 'Final cut.cland'))
    expect(existsSync(dup)).toBe(false)
    list = await listProjects([dir])
    expect(list.map((s) => s.name).sort()).toEqual(['Final cut', 'One'])
    expect(withNewIdentity(a.project, 'T').id).not.toBe(a.project.id)
  })
  it('packages a project with copies of its media, leaving originals alone', async () => {
    const src = join(root, 'pkgsrc')
    mkdirSync(join(src, 'x'), { recursive: true })
    mkdirSync(join(src, 'y'), { recursive: true })
    writeFileSync(join(src, 'x', 'clip.mp4'), 'AAAA')
    writeFileSync(join(src, 'y', 'clip.mp4'), 'BBBBBB')
    const p = projectWith(join(src, 'x', 'clip.mp4'), 'Pkg: test')
    p.media.med_2 = media(join(src, 'y', 'clip.mp4'), 'med_2')
    p.media.med_3 = media(join(src, 'gone.mp4'), 'med_3')
    const progress: number[] = []
    const dest = join(root, 'pkgdest')
    mkdirSync(dest)
    const r = await packageProject(p, dest, (e) => progress.push(e.copiedBytes))
    expect(r.copied).toBe(2)
    expect(r.skipped).toEqual(['gone.mp4'])
    expect(progress.at(-1)).toBe(10)
    const loaded = await readProjectFile(r.projectPath)
    expect(loaded.project.media.med_v.path).toBe(join(r.dir, 'Media', 'clip.mp4'))
    expect(loaded.project.media.med_2.path).toBe(join(r.dir, 'Media', 'clip 2.mp4'))
    expect(readFileSync(join(r.dir, 'Media', 'clip 2.mp4'), 'utf8')).toBe('BBBBBB')
    expect(readFileSync(join(src, 'x', 'clip.mp4'), 'utf8')).toBe('AAAA')
    // A packaged project survives being moved.
    rmSync(join(src), { recursive: true })
    renameSync(r.dir, join(root, 'moved-package'))
    const again = await readProjectFile(join(root, 'moved-package', `${r.projectPath.split('/').pop()}`))
    expect(again.missing).toBe(1) // only the file that was already gone
  })
})

describe('autosave and recovery', () => {
  it('lists snapshots, compares with the saved file and clears', async () => {
    const store = new AutosaveStore(join(root, 'autosave'))
    const p = projectWith('/a.mp4', 'Unsaved')
    await store.write(p, null)
    let list = await store.list()
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ projectId: p.id, name: 'Unsaved', projectPath: null, newerThanFile: true })
    const back = await store.read(p.id)
    expect(back.project.name).toBe('Unsaved')
    // Snapshot older than the saved file is stale.
    const file = join(root, 'saved.cland')
    await store.write(p, file)
    await new Promise((r) => setTimeout(r, 20))
    await writeProjectFile(file, p)
    list = await store.list()
    expect(list[0].newerThanFile).toBe(false)
    await store.clear(p.id)
    expect(await store.list()).toEqual([])
  })
  it('keeps a bounded recent list', async () => {
    const r = new RecentList(join(root, 'recent.json'), 3)
    for (const x of ['/a.cland', '/b.cland', '/c.cland', '/a.cland', '/d.cland']) await r.add(x)
    expect(await r.get()).toEqual(['/d.cland', '/a.cland', '/c.cland'])
    await r.replace('/a.cland', '/z.cland')
    await r.replace('/c.cland', null)
    expect(await r.get()).toEqual(['/d.cland', '/z.cland'])
  })
})
