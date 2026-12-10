/**
 * Commands added in stream 3A: layer order (VE-042), move to / off the main
 * track (VE-026), reset all properties (VE-018), clip volume keys (KB-024),
 * Speed panel keys (KB-025), marker in the next colour (KB-029), preview zoom
 * keys (KB-033), rulers and guides (KB-034), panel focus cycling (KB-038),
 * undo history (PM-014), player snapshot (EX-015), fps meter (PF-016) and
 * the getting-started guide (UI-024). `runCommand` (commands.ts) routes these
 * ids here.
 */
import { nudgeVolumeDb, gainToDb } from '@core/audio/volumeNudge'
import { addMarker } from '@core/timeline/operations'
import { addClipMarker } from '@core/timeline/clipMarkers'
import { moveLayers, moveToMainTrack, moveToOverlay, canMoveToMain, type LayerMove } from '@core/timeline/layerOrder'
import { resetAllProperties } from '@core/timeline/resetAll'
import { mainTrack } from '@core/timeline/rippleInsert'
import { clipEnd } from '@core/model/queries'
import { formatTimecode } from '@core/model/time'
import type { Id, Project } from '@core/model/types'
import { editorStore } from '../state/editor'
import { toast } from '../state/ui'
import type { CommandId } from '../platform/shortcuts'
import { usePreviewSettings, type PreviewZoom } from '../features/preview/previewSettings'
import { usePropTabs, propKindOf, KIND_TABS } from '../features/properties/propTabs'

const s = () => editorStore.getState()

export const TIMELINE3A_COMMANDS = [
  'bringForward',
  'bringToFront',
  'sendBackward',
  'sendToBack',
  'toggleMainTrack',
  'resetAllProperties',
  'volumeUp',
  'volumeDown',
  'volumeUpMore',
  'volumeDownMore',
  'showSpeed',
  'showCurveSpeed',
  'addMarkerNextColor',
  'previewZoomIn',
  'previewZoomOut',
  'previewZoomFit',
  'toggleRulers',
  'toggleGuides',
  'focusNextPanel',
  'focusPrevPanel',
  'historyPanel',
  'snapshotFrame',
  'toggleFpsMeter',
  'gettingStarted'
] as const satisfies readonly CommandId[]

export type Timeline3aCommandId = (typeof TIMELINE3A_COMMANDS)[number]

export const timeline3aCommandLabels: Record<Timeline3aCommandId, string> = {
  bringForward: 'Bring clip forward (one layer up)',
  bringToFront: 'Bring clip to front',
  sendBackward: 'Send clip backward (one layer down)',
  sendToBack: 'Send clip to back (just above the main track)',
  toggleMainTrack: 'Move clip to the main track / to an overlay track',
  resetAllProperties: 'Reset all properties of the selected clip',
  volumeUp: 'Clip volume up 0.1 dB',
  volumeDown: 'Clip volume down 0.1 dB',
  volumeUpMore: 'Clip volume up 1 dB',
  volumeDownMore: 'Clip volume down 1 dB',
  showSpeed: 'Show the Speed panel',
  showCurveSpeed: 'Show the speed curve',
  addMarkerNextColor: 'Add marker in the next colour',
  previewZoomIn: 'Zoom in the player',
  previewZoomOut: 'Zoom out the player',
  previewZoomFit: 'Fit the player',
  toggleRulers: 'Show / hide rulers in the player',
  toggleGuides: 'Show / hide guides in the player',
  focusNextPanel: 'Focus the next panel',
  focusPrevPanel: 'Focus the previous panel',
  historyPanel: 'Undo history…',
  snapshotFrame: 'Save the current frame as PNG…',
  toggleFpsMeter: 'Show / hide the playback fps meter',
  gettingStarted: 'Getting started…'
}

const SET = new Set<string>(TIMELINE3A_COMMANDS)
export function isTimeline3aCommand(cmd: CommandId): cmd is Timeline3aCommandId {
  return SET.has(cmd)
}

/** Window events handled by the components that own the UI. */
export const SPEED_PANEL_EVENT = 'creatorland:speed-panel'
export const HISTORY_PANEL_EVENT = 'creatorland:history-panel'
export const SNAPSHOT_EVENT = 'creatorland:snapshot-frame'
export const GETTING_STARTED_EVENT = 'creatorland:getting-started'

/** Marker colours (same palette as the marker menu). */
export const MARKER_PALETTE = ['#f5a524', '#f05252', '#3ecf8e', '#4c8dff', '#a970ff']
let lastMarkerColor: string | null = null

