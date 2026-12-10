/**
 * The Web Audio node graph behind the mix, shared by live playback and the
 * offline (export) render so both sound identical:
 *
 *   piece source (channel select applied to the samples) ─► piece gain
 *   (clipGainAt curve: volume, keyframes, fades, transition crossfades,
 *   normalization, ducking) ─► piece pan (StereoPannerNode, only when the clip
 *   is panned; keyframable) ─► clip chain (EQ biquads, one per clip so filter
 *   state is continuous across pieces) ─► track bus (track volume)
 *   ─► master (master volume) ─► soft clipper (core/audio/limiter.ts: transparent
 *   below -1 dBFS, smooth knee above, so 50x clip boosts don't clip harshly)
 *   ─► destination
 *
 * Track and master gains live on bus nodes so faders can move during playback
 * without rescheduling any audio. Live graphs also attach analysers to each
 * track bus for the mixer's meters.
 */
import type { AudioSegment } from '@core/composition/resolve'
import { clipHasPan, clipPanAt } from '@core/audio/envelope'
import { gainCurve, type AudioPiece } from '@core/playback/audioPlan'
import { SOFT_CLIP_RANGE, softClipCurve } from '@core/audio/limiter'
import type { EqBand, Id } from '@core/model/types'
import { clipHasFx, distortionCurve, fxCutoffAt, fxMixAt, reverbImpulse } from '@core/audio/audioFx'

/**
 * Maps timeline time to context time for effect automation (keyframed filter
 * cutoff / wet mix). `minCtxTime` is the earliest time automation may start.
 */
export interface MixClock {
  ctxTime: number
  timelineUs: number
  minCtxTime: () => number
}

export interface TrackBus {
  gain: GainNode
  analyser: AnalyserNode | null
}

/** Smoothing time constant (s) for live fader moves. */
const FADER_TC = 0.015

let sharedCurve: Float32Array<ArrayBuffer> | null = null

export class MixGraph {
  readonly master: GainNode
  private tracks = new Map<Id, TrackBus>()
  private clips = new Map<Id, AudioNode>()
  private nodes: AudioNode[] = []

  constructor(
    private ctx: BaseAudioContext,
    dest: AudioNode,
    masterGain: number,
    private opts: { analysers?: boolean; clock?: MixClock } = {}
  ) {
    this.master = ctx.createGain()
    this.master.gain.value = masterGain
    // Safety stage: scale into the shaper's [-1, 1] input span, soft clip, scale back.
    const pre = ctx.createGain()
    pre.gain.value = 1 / SOFT_CLIP_RANGE
    const shaper = ctx.createWaveShaper()
    shaper.curve = sharedCurve ??= softClipCurve()
    shaper.oversample = 'none'
    this.master.connect(pre).connect(shaper).connect(dest)
    this.nodes.push(this.master, pre, shaper)
  }

  /** The track bus for a segment (created on first use). */
  track(trackId: Id, gain: number): TrackBus {
    let bus = this.tracks.get(trackId)
    if (!bus) {
      const g = this.ctx.createGain()
      g.gain.value = gain
      g.connect(this.master)
      let analyser: AnalyserNode | null = null
      if (this.opts.analysers) {
        analyser = this.ctx.createAnalyser()
        analyser.fftSize = 1024
        g.connect(analyser)
        this.nodes.push(analyser)
      }
      bus = { gain: g, analyser }
      this.tracks.set(trackId, bus)
      this.nodes.push(g)
    }
    return bus
  }

  /** Input node of a clip's processing chain (EQ), feeding its track bus. */
  clipInput(seg: AudioSegment): AudioNode {
    let input = this.clips.get(seg.clipId)
    if (!input) {
      const out = this.track(seg.trackId, seg.trackGain).gain
      const filters = buildEq(this.ctx, seg.eq)
      this.nodes.push(...filters)
      input = this.ctx.createGain()
      this.nodes.push(input)
      let node: AudioNode = input
      for (const f of filters) {
        node.connect(f)
        node = f
      }
      node = buildFx(this.ctx, seg, node, this.opts.clock, this.nodes)
      node.connect(out)
      this.clips.set(seg.clipId, input)
    }
    return input
  }

  /** Move track/master faders (live: smoothed). */
  setGains(segments: readonly AudioSegment[], masterGain: number): void {
    const now = this.ctx.currentTime
    const set = (p: AudioParam, v: number) => {
      if (Math.abs(p.value - v) < 1e-6) return
      if (this.ctx instanceof AudioContext) p.setTargetAtTime(v, now, FADER_TC)
      else p.value = v
    }
    set(this.master.gain, masterGain)
    for (const s of segments) {
      const bus = this.tracks.get(s.trackId)
      if (bus) set(bus.gain.gain, s.trackGain)
    }
  }

  analyser(trackId: Id): AnalyserNode | null {
    return this.tracks.get(trackId)?.analyser ?? null
  }

  dispose(): void {
    for (const n of this.nodes) n.disconnect()
    this.nodes = []
    this.tracks.clear()
    this.clips.clear()
  }
}

/** Biquad filters for EQ bands (Web Audio semantics; Q is ignored by shelves). */
export function buildEq(ctx: BaseAudioContext, bands: readonly EqBand[]): BiquadFilterNode[] {
  return bands.map((b) => {
    const f = ctx.createBiquadFilter()
    f.type = b.type ?? 'peaking'
    f.frequency.value = b.frequency
    f.gain.value = b.gain
    f.Q.value = b.q
    return f
  })
}

