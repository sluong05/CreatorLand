import { mkdtemp, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { EditTemplateStore } from '../../src/main/templates/editTemplateStore'
import { addClip, createClipForMedia, createEditTemplate } from '../../src/core'
import { baseProject, videoTrack } from '../core/fixtures'

function sample() {
  const p = baseProject()
  addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 }))
  return createEditTemplate(p, [], { name: 'Intro', kind: 'intro' })
}

describe('edit template store', () => {
  it('saves one file per template, lists, renames and deletes, rejecting junk', async () => {
    const dir = join(await mkdtemp(join(tmpdir(), 'cl-etpl-')), 'Edit Templates')
    const store = new EditTemplateStore(dir)
    expect(await store.list()).toEqual([])
    const tpl = sample()
    const saved = await store.save(tpl)
    expect(saved.slots).toHaveLength(1)
    expect(await readdir(dir)).toEqual([`${tpl.id}.cltemplate`])
    await store.rename(tpl.id, '  Game day intro ')
    const list = await store.list()
    expect(list.map((t) => [t.id, t.name, t.kind])).toEqual([[tpl.id, 'Game day intro', 'intro']])
    await expect(store.save({ format: 'creatorland-edit-template', name: 'bad', project: {} })).rejects.toThrow(/valid template/)
    await expect(store.save({ ...tpl, id: '../../escape' })).resolves.toMatchObject({ name: 'Intro' }) // id replaced by a safe one
    expect((await readdir(dir)).every((n) => /^[\w-]+\.cltemplate$/.test(n))).toBe(true)
    expect(await store.remove('nope')).toBe(false)
    expect(await store.remove(tpl.id)).toBe(true)
    expect((await store.list()).map((t) => t.id)).not.toContain(tpl.id)
  })

  it('skips damaged files and takes the id from a copied file name', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cl-etpl-'))
    await writeFile(join(dir, 'broken.cltemplate'), '{oops')
    await writeFile(join(dir, 'copied.cltemplate'), JSON.stringify(sample()))
    const list = await new EditTemplateStore(dir).list()
    expect(list.map((t) => t.id)).toEqual(['copied'])
  })
})
