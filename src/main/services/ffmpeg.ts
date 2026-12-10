/**
 * Locates the bundled FFmpeg / ffprobe binaries and runs them safely.
 *
 * Binaries come from the `ffmpeg-static` and `@ffprobe-installer/ffprobe` npm
 * packages (both install only the binary for the build machine's platform and
 * CPU; `ffprobe-static` was dropped because its "darwin/arm64" ffprobe is
 * really an Intel binary) and
 * are shipped inside the app (unpacked from the asar archive, see
 * electron-builder.yml). Processes are spawned with execFile/spawn and an
 * argument ARRAY — never through a shell — so file names cannot inject commands.
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import ffmpegStatic from 'ffmpeg-static'
import { createRequire } from 'node:module'

/** @ffprobe-installer throws at load when its platform package is missing; treat that as "no ffprobe". */
function ffprobeInstallerPath(): string | null {
  try {
    return (createRequire(__filename)('@ffprobe-installer/ffprobe') as { path: string }).path
  } catch {
    return null
  }
}

function unpacked(p: string | null | undefined): string | null {
  if (!p) return null
  // Inside a packaged app the binaries live in app.asar.unpacked.
  const fixed = p.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1')
  return existsSync(fixed) ? fixed : null
}

let cached: { ffmpeg: string | null; ffprobe: string | null } | null = null

export function binaryPaths(): { ffmpeg: string | null; ffprobe: string | null } {
  if (cached) return cached
  cached = { ffmpeg: unpacked(ffmpegStatic), ffprobe: unpacked(ffprobeInstallerPath()) }
  return cached
}

export class FfmpegError extends Error {}

export interface RunOptions {
  timeoutMs?: number
  maxBuffer?: number
}

/** Run a binary to completion and return stdout. */
export function runTool(bin: 'ffmpeg' | 'ffprobe', args: string[], opts: RunOptions = {}): Promise<string> {
  const path = binaryPaths()[bin]
  if (!path) return Promise.reject(new FfmpegError(`${bin} binary not found`))
  return new Promise((resolve, reject) => {
    execFile(
      path,
      args,
      { timeout: opts.timeoutMs ?? 60_000, maxBuffer: opts.maxBuffer ?? 32 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) reject(new FfmpegError(`${bin} failed: ${stderr?.toString().trim().split('\n').slice(-3).join(' ') || err.message}`))
        else resolve(stdout.toString())
      }
    )
  })
}

/** Start a long-running ffmpeg process (export, proxies). Caller owns the process. */
export function spawnFfmpeg(args: string[]): ChildProcess {
  const path = binaryPaths().ffmpeg
  if (!path) throw new FfmpegError('ffmpeg binary not found')
  return spawn(path, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
}

export async function ffmpegVersion(): Promise<string | null> {
  try {
    const out = await runTool('ffmpeg', ['-hide_banner', '-version'], { timeoutMs: 10_000 })
    return out.split('\n')[0]?.trim() ?? null
  } catch {
    return null
  }
}

let filterList: Promise<Set<string>> | null = null

/** True when the bundled FFmpeg has the named filter (e.g. rubberband; builds differ per platform). */
export async function hasFilter(name: string): Promise<boolean> {
  filterList ??= runTool('ffmpeg', ['-hide_banner', '-filters'], { timeoutMs: 15_000 })
    .then((out) => new Set(out.split('\n').map((l) => l.trim().split(/\s+/)[1]).filter((x): x is string => !!x)))
    .catch(() => new Set<string>())
  return (await filterList).has(name)
}

let encoderList: Promise<Set<string>> | null = null

/** True when the bundled FFmpeg has the named encoder (e.g. libmp3lame). */
export async function hasEncoder(name: string): Promise<boolean> {
  encoderList ??= runTool('ffmpeg', ['-hide_banner', '-encoders'], { timeoutMs: 15_000 })
    .then((out) => new Set(out.split('\n').map((l) => l.trim().split(/\s+/)[1]).filter((x): x is string => !!x)))
    .catch(() => new Set<string>())
  return (await encoderList).has(name)
}
