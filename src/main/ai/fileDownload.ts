/**
 * Download of model files published as plain HTTPS assets (GitHub releases),
 * for models that are not transformers.js repositories. Streams to
 * `<dest>.partial`, resumes an interrupted download with an HTTP Range request,
 * checks size and SHA-256, and only then renames to `dest`. A damaged download
 * is deleted and reported, never installed.
 *
 * `fetchImpl` lets the AI worker pass Electron's `net.fetch` (system proxy
 * settings) and tests a local server.
 */
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { ModelFile } from './models'

export type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{
  ok: boolean
  status: number
  headers: { get(name: string): string | null }
  body: ReadableStream<Uint8Array> | null
}>

export interface FileDownloadOptions {
  fetchImpl?: FetchLike
  signal?: AbortSignal
  /** Bytes done so far of this file and its total. */
  onProgress?: (loaded: number, total: number) => void
}

function hashOf(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256')
    createReadStream(path)
      .on('data', (c) => h.update(c))
      .on('error', reject)
      .on('end', () => resolve(h.digest('hex')))
  })
}

/** Download `file` to `dest` (verified). Resolves when `dest` holds the checked file. */
export async function downloadModelFile(file: ModelFile, dest: string, opts: FileDownloadOptions = {}): Promise<void> {
  const fetchImpl: FetchLike = opts.fetchImpl ?? ((url, init) => fetch(url, init) as unknown as ReturnType<FetchLike>)
  await mkdir(dirname(dest), { recursive: true })
  const existing = await stat(dest).catch(() => null)
  if (existing?.size === file.bytes && (await hashOf(dest)) === file.sha256) return
  const part = `${dest}.partial`
  let have = (await stat(part).catch(() => null))?.size ?? 0
  if (have > file.bytes) {
    await rm(part, { force: true })
    have = 0
  }
  if (have < file.bytes) {
    const res = await fetchImpl(file.url, { signal: opts.signal, ...(have > 0 ? { headers: { Range: `bytes=${have}-` } } : {}) })
    if (!res.ok || !res.body) throw new Error(`Download of ${file.name} failed (HTTP ${res.status})`)
    // 206 = the server continues where we stopped; 200 = it sends the whole file again.
    const resumed = res.status === 206 && have > 0
    if (!resumed) have = 0
    const out = createWriteStream(part, { flags: resumed ? 'a' : 'w' })
    let loaded = have
    opts.onProgress?.(loaded, file.bytes)
    try {
      const reader = res.body.getReader()
      for (;;) {
        if (opts.signal?.aborted) throw new Error('Cancelled')
        const { done, value } = await reader.read()
        if (done) break
        if (!out.write(value)) await new Promise<void>((r) => out.once('drain', () => r()))
        loaded += value.byteLength
        if (loaded > file.bytes) throw new Error(`${file.name} is larger than expected`)
        opts.onProgress?.(loaded, file.bytes)
      }
    } finally {
      await new Promise<void>((r) => out.end(() => r()))
    }
  }
  const size = (await stat(part)).size
  if (size !== file.bytes) throw new Error(`Download of ${file.name} is incomplete (${size} of ${file.bytes} bytes). Try again to continue it.`)
  const sum = await hashOf(part)
  if (sum !== file.sha256) {
    await rm(part, { force: true })
    throw new Error(`${file.name} failed its checksum check, so it was deleted. Try the download again.`)
  }
  await rename(part, dest)
}
