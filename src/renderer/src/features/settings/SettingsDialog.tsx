/**
 * Settings (⌘, or the toolbar gear): app preferences in pages. Every control
 * edits a real preference that the app reads (see appPrefs.ts for where each
 * one takes effect); they persist in localStorage. The Shortcuts page is the
 * shortcut editor (⌘/ opens it directly).
 */
import { Bot, Download, FolderOpen, Gauge, HardDrive, Keyboard, RotateCcw, Scissors, Settings as SettingsIcon, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { create } from 'zustand'
import type { CacheCategory, CacheCategoryStat } from '@shared/ipc'
import { BUILT_IN_EXPORT_PRESETS } from '@shared/exportPresets'
import { SETTINGS_DIALOG_EVENT, SHORTCUTS_DIALOG_EVENT } from '../../app/commands'
import { api, isDesktop } from '../../platform/api'
import { setAutosaveEnabled, useSession } from '../../state/session'
import { toast, useUi } from '../../state/ui'
import { usePreviewSettings, type PreviewQuality } from '../preview/previewSettings'
import { freezeDurationPref, setFreezeDurationPref } from '../timeline/freezePref'
import { BrandKitPage, DefaultTextStyleRow } from '../brand/BrandKit'
import { Palette } from 'lucide-react'
import { MAX_FREEZE_DURATION } from '@core/timeline/freezeFrame'
import { refreshStatus, useAi } from '../ai/aiActions'
import { useExportPresets } from '../export/presetStore'
import { ShortcutsEditor } from './ShortcutsDialog'
import { DEFAULT_PREFS, usePrefs, type AutoProxyMinSize } from './appPrefs'
import { NEW_PROJECT_ASPECTS, NEW_PROJECT_FPS, TIMELINE_ZOOMS, UI_SCALES, type NewProjectAspect, type NewProjectFps } from './prefsModel'
import type { TrackDensity } from './prefsModel'
import type { ProjectsLocation } from '@shared/projectTools'
import { clearCacheCategories, formatBytes } from './cacheActions'
import { resetAllPreferences } from './resetAll'
import { exportPresets, importPresets } from '../templates/templateFiles'
import { PROXY_RESOLUTIONS, type ProxyResolution, type ReduceMotionPref, type ThemePref } from './prefsModel'
import { CAPTION_STYLE_PRESETS } from '@core/text/words'
import { useTextStyles } from '../text/textStyles'
import type { AppSettingsState } from '@shared/appSettings'
import './settings.css'

export type SettingsPage = 'general' | 'editing' | 'playback' | 'export' | 'shortcuts' | 'storage' | 'ai' | 'brand'

const PAGES: { id: SettingsPage; label: string; icon: React.ReactNode }[] = [
  { id: 'general', label: 'General', icon: <SettingsIcon size={14} /> },
  { id: 'editing', label: 'Editing', icon: <Scissors size={14} /> },
  { id: 'playback', label: 'Playback & proxies', icon: <Gauge size={14} /> },
  { id: 'export', label: 'Export', icon: <Download size={14} /> },
  { id: 'shortcuts', label: 'Shortcuts', icon: <Keyboard size={14} /> },
  { id: 'storage', label: 'Storage & cache', icon: <HardDrive size={14} /> },
  { id: 'ai', label: 'AI models', icon: <Bot size={14} /> },
  { id: 'brand', label: 'Brand kit', icon: <Palette size={14} /> }
]

export const useSettingsDialog = create<{ open: boolean; page: SettingsPage }>()(() => ({ open: false, page: 'general' }))

export function openSettings(page: SettingsPage = 'general'): void {
  useSettingsDialog.setState({ open: true, page })
}

export function closeSettings(): void {
  useSettingsDialog.setState({ open: false })
}

export function SettingsDialog() {
  const open = useSettingsDialog((s) => s.open)
  const page = useSettingsDialog((s) => s.page)
  useEffect(() => {
    const general = () => openSettings('general')
    const shortcuts = () => openSettings('shortcuts')
    window.addEventListener(SETTINGS_DIALOG_EVENT, general)
    window.addEventListener(SHORTCUTS_DIALOG_EVENT, shortcuts)
    return () => {
      window.removeEventListener(SETTINGS_DIALOG_EVENT, general)
      window.removeEventListener(SHORTCUTS_DIALOG_EVENT, shortcuts)
    }
  }, [])
  const close = useCallback(() => closeSettings(), [])
  if (!open) return null
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div
        className="modal settings"
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        data-testid="settings-dialog"
        onKeyDown={(e) => {
          // Keys typed here never reach the editor's shortcuts.
          e.stopPropagation()
          if (e.key === 'Escape' && page !== 'shortcuts') {
            e.preventDefault()
            close()
          }
        }}
      >
        <header className="modal__header">
          <SettingsIcon size={16} />
          <h2>Settings</h2>
          <button type="button" className="icon-btn" aria-label="Close settings" onClick={close}>
            <X size={16} />
          </button>
        </header>
        <div className="settings__layout">
          <nav className="settings__nav" role="tablist" aria-orientation="vertical" aria-label="Settings pages">
            {PAGES.map((p) => (
              <button
                key={p.id}
                type="button"
                role="tab"
                aria-selected={page === p.id}
                className={page === p.id ? 'is-active' : ''}
                data-testid={`settings-tab-${p.id}`}
                onClick={() => useSettingsDialog.setState({ page: p.id })}
              >
                {p.icon}
                {p.label}
              </button>
            ))}
          </nav>
          <div className="settings__page" role="tabpanel" data-page={page}>
            {page === 'general' && <GeneralPage />}
            {page === 'editing' && <EditingPage />}
            {page === 'playback' && <PlaybackPage />}
            {page === 'export' && <ExportPage />}
            {page === 'shortcuts' && <ShortcutsEditor onClose={close} />}
            {page === 'storage' && <StoragePage />}
            {page === 'ai' && <AiPage />}
            {page === 'brand' && <BrandKitPage />}
          </div>
        </div>
      </div>
    </div>
  )
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="settings-row">
      <div className="settings-row__text">
        <span className="settings-row__label">{label}</span>
        {hint && <span className="settings-row__hint">{hint}</span>}
      </div>
      <div className="settings-row__control">{children}</div>
    </div>
  )
}

