/**
 * Text-to-speech with the voices built into macOS (`/usr/bin/say`). Fully
 * offline, no download. Output is 48 kHz 16-bit WAV in the Generated folder.
 * CREATORLAND_SAY_BIN overrides the binary (tests use a fake).
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TtsVoice } from '../../shared/ai'
import { produceAtomically } from '../media/cache'
import { CancelledError, generatedDir } from './streams'
import { generatedName } from './tasks'

export function sayBinary(): string | null {
  const p = process.env.CREATORLAND_SAY_BIN || (process.platform === 'darwin' ? '/usr/bin/say' : '')
  return p && existsSync(p) ? p : null
}

/**
 * Parse `say -v '?'` output. Lines look like
 *   "Samantha            en_US    # Hello! My name is Samantha."
 *   "Eddy (English (US)) en_US    # Hello! My name is Eddy."
 */
export function parseVoices(out: string): TtsVoice[] {
  const voices: TtsVoice[] = []
  for (const line of out.split('\n')) {
    const m = /^(.+?)\s+([a-z]{2,3}[_-][A-Za-z0-9]+)\s+#\s?(.*)$/.exec(line.trimEnd())
    if (m) voices.push({ name: m[1].trim(), locale: m[2].replace('-', '_'), sample: m[3].trim() })
  }
  return voices
}

function run(bin: string, args: string[], signal?: AbortSignal, timeoutMs = 120_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(bin, args, { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (signal?.aborted) reject(new CancelledError())
      else if (err) reject(new Error(stderr?.toString().trim() || err.message))
      else resolve(stdout.toString())
    })
    signal?.addEventListener('abort', () => child.kill('SIGKILL'), { once: true })
  })
}

let voiceCache: TtsVoice[] | null = null

export async function listVoices(): Promise<TtsVoice[]> {
  const bin = sayBinary()
  if (!bin) return []
  if (!voiceCache) voiceCache = parseVoices(await run(bin, ['-v', '?'], undefined, 20_000))
  return voiceCache
}

/** say rate is words per minute; macOS default ~175. `rate` is a multiplier (0.5..2). */
export function sayArgs(textFile: string, outFile: string, voice?: string, rate?: number): string[] {
  const args: string[] = []
  if (voice) args.push('-v', voice)
  if (rate && rate !== 1) args.push('-r', String(Math.round(175 * Math.min(2, Math.max(0.5, rate)))))
  // Text comes from a file so nothing in it can be read as an option.
  args.push('-f', textFile, '-o', outFile, '--file-format=WAVE', '--data-format=LEI16@48000')
  return args
}

export async function synthesize(text: string, opts: { voice?: string; rate?: number; signal?: AbortSignal }): Promise<string> {
  const bin = sayBinary()
  if (!bin) throw new Error('Text to speech uses the voices built into macOS, which are not available on this computer')
  const clean = text.replace(/\s+/g, ' ').trim()
  if (!clean) throw new Error('Type some text to read out')
  if (clean.length > 20_000) throw new Error('Text is too long (20,000 characters max)')
  if (opts.voice && !(await listVoices()).some((v) => v.name === opts.voice)) throw new Error('Unknown voice')
  const out = join(generatedDir('Speech'), generatedName(clean.slice(0, 40), 'speech', [clean, opts.voice ?? '', opts.rate ?? 1], 'wav'))
  return produceAtomically(out, async (tmp) => {
    const textFile = join(tmpdir(), `creatorland-tts-${process.pid}-${Date.now()}.txt`)
    await writeFile(textFile, clean, 'utf8')
    try {
      await run(bin, sayArgs(textFile, tmp, opts.voice, opts.rate), opts.signal)
    } finally {
      await rm(textFile, { force: true })
    }
  })
}
