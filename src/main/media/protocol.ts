/**
 * `clmedia://local/<encoded absolute path>` — read-only streaming of
 * registered media files to the renderer, with HTTP Range support so
 * <video>/<audio> can seek in multi-GB files without loading them into memory.
 */
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { protocol } from 'electron'
import { MEDIA_SCHEME, extensionOf, pathFromMediaUrl } from '../../shared/mediaFormats'
import { isAllowed } from './pathPolicy'
import { parseRange } from './rangeParse'

const MIME: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  heic: 'image/heic',
  heif: 'image/heif',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  aac: 'audio/aac',
  m4a: 'audio/mp4',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  aif: 'audio/aiff',
  aiff: 'audio/aiff'
}

/** Must run before app 'ready'. */
export function registerMediaSchemePrivileges(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }
  ])
}

/**
 * CORS is enabled so the renderer can draw media into canvases/WebGL and read
 * pixels back (needed for compositing and frame export) without tainting.
 * The page is the only client of this scheme, so '*' exposes nothing new: the
 * path allowlist is the actual access control.
 */
const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Range',
  'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges'
}

export function handleMediaProtocol(): void {
  protocol.handle(MEDIA_SCHEME, async (request) => {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: CORS })
    const path = pathFromMediaUrl(request.url)
    if (!path || !isAllowed(path)) return new Response('Forbidden', { status: 403, headers: CORS })
    const st = await stat(path).catch(() => null)
    if (!st || !st.isFile()) return new Response('Not found', { status: 404, headers: CORS })
    const type = MIME[extensionOf(path)] ?? 'application/octet-stream'
    const range = parseRange(request.headers.get('Range'), st.size)
    const headers: Record<string, string> = { ...CORS, 'Content-Type': type, 'Accept-Ranges': 'bytes' }
    if (request.headers.get('Range') && !range) {
      return new Response(null, { status: 416, headers: { ...CORS, 'Content-Range': `bytes */${st.size}` } })
    }
    if (st.size === 0) return new Response(null, { status: 200, headers: { ...headers, 'Content-Length': '0' } })
    const start = range?.start ?? 0
    const end = range?.end ?? st.size - 1
    headers['Content-Length'] = String(end - start + 1)
    if (range) headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`
    const body = Readable.toWeb(createReadStream(path, { start, end })) as unknown as ReadableStream
    return new Response(body, { status: range ? 206 : 200, headers })
  })
}
