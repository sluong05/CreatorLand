/**
 * "Smart cut" tab of the left panel: remove pauses, edit the video by
 * deleting words from its transcript (with filler-word removal), and split a
 * clip at scene changes. Everything works on the selected video/audio clips
 * and runs locally; each change is one undo step.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { AudioWaveform, Clapperboard, FileText, Scissors, X } from 'lucide-react'
import { SILENCE_LIMITS, spansLength } from '@core/audio/silence'
import { CAPTION_LENGTHS } from '@core/ai/captions'
import { formatTimecode } from '@core/model/time'
import type { AudibleClip } from '@core/model/types'
import { useEditor, editorStore } from '../../state/editor'
import { useAi, generateCaptions, refreshStatus } from '../ai/aiActions'
import {
  analyzeSilences,
  applySceneSplits,
  applySilenceCuts,
  audioSourceFor,
  cancelScenes,
  deleteChosenWords,
  detectScenes,
  markFillers,
  pickWord,
  plannedSceneSplits,
  plannedSilenceCuts,
  removeFillers,
  targetClips,
  targetWords,
  useSmartCut
} from './smartCutActions'
import '../ai/ai.css'
import './smartcut.css'

function Section({ icon, title, children, testId }: { icon: React.ReactNode; title: string; children: React.ReactNode; testId: string }) {
  return (
    <section className="ai-section" data-testid={testId}>
      <h3 className="ai-section__title">
        {icon}
        {title}
      </h3>
      {children}
    </section>
  )
}

const EMPTY: AudibleClip[] = []

function useTargets(): AudibleClip[] {
  const project = useEditor((s) => s.project)
  const selection = useEditor((s) => s.selection.clipIds)
  return useMemo(() => {
    const t = targetClips(project, selection)
    return t.length ? t : EMPTY
  }, [project, selection])
}

function SilenceSection({ targets }: { targets: AudibleClip[] }) {
  const project = useEditor((s) => s.project)
  const fps = project.settings.fps
  const silence = useSmartCut((s) => s.silence)
  const levelsReady = useSmartCut((s) => s.levelsReady)
  const analyzing = useSmartCut((s) => s.analyzing)
  const excluded = useSmartCut((s) => s.excluded)
  const allTracks = useSmartCut((s) => s.allTracks)
  const set = useSmartCut((s) => s.set)
  const sources = targets.map((c) => audioSourceFor(project, c)).filter((x) => !!x)
  const analysed = sources.length > 0 && sources.every((s) => levelsReady[s!.media.id])
  // levelsReady is in the deps so the plan appears once the levels arrive.
  const cuts = useMemo(() => (analysed ? plannedSilenceCuts(project, targets, silence) : []), [analysed, project, targets, silence, levelsReady])
  const kept = cuts.filter((c) => !excluded[c.key])
  const total = spansLength(kept.map((c) => c.span))
  const setOpt = (patch: Partial<typeof silence>) => set({ silence: { ...silence, ...patch }, excluded: {} })
  const auto = silence.thresholdDb == null

  return (
    <Section icon={<AudioWaveform size={16} />} title="Remove pauses" testId="smartcut-silence">
      <label className="ai-check">
        <input type="checkbox" checked={auto} data-testid="silence-auto" onChange={(e) => setOpt({ thresholdDb: e.target.checked ? null : -45 })} /> Detect the quiet level automatically
      </label>
      {!auto && (
        <label className="ai-field">
          <span>Silence below {silence.thresholdDb} dB</span>
          <input type="range" min={SILENCE_LIMITS.thresholdDb[0]} max={SILENCE_LIMITS.thresholdDb[1]} step={1} value={silence.thresholdDb ?? -45} data-testid="silence-threshold" onChange={(e) => setOpt({ thresholdDb: Number(e.target.value) })} />
        </label>
      )}
      <label className="ai-field">
        <span>Shortest pause to cut: {(silence.minSilenceUs / 1e6).toFixed(2)} s</span>
        <input type="range" min={0.1} max={3} step={0.05} value={silence.minSilenceUs / 1e6} data-testid="silence-min" onChange={(e) => setOpt({ minSilenceUs: Math.round(Number(e.target.value) * 1e6) })} />
      </label>
      <label className="ai-field">
        <span>Keep around speech: {(silence.paddingUs / 1e6).toFixed(2)} s</span>
        <input type="range" min={0} max={0.5} step={0.01} value={silence.paddingUs / 1e6} data-testid="silence-padding" onChange={(e) => setOpt({ paddingUs: Math.round(Number(e.target.value) * 1e6) })} />
      </label>
      <label className="ai-check">
        <input type="checkbox" checked={allTracks} onChange={(e) => set({ allTracks: e.target.checked })} data-testid="smartcut-all-tracks" /> Cut every track (music, overlays) too
      </label>
      {!targets.length ? (
        <p className="ai-hint">Select a video or audio clip with speech. Pauses are found from its sound, then cut and the rest closes up.</p>
      ) : !sources.length ? (
        <p className="ai-hint">The selected clip has no sound to analyse.</p>
      ) : !analysed ? (
        <button type="button" className="ai-btn ai-btn--primary" data-testid="silence-analyze" disabled={analyzing} onClick={() => void analyzeSilences()}>
          {analyzing ? 'Listening…' : 'Find pauses'}
        </button>
      ) : (
        <>
          <p className="ai-hint" data-testid="silence-summary" data-count={kept.length} data-total={total}>
            {cuts.length ? `${kept.length} pause${kept.length === 1 ? '' : 's'}, ${(total / 1e6).toFixed(1)} s to remove. Untick any you want to keep; click a time to look at it.` : 'No pauses this long were found. Try a shorter pause or a higher level.'}
          </p>
          {cuts.length > 0 && (
            <ol className="sc-list" data-testid="silence-list">
              {cuts.map((c) => (
                <li key={c.key} className={excluded[c.key] ? 'is-off' : ''}>
                  <input
                    type="checkbox"
                    checked={!excluded[c.key]}
                    aria-label="Cut this pause"
                    onChange={(e) => {
                      const next = { ...excluded }
                      if (e.target.checked) delete next[c.key]
                      else next[c.key] = true
                      set({ excluded: next })
                    }}
                  />
                  <button type="button" className="sc-time mono" onClick={() => editorStore.getState().setPlayhead(c.span[0])}>
                    {formatTimecode(c.span[0], fps)} – {formatTimecode(c.span[1], fps)}
                  </button>
                  <span className="sc-dur">{((c.span[1] - c.span[0]) / 1e6).toFixed(2)} s</span>
                </li>
              ))}
            </ol>
          )}
          <button type="button" className="ai-btn ai-btn--primary" data-testid="silence-apply" disabled={!kept.length} onClick={() => applySilenceCuts()}>
            Remove {kept.length} pause{kept.length === 1 ? '' : 's'}
          </button>
        </>
      )}
    </Section>
  )
}

function TranscriptSection({ targets }: { targets: AudibleClip[] }) {
  const project = useEditor((s) => s.project)
  const playhead = useEditor((s) => s.playhead)
  const chosen = useSmartCut((s) => s.chosen)
  const fillers = useSmartCut((s) => s.fillers)
  const softFillers = useSmartCut((s) => s.softFillers)
  const set = useSmartCut((s) => s.set)
  const status = useAi((s) => s.status)
  const [length, setLength] = useState('standard')
  const words = useMemo(() => targetWords(project, targets), [project, targets])
  const fillerKind = useMemo(() => new Map((fillers ?? []).map((f) => [f.key, f.kind])), [fillers])
  const nChosen = words.filter((w) => chosen[w.key]).length
  const listRef = useRef<HTMLDivElement>(null)
  const speechModel = status?.models.find((m) => m.purpose === 'speech' && m.installed)

  useEffect(() => {
    if (!status) void refreshStatus()
  }, [status])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.key === 'Delete' || e.key === 'Backspace') && nChosen) {
      e.preventDefault()
      e.stopPropagation()
      deleteChosenWords()
    } else if (e.key === 'Escape') set({ chosen: {}, anchor: null })
  }

  return (
    <Section icon={<FileText size={16} />} title="Transcript" testId="smartcut-transcript">
      {!targets.length ? (
        <p className="ai-hint">Select a video or audio clip with speech. Its words appear here: select words and press Delete to cut them from the video.</p>
      ) : !words.length ? (
        <>
          <p className="ai-hint">No transcript yet. Captions make one: each caption keeps the time of every word.</p>
          {speechModel ? (
            <>
              <label className="ai-field">
                <span>Caption length</span>
                <select value={length} onChange={(e) => setLength(e.target.value)}>
                  {CAPTION_LENGTHS.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" className="ai-btn ai-btn--primary" data-testid="transcript-transcribe" onClick={() => void generateCaptions({ modelId: speechModel.id, styleId: 'plain', length })}>
                Transcribe the selected clip
              </button>
            </>
          ) : (
            <p className="ai-hint">Download a speech model in the AI tab first (it runs on this computer).</p>
          )}
        </>
      ) : (
        <>
          <div className="sc-words" ref={listRef} tabIndex={0} role="listbox" aria-multiselectable="true" aria-label="Transcript words" data-testid="transcript-words" onKeyDown={onKeyDown}>
            {words.map((w) => {
              const now = playhead >= w.start && playhead < w.end
              const kind = fillerKind.get(w.key)
              return (
                <span
                  key={w.key}
                  role="option"
                  aria-selected={!!chosen[w.key]}
                  className={`sc-word${chosen[w.key] ? ' is-chosen' : ''}${now ? ' is-now' : ''}${kind ? ` is-${kind}` : ''}`}
                  data-testid="transcript-word"
                  data-key={w.key}
                  data-start={w.start}
                  onMouseDown={(e) => {
                    e.preventDefault()
                    listRef.current?.focus()
                    pickWord(words, w.key, e.shiftKey ? 'range' : e.metaKey || e.ctrlKey ? 'toggle' : 'only')
                  }}
                >
                  {w.text}
                </span>
              )
            })}
          </div>
          <div className="ai-row">
            <button type="button" className="ai-btn ai-btn--primary" data-testid="transcript-delete" disabled={!nChosen} onClick={() => deleteChosenWords()}>
              <Scissors size={14} /> Delete {nChosen || ''} word{nChosen === 1 ? '' : 's'}
            </button>
            {nChosen > 0 && (
              <button type="button" className="ai-btn" onClick={() => set({ chosen: {}, anchor: null })}>
                Clear
              </button>
            )}
          </div>
          <div className="sc-fillers">
            <div className="ai-row">
              <button type="button" className="ai-btn" data-testid="transcript-find-fillers" onClick={() => markFillers()}>
                Find fillers
              </button>
              {fillers && fillers.length > 0 && (
                <button type="button" className="ai-btn ai-btn--primary" data-testid="transcript-remove-fillers" onClick={() => removeFillers()}>
                  Remove {fillers.length} filler{fillers.length === 1 ? '' : 's'}
                </button>
              )}
              {fillers && fillers.length > 0 && (
                <button type="button" className="ai-btn" onClick={() => set({ chosen: Object.fromEntries(fillers.map((f) => [f.key, true])) })}>
                  Select them
                </button>
              )}
            </div>
            <label className="ai-check">
              <input type="checkbox" checked={softFillers} onChange={(e) => set({ softFillers: e.target.checked, fillers: null })} /> Also "like", "you know", "I mean", "basically"
            </label>
            {fillers && (
              <p className="ai-hint" data-testid="transcript-filler-count" data-count={fillers.length}>
                {fillers.length ? `${fillers.filter((f) => f.kind === 'filler').length} filler word(s) and ${fillers.filter((f) => f.kind === 'repeat').length} repeated word(s) are marked.` : 'No fillers or repeats found.'}
              </p>
            )}
          </div>
          <p className="ai-hint">Click a word to jump to it, Shift-click to select a run, {navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'}-click to add words. Delete cuts them from the video, its separated sound and the captions.</p>
        </>
      )}
    </Section>
  )
}

function SceneSection({ targets }: { targets: AudibleClip[] }) {
  const project = useEditor((s) => s.project)
  const threshold = useSmartCut((s) => s.sceneThreshold)
  const scenes = useSmartCut((s) => s.scenes)
  const ready = useSmartCut((s) => s.scenesReady)
  const set = useSmartCut((s) => s.set)
  const videos = targets.filter((c) => c.type === 'video' && !c.freezeFrame)
  const analysed = videos.length > 0 && videos.every((c) => ready[c.id])
  const plan = useMemo(() => (analysed ? plannedSceneSplits(project, videos, threshold) : []), [analysed, project, videos, threshold, ready])
  const n = plan.reduce((t, x) => t + x.times.length, 0)
  return (
    <Section icon={<Clapperboard size={16} />} title="Split by scene" testId="smartcut-scenes">
      <label className="ai-field">
        <span>Sensitivity: {threshold < 0.2 ? 'high' : threshold > 0.45 ? 'low' : 'medium'} ({Math.round(threshold * 100)})</span>
        <input type="range" min={0.05} max={0.9} step={0.01} value={threshold} data-testid="scene-threshold" onChange={(e) => set({ sceneThreshold: Number(e.target.value) })} />
      </label>
      {!videos.length ? (
        <p className="ai-hint">Select a video clip. Shot changes are found in the footage and the clip is split at each one.</p>
      ) : scenes.running ? (
        <div className="ai-job is-running" data-testid="scene-progress">
          <div className="ai-job__head">
            <span className="ai-job__label">Finding scene changes…</span>
            <button type="button" className="ai-icon-btn" aria-label="Cancel scene detection" data-testid="scene-cancel" onClick={() => cancelScenes()}>
              <X size={14} />
            </button>
          </div>
          <div className="ai-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(scenes.progress * 100)}>
            <div style={{ width: `${Math.max(2, scenes.progress * 100)}%` }} />
          </div>
        </div>
      ) : !analysed ? (
        <button type="button" className="ai-btn ai-btn--primary" data-testid="scene-detect" onClick={() => void detectScenes()}>
          Find scene changes
        </button>
      ) : (
        <>
          <p className="ai-hint" data-testid="scene-summary" data-count={n}>
            {n ? `${n} scene change${n === 1 ? '' : 's'} found. Lower the sensitivity to split less.` : 'No scene changes at this sensitivity. Raise it to find softer changes.'}
          </p>
          <button type="button" className="ai-btn ai-btn--primary" data-testid="scene-apply" disabled={!n} onClick={() => applySceneSplits()}>
            Split into {n + plan.filter((x) => x.times.length).length || ''} clips
          </button>
        </>
      )}
    </Section>
  )
}

export function SmartCutPanel() {
  const targets = useTargets()
  return (
    <div className="ai-panel" data-testid="smartcut-panel">
      <SilenceSection targets={targets} />
      <TranscriptSection targets={targets} />
      <SceneSection targets={targets} />
    </div>
  )
}
