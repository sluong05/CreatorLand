import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { binaryPaths } from '../../src/main/services/ffmpeg'
import { probeMedia } from '../../src/main/media/probe'
import { registerPaths } from '../../src/main/media/pathPolicy'
import { transcribeWordWindows } from '../../src/main/ai/engine'
import { CAPTION_BLOCK_SECONDS, motionMap, quietestCut, runTask, stabilizeMatte, weightedCenter, type TaskContext } from '../../src/main/ai/tasks'
import type { Engines } from '../../src/main/ai/engine'
import { deleteModel, isInstalled, listModels, markInstalled } from '../../src/main/ai/models'
import { pitchFilter, renderVoice, voiceFilter } from '../../src/main/ai/voice'
import { parseVoices, sayArgs, synthesize, listVoices } from '../../src/main/ai/tts'
import { AiJobQueue } from '../../src/main/ai/jobs'
import { validateSpec } from '../../src/main/ai/validate'
import { VOICE_PRESETS, type AiJob, type AiJobResult } from '../../src/shared/ai'
import { workingSize } from '../../src/main/ai/streams'

const dir = mkdtempSync(join(tmpdir(), 'cl-ai-'))
process.env.CREATORLAND_MODELS = join(dir, 'models')
process.env.CREATORLAND_HOME = join(dir, 'home')
process.env.CREATORLAND_CACHE = join(dir, 'cache')
const ff = () => binaryPaths().ffmpeg!
const tone = join(dir, 'tone.wav')
const speech = join(dir, 'long.m4a')
const boxVideo = join(dir, 'box.mp4')
const boxImage = join(dir, 'box.png')

/** Decode a file's first frame to RGBA with libvpx (which keeps VP9 alpha). */
function firstFrameRgba(path: string, w: number, h: number, vp9 = true): Buffer {
  return execFileSync(ff(), ['-v', 'error', ...(vp9 ? ['-c:v', 'libvpx-vp9'] : []), '-i', path, '-frames:v', '1', '-vf', `scale=${w}:${h}`, '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'], { maxBuffer: 1 << 26 })
}

/** Zero crossings per second of the first channel: a crude pitch meter. */
function crossingsPerSecond(path: string): number {
  const pcm = execFileSync(ff(), ['-v', 'error', '-i', path, '-ac', '1', '-ar', '48000', '-f', 'f32le', 'pipe:1'], { maxBuffer: 1 << 26 })
  const f = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4)
  let n = 0
  for (let i = 1; i < f.length; i++) if ((f[i - 1] < 0) !== (f[i] < 0)) n++
  return n / 2 / (f.length / 48000)
}

beforeAll(() => {
  execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=1:sample_rate=48000', '-af', 'volume=0.5', tone])
  // 400 s: tone, silence, tone... so captions must be split into blocks at a quiet point.
  execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=400:sample_rate=16000', '-af', "volume='if(lt(mod(t,10),8),0.5,0)':eval=frame", '-c:a', 'aac', speech])
  // A red box sliding left -> right over green, with sound.
  execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=green:size=160x90:rate=10:duration=2', '-f', 'lavfi', '-i', 'color=c=red:size=30x30:rate=10:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=500:duration=2', '-filter_complex', "[0][1]overlay=x='5+t*55':y=30[v]", '-map', '[v]', '-map', '2:a', '-pix_fmt', 'yuv420p', '-shortest', boxVideo])
  execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=green:size=100x60', '-f', 'lavfi', '-i', 'color=c=red:size=20x20', '-filter_complex', '[0][1]overlay=x=40:y=20', '-frames:v', '1', boxImage])
}, 120_000)

