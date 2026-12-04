/**
 * Built-in sound library, synthesized from code (no samples, so there is
 * nothing to license): sound effects and short royalty-free music loops.
 * Deterministic: the same id always renders the same samples. Main writes the
 * result to the cache as WAV on first use (`main/library/builtins.ts`).
 */

export type SoundCategory = 'transition' | 'ui' | 'impact' | 'cartoon' | 'ambience' | 'music'

export interface SoundDef {
  id: string
  name: string
  category: SoundCategory
  /** Seconds (approximate for music). */
  duration: number
  /** Music: tempo for beat-matching UIs. */
  bpm?: number
}

export const SOUND_CATEGORIES: { id: SoundCategory; label: string }[] = [
  { id: 'transition', label: 'Whooshes' },
  { id: 'ui', label: 'UI & Notifications' },
  { id: 'impact', label: 'Impacts' },
  { id: 'cartoon', label: 'Cartoon & Fun' },
  { id: 'ambience', label: 'Ambience' },
  { id: 'music', label: 'Music' }
]

export const SOUNDS: SoundDef[] = [
  { id: 'whoosh', name: 'Whoosh', category: 'transition', duration: 0.9 },
  { id: 'whoosh-fast', name: 'Fast Swoosh', category: 'transition', duration: 0.45 },
  { id: 'swipe', name: 'Swipe', category: 'transition', duration: 0.3 },
  { id: 'riser', name: 'Riser', category: 'transition', duration: 3 },
  { id: 'downlifter', name: 'Downlifter', category: 'transition', duration: 2 },
  { id: 'glitch-burst', name: 'Glitch Burst', category: 'transition', duration: 0.6 },
  { id: 'pop', name: 'Pop', category: 'ui', duration: 0.18 },
  { id: 'click', name: 'Click', category: 'ui', duration: 0.06 },
  { id: 'ding', name: 'Ding', category: 'ui', duration: 1.4 },
  { id: 'success', name: 'Success Chime', category: 'ui', duration: 1.2 },
  { id: 'error', name: 'Error Buzz', category: 'ui', duration: 0.5 },
  { id: 'notification', name: 'Notification', category: 'ui', duration: 0.7 },
  { id: 'typing', name: 'Keyboard Typing', category: 'ui', duration: 2 },
  { id: 'shutter', name: 'Camera Shutter', category: 'ui', duration: 0.35 },
  { id: 'coin', name: 'Coin', category: 'ui', duration: 0.5 },
  { id: 'boom', name: 'Boom', category: 'impact', duration: 2.2 },
  { id: 'hit', name: 'Punch Hit', category: 'impact', duration: 0.4 },
  { id: 'thud', name: 'Thud', category: 'impact', duration: 0.6 },
  { id: 'heartbeat', name: 'Heartbeat', category: 'impact', duration: 2.4 },
  { id: 'laser', name: 'Laser', category: 'cartoon', duration: 0.5 },
  { id: 'boing', name: 'Boing', category: 'cartoon', duration: 0.8 },
  { id: 'slide-up', name: 'Slide Whistle Up', category: 'cartoon', duration: 0.9 },
  { id: 'slide-down', name: 'Slide Whistle Down', category: 'cartoon', duration: 0.9 },
  { id: 'sparkle', name: 'Magic Sparkle', category: 'cartoon', duration: 1.6 },
  { id: 'rimshot', name: 'Rimshot', category: 'cartoon', duration: 1.4 },
  { id: 'sad-horn', name: 'Sad Horn', category: 'cartoon', duration: 2.4 },
  { id: 'drumroll', name: 'Drumroll', category: 'cartoon', duration: 2.6 },
  { id: 'applause', name: 'Applause', category: 'ambience', duration: 4 },
  { id: 'clock-tick', name: 'Clock Ticking', category: 'ambience', duration: 4 },
  { id: 'rain', name: 'Rain', category: 'ambience', duration: 8 },
  { id: 'lofi-chill', name: 'Lo-fi Chill', category: 'music', duration: 33.9, bpm: 85 },
  { id: 'upbeat-pop', name: 'Upbeat Pop', category: 'music', duration: 32, bpm: 120 },
  { id: 'boom-bap', name: 'Boom Bap', category: 'music', duration: 32, bpm: 90 },
  { id: 'ambient-pad', name: 'Ambient Pads', category: 'music', duration: 32, bpm: 60 },
  { id: 'tension', name: 'Cinematic Tension', category: 'music', duration: 32, bpm: 120 },
  { id: 'happy-pluck', name: 'Happy Plucks', category: 'music', duration: 32, bpm: 110 }
]