/** Number input in seconds that commits valid values on blur / Enter. */
function SecondsField({ value, min, max, step, onChange, testId, label }: { value: number; min: number; max: number; step: number; onChange(v: number): void; testId: string; label: string }) {
  const [text, setText] = useState(String(value))
  useEffect(() => setText(String(value)), [value])
  const commit = () => {
    const n = Number(text)
    if (text.trim() !== '' && Number.isFinite(n)) {
      const v = Math.min(max, Math.max(min, n))
      onChange(v)
      setText(String(v))
    } else setText(String(value))
  }
  return (
    <span className="settings-seconds">
      <input type="number" min={min} max={max} step={step} value={text} aria-label={label} data-testid={testId} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
      <em>s</em>
    </span>
  )
}

const round1 = (us: number) => Math.round(us / 1e5) / 10

function GeneralPage() {
  const autosave = useSession((s) => s.autosaveEnabled)
  const interval = usePrefs((s) => s.autosaveIntervalSec)
  const set = usePrefs((s) => s.set)
  const p = usePrefs()
  const [folder, setFolder] = useState<string | null>(null)
  const [loc, setLoc] = useState<ProjectsLocation | null>(null)
  useEffect(() => {
    void api.project.folders().then((r) => r.ok && setFolder(r.value.projects))
    void api.projectTools.location().then((r) => r.ok && setLoc(r.value))
  }, [])
  const changed = (r: { ok: true; value: ProjectsLocation | null } | { ok: false; error: string }) => {
    if (!r.ok) return toast(r.error, 'error')
    if (!r.value) return
    setLoc(r.value)
    setFolder(r.value.projectsDir)
    toast(`New projects will be saved in ${r.value.projectsDir}`, 'success')
  }
  return (
    <>
      <h3>General</h3>
      <Row label="Auto-save" hint="Save the project file automatically while you edit. Unsaved work is also kept for crash recovery either way.">
        <input type="checkbox" checked={autosave} onChange={(e) => setAutosaveEnabled(e.target.checked)} data-testid="pref-autosave" aria-label="Auto-save" />
      </Row>
      <Row label="Auto-save every" hint="How often changes are written to the project file.">
        <select value={interval} disabled={!autosave} onChange={(e) => set({ autosaveIntervalSec: Number(e.target.value) })} data-testid="pref-autosave-interval" aria-label="Auto-save interval">
          {[10, 15, 30, 60, 120, 300, 600].map((s) => (
            <option key={s} value={s}>
              {s < 60 ? `${s} seconds` : `${s / 60} minute${s > 60 ? 's' : ''}`}
            </option>
          ))}
        </select>
      </Row>
      <Row
        label="Projects folder"
        hint={loc?.unavailable ? 'The chosen folder is not available (drive ejected?), so the default is used until it is back.' : 'New projects are saved here and the Home screen lists them. Projects opened from elsewhere stay where they are.'}
      >
        <span className="settings-path mono" title={folder ?? ''} data-testid="pref-projects-folder">
          {folder ?? (isDesktop ? '…' : 'Desktop app only')}
        </span>
        <button type="button" className="btn btn--small" disabled={!folder} onClick={() => void api.project.revealFolder().then((r) => !r.ok && toast(r.error, 'error'))}>
          <FolderOpen size={12} /> Show
        </button>
        <button type="button" className="btn btn--small" disabled={!isDesktop} data-testid="pref-projects-folder-change" onClick={() => void api.projectTools.chooseLocation().then(changed)}>
          Change…
        </button>
        {loc?.custom && (
          <button type="button" className="btn btn--small" data-testid="pref-projects-folder-reset" onClick={() => void api.projectTools.resetLocation().then(changed)}>
            Default
          </button>
        )}
      </Row>
      <Row label="Copy imported media into the project" hint="Imported files are copied to the projects folder (Media/<project>), so the project keeps working when a card or drive is removed. Uses disk space.">
        <input type="checkbox" checked={p.copyMediaOnImport} onChange={(e) => p.set({ copyMediaOnImport: e.target.checked })} data-testid="pref-copy-media" aria-label="Copy imported media into the project" />
      </Row>
      <Row label="New projects" hint="Canvas and frame rate of a new project. “Match first clip” takes them from the first video or photo you add.">
        <select value={p.newProjectAspect} onChange={(e) => p.set({ newProjectAspect: e.target.value as NewProjectAspect })} data-testid="pref-new-aspect" aria-label="New project canvas">
          {NEW_PROJECT_ASPECTS.map((a) => (
            <option key={a} value={a}>
              {a === 'auto' ? 'Match first clip' : a}
            </option>
          ))}
        </select>
        <select
          value={String(p.newProjectFps)}
          onChange={(e) => p.set({ newProjectFps: (e.target.value === 'match' ? 'match' : Number(e.target.value)) as NewProjectFps })}
          data-testid="pref-new-fps"
          aria-label="New project frame rate"
        >
          {NEW_PROJECT_FPS.map((f) => (
            <option key={String(f)} value={String(f)}>
              {f === 'match' ? 'Frame rate of first video' : `${f} fps`}
            </option>
          ))}
        </select>
      </Row>
      <Row label="Version history" hint="Earlier versions kept per project (File › Versions…). One is kept when you save and every few minutes while you edit.">
        <select value={p.versionsKeep} onChange={(e) => p.set({ versionsKeep: Number(e.target.value) })} data-testid="pref-versions-keep" aria-label="Versions kept">
          {[5, 10, 20, 50, 100].map((n) => (
            <option key={n} value={n}>
              Keep {n}
            </option>
          ))}
        </select>
        <select value={p.versionsIntervalMin} onChange={(e) => p.set({ versionsIntervalMin: Number(e.target.value) })} aria-label="Minutes between versions">
          {[1, 2, 5, 10, 15, 30, 60].map((n) => (
            <option key={n} value={n}>
              every {n} min
            </option>
          ))}
        </select>
      </Row>
      <Row label="Interface size" hint="Scales the whole window (View › Larger / Smaller Interface).">
        <select value={p.uiScale} onChange={(e) => p.set({ uiScale: Number(e.target.value) })} data-testid="pref-ui-scale" aria-label="Interface size">
          {UI_SCALES.map((s) => (
            <option key={s} value={s}>
              {Math.round(s * 100)}%
            </option>
          ))}
        </select>
      </Row>
      <h4>Appearance and accessibility</h4>
      <Row label="Theme" hint="Light, dark, or follow the system appearance.">
        <select value={p.theme} onChange={(e) => p.set({ theme: e.target.value as ThemePref })} data-testid="pref-theme" aria-label="Theme">
          <option value="dark">Dark</option>
          <option value="light">Light</option>
          <option value="system">Match system</option>
        </select>
      </Row>
      <Row label="Reduce motion" hint="Stops interface animations; effect, transition and template cards only play when clicked.">
        <select value={p.reduceMotion} onChange={(e) => p.set({ reduceMotion: e.target.value as ReduceMotionPref })} data-testid="pref-reduce-motion" aria-label="Reduce motion">
          <option value="system">Match system</option>
          <option value="on">On</option>
          <option value="off">Off</option>
        </select>
      </Row>
      <Row label="High contrast" hint="Brighter text and lines, and a dashed outline on selected clips.">
        <input type="checkbox" checked={p.highContrast} onChange={(e) => p.set({ highContrast: e.target.checked })} data-testid="pref-high-contrast" aria-label="High contrast" />
      </Row>
      <ResetAllRow />
    </>
  )
}