/** Fake engines: "person" = red pixels; speech returns one segment per block, recording the block lengths. */
function fakeEngines(blocks: number[] = []): Engines {
  return {
    async speech() {
      return {
        async transcribe(pcm) {
          blocks.push(pcm.length / 16000)
          return { segments: [{ text: ' Hello there.', start: 0.5, end: 1.5 }, { text: '[BLANK_AUDIO]', start: 2, end: 3 }], language: 'en' }
        }
      }
    },
    async matting() {
      return {
        async matte(rgba, w, h) {
          const out = new Uint8Array(w * h)
          for (let i = 0; i < w * h; i++) out[i] = rgba[i * 4] > 150 && rgba[i * 4 + 1] < 100 ? 255 : 0
          return out
        }
      }
    },
    async objectMatting() {
      return this.matting()
    },
    async enhancer() {
      throw new Error('not used')
    },
    async separator() {
      throw new Error('not used')
    },
    async translator() {
      return { translate: async (texts: string[]) => texts.map((t) => t.toUpperCase()) }
    },
    async kokoro() {
      return { speak: async (text: string) => new Float32Array(2400 * text.length).fill(0.1) }
    },
    async download(_id, onProgress) {
      onProgress(0.5, 'Downloading model.onnx')
    }
  }
}

function ctx(engines: Engines, progress: [number, string?][] = []): TaskContext {
  return { engines, signal: new AbortController().signal, progress: (f, d) => progress.push([f, d]) }
}

describe('model catalog', () => {
  it('lists optional models, none installed until downloaded; delete removes them', async () => {
    const before = await listModels()
    expect(before.map((m) => m.id).slice(0, 6)).toEqual(['whisper-tiny', 'whisper-base', 'whisper-small', 'modnet', 'isnet-general', 'u2netp'])
    expect(before.map((m) => m.id)).toContain('deepfilternet3')
    expect(before.every((m) => !m.installed && m.sizeMb > 0 && m.license)).toBe(true)
    const r = await runTask({ kind: 'download', modelId: 'whisper-tiny' }, ctx(fakeEngines()))
    expect(r).toEqual({ kind: 'download', modelId: 'whisper-tiny' })
    expect(await isInstalled('whisper-tiny')).toBe(true)
    await deleteModel('whisper-tiny')
    expect(await isInstalled('whisper-tiny')).toBe(false)
  })

  it('translates caption texts in batches with an installed translation model (AI-003)', async () => {
    await runTask({ kind: 'download', modelId: 'opus-mt-en-es' }, ctx(fakeEngines()))
    const texts = Array.from({ length: 19 }, (_, i) => `line ${i}\nnext`)
    const steps: number[] = []
    const r = await runTask({ kind: 'translate', modelId: 'opus-mt-en-es', texts }, { ...ctx(fakeEngines()), progress: (f: number) => steps.push(f) })
    expect(r).toEqual({ kind: 'translate', texts: texts.map((t) => t.replace('\n', ' ').toUpperCase()) })
    expect(steps.length).toBeGreaterThanOrEqual(3)
    await deleteModel('opus-mt-en-es')
  })

  it('neural text to speech writes a 24 kHz WAV once the voice model is installed (AI-015)', async () => {
    await expect(runTask({ kind: 'tts', text: 'Hi there', voice: 'kokoro:af_heart' }, ctx(fakeEngines()))).rejects.toThrow(/not downloaded/)
    await runTask({ kind: 'download', modelId: 'kokoro-82m' }, ctx(fakeEngines()))
    const r = await runTask({ kind: 'tts', text: 'Hi there', voice: 'kokoro:af_heart', rate: 1.2 }, ctx(fakeEngines()))
    expect(r.kind).toBe('tts')
    const path = (r as { path: string }).path
    expect(existsSync(path)).toBe(true)
    const p = await probeMedia(path)
    expect(p.hasAudio).toBe(true)
    await expect(runTask({ kind: 'tts', text: 'x', voice: 'kokoro:nobody' }, ctx(fakeEngines()))).rejects.toThrow('Unknown voice')
    await deleteModel('kokoro-82m')
  })

  it('refuses to run a job whose model is not downloaded', async () => {
    await expect(runTask({ kind: 'captions', modelId: 'whisper-base', span: { path: tone, start: 0, duration: 1e6 } }, ctx(fakeEngines()))).rejects.toThrow(/not downloaded/)
  })
})

