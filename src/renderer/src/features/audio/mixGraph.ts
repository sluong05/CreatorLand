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
    private opts: { analysers?: boolean } = {}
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
