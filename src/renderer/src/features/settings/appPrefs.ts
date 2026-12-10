/**
 * Application preferences edited in Settings (⌘,). Persisted in localStorage
 * like the other renderer prefs. Prefs that already had their own store keep
 * it (auto-save on/off: state/session.ts, freeze length: timeline/freezePref.ts,
 * preview quality: preview/previewSettings.ts, proxies on/off: state/ui.ts); the
 * Settings dialog edits those stores directly, so every setting has one home.
 *
 * Every value here takes effect: `applyPrefs` pushes them into core defaults
 * and the editor store, and the readers below are used where the value matters.
 */
import { create } from 'zustand'
import { setDefaultImageDuration } from '@core/model/factories'
import { editorStore } from '../../state/editor'
import { api } from '../../platform/api'
import { DEFAULT_PREFS, PREFS_KEY, autoProxyReason as autoProxyFor, sanitizePrefs, type AppPrefs } from './prefsModel'

export { DEFAULT_PREFS, PREFS_KEY, sanitizePrefs, type AppPrefs, type AutoProxyMinSize } from './prefsModel'

function load(): AppPrefs {
  try {
    return sanitizePrefs(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}'))
  } catch {
    return { ...DEFAULT_PREFS }
  }
}

interface PrefsState extends AppPrefs {
  set(patch: Partial<AppPrefs>): void
  reset(): void
}

function pick(s: PrefsState): AppPrefs {
  const out = {} as Record<string, unknown>
  for (const k of Object.keys(DEFAULT_PREFS)) out[k] = (s as unknown as Record<string, unknown>)[k]
  return out as unknown as AppPrefs
}

export const usePrefs = create<PrefsState>()((set, get) => ({
  ...load(),
  set(patch) {
    const next = sanitizePrefs({ ...pick(get()), ...patch })
    set(next)
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(next))
    } catch {
      /* storage unavailable */
    }
    applyCoreDefaults(next)
    if ('snappingDefault' in patch && editorStore.getState().snapping !== next.snappingDefault) editorStore.getState().setSnapping(next.snappingDefault)
    if ('rippleDefault' in patch && editorStore.getState().rippleMode !== next.rippleDefault) editorStore.getState().setRippleMode(next.rippleDefault)
    if ('uiScale' in patch) api.projectTools.setZoom(next.uiScale)
    if ('versionsKeep' in patch || 'versionsIntervalMin' in patch) void api.projectTools.setVersionPolicy({ keep: next.versionsKeep, intervalMin: next.versionsIntervalMin })
  },
  reset() {
    get().set({ ...DEFAULT_PREFS })
  }
}))

export const prefs = (): AppPrefs => pick(usePrefs.getState())

function applyCoreDefaults(p: AppPrefs): void {
  setDefaultImageDuration(p.photoDurationUs)
}

let applied = false
/** Push the saved prefs into the editor once at startup (snapping/ripple defaults, photo length). */
export function applyPrefsAtStartup(): void {
  if (applied) return
  applied = true
  const p = prefs()
  applyCoreDefaults(p)
  editorStore.getState().setSnapping(p.snappingDefault)
  editorStore.getState().setRippleMode(p.rippleDefault)
  api.projectTools.setZoom(p.uiScale)
  void api.projectTools.setVersionPolicy({ keep: p.versionsKeep, intervalMin: p.versionsIntervalMin })
  // PR-011: the snapping / ripple toggles are remembered (the next launch starts the way you left them).
  editorStore.subscribe((s, prev) => {
    const cur = usePrefs.getState()
    if (s.snapping !== prev.snapping && s.snapping !== cur.snappingDefault) cur.set({ snappingDefault: s.snapping })
    if (s.rippleMode !== prev.rippleMode && s.rippleMode !== cur.rippleDefault) cur.set({ rippleDefault: s.rippleMode })
  })
}

/** Milliseconds between automatic project-file saves. */
export function autosaveFileMs(): number {
  return usePrefs.getState().autosaveIntervalSec * 1000
}

/** Why the saved auto-proxy preference wants a proxy for this media, or null. */
export function autoProxyReason(m: Parameters<typeof autoProxyFor>[0]): string | null {
  return autoProxyFor(m, prefs())
}

/** Length of new text clips (Settings > Editing > Text length). */
export function textDurationPref(): number {
  return usePrefs.getState().textDurationUs
}