describe('auto captions (fake recognizer, real audio decoding)', () => {
  it('transcribes long audio in blocks cut at quiet points and offsets segment times', async () => {
    await markInstalled('whisper-base')
    const blocks: number[] = []
    const r = (await runTask({ kind: 'captions', modelId: 'whisper-base', span: { path: speech, start: 0, duration: 400e6 } }, ctx(fakeEngines(blocks)))) as Extract<AiJobResult, { kind: 'captions' }>
    expect(blocks.length).toBe(2)
    // First block ends in a silent gap (8-10 s of every 10) between 290 and 310 s.
    expect(blocks[0]).toBeGreaterThan(CAPTION_BLOCK_SECONDS - 10)
    expect(blocks[0] % 10).toBeGreaterThanOrEqual(7.9)
    expect(blocks[0] + blocks[1]).toBeCloseTo(400, 0)
    expect(r.segments).toHaveLength(4)
    expect(r.segments[2].start).toBeCloseTo(blocks[0] + 0.5, 3)
    expect(r.seconds).toBe(400)
  }, 60_000)

  it('decodes only the clip span', async () => {
    const blocks: number[] = []
    await runTask({ kind: 'captions', modelId: 'whisper-base', span: { path: speech, start: 12e6, duration: 3e6 } }, ctx(fakeEngines(blocks)))
    expect(blocks[0]).toBeCloseTo(3, 1)
  })

  it('offsets word timestamps with their block and reports exact word timing', async () => {
    const engines = fakeEngines()
    const base = await engines.speech('whisper-base')
    engines.speech = async () => ({
      async transcribe(pcm, opts) {
        const r = await base.transcribe(pcm, opts)
        expect(opts.words).toBe(true)
        return { ...r, segments: [{ text: ' Hello there.', start: 0.5, end: 1.5, words: [{ text: ' Hello', start: 0.5, end: 1 }, { text: ' there.', start: 1, end: 1.5 }] }] }
      }
    })
    const r = (await runTask({ kind: 'captions', modelId: 'whisper-base', span: { path: speech, start: 0, duration: 400e6 } }, ctx(engines))) as Extract<AiJobResult, { kind: 'captions' }>
    expect(r.wordTimes).toBe(true)
    expect(r.segments).toHaveLength(2)
    expect(r.segments[1].words?.[1].start).toBeCloseTo(r.segments[1].start + 0.5, 3)
  }, 60_000)

  it('word windows stay under 30 s, cut in pauses, and drop broken word times', async () => {
    // 70 s: 8 s of sound, 2 s of silence, repeating.
    const rate = 16000
    const pcm = new Float32Array(rate * 70).map((_, i) => ((i / rate) % 10 < 8 ? Math.sin(i / 3) * 0.5 : 0))
    const windows: number[] = []
    let call = 0
    const segs = await transcribeWordWindows(pcm, async (win) => {
      windows.push(win.length / rate)
      call++
      // Second window: every word at the same instant (the transformers.js chunking bug's symptom).
      if (call === 2) return { text: ' broken words', chunks: [{ text: ' broken', timestamp: [3, 3] }, { text: ' words', timestamp: [3, 3] }] }
      return { text: ' a b', chunks: [{ text: ' a', timestamp: [1, 1.5] }, { text: ' b', timestamp: [1.5, null] }] }
    })
    expect(windows.every((w) => w <= 29)).toBe(true)
    expect(windows.reduce((a, b) => a + b, 0)).toBeCloseTo(70, 1)
    // Cuts land in the silent stretches.
    expect(windows[0] % 10).toBeGreaterThanOrEqual(7.9)
    expect(segs[0].words).toEqual([
      { text: 'a', start: 1, end: 1.5 },
      { text: 'b', start: 1.5, end: windows[0] }
    ])
    expect(segs[1].words).toBeUndefined()
    expect(segs[1].text).toBe('broken words')
    expect(segs[2].words?.[0].start).toBeCloseTo(windows[0] + windows[1] + 1, 3)
  })

  it('quietestCut finds the silent window', () => {
    const pcm = new Float32Array(16000 * 4).map((_, i) => (i > 16000 * 2 && i < 16000 * 2.6 ? 0 : Math.sin(i)))
    const cut = quietestCut(pcm, 0, pcm.length)
    expect(cut / 16000).toBeGreaterThan(2)
    expect(cut / 16000).toBeLessThan(2.6)
  })
})

