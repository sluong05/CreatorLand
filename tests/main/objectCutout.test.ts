/**
 * General-object cutout (AI-010 / PH-009 / MK-012 / FX-028) and the model
 * manager's checksum / resume / verify (AI-040).
 *
 * The real-model tests run the actual rembg ONNX files when they are present
 * in CREATORLAND_TEST_OBJECT_MODELS (a folder with isnet-general-use.onnx and
 * u2netp.onnx, e.g. fetched with curl from the GitHub release); otherwise they
 * are skipped and reported.
 */
import { createServer, type Server } from 'node:http'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { downloadModelFile } from '../../src/main/ai/fileDownload'
import { downloadFileModel, transformersEngines } from '../../src/main/ai/engine'
import { deleteModel, isInstalled, listModels, markInstalled, modelDir, modelSpec, verifyModel } from '../../src/main/ai/models'
import { objectAlpha, objectInput } from '../../src/main/ai/objectMatte'
import { runTask, stabilizeMatte, type TaskContext } from '../../src/main/ai/tasks'
import { validateSpec } from '../../src/main/ai/validate'
import { registerPaths } from '../../src/main/media/pathPolicy'
import { binaryPaths } from '../../src/main/services/ffmpeg'
import { fakeEngines } from '../../src/main/ai/fakeEngines'

const dir = mkdtempSync(join(tmpdir(), 'cl-object-'))
process.env.CREATORLAND_MODELS = join(dir, 'models')
process.env.CREATORLAND_HOME = join(dir, 'home')
process.env.CREATORLAND_CACHE = join(dir, 'cache')
const REAL = process.env.CREATORLAND_TEST_OBJECT_MODELS ?? '/home/claude/dl-models'
const haveReal = existsSync(join(REAL, 'u2netp.onnx')) && existsSync(join(REAL, 'isnet-general-use.onnx'))
const ff = () => binaryPaths().ffmpeg!

/** A synthetic "product shot": a shaded mug (body + handle) on a light table with a soft shadow. Returns RGBA + its true mask. */
function productShot(W: number, H: number): { rgba: Uint8Array; mask: Uint8Array } {
  const rgba = new Uint8Array(W * H * 4)
  const mask = new Uint8Array(W * H)
  const cx = W * 0.45
  const top = H * 0.25
  const bottom = H * 0.78
  const halfW = W * 0.14
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x
      // Background: light grey gradient (table at the bottom slightly darker), soft shadow right of the mug.
      let r = 236 - (y / H) * 18
      let g = r
      let b = r + 4
      const sh = Math.exp(-(((x - cx - halfW * 1.3) / (W * 0.12)) ** 2) - (((y - bottom) / (H * 0.03)) ** 2))
      r -= 40 * sh
      g -= 40 * sh
      b -= 40 * sh
      const inBody = Math.abs(x - cx) <= halfW && y >= top && y <= bottom
      const hx = x - (cx + halfW)
      const hy = y - (top + bottom) / 2
      const hr = Math.hypot(hx / (W * 0.07), hy / (H * 0.14))
      const inHandle = hx > 0 && hr >= 0.6 && hr <= 1
      if (inBody || inHandle) {
        mask[i] = 1
        // Deep blue glaze with a cylindrical highlight.
        const u = inBody ? (x - cx) / halfW : 0.8
        const shade = 0.55 + 0.45 * Math.cos(u * 1.3)
        r = 30 * shade + 10
        g = 70 * shade + 20
        b = 190 * shade + 30
        if (inBody && Math.abs(u + 0.35) < 0.06) r = g = b = 235
      }
      rgba[i * 4] = Math.max(0, Math.min(255, Math.round(r)))
      rgba[i * 4 + 1] = Math.max(0, Math.min(255, Math.round(g)))
      rgba[i * 4 + 2] = Math.max(0, Math.min(255, Math.round(b)))
      rgba[i * 4 + 3] = 255
    }
  }
  return { rgba, mask }
}

function iou(alpha: Uint8Array, mask: Uint8Array): number {
  let inter = 0
  let uni = 0
  for (let i = 0; i < mask.length; i++) {
    const a = alpha[i] >= 128 ? 1 : 0
    if (a && mask[i]) inter++
    if (a || mask[i]) uni++
  }
  return inter / Math.max(1, uni)
}

function ctx(engines = transformersEngines()): TaskContext {
  return { engines, signal: new AbortController().signal, progress: () => undefined }
}

