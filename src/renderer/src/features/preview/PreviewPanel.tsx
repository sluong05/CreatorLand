import { ChevronLeft, ChevronRight, Crosshair, Maximize, Pause, Play, SkipBack } from 'lucide-react'
import { onBundledFontsLoaded } from '../text/bundledFonts'
import { FpsMeter, PreviewRulers, SnapshotButton } from './PlayerExtras'
import { LoopButton } from './LoopButton'
import { playerFrameStats } from './frameStats'
import { previewFit, stepPreviewZoom } from '../../app/timeline3aCommands'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ResolvedFrame } from '@core/composition/resolve'
import { ASPECT_MENU, applyAspect } from '@core/composition/canvasSize'
import { CANVAS_SIZE_FOCUS_EVENT } from '../properties/CanvasSizeFields'
import { ensureDerivedVideos, ensureReversedPreviews } from '../library/mediaJobs'
import { projectDuration } from '@core/model/queries'
import { formatTimecode } from '@core/model/time'
import type { AspectPreset } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { toast, useUi } from '../../state/ui'
import { GO_TO_TIME_EVENT, runCommand } from '../../app/commands'
import { TimecodeField } from '../../ui/TimecodeField'
import { SAFE_ZONES } from '@core/composition/safeZones'
import { IconButton } from '../../ui/IconButton'
import { FrameRenderer } from './render/frameRenderer'
import { effectDiagnostics, getSharedProcessor } from './render/compositor'
import { LayerProcessor } from './render/layerProcessor'
import { transitionBlendStats } from './render/transitionBlender'
import { mixAudioOffline } from '../audio/audioEngine'
import { playback } from './playback'
import { usePreviewSettings, type PreviewQuality, type PreviewZoom } from './previewSettings'
import { AdaptiveQuality, effectiveQuality, type QualityLevel } from './adaptiveQuality'
import { AudioMeter } from './AudioMeter'
import { MixerButton } from '../audio/Mixer'
import { onLutLoaded } from '../effects/lutStore'
import { hoverFrameHook, hoverPreviewAnimating, hoverLoopTime, onHoverPreviewChange, previewProject } from '../effects/hoverPreview'
import { CanvasOverlay } from './CanvasOverlay'
import { openFollowCam } from '../motion/FollowCamDialog'
import { useEditModes, skimTime } from '../timeline/editModes'
import { FULLSCREEN_PREVIEW_EVENT } from '../../app/editCommands'
import { formatCombo, getShortcuts } from '../../platform/shortcuts'
import { compareTargets, withoutColour } from '@core/composition/compare'
import type { Project } from '@core/model/types'
import { ScopesPanel, measurePreview, scopesSummary } from './ScopesPanel'
import { CompareDivider } from './CompareDivider'
import { previewRenderCache, startRenderCacheTracking } from '../renderCache/renderCacheStore'
import { imageCacheStats } from './render/mediaSource'


function useElementSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  return size
}

/** Shared between the render loop and overlays (canvas editing). */
export interface PreviewView {
  /** Canvas CSS px per project px. */
  viewScale: number
  frame: ResolvedFrame | null
}

/** Show the preview stage fullscreen (Esc or the button again exits). */
function toggleFullscreen(el: HTMLElement | null): void {
  if (document.fullscreenElement) {
    void document.exitFullscreen().catch(() => undefined)
    return
  }
  if (!el?.requestFullscreen) return
  el.requestFullscreen().catch((e: unknown) => toast(`Fullscreen preview failed: ${e instanceof Error ? e.message : String(e)}`, 'error'))
}