describe('person cutout (fake matte, real decode/encode)', () => {
  it('writes a VP9 WebM with alpha and the original audio', async () => {
    await markInstalled('modnet')
    const progress: [number, string?][] = []
    const r = (await runTask({ kind: 'cutout', span: { path: boxVideo, start: 0, duration: 2e6 } }, ctx(fakeEngines(), progress))) as { path: string }
    expect(r.path.endsWith('.webm')).toBe(true)
    expect(r.path.startsWith(join(dir, 'home', 'Generated', 'Cutouts'))).toBe(true)
    const pr = await probeMedia(r.path)
    expect(pr.hasAudio).toBe(true)
    expect(pr.videoCodec).toBe('vp9')
    expect(pr.duration / 1e6).toBeCloseTo(2, 0)
    const px = firstFrameRgba(r.path, 160, 90)
    const at = (x: number, y: number) => px[(y * 160 + x) * 4 + 3]
    expect(at(20, 45)).toBeGreaterThan(200) // inside the box at t=0 (x 5..35)
    expect(at(120, 20)).toBeLessThan(40) // background
    expect(progress.some(([, d]) => d?.startsWith('Cutting out frame'))).toBe(true)
    // Same inputs -> same file (cached), no re-render.
    const again = (await runTask({ kind: 'cutout', span: { path: boxVideo, start: 0, duration: 2e6 } }, ctx(fakeEngines()))) as { path: string }
    expect(again.path).toBe(r.path)
  }, 60_000)

  it('MK-012 clip cutout: source size (2560 px stays 2560, above 4096 capped), no audio, validated flag', async () => {
    const big = join(dir, 'big.mp4')
    execFileSync(binaryPaths().ffmpeg!, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=2560x1440:r=10:d=0.5', '-f', 'lavfi', '-i', 'sine=d=0.5', '-shortest', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', big])
    await registerPaths([big])
    expect(validateSpec({ kind: 'cutout', span: { path: big, start: 0, duration: 5e5 }, sourceSize: true })).toMatchObject({ sourceSize: true })
    expect(validateSpec({ kind: 'cutout', span: { path: big, start: 0, duration: 5e5 }, sourceSize: 'x' })).not.toHaveProperty('sourceSize')
    const r = (await runTask({ kind: 'cutout', span: { path: big, start: 0, duration: 5e5 }, sourceSize: true }, ctx(fakeEngines()))) as { path: string; width: number; height: number }
    expect([r.width, r.height]).toEqual([2560, 1440])
    const pr = await probeMedia(r.path)
    expect([pr.width, pr.height]).toEqual([2560, 1440])
    expect(pr.hasAudio).toBe(false)
    // The older body-effect copy stays capped at 1920.
    const old = (await runTask({ kind: 'cutout', span: { path: big, start: 0, duration: 5e5 } }, ctx(fakeEngines()))) as { width: number }
    expect(old.width).toBe(1920)
    expect(workingSize(7680, 4320, 4096)).toEqual({ width: 4096, height: 2304 })
  }, 120_000)

  it('cuts out a photo to a transparent PNG', async () => {
    const r = (await runTask({ kind: 'cutout', span: { path: boxImage, start: 0, duration: 0 }, image: true }, ctx(fakeEngines()))) as { path: string }
    expect(r.path.endsWith('.png')).toBe(true)
    const px = firstFrameRgba(r.path, 100, 60, false)
    expect(px[(30 * 100 + 50) * 4 + 3]).toBe(255)
    expect(px[(5 * 100 + 5) * 4 + 3]).toBe(0)
  })

  it('smooths small matte changes but follows big ones', () => {
    const prev = Uint8Array.from([0, 200, 255])
    const cur = Uint8Array.from([20, 180, 0])
    expect([...stabilizeMatte(cur, prev)]).toEqual([15, 185, 0])
  })
})

