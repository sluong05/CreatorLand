/**
 * Worker thread for tennis ball tracking (built as out/main/ball-worker.js).
 * workerData: { src, req }. Posts { type: 'progress', progress }, then
 * { type: 'done', samples } or { type: 'error' | 'cancelled', error }.
 * Message 'cancel' stops it.
 */
import { parentPort, workerData } from 'node:worker_threads'
import { analyzeBall, type BallControl } from './ballTracking'

const { src, req } = workerData as { src: string; req: import('../../shared/ipc').TrackingRequest }
const ctl: BallControl = { cancelled: false, proc: null }
parentPort?.on('message', (m) => {
  if (m === 'cancel') {
    ctl.cancelled = true
    ctl.proc?.kill('SIGKILL')
  }
})
analyzeBall(src, req, (progress) => parentPort?.postMessage({ type: 'progress', progress }), ctl).then(
  (samples) => parentPort?.postMessage({ type: 'done', samples }),
  (e) => parentPort?.postMessage({ type: ctl.cancelled ? 'cancelled' : 'error', error: e instanceof Error ? e.message : String(e) })
)
