/**
 * Worker thread for stabilization analysis (built as out/main/stabilize-worker.js).
 * workerData: { src, req, cacheDir }. Posts { type: 'progress', progress },
 * then { type: 'done', analysis, cached } or { type: 'error', error }.
 * Message 'cancel' stops it.
 */
import { parentPort, workerData } from 'node:worker_threads'
import { analyzeStabilization, type StabilizeControl } from './stabilize'

const { src, req, cacheDir } = workerData as { src: string; req: import('../../shared/ipc').StabilizeRequest; cacheDir: string }
process.env.CREATORLAND_CACHE = cacheDir
const ctl: StabilizeControl = { cancelled: false, proc: null }
parentPort?.on('message', (m) => {
  if (m === 'cancel') {
    ctl.cancelled = true
    ctl.proc?.kill('SIGKILL')
  }
})
analyzeStabilization(src, req, (progress) => parentPort?.postMessage({ type: 'progress', progress }), ctl).then(
  (r) => parentPort?.postMessage({ type: 'done', ...r }),
  (e) => parentPort?.postMessage({ type: ctl.cancelled ? 'cancelled' : 'error', error: e instanceof Error ? e.message : String(e) })
)