export function PreviewPanel() {
  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stage = useElementSize(stageRef)
  const project = useEditor((s) => s.project)
  const playhead = useEditor((s) => s.playhead)
  const playing = useEditor((s) => s.playing)
  const { quality, zoom, showSafeAreas, showGrid, snapping, safeZone, showScopes, compare, adaptive, set: setPreview } = usePreviewSettings()
  // PF-005: the level the adaptive controller asks for while playing (1 = the user's setting).
  const [autoLevel, setAutoLevel] = useState<QualityLevel>(1)
  const shownQuality = effectiveQuality(quality, adaptive && playing, autoLevel)
  const useProxies = useUi((s) => s.useProxies)
  const { width: W, height: H, fps, aspectPreset } = project.settings
  const duration = projectDuration(project)

  // Canvas display size: fit into the stage, or a fixed zoom (stage scrolls).
  const pad = 16
  const fitScale = Math.max(0.01, Math.min((stage.width - pad * 2) / W, (stage.height - pad * 2) / H))
  const viewScale = zoom === 'fit' ? fitScale : zoom
  previewFit.scale = fitScale
  const cssW = Math.max(1, Math.floor(W * viewScale))
  const cssH = Math.max(1, Math.floor(H * viewScale))
  const dpr = window.devicePixelRatio || 1
  // Backing store: never more than the project resolution × DPR.
  const renderScale = Math.min(viewScale * dpr, dpr) * shownQuality
  const backW = Math.max(1, Math.round(W * renderScale))
  const backH = Math.max(1, Math.round(H * renderScale))

  const adaptiveRef = useRef(new AdaptiveQuality())
  const autoLevelRef = useRef<QualityLevel>(1)
  const rendererRef = useRef<FrameRenderer | null>(null)
  const dirtyRef = useRef(true)
  const scaleRef = useRef(renderScale)
  scaleRef.current = renderScale

  // Render loop: one rAF loop drives the clock, decoder sync and drawing.
  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d', { alpha: false })
    if (!canvas || !ctx) return
    const renderer = new FrameRenderer({
      purpose: 'preview',
      useProxies: useUi.getState().useProxies,
      onInvalidate: () => (dirtyRef.current = true),
      renderCache: previewRenderCache
    })
    const stopRenderCache = startRenderCacheTracking()
    rendererRef.current = renderer
    const unsub = editorStore.subscribe((s, p) => {
      if (s.project !== p.project || s.playhead !== p.playhead) dirtyRef.current = true
      if (s.project.media !== p.project.media || s.project.clips !== p.project.clips) playback.prefetch(s.project)
      if (s.project.clips !== p.project.clips) ensureReversedPreviews(s.project)
      if (s.project.clips !== p.project.clips || s.project.settings !== p.project.settings) {
        // Debounced: dragging a speed or strength control would otherwise queue a render per step.
        clearTimeout(derivedTimer)
        derivedTimer = setTimeout(() => ensureDerivedVideos(editorStore.getState().project), 500)
      }
    })
    let derivedTimer: ReturnType<typeof setTimeout> | undefined
    ensureDerivedVideos(editorStore.getState().project)
    playback.prefetch(editorStore.getState().project)
    ensureReversedPreviews(editorStore.getState().project)
    const unsubLut = onLutLoaded(() => (dirtyRef.current = true))
    const unsubHover = onHoverPreviewChange(() => (dirtyRef.current = true))
    // Skimming (TL-005): the frame under the timeline pointer, without moving the playhead.
    const unsubSkim = useEditModes.subscribe((m, pm) => {
      if (m.hoverT !== pm.hoverT || m.skimming !== pm.skimming) dirtyRef.current = true
    })
    const unsubCompare = usePreviewSettings.subscribe((s, p) => {
      if (s.compare !== p.compare || s.compareSplit !== p.compareSplit) dirtyRef.current = true
    })
    // Before/after compare (CO-018): the "before" picture is drawn into its own canvas.
    const cmpCanvas = document.createElement('canvas')
    let cmpCache: { base: Project; key: string; project: Project } | null = null
    const beforeProject = (base: Project): Project => {
      const ids = compareTargets(base, editorStore.getState().selection.clipIds)
      const key = ids.join(',')
      if (cmpCache && cmpCache.base === base && cmpCache.key === key) return cmpCache.project
      cmpCache = { base, key, project: withoutColour(base, ids) }
      return cmpCache.project
    }
    let shown: number | null = null
    const unsubFonts = onBundledFontsLoaded(() => (dirtyRef.current = true))
    let raf = 0
    let lastPlayed = 0
    const adaptiveCtl = adaptiveRef.current
    const loop = () => {
      const tick = playback.tick()
      // Adaptive preview: time between played frames vs the timeline's frame budget.
      if (playback.playing && !playback.shuttling && usePreviewSettings.getState().adaptive) {
        const now = performance.now()
        if (lastPlayed) {
          const budget = Math.max(1000 / 60, 1000 / editorStore.getState().project.settings.fps)
          const lvl = adaptiveCtl.frame(now - lastPlayed, budget)
          if (lvl !== autoLevelRef.current) setAutoLevel((autoLevelRef.current = lvl))
        }
        lastPlayed = now
      } else if (lastPlayed) {
        lastPlayed = 0
        adaptiveCtl.reset()
        if (autoLevelRef.current !== 1) setAutoLevel((autoLevelRef.current = 1))
      }
      // Skimming (hover over the timeline) wins; a looping hover preview (transition, animation, template) loops its window while paused.
      const t = skimTime(playback.playing) ?? hoverLoopTime(tick, playback.playing)
      // PF-016: frames drawn / skipped while playing.
      if (playback.playing && !playback.shuttling) playerFrameStats.frame(t, editorStore.getState().project.settings.fps, performance.now())
      else if (playerFrameStats.drawn) playerFrameStats.reset()
      if (dirtyRef.current || playback.playing || hoverPreviewAnimating()) {
        shown = t
        dirtyRef.current = false
        // Hover previews draw a derived project (no undo step, never exported).
        const project = previewProject(editorStore.getState().project)
        // Shuttle (J/L at other rates, reverse) shows exact frames by seeking.
        const playing = playback.playing && !playback.shuttling
        renderer.drawLive(ctx, project, t, scaleRef.current, playing, (f) => hoverFrameHook(f, project, playing))
        const ps = usePreviewSettings.getState()
        if (ps.compare) {
          if (cmpCanvas.width !== canvas.width || cmpCanvas.height !== canvas.height) {
            cmpCanvas.width = canvas.width
            cmpCanvas.height = canvas.height
          }
          const cc = cmpCanvas.getContext('2d', { alpha: false })
          if (cc) {
            renderer.drawLive(cc, beforeProject(project), t, scaleRef.current, playing)
            const sx = Math.round(Math.min(1, Math.max(0, ps.compareSplit)) * canvas.width)
            if (sx > 0) ctx.drawImage(cmpCanvas, 0, 0, sx, canvas.height, 0, 0, sx, canvas.height)
          }
        }
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    // Test/diagnostic hooks (renderer-only; no privileged access).
    const snapshots = new Map<string, Uint8ClampedArray>()
    const hooks = {
      /** PF-004 / PF-005: canvas backing size and the adaptive state. */
      quality: () => ({ backWidth: canvas.width, backHeight: canvas.height, level: autoLevelRef.current, stats: { ...adaptiveCtl.stats } }),
      /** Feed the adaptive controller frame intervals (ms) as if playing (e2e: simulates a slow machine). */
      feedAdaptive: (intervals: number[], budgetMs = 1000 / 30) => {
        for (const ms of intervals) {
          const lvl = adaptiveCtl.frame(ms, budgetMs)
          if (lvl !== autoLevelRef.current) setAutoLevel((autoLevelRef.current = lvl))
        }
        return autoLevelRef.current
      },
      debug: () => ({ ...playback.debug(), videoElements: renderer.pool.size, seeks: { ...renderer.pool.stats }, pool: renderer.pool.describe(), scrub: renderer.scrubStats(), blendedLive: renderer.stats.blendedLive, cacheFrames: renderer.stats.cacheFrames, lastCached: renderer.lastCached, imageCache: imageCacheStats(), processor: getSharedProcessor().kind, gpuError: LayerProcessor.lastError, ...effectDiagnostics() }),
      /** Frame-accurate render of time t (µs) at project resolution; returns RGBA of pixel (x, y). */
      async pixelAt(t: number, x: number, y: number, processor: 'auto' | 'cpu' = 'auto') {
        const p = editorStore.getState().project
        const c = document.createElement('canvas')
        c.width = p.settings.width
        c.height = p.settings.height
        const cx = c.getContext('2d', { willReadFrequently: true })!
        const exact = new FrameRenderer({ purpose: 'export' })
        try {
          await exact.renderExact(cx, p, t, 1, processor)
          return Array.from(cx.getImageData(x, y, 1, 1).data)
        } finally {
          exact.dispose()
        }
      },
      /** RMS of the offline mix over [from, to) µs, per channel. */
      async mixRms(from: number, to: number) {
        const buf = await mixAudioOffline(editorStore.getState().project, from, to)
        return [0, 1].map((c) => {
          const d = buf.getChannelData(c)
          let s = 0
          for (const v of d) s += v * v
          return Math.sqrt(s / Math.max(1, d.length))
        })
      },
      /** Max sample difference between one offline mix of [a, c) and two chunks [a, b) + [b, c) (export renders in chunks). */
      async mixChunkDiff(a: number, b: number, c: number) {
        const p = editorStore.getState().project
        const [whole, x, y] = await Promise.all([mixAudioOffline(p, a, c), mixAudioOffline(p, a, b), mixAudioOffline(p, b, c)])
        let max = 0
        for (let ch = 0; ch < 2; ch++) {
          const w = whole.getChannelData(ch)
          const parts = [x.getChannelData(ch), y.getChannelData(ch)]
          let i = 0
          for (const part of parts) for (const v of part) if (i < w.length) max = Math.max(max, Math.abs(v - w[i++]))
        }
        return max
      },
      /** Live output levels while playing (master L/R, and one track's bus). */
      levels: () => playback.levels(),
      trackLevel: (trackId: string) => playback.trackLevel(trackId),
      /**
       * Store an exact render of time t (via the GPU path, or forced CPU) under
       * `name`, for parity checks with diffSnapshots (effects/filters e2e).
       */
      async snapshot(name: string, t: number, processor: 'auto' | 'cpu' = 'auto') {
        const p = editorStore.getState().project
        const c = document.createElement('canvas')
        c.width = p.settings.width
        c.height = p.settings.height
        const cx = c.getContext('2d', { willReadFrequently: true })!
        const r = new FrameRenderer({ purpose: 'export' })
        try {
          await r.renderExact(cx, p, t, 1, processor)
          snapshots.set(name, cx.getImageData(0, 0, c.width, c.height).data)
          return getSharedProcessor(processor).kind
        } finally {
          r.dispose()
        }
      },
      /** Per-channel |a-b| stats over RGB (0..255): mean, 99th percentile, max. */
      /** Red channel of row y, x0..x1-1, of a stored snapshot. */
      snapshotRow(name: string, y: number, x0: number, x1: number) {
        const d = snapshots.get(name)
        const w = editorStore.getState().project.settings.width
        if (!d) return null
        const out: number[] = []
        for (let x = x0; x < x1; x++) out.push(d[(y * w + x) * 4])
        return out
      },
      /** A stored snapshot as a PNG data URL (visual checks in e2e). */
      snapshotPng(name: string) {
        const d = snapshots.get(name)
        const p = editorStore.getState().project
        if (!d) return null
        const c = document.createElement('canvas')
        c.width = p.settings.width
        c.height = p.settings.height
        c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(d), c.width, c.height), 0, 0)
        return c.toDataURL('image/png')
      },
      diffSnapshots(a: string, b: string) {
        const x = snapshots.get(a)
        const y = snapshots.get(b)
        if (!x || !y || x.length !== y.length) return null
        const hist = new Uint32Array(256)
        let sum = 0
        let n = 0
        for (let i = 0; i < x.length; i++) {
          if ((i & 3) === 3) continue
          const d = Math.abs(x[i] - y[i])
          hist[d]++
          sum += d
          n++
        }
        let acc = 0
        let p99 = 0
        while (p99 < 255 && (acc += hist[p99]) < n * 0.99) p99++
        let max = 255
        while (max > 0 && !hist[max]) max--
        return { mean: sum / n, p99, max }
      },
      /** Latest scopes measurement of the player (CO-014). */
      scopes: () => scopesSummary(measurePreview()),
      /** RGBA of the live player canvas at (x, y) in canvas backing px (compare view checks). */
      livePixel(x: number, y: number) {
        const cx = canvasRef.current?.getContext('2d')
        return cx ? Array.from(cx.getImageData(x, y, 1, 1).data) : null
      },
      /** How many shader-transition blends ran on each path (e2e checks the GPU one is used). */
      blendStats: () => ({ ...transitionBlendStats }),
      /** Timeline time of the frame the player last drew (the skim time while skimming). */
      shownTime: () => shown,
      editor: editorStore
    }
    ;(window as unknown as { __clPreview: typeof hooks }).__clPreview = hooks
    return () => {
      cancelAnimationFrame(raf)
      clearTimeout(derivedTimer)
      unsub()
      unsubLut()
      unsubHover()
      unsubSkim()
      unsubCompare()
      unsubFonts()
      stopRenderCache()
      renderer.dispose()
      rendererRef.current = null
    }
  }, [])

  // Fullscreen preview shortcut (KB-032); Esc leaves fullscreen before anything else sees it.
  useEffect(() => {
    const toggle = () => toggleFullscreen(stageRef.current)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !document.fullscreenElement) return
      e.preventDefault()
      e.stopPropagation()
      void document.exitFullscreen().catch(() => undefined)
    }
    window.addEventListener(FULLSCREEN_PREVIEW_EVENT, toggle)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener(FULLSCREEN_PREVIEW_EVENT, toggle)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [])

  // ⌘ / Ctrl + wheel (or a pinch) zooms the player (KB-033). Native listener so preventDefault works.
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    let acc = 0
    const onWheel = (e: WheelEvent) => {
      if (!e.metaKey && !e.ctrlKey) return
      e.preventDefault()
      acc += e.deltaY
      if (Math.abs(acc) < 40) return
      const ps = usePreviewSettings.getState()
      ps.set({ zoom: stepPreviewZoom(ps.zoom, acc < 0 ? 1 : -1, previewFit.scale) })
      acc = 0
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  useEffect(() => {
    rendererRef.current?.setUseProxies(useProxies)
    dirtyRef.current = true
  }, [useProxies, backW, backH])

  const setAspect = (choice: AspectPreset | 'original') => {
    if (choice === 'custom') {
      // Custom size is typed in the Project panel: show it and focus the width.
      editorStore.getState().clearSelection()
      requestAnimationFrame(() => window.dispatchEvent(new Event(CANVAS_SIZE_FOCUS_EVENT)))
      return
    }
    const r = editorStore.getState().apply(choice === 'original' ? 'Aspect ratio: original' : `Aspect ratio ${choice}`, (p) => applyAspect(p, choice))
    if (!r.ok) toast(r.error, 'error')
  }

  return (
    <section className="panel preview" aria-label="Preview">
      <div className="panel__header">
        <span className="panel__title">Player</span>
        <div className="panel__header-actions">
          <button
            type="button"
            className="btn btn--small preview__follow"
            data-testid="preview-follow-player"
            data-tooltip="Follow a player: click them and the camera follows (e.g. courtside 16:9 to a 9:16 Reel)"
            onClick={() => openFollowCam()}
          >
            <Crosshair size={13} /> Follow player
          </button>
          <button
            type="button"
            className="btn btn--small preview__follow"
            data-testid="preview-follow-ball"
            data-tooltip="Follow the ball: the app finds the tennis ball and the camera follows it (click a player too to keep them in the shot)"
            onClick={() => openFollowCam(undefined, false, 'ball')}
          >
            <Crosshair size={13} /> Follow ball
          </button>
          <select value={aspectPreset} onChange={(e) => setAspect(e.target.value as AspectPreset | 'original')} aria-label="Aspect ratio" data-tooltip="Project aspect ratio" data-testid="aspect-select">
            <option value="original">Original (first clip)</option>
            {ASPECT_MENU.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
            <option value="custom">{aspectPreset === 'custom' ? `Custom ${W}×${H}` : 'Custom…'}</option>
          </select>
          <select
            value={String(quality)}
            onChange={(e) => setPreview({ quality: Number(e.target.value) as PreviewQuality })}
            aria-label="Preview quality"
            data-tooltip="Preview quality (export is always full quality)"
          >
            <option value="1">Full</option>
            <option value="0.5">1/2</option>
            <option value="0.25">1/4</option>
          </select>
          <select
            value={String(zoom)}
            onChange={(e) => setPreview({ zoom: (e.target.value === 'fit' ? 'fit' : Number(e.target.value)) as PreviewZoom })}
            aria-label="Canvas zoom"
            data-tooltip="Canvas zoom"
          >
            <option value="fit">Fit</option>
            <option value="0.25">25%</option>
            <option value="0.5">50%</option>
            <option value="1">100%</option>
            <option value="2">200%</option>
          </select>
          <label className="preview__toggle" data-tooltip="Show title/action safe areas">
            <input type="checkbox" checked={showSafeAreas} onChange={(e) => setPreview({ showSafeAreas: e.target.checked })} />
            Safe
          </label>
          {showSafeAreas && (
            <select value={safeZone} onChange={(e) => setPreview({ safeZone: e.target.value })} aria-label="Safe zone layout" data-testid="safe-zone-select" data-tooltip="Where app interface covers vertical video">
              {SAFE_ZONES.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.label}
                </option>
              ))}
            </select>
          )}
          <label className="preview__toggle" data-tooltip="Show rule-of-thirds grid">
            <input type="checkbox" checked={showGrid} onChange={(e) => setPreview({ showGrid: e.target.checked })} />
            Grid
          </label>
          <label className="preview__toggle" data-tooltip="Snap to canvas centre, edges and other layers while dragging (hold ⌥ or ⌘ to bypass)">
            <input type="checkbox" checked={snapping} onChange={(e) => setPreview({ snapping: e.target.checked })} />
            Snap
          </label>
          <label className="preview__toggle" data-tooltip="Video scopes: waveform, RGB parade, histogram, vectorscope">
            <input type="checkbox" data-testid="toggle-scopes" checked={showScopes} onChange={(e) => setPreview({ showScopes: e.target.checked })} />
            Scopes
          </label>
          <label className="preview__toggle" data-tooltip="Before / after: left of the divider shows the selected clips (or all) without Adjust, colour, LUT and filter">
            <input type="checkbox" data-testid="toggle-compare" checked={compare} onChange={(e) => setPreview({ compare: e.target.checked })} />
            Compare
          </label>
          {adaptive && playing && autoLevel < quality && (
            <span className="preview__auto-quality mono" data-testid="adaptive-badge" data-tooltip="Adaptive preview lowered the quality to keep playback smooth (Settings › Playback)">
              Auto {autoLevel === 0.5 ? '1/2' : '1/4'}
            </span>
          )}
          <span className="preview__res mono">
            {W}×{H} · {fps}fps
          </span>
        </div>
      </div>
      <div className={`preview__stage${zoom === 'fit' ? '' : ' preview__stage--scroll'}`} ref={stageRef} onMouseDown={(e) => e.target === e.currentTarget && editorStore.getState().clearSelection()}>
        <div className="preview__canvas-wrap" style={{ width: cssW, height: cssH }}>
          <canvas ref={canvasRef} className="preview__canvas" width={backW} height={backH} style={{ width: cssW, height: cssH }} data-testid="preview-canvas" role="img" aria-label="Video preview" />
          <CanvasOverlay width={cssW} height={cssH} viewScale={viewScale} />
          {compare && <CompareDivider width={cssW} />}
          <PreviewRulers width={cssW} height={cssH} viewScale={viewScale} />
          <FpsMeter />
        </div>
        <ScopesPanel />
      </div>
      <div className="transport">
        <span className="transport__time mono">
          <TimecodeField
            className="transport__current"
            value={playhead}
            fps={fps}
            label="Playhead"
            testId="player-timecode"
            openEvent={GO_TO_TIME_EVENT}
            onCommit={(t) => {
              const st = editorStore.getState()
              st.setPlaying(false)
              st.setPlayhead(Math.min(t, Math.max(0, duration)))
            }}
          />
          <span className="transport__total"> / {formatTimecode(duration, fps)}</span>
        </span>
        <div className="transport__controls">
          <IconButton icon={<SkipBack size={15} />} label="Go to start" shortcut="Home" onClick={() => runCommand('jumpStart')} />
          <IconButton icon={<ChevronLeft size={16} />} label="Previous frame" shortcut="←" onClick={() => runCommand('frameBack')} />
          <IconButton
            icon={playing ? <Pause size={18} /> : <Play size={18} />}
            label={playing ? 'Pause' : 'Play'}
            shortcut="Space"
            className="transport__play"
            onClick={() => runCommand('playPause')}
            disabled={duration === 0}
          />
          <IconButton icon={<ChevronRight size={16} />} label="Next frame" shortcut="→" onClick={() => runCommand('frameForward')} />
          <LoopButton />
        </div>
        <div className="transport__right">
          <SnapshotButton />
          <AudioMeter />
          <MixerButton />
          <IconButton icon={<Maximize size={14} />} label="Fullscreen preview (Esc exits)" shortcut={getShortcuts().fullscreenPreview[0] ? formatCombo(getShortcuts().fullscreenPreview[0]) : undefined} className="preview__fullscreen" onClick={() => toggleFullscreen(stageRef.current)} />
        </div>
      </div>
    </section>
  )
}
