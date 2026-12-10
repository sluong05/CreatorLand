import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const dir = mkdtempSync(join(tmpdir(), 'cl-library-'))
process.env.CREATORLAND_CACHE = join(dir, 'cache')
process.env.CREATORLAND_HOME = join(dir, 'home')

import { builtinSoundPath, importPack, listPacks, lutPathForId, readLut, removePack, storeSticker, cachedStickerPath, safeName } from '../../src/main/library/library'
import { probeMedia } from '../../src/main/media/probe'
import { identityLut, serializeCube } from '../../src/core/effects/lut'
import { SOUNDS, encodeWav, renderSound } from '../../src/core/audio/synth'
import { STICKERS } from '../../src/core/library/stickers'

const PNG_1x1 = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))

describe('built-in sounds', () => {
  it('renders every sound deterministically, non-silent and within range', () => {
    for (const s of SOUNDS) {
      const r = renderSound(s.id, 22050)
      const [L, R] = r.channels
      expect(L.length).toBe(Math.ceil(22050 * s.duration))
      let peak = 0
      let sq = 0
      let finite = true
      for (let i = 0; i < L.length; i++) {
        if (!Number.isFinite(L[i]) || !Number.isFinite(R[i])) finite = false
        peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]))
        sq += L[i] * L[i]
      }
      expect(finite, s.id).toBe(true)
      expect(peak, s.id).toBeLessThanOrEqual(0.9)
      expect(Math.sqrt(sq / L.length), `${s.id} rms`).toBeGreaterThan(0.01)
    }
    expect(SOUNDS.every((s) => s.category === 'music')).toBe(true) // sound effects removed Dec 2026
    expect(() => renderSound('pop', 22050)).toThrow(/Unknown sound/)
    const a = renderSound('happy-pluck', 8000).channels[0]
    const b = renderSound('happy-pluck', 8000).channels[0]
    expect(Buffer.from(a.buffer).equals(Buffer.from(b.buffer))).toBe(true)
  }, 60_000)

  it('writes a valid WAV that ffprobe reads', async () => {
    const path = await builtinSoundPath('happy-pluck')
    expect(path.endsWith('.wav')).toBe(true)
    const pr = await probeMedia(path)
    expect(pr.kind).toBe('audio')
    expect(pr.channels).toBe(2)
    expect(pr.sampleRate).toBe(44100)
    expect(Math.abs(pr.duration / 1e6 - 32)).toBeLessThan(0.05)
    const wav = encodeWav(renderSound('boom-bap', 8000))
    expect(Buffer.from(wav.slice(0, 4)).toString()).toBe('RIFF')
    await expect(builtinSoundPath('nope')).rejects.toThrow()
  }, 30_000)
})

describe('built-in stickers', () => {
  it('has unique ids and self-contained SVG markup', () => {
    expect(STICKERS.length).toBeGreaterThanOrEqual(50)
    expect(new Set(STICKERS.map((s) => s.id)).size).toBe(STICKERS.length)
    for (const s of STICKERS) {
      expect(s.svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true)
      expect(s.svg.endsWith('</svg>')).toBe(true)
      expect(s.svg).not.toMatch(/href|<script|url\(/i) // no external references
      expect(s.svg).not.toMatch(/NaN|undefined/)
    }
  })

  it('stores only PNGs for known stickers', async () => {
    await expect(storeSticker('heart', new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]))).rejects.toThrow(/PNG/)
    await expect(storeSticker('nope', PNG_1x1)).rejects.toThrow(/Unknown/)
    expect(await cachedStickerPath('heart')).toBeNull()
    const p = await storeSticker('heart', PNG_1x1)
    expect(await cachedStickerPath('heart')).toBe(p)
    expect(readFileSync(p).length).toBe(PNG_1x1.length)
    // Emoji and tennis stickers use the same raster cache.
    expect(await storeSticker('emoji-1f3be', PNG_1x1)).toMatch(/emoji-1f3be-v\d+\.png$/)
    expect(await cachedStickerPath('tennis-ace')).toBeNull()
    await expect(storeSticker('emoji-nope', PNG_1x1)).rejects.toThrow(/Unknown/)
  })
})

