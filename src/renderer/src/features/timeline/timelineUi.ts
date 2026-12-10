/**
 * Timeline UI state that is not part of the project or the core selection:
 * the selected gap (click empty space between clips; Delete closes it) and
 * the clip whose name is being edited inline.
 */
import { create } from 'zustand'
import type { Micros } from '@core/model/time'
import type { Id } from '@core/model/types'
import { editorStore } from '../../state/editor'

export interface GapSelection {
  trackId: Id
  /** A time inside the gap; the gap's bounds are worked out from the project when used. */
  t: Micros
}

interface TimelineUiState {
  gap: GapSelection | null
  renamingClipId: Id | null
  selectGap(gap: GapSelection | null): void
  startRename(id: Id | null): void
}

export const useTimelineUi = create<TimelineUiState>()((set) => ({
  gap: null,
  renamingClipId: null,
  selectGap: (gap) => set({ gap }),
  startRename: (renamingClipId) => set({ renamingClipId })
}))

// Selecting clips deselects the gap (they are alternatives, like in a file list).
editorStore.subscribe((s, prev) => {
  if (s.selection.clipIds !== prev.selection.clipIds && s.selection.clipIds.length && useTimelineUi.getState().gap) useTimelineUi.getState().selectGap(null)
  if (s.project !== prev.project && prev.project.id !== s.project.id) useTimelineUi.setState({ gap: null, renamingClipId: null })
})

/** Ask the media library to show and highlight a media item (clip menu "Show in media library"). */
export const REVEAL_MEDIA_EVENT = 'creatorland:reveal-media'
export function revealMedia(mediaId: Id): void {
  window.dispatchEvent(new CustomEvent(REVEAL_MEDIA_EVENT, { detail: mediaId }))
}
