/** TP-023: template packs (template + media in one file) and importing template files. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: {}, BrowserWindow: {}, dialog: {}, ipcMain: {}, shell: {} }))

const dir = mkdtempSync(join(tmpdir(), 'cl-tpack-'))
process.env.CREATORLAND_CACHE = join(dir, 'cache')
process.env.CREATORLAND_HOME = join(dir, 'home')

import { addClip, addTrack, createClipForMedia, createEditTemplate, createTextClip } from '../../src/core'
import { readTemplatePack, writeTemplatePack } from '../../src/main/templates/templatePack'
import { EditTemplateStore } from '../../src/main/templates/editTemplateStore'
import { importTemplateFiles } from '../../src/main/templates/ipc'
import { baseProject, videoTrack } from '../core/fixtures'

function templateWithMedia() {
  const src = join(dir, 'footage')
  mkdirSync(src, { recursive: true })
  const p = baseProject()
  p.media.med_v.path = join(src, 'beach.mp4')
  p.media.med_a.path = join(src, 'song.mp3')
  writeFileSync(p.media.med_v.path, Buffer.alloc(300_000, 7))
  writeFileSync(p.media.med_a.path, 'music-bytes')
  addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 }))
  addClip(p, { ...createClipForMedia(p.media.med_a, { trackId: p.tracks.find((t) => t.kind === 'audio')!.id, start: 0 }), duration: 2_000_000 })
  const t = addTrack(p, 'text')
  addClip(p, createTextClip({ trackId: t.id, start: 0 }, { content: 'Title' }))
  return createEditTemplate(p, [], { name: 'Trip intro', kind: 'intro', slots: [] })
}

describe('template packs (TP-023)', () => {
  it('exports a template with its media and imports it on "another machine" with the media present', async () => {
    const tpl = templateWithMedia()
    const pack = join(dir, 'Trip intro.cltemplatepack')
    const w = await writeTemplatePack(pack, tpl)
    expect(w).toEqual({ files: 2, missing: 0 })
    expect(statSync(pack).size).toBeGreaterThan(300_000)

    const other = join(dir, 'other-mac', 'Media')
    const back = await readTemplatePack(pack, other, () => false)
    expect(back.name).toBe('Trip intro')
    expect(back.id).toBe(tpl.id)
    const paths = Object.values(back.project.media).map((m) => m.path)
    for (const p of paths) {
      expect(p.startsWith(join(other, back.id))).toBe(true)
      expect(existsSync(p)).toBe(true)
    }
    const video = Object.values(back.project.media).find((m) => m.kind === 'video')!
    expect(readFileSync(video.path)).toEqual(Buffer.alloc(300_000, 7))
    // Same id already there: a new one.
    const again = await readTemplatePack(pack, other, (id) => id === tpl.id)
    expect(again.id).not.toBe(tpl.id)
  })

  it('leaves out missing media and rejects damaged or foreign files', async () => {
    const tpl = templateWithMedia()
    tpl.project.media[Object.keys(tpl.project.media)[0]].path = join(dir, 'gone.mp4')
    const pack = join(dir, 'partial.cltemplatepack')
    expect((await writeTemplatePack(pack, tpl)).missing).toBe(1)
    const back = await readTemplatePack(pack, join(dir, 'm2'), () => false)
    expect(Object.values(back.project.media).filter((m) => existsSync(m.path))).toHaveLength(1)

    const cut = join(dir, 'cut.cltemplatepack')
    writeFileSync(cut, readFileSync(pack).subarray(0, statSync(pack).size - 5))
    await expect(readTemplatePack(cut, join(dir, 'm3'), () => false)).rejects.toThrow(/damaged|incomplete/)
    const foreign = join(dir, 'foreign.cltemplatepack')
    writeFileSync(foreign, 'PK\u0003\u0004 not ours')
    await expect(readTemplatePack(foreign, join(dir, 'm4'), () => false)).rejects.toThrow(/not a CreatorLand template pack/)
    expect(existsSync(join(dir, 'm3'))).toBe(false)
  })

  it('imports packs and plain .cltemplate files into the store, reporting failures', async () => {
    const tpl = templateWithMedia()
    const pack = join(dir, 'imp.cltemplatepack')
    await writeTemplatePack(pack, tpl)
    const plain = join(dir, 'plain.cltemplate')
    writeFileSync(plain, JSON.stringify({ ...tpl, name: 'Plain' }))
    const junk = join(dir, 'junk.cltemplate')
    writeFileSync(junk, '{}')
    const store = new EditTemplateStore(join(dir, 'store'))
    const r = await importTemplateFiles(store, [pack, plain, junk])
    expect(r.imported.map((t) => t.name).sort()).toEqual(['Plain', 'Trip intro'])
    expect(r.failed).toEqual(['junk.cltemplate'])
    expect(new Set(r.imported.map((t) => t.id)).size).toBe(2)
    expect((await store.list()).length).toBe(2)
  })
})