describe('auto reframe tracking', () => {
  it('follows motion left to right when no person model is installed', async () => {
    await deleteModel('modnet')
    const r = (await runTask({ kind: 'reframe', span: { path: boxVideo, start: 0, duration: 2e6 }, samplesPerSecond: 5 }, ctx(fakeEngines()))) as Extract<AiJobResult, { kind: 'reframe' }>
    expect(r.method).toBe('motion')
    expect(r.width).toBe(160)
    const moving = r.samples.filter((s) => s.weight > 0.05)
    expect(moving.length).toBeGreaterThan(4)
    expect(moving[moving.length - 1].x).toBeGreaterThan(moving[0].x + 0.2)
  }, 30_000)

  it('without the person model, follows the subject found by an installed object model (AI-009)', async () => {
    await deleteModel('modnet')
    await markInstalled('u2netp')
    const r = (await runTask({ kind: 'reframe', span: { path: boxVideo, start: 0, duration: 2e6 }, samplesPerSecond: 5 }, ctx(fakeEngines()))) as Extract<AiJobResult, { kind: 'reframe' }>
    expect(r.method).toBe('object')
    expect(r.samples[0].x).toBeCloseTo((5 + 15) / 160, 1)
    expect(r.samples[r.samples.length - 1].x).toBeGreaterThan(0.6)
    await deleteModel('u2netp')
  }, 30_000)

  it('uses the person matte when the model is installed', async () => {
    await markInstalled('modnet')
    const r = (await runTask({ kind: 'reframe', span: { path: boxVideo, start: 0, duration: 2e6 }, samplesPerSecond: 5 }, ctx(fakeEngines()))) as Extract<AiJobResult, { kind: 'reframe' }>
    expect(r.method).toBe('person')
    expect(r.samples[0].x).toBeCloseTo((5 + 15) / 160, 1)
    expect(r.samples[r.samples.length - 1].x).toBeGreaterThan(0.6)
    expect(r.samples[0].y).toBeCloseTo(0.5, 1)
  }, 30_000)

  it('weightedCenter and motionMap', () => {
    const w = new Uint8Array(4 * 2)
    w[3] = 255
    expect(weightedCenter(w, 4, 2)).toMatchObject({ x: 3.5 / 4, y: 0.25 })
    const a = new Uint8Array(8).fill(0)
    const b = Uint8Array.from([255, 255, 255, 255, 0, 0, 0, 255])
    expect([...motionMap(a, b)]).toEqual([255, 0])
    expect(workingSize(1920, 1080, 512)).toEqual({ width: 512, height: 288 })
    expect(workingSize(101, 51, 4096)).toEqual({ width: 102, height: 52 })
  })
})

describe('voice changer', () => {
  it('builds duration-preserving pitch filters', () => {
    expect(pitchFilter(0)).toBe('anull')
    expect(pitchFilter(12)).toBe('asetrate=96000,aresample=48000,atempo=0.500000')
    expect(pitchFilter(-24)).toContain('atempo=2.000000,atempo=2.000000')
  })

  it.each(VOICE_PRESETS.map((p) => p.id))('renders the %s preset', async (preset) => {
    const out = await renderVoice({ path: tone, start: 0, duration: 1e6 }, preset)
    const pr = await probeMedia(out)
    expect(pr.audioCodec).toBe('flac')
    expect(pr.duration / 1e6).toBeCloseTo(1, 1)
    expect(voiceFilter(preset)).toMatch(/alimiter/)
  }, 30_000)

  it('chipmunk raises and deep lowers the pitch', async () => {
    const base = crossingsPerSecond(tone)
    const up = crossingsPerSecond(await renderVoice({ path: tone, start: 0, duration: 1e6 }, 'chipmunk'))
    const down = crossingsPerSecond(await renderVoice({ path: tone, start: 0, duration: 1e6 }, 'deep'))
    expect(base).toBeCloseTo(300, -1)
    expect(up / base).toBeCloseTo(Math.pow(2, 7 / 12), 1)
    expect(down / base).toBeCloseTo(Math.pow(2, -5 / 12), 1)
  })
})

