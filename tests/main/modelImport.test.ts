/** AI-040: install a model from a folder, offline, with checksum checks. */
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const dir = mkdtempSync(join(tmpdir(), 'cl-modelimport-'))
process.env.CREATORLAND_MODELS = join(dir, 'models')
process.env.CREATORLAND_HOME = join(dir, 'home')
process.env.CREATORLAND_CACHE = join(dir, 'cache')

import { MODEL_SPECS, isInstalled, modelDir, verifyModel } from '../../src/main/ai/models'
import { importModelFromFolder, requiredRepoFiles } from '../../src/main/ai/modelImport'

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex')
const REAL = process.env.CREATORLAND_TEST_OBJECT_MODELS ?? '/home/claude/dl-models'

describe('install a model from a folder (AI-040)', () => {
  it('transformers.js folder: needs config.json + the ONNX files; checks a checksum list; marks installed so Verify works', async () => {
    const spec = MODEL_SPECS.find((m) => m.id === 'whisper-tiny')!
    expect(requiredRepoFiles(spec).files).toEqual(['config.json', 'onnx/encoder_model.onnx', 'onnx/decoder_model_merged_quantized.onnx'])
    const src = join(dir, 'whisper-tiny_timestamped')
    mkdirSync(join(src, 'onnx'), { recursive: true })
    writeFileSync(join(src, 'config.json'), '{"model_type":"whisper"}')
    await expect(importModelFromFolder('whisper-tiny', src)).rejects.toThrow(/onnx\/encoder_model.onnx is missing/)
    writeFileSync(join(src, 'onnx', 'encoder_model.onnx'), 'enc')
    writeFileSync(join(src, 'onnx', 'decoder_model_merged_quantized.onnx'), 'dec')
    writeFileSync(join(src, 'tokenizer.json'), '{}')
    // A checksum list that does not match -> refused, nothing installed.
    writeFileSync(join(src, 'SHA256SUMS'), `${sha('other')}  onnx/encoder_model.onnx\n`)
    await expect(importModelFromFolder('whisper-tiny', src)).rejects.toThrow(/does not match/)
    expect(await isInstalled('whisper-tiny')).toBe(false)
    writeFileSync(join(src, 'SHA256SUMS'), `${sha('enc')}  onnx/encoder_model.onnx\n${sha('dec')} *onnx/decoder_model_merged_quantized.onnx\n`)
    const r = await importModelFromFolder('whisper-tiny', src)
    expect(r.checked).toBe('manifest')
    expect(await isInstalled('whisper-tiny')).toBe(true)
    expect(readFileSync(join(modelDir('whisper-tiny'), 'onnx', 'encoder_model.onnx'), 'utf8')).toBe('enc')
    expect((await verifyModel('whisper-tiny')).intact).toBe(true)
    // The install carries a checksum list, so its folder can be imported on another Mac (parent folder picked).
    expect(existsSync(join(modelDir('whisper-tiny'), 'creatorland-model.json'))).toBe(true)
  })

  it('a repository folder without a checksum list installs with checksums recorded; a wrong folder is refused', async () => {
    const parent = join(dir, 'copied')
    const src = join(parent, 'Xenova', 'modnet')
    mkdirSync(join(src, 'onnx'), { recursive: true })
    await expect(importModelFromFolder('modnet', parent)).rejects.toThrow(/config.json not found/)
    writeFileSync(join(src, 'config.json'), '{}')
    writeFileSync(join(src, 'onnx', 'model_quantized.onnx'), 'q')
    await expect(importModelFromFolder('modnet', parent)).rejects.toThrow(/ONNX model file is missing/)
    writeFileSync(join(src, 'onnx', 'model.onnx'), 'm')
    const r = await importModelFromFolder('modnet', parent)
    expect(r.checked).toBe('recorded')
    expect((await verifyModel('modnet')).intact).toBe(true)
    await expect(importModelFromFolder('modnet', join(dir, 'nope'))).rejects.toThrow(/Choose the folder/)
  })

  it('direct-download model: the file must match the published size and SHA-256', async () => {
    const src = join(dir, 'u2')
    mkdirSync(join(src, 'sub'), { recursive: true })
    writeFileSync(join(src, 'sub', 'u2netp.onnx'), 'not the model')
    await expect(importModelFromFolder('u2netp', src)).rejects.toThrow(/not the published file/)
    expect(await isInstalled('u2netp')).toBe(false)
  })

  it.skipIf(!existsSync(join(REAL, 'u2netp.onnx')))('real U²-Net small file from GitHub installs from a folder and verifies', async () => {
    const src = join(dir, 'real')
    mkdirSync(src)
    copyFileSync(join(REAL, 'u2netp.onnx'), join(src, 'u2netp.onnx'))
    const r = await importModelFromFolder('u2netp', src)
    expect(r.checked).toBe('pinned')
    expect((await verifyModel('u2netp')).intact).toBe(true)
  })
})
