/** IPC for the offline AI tools (`ai:*`). See docs/ARCHITECTURE.md §5c. */
import { join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, shell, utilityProcess } from 'electron'
import { AI_IPC, NEURAL_VOICE_PREFIX, type AiJob, type AiJobResult, type AiStatus } from '../../shared/ai'
import type { Result } from '../../shared/ipc'
import { allowGeneratedRoot } from '../media/pathPolicy'
import { cacheDir, projectsRoot } from '../services/appPaths'
import { AiJobQueue, type HeavyRunner } from './jobs'
import { deleteModel, isInstalled, listModels, modelSpec, modelsDir, verifyModel } from './models'
import { setNeuralEnhancer, setStemSeparator } from '../media/audioPcm'
import { KOKORO_VOICES } from './kokoro'
import { generatedRoot } from './streams'
import { listVoices, sayBinary } from './tts'
import { validateSpec } from './validate'
import { importModelFromFolder } from './modelImport'

/** Run one heavy job in a fresh utility process (killed on cancel). */
const workerRunner: HeavyRunner = (spec, onProgress, signal) =>
  new Promise<AiJobResult>((resolve, reject) => {
    const child = utilityProcess.fork(join(__dirname, 'ai-worker.js'), [], { serviceName: 'CreatorLand AI', stdio: 'pipe' })
    let settled = false
    let stderr = ''
    child.stderr?.on('data', (c: Buffer) => (stderr = (stderr + c.toString()).slice(-2000)))
    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      fn()
    }
    signal.addEventListener('abort', () => {
      child.kill()
      finish(() => reject(new Error('Cancelled')))
    })
    child.on('message', (m: { type: string; fraction?: number; detail?: string; result?: AiJobResult; message?: string }) => {
      if (m.type === 'progress') onProgress(m.fraction ?? 0, m.detail)
      else if (m.type === 'done') finish(() => resolve(m.result!))
      else if (m.type === 'error') finish(() => reject(new Error(m.message)))
    })
    child.on('exit', (code) => finish(() => reject(new Error(`AI worker stopped unexpectedly (code ${code}). ${stderr.trim().split('\n').pop() ?? ''}`.trim()))))
    const env: Record<string, string> = { CREATORLAND_MODELS: modelsDir(), CREATORLAND_HOME: projectsRoot(), CREATORLAND_CACHE: cacheDir() }
    // Test-only stand-in engines; never in a packaged app.
    if (!app.isPackaged && process.env.CREATORLAND_AI_FAKE_ENGINES === '1') env.CREATORLAND_AI_FAKE_ENGINES = '1'
    child.postMessage({ type: 'run', spec, env })
  })

let queue: AiJobQueue | null = null

export function aiQueue(): AiJobQueue | null {
  return queue
}

export function registerAiIpc(runner: HeavyRunner = workerRunner): void {
  allowGeneratedRoot(generatedRoot())
  queue = new AiJobQueue((job: AiJob) => {
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(AI_IPC.job, job)
  }, runner)
  const q = queue
  // AI noise reduction (DeepFilterNet) for the decoded-audio cache: a queued AI job, visible and cancellable.
  setNeuralEnhancer({
    available: () => isInstalled('deepfilternet3'),
    async run(input, output, strength, frames, label) {
      const job = q.start({ kind: 'enhance', input, output, strength, frames }, `Removing noise: ${label}`)
      const end = await q.waitFor(job.id)
      if (end.state !== 'done') throw new Error(end.error ?? 'Voice enhancement was cancelled')
    }
  })

  // AU-020 vocal isolation / removal for the decoded-audio cache, also a visible, cancellable AI job.
  setStemSeparator({
    available: () => isInstalled('spleeter-2stems'),
    async run(input, output, stem, frames, label) {
      const job = q.start({ kind: 'separate', input, output, stem, frames }, `${stem === 'vocals' ? 'Isolating voice' : 'Removing vocals'}: ${label}`)
      const end = await q.waitFor(job.id)
      if (end.state !== 'done') throw new Error(end.error ?? 'Vocal isolation was cancelled')
    }
  })

  ipcMain.handle(AI_IPC.status, async (): Promise<AiStatus> => ({ ttsAvailable: !!sayBinary() || (await isInstalled('kokoro-82m')), models: await listModels(), modelsDir: modelsDir() }))
  ipcMain.handle(AI_IPC.voices, async () => {
    const neural = (await isInstalled('kokoro-82m')) ? KOKORO_VOICES.map((v) => ({ name: `${NEURAL_VOICE_PREFIX}${v.id}`, label: v.label, locale: 'en_US', sample: '' })) : []
    return [...neural, ...(await listVoices().catch(() => []))]
  })
  ipcMain.handle(AI_IPC.deleteModel, async (_e, id: unknown): Promise<Result<true>> => {
    try {
      const spec = modelSpec(id)
      if (q.list().some((j) => j.state === 'running' || j.state === 'queued')) throw new Error('Wait for running AI jobs to finish first')
      await deleteModel(spec.id)
      return { ok: true, value: true }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })
  ipcMain.handle(AI_IPC.startJob, (_e, spec: unknown, label: unknown): Result<AiJob> => {
    try {
      const valid = validateSpec(spec)
      return { ok: true, value: q.start(valid, typeof label === 'string' ? label.slice(0, 200) : valid.kind) }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })
  ipcMain.handle(AI_IPC.cancelJob, (_e, id: unknown) => (typeof id === 'string' ? q.cancel(id) : false))
  ipcMain.handle(AI_IPC.listJobs, () => q.list())
  ipcMain.handle(AI_IPC.revealModels, () => shell.openPath(modelsDir()))
  ipcMain.handle(AI_IPC.importModel, async (e, id: unknown) => {
    try {
      const spec = modelSpec(id)
      if (q.list().some((j) => j.state === 'running' || j.state === 'queued')) throw new Error('Wait for running AI jobs to finish first')
      const win = BrowserWindow.fromWebContents(e.sender)
      const opts: Electron.OpenDialogOptions = { title: `Install ${spec.label} from a folder`, buttonLabel: 'Install', properties: ['openDirectory'] }
      const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
      if (r.canceled || !r.filePaths[0]) return { ok: true, value: null }
      const res = await importModelFromFolder(spec.id, r.filePaths[0])
      return { ok: true, value: { files: res.files, checked: res.checked } }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle(AI_IPC.verifyModel, async (_e, id: unknown) => {
    try {
      return { ok: true, value: await verifyModel(modelSpec(id).id) }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })
}
