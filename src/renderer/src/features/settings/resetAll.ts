/**
 * Reset all preferences (PR-014): every setting goes back to its default, in
 * the running app and in storage — Settings pages, shortcuts, panel layout,
 * preview, timeline modes, audio, auto-save, freeze length, proxies, and the
 * main-process settings (theme, hardware decoding, proxy folder). The user's
 * own content (projects, saved presets and templates, favourites, brand kit,
 * LUTs) is kept.
 */
import { DEFAULT_FREEZE_DURATION } from '@core/timeline/freezeFrame'
import { api } from '../../platform/api'
import { DEFAULT_SHORTCUTS, setShortcuts } from '../../platform/shortcuts'
import { setAutosaveEnabled } from '../../state/session'
import { useUi } from '../../state/ui'
import { useAudioPrefs } from '../audio/audioPrefs'
import { usePreviewSettings } from '../preview/previewSettings'
import { setFreezeDurationPref } from '../timeline/freezePref'
import { useEditModes } from '../timeline/editModes'
import { usePrefs } from './appPrefs'

/** localStorage keys holding preferences only (no user content). Cleared on reset. */
export const PREFERENCE_KEYS = [
  'creatorland.prefs.v1',
  'creatorland.shortcuts.v1',
  'creatorland.layout.v1',
  'creatorland.preview.v1',
  'creatorland.useProxies',
  'creatorland.autosave',
  'creatorland.freezeDuration.v1',
  'creatorland.timelineModes.v1',
  'creatorland.audioPrefs.v1',
  'creatorland.captionSafeArea.v1',
  'creatorland.export.v1',
  'creatorland.export.fpsChoice',
  'creatorland.home.sort',
  'creatorland.home.view',
  'creatorland.mediaView.v1',
  'creatorland.propTabs.v1',
  'creatorland.smartcut.v1',
  'creatorland.followCam.v1',
  'creatorland.sounds.hoverPreview',
  'creatorland.pasteAttributes.groups.v1'
] as const

export async function resetAllPreferences(): Promise<void> {
  for (const k of PREFERENCE_KEYS) {
    try {
      localStorage.removeItem(k)
    } catch {
      /* storage unavailable */
    }
  }
  // Live stores back to their defaults (each also writes its default back).
  usePrefs.getState().reset()
  setShortcuts({ ...DEFAULT_SHORTCUTS })
  const ui = useUi.getState()
  ui.resetLayout()
  ui.setUseProxies(true)
  usePreviewSettings.getState().set({ quality: 1, zoom: 'fit', showSafeAreas: false, safeZone: 'standard', showGrid: false, snapping: true, showScopes: false, scopeMode: 'waveform', adaptive: false, loop: false })
  const modes = useEditModes.getState()
  modes.setSkimming(false)
  modes.setDropMode('insert')
  useAudioPrefs.getState().set({ scrub: true, recordOffsetMs: 0 })
  setAutosaveEnabled(true)
  setFreezeDurationPref(DEFAULT_FREEZE_DURATION)
  await api.appSettings.reset().catch(() => undefined)
}
