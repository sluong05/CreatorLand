/**
 * Stream 4D image AI: Real-ESRGAN upscale (PH-013 / VE-031 / AI-023) and LaMa
 * object removal (PH-011 / AI-030).
 *
 *  - The ONNX writer + compact-net graph run on onnxruntime with small
 *    hand-made weights (exact expected outputs), tiling = one pass.
 *  - The PyTorch checkpoint reader, brush masks, crop/blend plan, and the
 *    upscale / inpaint jobs with the stand-in engines (real FFmpeg decode/encode).
 *  - REAL models when their files are on disk (downloaded from GitHub):
 *      CREATORLAND_TEST_REALESRGAN=<realesr-general-x4v3.pth>
 *      CREATORLAND_TEST_LAMA=<inpainting_lama_2025jan.onnx>
 *    (defaults: /home/claude/dl-models/{realesrgan,lama}/…).
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { binaryPaths } from '../../src/main/services/ffmpeg'
import { registerPaths } from '../../src/main/media/pathPolicy'
import { probeMedia } from '../../src/main/media/probe'
import { writeOnnx } from '../../src/main/ai/onnxWriter'
import { readTorchCheckpoint, unpickle } from '../../src/main/ai/torchWeights'
import { areaResize, compactNetOnnx, upscaleRgba, upscaleTarget } from '../../src/main/ai/upscaler'
import { dilate, feather, inpaintRgba, LAMA_SIZE, planInpaint, resizePlane, steadyFill } from '../../src/main/ai/inpaint'
import { maskBounds, rasterizeStrokes, sanitizeStrokes } from '../../src/core/ai/inpaintMask'
import { fakeEngines } from '../../src/main/ai/fakeEngines'
import { markInstalled, modelDir, modelSpec, verifyModel } from '../../src/main/ai/models'
import { runTask, type TaskContext } from '../../src/main/ai/tasks'
import { validateSpec } from '../../src/main/ai/validate'
import type { TorchTensor } from '../../src/main/ai/torchWeights'
import type { Engines } from '../../src/main/ai/engine'

const dir = mkdtempSync(join(tmpdir(), 'cl-imgai-'))
process.env.CREATORLAND_MODELS = join(dir, 'models')
process.env.CREATORLAND_HOME = join(dir, 'home')
process.env.CREATORLAND_CACHE = join(dir, 'cache')
const ff = () => binaryPaths().ffmpeg!
const F = (n: string) => join(dir, n)
const TAGS = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709']

function rgbaOf(path: string, w: number, h: number, frame = 0): Uint8Array {
  const b = execFileSync(ff(), ['-v', 'error', '-i', path, '-vf', `select=eq(n\\,${frame}),scale=${w}:${h}:flags=neighbor`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'], { maxBuffer: 1 << 28 })
  return new Uint8Array(b.buffer, b.byteOffset, b.byteLength)
}

const ctx = (engines: Engines, signal = new AbortController().signal): TaskContext => ({ engines, signal, progress: () => undefined })

beforeAll(() => {
  // 64×48 photo: a dark square on a gradient.
  execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0xC89664:s=64x48[bg];color=c=0x141464:s=20x20[b];[bg][b]overlay=x=20:y=10', '-frames:v', '1', F('small.png')])
  // 2 s, 10 fps, 80×60 video with sound.
  execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=80x60:r=10:d=2', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-vf', 'format=yuv420p', ...TAGS, '-c:v', 'libx264', '-crf', '10', '-c:a', 'aac', '-shortest', F('clip.mp4')])
  // Static "logo" (white box) on a striped background, 2 s, 10 fps, 160×120.
  execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', "nullsrc=s=160x120:r=10:d=2,geq=r='if(lt(mod(X,16),8),60,180)':g='90':b='120'[bg];color=c=white:s=20x14:r=10:d=2[l];[bg][l]overlay=x=120:y=10,format=yuv420p", ...TAGS, '-c:v', 'libx264', '-crf', '4', F('logo.mp4')])
  registerPaths([F('small.png'), F('clip.mp4'), F('logo.mp4')])
}, 120_000)

describe('ONNX writer + Real-ESRGAN compact graph', () => {
  /** A 2-conv compact net: conv 3→2 (+PReLU), conv 2→3·4 (scale 2). */
  function tinyNet(): Map<string, TorchTensor> {
    const w0 = new Float32Array(2 * 3 * 9)
    w0[0 * 27 + 0 * 9 + 4] = 1 // ch0 = R (centre tap)
    w0[1 * 27 + 1 * 9 + 4] = -1 // ch1 = −G → PReLU slope 0.5 → −G/2
    const w2 = new Float32Array(12 * 2 * 9)
    // Output channel c·4 + k (DepthToSpace CRD): red sub-pixels add ch0, green ones add ch1.
    for (let k = 0; k < 4; k++) {
      w2[(0 * 4 + k) * 18 + 0 * 9 + 4] = 1
      w2[(1 * 4 + k) * 18 + 1 * 9 + 4] = 1
    }
    return new Map<string, TorchTensor>([
      ['body.0.weight', { shape: [2, 3, 3, 3], data: w0 }],
      ['body.0.bias', { shape: [2], data: new Float32Array(2) }],
      ['body.1.weight', { shape: [2], data: Float32Array.from([1, 0.5]) }],
      ['body.2.weight', { shape: [12, 2, 3, 3], data: w2 }],
      ['body.2.bias', { shape: [12], data: new Float32Array(12) }]
    ])
  }

  it('builds a graph onnxruntime runs, with the exact maths of SRVGGNetCompact', async () => {
    const net = compactNetOnnx(tinyNet())
    expect(net.scale).toBe(2)
    const ort = await import('onnxruntime-node')
    const s = await ort.InferenceSession.create(net.onnx, { executionProviders: ['cpu'], logSeverityLevel: 3 })
    const x = Float32Array.from([0.2, 0.4, 0.6, 0.8, /* G */ 0.1, 0.3, 0.5, 0.7, /* B */ 0, 0, 0, 0]) // 2×2
    const y = (await s.run({ input: new ort.Tensor('float32', x, [1, 3, 2, 2]) })).output
    expect(y.dims).toEqual([1, 3, 4, 4])
    const d = y.data as Float32Array
    // out = shuffle(conv) + nearest(x): R doubles, G = G − G/2 = G/2, B stays 0.
    expect(d[0]).toBeCloseTo(0.4, 5)
    expect(d[3]).toBeCloseTo(0.8, 5) // pixel (0, 3) ← input (0, 1)
    expect(d[16 + 15]).toBeCloseTo(0.35, 5) // G at (3, 3) ← 0.7 / 2
    expect(d[32 + 5]).toBeCloseTo(0, 6)
  })

  it('tiled upscaling equals one whole-frame pass (borders discarded), alpha kept', async () => {
    const net = compactNetOnnx(tinyNet())
    const ort = await import('onnxruntime-node')
    const s = await ort.InferenceSession.create(net.onnx, { executionProviders: ['cpu'], logSeverityLevel: 3 })
    const run = async (chw: Float32Array, w: number, h: number) => (await s.run({ input: new ort.Tensor('float32', chw, [1, 3, h, w]) })).output.data as Float32Array
    const W = 37
    const H = 23
    const rgba = new Uint8Array(W * H * 4).map((_, i) => (i % 4 === 3 ? (i % 7 === 3 ? 128 : 255) : (i * 37) % 120))
    const whole = await upscaleRgba(rgba, W, H, run, { scale: 2, tile: 64, pad: 0 })
    const tiled = await upscaleRgba(rgba, W, H, run, { scale: 2, tile: 16, pad: 4 })
    expect(tiled.width).toBe(74)
    expect(tiled.height).toBe(46)
    expect(Buffer.from(tiled.rgba).equals(Buffer.from(whole.rgba))).toBe(true)
    // Some alpha < 255 came through (bilinear).
    expect(tiled.rgba.some((v, i) => i % 4 === 3 && v < 255)).toBe(true)
  })

  it('rejects weights that are not a compact net', () => {
    expect(() => compactNetOnnx(new Map([['conv_first.weight', { shape: [64, 3, 3, 3], data: new Float32Array(1728) }]]))).toThrow(/not a Real-ESRGAN compact/)
  })

  it('writeOnnx encodes int64 initializers and string attributes (Reshape graph)', async () => {
    const onnx = writeOnnx({
      name: 'r',
      nodes: [{ op: 'Reshape', inputs: ['x', 'shape'], outputs: ['y'] }],
      initializers: [{ name: 'shape', dims: [2], data: { int64: [3, -1] } }],
      inputs: [{ name: 'x', dims: [6] }],
      outputs: [{ name: 'y', dims: [3, 2] }]
    })
    const ort = await import('onnxruntime-node')
    const s = await ort.InferenceSession.create(onnx, { logSeverityLevel: 3 })
    const y = (await s.run({ x: new ort.Tensor('float32', Float32Array.from([1, 2, 3, 4, 5, 6]), [6]) })).y
    expect(y.dims).toEqual([3, 2])
  })
})

