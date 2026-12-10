/**
 * Body effects: one-click looks built from a person cutout of a clip (the AI
 * tab's background removal) layered over the original footage.
 *
 *  - outline / aura: cutout copy on a new track right above the clip, with a
 *    Body Outline / Body Aura effect (only draws around the player).
 *  - spotlight: the original is darkened and desaturated, the cutout copy on
 *    top keeps the player in full colour.
 *  - background-blur: the original is blurred, the player stays sharp.
 *  - trail: delayed, fading copies of the cutout under the player (after-image).
 *
 * Everything is ordinary clips, effects and adjustments, so preview and
 * export draw it through the same compositor, and the user can tweak or
 * delete any part. All layers of one application are grouped together.
 */
import { createId, cloneModel } from '../model/ids'
import { evaluateProperty, sliceKeyframes } from '../model/keyframes'
import type { Effect, Id, ImageClip, Project, VideoClip } from '../model/types'
import { createEffect } from './catalog'
import { addTrack, TimelineError } from '../timeline/operations'

export type BodyEffectId = 'outline' | 'aura' | 'spotlight' | 'background-blur' | 'trail' | 'clone' | 'flame'

export interface BodyEffectDef {
  id: BodyEffectId
  name: string
  description: string
}

export const BODY_EFFECTS: BodyEffectDef[] = [
  { id: 'outline', name: 'Player outline', description: 'Neon outline around the player.' },
  { id: 'aura', name: 'Player aura', description: 'Soft pulsing glow around the player.' },
  { id: 'spotlight', name: 'Spotlight', description: 'Darkens and greys the background; the player stays in colour.' },
  { id: 'background-blur', name: 'Background blur', description: 'Blurs everything except the player.' },
  { id: 'trail', name: 'Afterimage trail', description: 'Fading copies of the player follow each movement.' },
  { id: 'clone', name: 'Clone ×3', description: 'Copies of the player stand beside them and follow a beat behind.' },
  { id: 'flame', name: 'Flame body', description: 'Flickering fire-coloured glow licking around the player.' }
]

export interface BodyEffectOptions {
  /** Effect colour as a hue in degrees (outline, aura, trail tint). */
  hue?: number
  /** Trail: number of ghost copies (1..5). */
  ghosts?: number
  /** Trail / clone: delay between copies in µs. */
  delay?: number
  /** Clone: number of copies (1..5, default 3). */
  clones?: number
}

type VisualMediaClip = VideoClip | ImageClip

function effect(type: Effect['type'], params: Record<string, number> = {}): Effect {
  const e = createEffect(type)
  Object.assign(e.params, params)
  return e
}

/** A copy of `src` that shows `cutoutMediaId` (the cutout covers the clip's source span, so its in-point is 0). */
function cutoutCopy(src: VisualMediaClip, cutoutMediaId: Id, trackId: Id, name: string): VisualMediaClip {
  const c = cloneModel(src)
  c.id = createId('clp')
  c.trackId = trackId
  c.mediaId = cutoutMediaId
  c.name = name
  if (c.type === 'video') {
    c.sourceIn = 0
    // The cutout file carries the clip's audio too: keep only the original's sound.
    c.audio.muted = true
  }
  // The player keeps the original's colour (filter + adjustments) but none of its effects.
  c.visual.effects = []
  c.visual.adjustments.blur = 0
  delete c.keyframes['visual.adjustments.blur']
  for (const path of Object.keys(c.keyframes)) if (path.startsWith('visual.effects.')) delete c.keyframes[path]
  return c
}

/**
 * Apply body effect `id` to clip `clipId`, given the cutout media of that
 * clip (`cutoutMediaId`, produced by the cutout job for the clip's span).
 * Returns the ids of the clips it added.
 */
