/**
 * Queue for AI jobs. One heavy job (model download, captions, cutout,
 * reframe) runs at a time in a separate worker process so the app stays
 * responsive and a cancel can simply kill it; light jobs (text-to-speech and
 * voice effects, which are child processes already) run alongside.
 */
import { NEURAL_VOICE_PREFIX, type AiJob, type AiJobKind, type AiJobResult, type AiJobSpec } from '../../shared/ai'
import { synthesize } from './tts'
import { renderVoice } from './voice'
import { CancelledError } from './streams'

/** Text to speech with a Kokoro voice runs in the AI worker like the other model jobs. */
function isNeuralTts(spec: AiJobSpec): boolean {
  return spec.kind === 'tts' && !!spec.voice?.startsWith(NEURAL_VOICE_PREFIX)
}

export type HeavyRunner = (spec: AiJobSpec, onProgress: (fraction: number, detail?: string) => void, signal: AbortSignal) => Promise<AiJobResult>

const HEAVY: AiJobKind[] = ['download', 'captions', 'cutout', 'reframe', 'enhance', 'translate', 'separate', 'upscale', 'inpaint', 'photo3d']

interface Entry {
  job: AiJob
  spec: AiJobSpec
  abort: AbortController
}

export class AiJobQueue {
  private seq = 0
  private jobs = new Map<string, Entry>()
  private heavyQueue: Entry[] = []
  private heavyRunning: Entry | null = null

  constructor(
    private emit: (job: AiJob) => void,
    private heavy: HeavyRunner
  ) {}

  list(): AiJob[] {
    return [...this.jobs.values()].map((e) => ({ ...e.job }))
  }

  start(spec: AiJobSpec, label: string): AiJob {
    // A second download of the same model joins the first.
    if (spec.kind === 'download') {
      for (const e of this.jobs.values()) if (e.spec.kind === 'download' && e.spec.modelId === spec.modelId && (e.job.state === 'queued' || e.job.state === 'running')) return { ...e.job }
    }
    const entry: Entry = { job: { id: `ai_${++this.seq}`, kind: spec.kind, label, state: 'queued', progress: 0 }, spec, abort: new AbortController() }
    this.jobs.set(entry.job.id, entry)
    this.emit({ ...entry.job })
    if (HEAVY.includes(spec.kind) || isNeuralTts(spec)) {
      this.heavyQueue.push(entry)
      void this.pump()
    } else void this.run(entry)
    return { ...entry.job }
  }

  cancel(id: string): boolean {
    const e = this.jobs.get(id)
    if (!e || (e.job.state !== 'queued' && e.job.state !== 'running')) return false
    const qi = this.heavyQueue.indexOf(e)
    if (qi >= 0) {
      this.heavyQueue.splice(qi, 1)
      this.update(e, { state: 'cancelled' })
      return true
    }
    e.abort.abort()
    return true
  }

  /** Resolves when the job finishes (tests). */
  waitFor(id: string): Promise<AiJob> {
    return new Promise((resolve) => {
      const check = () => {
        const e = this.jobs.get(id)
        if (!e || ['done', 'failed', 'cancelled'].includes(e.job.state)) resolve({ ...e!.job })
        else setTimeout(check, 25)
      }
      check()
    })
  }

  private update(e: Entry, patch: Partial<AiJob>): void {
    Object.assign(e.job, patch)
    this.emit({ ...e.job })
  }

  private async pump(): Promise<void> {
    if (this.heavyRunning) return
    const next = this.heavyQueue.shift()
    if (!next) return
    this.heavyRunning = next
    try {
      await this.run(next)
    } finally {
      this.heavyRunning = null
      void this.pump()
    }
  }

  private async run(e: Entry): Promise<void> {
    this.update(e, { state: 'running' })
    let last = 0
    const progress = (fraction: number, detail?: string) => {
      const now = Date.now()
      if (now - last < 150 && fraction < 0.999 && detail === e.job.detail) return
      last = now
      this.update(e, { progress: Math.max(0, Math.min(1, fraction)), ...(detail ? { detail } : {}) })
    }
    try {
      let result: AiJobResult
      const s = e.spec
      if (s.kind === 'tts' && !isNeuralTts(s)) result = { kind: 'tts', path: await synthesize(s.text, { voice: s.voice, rate: s.rate, signal: e.abort.signal }) }
      else if (s.kind === 'voice') result = { kind: 'voice', path: await renderVoice(s.span, s.preset, e.abort.signal, (f) => progress(f, 'Applying voice effect')) }
      else result = await this.heavy(s, progress, e.abort.signal)
      if (e.abort.signal.aborted) throw new CancelledError()
      this.update(e, { state: 'done', progress: 1, result, detail: undefined })
    } catch (err) {
      if (e.abort.signal.aborted || err instanceof CancelledError) this.update(e, { state: 'cancelled', detail: undefined })
      else this.update(e, { state: 'failed', error: err instanceof Error ? err.message : String(err), detail: undefined })
    }
  }
}