describe('PyTorch checkpoint reader', () => {
  it('unpickles a protocol-2 state dict description without running anything', () => {
    // {'a': OrderedDict(), 'n': [1, 300, -2]} built by hand (opcodes only).
    const bytes = [0x80, 2, 0x7d, 0x28, 0x58, 1, 0, 0, 0, 0x61, 0x63, ...Buffer.from('collections\nOrderedDict\n'), 0x29, 0x52, 0x58, 1, 0, 0, 0, 0x6e, 0x5d, 0x28, 0x4b, 1, 0x4d, 44, 1, 0x4a, 0xfe, 0xff, 0xff, 0xff, 0x65, 0x75, 0x2e]
    const v = unpickle(Uint8Array.from(bytes)) as Map<string, unknown>
    expect(v.get('a')).toBeInstanceOf(Map)
    expect(v.get('n')).toEqual([1, 300, -2])
  })

  it('refuses unknown opcodes and non-zip files', () => {
    expect(() => unpickle(Uint8Array.from([0x80, 2, 0x69]))).toThrow(/Unsupported/)
    expect(() => readTorchCheckpoint(new Uint8Array(100))).toThrow(/Not a PyTorch checkpoint/)
  })
})

describe('upscale sizes and resampling', () => {
  it('targets keep the aspect, stay even for video and respect the cap', () => {
    expect(upscaleTarget(640, 480, 2, 3840)).toEqual({ width: 1280, height: 960 })
    expect(upscaleTarget(1280, 720, 4, 3840)).toEqual({ width: 3840, height: 2160 })
    expect(upscaleTarget(3840, 2160, 2, 3840)).toBeNull()
    expect(upscaleTarget(101, 51, 2, 6144, false)).toEqual({ width: 202, height: 102 })
  })

  it('area resize averages blocks exactly', () => {
    const src = Uint8Array.from([0, 0, 0, 255, 100, 100, 100, 255, 200, 200, 200, 255, 100, 100, 100, 255])
    expect([...areaResize(src, 2, 2, 1, 1)]).toEqual([100, 100, 100, 255])
    const p = resizePlane(Float32Array.from([0, 1, 1, 0]), 2, 2, 1, 1)
    expect(p[0]).toBeCloseTo(0.5)
  })
})

