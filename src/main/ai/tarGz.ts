/**
 * Minimal .tar.gz / .tar.bz2 reader for model archives (POSIX ustar / GNU tar): unpacks
 * the listed members, flattened into `destDir`. Nothing else is written, so a
 * crafted archive can't place files outside the model folder.
 */
import { gunzipSync } from 'node:zlib'
import { readFile, writeFile } from 'node:fs/promises'
import { join, posix } from 'node:path'
import { closeSync, openSync, writeSync } from 'node:fs'
import { bunzip2Blocks } from './bzip2'

function str(b: Buffer, off: number, len: number): string {
  const s = b.subarray(off, off + len)
  const z = s.indexOf(0)
  return (z >= 0 ? s.subarray(0, z) : s).toString('utf8')
}

/** Members of a tar archive: name (full path) → bytes. Regular files only. */
export function readTar(tar: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>()
  let off = 0
  let longName: string | null = null
  while (off + 512 <= tar.length) {
    const h = tar.subarray(off, off + 512)
    if (h.every((v) => v === 0)) break
    const size = parseInt(str(h, 124, 12).trim() || '0', 8)
    const type = String.fromCharCode(h[156] || 48)
    const prefix = str(h, 345, 155)
    let name = longName ?? (prefix ? `${prefix}/${str(h, 0, 100)}` : str(h, 0, 100))
    longName = null
    const data = tar.subarray(off + 512, off + 512 + size)
    if (type === 'L') longName = str(data, 0, data.length)
    else if (type === '0' || type === '\0') {
      name = name.replace(/^\.\//, '')
      out.set(name, Buffer.from(data))
    }
    off += 512 + Math.ceil(size / 512) * 512
  }
  return out
}

/** Unpack the members whose base name is in `names` into `destDir`; throws if any is missing. */
export async function extractTarGz(file: string, destDir: string, names: readonly string[]): Promise<void> {
  const members = readTar(gunzipSync(await readFile(file)))
  for (const want of names) {
    const hit = [...members.entries()].find(([n]) => posix.basename(n) === want)
    if (!hit) throw new Error(`${want} is missing from the downloaded archive`)
    await writeFile(join(destDir, want), hit[1])
  }
}

/**
 * Streaming tar reader: feed it the archive in chunks (any sizes) and it
 * writes the regular-file members whose base name is in `names` into
 * `destDir` (flattened, like extractTarGz). Everything else is skipped
 * without being held in memory.
 */
export class TarExtractor {
  private header = Buffer.alloc(0)
  private remaining = 0
  private padding = 0
  private fd: number | null = null
  private longName: Buffer[] | null = null
  private collectingLong = false
  private done = false
  readonly written = new Set<string>()
  constructor(
    private readonly destDir: string,
    private readonly names: readonly string[]
  ) {}

  feed(chunk: Uint8Array): void {
    let buf = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)
    while (buf.length && !this.done) {
      if (this.remaining > 0) {
        const n = Math.min(this.remaining, buf.length)
        const part = buf.subarray(0, n)
        if (this.fd !== null) writeSync(this.fd, part)
        else if (this.collectingLong) this.longName!.push(Buffer.from(part))
        this.remaining -= n
        buf = buf.subarray(n)
        if (this.remaining === 0) this.endMember()
        continue
      }
      if (this.padding > 0) {
        const n = Math.min(this.padding, buf.length)
        this.padding -= n
        buf = buf.subarray(n)
        continue
      }
      const need = 512 - this.header.length
      const take = buf.subarray(0, need)
      this.header = this.header.length ? Buffer.concat([this.header, take]) : Buffer.from(take)
      buf = buf.subarray(take.length)
      if (this.header.length === 512) {
        const h = this.header
        this.header = Buffer.alloc(0)
        this.startMember(h)
      }
    }
  }

  private startMember(h: Buffer): void {
    if (h.every((v) => v === 0)) {
      this.done = true
      return
    }
    const size = parseInt(str(h, 124, 12).trim() || '0', 8)
    const type = String.fromCharCode(h[156] || 48)
    const prefix = str(h, 345, 155)
    const name = this.longName ? Buffer.concat(this.longName).toString('utf8').replace(/\0.*$/s, '') : prefix ? `${prefix}/${str(h, 0, 100)}` : str(h, 0, 100)
    this.longName = null
    this.remaining = size
    this.padding = (512 - (size % 512)) % 512
    if (type === 'L') {
      this.longName = []
      this.collectingLong = true
    } else if ((type === '0' || type === '\0') && this.names.includes(posix.basename(name)) && !this.written.has(posix.basename(name))) {
      const base = posix.basename(name)
      this.fd = openSync(join(this.destDir, base), 'w')
      this.written.add(base)
    }
    if (size === 0) this.endMember()
  }

  private endMember(): void {
    if (this.fd !== null) {
      closeSync(this.fd)
      this.fd = null
    }
    this.collectingLong = false
  }

  /** Throws when a wanted member was not in the archive. */
  finish(): void {
    this.endMember()
    for (const want of this.names) if (!this.written.has(want)) throw new Error(`${want} is missing from the downloaded archive`)
  }

  close(): void {
    if (this.fd !== null) closeSync(this.fd)
    this.fd = null
  }
}

/**
 * Unpack the listed members of a .tar.bz2 (flattened into `destDir`),
 * streaming block by block; yields to the event loop between blocks so
 * progress can be reported and a cancel noticed.
 */
export async function extractTarBz2(file: string, destDir: string, names: readonly string[], onProgress?: (fraction: number) => void, signal?: AbortSignal): Promise<void> {
  const data = await readFile(file)
  const tar = new TarExtractor(destDir, names)
  try {
    let blocks = 0
    // ~one block per 900 kB of compressed input; good enough for a progress bar.
    const estimate = Math.max(1, Math.round(data.length / 700_000))
    for (const block of bunzip2Blocks(data)) {
      tar.feed(block)
      if (++blocks % 8 === 0) {
        onProgress?.(Math.min(0.99, blocks / estimate))
        await new Promise((r) => setImmediate(r))
        if (signal?.aborted) throw new Error('Cancelled')
      }
    }
    tar.finish()
  } finally {
    tar.close()
  }
}