describe('object matte pre/post-processing', () => {
  it('normalizes like rembg and resizes back', () => {
    const rgba = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 128, 128, 128, 255])
    const x = objectInput(rgba, 2, 2, { size: 2, mean: [0.5, 0.5, 0.5], std: [1, 1, 1] })
    // Same size: pixel (0,0) red channel = 1 − 0.5.
    expect(x[0]).toBeCloseTo(0.5)
    expect(x[4 + 1]).toBeCloseTo(0.5) // green plane, pixel 1
    expect(x[0 + 1]).toBeCloseTo(-0.5) // red plane, pixel 1
    const a = objectAlpha(new Float32Array([0, 2, 4, 4]), 2, 2, 2)
    expect(Array.from(a)).toEqual([0, 128, 255, 255])
    expect(objectAlpha(new Float32Array(16).fill(3), 4, 3, 3).every((v) => v === 0)).toBe(true)
  })

  it('edge steadiness: stronger smoothing keeps more of the previous matte but passes real movement', () => {
    const prev = new Uint8Array([100, 0])
    const cur = new Uint8Array([140, 255])
    expect(Array.from(stabilizeMatte(cur, prev))).toEqual([130, 255])
    expect(Array.from(stabilizeMatte(cur, prev, 0.75))).toEqual([110, 255])
    expect(Array.from(stabilizeMatte(cur, prev, 0))).toEqual([140, 255])
  })
})

