import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { matchesQuery, sfxSearchText, type SfxCatalog, type SfxSound } from '../../src/shared/sfx'

const dir = mkdtempSync(join(tmpdir(), 'cl-sfx-'))
process.env.CREATORLAND_HOME = join(dir, 'home')
const SFX = resolve(__dirname, '../../resources/sfx')
process.env.CREATORLAND_SFX_DIR = SFX

const { loadSfxCatalog, sfxPreviewPath, sfxProjectPath } = await import('../../src/main/library/sfx')
const { isAllowed } = await import('../../src/main/media/pathPolicy')
const ffmpeg = createRequire(import.meta.url)('ffmpeg-static') as string

const catalog = JSON.parse(readFileSync(join(SFX, 'catalog.json'), 'utf8')) as SfxCatalog
const byId = (id: string): SfxSound => catalog.sounds.find((s) => s.id === id)!

/** Duration (s) and peak (dBFS) of a bundled file, decoded by FFmpeg. */
function analyse(file: string): { dur: number; peak: number } {
  const r = spawnSync(ffmpeg, ['-hide_banner', '-nostats', '-i', file, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`decode failed: ${file}: ${r.stderr}`)
  const time = [...r.stderr.matchAll(/time=(\d+):(\d+):([\d.]+)/g)].pop()
  const peak = /max_volume: (-?[\d.]+) dB/.exec(r.stderr)
  return { dur: time ? +time[1] * 3600 + +time[2] * 60 + +time[3] : 0, peak: peak ? +peak[1] : NaN }
}

describe('bundled sound-effects library', () => {
  it('ships Steven’s 12 sounds plus 107 Freesound CC0 sounds in 7 categories', () => {
    const want: Record<string, string[]> = {
      tennis: ['Tennis ball bounce', 'Tennis ball hit'],
      crowd: ['Applause', 'Crowd murmur'],
      whoosh: ['Riser 1', 'Riser 2', 'Whoosh 1', 'Whoosh 2'],
      ui: ['Ding', 'Mouse click', 'Pop', 'Sparkle']
    }
    expect(catalog.sounds).toHaveLength(119)
    const steven = catalog.sounds.filter((s) => s.src === 'steven')
    expect(steven).toHaveLength(12)
    for (const [cat, names] of Object.entries(want)) {
      expect(steven.filter((s) => s.cat === cat).map((s) => s.name).sort(), cat).toEqual(names)
      expect(catalog.categories.some((c) => c.id === cat), cat).toBe(true)
    }
    expect(catalog.categories.map((c) => c.id)).toEqual(['tennis', 'crowd', 'whoosh', 'impact', 'ui', 'comedy', 'tech'])
    expect(catalog.categories.find((c) => c.id === 'tennis')!.label).toBe('Tennis')
    const count = (cat: string) => catalog.sounds.filter((s) => s.cat === cat).length
    expect([count('tennis'), count('crowd'), count('whoosh'), count('impact'), count('ui'), count('comedy'), count('tech')]).toEqual([13, 14, 28, 10, 29, 13, 12])
  })

  it('every Freesound sound is CC0 and credited to its author with a link to the original', () => {
    expect(catalog.sources['freesound-cc0'].license).toMatch(/^CC0 1\.0/)
    const fs = catalog.sounds.filter((s) => s.src === 'freesound-cc0')
    expect(fs).toHaveLength(107)
    const lic = readFileSync(join(SFX, 'LICENSES.md'), 'utf8')
    for (const s of fs) {
      expect(s.by, s.id).toBeTruthy()
      expect(s.url, s.id).toMatch(/^https:\/\/freesound\.org\/s\/\d+\/$/)
      expect(lic.includes(s.url!), s.id).toBe(true)
    }
    expect(new Set(fs.map((s) => s.url)).size).toBe(107)
  })

  it('every sound has a decodable Opus file, a unique id and a known source', () => {
    const ids = new Set<string>()
    let bytes = 0
    for (const s of catalog.sounds) {
      expect(ids.has(s.id), s.id).toBe(false)
      ids.add(s.id)
      expect(s.file).toBe(`${s.cat}/${s.id}.ogg`)
      const p = join(SFX, s.file)
      expect(existsSync(p), s.file).toBe(true)
      bytes += statSync(p).size
      expect(catalog.sources[s.src], s.src).toBeTruthy()
      expect(s.tags.length, s.id).toBeGreaterThan(0)
    }
    expect(bytes).toBeLessThan(5 * 1024 * 1024)
  })

  it('files are trimmed and levelled: catalog duration matches, peaks between -6.5 and -0.5 dBFS', () => {
    for (const s of catalog.sounds) {
      const a = analyse(join(SFX, s.file))
      expect(Math.abs(a.dur - s.dur), `${s.id} dur ${a.dur} vs ${s.dur}`).toBeLessThan(0.05)
      expect(a.dur, s.id).toBeLessThanOrEqual(20)
      expect(a.peak, `${s.id} peak`).toBeGreaterThan(-6.5)
      expect(a.peak, `${s.id} peak`).toBeLessThan(-0.5)
    }
    // Mouse click had 0.42 s of silence before the click; it now starts at once.
    expect(byId('ui-mouse-click').dur).toBeLessThan(1.2)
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
    const hits = (q: string) => catalog.sounds.filter((s) => matchesQuery(sfxSearchText(s, s.cat), q)).map((s) => s.id)
    expect(hits('tennis')).toHaveLength(13)
    expect(hits('tennis')).toEqual(expect.arrayContaining(['tennis-ball-bounce', 'tennis-ball-hit', 'tennis-smash']))
    expect(hits('racket')).toContain('tennis-ball-hit')
    expect(hits('referee whistle')).toEqual(['tennis-referee-whistle'])
    expect(hits('applause')).toEqual(expect.arrayContaining(['crowd-applause', 'crowd-applause-2', 'crowd-small-applause']))
    expect(hits('swoosh')).toEqual(expect.arrayContaining(['whoosh-1', 'whoosh-2', 'whoosh-swoosh-long']))
    expect(hits('record scratch')).toEqual(['comedy-record-scratch', 'comedy-record-scratch-short'])
    expect(hits('tennis applause')).toEqual([])
  })

  it('previews from the bundle and copies into the library for projects', async () => {
    const c = await loadSfxCatalog()
    expect(c.sounds.length).toBe(119)
    const preview = await sfxPreviewPath('tennis-ball-hit')
    expect(preview).toBe(join(SFX, 'tennis', 'tennis-ball-hit.ogg'))
    expect(isAllowed(preview)).toBe(true)
    const p = await sfxProjectPath('tennis-ball-hit')
    expect(p).toBe(join(dir, 'home', 'Library', 'Sound Effects', 'tennis', 'Tennis ball hit.ogg'))
    expect(readFileSync(p).equals(readFileSync(preview))).toBe(true)
    expect(await sfxProjectPath('tennis-ball-hit')).toBe(p)
  })

  it('a removed sound id fails cleanly instead of crashing', async () => {
    await expect(sfxPreviewPath('wz-whoosh-fast-hard')).rejects.toThrow(/Unknown sound effect/)
    await expect(sfxProjectPath('wz-whoosh-fast-hard')).rejects.toThrow(/Unknown sound effect/)
    await expect(sfxPreviewPath('../../etc/passwd')).rejects.toThrow(/Unknown sound/)
  })
})