describe('text to speech', () => {
  it('parses macOS voice lists (old and new formats)', () => {
    const v = parseVoices('Alex                en_US    # Most people recognize me by my voice.\nEddy (English (US)) en_US    # Hello! My name is Eddy.\nAmélie              fr_CA    # Bonjour, je m’appelle Amélie.\n\n')
    expect(v.map((x) => x.name)).toEqual(['Alex', 'Eddy (English (US))', 'Amélie'])
    expect(v[2].locale).toBe('fr_CA')
  })

  it('passes text through a file, never as an argument', () => {
    expect(sayArgs('/t/in.txt', '/t/out.wav', 'Samantha', 1.5)).toEqual(['-v', 'Samantha', '-r', '263', '-f', '/t/in.txt', '-o', '/t/out.wav', '--file-format=WAVE', '--data-format=LEI16@48000'])
  })

  it('synthesizes with the say binary (fake here) into the Generated folder', async () => {
    const fake = join(dir, 'fake-say')
    // Writes 0.5 s of tone to the -o path, like `say` would write speech.
    writeFileSync(fake, `#!/bin/sh\nif [ "$1" = "-v" ] && [ "$2" = "?" ]; then echo "Samantha            en_US    # Hello"; exit 0; fi\nout=""; while [ $# -gt 0 ]; do [ "$1" = "-o" ] && out="$2"; shift; done\n"${ff()}" -v error -y -f lavfi -i sine=duration=0.5 -f wav "$out"\n`)
    chmodSync(fake, 0o755)
    process.env.CREATORLAND_SAY_BIN = fake
    expect((await listVoices())[0].name).toBe('Samantha')
    const out = await synthesize('Game, set and match!', { voice: 'Samantha' })
    expect(existsSync(out)).toBe(true)
    expect(out).toContain(join('Generated', 'Speech'))
    expect((await probeMedia(out)).hasAudio).toBe(true)
    await expect(synthesize('hi', { voice: 'Nobody' })).rejects.toThrow(/Unknown voice/)
    await expect(synthesize('   ', {})).rejects.toThrow(/Type some text/)
  })
})

describe('job queue', () => {
  it('runs heavy jobs one at a time and cancels', async () => {
    const order: string[] = []
    const runner = (spec: { kind: string }, _p: unknown, signal: AbortSignal) =>
      new Promise<AiJobResult>((resolve, reject) => {
        order.push(`start ${spec.kind}`)
        const t = setTimeout(() => {
          order.push(`end ${spec.kind}`)
          resolve({ kind: 'cutout', path: '/x.webm' })
        }, 50)
        signal.addEventListener('abort', () => {
          clearTimeout(t)
          reject(new Error('Cancelled'))
        })
      })
    const events: AiJob[] = []
    const q = new AiJobQueue((j) => events.push(j), runner as never)
    const a = q.start({ kind: 'cutout', span: { path: '/a', start: 0, duration: 1 } }, 'A')
    const b = q.start({ kind: 'reframe', span: { path: '/a', start: 0, duration: 1 } }, 'B')
    const c = q.start({ kind: 'cutout', span: { path: '/a', start: 0, duration: 1 } }, 'C')
    expect(q.cancel(c.id)).toBe(true)
    expect((await q.waitFor(a.id)).state).toBe('done')
    expect((await q.waitFor(b.id)).state).toBe('done')
    expect((await q.waitFor(c.id)).state).toBe('cancelled')
    expect(order).toEqual(['start cutout', 'end cutout', 'start reframe', 'end reframe'])
    const d = q.start({ kind: 'cutout', span: { path: '/a', start: 0, duration: 1 } }, 'D')
    await new Promise((r) => setTimeout(r, 10))
    q.cancel(d.id)
    expect((await q.waitFor(d.id)).state).toBe('cancelled')
    // Two downloads of one model share a job.
    const e1 = q.start({ kind: 'download', modelId: 'modnet' }, 'E')
    const e2 = q.start({ kind: 'download', modelId: 'modnet' }, 'E')
    expect(e2.id).toBe(e1.id)
  })
})

describe('request validation', () => {
  it('only accepts imported files and known options', async () => {
    expect(() => validateSpec({ kind: 'cutout', span: { path: '/etc/passwd', start: 0, duration: 1 } })).toThrow(/not been imported/)
    await registerPaths([tone])
    expect(validateSpec({ kind: 'voice', span: { path: tone, start: 0, duration: 1e6 }, preset: 'robot' })).toMatchObject({ preset: 'robot' })
    expect(() => validateSpec({ kind: 'voice', span: { path: tone, start: 0, duration: 1e6 }, preset: 'rm -rf' })).toThrow()
    expect(() => validateSpec({ kind: 'download', modelId: 'evil' })).toThrow(/Unknown model/)
    expect(validateSpec({ kind: 'captions', modelId: 'whisper-base', span: { path: tone, start: 0, duration: 1e6 }, language: 'en; rm' })).not.toHaveProperty('language')
    expect(() => validateSpec({ kind: 'tts', text: 'hi', rate: 9 })).toThrow()
  })
})
