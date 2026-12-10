import { describe, expect, it } from 'vitest'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TextStyleStore } from '../../src/main/text/styleStore'

describe('saved text style store (TP-012 / TP-013)', () => {
  it('saves, lists, replaces and deletes styles across instances', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cl-styles-'))
    const a = TextStyleStore.inDir(dir)
    expect(await a.list()).toEqual([])
    await a.save({ id: 's1', name: 'Yellow', kind: 'text', style: { color: '#ffff00', content: 'dropped' }, createdAt: 1 })
    await a.save({ id: 's2', name: 'My yellow pop', kind: 'caption', style: { color: '#ffffff' }, wordStyle: { animation: 'pop', color: '#ffd43b', boxColor: '#000000', scale: 1.2 } })
    const b = TextStyleStore.inDir(dir)
    const list = await b.list()
    expect(list.map((s) => s.name)).toEqual(['Yellow', 'My yellow pop'])
    expect(list[0].style).toEqual({ color: '#ffff00' })
    expect(list[1].wordStyle?.animation).toBe('pop')
    await b.save({ ...list[0], name: 'Renamed' })
    expect((await b.list()).map((s) => s.name)).toEqual(['My yellow pop', 'Renamed'])
    expect(await b.remove('s2')).toBe(true)
    expect(await b.remove('nope')).toBe(false)
    expect((await b.list()).map((s) => s.id)).toEqual(['s1'])
    await expect(b.save({ id: 'x' })).rejects.toThrow()
    expect(JSON.parse(await readFile(join(dir, 'text-styles.json'), 'utf8')).version).toBe(1)
  })

  it('survives a corrupt file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cl-styles-'))
    await writeFile(join(dir, 'text-styles.json'), '{not json', 'utf8')
    expect(await TextStyleStore.inDir(dir).list()).toEqual([])
  })
})