export function applyBodyEffect(p: Project, clipId: Id, cutoutMediaId: Id, id: BodyEffectId, opts: BodyEffectOptions = {}): Id[] {
  const src = p.clips[clipId]
  if (!src || (src.type !== 'video' && src.type !== 'image')) throw new TimelineError('Body effects need a video or photo clip')
  if (!p.media[cutoutMediaId]) throw new TimelineError('Cutout media is missing')
  const srcTrack = p.tracks.find((t) => t.id === src.trackId)
  if (!srcTrack) throw new TimelineError('Track not found')
  if (srcTrack.locked) throw new TimelineError('Track is locked')
  const def = BODY_EFFECTS.find((d) => d.id === id)
  if (!def) throw new TimelineError('Unknown body effect')

  const added: Id[] = []
  const trackAbove = (name: string) => addTrack(p, 'video', p.tracks.indexOf(srcTrack), name)
  const put = (c: VisualMediaClip) => {
    p.clips[c.id] = c
    added.push(c.id)
  }
  const label = `${src.name} (${def.name.toLowerCase()})`

  const player = cutoutCopy(src, cutoutMediaId, trackAbove('Player').id, label)
  if (id === 'outline') player.visual.effects = [effect('body-outline', opts.hue !== undefined ? { hue: opts.hue } : {})]
  if (id === 'aura') player.visual.effects = [effect('body-aura', opts.hue !== undefined ? { hue: opts.hue } : {})]
  put(player)

  // Each new track goes right above the original, i.e. below the tracks added before it:
  // player on top, then ghosts from the newest (g = 1) to the oldest.
  if (id === 'trail') {
    if (src.type !== 'video') throw new TimelineError('Afterimage trail needs a video clip')
    if (src.speedCurve || src.freezeFrame) throw new TimelineError('Afterimage trail works on clips without a speed curve or freeze frame')
    const ghosts = Math.max(1, Math.min(5, Math.round(opts.ghosts ?? 3)))
    const fps = p.settings.fps || 30
    const delay = Math.max(1, Math.round(opts.delay ?? (3 * 1_000_000) / fps))
    for (let g = 1; g <= ghosts; g++) {
      const lag = g * delay
      if (lag >= src.duration) continue
      const track = trackAbove(`Trail ${g}`)
      const c = cutoutCopy(src, cutoutMediaId, track.id, `${label} ${g}`)
      // Starting later at the same in-point makes the copy show where the player WAS `lag` ago.
      c.start = src.start + lag
      c.duration = src.duration - lag
      // Keep the copy's transform where the original is at the same moment (shift keys by the lag).
      c.keyframes = sliceKeyframes(src.keyframes, lag, src.duration)
      for (const path of Object.keys(c.keyframes)) if (path.startsWith('visual.effects.') || path === 'visual.adjustments.blur') delete c.keyframes[path]
      const op = evaluateProperty(src, 'visual.opacity', 0) ?? 1
      c.visual.opacity = op * (0.55 - (0.4 * (g - 1)) / Math.max(1, ghosts))
      delete c.keyframes['visual.opacity']
      c.visual.effects = [effect('silhouette', { hue: opts.hue ?? 200, brightness: 1, amount: 0.45 })]
      put(c)
    }
  }

  if (id === 'clone') {
    // Copies side by side (alternating right / left, further out each time), a few frames
    // behind the player each, slightly smaller and see-through; full colour (no tint).
    const clones = Math.max(1, Math.min(5, Math.round(opts.clones ?? 3)))
    const fps = p.settings.fps || 30
    const delay = Math.max(1, Math.round(opts.delay ?? (4 * 1_000_000) / fps))
    for (let g = 1; g <= clones; g++) {
      const lag = Math.min(g * delay, Math.max(0, src.type === 'video' ? src.duration - 1 : 0))
      const track = trackAbove(`Clone ${g}`)
      const c = cutoutCopy(src, cutoutMediaId, track.id, `${label} ${g}`)
      if (src.type === 'video' && lag > 0) {
        c.start = src.start + lag
        c.duration = src.duration - lag
        c.keyframes = sliceKeyframes(src.keyframes, lag, src.duration)
        for (const path of Object.keys(c.keyframes)) if (path.startsWith('visual.effects.') || path === 'visual.adjustments.blur') delete c.keyframes[path]
      }
      const side = g % 2 === 1 ? 1 : -1
      const step = Math.ceil(g / 2)
      delete c.keyframes['visual.transform.x']
      c.visual.transform.x = (evaluateProperty(src, 'visual.transform.x', 0) ?? src.visual.transform.x) + side * 0.22 * step
      c.visual.transform.scaleX *= 1 - 0.06 * step
      c.visual.transform.scaleY *= 1 - 0.06 * step
      delete c.keyframes['visual.transform.scaleX']
      delete c.keyframes['visual.transform.scaleY']
      c.visual.opacity = 0.85 - 0.15 * (step - 1)
      delete c.keyframes['visual.opacity']
      put(c)
    }
  }

  if (id === 'flame') {
    // A fire-coloured, fast-pulsing aura on a copy BEHIND the player, set wavering by a ripple.
    const track = trackAbove('Flame')
    const c = cutoutCopy(src, cutoutMediaId, track.id, `${label} glow`)
    c.visual.effects = [effect('body-aura', { hue: opts.hue ?? 22, size: 0.06, intensity: 2.4, pulse: 3 }), effect('wave', { amplitude: 0.012, frequency: 14, speed: 2.5 })]
    put(c) // its track sits between the player copy and the original
  }

  if (id === 'spotlight') {
    src.visual.effects.push(effect('grayscale', { amount: 0.85 }))
    src.visual.adjustments.exposure = Math.max(-1, src.visual.adjustments.exposure - 0.45)
    src.visual.adjustments.vignette = Math.max(src.visual.adjustments.vignette, 0.5)
  }
  if (id === 'background-blur') src.visual.adjustments.blur = Math.max(src.visual.adjustments.blur, 0.6)

  const gid = createId('grp')
  src.groupId = gid
  for (const cid of added) p.clips[cid].groupId = gid
  return added
}
