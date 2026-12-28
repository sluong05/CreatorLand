/**
 * Timeline right-click menus, built from sections (ui/menuRegistry.ts) so
 * other features can add entries without touching this file:
 *  - `clipMenu`: right-click a clip (acts on the selection).
 *  - `laneMenu`: right-click empty space on a track.
 *  - `rulerMenu`: right-click the time ruler.
 * Every item reuses an existing command or core operation (one undo step each).
 */
import { restoreAudio, separateAudio } from '@core/audio/operations'
import { snapCutsNow } from '../motion/beatSync'
import { isAudibleClip, isMediaClip } from '@core/model/queries'
import type { Micros } from '@core/model/time'
import type { Clip, Id, Project } from '@core/model/types'
import { addMarker, closeGap, groupClips, pasteClips, setClipSpeed, setClipsEnabled, ungroupClips } from '@core/timeline/operations'
import { gapAt } from '@core/timeline/playheadEdits'
import { clearRange, setRangeIn, setRangeOut, timelineRange } from '@core/timeline/range'
import { createMenuRegistry } from '../../ui/menuRegistry'
import type { MenuEntry } from '../../ui/ContextMenu'
import { editorStore } from '../../state/editor'
import { useUi } from '../../state/ui'
import { runCommand } from '../../app/commands'
import { formatCombo, getShortcuts, type CommandId } from '../../platform/shortcuts'
import { useEditTemplates } from '../templates/editTemplatesState'
import { applyOrToast } from './TrackHeader'
import { revealMedia, useTimelineUi } from './timelineUi'
import { copyAttributesFrom, useAttributes } from '../attributes/attributesState'

/** Display label for a command's first shortcut (live; customizable). */
export const shortcutLabel = (cmd: CommandId): string | undefined => {
  const c = getShortcuts()[cmd]?.[0]
  return c ? formatCombo(c) : undefined
}
const cmdItem = (label: string, cmd: CommandId, extra: Partial<Exclude<MenuEntry, 'separator'>> = {}): MenuEntry => ({
  label,
  shortcut: shortcutLabel(cmd),
  onSelect: () => runCommand(cmd),
  ...extra
})

// ---------------------------------------------------------------------------
// Clip menu
// ---------------------------------------------------------------------------

export interface ClipMenuContext {
  /** The right-clicked clip (already selected). */
  clip: Clip
  /** The selection the menu acts on (includes `clip`). */
  ids: Id[]
  project: Project
}

export const clipMenu = createMenuRegistry<ClipMenuContext>()

export const SPEED_PRESETS = [0.25, 0.5, 1, 1.5, 2, 4]

clipMenu.register(
  'clipboard',
  () => [
    cmdItem('Cut', 'cut', { testId: 'clip-menu-cut' }),
    cmdItem('Copy', 'copy', { testId: 'clip-menu-copy' }),
    cmdItem('Paste', 'paste', { disabled: !editorStore.getState().clipboard.length, testId: 'clip-menu-paste' }),
    cmdItem('Duplicate', 'duplicate')
  ],
  10
)

clipMenu.register(
  'attributes',
  ({ clip }) => [
    { label: 'Copy attributes', shortcut: shortcutLabel('copyAttributes'), onSelect: () => copyAttributesFrom(clip.id) },
    { label: 'Paste attributes…', shortcut: shortcutLabel('pasteAttributes'), disabled: !useAttributes.getState().snapshot, onSelect: () => runCommand('pasteAttributes') }
  ],
  15
)

clipMenu.register(
  'playhead',
  ({ clip }) => [
    cmdItem('Split at playhead', 'split'),
    cmdItem('Split all tracks at playhead', 'splitAll', { testId: 'clip-menu-split-all' }),
    cmdItem('Delete left of playhead', 'deleteLeft', { testId: 'clip-menu-delete-left' }),
    cmdItem('Delete right of playhead', 'deleteRight', { testId: 'clip-menu-delete-right' }),
    cmdItem('Insert at playhead', 'insertAtPlayhead'),
    ...(clip.type === 'video' ? [cmdItem('Freeze frame', 'freezeFrame')] : [])
  ],
  20
)

