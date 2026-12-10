/** CO-011: rename and delete single imported LUTs. */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const dir = mkdtempSync(join(tmpdir(), 'cl-lutmanage-'))
process.env.CREATORLAND_CACHE = join(dir, 'cache')
process.env.CREATORLAND_HOME = join(dir, 'home')

import { importPack, listPacks, readLut, removePackFile, renamePackFile } from '../../src/main/library/library'
import { identityLut, serializeCube } from '../../src/core/effects/lut'

describe('LUT management (CO-011)', () => {
  it('renames one LUT (keeps the extension, refuses clashes and bad names) and deletes one', async () => {
    const src = join(dir, 'Looks')
    mkdirSync(src)
    for (const n of ['Warm.cube', 'Cool.cube']) writeFileSync(join(src, n), serializeCube(identityLut(2)))
    const pack = await importPack('luts', [src])
    expect(pack.files.map((f) => f.name).sort()).toEqual(['Cool.cube', 'Warm.cube'])

    expect(await renamePackFile('luts', pack.name, 'Warm.cube', 'Sunset')).toBe('Sunset.cube')
    expect(await renamePackFile('luts', pack.name, 'Sunset.cube', 'Golden.cube')).toBe('Golden.cube')
    await expect(readLut(`user:${pack.name}/Golden.cube`)).resolves.toContain('LUT_3D_SIZE')
    // An old path reference follows the renames (stable ids, CO-011).
    await expect(readLut(`user:${pack.name}/Warm.cube`)).resolves.toContain('LUT_3D_SIZE')
    await expect(renamePackFile('luts', pack.name, 'Golden.cube', 'Cool')).rejects.toThrow(/already exists/)
    await expect(renamePackFile('luts', pack.name, 'Golden.cube', '   ')).rejects.toThrow(/Enter a name/)
    await expect(renamePackFile('luts', pack.name, 'Missing.cube', 'X')).rejects.toThrow(/no longer/)
    await expect(renamePackFile('luts', '..', 'Golden.cube', 'X')).rejects.toThrow()
    expect(await renamePackFile('luts', pack.name, 'Golden.cube', 'a/b')).toBe('a_b.cube')

    expect(await removePackFile('luts', pack.name, '../../x.cube')).toBe(false)
    expect(await removePackFile('luts', pack.name, 'a_b.cube')).toBe(true)
    expect((await listPacks('luts'))[0].files.map((f) => f.name)).toEqual(['Cool.cube'])
    await expect(readLut(`user:${pack.name}/a_b.cube`)).rejects.toThrow(/not found/)
    // Deleting the last LUT removes the empty pack.
    expect(await removePackFile('luts', pack.name, 'Cool.cube')).toBe(true)
    expect(await listPacks('luts')).toEqual([])
  })
})