describe('user packs', () => {
  it('imports a folder as a copied pack, skipping unsupported and invalid files', async () => {
    const src = join(dir, 'My Stickers')
    mkdirSync(join(src, 'sub'), { recursive: true })
    writeFileSync(join(src, 'a.png'), PNG_1x1)
    writeFileSync(join(src, 'sub', 'b.png'), PNG_1x1)
    writeFileSync(join(src, 'notes.txt'), 'hi')
    const pack = await importPack('stickers', [src])
    expect(pack.name).toBe('My Stickers')
    expect(pack.files.map((f) => f.name)).toEqual(['a.png', 'b.png'])
    expect(pack.skipped).toBe(1)
    expect(pack.files[0].path.startsWith(join(dir, 'home', 'Library', 'Stickers'))).toBe(true)
    // Importing again creates a second pack instead of overwriting.
    const again = await importPack('stickers', [src])
    expect(again.name).toBe('My Stickers 2')
    expect((await listPacks('stickers')).map((p) => p.name)).toEqual(['My Stickers', 'My Stickers 2'])
    expect(await removePack('stickers', 'My Stickers 2')).toBe(true)
    expect(await removePack('stickers', '../../etc')).toBe(false)
    expect((await listPacks('stickers')).map((p) => p.name)).toEqual(['My Stickers'])
    expect(existsSync(join(src, 'a.png'))).toBe(true) // originals untouched
    await expect(importPack('sounds', [src])).rejects.toThrow(/No supported files/)
  })

  it('imports .cube LUTs, rejects broken ones and resolves ids safely', async () => {
    const src = join(dir, 'luts')
    mkdirSync(src, { recursive: true })
    writeFileSync(join(src, 'Teal Look.cube'), serializeCube(identityLut(5)))
    writeFileSync(join(src, 'broken.cube'), 'LUT_3D_SIZE 2\n0 0 0\n')
    const pack = await importPack('luts', [join(src, 'Teal Look.cube'), join(src, 'broken.cube')], 'Grades')
    expect(pack.files.map((f) => f.name)).toEqual(['Teal Look.cube'])
    expect(pack.skipped).toBe(1)
    expect(await readLut('user:Grades/Teal Look.cube')).toContain('LUT_3D_SIZE 5')
    expect(lutPathForId('user:../x.cube')).toBeNull()
    expect(lutPathForId('user:Grades/../../x.cube')).toBeNull()
    expect(lutPathForId('teal-orange')).toBeNull()
    await expect(readLut('user:Grades/missing.cube')).rejects.toThrow(/not found/)
    expect(safeName('../evil/name')).toBe('_evil_name')
  })

  it('imports .3dl and 1D .cube LUTs (CO-010)', async () => {
    const src = join(dir, 'luts3dl')
    mkdirSync(src, { recursive: true })
    const rows = ['0 512 1023']
    for (let r = 0; r < 3; r++) for (let g = 0; g < 3; g++) for (let b = 0; b < 3; b++) rows.push(`${r * 2047} ${g * 2047} ${b * 2047}`)
    writeFileSync(join(src, 'Log.3dl'), rows.join('\n') + '\n')
    writeFileSync(join(src, 'Curve.cube'), 'LUT_1D_SIZE 3\n0 0 0\n0.25 0.25 0.25\n1 1 1\n')
    writeFileSync(join(src, 'bad.3dl'), '0 512 1023\n1 2 3\n')
    const pack = await importPack('luts', [join(src, 'Log.3dl'), join(src, 'Curve.cube'), join(src, 'bad.3dl')], 'Mixed')
    expect(pack.files.map((f) => f.name).sort()).toEqual(['Curve.cube', 'Log.3dl'])
    expect(pack.skipped).toBe(1)
    expect(lutPathForId('user:Mixed/Log.3dl')).toBeTruthy()
    expect(await readLut('user:Mixed/Log.3dl')).toContain('2047')
  })
})
