import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { matchesQuery, sfxSearchText, type SfxCatalog } from '../../src/shared/sfx'

const dir = mkdtempSync(join(tmpdir(), 'cl-sfx-'))
process.env.CREATORLAND_HOME = join(dir, 'home')
const SFX = resolve(__dirname, '../../resources/sfx')
process.env.CREATORLAND_SFX_DIR = SFX

const { loadSfxCatalog, sfxPreviewPath, sfxProjectPath } = await import('../../src/main/library/sfx')
const { isAllowed } = await import('../../src/main/media/pathPolicy')

const catalog = JSON.parse(readFileSync(join(SFX, 'catalog.json'), 'utf8')) as SfxCatalog

describe('bundled sound-effects library', () => {
  it('ships several hundred sounds across the video-editing categories', () => {
    expect(catalog.sounds.length).toBeGreaterThan(1500)
    const cats = new Set(catalog.sounds.map((s) => s.cat))
    for (const c of ['whoosh', 'impact', 'boom', 'riser', 'ui', 'notification', 'crowd', 'sports', 'ambience', 'cartoon']) expect(cats.has(c), c).toBe(true)
    for (const c of cats) expect(catalog.categories.some((x) => x.id === c), c).toBe(true)
  })

  it('every sound has a file, a unique id and a CC0 source', () => {
    const ids = new Set<string>()
    let bytes = 0
    for (const s of catalog.sounds) {
      expect(ids.has(s.id), s.id).toBe(false)
      ids.add(s.id)
      const p = join(SFX, s.file)
      expect(existsSync(p), s.file).toBe(true)
      bytes += statSync(p).size
      expect(s.file.endsWith('.ogg')).toBe(true)
      expect(s.dur).toBeGreaterThan(0)
      const src = catalog.sources[s.src]
      expect(src, s.src).toBeTruthy()
      expect(src.license).toBe('CC0 1.0')
    }
    // Keeps the app download reasonable.
    expect(bytes).toBeLessThan(40 * 1024 * 1024)
  })

  it('names are unique within a category (the project copy is named after the sound)', () => {
    const seen = new Set<string>()
    for (const s of catalog.sounds) {
      const k = `${s.cat}/${s.name.toLowerCase()}`
      expect(seen.has(k), k).toBe(false)
      seen.add(k)
    }
  })

  it('LICENSES.md records the source of every file', () => {
    const lic = readFileSync(join(SFX, 'LICENSES.md'), 'utf8')
    for (const s of catalog.sounds) expect(lic.includes(`\`${s.file}\``), s.file).toBe(true)
    for (const key of Object.keys(catalog.sources)) expect(lic.includes(`\`${key}\``), key).toBe(true)
  })

  it('searches by name, tag and description, every word must match', () => {
    const whoosh = catalog.sounds.find((s) => s.id === 'wz-whoosh-fast-hard')!
    const text = sfxSearchText(whoosh, 'whoosh')
    expect(matchesQuery(text, 'whoosh fast')).toBe(true)
    expect(matchesQuery(text, 'transition')).toBe(true)
    expect(matchesQuery(text, 'whoosh applause')).toBe(false)
    const hits = (q: string) => catalog.sounds.filter((s) => matchesQuery(sfxSearchText(s), q)).map((s) => s.name)
    expect(hits('applause').length).toBeGreaterThanOrEqual(4)
    expect(hits('racket').length).toBeGreaterThanOrEqual(1)
    expect(hits('whoosh').length).toBeGreaterThanOrEqual(20)
  })

  it('previews from the bundle and copies into the library for projects', async () => {
    const c = await loadSfxCatalog()
    expect(c.sounds.length).toBe(catalog.sounds.length)
    const preview = await sfxPreviewPath('wz-whoosh-fast-hard')
    expect(preview).toBe(join(SFX, 'whoosh', 'wz-whoosh-fast-hard.ogg'))
    expect(isAllowed(preview)).toBe(true)
    const p = await sfxProjectPath('wz-whoosh-fast-hard')
    expect(p).toBe(join(dir, 'home', 'Library', 'Sound Effects', 'whoosh', 'Whoosh, fast and hard.ogg'))
    expect(readFileSync(p).equals(readFileSync(preview))).toBe(true)
    expect(await sfxProjectPath('wz-whoosh-fast-hard')).toBe(p)
    await expect(sfxPreviewPath('../../etc/passwd')).rejects.toThrow(/Unknown sound/)
  })
})
