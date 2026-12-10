import { describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

vi.mock('electron', () => ({ app: {}, ipcMain: {} }))
const { ColorPresetStore } = await import('../../src/main/color/presetStore')

const preset = (id: string, name: string) => ({ id, name, adjustments: { exposure: 0.25 }, color: {}, filter: { presetId: 'mono', intensity: 1 }, lut: null })

describe('colour preset store', () => {
  it('saves, lists, renames and deletes presets, rejecting junk', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cl-cpr-'))
    const store = ColorPresetStore.inDir(dir)
    expect(await store.list()).toEqual([])
    const saved = await store.save(preset('cpr_a', 'Warm'))
    expect(saved.createdAt).toBeTruthy()
    await store.save(preset('cpr_b', 'Cold'))
    expect((await store.list()).map((p) => p.name)).toEqual(['Warm', 'Cold'])
    expect((await store.rename('cpr_a', '  Golden  ')).name).toBe('Golden')
    await expect(store.rename('cpr_a', '   ')).rejects.toThrow(/name/)
    await expect(store.rename('nope', 'x')).rejects.toThrow(/not found/)
    await expect(store.save({ id: 'x' })).rejects.toThrow(/valid/)
    expect(await store.remove('nope')).toBe(false)
    expect(await store.remove('cpr_b')).toBe(true)
    const list = await store.list()
    expect(list.map((p) => p.name)).toEqual(['Golden'])
    expect(list[0].adjustments.exposure).toBe(0.25)
    expect(JSON.parse(await readFile(join(dir, 'color-presets.json'), 'utf8')).version).toBe(1)
  })

  it('survives a corrupt file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cl-cpr-'))
    await writeFile(join(dir, 'color-presets.json'), '{oops')
    expect(await ColorPresetStore.inDir(dir).list()).toEqual([])
  })
})
