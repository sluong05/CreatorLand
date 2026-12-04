/**
 * AI worker entry, started with Electron's utilityProcess (one process per
 * heavy job). It loads transformers.js/onnxruntime, runs the job and reports
 * back over the parent port, then exits. Killing the process cancels the job.
 *
 * Messages in:  { type: 'run', spec, env }
 * Messages out: { type: 'progress', fraction, detail } | { type: 'done', result } | { type: 'error', message }
 */
import type { AiJobSpec } from '../../shared/ai'
import { transformersEngines } from './engine'
import { fakeEngines } from './fakeEngines'
import { runTask } from './tasks'

interface ParentPort {
  on(event: 'message', cb: (e: { data: unknown }) => void): void
  postMessage(msg: unknown): void
}

const port = (process as unknown as { parentPort?: ParentPort }).parentPort
if (!port) throw new Error('ai-worker must run as an Electron utility process')

port.on('message', (e) => {
  const msg = e.data as { type: string; spec: AiJobSpec; env: Record<string, string> }
  if (msg?.type !== 'run') return
  // Paths decided by the main process (models dir, projects root, cache) so both agree.
  Object.assign(process.env, msg.env)
  const abort = new AbortController()
  runTask(msg.spec, {
    engines: process.env.CREATORLAND_AI_FAKE_ENGINES === '1' ? fakeEngines() : transformersEngines(),
    signal: abort.signal,
    progress: (fraction, detail) => port.postMessage({ type: 'progress', fraction, detail })
  })
    .then((result) => port.postMessage({ type: 'done', result }))
    .catch((err: unknown) => port.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) }))
    .finally(() => setTimeout(() => process.exit(0), 50))
})