function report(r: { ok: boolean; error?: string }): boolean {
  if (!r.ok && r.error) toast(r.error, 'error')
  return r.ok
}

/** The single selected clip under the playhead, if any (M marks a clip then, TL-034). */
export function clipMarkerTarget(p: Project, ids: readonly Id[], t: number): Id | null {
  const live = ids.filter((id) => p.clips[id])
  if (live.length !== 1) return null
  const c = p.clips[live[0]]
  return t >= c.start && t <= clipEnd(c) ? c.id : null
}

/** M / ⌥M: a clip marker when one selected clip is under the playhead, else a ruler marker. */
export function addMarkerAtPlayhead(color?: string): void {
  const st = s()
  const t = st.playhead
  const target = clipMarkerTarget(st.project, st.selection.clipIds, t)
  const c = color ?? MARKER_PALETTE[0]
  if (target) {
    if (report(st.apply('Add clip marker', (p) => void addClipMarker(p, target, t, '', c)))) toast(`Marker on ${st.project.clips[target].name} at ${formatTimecode(t, st.project.settings.fps)}: it moves with the clip`)
  } else report(st.apply('Add marker', (p) => void addMarker(p, t, '', c)))
  lastMarkerColor = c
}

function nextMarkerColor(): string {
  const p = s().project
  const t = s().playhead
  const prev = lastMarkerColor ?? [...p.markers].filter((m) => m.time <= t).pop()?.color ?? null
  const i = prev ? MARKER_PALETTE.indexOf(prev) : -1
  return MARKER_PALETTE[(i + 1) % MARKER_PALETTE.length]
}

const ZOOMS: PreviewZoom[] = ['fit', 0.25, 0.5, 1, 2]

/** Next player zoom step from `cur` (Fit counts as the step nearest its scale). */
export function stepPreviewZoom(cur: PreviewZoom, dir: 1 | -1, fitScale = 0.5): PreviewZoom {
  const steps = ZOOMS.filter((z): z is Exclude<PreviewZoom, 'fit'> => z !== 'fit')
  const scale = cur === 'fit' ? fitScale : cur
  if (dir > 0) return steps.find((z) => z > scale + 1e-6) ?? steps[steps.length - 1]
  return [...steps].reverse().find((z) => z < scale - 1e-6) ?? steps[0]
}

/** Current fit scale of the player (published by PreviewPanel). */
export const previewFit = { scale: 0.5 }

function layer(how: LayerMove, label: string): void {
  const st = s()
  const ids = st.selection.clipIds.filter((id) => st.project.clips[id])
  if (!ids.length) return toast('Select a clip to change its layer')
  report(st.apply(label, (p) => void moveLayers(p, ids, how)))
}

function toggleMainTrack(): void {
  const st = s()
  const id = st.selection.clipIds.find((i) => st.project.clips[i])
  if (!id) return toast('Select a clip to move it to or off the main track')
  const main = mainTrack(st.project)
  if (main && st.project.clips[id].trackId === main.id) {
    report(st.apply('Move to overlay track', (p) => void moveToOverlay(p, id)))
    return
  }
  if (!canMoveToMain(st.project, id)) return toast('Only video, photo and compound clips go on the main track', 'error')
  const r = st.apply('Move to main track', (p) => moveToMainTrack(p, id))
  if (report(r) && r.ok) toast(`Moved to the main track at ${formatTimecode(r.value.at, st.project.settings.fps)}: later clips moved right`)
}

function volume(db: number): void {
  const st = s()
  const ids = st.selection.clipIds.filter((id) => {
    const c = st.project.clips[id]
    return c && (c.type === 'video' || c.type === 'audio')
  })
  if (!ids.length) return toast('Select a video or audio clip to change its volume')
  // Repeated presses on the same clips are one undo step.
  const r = st.apply('Clip volume', (p) => nudgeVolumeDb(p, ids, db, st.playhead), { mergeKey: `volume-keys:${[...ids].sort().join(',')}` })
  if (!report(r) || !r.ok) return
  if (r.value === null) return toast('The clip is on a locked track', 'error')
  const d = gainToDb(r.value)
  toast(`Volume ${Number.isFinite(d) ? `${d >= 0 ? '+' : ''}${d.toFixed(1)} dB` : 'off'}`)
}