/** PR-014: one button resets every preference (asks once more first). */
function ResetAllRow() {
  const [confirming, setConfirming] = useState(false)
  return (
    <Row label="Reset all settings" hint="Every preference, keyboard shortcut, panel layout and preview option goes back to its default. Projects, saved presets, templates and favourites are kept.">
      {confirming ? (
        <>
          <button type="button" className="btn btn--small" onClick={() => setConfirming(false)}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn--small btn--primary"
            data-testid="pref-reset-confirm"
            onClick={() => {
              setConfirming(false)
              void resetAllPreferences().then(() => toast('All settings restored to their defaults', 'success'))
            }}
          >
            <RotateCcw size={12} /> Reset everything
          </button>
        </>
      ) : (
        <button type="button" className="btn btn--small" data-testid="pref-reset" onClick={() => setConfirming(true)}>
          <RotateCcw size={12} /> Reset…
        </button>
      )}
    </Row>
  )
}

/** PR-022: the default caption style (built-in animated presets, your saved text styles, or plain). */
function CaptionStyleSelect() {
  const value = usePrefs((s) => s.defaultCaptionStyle)
  const saved = useTextStyles((s) => s.styles)
  useEffect(() => void useTextStyles.getState().load(), [])
  return (
    <select value={value} onChange={(e) => usePrefs.getState().set({ defaultCaptionStyle: e.target.value })} data-testid="pref-caption-style" aria-label="Default caption style">
      {CAPTION_STYLE_PRESETS.map((c) => (
        <option key={c.id} value={c.id}>
          {c.label}{c.wordStyle.animation === 'none' ? '' : ' (animated)'}
        </option>
      ))}
      {saved.map((x) => (
        <option key={x.id} value={`user:${x.id}`}>
          {x.name} (mine)
        </option>
      ))}
      <option value="plain">Plain subtitles</option>
    </select>
  )
}

