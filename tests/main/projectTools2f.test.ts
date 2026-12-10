/**
 * Stream 2F main-process pieces: version history store, projects folder
 * setting, folder import walk, copying media into the project, export
 * notification text and the Open Recent menu items.
 */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { addRecentDocument: vi.fn(), clearRecentDocuments: vi.fn(), getPath: () => tmpdir(), dock: undefined },
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null, fromWebContents: () => null },
  Notification: Object.assign(function () {}, { isSupported: () => false }),
  Menu: { setApplicationMenu: vi.fn(), buildFromTemplate: (t: unknown) => t },
  dialog: {},
  ipcMain: { handle: vi.fn() },
  shell: {}
}))

import { createProject } from '../../src/core/model/factories'
import { VersionStore, sanitizePolicy } from '../../src/main/persistence/versions'
import { ProjectLocations, checkWritable } from '../../src/main/persistence/locations'
import { copyMediaInto, projectMediaDir, walkMedia } from '../../src/main/ipc/projectTools'
import { noticeFor } from '../../src/main/export/notify'
import { recentMenuItems, setRecentProjects } from '../../src/main/menu'
import type { Project } from '../../src/core/model/types'

const tmp = () => mkdtempSync(join(tmpdir(), 'cl-2f-main-'))

function withClips(p: Project, n: number): Project {
  const trackId = p.tracks.find((t) => t.kind === 'text')?.id ?? p.tracks[0].id
  const out = JSON.parse(JSON.stringify(p)) as Project
  out.tracks = out.tracks.map((t) => (t.id === trackId ? { ...t, kind: 'text' } : t))
  for (let i = 0; i < n; i++) {
    const id = `clip_${i}`
    out.clips[id] = { id, type: 'text', trackId, start: i * 1_000_000, duration: 1_000_000 } as never
  }
  return out
}

describe('version history (PM-009)', () => {
  it('writes the first change of a session, then at most one per interval, skips identical content', async () => {
    let now = 1_700_000_000_000
    const dir = tmp()
    const s = new VersionStore(dir, { keep: 20, intervalMs: 60_000 }, () => now)
    const p = createProject('Film')
    expect(await s.record(p, 'save')).not.toBeNull()
    now += 1000
    expect(await s.record({ ...p, name: 'Film 2' }, 'autosave')).toBeNull() // within the interval
    now += 60_000
    expect(await s.record({ ...p, updatedAt: 'later' }, 'autosave')).toBeNull() // same content
    expect(await s.record({ ...p, name: 'Film 3' }, 'autosave')).not.toBeNull()
    const list = await s.list(p.id)
    expect(list.map((v) => v.name)).toEqual(['Film 3', 'Film'])
    expect(list[0].reason).toBe('autosave')
  })

  it('three sessions give three versions; restoring reads the clips back exactly', async () => {
    const dir = tmp()
    let now = 1_700_000_000_000
    const base = createProject('Sessions')
    const versions: Project[] = []
    for (let session = 1; session <= 3; session++) {
      const s = new VersionStore(dir, { keep: 20, intervalMs: 3_600_000 }, () => now)
      const p = withClips(base, session)
      versions.push(p)
      await s.record(p, 'save')
      now += 10_000
    }
    const s = new VersionStore(dir)
    const list = await s.list(base.id)
    expect(list).toHaveLength(3)
    expect(list.map((v) => v.clipCount)).toEqual([3, 2, 1])
    const restored = await s.read(base.id, list[1].id)
    expect(restored.clips).toEqual(versions[1].clips)
  })

  it('a new session does not duplicate an unchanged project', async () => {
    const dir = tmp()
    const p = createProject('Same')
    await new VersionStore(dir).record(p, 'save')
    expect(await new VersionStore(dir).record(p, 'save')).toBeNull()
    expect(await new VersionStore(dir).list(p.id)).toHaveLength(1)
  })

  it('keeps only the newest N', async () => {
    let now = 1_700_000_000_000
    const s = new VersionStore(tmp(), { keep: 3, intervalMs: 0 }, () => now)
    const p = createProject('Many')
    for (let i = 0; i < 6; i++) {
      now += 1000
      await s.record({ ...p, name: `v${i}` }, 'autosave')
    }
    expect((await s.list(p.id)).map((v) => v.name)).toEqual(['v5', 'v4', 'v3'])
  })

  it('rejects bad version ids and clamps policies', async () => {
    const s = new VersionStore(tmp())
    await expect(s.read('x', '../../etc')).rejects.toThrow()
    expect(sanitizePolicy({ keep: 0, intervalMs: -5 })).toEqual({ keep: 1, intervalMs: 0 })
    expect(sanitizePolicy({ keep: 1e9 }).keep).toBe(200)
  })
})

describe('projects folder (PM-019)', () => {
  it('defaults, stores a writable folder, falls back when it disappears, resets', () => {
    const d = tmp()
    const l = new ProjectLocations(join(d, 'locations.json'), () => join(d, 'default'))
    expect(l.projectsDir()).toBe(join(d, 'default'))
    const ext = join(d, 'external', 'CL')
    expect(l.set(ext)).toBe(ext)
    expect(l.projectsDir()).toBe(ext)
    expect(l.custom()).toBe(ext)
    // Drive ejected: a stale choice falls back to the default but is remembered.
    const gone = new ProjectLocations(join(d, 'locations.json'), () => join(d, 'default'))
    writeFileSync(join(d, 'locations.json'), JSON.stringify({ projectsDir: join(d, 'nope') }))
    expect(gone.projectsDir()).toBe(join(d, 'default'))
    expect(gone.custom()).toBe(join(d, 'nope'))
    expect(l.set(null)).toBe(join(d, 'default'))
    expect(l.custom()).toBeNull()
    expect(() => l.set('relative/path')).toThrow()
  })

  it('refuses a folder it cannot write', () => {
    if (process.getuid?.() === 0) return // root can write anywhere
    const d = tmp()
    const ro = join(d, 'ro')
    mkdirSync(ro)
    chmodSync(ro, 0o500)
    expect(() => checkWritable(ro)).toThrow(/not writable/)
  })
})

