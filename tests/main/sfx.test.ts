import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { matchesQuery, sfxSearchText, type SfxCatalog, type SfxSound } from '../../src/shared/sfx'

const dir = mkdtempSync(join(tmpdir(), 'cl-sfx-'))
process.env.CREATORLAND_HOME = join(dir, 'home')
const SFX = resolve(__dirname, '../../resources/sfx')
process.env.CREATORLAND_SFX_DIR = SFX

const { loadSfxCatalog, sfxPreviewPath, sfxProjectPath } = await import('../../src/main/library/sfx')

const catalog = JSON.parse(readFileSync(join(SFX, 'catalog.json'), 'utf8')) as SfxCatalog

describe('bundled sound-effects library (empty for now)', () => {
  it('ships an empty but valid catalog', async () => {
    expect(catalog.sounds).toEqual([])
    expect(catalog.categories).toEqual([])
    const c = await loadSfxCatalog()
    expect(c.sounds).toEqual([])
  })

  it('a removed sound id fails cleanly instead of crashing', async () => {
    await expect(sfxPreviewPath('wz-whoosh-fast-hard')).rejects.toThrow(/Unknown sound effect/)
    await expect(sfxProjectPath('wz-whoosh-fast-hard')).rejects.toThrow(/Unknown sound effect/)
    await expect(sfxPreviewPath('../../etc/passwd')).rejects.toThrow(/Unknown sound/)
  })

  it('searches by name, tag and description, every word must match', () => {
    const s: SfxSound = { id: 'x', name: 'Whoosh, fast', cat: 'whoosh', dur: 1, file: 'whoosh/x.ogg', src: 'me', tags: ['transition'], desc: 'swish' }
    const text = sfxSearchText(s, 'whoosh')
    expect(matchesQuery(text, 'whoosh fast')).toBe(true)
    expect(matchesQuery(text, 'transition swish')).toBe(true)
    expect(matchesQuery(text, 'whoosh applause')).toBe(false)
  })
})