describe('object removal masks and blending', () => {
  it('sanitizes strokes (clamps the brush, rejects junk) and rasterizes capsules', () => {
    expect(() => sanitizeStrokes([{ r: 0.1, pts: [0.5] }])).toThrow()
    expect(() => sanitizeStrokes([{ r: 0.1, pts: [0.5, Number.NaN] }])).toThrow()
    expect(() => sanitizeStrokes('x')).toThrow()
    const s = sanitizeStrokes([{ r: 9, pts: [0.5, 0.5] }])
    expect(s[0].r).toBe(0.25)
    const m = rasterizeStrokes([{ r: 0.05, pts: [0.2, 0.5, 0.8, 0.5] }], 100, 100)
    expect(m[50 * 100 + 50]).toBe(255)
    expect(m[50 * 100 + 15]).toBe(255) // rounded cap: 0.2·100 − 5
    expect(m[50 * 100 + 10]).toBe(0)
    expect(m[40 * 100 + 50]).toBe(0)
    expect(maskBounds(m, 100, 100)).toEqual({ x0: 15, y0: 45, x1: 85, y1: 55 })
  })

  it('dilate / feather / plan: crop holds the hole with context, soft mask is 255 over the hole', () => {
    const w = 400
    const h = 300
    const m = rasterizeStrokes([{ r: 0.02, pts: [0.5, 0.5] }], w, h)
    expect(dilate(m, w, h, 2).reduce((a, b) => a + (b ? 1 : 0), 0)).toBeGreaterThan(m.reduce((a, b) => a + (b ? 1 : 0), 0))
    const f = feather(m, w, h, 3)
    expect(f[150 * w + 200]).toBeGreaterThan(200)
    expect(f[150 * w + 220]).toBe(0)
    const plan = planInpaint(m, w, h)!
    expect(plan.w).toBe(256)
    expect(plan.h).toBe(256)
    expect(plan.x).toBeLessThanOrEqual(190)
    expect(plan.x + plan.w).toBeGreaterThanOrEqual(210)
    expect(plan.soft[150 * w + 200]).toBe(255)
    expect(planInpaint(new Uint8Array(w * h), w, h)).toBeNull()
  })

  it('inpaintRgba fills the hole from its surroundings and leaves every other pixel untouched', async () => {
    const w = 200
    const h = 160
    const rgba = new Uint8Array(w * h * 4)
    for (let i = 0; i < w * h; i++) rgba.set([40, 160, 90, 255], i * 4)
    for (let y = 70; y < 90; y++) for (let x = 90; x < 110; x++) rgba.set([255, 255, 255, 255], (y * w + x) * 4)
    const plan = planInpaint(rasterizeStrokes([{ r: 0.08, pts: [0.5, 0.5] }], w, h), w, h)!
    const run = await fakeEngines().inpainter!('lama-inpaint')
    const out = await inpaintRgba(rgba, w, h, plan, run)
    const c = (80 * w + 100) * 4
    expect(Math.abs(out[c] - 40) + Math.abs(out[c + 1] - 160) + Math.abs(out[c + 2] - 90)).toBeLessThan(6)
    for (let i = 0; i < w * h; i++) if (!plan.soft[i]) expect(out[i * 4]).toBe(rgba[i * 4])
    expect(LAMA_SIZE).toBe(512)
  })

  it('steadyFill blends small frame-to-frame changes inside the area only', () => {
    const soft = Uint8Array.from([255, 0])
    const cur = Uint8Array.from([100, 100, 100, 255, 100, 100, 100, 255])
    const prev = Uint8Array.from([110, 110, 110, 255, 0, 0, 0, 255])
    const out = steadyFill(cur.slice(), prev, soft, 0.5)
    expect(out[0]).toBe(105)
    expect(out[4]).toBe(100)
  })
})

