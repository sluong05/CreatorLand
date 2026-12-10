/**
 * DeepFilterNet 3 networks on onnxruntime-node (AI worker only). The DSP
 * around them is in core/audio/deepFilter.ts.
 */
import { join } from 'node:path'
import type { DfnRunner } from '../../core/audio/deepFilter'

export const DFN_FILES = ['enc.onnx', 'erb_dec.onnx', 'df_dec.onnx'] as const

/** Load the three networks from `dir` and return a runner for core/audio/deepFilter.ts. */
export async function loadDeepFilterRunner(dir: string): Promise<DfnRunner> {
  const ort = await import('onnxruntime-node')
  const opts = { executionProviders: ['cpu'], intraOpNumThreads: 2 }
  const [enc, erbDec, dfDec] = await Promise.all(DFN_FILES.map((f) => ort.InferenceSession.create(join(dir, f), opts)))
  return async (featErb, featSpec, frames) => {
    const e = await enc.run({
      feat_erb: new ort.Tensor('float32', featErb, [1, 1, frames, 32]),
      feat_spec: new ort.Tensor('float32', featSpec, [1, 2, frames, 96])
    })
    const m = await erbDec.run({ emb: e.emb, e3: e.e3, e2: e.e2, e1: e.e1, e0: e.e0 })
    const c = await dfDec.run({ emb: e.emb, c0: e.c0 })
    return { mask: m[erbDec.outputNames[0]].data as Float32Array, coefs: c[dfDec.outputNames[0]].data as Float32Array }
  }
}