function EditingPage() {
  const p = usePrefs()
  const [freeze, setFreeze] = useState(() => round1(freezeDurationPref()))
  return (
    <>
      <h3>Editing</h3>
      <Row label="Photo length" hint="Length of new photo and sticker clips.">
        <SecondsField label="Photo length" testId="pref-photo-duration" value={round1(p.photoDurationUs)} min={0.1} max={600} step={0.5} onChange={(v) => p.set({ photoDurationUs: Math.round(v * 1e6) })} />
      </Row>
      <Row label="Text length" hint="Length of new text clips added from the Text tab.">
        <SecondsField label="Text length" testId="pref-text-duration" value={round1(p.textDurationUs)} min={0.1} max={600} step={0.5} onChange={(v) => p.set({ textDurationUs: Math.round(v * 1e6) })} />
      </Row>
      <Row label="Default text style" hint="Style of new “Default text” clips. Select a text clip and use Set as default in its Text section.">
        <DefaultTextStyleRow />
      </Row>
      <Row label="Caption style" hint="Style of new auto captions and imported subtitle files.">
        <CaptionStyleSelect />
      </Row>
      <Row label="Transition length" hint="Starting length in the Transitions tab.">
        <SecondsField label="Transition length" testId="pref-transition-duration" value={round1(p.transitionDurationUs)} min={0.2} max={3} step={0.1} onChange={(v) => p.set({ transitionDurationUs: Math.round(v * 1e6) })} />
      </Row>
      <Row label="Freeze frame length" hint="Length of new freeze frames.">
        <SecondsField
          label="Freeze frame length"
          testId="pref-freeze-duration"
          value={freeze}
          min={0.1}
          max={MAX_FREEZE_DURATION / 1e6}
          step={0.5}
          onChange={(v) => {
            setFreezeDurationPref(Math.round(v * 1e6))
            setFreeze(round1(freezeDurationPref()))
          }}
        />
      </Row>
      <Row label="Snapping on at start" hint="Timeline snapping when CreatorLand opens (toggle any time with the magnet or its shortcut).">
        <input type="checkbox" checked={p.snappingDefault} onChange={(e) => p.set({ snappingDefault: e.target.checked })} data-testid="pref-snapping" aria-label="Snapping on at start" />
      </Row>
      <Row label="Find beats in music" hint="Detect the beats of music as soon as it's on the timeline, so clips snap to them and cuts can be synced to the beat.">
        <input type="checkbox" checked={p.autoBeats} onChange={(e) => p.set({ autoBeats: e.target.checked })} data-testid="pref-auto-beats" aria-label="Find beats in music automatically" />
      </Row>
      <Row label="Ripple editing on at start" hint="Deleting or trimming closes the gap on that track.">
        <input type="checkbox" checked={p.rippleDefault} onChange={(e) => p.set({ rippleDefault: e.target.checked })} data-testid="pref-ripple" aria-label="Ripple editing on at start" />
      </Row>
      <h4>Timeline</h4>
      <Row label="Follow the playhead" hint="Scroll the timeline to keep the playhead in view during playback.">
        <input type="checkbox" checked={p.timelineFollowPlayhead} onChange={(e) => p.set({ timelineFollowPlayhead: e.target.checked })} data-testid="pref-follow-playhead" aria-label="Follow the playhead" />
      </Row>
      <Row label="Zoom when a project opens" hint="Fit shows the whole project.">
        <select value={p.timelineDefaultZoom} onChange={(e) => p.set({ timelineDefaultZoom: Number(e.target.value) })} data-testid="pref-default-zoom" aria-label="Timeline zoom when a project opens">
          {TIMELINE_ZOOMS.map((z) => (
            <option key={z} value={z}>
              {z === -1 ? 'Keep current zoom' : z === 0 ? 'Fit project' : `${z} px per second`}
            </option>
          ))}
        </select>
      </Row>
      <Row label="Thumbnails on clips" hint="Off draws plain coloured clips (faster on long timelines).">
        <input type="checkbox" checked={p.timelineThumbnails} onChange={(e) => p.set({ timelineThumbnails: e.target.checked })} data-testid="pref-thumbnails" aria-label="Thumbnails on clips" />
      </Row>
      <Row label="Waveforms on audio clips">
        <input type="checkbox" checked={p.timelineWaveforms} onChange={(e) => p.set({ timelineWaveforms: e.target.checked })} data-testid="pref-waveforms" aria-label="Waveforms on audio clips" />
      </Row>
      <Row label="Track height" hint="Taller tracks show bigger thumbnails and waveforms.">
        <select value={p.trackDensity ?? 'normal'} onChange={(e) => p.set({ trackDensity: e.target.value as TrackDensity })} data-testid="pref-track-density" aria-label="Track height">
          <option value="compact">Compact</option>
          <option value="normal">Normal</option>
          <option value="large">Large</option>
        </select>
      </Row>
    </>
  )
}