clipMenu.register(
  'clip',
  ({ clip, ids, project }) => {
    const items: MenuEntry[] = []
    const media = ids.map((id) => project.clips[id]).filter((c): c is Clip => !!c && isMediaClip(c))
    if (clip.type === 'video' && !clip.freezeFrame && project.media[clip.mediaId]?.hasAudio)
      items.push(
        clip.audioDetached
          ? { label: 'Restore audio', testId: 'clip-menu-restore-audio', onSelect: () => applyOrToast('Restore audio', (p) => restoreAudio(p, clip.id)) }
          : { label: 'Separate audio', shortcut: shortcutLabel('separateAudio'), testId: 'clip-menu-separate-audio', onSelect: () => applyOrToast('Separate audio', (p) => void separateAudio(p, clip.id)) }
      )
    if (isAudibleClip(clip)) {
      const audible = ids.map((id) => project.clips[id]).filter((c): c is Clip => !!c && isAudibleClip(c))
      const muted = 'audio' in clip && clip.audio.muted
      items.push({
        label: muted ? 'Unmute' : 'Mute',
        testId: 'clip-menu-mute',
        onSelect: () =>
          applyOrToast(muted ? 'Unmute' : 'Mute', (p) => {
            for (const c of audible) {
              const d = p.clips[c.id]
              if (d && 'audio' in d) d.audio.muted = !muted
            }
          })
      })
    }
    if (isMediaClip(clip) && !(clip.type === 'video' && clip.freezeFrame)) {
      items.push({
        label: clip.reverse ? 'Play forwards' : 'Reverse',
        testId: 'clip-menu-reverse',
        shortcut: shortcutLabel('reverseClip'),
        onSelect: () => runCommand('reverseClip')
      })
      items.push({
        label: 'Speed',
        testId: 'clip-menu-speed',
        submenu: SPEED_PRESETS.map((v) => ({
          label: `${clip.speed === v && !clip.speedCurve ? '✓ ' : ''}${v}×`,
          testId: `clip-menu-speed-${v}`,
          onSelect: () => applyOrToast(`Speed ${v}×`, (p) => media.forEach((c) => setClipSpeed(p, c.id, v)))
        }))
      })
    }
    items.push({ label: 'Rename…', shortcut: shortcutLabel('renameClip'), testId: 'clip-menu-rename', disabled: ids.length !== 1, onSelect: () => useTimelineUi.getState().startRename(clip.id) })
    if (clip.type === 'video' || clip.type === 'image' || clip.type === 'audio') {
      items.push({ label: 'Replace clip…', onSelect: () => useEditTemplates.getState().openReplace(clip.id) })
      const mediaId = clip.mediaId
      items.push({
        label: 'Show in media library',
        testId: 'clip-menu-reveal',
        disabled: !project.media[mediaId],
        onSelect: () => {
          useUi.getState().setLibraryTab('media')
          // The library mounts the media tab first; reveal once it is there.
          requestAnimationFrame(() => revealMedia(mediaId))
        }
      })
    }
    items.push({
      label: clip.enabled ? 'Disable clip' : 'Enable clip',
      testId: 'clip-menu-enable',
      shortcut: shortcutLabel('toggleEnabled'),
      onSelect: () => applyOrToast(clip.enabled ? 'Disable clip' : 'Enable clip', (pr) => setClipsEnabled(pr, ids, !clip.enabled))
    })
    const grouped = ids.some((id) => project.clips[id]?.groupId)
    items.push(
      grouped
        ? { label: 'Ungroup', shortcut: shortcutLabel('ungroup'), onSelect: () => applyOrToast('Ungroup', (pr) => ungroupClips(pr, ids)) }
        : { label: 'Group', shortcut: shortcutLabel('group'), disabled: ids.length < 2, onSelect: () => applyOrToast('Group', (pr) => void groupClips(pr, ids)) }
    )
    return items
  },
  30
)

// Beat sync: snap the cuts of this clip's track to the music's beat.
clipMenu.register(
  'beat-sync',
  ({ clip, project }) =>
    clip.type === 'audio' || !Object.values(project.clips).some((c) => c.type === 'audio')
      ? []
      : [{ label: 'Snap cuts to the beat', testId: 'clip-menu-snap-beats', shortcut: shortcutLabel('snapCutsToBeats'), onSelect: () => void snapCutsNow({ trackId: clip.trackId }) }],
  35
)

// One-press captions for the selected clips (features/ai/aiActions.ts quickCaptions).
clipMenu.register(
  'quick-captions',
  ({ clip }) => (clip.type === 'video' || clip.type === 'audio' ? [cmdItem('Generate captions', 'quickCaptions', { testId: 'clip-menu-quick-captions' })] : []),
  35
)

