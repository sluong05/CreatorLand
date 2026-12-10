/**
 * Scene-change scores of a video span with the bundled FFmpeg (`select` scene
 * score on a small downscaled copy, so it runs much faster than real time).
 * Results are cached as JSON per file identity + span. Cancellable: the
 * FFmpeg process is killed.
 */
import { readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { SceneScoreDto } from '../../shared/smartCut'
import { cacheSubdir } from '../services/appPaths'
import { spawnFfmpeg } from '../services/ffmpeg'
import { cacheKey } from './cache'
import { parseProgressTime } from './jobs'

export const SCENES_VERSION = 1
/** Scores below this are never a cut; not stored, to keep the cache small. */
const MIN_STORED_SCORE = 0.02

/** FFmpeg arguments for the scene score of [startUs, startUs + durUs). Exported for tests. */
export function sceneArgs(src: string, startUs: number, durUs: number): string[] {
  return [
    '-hide_banner', '-nostdin', '-nostats',
    '-ss', (startUs / 1e6).toFixed(6),
    '-i', src,
    '-t', (durUs / 1e6).toFixed(6),
    '-map', '0:v:0', '-an', '-sn', '-dn',
    '-vf', "scale=160:-2,select='gte(scene,0)',metadata=mode=print:key=lavfi.scene_score:file=-",
    '-progress', 'pipe:2',
    '-f', 'null', '-'
  ]
}

/** Parse `metadata=mode=print` output into source-time scores (offset = span start, µs). */
export function parseSceneScores(text: string, offsetUs: number): SceneScoreDto[] {
  const out: SceneScoreDto[] = []
  let t: number | null = null
  for (const line of text.split('\n')) {
    const f = /pts_time:([-\d.e+]+)/.exec(line)
    if (f) {
      t = Number(f[1])
      continue
    }
    const m = /lavfi\.scene_score=([\d.e+-]+)/.exec(line)
    if (m && t != null && Number.isFinite(t)) {
      const score = Number(m[1])
      if (Number.isFinite(score) && score >= MIN_STORED_SCORE) out.push({ t: Math.round(offsetUs + t * 1e6), score: Math.round(score * 1e4) / 1e4 })
      t = null
    }
  }
  return out
}

export interface SceneControl {
  cancelled: boolean
  kill?: () => void
}

/** Scene scores of a span; `onProgress` gets 0..1. Throws "Cancelled" when cancelled. */
export async function detectScenes(src: string, startUs: number, durUs: number, onProgress: (p: number) => void, ctl: SceneControl): Promise<SceneScoreDto[]> {
  if (!Number.isFinite(startUs) || !Number.isFinite(durUs) || startUs < 0 || durUs <= 0) throw new Error('Invalid range')
  const st = await stat(src)
  const file = join(cacheSubdir('analysis'), `${cacheKey(src, st.size, st.mtimeMs)}.scenes-v${SCENES_VERSION}-${Math.round(startUs)}-${Math.round(durUs)}.json`)
  try {
    const cached = JSON.parse(await readFile(file, 'utf8')) as SceneScoreDto[]
    if (Array.isArray(cached)) return cached
  } catch {
    // not cached yet
  }
  const scores = await new Promise<SceneScoreDto[]>((resolve, reject) => {
    const proc = spawnFfmpeg(sceneArgs(src, startUs, durUs))
    let out = ''
    let err = ''
    ctl.kill = () => proc.kill('SIGKILL')
    if (ctl.cancelled) proc.kill('SIGKILL')
    proc.stdout?.on('data', (d: Buffer) => (out += d.toString()))
    proc.stderr?.on('data', (d: Buffer) => {
      err = (err + d.toString()).slice(-20000)
      const t = parseProgressTime(err)
      if (t != null) onProgress(Math.min(0.99, Math.max(0, t / durUs)))
    })
    proc.on('error', reject)
    proc.on('close', (code) => {
      if (ctl.cancelled) return reject(new Error('Cancelled'))
      if (code !== 0) return reject(new Error(`Scene detection failed: ${err.trim().split('\n').filter((l) => !/=/.test(l)).pop() ?? `exit ${code}`}`))
      resolve(parseSceneScores(out, startUs))
    })
  })
  onProgress(1)
  await writeFile(file, JSON.stringify(scores)).catch(() => undefined)
  return scores
}