function PlaybackPage() {
  const quality = usePreviewSettings((s) => s.quality)
  const adaptive = usePreviewSettings((s) => s.adaptive)
  const useProxies = useUi((s) => s.useProxies)
  const p = usePrefs()
  return (
    <>
      <h3>Playback & proxies</h3>
      <Row label="Preview quality" hint="Lower quality renders the preview at a fraction of full resolution for smoother playback. Export is always full quality.">
        <select value={quality} onChange={(e) => usePreviewSettings.getState().set({ quality: Number(e.target.value) as PreviewQuality })} data-testid="pref-preview-quality" aria-label="Preview quality">
          <option value={1}>Full</option>
          <option value={0.5}>Half</option>
          <option value={0.25}>Quarter</option>
        </select>
      </Row>
      <Row label="Adaptive preview" hint="While playing, lower the preview quality automatically when frames are dropped, and go back to your setting when paused.">
        <input type="checkbox" checked={adaptive} onChange={(e) => usePreviewSettings.getState().set({ adaptive: e.target.checked })} data-testid="pref-adaptive-preview" aria-label="Adaptive preview" />
      </Row>
      <Row label="Use proxies in preview" hint="Play low-resolution proxies when they exist. Export always uses the originals.">
        <input type="checkbox" checked={useProxies} onChange={(e) => useUi.getState().setUseProxies(e.target.checked)} data-testid="pref-use-proxies" aria-label="Use proxies in preview" />
      </Row>
      <h4>Navigation</h4>
      <Row label="⇧← / ⇧→ step" hint="How far Shift + arrow moves the playhead.">
        <input
          type="number"
          className="settings-step"
          min={p.shiftStepUnit === 'frames' ? 1 : 0.1}
          max={p.shiftStepUnit === 'frames' ? 600 : 60}
          step={p.shiftStepUnit === 'frames' ? 1 : 0.5}
          value={p.shiftStepAmount}
          onChange={(e) => e.target.value !== '' && Number.isFinite(Number(e.target.value)) && p.set({ shiftStepAmount: Number(e.target.value) })}
          data-testid="pref-shift-step"
          aria-label="Shift step amount"
        />
        <select value={p.shiftStepUnit} onChange={(e) => p.set({ shiftStepUnit: e.target.value as 'frames' | 'seconds', shiftStepAmount: e.target.value === 'frames' ? 5 : 1 })} data-testid="pref-shift-step-unit" aria-label="Shift step unit">
          <option value="frames">frames</option>
          <option value="seconds">seconds</option>
        </select>
      </Row>
      <Row label="Return to start when stopped" hint="Pressing Space to stop puts the playhead back where playback began.">
        <input type="checkbox" checked={p.stopReturnsToStart} onChange={(e) => p.set({ stopReturnsToStart: e.target.checked })} data-testid="pref-stop-returns" aria-label="Return to start when stopped" />
      </Row>
      <HardwareDecodingRow />
      <h4>Proxies</h4>
      <Row label="Proxy size" hint="Height of new proxies (never larger than the original). Existing proxies are kept.">
        <select value={p.proxyResolution} onChange={(e) => p.set({ proxyResolution: Number(e.target.value) as ProxyResolution })} data-testid="pref-proxy-resolution" aria-label="Proxy size">
          {PROXY_RESOLUTIONS.map((r) => (
            <option key={r} value={r}>
              {r}p
            </option>
          ))}
        </select>
      </Row>
      <ProxyFolderRow />
      <h4>Automatic proxies</h4>
      <Row label="Create proxies on import" hint="Queue a proxy for heavy video as soon as it is imported.">
        <input type="checkbox" checked={p.autoProxy} onChange={(e) => p.set({ autoProxy: e.target.checked })} data-testid="pref-auto-proxy" aria-label="Create proxies on import" />
      </Row>
      <Row label="For video larger than">
        <select value={p.autoProxyMinSize} disabled={!p.autoProxy} onChange={(e) => p.set({ autoProxyMinSize: Number(e.target.value) as AutoProxyMinSize })} data-testid="pref-auto-proxy-size" aria-label="Proxy video larger than">
          <option value={720}>720p</option>
          <option value={1080}>1080p</option>
          <option value={1440}>1440p</option>
          <option value={2160}>4K (2160p)</option>
        </select>
      </Row>
      <Row label="Always for HEVC (H.265)">
        <input type="checkbox" checked={p.autoProxyHevc} disabled={!p.autoProxy} onChange={(e) => p.set({ autoProxyHevc: e.target.checked })} data-testid="pref-auto-proxy-hevc" aria-label="Always proxy HEVC" />
      </Row>
      <Row label="Always for ProRes and other intermediate codecs">
        <input type="checkbox" checked={p.autoProxyProres} disabled={!p.autoProxy} onChange={(e) => p.set({ autoProxyProres: e.target.checked })} data-testid="pref-auto-proxy-prores" aria-label="Always proxy ProRes" />
      </Row>
      <Row label="Intra-frame proxies" hint="Every proxy frame is a key frame: scrubbing and multi-camera angles seek instantly, files are about 3× larger. Multi-camera angles always get them.">
        <input type="checkbox" checked={p.proxyIntra} onChange={(e) => p.set({ proxyIntra: e.target.checked })} data-testid="pref-proxy-intra" aria-label="Intra-frame proxies" />
      </Row>
    </>
  )
}

