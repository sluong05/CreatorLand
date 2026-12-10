/**
 * Minimal .tar.gz reader for model archives (POSIX ustar / GNU tar): unpacks
 * the listed members, flattened into `destDir`. Nothing else is written, so a
 * crafted archive can't place files outside the model folder.
 */
import { gunzipSync } from 'node:zlib'
import { readFile, writeFile } from 'node:fs/promises'
import { join, posix } from 'node:path'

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
