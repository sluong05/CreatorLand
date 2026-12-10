/**
 * bzip2 + streaming tar extraction for .tar.bz2 model archives (sherpa-onnx
 * releases). Archives are made with the system bzip2/tar.
 *
 * Real archive check (optional): CREATORLAND_TEST_TARBZ2=<file.tar.bz2>:<member>
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { bunzip2 } from '../../src/main/ai/bzip2'
import { extractTarBz2 } from '../../src/main/ai/tarGz'

const dir = mkdtempSync(join(tmpdir(), 'cl-bz2-'))

function bz(data: Uint8Array, level = 9): Uint8Array {
  const f = join(dir, `x${Math.random().toString(36).slice(2)}`)
  writeFileSync(f, data)
  execFileSync('bzip2', [`-${level}`, '-k', '-f', f])
  return readFileSync(`${f}.bz2`)
}

function pseudoRandom(n: number, seed = 1): Uint8Array {
  const out = new Uint8Array(n)
  let s = seed
  for (let i = 0; i < n; i++) {
    s = (s * 1103515245 + 12345) >>> 0
    out[i] = s >>> 24
  }
  return out
}

describe('bunzip2', () => {
  it('round-trips text, runs, random bytes and multi-block data', () => {
    const cases: Uint8Array[] = [
      new TextEncoder().encode('hello hello hello world'),
      new Uint8Array(10000).fill(65), // long runs (RLE1 + RUNA/RUNB)
      pseudoRandom(5000),
      new Uint8Array([1]),
      // > 1 block at level 1 (100 kB blocks), mixed content
      (() => {
        const a = new Uint8Array(350_000)
        for (let i = 0; i < a.length; i++) a[i] = i % 7 === 0 ? (i * 31) & 255 : (i >> 10) & 255
        return a
      })()
    ]
    for (const c of cases) {
      const out = bunzip2(bz(c, c.length > 100000 ? 1 : 9))
      expect(out.length).toBe(c.length)
      expect(Buffer.from(out).equals(Buffer.from(c))).toBe(true)
    }
  })

  it('rejects data that is not bzip2 and damaged blocks', () => {
    expect(() => bunzip2(new Uint8Array([1, 2, 3, 4, 5, 6]))).toThrow(/bzip2/)
    const good = bz(pseudoRandom(20000))
    const bad = good.slice()
    bad[Math.floor(bad.length / 2)] ^= 0x55
    expect(() => bunzip2(bad)).toThrow()
  })

  it('extracts only the listed members of a .tar.bz2, flattened', async () => {
    const src = join(dir, 'src', 'model-dir')
    mkdirSync(join(src, 'test_wavs'), { recursive: true })
    const big = pseudoRandom(700_000, 7)
    writeFileSync(join(src, 'a-encoder.onnx'), big)
    writeFileSync(join(src, 'tokens.txt'), 'abc 0\n')
    writeFileSync(join(src, 'test_wavs', 'skip.wav'), pseudoRandom(1000, 3))
    const archive = join(dir, 'm.tar.bz2')
    execFileSync('tar', ['-cjf', archive, '-C', join(dir, 'src'), 'model-dir'])
    const out = join(dir, 'out')
    mkdirSync(out)
    const fractions: number[] = []
    await extractTarBz2(archive, out, ['a-encoder.onnx', 'tokens.txt'], (f) => fractions.push(f))
    expect(Buffer.from(readFileSync(join(out, 'a-encoder.onnx'))).equals(Buffer.from(big))).toBe(true)
    expect(readFileSync(join(out, 'tokens.txt'), 'utf8')).toBe('abc 0\n')
    expect(() => statSync(join(out, 'skip.wav'))).toThrow()
    await expect(extractTarBz2(archive, out, ['missing.onnx'])).rejects.toThrow(/missing/)
  })

  const real = process.env.CREATORLAND_TEST_TARBZ2
  it.skipIf(!real)('unpacks a real sherpa-onnx archive', async () => {
    const [file, member] = real!.split(':')
    const out = join(dir, 'real')
    mkdirSync(out)
    const t0 = Date.now()
    await extractTarBz2(file, out, [member])
    const ms = Date.now() - t0
    const size = statSync(join(out, member)).size
    console.log(`[bzip2] ${member}: ${(size / 1e6).toFixed(1)} MB in ${ms} ms`)
    expect(size).toBeGreaterThan(1000)
  }, 600_000)
})