function useAppSettings(): [AppSettingsState | null, (s: AppSettingsState | null) => void] {
  const [s, set] = useState<AppSettingsState | null>(null)
  useEffect(() => void api.appSettings.get().then(set), [])
  return [s, (n) => n && set(n)]
}

/** PR-005: hardware video decoding (a launch switch, so a relaunch applies it). */
function HardwareDecodingRow() {
  const [s, set] = useAppSettings()
  const pending = !!s && s.hardwareDecoding !== s.hardwareDecodingActive
  return (
    <Row label="Hardware video decoding" hint={pending ? 'Takes effect after CreatorLand restarts.' : 'Decode video on the graphics chip. Turn off if playback shows glitches; video then decodes in software.'}>
      <input
        type="checkbox"
        checked={s?.hardwareDecoding ?? true}
        disabled={!s || !isDesktop}
        onChange={(e) => {
          const on = e.target.checked
          if (s) set({ ...s, hardwareDecoding: on }) // optimistic: the box follows the click at once
          void api.appSettings.setHardwareDecoding(on).then(set)
        }}
        data-testid="pref-hw-decode"
        aria-label="Hardware video decoding"
      />
      {pending && (
        <button type="button" className="btn btn--small" data-testid="pref-relaunch" onClick={() => void api.appSettings.relaunch()}>
          Restart now
        </button>
      )}
    </Row>
  )
}