describe('folder import (MI-003)', () => {
  it('walks folders recursively, keeps only media, skips hidden files, records subfolders', async () => {
    const d = tmp()
    const root = join(d, 'Shoot')
    for (const sub of ['A', 'B', join('B', 'deep')]) mkdirSync(join(root, sub), { recursive: true })
    const media = ['a1.mp4', 'a2.mov', join('A', 'x.jpg'), join('A', 'y.png'), join('B', 'm.wav'), join('B', 'n.mp3'), join('B', 'deep', 'z.mp4'), join('B', 'deep', 'w.heic'), 'c.webm', 'd.gif']
    for (const m of media) writeFileSync(join(root, m), 'x')
    for (const junk of ['notes.txt', join('A', '.DS_Store'), join('B', 'project.cland'), 'thumbs.db']) writeFileSync(join(root, junk), 'x')
    mkdirSync(join(root, '.hidden'))
    writeFileSync(join(root, '.hidden', 'secret.mp4'), 'x')
    const r = await walkMedia([root, join(d, 'missing')])
    expect(r.files).toHaveLength(10)
    const byName = Object.fromEntries(r.files.map((f) => [f.path.split('/').pop(), f.folders.join('/')]))
    expect(byName['a1.mp4']).toBe('Shoot')
    expect(byName['x.jpg']).toBe('Shoot/A')
    expect(byName['z.mp4']).toBe('Shoot/B/deep')
    expect(byName['secret.mp4']).toBeUndefined()
    expect(r.skipped).toBeGreaterThanOrEqual(5)
  })

  it('loose dropped files pass through without folders', async () => {
    const d = tmp()
    writeFileSync(join(d, 'one.mp4'), 'x')
    writeFileSync(join(d, 'two.txt'), 'x')
    const r = await walkMedia([join(d, 'one.mp4'), join(d, 'two.txt')])
    expect(r.files).toEqual([{ path: join(d, 'one.mp4'), folders: [] }])
    expect(r.skipped).toBe(1)
  })
})

describe('copy media into the project (MI-022)', () => {
  it('copies, de-duplicates names, reuses an identical copy, leaves files already inside', async () => {
    const d = tmp()
    const usb = join(d, 'usb')
    mkdirSync(join(usb, 'day2'), { recursive: true })
    writeFileSync(join(usb, 'clip.mp4'), 'first')
    writeFileSync(join(usb, 'day2', 'clip.mp4'), 'second!')
    const dest = projectMediaDir(join(d, 'Projects'), 'prj_abcdef123456', 'My Film')
    expect(dest).toContain(join('Projects', 'Media', 'My Film ('))
    const map = await copyMediaInto([join(usb, 'clip.mp4'), join(usb, 'day2', 'clip.mp4')], dest)
    expect(readFileSync(map[join(usb, 'clip.mp4')], 'utf8')).toBe('first')
    expect(readFileSync(map[join(usb, 'day2', 'clip.mp4')], 'utf8')).toBe('second!')
    expect(readdirSync(dest).sort()).toEqual(['clip 2.mp4', 'clip.mp4'])
    const again = await copyMediaInto([join(usb, 'clip.mp4'), map[join(usb, 'clip.mp4')]], dest)
    expect(readdirSync(dest)).toHaveLength(2)
    expect(again[map[join(usb, 'clip.mp4')]]).toBe(map[join(usb, 'clip.mp4')])
  })
})

describe('export notification text (EX-023)', () => {
  it('says what finished, how big and how long', () => {
    expect(noticeFor({ state: 'done', name: 'Trip.mp4', fileSize: 5 * 1024 * 1024, startedAt: 0, finishedAt: 12_400 })).toEqual({ title: 'Export finished', body: 'Trip.mp4 · 5.0 MB · 12 s' })
    expect(noticeFor({ state: 'failed', name: 'x.mov', error: 'Encoding failed' })?.title).toBe('Export failed')
    expect(noticeFor({ state: 'cancelled', name: 'x.mov' })).toBeNull()
  })
})

describe('File > Open Recent (PM-018)', () => {
  it('lists recent projects by name, newest first, with Clear Menu', () => {
    const opened: string[] = []
    let cleared = false
    expect(recentMenuItems()[0].label).toBe('No Recent Projects')
    setRecentProjects(['/a/Holiday.cland', '/b/Work.cland', '/c/Holiday.cland'], { open: (p) => opened.push(p), clear: () => (cleared = true) })
    const items = recentMenuItems()
    expect(items[1].label).toBe('Work')
    expect(items[0].label).toContain('Holiday — /a')
    ;(items[1].click as () => void)()
    expect(opened).toEqual(['/b/Work.cland'])
    ;(items[items.length - 1].click as () => void)()
    expect(cleared).toBe(true)
  })
})