/**
 * Pan stage of one piece: returns `input` itself when the clip isn't panned,
 * otherwise a StereoPannerNode fed by it whose pan follows the clip's
 * `audio.pan` (+ keyframes) over [when, end] (context seconds) from timeline
 * time `fromUs`. Same for live playback and the offline export mix.
 */
export function piecePan(ctx: BaseAudioContext, input: AudioNode, piece: AudioPiece, fromUs: number, when: number, end: number): AudioNode {
  const clip = piece.segment.clip
  if (!clipHasPan(clip)) return input
  const seg = piece.segment
  const clipStart = seg.clipStart ?? seg.start
  const curve = gainCurve(piece, fromUs, (_s, t) => clipPanAt(clip, t - clipStart))
  const pan = ctx.createStereoPanner()
  let constant = true
  for (let i = 1; i < curve.length; i++) if (Math.abs(curve[i] - curve[0]) > 1e-5) constant = false
  if (constant || end - when <= 1e-4) pan.pan.value = curve[0]
  else pan.pan.setValueCurveAtTime(curve, when, end - when)
  input.connect(pan)
  return pan
}

/**
 * Live audio effects of a clip (AU-061, core/audio/audioFx.ts) after its EQ:
 * filter (keyframable cutoff) ─► dry + distortion (wet/dry) ─► out, with echo
 * and reverb sends (wet levels × keyframable mix) into out. Returns `input`
 * when the clip has no effects. Same graph for live playback and export.
 */
export function buildFx(ctx: BaseAudioContext, seg: AudioSegment, input: AudioNode, clock: MixClock | undefined, keep: AudioNode[]): AudioNode {
  const clip = seg.clip
  const fx = clip.audio.fx
  if (!fx || !clipHasFx(clip)) return input
  const clipStart = seg.clipStart ?? seg.start
  const keyed = (path: string) => (clip.keyframes[path]?.length ?? 0) > 0
  /** Set `param` to fn(timeline µs): constant, or a sampled curve over the segment when keyframed. */
  const automate = (param: AudioParam, fn: (t: number) => number, path: string) => {
    param.value = fn(Math.max(seg.start, clock?.timelineUs ?? seg.start))
    if (!clock || !keyed(path)) return
    const ctxAt = (t: number) => clock.ctxTime + (t - clock.timelineUs) / 1e6
    const t0 = Math.max(seg.start, clock.timelineUs + (clock.minCtxTime() - clock.ctxTime) * 1e6)
    const t1 = seg.start + seg.duration
    if (t1 - t0 < 2000) return
    const n = Math.max(2, Math.min(20000, Math.ceil((t1 - t0) / 10_000) + 1))
    const curve = new Float32Array(n)
    for (let i = 0; i < n; i++) curve[i] = fn(t0 + ((t1 - t0) * i) / (n - 1))
    param.value = curve[0]
    param.setValueCurveAtTime(curve, ctxAt(t0), (t1 - t0) / 1e6)
  }
  const mixAt = (t: number) => fxMixAt(clip, t - clipStart)
  let cur = input
  if (fx.filter) {
    const f = ctx.createBiquadFilter()
    f.type = fx.filter.type
    f.Q.value = fx.filter.resonance
    automate(f.frequency, (t) => fxCutoffAt(clip, t - clipStart), 'audio.fx.filter.cutoff')
    cur.connect(f)
    keep.push(f)
    cur = f
  }
  const out = ctx.createGain()
  keep.push(out)
  if (fx.distortion) {
    const d = fx.distortion
    const shaper = ctx.createWaveShaper()
    shaper.curve = distortionCurve(d.drive)
    shaper.oversample = '2x'
    const dry = ctx.createGain()
    const wet = ctx.createGain()
    automate(dry.gain, (t) => 1 - d.mix * mixAt(t), 'audio.fx.mix')
    automate(wet.gain, (t) => d.mix * mixAt(t), 'audio.fx.mix')
    const sum = ctx.createGain()
    cur.connect(dry).connect(sum)
    cur.connect(shaper).connect(wet).connect(sum)
    keep.push(shaper, dry, wet, sum)
    cur = sum
  }
  cur.connect(out)
  if (fx.echo) {
    const e = fx.echo
    const send = ctx.createGain()
    automate(send.gain, (t) => e.mix * mixAt(t), 'audio.fx.mix')
    const delay = ctx.createDelay(2)
    delay.delayTime.value = e.delay
    const fb = ctx.createGain()
    fb.gain.value = e.feedback
    cur.connect(send).connect(delay)
    delay.connect(fb).connect(delay)
    delay.connect(out)
    keep.push(send, delay, fb)
  }
  if (fx.reverb) {
    const r = fx.reverb
    const send = ctx.createGain()
    automate(send.gain, (t) => r.mix * mixAt(t), 'audio.fx.mix')
    const conv = ctx.createConvolver()
    conv.normalize = false
    const ir = reverbImpulse(r.decay, ctx.sampleRate)
    const buf = ctx.createBuffer(2, ir[0].length, ctx.sampleRate)
    for (let c = 0; c < 2; c++) buf.copyToChannel(ir[c] as Float32Array<ArrayBuffer>, c)
    conv.buffer = buf
    cur.connect(send).connect(conv).connect(out)
    keep.push(send, conv)
  }
  return out
}
