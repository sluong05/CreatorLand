/**
 * What a recording consists of and where it goes on the timeline (MI-023 /
 * MI-024). A session records the screen, the camera and the microphone at the
 * same time, each into its own file, so every part stays separately editable.
 */
import type { Micros } from '../model/time'
import type { Id, MediaAsset, Project } from '../model/types'
import { findOrCreateVoiceoverTrack } from '../audio/operations'
import { fittedSize } from '../composition/resolve'
import { createAudioClip, createClipForMedia } from '../model/factories'
import { TimelineError, addClip, addTrack, groupClips } from '../timeline/operations'
import { mainTrack } from '../timeline/rippleInsert'

export type TakeKind = 'screen' | 'camera' | 'audio'

export interface RecordInputs {
  screen: boolean
  camera: boolean
  mic: boolean
  /** The computer's own sound; only recorded together with the screen. */
  systemAudio: boolean
}

export interface TakePlan {
  kind: TakeKind
  audio: 'mic' | 'system' | null
}

/**
 * The files a session records. The microphone goes with the camera (lip sync),
 * else with the screen; next to the computer's sound it gets its own file so
 * voice and computer sound can be mixed separately.
 */
export function planTakes(i: RecordInputs): TakePlan[] {
  const out: TakePlan[] = []
  const system = i.screen && i.systemAudio
  if (i.screen) out.push({ kind: 'screen', audio: system ? 'system' : i.mic && !i.camera ? 'mic' : null })
  if (i.camera) out.push({ kind: 'camera', audio: i.mic ? 'mic' : null })
  if (i.mic && !i.camera && (!i.screen || system)) out.push({ kind: 'audio', audio: 'mic' })
  return out
}

/** Camera picture over the screen: width as a share of the canvas, and the gap to its edges. */
const PIP_WIDTH = { wide: 0.24, tall: 0.45 }
const PIP_MARGIN = 0.03

/**
 * Put the takes of one session on the timeline, all starting at `at`. Existing
 * clips are never moved or covered: pictures get new video tracks on top
 * (camera above the screen, in the bottom right corner), a voice-only take goes
 * on a voice-over track. In an empty project the first picture uses the main
 * track. Takes of one session are grouped so they stay in sync.
 */
export function placeTakes(p: Project, takes: readonly { media: MediaAsset; kind: TakeKind }[], at: Micros): Id[] {
  const start = Math.max(0, Math.round(at))
  const order: TakeKind[] = ['screen', 'camera', 'audio']
  const sorted = [...takes].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
  const ids: Id[] = []
  const hasScreen = sorted.some((t) => t.kind === 'screen')
  for (const { media, kind } of sorted) {
    if (!p.media[media.id]) throw new TimelineError('The recording is not in the project')
    if (kind === 'audio') {
      const clip = createAudioClip(media, { trackId: '', start })
      clip.trackId = findOrCreateVoiceoverTrack(p, start, clip.duration).id
      ids.push(addClip(p, clip).id)
      continue
    }
    if (media.kind !== 'video') throw new TimelineError('The recording has no picture')
    const main = start === 0 && Object.keys(p.clips).length === 0 ? mainTrack(p) : null
    const track = main && !main.locked ? main : addTrack(p, 'video', 0, kind === 'screen' ? 'Screen recording' : 'Camera')
    const clip = createClipForMedia(media, { trackId: track.id, start })
    if (kind === 'camera' && hasScreen && clip.type === 'video') {
      const { width: W, height: H } = p.settings
      const f = fittedSize(clip.visual.fit, media.width ?? 16, media.height ?? 9, W, H)
      const w = W * (W >= H ? PIP_WIDTH.wide : PIP_WIDTH.tall)
      const scale = w / f.width
      const margin = PIP_MARGIN * Math.min(W, H)
      const t = clip.visual.transform
      t.scaleX = t.scaleY = scale
      t.x = 1 - (margin + w / 2) / W
      t.y = 1 - (margin + (f.height * scale) / 2) / H
    }
    ids.push(addClip(p, clip).id)
  }
  if (ids.length > 1) groupClips(p, ids)
  return ids
}
