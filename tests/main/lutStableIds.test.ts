/** CO-011: imported LUTs have stable ids that survive renames (in the app or outside it). */
import { mkdirSync, mkdtempSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const dir = mkdtempSync(join(tmpdir(), 'cl-lutids-'))
process.env.CREATORLAND_CACHE = join(dir, 'cache')
process.env.CREATORLAND_HOME = join(dir, 'home')

import { importPack, listPacks, migrateLutRefs, packKindDir, readLut, removePackFile, renamePackFile } from '../../src/main/library/library'
import { forgetRegistry } from '../../src/main/library/lutIds'
import { identityLut, serializeCube } from '../../src/core/effects/lut'

const cube = (n: number) => serializeCube(identityLut(n))

describe('stable LUT ids (CO-011)', () => {
  it('ids survive renames in the app, renames in Finder, and re-imports; old path refs migrate', async () => {
    const src = join(dir, 'Looks')
    mkdirSync(src)
    writeFileSync(join(src, 'Warm.cube'), cube(2))
    writeFileSync(join(src, 'Cool.cube'), cube(3))
    const pack = await importPack('luts', [src])
    const warm = pack.files.find((f) => f.name === 'Warm.cube')!.id!
    const cool = pack.files.find((f) => f.name === 'Cool.cube')!.id!
    expect(warm).toMatch(/^user:#[0-9a-f-]{36}$/)
    expect(cool).not.toBe(warm)
    expect(await readLut(warm)).toContain('LUT_3D_SIZE 2')

    // A project saved before stable ids, using a path id (also inside a compound clip).
    const project = {
      clips: { a: { type: 'video', visual: { filter: { presetId: `user:${pack.name}/Warm.cube`, intensity: 1 }, lut: null } } },
      sequences: { s: { clips: { b: { type: 'image', visual: { filter: null, lut: { presetId: `user:${pack.name}/Cool.cube`, intensity: 1 } } } } } }
    } as never

    // Rename in the app: same id, readable; the old path id still resolves (alias).
    expect(await renamePackFile('luts', pack.name, 'Warm.cube', 'Sunset')).toBe('Sunset.cube')
    expect(await readLut(warm)).toContain('LUT_3D_SIZE 2')
    expect(await readLut(`user:${pack.name}/Warm.cube`)).toContain('LUT_3D_SIZE 2')
    expect((await listPacks('luts'))[0].files.find((f) => f.name === 'Sunset.cube')!.id).toBe(warm)

    // Rename outside the app (Finder): matched again by content hash.
    renameSync(join(packKindDir('luts'), pack.name, 'Cool.cube'), join(packKindDir('luts'), pack.name, 'Blue.cube'))
    expect(await readLut(cool)).toContain('LUT_3D_SIZE 3')

    // Both path refs (top level + inside the compound) move to stable ids; the Finder rename left an alias.
    expect(await migrateLutRefs(project)).toBe(2)
    const p = project as unknown as { clips: { a: { visual: { filter: { presetId: string } } } }; sequences: { s: { clips: { b: { visual: { lut: { presetId: string } } } } } } }
    expect(p.clips.a.visual.filter.presetId).toBe(warm)
    expect(p.sequences.s.clips.b.visual.lut.presetId).toBe(cool)
    expect(await migrateLutRefs(project)).toBe(0)

    // The registry persists (a new app session reads it from disk).
    forgetRegistry()
    expect(await readLut(cool)).toContain('LUT_3D_SIZE 3')

    // Delete, then re-import the same file: the old id comes back.
    expect(await removePackFile('luts', pack.name, 'Sunset.cube')).toBe(true)
    await expect(readLut(warm)).rejects.toThrow(/not found/)
    const again = join(dir, 'Again')
    mkdirSync(again)
    writeFileSync(join(again, 'Warm copy.cube'), cube(2))
    const pack2 = await importPack('luts', [again])
    expect(pack2.files[0].id).toBe(warm)
    expect(await readLut(warm)).toContain('LUT_3D_SIZE 2')
    await expect(readLut('user:#00000000-0000-0000-0000-000000000000')).rejects.toThrow(/not found/)
    await expect(readLut('user:#../x')).rejects.toThrow()
  })
})
