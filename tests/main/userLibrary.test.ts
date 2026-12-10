import { describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

vi.mock('electron', () => ({ app: {}, ipcMain: {}, dialog: {}, BrowserWindow: {} }))
const { UserLibraryStore } = await import('../../src/main/library/userLibraryStore')

describe('user library store', () => {
  it('round-trips favourites, recents, brand kit and default style; sanitizes on write', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cl-ulib-'))
    const store = UserLibraryStore.inDir(dir)
    expect((await store.get()).favorites).toEqual({})
    const saved = await store.set({ favorites: { filter: ['mono'], junk: ['x'] }, recents: { effect: ['blur'] }, brand: { colors: ['#FFCC00'], fonts: ['Inter'], logos: [] }, defaultTextStyle: { color: '#123456' } })
    expect(saved.favorites).toEqual({ filter: ['mono'] })
    const again = await UserLibraryStore.inDir(dir).get()
    expect(again.favorites).toEqual({ filter: ['mono'] })
    expect(again.recents).toEqual({ effect: ['blur'] })
    expect(again.brand.colors).toEqual(['#ffcc00'])
    expect(again.defaultTextStyle).toEqual({ color: '#123456' })
    expect(JSON.parse(await readFile(join(dir, 'user-library.json'), 'utf8')).version).toBe(1)
  })

  it('serializes concurrent writes (last one wins) and survives a corrupt file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cl-ulib-'))
    const store = UserLibraryStore.inDir(dir)
    await Promise.all([1, 2, 3, 4, 5].map((i) => store.set({ recents: { effect: [`fx${i}`] } })))
    expect((await store.get()).recents.effect).toEqual(['fx5'])
    await writeFile(join(dir, 'user-library.json'), '{not json', 'utf8')
    expect((await store.get()).presets).toEqual([])
  })
})