/** PF-003: where new proxies are written. */
function ProxyFolderRow() {
  const [s, set] = useAppSettings()
  return (
    <Row label="Proxy folder" hint={s?.proxyFolderUnavailable ? 'The chosen folder is not available, so the app cache is used until it is back.' : 'New proxies are written here. The app cache is the default; Storage & cache clears only proxies in the cache.'}>
      <span className="settings-path mono" title={s?.proxyFolder ?? ''} data-testid="pref-proxy-folder">
        {s ? (s.proxyFolderCustom ? s.proxyFolder : 'App cache') : '…'}
      </span>
      <button
        type="button"
        className="btn btn--small"
        disabled={!isDesktop}
        data-testid="pref-proxy-folder-change"
        onClick={() =>
          void api.appSettings
            .chooseProxyFolder()
            .then((n) => {
              set(n)
              if (n) toast(`New proxies will be saved in ${n.proxyFolder}`, 'success')
            })
            .catch((e: unknown) => toast(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e), 'error'))
        }
      >
        Change…
      </button>
      {s?.proxyFolderCustom && (
        <button type="button" className="btn btn--small" data-testid="pref-proxy-folder-reset" onClick={() => void api.appSettings.resetProxyFolder().then(set)}>
          Default
        </button>
      )}
    </Row>
  )
}