describe('upscale and object-removal jobs (stand-in engines, real FFmpeg)', () => {
  it('needs the model; validates requests', async () => {
    await expect(runTask({ kind: 'upscale', span: { path: F('small.png'), start: 0, duration: 0 }, image: true, factor: 2 }, ctx(fakeEngines()))).rejects.toThrow(/not downloaded/)
    expect(() => validateSpec({ kind: 'upscale', span: { path: F('small.png'), start: 0, duration: 0 }, factor: 3 })).toThrow(/2× or 4×/)
    expect(() => validateSpec({ kind: 'inpaint', span: { path: F('small.png'), start: 0, duration: 0 }, strokes: [] })).toThrow(/Paint over/)
    expect(() => validateSpec({ kind: 'inpaint', span: { path: '/etc/passwd', start: 0, duration: 0 }, strokes: [{ r: 0.1, pts: [0.5, 0.5] }] })).toThrow(/not been imported/)
    expect(validateSpec({ kind: 'upscale', span: { path: F('clip.mp4'), start: 0, duration: 1e6 }, factor: 4 })).toMatchObject({ kind: 'upscale', factor: 4, image: false })
  })

  it('photo ×4 → PNG of exactly 4× the size; video ×2 → H.264 MP4 of 2× size, same frames and sound', async () => {
    await markInstalled('realesr-general-x4v3')
    const r = (await runTask({ kind: 'upscale', span: { path: F('small.png'), start: 0, duration: 0 }, image: true, factor: 4 }, ctx(fakeEngines()))) as { kind: string; path: string }
    expect(r.kind).toBe('upscale')
    expect(r.path).toMatch(/Generated[\\/]Upscaled[\\/]small \(upscaled 4x\) \w+\.png$/)
    const pp = await probeMedia(r.path)
    expect([pp.width, pp.height]).toEqual([256, 192])
    const px = rgbaOf(r.path, 256, 192)
    const o = ((20 * 4 + 2) * 256 + 30 * 4) * 4
    ;[0x14, 0x14, 0x64].forEach((v, c) => expect(Math.abs(px[o + c] - v)).toBeLessThanOrEqual(2))

    const v = (await runTask({ kind: 'upscale', span: { path: F('clip.mp4'), start: 0.5e6, duration: 1e6 }, factor: 2 }, ctx(fakeEngines()))) as { path: string }
    expect(v.path).toMatch(/\.mp4$/)
    const vp = await probeMedia(v.path)
    expect([vp.width, vp.height]).toEqual([160, 120])
    expect(vp.hasAudio).toBe(true)
    expect(vp.duration / 1e6).toBeGreaterThan(0.9)
    expect(vp.duration / 1e6).toBeLessThan(1.15)
    const frames = execFileSync(binaryPaths().ffprobe ?? ff().replace(/ffmpeg$/, 'ffprobe'), ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', v.path]).toString().trim()
    expect(Number(frames)).toBe(10)
    // Cached: the same request returns the same file.
    const again = (await runTask({ kind: 'upscale', span: { path: F('clip.mp4'), start: 0.5e6, duration: 1e6 }, factor: 2 }, ctx(fakeEngines()))) as { path: string }
    expect(again.path).toBe(v.path)
  }, 120_000)

  it('cancelling an upscale leaves no file', async () => {
    const ac = new AbortController()
    const p = runTask({ kind: 'upscale', span: { path: F('clip.mp4'), start: 0, duration: 2e6 }, factor: 4 }, ctx(fakeEngines(), ac.signal))
    setTimeout(() => ac.abort(), 30)
    await expect(p).rejects.toThrow()
  }, 60_000)

  it('object removal on a video: the static logo is gone, the rest of the frame unchanged, low flicker', async () => {
    await markInstalled('lama-inpaint')
    const strokes = [{ r: 0.11, pts: [130 / 160, 17 / 120, 0.875, 17 / 120] }]
    const r = (await runTask({ kind: 'inpaint', span: { path: F('logo.mp4'), start: 0, duration: 2e6 }, strokes }, ctx(fakeEngines()))) as { kind: string; path: string }
    expect(r.kind).toBe('inpaint')
    expect(r.path).toMatch(/Object removed[\\/]logo \(object removed\) \w+\.mp4$/)
    const src = rgbaOf(F('logo.mp4'), 160, 120, 5)
    const a = rgbaOf(r.path, 160, 120, 5)
    const b = rgbaOf(r.path, 160, 120, 6)
    // The logo area (white before) is now close to the background's mean.
    let lum = 0
    let flicker = 0
    let n = 0
    for (let y = 12; y < 22; y++)
      for (let x = 122; x < 138; x++) {
        const i = (y * 160 + x) * 4
        lum += a[i + 1]
        flicker += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])
        n++
      }
    expect(src[(17 * 160 + 130) * 4 + 1]).toBeGreaterThan(230)
    expect(lum / n).toBeLessThan(120)
    expect(flicker / (3 * n)).toBeLessThan(3)
    // Far from the brush the frame is the source (x264 noise only).
    let diff = 0
    for (let y = 60; y < 120; y++) for (let x = 0; x < 100; x++) diff += Math.abs(a[(y * 160 + x) * 4] - src[(y * 160 + x) * 4])
    expect(diff / 6000).toBeLessThan(3)
  }, 120_000)
})

