/**
 * One clip on the timeline: body, trim handles, label, and its visuals
 * (video thumbnails, image tiles, audio waveform). Memoized: clips that did
 * not change keep their object identity (immer structural sharing), so a drag
 * only re-renders the clips that actually move.
 */
import { openCompoundClip } from '../../app/commands'
import { memo, useEffect, useRef } from 'react'
import { clipGainAt, sourceTimeAt, type AudioSegment } from '@core/composition/resolve'
import type { Micros } from '@core/model/time'
import type { AudioClip, Clip, MediaAsset, VideoClip } from '@core/model/types'
import { api } from '../../platform/api'
import { previewSourcePath } from '@core/model/mediaPaths'
import { usePrefs } from '../settings/appPrefs'
import { displayLevel, peaksForSpan, useThumbnails, useWaveform, type ThumbStrip } from './clipVisuals'
import { toX } from './geometry'
import { ClipKeyframes } from './ClipKeyframes'
import { ClipAudioEnvelope } from './ClipAudioEnvelope'
import { ClipBeats } from './ClipBeats'
import { clipEnvelopeGain } from '@core/audio/envelope'
import { findLoudness, normalizeGain } from '@core/audio/loudness'
import { useTimelineUi } from './timelineUi'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { clipAriaLabel, onClipKeyDown } from './timelineKeyboard'
import { AnimationRamps, ClipBadgeIcons, ClipMarkerFlags } from './ClipDecorations'
import { formatSpeed } from '@core/timeline/retime'

/** Longest clip name kept (longer names are cut). */
export const MAX_CLIP_NAME = 200

/** Rename a clip (one undo step); empty names are ignored. Returns true if the name changed. */
export function renameClip(id: string, name: string): boolean {
  const clean = name.replace(/\s+/g, ' ').trim().slice(0, MAX_CLIP_NAME)
  const c = editorStore.getState().project.clips[id]
  if (!c || !clean || clean === c.name) return false
  const r = editorStore.getState().apply('Rename clip', (p) => {
    const d = p.clips[id]
    if (d) d.name = clean
  })
  if (!r.ok) toast(r.error, 'error')
  return r.ok
}

/** Inline name editor shown on the clip (context menu Rename…, F2). */
function ClipRename({ clip }: { clip: Clip }) {
  const done = () => useTimelineUi.getState().startRename(null)
  return (
    <input
      className="clip__rename"
      data-testid="clip-rename"
      autoFocus
      defaultValue={clip.name}
      aria-label="Clip name"
      onFocus={(e) => e.currentTarget.select()}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
      onBlur={(e) => {
        renameClip(clip.id, e.currentTarget.value)
        done()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') {
          e.currentTarget.value = clip.name
          e.currentTarget.blur()
        }
      }}
    />
  )
}

export type ClipDragKind = 'move' | 'trim-start' | 'trim-end'

export interface ClipViewProps {
  clip: Clip
  media: MediaAsset | undefined
  pps: number
  /** Visible time window of the scroll viewport (for drawing only what is on screen). */
  view0: Micros
  view1: Micros
  height: number
  selected: boolean
  /** This clip is the timeline's keyboard tab stop (PR-016). */
  tabStop?: boolean
  onPointerDown(e: React.PointerEvent, clip: Clip, kind: ClipDragKind): void
  onContextMenu(e: React.MouseEvent, clip: Clip): void
  /** The clip's resolved audio segment (ducking, crossfades) for drawing its waveform; absent = clip envelope only. */
  segment?: AudioSegment | null
}

function VideoThumbs({ clip, media, strip, pps, view0, view1, height }: { clip: VideoClip; media: MediaAsset; strip: ThumbStrip; pps: number; view0: Micros; view1: Micros; height: number }) {
  const aspect = media.width && media.height ? ((media.rotation ?? 0) % 180 ? media.height / media.width : media.width / media.height) : 16 / 9
  const tileW = Math.max(16, Math.round(height * aspect))
  const visL = Math.max(0, toX(view0 - clip.start, pps))
  const visR = Math.min(toX(clip.duration, pps), toX(view1 - clip.start, pps))
  if (visR <= visL || !strip.urls.length) return null
  const tiles = []
  for (let k = Math.floor(visL / tileW); k * tileW < visR; k++) {
    const t = clip.start + Math.round(((k * tileW + tileW / 2) / pps) * 1e6)
    const sec = sourceTimeAt(clip, t, media) / 1e6
    const i = Math.min(strip.urls.length - 1, Math.max(0, Math.round(sec / strip.intervalSec)))
    tiles.push(<div key={k} className="clip__thumb" style={{ left: k * tileW, width: tileW, backgroundImage: `url("${strip.urls[i]}")` }} />)
  }
  return <div className="clip__thumbs">{tiles}</div>
}