function ExportPage() {
  const def = usePrefs((s) => s.exportDefaultPreset)
  const hwEncode = usePrefs((s) => s.hardwareEncoding)
  const set = usePrefs((s) => s.set)
  const user = useExportPresets((s) => s.user)
  const remove = useExportPresets((s) => s.remove)
  const all = [...BUILT_IN_EXPORT_PRESETS, ...user]
  const value = def === 'last' || all.some((x) => x.id === def) ? def : 'last'
  return (
    <>
      <h3>Export</h3>
      <Row label="Export dialog starts with" hint="The preset the export dialog applies when it opens.">
        <select value={value} onChange={(e) => set({ exportDefaultPreset: e.target.value })} data-testid="pref-export-default" aria-label="Default export preset">
          <option value="last">Settings of the last export</option>
          {all.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </Row>
      <Row label="Hardware encoding" hint="Encode with the Mac's media engine (VideoToolbox) when available: much faster, slightly larger files. The export dialog's checkbox is the same setting.">
        <input type="checkbox" checked={hwEncode} onChange={(e) => set({ hardwareEncoding: e.target.checked })} data-testid="pref-hw-encode" aria-label="Hardware encoding" />
      </Row>
      <Row label="Share presets" hint="Save your text templates, text and caption styles, colour presets and export presets to one file, or add the ones from a file (another Mac, a friend).">
        <button type="button" className="btn btn--small" data-testid="presets-export" onClick={() => void exportPresets()}>
          Export…
        </button>
        <button type="button" className="btn btn--small" data-testid="presets-import" onClick={() => void importPresets()}>
          Import…
        </button>
      </Row>
      <h4>Your presets</h4>
      {user.length === 0 ? (
        <p className="settings-empty">Save presets from the export dialog (Preset ▸ Save current settings…).</p>
      ) : (
        <ul className="settings-list" data-testid="pref-user-presets">
          {user.map((x) => (
            <li key={x.id}>
              <span>{x.name}</span>
              <button
                type="button"
                className="icon-btn"
                aria-label={`Delete preset ${x.name}`}
                data-tooltip="Delete preset"
                onClick={() => {
                  remove(x.id)
                  if (def === x.id) set({ exportDefaultPreset: DEFAULT_PREFS.exportDefaultPreset })
                }}
              >
                <Trash2 size={13} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

function StoragePage() {
  const [stats, setStats] = useState<CacheCategoryStat[] | null>(null)
  const [busy, setBusy] = useState(false)
  const refresh = useCallback(() => void api.media.cacheStats().then(setStats), [])
  useEffect(refresh, [refresh])
  const total = stats?.reduce((a, s) => a + s.bytes, 0) ?? 0
  const clear = async (ids: CacheCategory[]) => {
    setBusy(true)
    try {
      const r = await clearCacheCategories(ids)
      if (!r.ok) return toast(r.error, 'error')
      for (const s of r.value.skipped) toast(`${stats?.find((x) => x.id === s.id)?.label ?? s.id} not cleared: ${s.reason}`, 'error')
      toast(`Freed ${formatBytes(r.value.freed)}`, 'success')
    } finally {
      setBusy(false)
      refresh()
    }
  }
  return (
    <>
      <h3>Storage & cache</h3>
      <p className="settings-empty">Files CreatorLand generates and can make again. Clearing never touches your media, projects, recordings or AI models; what the open project still needs is made again in the background.</p>
      {!isDesktop ? (
        <p className="settings-empty">Desktop app only.</p>
      ) : !stats ? (
        <p className="settings-empty">Measuring…</p>
      ) : (
        <>
          <ul className="settings-cache" data-testid="cache-list">
            {stats.map((s) => (
              <li key={s.id} data-cache={s.id}>
                <div className="settings-row__text">
                  <span className="settings-row__label">{s.label}</span>
                  <span className="settings-row__hint">{s.description}</span>
                </div>
                <span className="settings-cache__size mono" data-testid={`cache-size-${s.id}`} data-bytes={s.bytes}>
                  {formatBytes(s.bytes)}
                </span>
                <button type="button" className="btn btn--small" disabled={busy || s.bytes === 0} onClick={() => void clear([s.id])} data-testid={`cache-clear-${s.id}`}>
                  Clear
                </button>
              </li>
            ))}
          </ul>
          <div className="settings-cache__total">
            <span>
              Total <strong className="mono" data-testid="cache-total">{formatBytes(total)}</strong>
            </span>
            <button type="button" className="btn" disabled={busy || total === 0} onClick={() => void clear(stats.map((s) => s.id))} data-testid="cache-clear-all">
              <Trash2 size={13} /> Clear all
            </button>
          </div>
        </>
      )}
    </>
  )
}

function AiPage() {
  const status = useAi((s) => s.status)
  const inEditor = useSession((s) => s.view === 'editor')
  useEffect(() => void refreshStatus(), [])
  const models = status?.models ?? []
  return (
    <>
      <h3>AI models</h3>
      <p className="settings-empty">Optional models that run on this Mac. Download, update or delete them in the AI tab of the library.</p>
      <ul className="settings-list" data-testid="pref-ai-models">
        {models.map((m) => (
          <li key={m.id}>
            <span>
              {m.label} <em className="settings-row__hint">{m.purpose === 'speech' ? 'captions' : m.purpose === 'object' ? 'object cutout' : m.purpose === 'enhance' || m.purpose === 'separate' ? 'voice' : m.purpose === 'translate' ? 'translation' : m.purpose === 'upscale' ? 'upscale' : m.purpose === 'inpaint' ? 'remove object' : m.purpose === 'depth' ? '3D photo' : 'cutout'}</em>
            </span>
            <span className="mono settings-row__hint">{m.installed ? (m.bytesOnDisk ? `Installed · ${formatBytes(m.bytesOnDisk)}` : 'Installed') : `Not installed · ~${m.sizeMb} MB`}</span>
          </li>
        ))}
        {!models.length && <li className="settings-row__hint">{isDesktop ? 'Loading…' : 'Desktop app only.'}</li>}
      </ul>
      <div className="settings-actions">
        <button
          type="button"
          className="btn btn--primary"
          disabled={!inEditor}
          data-tooltip={inEditor ? undefined : 'Open a project first'}
          onClick={() => {
            useUi.getState().setLibraryTab('ai')
            closeSettings()
          }}
          data-testid="pref-open-ai"
        >
          <Bot size={13} /> Manage models
        </button>
        <button type="button" className="btn" disabled={!isDesktop} onClick={() => void api.ai.revealModels()}>
          <FolderOpen size={13} /> Show models folder
        </button>
      </div>
    </>
  )
}