export function soundDef(id: string): SoundDef | undefined {
  return SOUNDS.find((s) => s.id === id)
}

export interface RenderedSound {
  sampleRate: number
  /** [left, right] */
  channels: [Float32Array, Float32Array]
}

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

const TAU = Math.PI * 2

function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function hashStr(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

const midi = (n: number) => 440 * Math.pow(2, (n - 69) / 12)

class Buf {
  readonly L: Float32Array
  readonly R: Float32Array
  constructor(
    readonly sr: number,
    seconds: number,
    readonly rand: () => number
  ) {
    const n = Math.ceil(sr * seconds)
    this.L = new Float32Array(n)
    this.R = new Float32Array(n)
  }
  get length() {
    return this.L.length
  }
  /** Add a mono signal fn(t, i) for `dur` seconds at `at`, with gain and pan (-1..1). */
  add(at: number, dur: number, gain: number, pan: number, fn: (t: number, i: number) => number) {
    const s0 = Math.max(0, Math.floor(at * this.sr))
    const n = Math.min(this.length - s0, Math.ceil(dur * this.sr))
    const gl = gain * Math.cos(((pan + 1) * Math.PI) / 4)
    const gr = gain * Math.sin(((pan + 1) * Math.PI) / 4)
    for (let i = 0; i < n; i++) {
      const v = fn(i / this.sr, i)
      this.L[s0 + i] += v * gl
      this.R[s0 + i] += v * gr
    }
  }
}

/** Attack/decay envelope with exponential tail. */
const env = (t: number, a: number, d: number) => (t < a ? t / a : Math.exp(-(t - a) / d))
const adsr = (t: number, dur: number, a: number, r: number) => (t < a ? t / a : t > dur - r ? Math.max(0, (dur - t) / r) : 1)

/** One-pole lowpass state helper. */
function lowpass(cutoffHz: number, sr: number) {
  let y = 0
  const k = 1 - Math.exp((-TAU * cutoffHz) / sr)
  return (x: number, c?: number) => {
    const kk = c ? 1 - Math.exp((-TAU * c) / sr) : k
    y += kk * (x - y)
    return y
  }
}

function noise(b: Buf) {
  return () => b.rand() * 2 - 1
}

// Instruments ---------------------------------------------------------------

function kick(b: Buf, at: number, gain = 0.9) {
  let ph = 0
  b.add(at, 0.5, gain, 0, (t) => {
    const f = 45 + 110 * Math.exp(-t * 30)
    ph += (TAU * f) / b.sr
    return Math.sin(ph) * env(t, 0.002, 0.12)
  })
}

function snare(b: Buf, at: number, gain = 0.5) {
  const n = noise(b)
  const hp = lowpass(1800, b.sr)
  b.add(at, 0.35, gain, 0.05, (t) => {
    const x = n()
    const body = Math.sin(TAU * 190 * t) * env(t, 0.001, 0.05)
    return (x - hp(x)) * env(t, 0.001, 0.08) + body * 0.6
  })
}

function hat(b: Buf, at: number, gain = 0.18, open = false) {
  const n = noise(b)
  const lp = lowpass(7000, b.sr)
  b.add(at, open ? 0.3 : 0.08, gain, 0.3, (t) => {
    const x = n()
    return (x - lp(x)) * env(t, 0.001, open ? 0.08 : 0.02)
  })
}

function clap(b: Buf, at: number, gain = 0.4) {
  const n = noise(b)
  const lp = lowpass(2500, b.sr)
  b.add(at, 0.3, gain, -0.1, (t) => {
    const x = n()
    const bursts = t < 0.03 ? (Math.floor(t / 0.01) % 2 === 0 ? 1 : 0.3) : 1
    return (x - lp(x) * 0.5) * env(t, 0.001, 0.06) * bursts
  })
}

/** Karplus-Strong plucked string. */
function pluck(b: Buf, at: number, note: number, dur: number, gain = 0.3, pan = 0, bright = 0.5) {
  const f = midi(note)
  const len = Math.max(2, Math.round(b.sr / f))
  const line = new Float32Array(len)
  for (let i = 0; i < len; i++) line[i] = b.rand() * 2 - 1
  let idx = 0
  const damp = 0.4 + bright * 0.1
  b.add(at, dur, gain, pan, (t) => {
    const a = line[idx]
    const nxt = line[(idx + 1) % len]
    line[idx] = (a * damp + nxt * (1 - damp)) * 0.996
    idx = (idx + 1) % len
    return a * adsr(t, dur, 0.001, 0.05)
  })
}

/** Soft polyphonic pad (detuned triangles through a lowpass). */
function pad(b: Buf, at: number, notes: number[], dur: number, gain = 0.12, cutoff = 1200) {
  for (const [k, n] of notes.entries()) {
    const lp = lowpass(cutoff, b.sr)
    const f = midi(n)
    const pan = (k / Math.max(1, notes.length - 1)) * 1.2 - 0.6
    b.add(at, dur, gain, pan, (t) => {
      const tri = (ph: number) => 1 - 4 * Math.abs(Math.round(ph - 0.25) - (ph - 0.25))
      const x = tri(f * t) + tri(f * 1.004 * t + 0.3) * 0.8 + tri(f * 0.996 * t + 0.6) * 0.8
      return lp(x * 0.4) * adsr(t, dur, Math.min(0.6, dur * 0.3), Math.min(0.8, dur * 0.4))
    })
  }
}

/** Electric-piano-ish FM tone. */
function keys(b: Buf, at: number, notes: number[], dur: number, gain = 0.12) {
  for (const [k, n] of notes.entries()) {
    const f = midi(n)
    b.add(at, dur, gain, (k % 2 ? 0.3 : -0.3), (t) => {
      const mod = Math.sin(TAU * f * 2 * t) * 1.2 * Math.exp(-t * 4)
      return Math.sin(TAU * f * t + mod) * env(t, 0.005, 0.8) * adsr(t, dur, 0.005, 0.1)
    })
  }
}

function bass(b: Buf, at: number, note: number, dur: number, gain = 0.35, saw = false) {
  const f = midi(note)
  const lp = lowpass(saw ? 900 : 400, b.sr)
  b.add(at, dur, gain, 0, (t) => {
    const ph = (f * t) % 1
    const x = saw ? ph * 2 - 1 : Math.sin(TAU * f * t) + 0.3 * Math.sin(TAU * 2 * f * t)
    return lp(x) * adsr(t, dur, 0.005, 0.04)
  })
}

function bell(b: Buf, at: number, note: number, dur: number, gain = 0.25, pan = 0) {
  const f = midi(note)
  b.add(at, dur, gain, pan, (t) => {
    const mod = Math.sin(TAU * f * 3.5 * t) * 2 * Math.exp(-t * 3)
    return Math.sin(TAU * f * t + mod) * env(t, 0.002, dur / 4)
  })
}

/** Filtered noise sweep (whooshes / risers). */
function sweep(b: Buf, at: number, dur: number, f0: number, f1: number, gain: number, shape: (p: number) => number) {
  const n = noise(b)
  const lp1 = lowpass(f0, b.sr)
  const lp2 = lowpass(f0, b.sr)
  b.add(at, dur, gain, 0, (t) => {
    const p = t / dur
    const fc = f0 * Math.pow(f1 / f0, p)
    const x = n()
    const band = lp1(x, fc * 1.5) - lp2(x, fc * 0.5)
    return band * 3 * shape(p)
  })
}

/** Simple stereo reverb (feedback comb filters) applied in place. */
function reverb(b: Buf, mix: number, size = 1) {
  const delays = [1557, 1617, 1491, 1422].map((d) => Math.round((d * size * b.sr) / 44100))
  for (const [ch, data] of [b.L, b.R].entries()) {
    const out = new Float32Array(data.length)
    for (const [k, d0] of delays.entries()) {
      const d = d0 + ch * 23 + k
      const line = new Float32Array(d)
      let idx = 0
      let lp = 0
      for (let i = 0; i < data.length; i++) {
        const y = line[idx]
        lp = y * 0.6 + lp * 0.4
        line[idx] = data[i] + lp * 0.78
        idx = (idx + 1) % d
        out[i] += y / delays.length
      }
    }
    for (let i = 0; i < data.length; i++) data[i] = data[i] * (1 - mix) + out[i] * mix
  }
}

/** Scale to `peak`, but never louder than `maxRms` (keeps square-wave sounds from being much louder than the rest). */
function normalize(b: Buf, peak = 0.89, maxRms = 0.25) {
  let m = 0
  let sq = 0
  for (let i = 0; i < b.length; i++) {
    m = Math.max(m, Math.abs(b.L[i]), Math.abs(b.R[i]))
    sq += b.L[i] * b.L[i] + b.R[i] * b.R[i]
  }
  if (m < 1e-9) return
  const rms = Math.sqrt(sq / (2 * b.length))
  const k = Math.min(peak / m, maxRms / rms)
  for (let i = 0; i < b.length; i++) {
    b.L[i] *= k
    b.R[i] *= k
  }
}

/** Short fade at both ends so loops/one-shots never click. */
function edgeFade(b: Buf, seconds = 0.01) {
  const n = Math.min(b.length >> 1, Math.round(seconds * b.sr))
  for (let i = 0; i < n; i++) {
    const g = i / n
    b.L[i] *= g
    b.R[i] *= g
    b.L[b.length - 1 - i] *= g
    b.R[b.length - 1 - i] *= g
  }
}

// ---------------------------------------------------------------------------
// Sounds
// ---------------------------------------------------------------------------

type Maker = (b: Buf) => void

const MAKERS: Record<string, Maker> = {
  whoosh: (b) => sweep(b, 0, 0.9, 300, 3000, 0.8, (p) => Math.sin(Math.PI * p) ** 2),
  'whoosh-fast': (b) => sweep(b, 0, 0.45, 600, 6000, 0.8, (p) => Math.sin(Math.PI * Math.pow(p, 0.7)) ** 2),
  swipe: (b) => sweep(b, 0, 0.3, 2000, 8000, 0.6, (p) => Math.sin(Math.PI * p)),
  riser: (b) => {
    sweep(b, 0, 3, 200, 8000, 0.5, (p) => p * p)
    let ph = 0
    b.add(0, 3, 0.25, 0, (t) => {
      ph += (TAU * (110 * Math.pow(8, t / 3))) / b.sr
      return Math.sin(ph) * (t / 3) ** 2
    })
  },
  downlifter: (b) => {
    sweep(b, 0, 2, 6000, 150, 0.5, (p) => (1 - p) ** 1.5)
    let ph = 0
    b.add(0, 2, 0.3, 0, (t) => {
      ph += (TAU * (600 * Math.pow(0.1, t / 2))) / b.sr
      return Math.sin(ph) * (1 - t / 2)
    })
  },
  'glitch-burst': (b) => {
    for (let k = 0; k < 10; k++) {
      const at = k * 0.055
      const f = 200 + b.rand() * 2000
      b.add(at, 0.05, 0.4, b.rand() * 2 - 1, (t) => (Math.sign(Math.sin(TAU * f * t)) * 0.5 + (b.rand() * 2 - 1) * 0.5) * (1 - t / 0.05))
    }
  },
  pop: (b) => {
    let ph = 0
    b.add(0, 0.18, 0.9, 0, (t) => {
      ph += (TAU * (900 * Math.exp(-t * 25) + 250)) / b.sr
      return Math.sin(ph) * env(t, 0.001, 0.04)
    })
  },
  click: (b) => {
    const n = noise(b)
    b.add(0, 0.06, 0.8, 0, (t) => (n() * 0.5 + Math.sin(TAU * 3000 * t)) * env(t, 0.0005, 0.006))
  },
  ding: (b) => bell(b, 0, 88, 1.4, 0.7),
  success: (b) => {
    ;[72, 76, 79, 84].forEach((n, i) => bell(b, i * 0.09, n, 1.1 - i * 0.09, 0.4, i * 0.2 - 0.3))
    reverb(b, 0.25, 0.6)
  },
  error: (b) => {
    b.add(0, 0.2, 0.4, 0, (t) => ((150 * t) % 1 < 0.5 ? 1 : -1) * adsr(t, 0.2, 0.005, 0.03))
    b.add(0.25, 0.22, 0.4, 0, (t) => ((140 * t) % 1 < 0.5 ? 1 : -1) * adsr(t, 0.22, 0.005, 0.05))
  },
  notification: (b) => {
    bell(b, 0, 81, 0.5, 0.45, -0.2)
    bell(b, 0.13, 88, 0.55, 0.45, 0.2)
  },
  typing: (b) => {
    let t = 0
    while (t < 1.9) {
      const at = t
      const f = 1800 + b.rand() * 1500
      const n = noise(b)
      b.add(at, 0.04, 0.35 + b.rand() * 0.2, b.rand() - 0.5, (tt) => (n() * 0.6 + Math.sin(TAU * f * tt) * 0.4) * env(tt, 0.0005, 0.008))
      t += 0.07 + b.rand() * 0.12
    }
  },
  shutter: (b) => {
    const n = noise(b)
    b.add(0, 0.06, 0.7, 0, (t) => n() * env(t, 0.0005, 0.012))
    b.add(0.11, 0.08, 0.6, 0, (t) => (n() * 0.7 + Math.sin(TAU * 900 * t) * 0.3) * env(t, 0.0005, 0.02))
  },
  coin: (b) => {
    b.add(0, 0.08, 0.35, 0, (t) => ((988 * t) % 1 < 0.5 ? 1 : -1) * 0.5)
    b.add(0.08, 0.42, 0.35, 0, (t) => ((1319 * t) % 1 < 0.5 ? 1 : -1) * 0.5 * env(t, 0.001, 0.12))
  },
  boom: (b) => {
    let ph = 0
    b.add(0, 2.2, 1, 0, (t) => {
      ph += (TAU * (30 + 60 * Math.exp(-t * 6))) / b.sr
      return Math.sin(ph) * env(t, 0.003, 0.5)
    })
    const n = noise(b)
    const lp = lowpass(800, b.sr)
    b.add(0, 1.5, 0.6, 0, (t) => lp(n(), 200 + 2000 * Math.exp(-t * 4)) * env(t, 0.002, 0.3))
    reverb(b, 0.2, 1.2)
  },
  hit: (b) => {
    kick(b, 0, 0.9)
    const n = noise(b)
    const lp = lowpass(3000, b.sr)
    b.add(0, 0.2, 0.6, 0, (t) => lp(n()) * env(t, 0.0005, 0.03))
  },
  thud: (b) => {
    let ph = 0
    b.add(0, 0.6, 1, 0, (t) => {
      ph += (TAU * (50 + 40 * Math.exp(-t * 20))) / b.sr
      return Math.sin(ph) * env(t, 0.002, 0.12)
    })
  },
  heartbeat: (b) => {
    for (const at of [0, 0.22, 1.2, 1.42]) {
      let ph = 0
      b.add(at, 0.3, at % 1.2 === 0 ? 1 : 0.7, 0, (t) => {
        ph += (TAU * (40 + 30 * Math.exp(-t * 25))) / b.sr
        return Math.sin(ph) * env(t, 0.005, 0.06)
      })
    }
  },
  laser: (b) => {
    let ph = 0
    b.add(0, 0.5, 0.45, 0, (t) => {
      ph += (TAU * (2200 * Math.exp(-t * 7) + 150)) / b.sr
      return Math.sign(Math.sin(ph)) * 0.6 * env(t, 0.002, 0.15)
    })
  },
  boing: (b) => {
    let ph = 0
    b.add(0, 0.8, 0.6, 0, (t) => {
      ph += (TAU * (220 + 120 * Math.sin(TAU * 9 * t) * Math.exp(-t * 3))) / b.sr
      return Math.sin(ph) * env(t, 0.003, 0.3)
    })
  },
  'slide-up': (b) => {
    let ph = 0
    b.add(0, 0.9, 0.45, 0, (t) => {
      ph += (TAU * (400 * Math.pow(4, t / 0.9) * (1 + 0.02 * Math.sin(TAU * 6 * t)))) / b.sr
      return Math.sin(ph) * adsr(t, 0.9, 0.05, 0.1)
    })
  },
  'slide-down': (b) => {
    let ph = 0
    b.add(0, 0.9, 0.45, 0, (t) => {
      ph += (TAU * (1600 * Math.pow(0.25, t / 0.9) * (1 + 0.02 * Math.sin(TAU * 6 * t)))) / b.sr
      return Math.sin(ph) * adsr(t, 0.9, 0.05, 0.1)
    })
  },
  sparkle: (b) => {
    for (let k = 0; k < 14; k++) bell(b, k * 0.07 + b.rand() * 0.03, 90 + Math.floor(b.rand() * 12), 0.6, 0.18, b.rand() * 2 - 1)
    reverb(b, 0.35, 0.8)
  },
  rimshot: (b) => {
    snare(b, 0, 0.5)
    kick(b, 0.18, 0.6)
    const n = noise(b)
    const lp = lowpass(8000, b.sr)
    b.add(0.36, 1, 0.3, 0.3, (t) => {
      const x = n()
      return (x - lp(x)) * env(t, 0.001, 0.25)
    })
  },
  'sad-horn': (b) => {
    ;[
      [0, 62],
      [0.45, 61],
      [0.9, 60],
      [1.35, 59]
    ].forEach(([at, n], i) => {
      const dur = i === 3 ? 1 : 0.42
      const f = midi(n)
      const lp = lowpass(1100, b.sr)
      b.add(at, dur, 0.35, 0, (t) => {
        const vib = i === 3 ? 1 + 0.03 * Math.sin(TAU * 5 * t) : 1
        return lp(((f * vib * t) % 1) * 2 - 1) * adsr(t, dur, 0.03, 0.1)
      })
    })
  },
  drumroll: (b) => {
    for (let t = 0; t < 2.2; t += 0.045) snare(b, t, 0.12 + 0.2 * (t / 2.2))
    snare(b, 2.25, 0.5)
    hat(b, 2.25, 0.3, true)
  },
  applause: (b) => {
    for (let k = 0; k < 400; k++) clap(b, b.rand() * 3.6, 0.05 + b.rand() * 0.05)
    const n = noise(b)
    const lp = lowpass(3000, b.sr)
    b.add(0, 4, 0.08, 0, (t) => lp(n()) * adsr(t, 4, 0.3, 1))
  },
  'clock-tick': (b) => {
    for (let k = 0; k < 8; k++) {
      const f = k % 2 ? 2600 : 3200
      b.add(k * 0.5, 0.04, 0.5, 0, (t) => Math.sin(TAU * f * t) * env(t, 0.0003, 0.006))
    }
  },
  rain: (b) => {
    const n = noise(b)
    const lp = lowpass(5000, b.sr)
    const lp2 = lowpass(400, b.sr)
    b.add(0, 8, 0.25, 0, (t) => {
      const x = n()
      return (lp(x) - lp2(x)) * adsr(t, 8, 0.5, 0.5)
    })
    for (let k = 0; k < 220; k++) {
      const f = 2000 + b.rand() * 4000
      b.add(b.rand() * 7.8, 0.03, 0.05 + b.rand() * 0.06, b.rand() * 2 - 1, (t) => Math.sin(TAU * f * t * (1 - t * 8)) * env(t, 0.0005, 0.005))
    }
  },

  // Music ------------------------------------------------------------------
  'lofi-chill': (b) => {
    const beat = 60 / 85
    // ii-V-I-vi in C, 7th chords, one per bar.
    const chords = [
      [50, 53, 57, 60],
      [55, 59, 62, 65],
      [48, 52, 55, 59],
      [45, 48, 52, 55]
    ]
    const bars = 12
    for (let bar = 0; bar < bars; bar++) {
      const t0 = bar * 4 * beat
      const ch = chords[bar % 4]
      keys(b, t0, ch, beat * 3.8, 0.07)
      bass(b, t0, ch[0] - 12, beat * 1.5, 0.3)
      bass(b, t0 + beat * 2.5, ch[0] - 12, beat * 1.2, 0.25)
      for (let k = 0; k < 4; k++) {
        const swing = k % 2 ? beat * 0.08 : 0
        if (k === 0 || (k === 2 && bar % 2 === 1)) kick(b, t0 + k * beat, 0.7)
        if (k === 1 || k === 3) snare(b, t0 + k * beat, 0.25)
        hat(b, t0 + k * beat + swing, 0.08)
        hat(b, t0 + k * beat + beat / 2 + swing * 2, 0.05)
      }
      if (bar % 2 === 1) pluck(b, t0 + beat * 3, ch[3] + 12, beat, 0.12, 0.4)
    }
    const n = noise(b)
    const crackle = lowpass(3000, b.sr)
    b.add(0, bars * 4 * beat, 0.015, 0, () => crackle(n()) + (b.rand() > 0.9995 ? 0.6 : 0))
    reverb(b, 0.18, 0.9)
  },
  'upbeat-pop': (b) => {
    const beat = 0.5
    const prog = [
      [60, 64, 67],
      [67, 71, 74],
      [57, 60, 64],
      [65, 69, 72]
    ]
    for (let bar = 0; bar < 16; bar++) {
      const t0 = bar * 4 * beat
      const ch = prog[bar % 4]
      for (let k = 0; k < 4; k++) {
        kick(b, t0 + k * beat, 0.8)
        hat(b, t0 + k * beat + beat / 2, 0.12, k === 3)
        if (k % 2 === 1) clap(b, t0 + k * beat, 0.35)
        bass(b, t0 + k * beat + beat / 2, ch[0] - 24, beat * 0.45, 0.3, true)
      }
      for (let k = 0; k < 8; k++) pluck(b, t0 + k * beat * 0.5, ch[k % 3] + (k >= 4 ? 12 : 0), beat * 0.5, 0.11, k % 2 ? 0.4 : -0.4, 0.8)
      if (bar >= 8) pad(b, t0, ch.map((n) => n + 12), 4 * beat, 0.05, 2500)
    }
    reverb(b, 0.12, 0.7)
  },
  'boom-bap': (b) => {
    const beat = 60 / 90
    const roots = [45, 45, 41, 43]
    for (let bar = 0; bar < 12; bar++) {
      const t0 = bar * 4 * beat
      kick(b, t0, 0.9)
      kick(b, t0 + beat * 1.75, 0.6)
      kick(b, t0 + beat * 2.5, 0.8)
      snare(b, t0 + beat, 0.45)
      snare(b, t0 + beat * 3, 0.45)
      for (let k = 0; k < 8; k++) hat(b, t0 + (k * beat) / 2 + (k % 2 ? beat * 0.06 : 0), k % 2 ? 0.07 : 0.11)
      const r = roots[bar % 4]
      bass(b, t0, r - 12, beat * 1.4, 0.35)
      bass(b, t0 + beat * 2.5, r - 12, beat * 1.2, 0.3)
      keys(b, t0, [r + 12, r + 15, r + 19, r + 22], beat * 1.8, 0.05)
      keys(b, t0 + beat * 2, [r + 10, r + 15, r + 19], beat * 1.6, 0.04)
    }
    reverb(b, 0.15, 0.8)
  },
  'ambient-pad': (b) => {
    const chords = [
      [50, 57, 62, 66, 69],
      [47, 54, 59, 62, 66],
      [43, 50, 55, 59, 62],
      [45, 52, 57, 61, 64]
    ]
    for (let k = 0; k < 4; k++) pad(b, k * 8, chords[k], 9, 0.08, 900)
    for (let k = 0; k < 24; k++) bell(b, 1 + k * 1.3 + b.rand() * 0.4, chords[Math.floor(k / 6) % 4][2 + (k % 3)] + 12, 2.5, 0.06, b.rand() * 2 - 1)
    reverb(b, 0.45, 1.4)
  },
  tension: (b) => {
    const beat = 0.5
    let ph = 0
    b.add(0, 32, 0.25, 0, (t) => {
      ph += (TAU * midi(38)) / b.sr
      return (Math.sin(ph) + 0.3 * Math.sin(ph * 1.5)) * adsr(t, 32, 2, 1)
    })
    for (let k = 0; k < 64; k++) {
      const at = k * beat
      const strong = k % 4 === 0
      bass(b, at, 38, beat * 0.4, strong ? 0.3 : 0.16, true)
      if (k >= 16) hat(b, at + beat / 2, 0.06)
      if (k >= 32 && strong) kick(b, at, 0.7)
    }
    for (let k = 0; k < 4; k++) pad(b, k * 8, k % 2 ? [62, 65, 68] : [62, 65, 69], 8, 0.05, 700)
    reverb(b, 0.3, 1.2)
  },
  'happy-pluck': (b) => {
    const beat = 60 / 110
    const prog = [
      [67, 71, 74],
      [62, 66, 69],
      [64, 67, 71],
      [60, 64, 67]
    ]
    const bars = Math.floor(32 / (4 * beat))
    for (let bar = 0; bar < bars; bar++) {
      const t0 = bar * 4 * beat
      const ch = prog[bar % 4]
      const pattern = [0, 1, 2, 1, 0, 2, 1, 2]
      pattern.forEach((p, k) => pluck(b, t0 + (k * beat) / 2, ch[p] + (k === 5 ? 12 : 0), beat * 0.9, 0.16, k % 2 ? 0.3 : -0.3, 0.6))
      bass(b, t0, ch[0] - 24, beat * 1.8, 0.25)
      bass(b, t0 + beat * 2, ch[0] - 17, beat * 1.8, 0.2)
      if (bar >= 4) {
        kick(b, t0, 0.5)
        kick(b, t0 + beat * 2, 0.5)
        clap(b, t0 + beat, 0.2)
        clap(b, t0 + beat * 3, 0.2)
      }
    }
    reverb(b, 0.2, 0.7)
  }
}

/** Render a built-in sound. Throws for unknown ids. */
export function renderSound(id: string, sampleRate = 44100): RenderedSound {
  const def = soundDef(id)
  const make = MAKERS[id]
  if (!def || !make) throw new Error(`Unknown sound: ${id}`)
  const b = new Buf(sampleRate, def.duration, rng(hashStr(id)))
  make(b)
  normalize(b, def.category === 'music' ? 0.8 : 0.89)
  edgeFade(b, def.category === 'music' ? 0.05 : 0.004)
  return { sampleRate, channels: [b.L, b.R] }
}

/** 16-bit PCM stereo WAV. */
export function encodeWav(s: RenderedSound): Uint8Array {
  const [L, R] = s.channels
  const n = L.length
  const out = new Uint8Array(44 + n * 4)
  const v = new DataView(out.buffer)
  const str = (o: number, t: string) => {
    for (let i = 0; i < t.length; i++) out[o + i] = t.charCodeAt(i)
  }
  str(0, 'RIFF')
  v.setUint32(4, 36 + n * 4, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 2, true)
  v.setUint32(24, s.sampleRate, true)
  v.setUint32(28, s.sampleRate * 4, true)
  v.setUint16(32, 4, true)
  v.setUint16(34, 16, true)
  str(36, 'data')
  v.setUint32(40, n * 4, true)
  for (let i = 0; i < n; i++) {
    v.setInt16(44 + i * 4, Math.max(-1, Math.min(1, L[i])) * 32767, true)
    v.setInt16(46 + i * 4, Math.max(-1, Math.min(1, R[i])) * 32767, true)
  }
  return out
}
