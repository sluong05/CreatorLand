import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { BUILT_IN_TEMPLATES } from '@core/index'

vi.mock('electron', () => ({ app: {}, BrowserWindow: {}, dialog: {}, ipcMain: {} }))

const { listFontFamilies, readFontFamilies } = await import('../../src/main/text/fonts')
const { TemplateStore } = await import('../../src/main/text/templateStore')
const { decodeSubtitleBytes } = await import('../../src/main/text/ipc')

const DEJAVU = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'

describe('installed fonts', () => {
  it.skipIf(!existsSync(DEJAVU))('reads the family name from a TrueType name table', async () => {
    expect(await readFontFamilies(DEJAVU)).toEqual(['DejaVu Sans'])
  })

  it.skipIf(!existsSync('/usr/share/fonts'))('lists de-duplicated, sorted families from font folders', async () => {
    const fams = await listFontFamilies(['/usr/share/fonts'])
    expect(fams.length).toBeGreaterThan(0)
    expect(new Set(fams).size).toBe(fams.length)
    expect([...fams].sort((a, b) => a.localeCompare(b))).toEqual(fams)
    if (existsSync(DEJAVU)) expect(fams).toContain('DejaVu Sans')
  })

  it('ignores files that are not fonts', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cl-fonts-'))
    await writeFile(join(dir, 'bogus.ttf'), 'not a font at all')
    expect(await readFontFamilies(join(dir, 'bogus.ttf'))).toEqual([])
    expect(await listFontFamilies([dir, join(dir, 'missing')])).toEqual([])
  })
})

describe('template store', () => {
  it('saves, lists, replaces and deletes templates, rejecting junk', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cl-tpl-'))
    const store = TemplateStore.inDir(dir)
    expect(await store.list()).toEqual([])
    const tpl = { ...BUILT_IN_TEMPLATES[0], id: 'tpl_mine', name: 'Mine', builtIn: undefined }
    const saved = await store.save(tpl)
    expect(saved.category).toBe('custom')
    await store.save({ ...tpl, name: 'Renamed' })
    const list = await store.list()
    expect(list.map((t) => t.name)).toEqual(['Renamed'])
    await expect(store.save({ name: 'bad', items: [] })).rejects.toThrow(/valid template/)
    expect(await store.remove('nope')).toBe(false)
    expect(await store.remove('tpl_mine')).toBe(true)
    expect(await store.list()).toEqual([])
    expect(JSON.parse(await readFile(join(dir, 'text-templates.json'), 'utf8')).version).toBe(1)
  })

  it('survives a corrupt file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cl-tpl-'))
    await writeFile(join(dir, 'text-templates.json'), '{oops')
    expect(await TemplateStore.inDir(dir).list()).toEqual([])
  })
})

describe('subtitle file decoding', () => {
  it('handles UTF-8, UTF-8 BOM, UTF-16 LE/BE and Windows-1252', () => {
    expect(decodeSubtitleBytes(Buffer.from('héllo', 'utf8'))).toBe('héllo')
    expect(decodeSubtitleBytes(Buffer.from('\uFEFFhi', 'utf8'))).toBe('hi') // TextDecoder drops the BOM
    expect(decodeSubtitleBytes(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('ça', 'utf16le')]))).toBe('ça')
    const be = Buffer.from('ça', 'utf16le')
    for (let i = 0; i < be.length; i += 2) [be[i], be[i + 1]] = [be[i + 1], be[i]]
    expect(decodeSubtitleBytes(Buffer.concat([Buffer.from([0xfe, 0xff]), be]))).toBe('ça')
    expect(decodeSubtitleBytes(Buffer.from([0x63, 0x61, 0x66, 0xe9]))).toBe('café')
  })
})