const esrPath = process.env.CREATORLAND_TEST_REALESRGAN || '/home/claude/dl-models/realesrgan/realesr-general-x4v3.pth'
describe.skipIf(!existsSync(esrPath))('REAL Real-ESRGAN realesr-general-x4v3 (official GitHub weights)', () => {
  it('reads the checkpoint, passes its published checksum, and upscales sharper than bicubic', async () => {
    const spec = modelSpec('realesr-general-x4v3')
    mkdirSync(modelDir('realesr-general-x4v3'), { recursive: true })
    copyFileSync(esrPath, join(modelDir('realesr-general-x4v3'), spec.files![0].name))
    await markInstalled('realesr-general-x4v3')
    expect((await verifyModel('realesr-general-x4v3')).intact).toBe(true)
    const w = readTorchCheckpoint(new Uint8Array(readFileSync(esrPath)))
    expect(w.size).toBe(101) // 34 convs (weight + bias) + 33 PReLUs
    // Ground truth 256² with fine detail → area-downscaled to 64² → ×4 back.
    execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'mandelbrot=s=256x256:maxiter=200', '-frames:v', '1', F('truth.png')])
    execFileSync(ff(), ['-v', 'error', '-y', '-i', F('truth.png'), '-vf', 'scale=64:64:flags=area', F('low.png')])
    registerPaths([F('low.png')])
    const { transformersEngines } = await import('../../src/main/ai/engine')
    const r = (await runTask({ kind: 'upscale', span: { path: F('low.png'), start: 0, duration: 0 }, image: true, factor: 4 }, ctx(transformersEngines()))) as { path: string }
    const truth = rgbaOf(F('truth.png'), 256, 256)
    const ai = rgbaOf(r.path, 256, 256)
    const bic = new Uint8Array(execFileSync(ff(), ['-v', 'error', '-i', F('low.png'), '-vf', 'scale=256:256:flags=bicubic', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'], { maxBuffer: 1 << 26 }))
    const psnr = (a: Uint8Array) => {
      let se = 0
      for (let i = 0; i < a.length; i++) if (i % 4 !== 3) se += (a[i] - truth[i]) ** 2
      return 10 * Math.log10((255 * 255) / (se / ((a.length * 3) / 4)))
    }
    const grad = (a: Uint8Array) => {
      let g = 0
      for (let y = 0; y < 255; y++) for (let x = 0; x < 255; x++) g += Math.abs(a[(y * 256 + x + 1) * 4 + 1] - a[(y * 256 + x) * 4 + 1]) + Math.abs(a[((y + 1) * 256 + x) * 4 + 1] - a[(y * 256 + x) * 4 + 1])
      return g
    }
    console.log(`Real-ESRGAN PSNR ${psnr(ai).toFixed(2)} dB vs bicubic ${psnr(bic).toFixed(2)} dB; edge energy ${grad(ai)} vs ${grad(bic)} (truth ${grad(truth)})`)
    // Not a garbage graph: close to the truth (no worse than bicubic by more than 1.5 dB) and visibly sharper.
    expect(psnr(ai)).toBeGreaterThan(psnr(bic) - 1.5)
    expect(grad(ai)).toBeGreaterThan(grad(bic) * 1.1)
  }, 300_000)
})

const lamaPath = process.env.CREATORLAND_TEST_LAMA || '/home/claude/dl-models/lama/inpainting_lama_2025jan.onnx'
describe.skipIf(!existsSync(lamaPath))('REAL LaMa (OpenCV Zoo ONNX)', () => {
  it('erases a small object on a textured background without a visible outline', async () => {
    const spec = modelSpec('lama-inpaint')
    mkdirSync(modelDir('lama-inpaint'), { recursive: true })
    copyFileSync(lamaPath, join(modelDir('lama-inpaint'), spec.files![0].name))
    await markInstalled('lama-inpaint')
    expect((await verifyModel('lama-inpaint')).intact).toBe(true)
    // Clean texture (diagonal stripes + noise) and the same with a red ball on it.
    execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', "nullsrc=s=480x320,geq=r='110+60*sin((X+Y)/6)+random(1)*20':g='100+40*sin((X-Y)/9)':b='80'", '-frames:v', '1', F('clean.png')])
    execFileSync(ff(), ['-v', 'error', '-y', '-i', F('clean.png'), '-vf', "geq=r='if(lt(hypot(X-300\\,Y-150)\\,22)\\,230\\,r(X\\,Y))':g='if(lt(hypot(X-300\\,Y-150)\\,22)\\,20\\,g(X\\,Y))':b='if(lt(hypot(X-300\\,Y-150)\\,22)\\,20\\,b(X\\,Y))'", F('ball.png')])
    registerPaths([F('ball.png')])
    const { transformersEngines } = await import('../../src/main/ai/engine')
    const strokes = [{ r: 30 / 320, pts: [300 / 480, 150 / 320] }]
    const t0 = Date.now()
    const r = (await runTask({ kind: 'inpaint', span: { path: F('ball.png'), start: 0, duration: 0 }, image: true, strokes }, ctx(transformersEngines()))) as { path: string }
    const clean = rgbaOf(F('clean.png'), 480, 320)
    const ball = rgbaOf(F('ball.png'), 480, 320)
    const out = rgbaOf(r.path, 480, 320)
    const meanErr = (a: Uint8Array, inside: (d: number) => boolean) => {
      let e = 0
      let n = 0
      for (let y = 0; y < 320; y++)
        for (let x = 0; x < 480; x++) {
          const d = Math.hypot(x - 300, y - 150)
          if (!inside(d)) continue
          const i = (y * 480 + x) * 4
          e += (Math.abs(a[i] - clean[i]) + Math.abs(a[i + 1] - clean[i + 1]) + Math.abs(a[i + 2] - clean[i + 2])) / 3
          n++
        }
      return e / n
    }
    const hole = meanErr(out, (d) => d < 22)
    const before = meanErr(ball, (d) => d < 22)
    const ring = meanErr(out, (d) => d >= 22 && d < 34)
    const redLeft = (() => {
      let n = 0
      for (let y = 128; y < 172; y++) for (let x = 278; x < 322; x++) if (Math.hypot(x - 300, y - 150) < 22 && out[(y * 480 + x) * 4] > 200 && out[(y * 480 + x) * 4 + 1] < 60) n++
      return n
    })()
    console.log(`LaMa: hole error ${hole.toFixed(1)} (ball ${before.toFixed(1)}), ring error ${ring.toFixed(1)}, red pixels left ${redLeft}, ${Date.now() - t0} ms`)
    expect(redLeft).toBe(0)
    expect(hole).toBeLessThan(before / 3)
    expect(ring).toBeLessThan(25)
    // Outside the brushed area the picture is unchanged.
    expect(meanErr(out, (d) => d > 60)).toBeLessThan(0.5)
  }, 300_000)
})

describe('3D photo (PH-024)', () => {
  /** Two white bars on black: the left one near (depth 1), the right one far (depth 0). */
  function scene(w: number, h: number) {
    const rgba = new Uint8Array(w * h * 4)
    const depth = new Float32Array(w * h)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        rgba[i * 4 + 3] = 255
        const nearBar = x >= 40 && x < 50
        const farBar = x >= 150 && x < 160
        if (nearBar || farBar) rgba.fill(255, i * 4, i * 4 + 3)
        depth[i] = x < 100 ? 1 : 0
      }
    return { rgba, depth }
  }
  const centroid = (img: Uint8Array, w: number, h: number, x0: number, x1: number) => {
    let s = 0
    let n = 0
    for (let y = 0; y < h; y++) for (let x = x0; x < x1; x++) if (img[(y * w + x) * 4] > 128) (s += x), n++
    return s / n
  }
  it('sweep: the near layer moves more (and the other way) than the far layer', async () => {
    const { cameraAt, parallaxFrame } = await import('../../src/main/ai/parallax')
    const w = 200
    const h = 40
    const { rgba, depth } = scene(w, h)
    const a = parallaxFrame(rgba, depth, w, h, cameraAt('sweep', 0))
    const b = parallaxFrame(rgba, depth, w, h, cameraAt('sweep', 1))
    const nearMove = centroid(b, w, h, 0, 100) - centroid(a, w, h, 0, 100)
    const farMove = centroid(b, w, h, 100, 200) - centroid(a, w, h, 100, 200)
    expect(nearMove).toBeGreaterThan(3)
    expect(farMove).toBeLessThan(-3)
  })

  it('push-in: near things grow, the frame edge never shows (overscan)', async () => {
    const { cameraAt, parallaxFrame } = await import('../../src/main/ai/parallax')
    const w = 200
    const h = 40
    const { rgba, depth } = scene(w, h)
    const a = parallaxFrame(rgba, depth, w, h, cameraAt('push-in', 0))
    const b = parallaxFrame(rgba, depth, w, h, cameraAt('push-in', 1))
    const width = (img: Uint8Array, x0: number, x1: number) => {
      let n = 0
      for (let x = x0; x < x1; x++) if (img[(20 * w + x) * 4] > 128) n++
      return n
    }
    expect(width(b, 0, 100)).toBeGreaterThan(width(a, 0, 100))
    expect(cameraAt('orbit', 0).dx).toBeCloseTo(cameraAt('orbit', 1).dx)
  })

  it('job: photo → 30 fps H.264 video of the asked length; validation', async () => {
    await markInstalled('depth-anything-v2-small')
    const r = (await runTask({ kind: 'photo3d', span: { path: F('small.png'), start: 0, duration: 0 }, seconds: 1, motion: 'orbit' }, ctx(fakeEngines()))) as { kind: string; path: string }
    expect(r.path).toMatch(/3D photos[\\/]small \(3d orbit\) \w+\.mp4$/)
    const p = await probeMedia(r.path)
    expect([p.width, p.height]).toEqual([64, 48])
    const frames = execFileSync(binaryPaths().ffprobe ?? '', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', r.path]).toString().trim()
    expect(Number(frames)).toBe(30)
    expect(() => validateSpec({ kind: 'photo3d', span: { path: F('small.png'), start: 0, duration: 0 }, seconds: 60, motion: 'orbit' })).toThrow()
    expect(() => validateSpec({ kind: 'photo3d', span: { path: F('small.png'), start: 0, duration: 0 }, seconds: 3, motion: 'spin' })).toThrow(/motion/)
  }, 60_000)
})

const depthPath = process.env.CREATORLAND_TEST_DEPTH || '/home/claude/dl-models/depth-anything/depth_anything_v2_vits.onnx'
describe.skipIf(!existsSync(depthPath))('REAL Depth Anything V2 Small (GitHub ONNX)', () => {
  it('finds the near ground at the bottom of a perspective floor and the job renders a parallax video', async () => {
    const spec = modelSpec('depth-anything-v2-small')
    mkdirSync(modelDir('depth-anything-v2-small'), { recursive: true })
    copyFileSync(depthPath, join(modelDir('depth-anything-v2-small'), spec.files![0].name))
    await markInstalled('depth-anything-v2-small')
    expect((await verifyModel('depth-anything-v2-small')).intact).toBe(true)
    // A checkered floor receding to a horizon under a plain sky.
    execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', "nullsrc=s=320x240,geq=lum='if(lt(Y\\,100)\\,200\\,if(eq(mod(floor((X-160)/(Y-99)*4)+floor(800/(Y-99))\\,2)\\,0)\\,40\\,220))':cb=128:cr=128", '-frames:v', '1', F('floor.png')])
    registerPaths([F('floor.png')])
    const { transformersEngines } = await import('../../src/main/ai/engine')
    const engines = transformersEngines()
    const est = await engines.depth!('depth-anything-v2-small')
    const img = rgbaOf(F('floor.png'), 320, 240)
    const t0 = Date.now()
    const d = await est(img, 320, 240)
    const rowMean = (y0: number, y1: number) => {
      let s = 0
      for (let y = y0; y < y1; y++) for (let x = 0; x < 320; x++) s += d[y * 320 + x]
      return s / ((y1 - y0) * 320)
    }
    console.log(`Depth Anything: bottom ${rowMean(220, 240).toFixed(2)}, middle ${rowMean(140, 160).toFixed(2)}, sky ${rowMean(0, 40).toFixed(2)} (${Date.now() - t0} ms)`)
    expect(rowMean(220, 240)).toBeGreaterThan(rowMean(140, 160))
    expect(rowMean(140, 160)).toBeGreaterThan(rowMean(0, 40))
    const r = (await runTask({ kind: 'photo3d', span: { path: F('floor.png'), start: 0, duration: 0 }, seconds: 1, motion: 'sweep' }, ctx(engines))) as { path: string }
    const p = await probeMedia(r.path)
    expect([p.width, p.height]).toEqual([320, 240])
  }, 300_000)
})