function WaveformCanvas({ clip, media, pps, view0, view1, className, height, segment }: { clip: VideoClip | AudioClip; media: MediaAsset; pps: number; view0: Micros; view1: Micros; className: string; height: number; segment?: AudioSegment | null }) {
  const wave = useWaveform(media)
  const ref = useRef<HTMLCanvasElement>(null)
  const t0 = Math.max(clip.start, view0)
  const t1 = Math.min(clip.start + clip.duration, view1)
  const left = toX(t0 - clip.start, pps)
  const width = Math.max(0, Math.round(toX(t1 - t0, pps)))
  // The waveform follows the clip envelope (volume keys × fades × normalization, AU-042).
  const norm = normalizeGain(clip.audio.normalizeLufs, findLoudness(media, clip))
  useEffect(() => {
    const cv = ref.current
    if (!cv || !wave || width <= 0) return
    const dpr = window.devicePixelRatio || 1
    const h = cv.clientHeight || 20
    cv.width = Math.round(width * dpr)
    cv.height = Math.round(h * dpr)
    const ctx = cv.getContext('2d')
    if (!ctx) return
    ctx.scale(dpr, dpr)
    ctx.clearRect(0, 0, width, h)
    const s0 = sourceTimeAt(clip, t0, media) / 1e6
    const s1 = sourceTimeAt(clip, t1, media) / 1e6
    const cols = peaksForSpan(wave, s0, s1, width)
    ctx.fillStyle = 'rgba(255,255,255,0.55)'
    const mid = h / 2
    const usPerPx = (t1 - t0) / width
    for (let x = 0; x < width; x++) {
      const t = t0 + (x + 0.5) * usPerPx
      // With the resolved mix segment: ducking and transition crossfades show too (AU-042).
      const gain = Math.min(50, segment ? clipGainAt(segment, t) : clipEnvelopeGain(clip, t - clip.start) * norm)
      const a = displayLevel(cols[x] * gain) * mid
      ctx.fillRect(x, mid - a, 1, Math.max(1, a * 2))
    }
  }, [wave, width, t0, t1, clip, media, norm, height, segment])
  if (!wave || width <= 0) return null
  return <canvas ref={ref} className={className} style={{ left, width }} />
}

function ClipViewImpl({ clip, media, pps, view0, view1, height, selected, tabStop, onPointerDown, onContextMenu, segment }: ClipViewProps) {
  const left = toX(clip.start, pps)
  const width = Math.max(2, toX(clip.duration, pps))
  const path = media && !media.missing ? previewSourcePath(media) : null
  const isVideo = clip.type === 'video' && !!media?.hasVideo
  // Settings › Editing › Timeline (PR-011): thumbnails / waveforms can be switched off.
  const showThumbs = usePrefs((s) => s.timelineThumbnails)
  const showWaves = usePrefs((s) => s.timelineWaveforms)
  const strip = useThumbnails(showThumbs && isVideo && !media!.missing ? media! : null)
  const hasWave = !!media && !media.missing && media.hasAudio && ((clip.type === 'video' && !clip.audioDetached && !clip.freezeFrame) || clip.type === 'audio')
  const bodyH = height - 6
  const renaming = useTimelineUi((s) => s.renamingClipId === clip.id)
  return (
    <div
      className={`clip clip--${clip.type}${selected ? ' is-selected' : ''}${clip.enabled ? '' : ' is-disabled'}${clip.groupId ? ' is-grouped' : ''}${media?.missing ? ' is-missing' : ''}`}
      style={{ left, width }}
      onPointerDown={(e) => onPointerDown(e, clip, 'move')}
      onContextMenu={(e) => onContextMenu(e, clip)}
      onDoubleClick={clip.type === 'compound' ? () => openCompoundClip(clip.id) : undefined}
      title={clip.type === 'compound' ? 'Compound clip: double-click to edit its contents' : undefined}
      data-clip-id={clip.id}
      data-start={clip.start}
      role="button"
      tabIndex={tabStop ? 0 : -1}
      aria-label={clipAriaLabel(clip)}
      aria-pressed={selected}
      onKeyDown={(e) => onClipKeyDown(e, clip)}
      // Clicks don't take keyboard focus (arrows keep stepping frames after a click).
      onMouseDown={(e) => {
        if (e.target instanceof HTMLInputElement) return
        e.preventDefault()
        // Like a click on plain space: whatever had focus (a field, another clip) loses it.
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      }}
    >
      {clip.type === 'video' && media && strip && (
        <VideoThumbs clip={clip} media={media} strip={strip} pps={pps} view0={view0} view1={view1} height={hasWave ? Math.round(bodyH * 0.62) : bodyH} />
      )}
      {clip.type === 'image' && path && showThumbs && <div className="clip__tiles" style={{ backgroundImage: `url("${api.media.urlFor(path)}")` }} />}
      {hasWave && showWaves && media && (
        <WaveformCanvas clip={clip as VideoClip | AudioClip} media={media} pps={pps} view0={view0} view1={view1} height={height} segment={segment} className={clip.type === 'audio' ? 'clip__wave' : 'clip__wave clip__wave--under'} />
      )}
      <div className="clip__handle clip__handle--start" onPointerDown={(e) => onPointerDown(e, clip, 'trim-start')} />
      {renaming ? <ClipRename clip={clip} /> : <span className="clip__label">{clip.type === 'text' ? clip.text.content || clip.name : clip.name}</span>}
      {'speed' in clip && clip.speed !== 1 && <span className="clip__badge">{formatSpeed(clip.speed)}</span>}
      {'reverse' in clip && clip.reverse && <span className="clip__badge">Reverse</span>}
      {media?.missing && <span className="clip__badge clip__badge--warn">Missing media</span>}
      {clip.type === 'compound' && <span className="clip__badge">Compound</span>}
      <ClipBadgeIcons clip={clip} />
      <AnimationRamps clip={clip} pps={pps} selected={selected} />
      <ClipMarkerFlags clip={clip} pps={pps} />
      {hasWave && <ClipAudioEnvelope clip={clip as VideoClip | AudioClip} pps={pps} view0={view0} view1={view1} under={clip.type === 'video'} />}
      {(clip.type === 'audio' || (clip.type === 'video' && !clip.freezeFrame)) && media && (media.beats || media.beatEdits) && (
        <ClipBeats clip={clip} media={media} pps={pps} view0={view0} view1={view1} selected={selected} />
      )}
      {selected && <ClipKeyframes clip={clip} pps={pps} />}
      <div className="clip__handle clip__handle--end" onPointerDown={(e) => onPointerDown(e, clip, 'trim-end')} />
    </div>
  )
}

export const ClipView = memo(ClipViewImpl)