// Compound clips (TL-019 / KB-047): combine the selection, break apart, edit contents.
clipMenu.register(
  'compound',
  ({ clip, ids, project }) => {
    const items: MenuEntry[] = [cmdItem('Create compound clip', 'createCompound', { testId: 'clip-menu-compound' })]
    if (clip.type === 'compound') {
      items.push(cmdItem('Break apart compound clip', 'breakApartCompound', { testId: 'clip-menu-break-apart' }))
      items.push({ label: 'Edit compound contents', testId: 'clip-menu-open-compound', disabled: ids.length !== 1, onSelect: () => runCommand('openCompound') })
      const compounds = ids.filter((id) => project.clips[id]?.type === 'compound')
      items.push({
        label: 'Speed',
        testId: 'clip-menu-compound-speed',
        submenu: SPEED_PRESETS.map((v) => ({
          label: `${clip.speed === v ? '✓ ' : ''}${v}×`,
          onSelect: () => applyOrToast(`Speed ${v}×`, (p) => compounds.forEach((id) => setClipSpeed(p, id, v)))
        }))
      })
    }
    return items
  },
  35
)

clipMenu.register(
  'delete',
  () => [cmdItem('Delete', 'delete', { danger: true, testId: 'clip-menu-delete' }), cmdItem('Ripple delete', 'rippleDelete', { danger: true })],
  90
)

// ---------------------------------------------------------------------------
// Empty lane menu
// ---------------------------------------------------------------------------

export interface LaneMenuContext {
  trackId: Id
  /** Frame-snapped time that was right-clicked. */
  t: Micros
  project: Project
}

export const laneMenu = createMenuRegistry<LaneMenuContext>()

laneMenu.register(
  'edit',
  ({ trackId, t, project }) => {
    const st = editorStore.getState()
    const track = project.tracks.find((x) => x.id === trackId)
    const gap = gapAt(project, trackId, t)
    return [
      {
        label: 'Paste here',
        shortcut: shortcutLabel('paste'),
        testId: 'lane-menu-paste',
        disabled: !st.clipboard.length || !!track?.locked,
        onSelect: () => {
          const clips = editorStore.getState().clipboard
          const r = applyOrToast('Paste', (p) => pasteClips(p, clips, t, { preferTrackId: trackId }))
          if (r.ok) editorStore.getState().select(r.value as Id[], { expandGroups: false })
        }
      },
      ...(gap
        ? [
            {
              label: 'Close gap',
              testId: 'lane-menu-close-gap',
              disabled: !!track?.locked,
              onSelect: () => applyOrToast('Close gap', (p) => closeGap(p, trackId, t))
            }
          ]
        : []),
      {
        label: 'Select all on track',
        testId: 'lane-menu-select-track',
        onSelect: () => {
          const s = editorStore.getState()
          s.select(Object.values(s.project.clips).filter((c) => c.trackId === trackId).map((c) => c.id))
        }
      }
    ]
  },
  10
)

const markerAndRange = (t: Micros, project: Project): MenuEntry[] => [
  { label: 'Add marker here', shortcut: shortcutLabel('addMarker'), testId: 'menu-add-marker', onSelect: () => applyOrToast('Add marker', (p) => void addMarker(p, t)) },
  { label: 'Set In here', testId: 'menu-set-in', onSelect: () => applyOrToast('Set In', (p) => void setRangeIn(p, t)) },
  { label: 'Set Out here', testId: 'menu-set-out', disabled: t <= 0, onSelect: () => applyOrToast('Set Out', (p) => void setRangeOut(p, t)) },
  ...(timelineRange(project)
    ? [
        { label: 'Clear In/Out', shortcut: shortcutLabel('clearRange'), testId: 'menu-clear-range', onSelect: () => applyOrToast('Clear In/Out', (p) => clearRange(p)) },
        cmdItem('Play In/Out range', 'playRange')
      ]
    : [])
]

laneMenu.register('time', ({ t, project }) => [...markerAndRange(t, project), cmdItem('Zoom to fit', 'zoomToFit')], 20)

// ---------------------------------------------------------------------------
// Ruler menu
// ---------------------------------------------------------------------------

export interface RulerMenuContext {
  t: Micros
  project: Project
}

export const rulerMenu = createMenuRegistry<RulerMenuContext>()
rulerMenu.register('time', ({ t, project }) => markerAndRange(t, project), 10)
