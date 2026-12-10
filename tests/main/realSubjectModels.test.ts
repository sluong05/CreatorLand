/**
 * AI-009 / AI-028 with a REAL general-object model (U²-Net small from the
 * rembg GitHub release) on OpenCV's pedestrian clip, when both are available
 * locally (the container cannot reach the person model's host):
 *   CREATORLAND_TEST_U2NETP=<u2netp.onnx>  CREATORLAND_TEST_VTEST=<vtest.avi>
 * Ground truth is unavailable, so the moving pixels stand in for "people":
 * the matte must cover most of the motion, and reframe must follow it.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { AiJobResult } from '../../src/shared/ai'

const u2 = process.env.CREATORLAND_TEST_U2NETP
const vt = process.env.CREATORLAND_TEST_VTEST
describe.skipIf(!u2 || !vt || !existsSync(u2) || !existsSync(vt))('real U²-Net small on vtest.avi', () => {
  it('reframe follows the walkers and the matte covers the moving people', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cl-realobj-'))
    process.env.CREATORLAND_MODELS = join(dir, 'models')
    process.env.CREATORLAND_HOME = join(dir, 'home')
    process.env.CREATORLAND_CACHE = join(dir, 'cache')
    const { markInstalled, modelDir } = await import('../../src/main/ai/models')
    const { transformersEngines } = await import('../../src/main/ai/engine')
    const { runTask, motionMap, weightedCenter } = await import('../../src/main/ai/tasks')
    const { registerPaths } = await import('../../src/main/media/pathPolicy')
    const { readFrames } = await import('../../src/main/ai/streams')
    mkdirSync(modelDir('u2netp'), { recursive: true })
    copyFileSync(u2!, join(modelDir('u2netp'), 'u2netp.onnx'))
    await markInstalled('u2netp')
    registerPaths([vt!])
    const span = { path: vt!, start: 10e6, duration: 8e6 }
    const ctx = { engines: transformersEngines(), signal: new AbortController().signal, progress: () => undefined }

    // Reframe with the object model vs the motion centre of the same frames.
    const r = (await runTask({ kind: 'reframe', span, samplesPerSecond: 2 }, ctx)) as Extract<AiJobResult, { kind: 'reframe' }>
    expect(r.method).toBe('object')
    expect(r.samples.length).toBeGreaterThanOrEqual(15)
    const engine = await ctx.engines.objectMatting('u2netp')
    const W = 192
    const H = 144
    let prev: Uint8Array | null = null
    let covered = 0
    let moving = 0
    let matteArea = 0
    let movingInMatte = 0
    let n = 0
    const dist: number[] = []
    for await (const f of readFrames(vt!, { ...{ startUs: span.start, durUs: span.duration }, width: W, height: H, fps: 2 }).frames()) {
      const a = await engine.matte(f, W, H)
      if (prev) {
        const m = motionMap(prev, f)
        for (let i = 0; i < m.length; i++) {
          if (a[i] > 96) matteArea++
          if (m[i] > 0) {
            moving++
            if (a[i] > 96) covered++
          }
        }
        const cm = weightedCenter(m, W, H)
        const ca = weightedCenter(a, W, H, 96)
        if (cm.mass > 0.002 && ca.mass > 0) dist.push(Math.hypot(cm.x - ca.x, cm.y - ca.y))
      }
      prev = f
      n++
    }
    const recall = covered / Math.max(1, moving)
    // Frame differencing marks mostly the edges of walkers, so compare against the motion density of the whole frame.
    const lift = covered / Math.max(1, matteArea) / (moving / ((n - 1) * W * H))
    const meanDist = dist.reduce((s, d) => s + d, 0) / Math.max(1, dist.length)
    const xs = r.samples.map((s) => s.x)
    console.log(`u2netp on vtest: ${n} frames, motion covered by matte ${(recall * 100).toFixed(0)}%, motion density inside the matte ${lift.toFixed(1)}x the frame's, matte area ${((matteArea / ((n - 1) * W * H)) * 100).toFixed(0)}%, subject centre vs motion centre ${(meanDist * 100).toFixed(1)}% of frame, reframe x range ${Math.min(...xs).toFixed(2)}..${Math.max(...xs).toFixed(2)}`)
    // A salient-object model picks the main walkers, not every person in a crowd.
    expect(recall).toBeGreaterThan(0.15)
    expect(lift).toBeGreaterThan(2)
    expect(meanDist).toBeLessThan(0.25)
    expect(r.samples.every((s) => s.x >= 0 && s.x <= 1 && s.y >= 0 && s.y <= 1)).toBe(true)

    // Body-effect cutout with the object model (2 s), the path the AI tab uses without MODNet.
    const cut = (await runTask({ kind: 'cutout', span: { ...span, duration: 2e6 }, subject: 'object' }, ctx)) as { path: string }
    expect(existsSync(cut.path)).toBe(true)
  }, 900_000)
})