function showSpeed(curve: boolean): void {
  const st = s()
  const c = st.selection.clipIds.map((id) => st.project.clips[id]).find((x) => x && (x.type === 'video' || x.type === 'audio' || x.type === 'compound'))
  if (!c) return toast('Select a video or audio clip to change its speed')
  if (curve && c.type === 'compound') return toast('Compound clips have a constant speed only')
  if (st.selection.clipIds.length !== 1 || st.selection.clipIds[0] !== c.id) st.select([c.id], { expandGroups: false })
  const kind = propKindOf(c)
  if (KIND_TABS[kind].includes('speed')) usePropTabs.getState().set(kind, 'speed')
  // The Speed section mounts on the next frame when the tab changed.
  requestAnimationFrame(() => requestAnimationFrame(() => window.dispatchEvent(new CustomEvent(SPEED_PANEL_EVENT, { detail: curve ? 'curve' : 'normal' }))))
}

/** Main regions, in F6 order. */
const PANELS = ['.panel.library', '.panel.preview', '.panel.properties', '.panel.timeline']

/** Move keyboard focus to the next / previous visible panel (KB-038). Returns the focused panel's label. */
export function cyclePanelFocus(dir: 1 | -1): string | null {
  const els = PANELS.map((q) => document.querySelector<HTMLElement>(q)).filter((e): e is HTMLElement => !!e && e.offsetParent !== null)
  if (!els.length) return null
  const active = document.activeElement
  const cur = els.findIndex((e) => e === active || (active instanceof Node && e.contains(active)))
  const next = els[(cur + dir + els.length) % els.length] ?? els[0]
  if (!next.hasAttribute('tabindex')) next.setAttribute('tabindex', '-1')
  next.focus()
  return next.getAttribute('aria-label')
}

export function runTimeline3aCommand(cmd: Timeline3aCommandId): void {
  const st = s()
  switch (cmd) {
    case 'bringForward':
      return layer('forward', 'Bring forward')
    case 'bringToFront':
      return layer('front', 'Bring to front')
    case 'sendBackward':
      return layer('backward', 'Send backward')
    case 'sendToBack':
      return layer('back', 'Send to back')
    case 'toggleMainTrack':
      return toggleMainTrack()
    case 'resetAllProperties': {
      const ids = st.selection.clipIds.filter((id) => st.project.clips[id])
      if (!ids.length) return toast('Select a clip to reset its properties')
      const r = st.apply('Reset all properties', (p) => resetAllProperties(p, ids))
      if (report(r) && r.ok) toast(`Reset ${r.value} section${r.value === 1 ? '' : 's'} to their defaults`)
      return
    }
    case 'volumeUp':
      return volume(0.1)
    case 'volumeDown':
      return volume(-0.1)
    case 'volumeUpMore':
      return volume(1)
    case 'volumeDownMore':
      return volume(-1)
    case 'showSpeed':
      return showSpeed(false)
    case 'showCurveSpeed':
      return showSpeed(true)
    case 'addMarkerNextColor':
      return addMarkerAtPlayhead(nextMarkerColor())
    case 'previewZoomIn':
    case 'previewZoomOut': {
      const ps = usePreviewSettings.getState()
      const z = stepPreviewZoom(ps.zoom, cmd === 'previewZoomIn' ? 1 : -1, previewFit.scale)
      ps.set({ zoom: z })
      return toast(`Player zoom ${z === 'fit' ? 'Fit' : `${Math.round(z * 100)}%`}`)
    }
    case 'previewZoomFit':
      usePreviewSettings.getState().set({ zoom: 'fit' })
      return toast('Player zoom Fit')
    case 'toggleRulers': {
      const ps = usePreviewSettings.getState()
      return ps.set({ showRulers: !ps.showRulers })
    }
    case 'toggleGuides': {
      const ps = usePreviewSettings.getState()
      const on = ps.showGuides === false
      ps.set({ showGuides: on })
      return toast(on ? 'Guides shown' : 'Guides hidden')
    }
    case 'focusNextPanel':
    case 'focusPrevPanel':
      return void cyclePanelFocus(cmd === 'focusNextPanel' ? 1 : -1)
    case 'historyPanel':
      return void window.dispatchEvent(new Event(HISTORY_PANEL_EVENT))
    case 'snapshotFrame':
      return void window.dispatchEvent(new Event(SNAPSHOT_EVENT))
    case 'toggleFpsMeter': {
      const ps = usePreviewSettings.getState()
      return ps.set({ showFps: !ps.showFps })
    }
    case 'gettingStarted':
      return void window.dispatchEvent(new Event(GETTING_STARTED_EVENT))
  }
}
