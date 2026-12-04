import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const req = createRequire(import.meta.url)
const afterPack = req('../../scripts/after-pack.cjs') as {
  verifyApp(app: string, arch: string): { ffmpeg: string; ffprobe: string }
  machoArchs(file: string): number[]
}

const ARM64 = 0x0100000c
const X64 = 0x01000007

function macho(cpu: number): Buffer {
  const b = Buffer.alloc(64)
  b.writeUInt32LE(0xfeedfacf, 0)
  b.writeUInt32LE(cpu, 4)
  return b
}

function fakeApp(ffmpeg: Buffer, ffprobe: Buffer, exec = true): string {
  const app = join(mkdtempSync(join(tmpdir(), 'cl-afterpack-')), 'CreatorLand.app')
  const nm = join(app, 'Contents', 'Resources', 'app.asar.unpacked', 'node_modules')
  mkdirSync(join(nm, 'ffmpeg-static'), { recursive: true })
  mkdirSync(join(nm, '@ffprobe-installer', 'darwin-arm64'), { recursive: true })
  const a = join(nm, 'ffmpeg-static', 'ffmpeg')
  const b = join(nm, '@ffprobe-installer', 'darwin-arm64', 'ffprobe')
  writeFileSync(a, ffmpeg)
  writeFileSync(b, ffprobe)
  chmodSync(a, exec ? 0o755 : 0o644)
  chmodSync(b, 0o755)
  return app
}

describe('after-pack binary check (scripts/after-pack.cjs)', () => {
  it('accepts arm64 Mach-O ffmpeg and ffprobe', () => {
    expect(() => afterPack.verifyApp(fakeApp(macho(ARM64), macho(ARM64)), 'arm64')).not.toThrow()
  })
  it('rejects an Intel ffprobe (what ffprobe-static ships as darwin/arm64)', () => {
    expect(() => afterPack.verifyApp(fakeApp(macho(ARM64), macho(X64)), 'arm64')).toThrow(/ffprobe is not a macOS arm64/)
  })
  it('rejects a Linux ELF ffmpeg (built on the wrong machine)', () => {
    const elf = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0, ...new Array(56).fill(0)])
    expect(() => afterPack.verifyApp(fakeApp(elf, macho(ARM64)), 'arm64')).toThrow(/not Mach-O/)
  })
  it('accepts a universal (fat) binary containing arm64 and rejects a non-executable one', () => {
    const fat = Buffer.alloc(64)
    fat.writeUInt32BE(0xcafebabe, 0)
    fat.writeUInt32BE(2, 4)
    fat.writeUInt32BE(X64, 8)
    fat.writeUInt32BE(ARM64, 28)
    expect(afterPack.machoArchs(join(fakeApp(fat, fat), 'Contents/Resources/app.asar.unpacked/node_modules/ffmpeg-static/ffmpeg'))).toEqual([X64, ARM64])
    expect(() => afterPack.verifyApp(fakeApp(fat, macho(ARM64)), 'arm64')).not.toThrow()
    expect(() => afterPack.verifyApp(fakeApp(macho(ARM64), macho(ARM64), false), 'arm64')).toThrow(/not executable/)
  })
})
