/** "Snap cuts to the beat": the Beats section button and the command palette / menu command. */
import { cutTrackFor, musicClipFor, snapCutsToBeats, type SnapCutsOptions, type SnapCutsResult } from '@core/beats/snapCuts'
import type { AudioClip, Id } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { detectBeatsFor } from './autoBeats'

export function snapCutsMessage(r: SnapCutsResult): string {
  if (r.cuts === 0) return 'No cuts to snap on that track: put clips back to back first'
  if (r.moved === 0 && r.skipped === 0) return `All ${r.cuts} cut${r.cuts === 1 ? ' is' : 's are'} already on the beat`
  const parts = [`${r.moved} cut${r.moved === 1 ? '' : 's'} moved onto the beat`]
  if (r.already) parts.push(`${r.already} already on it`)
  if (r.skipped) parts.push(`${r.skipped} left (not enough footage to reach a beat)`)
  return parts.join(', ')
}

/**
 * Snap the cuts of `trackId` (default: the selected clips' track, else the
 * video track with the most cuts) to the beats of `musicId` (default: the
 * selected music, else the music under the edit). Detects the music's beats
 * first when needed. One undo step.
 */
export async function snapCutsNow(opts: { trackId?: Id; musicId?: Id } & SnapCutsOptions = {}): Promise<SnapCutsResult | null> {
  let st = editorStore.getState()
  const trackId = opts.trackId ?? cutTrackFor(st.project, st.selection.clipIds)
  if (!trackId) {
    toast('Put some clips back to back on a video track first')
    return null
  }
  let musicId = opts.musicId ?? musicClipFor(st.project, trackId, st.selection.clipIds)?.id
  if (!musicId) {
    // No analysed music yet: analyse the music clips on the timeline, then look again.
    const pending = Object.values(st.project.clips).filter((c): c is AudioClip => c.type === 'audio' && !st.project.media[c.mediaId]?.beats && st.project.media[c.mediaId]?.hasAudio)
    if (pending.length === 0) {
      toast('Add music to the timeline to snap cuts to its beat')
      return null
    }
    toast('Finding the beats…')
    for (const c of pending) await detectBeatsFor(c.mediaId)
    st = editorStore.getState()
    musicId = musicClipFor(st.project, trackId, st.selection.clipIds)?.id
    if (!musicId) {
      toast('No beats found in the music', 'error')
      return null
    }
  }
  const { trackId: _t, musicId: _m, ...snapOpts } = opts
  st.setPlaying(false)
  const r = st.apply('Snap cuts to the beat', (p) => snapCutsToBeats(p, trackId, musicId!, snapOpts))
  if (!r.ok) {
    toast(r.error, 'error')
    return null
  }
  toast(snapCutsMessage(r.value), r.value.moved ? 'success' : 'info')
  return r.value
}