describe('model files: download, resume, checksum, verify (AI-040)', () => {
  const payload = Buffer.alloc(300_000)
  for (let i = 0; i < payload.length; i++) payload[i] = (i * 7) & 255
  const sha = createHash('sha256').update(payload).digest('hex')
  let server: Server
  let url = ''
  const hits: string[] = []
  let cutAfter = 0
  beforeAll(async () => {
    server = createServer((req, res) => {
      hits.push(req.headers.range ?? 'full')
      const m = /bytes=(\d+)-/.exec(req.headers.range ?? '')
      const from = m ? Number(m[1]) : 0
      const body = payload.subarray(from)
      res.writeHead(m ? 206 : 200, { 'content-length': String(body.length) })
      if (cutAfter > 0) {
        // Simulate a dropped connection part-way.
        res.write(body.subarray(0, cutAfter))
        cutAfter = 0
        setTimeout(() => res.destroy(), 150)
        return
      }
      res.end(body)
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
    const addr = server.address() as { port: number }
    url = `http://127.0.0.1:${addr.port}/model.onnx`
  })
  afterAll(() => server.close())

  it('installs a file only after its size and SHA-256 match, and resumes an interrupted download', async () => {
    const dest = join(dir, 'dl', 'model.onnx')
    const file = { name: 'model.onnx', url, sha256: sha, bytes: payload.length }
    cutAfter = 100_000
    await expect(downloadModelFile(file, dest)).rejects.toThrow()
    expect(existsSync(dest)).toBe(false)
    expect(statSync(`${dest}.partial`).size).toBe(100_000)
    const seen: number[] = []
    await downloadModelFile(file, dest, { onProgress: (l) => seen.push(l) })
    expect(hits[hits.length - 1]).toBe('bytes=100000-')
    expect(seen[0]).toBe(100_000)
    expect(readFileSync(dest).equals(payload)).toBe(true)
    expect(existsSync(`${dest}.partial`)).toBe(false)
  })

  it('rejects and deletes a download whose checksum is wrong', async () => {
    const dest = join(dir, 'dl2', 'model.onnx')
    await expect(downloadModelFile({ name: 'model.onnx', url, sha256: '0'.repeat(64), bytes: payload.length }, dest)).rejects.toThrow(/checksum/)
    expect(existsSync(dest)).toBe(false)
    expect(existsSync(`${dest}.partial`)).toBe(false)
  })

  it('verify detects a damaged or missing model file; delete removes it', async () => {
    // Install u2netp from a local copy (the real file when available, else a stand-in checked by the marker only).
    const d = modelDir('u2netp')
    mkdirSync(d, { recursive: true })
    if (haveReal) copyFileSync(join(REAL, 'u2netp.onnx'), join(d, 'u2netp.onnx'))
    else writeFileSync(join(d, 'u2netp.onnx'), 'stand-in')
    await markInstalled('u2netp')
    const info = (await listModels()).find((m) => m.id === 'u2netp')!
    expect(info.installed).toBe(true)
    expect(info.path).toBe(d)
    expect(info.source).toBe('github.com')
    expect(info.license).toMatch(/Apache-2.0/)
    const ok = await verifyModel('u2netp')
    expect(ok.intact).toBe(haveReal) // the stand-in differs from the published checksum
    if (!haveReal) expect(ok.problems[0]).toMatch(/damaged/)
    // Corrupt one byte.
    const buf = readFileSync(join(d, 'u2netp.onnx'))
    buf[0] ^= 0xff
    writeFileSync(join(d, 'u2netp.onnx'), buf)
    const bad = await verifyModel('u2netp')
    expect(bad.intact).toBe(false)
    expect(bad.problems.join(' ')).toMatch(/u2netp.onnx is damaged/)
    await deleteModel('u2netp')
    expect(await isInstalled('u2netp')).toBe(false)
    expect(existsSync(d)).toBe(false)
  })

  it('downloads a direct-download model through the engine with progress (local server stands in for github.com)', async () => {
    const spec = modelSpec('u2netp')
    const saved = spec.files![0]
    spec.files![0] = { name: 'u2netp.onnx', url, sha256: sha, bytes: payload.length }
    try {
      const steps: string[] = []
      await downloadFileModel('u2netp', (_f, d) => steps.push(d), undefined, (u, init) => fetch(u, init) as never)
      expect(readFileSync(join(modelDir('u2netp'), 'u2netp.onnx')).equals(payload)).toBe(true)
      expect(steps.some((s) => /Downloading u2netp.onnx/.test(s))).toBe(true)
    } finally {
      spec.files![0] = saved
      await deleteModel('u2netp')
    }
  })
})

describe('cutout task with Subject: Any object', () => {
  it('validates the subject and smoothing', () => {
    registerPaths([join(dir, 'x.png')])
    expect(() => validateSpec({ kind: 'cutout', span: { path: join(dir, 'x.png'), start: 0, duration: 0 }, subject: 'cats' })).toThrow(/subject/)
    expect(() => validateSpec({ kind: 'cutout', span: { path: join(dir, 'x.png'), start: 0, duration: 0 }, smoothing: 2 })).toThrow()
  })

  it('asks for an object model when none is installed', async () => {
    const png = join(dir, 'none.png')
    execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=white:s=64x64', '-frames:v', '1', png])
    await expect(runTask({ kind: 'cutout', span: { path: png, start: 0, duration: 0 }, image: true, subject: 'object' }, ctx(fakeEngines()))).rejects.toThrow(/object cutout model/)
  })

  it.skipIf(!haveReal)('real ISNet and U²-Net: product shot with no person gets an alpha with IoU ≥ 0.9 (and a photo cutout PNG)', async () => {
    const W = 480
    const H = 360
    const { rgba, mask } = productShot(W, H)
    for (const [id, file, min] of [
      ['isnet-general', 'isnet-general-use.onnx', 0.9],
      ['u2netp', 'u2netp.onnx', 0.9]
    ] as const) {
      mkdirSync(modelDir(id), { recursive: true })
      copyFileSync(join(REAL, file), join(modelDir(id), file))
      await markInstalled(id)
      const engine = await transformersEngines().objectMatting(id)
      const alpha = await engine.matte(rgba, W, H)
      const score = iou(alpha, mask)
      console.log(`${id}: IoU ${score.toFixed(3)}`)
      expect(score).toBeGreaterThanOrEqual(min)
    }
    expect((await verifyModel('isnet-general')).intact).toBe(true)
    // Whole task on a photo: transparent PNG with the mug kept and the table removed (ISNet picked first).
    const raw = join(dir, 'mug.rgba')
    writeFileSync(raw, rgba)
    const png = join(dir, 'mug.png')
    execFileSync(ff(), ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-i', raw, '-frames:v', '1', png])
    registerPaths([png])
    const r = (await runTask({ kind: 'cutout', span: { path: png, start: 0, duration: 0 }, image: true, subject: 'object' }, ctx())) as { path: string }
    const out = execFileSync(ff(), ['-v', 'error', '-i', r.path, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 26 })
    const alpha = new Uint8Array(W * H)
    for (let i = 0; i < W * H; i++) alpha[i] = out[i * 4 + 3]
    const score = iou(alpha, mask)
    console.log(`photo cutout task: IoU ${score.toFixed(3)}`)
    expect(score).toBeGreaterThanOrEqual(0.9)
  }, 300_000)
})
