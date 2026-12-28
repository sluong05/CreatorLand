/**
 * "AI" tab of the left panel: auto captions, text to speech, voice changer,
 * background removal and auto reframe, plus the optional model downloads.
 * Everything runs on this computer.
 */
import { usePrefs } from '../settings/appPrefs'
import { useEffect, useMemo, useState } from 'react'
import { Box, Captions, Crop, Languages, Crosshair, Download, Eraser, FolderOpen, Mic, PersonStanding, RotateCw, Scissors, ShieldCheck, Sparkles, Trash2, Wand2, X } from 'lucide-react'
import { CAPTION_LANGUAGES, CAPTION_LENGTHS } from '@core/ai/captions'
import { CAPTION_STYLE_PRESETS } from '@core/text/words'
import { BODY_EFFECTS } from '@core/effects/bodyEffects'
import type { AspectPreset } from '@core/model/types'
import type { TranslationLayout } from '@core/ai/translate'
import { VOICE_PRESETS, type AiJob, type AiModelId, type AiModelInfo, type CutoutSubject, type Photo3dMotion, type UpscaleFactor } from '@shared/ai'
import { useEditor } from '../../state/editor'
import { api } from '../../platform/api'
import {
  applyBodyEffectToSelection,
  applyVoiceEffect,
  autoReframe,
  cancelAiJob,
  captionScope,
  clearFinishedJobs,
  deleteModel,
  downloadModel,
  generateCaptions,
  quickCaptions,
  redownloadModel,
  refreshStatus,
  removeBackground,
  verifyModel,
  importModelFolder,
  speak,
  translateCaptions,
  photo3dSelection,
  upscaleSelection,
  useAi
} from './aiActions'
import { openRemoveObject } from './RemoveObjectDialog'
import './ai.css'
import { useTextStyles } from '../text/textStyles'
import { shortcutLabel } from '../timeline/menus'
import { openFollowCam } from '../motion/FollowCamDialog'

const mb = (bytes?: number, approx?: number) => (bytes ? `${Math.round(bytes / 1048576)} MB` : `about ${approx} MB`)

/** AI-003: translate a caption track into a second language (bilingual or translated captions). */
function TranslateSection({ models }: { models: AiModelInfo[] }) {
  const project = useEditor((s) => s.project)
  const selection = useEditor((s) => s.selection)
  const tracks = project.tracks
  const captionTracks = useMemo(() => tracks.filter((t) => t.kind === 'text' && t.subtitles), [tracks])
  const installed = useMemo(() => models.filter((m) => m.purpose === 'translate' && m.installed), [models])
  const selectedTrack = selection.clipIds.map((id) => project.clips[id]?.trackId).find((id) => captionTracks.some((t) => t.id === id))
  const [trackId, setTrackId] = useState('')
  const [modelId, setModelId] = useState('')
  const [layout, setLayout] = useState<TranslationLayout>('bilingual')
  const [busy, setBusy] = useState(false)
  const track = captionTracks.find((t) => t.id === trackId)?.id ?? selectedTrack ?? captionTracks[0]?.id
  const model = installed.find((m) => m.id === modelId)?.id ?? installed[0]?.id
  return (
    <Section icon={<Languages size={16} />} title="Translate captions" testId="ai-translate">
      {!installed.length ? (
        <p className="ai-hint">Download a “Translate: …” model below to translate captions into another language without the internet.</p>
      ) : !captionTracks.length ? (
        <p className="ai-hint">Make captions first (Auto captions above, or import subtitles). Then translate them here.</p>
      ) : (
        <>
          <label className="ai-field">
            <span>Captions</span>
            <select value={track} onChange={(e) => setTrackId(e.target.value)} data-testid="ai-translate-track">
              {captionTracks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <label className="ai-field">
            <span>Language</span>
            <select value={model} onChange={(e) => setModelId(e.target.value)} data-testid="ai-translate-model">
              {installed.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label.replace('Translate: ', '')}
                </option>
              ))}
            </select>
          </label>
          <label className="ai-field">
            <span>Layout</span>
            <select value={layout} onChange={(e) => setLayout(e.target.value as TranslationLayout)} data-testid="ai-translate-layout">
              <option value="bilingual">Bilingual (translation under the original)</option>
              <option value="replace">Translation only (hide the original track)</option>
            </select>
          </label>
          <button
            type="button"
            className="ai-btn ai-btn--primary"
            data-testid="ai-translate-run"
            disabled={busy || !track || !model}
            onClick={() => {
              if (!track || !model) return
              setBusy(true)
              void translateCaptions({ trackId: track, modelId: model, layout }).finally(() => setBusy(false))
            }}
          >
            Translate
          </button>
          <p className="ai-hint">The translation goes on a new subtitle track with the same timing, so you can edit, restyle or export it (SRT) on its own.</p>
        </>
      )}
    </Section>
  )
}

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

function JobRow({ job }: { job: AiJob }) {
  const active = job.state === 'queued' || job.state === 'running'
  return (
    <div className={`ai-job is-${job.state}`} data-testid="ai-job" data-state={job.state} data-kind={job.kind}>
      <div className="ai-job__head">
        <span className="ai-job__label">{job.label}</span>
        {active && (
          <button type="button" className="ai-icon-btn" aria-label={`Cancel ${job.label}`} data-tooltip="Cancel" onClick={() => cancelAiJob(job.id)}>
            <X size={14} />
          </button>
        )}
      </div>
      {active && (
        <div className="ai-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(job.progress * 100)}>
          <div style={{ width: `${Math.max(2, job.progress * 100)}%` }} />
        </div>
      )}
      <div className="ai-job__detail">{job.state === 'failed' ? job.error : job.state === 'queued' ? 'Waiting…' : job.state === 'cancelled' ? 'Cancelled' : job.state === 'done' ? 'Done' : (job.detail ?? 'Working…')}</div>
    </div>
  )
}

function ModelRow({ m, busy }: { m: AiModelInfo; busy: boolean }) {
  const [check, setCheck] = useState<{ state: 'checking' } | { state: 'done'; intact: boolean; text: string } | null>(null)
  const verify = async () => {
    setCheck({ state: 'checking' })
    const r = await verifyModel(m.id)
    setCheck(r ? { state: 'done', intact: r.intact, text: r.intact ? `Verified: ${r.files} file${r.files === 1 ? '' : 's'} intact` : r.problems.join(' · ') } : null)
  }
  return (
    <div className="ai-model" data-testid={`ai-model-${m.id}`} data-installed={m.installed ? 'true' : 'false'}>
      <div className="ai-model__text">
        <div className="ai-model__name">
          {m.label} {m.installed ? <span className="ai-badge">Installed</span> : <span className="ai-badge ai-badge--muted">Optional</span>}
        </div>
        <div className="ai-model__desc">{m.description}</div>
        {m.outdated && (
          <div className="ai-model__desc" data-testid={`ai-model-outdated-${m.id}`}>
            This is an older download from huggingface.co. It keeps working; the current version comes from GitHub with checked files and word timing measured on the audio.{' '}
            <button type="button" className="ai-link" disabled={busy} onClick={() => void downloadModel(m.id)}>
              {busy ? 'Updating…' : 'Update'}
            </button>
          </div>
        )}
        <div className="ai-model__meta">
          {mb(m.bytesOnDisk, m.sizeMb)} · {m.license}
          {m.source ? ` · from ${m.source}` : ''}
        </div>
        {m.installed && m.path && (
          <div className="ai-model__meta ai-model__path" data-testid={`ai-model-path-${m.id}`} title={m.path}>
            {m.path}
          </div>
        )}
        {m.installed && (
          <div className="ai-model__actions">
            <button type="button" className="ai-link" data-testid={`ai-model-verify-${m.id}`} disabled={busy || check?.state === 'checking'} onClick={() => void verify()}>
              <ShieldCheck size={12} /> {check?.state === 'checking' ? 'Checking…' : 'Verify files'}
            </button>
            <button type="button" className="ai-link" data-testid={`ai-model-redownload-${m.id}`} disabled={busy} onClick={() => void redownloadModel(m.id)}>
              <RotateCw size={12} /> Download again
            </button>
          </div>
        )}
        {check?.state === 'done' && (
          <div className={`ai-model__meta ${check.intact ? '' : 'ai-model__problem'}`} data-testid={`ai-model-check-${m.id}`} data-intact={check.intact ? 'true' : 'false'}>
            {check.text}
          </div>
        )}
      </div>
      {m.installed ? (
        <button type="button" className="ai-icon-btn" aria-label={`Delete ${m.label}`} data-tooltip="Delete to free space" onClick={() => void deleteModel(m.id)}>
          <Trash2 size={15} />
        </button>
      ) : (
        <div className="ai-model__get">
          <button type="button" className="ai-btn" disabled={busy} onClick={() => void downloadModel(m.id)}>
            <Download size={14} /> {busy ? 'Downloading' : 'Download'}
          </button>
          <button type="button" className="ai-link" disabled={busy} data-testid={`ai-model-import-${m.id}`} data-tooltip="Install from a folder of model files (no internet needed)" onClick={() => void importModelFolder(m.id)}>
            <FolderOpen size={12} /> From folder…
          </button>
        </div>
      )}
    </div>
  )
}

export function AiPanel() {
  const status = useAi((s) => s.status)
  const voices = useAi((s) => s.voices)
  const jobs = useAi((s) => s.jobs)
  // Re-render when the selection or project changes so hints stay right.
  useEditor((s) => s.selection)
  useEditor((s) => s.project)
  const [speechModel, setSpeechModel] = useState<AiModelId | ''>('')
  const [language, setLanguage] = useState('')
  const [translate, setTranslate] = useState(false)
  // PR-022: starts with the default caption style from Settings › Editing.
  const [captionStyle, setCaptionStyle] = useState(() => usePrefs.getState().defaultCaptionStyle)
  const [captionLength, setCaptionLength] = useState('standard')
  const [captionChars, setCaptionChars] = useState<number | null>(null)
  const [replaceCaptions, setReplaceCaptions] = useState(true)
  // AI-006: Whisper leaves out "um"/"uh" unless asked to transcribe them verbatim.
  const [keepFillers, setKeepFillers] = useState(false)
  const savedStyles = useTextStyles((s) => s.styles)
  const loadSavedStyles = useTextStyles((s) => s.load)
  useEffect(() => void loadSavedStyles(), [loadSavedStyles])
  const [voiceChoice, setVoice] = useState('')
  // Without macOS voices the first natural voice is the default.
  const voice = voiceChoice || (voices.some((v) => !v.label) ? '' : (voices[0]?.name ?? ''))
  const [rate, setRate] = useState(1)
  const [ttsText, setTtsText] = useState('')
  const [aspect, setAspect] = useState<Exclude<AspectPreset, 'custom'>>('9:16')
  const [smoothing, setSmoothing] = useState(0.6)
  const [bodyHue, setBodyHue] = useState(190)
  const [upFactor, setUpFactor] = useState<UpscaleFactor>(2)
  const [motion3d, setMotion3d] = useState<Photo3dMotion>('push-in')
  const [amount3d, setAmount3d] = useState(1)

  useEffect(() => {
    void refreshStatus()
  }, [])

  const models = status?.models ?? []
  const speechModels = models.filter((m) => m.purpose === 'speech' && m.installed)
  const cutoutReady = models.some((m) => m.id === 'modnet' && m.installed)
  const objectReady = models.some((m) => m.purpose === 'object' && m.installed)
  const upscaleReady = models.some((m) => m.purpose === 'upscale' && m.installed)
  const inpaintReady = models.some((m) => m.purpose === 'inpaint' && m.installed)
  const depthReady = models.some((m) => m.purpose === 'depth' && m.installed)
  const [subject, setSubject] = useState<CutoutSubject>('people')
  const [matteSmoothing, setMatteSmoothing] = useState(0.25)
  const subjectReady = subject === 'object' ? objectReady : cutoutReady
  const chosenSpeech = speechModels.find((m) => m.id === speechModel)?.id ?? speechModels.find((m) => m.id === 'whisper-base')?.id ?? speechModels[0]?.id
  const jobList = useMemo(() => Object.values(jobs).sort((a, b) => Number(a.id.slice(3)) - Number(b.id.slice(3))), [jobs])
  const downloading = new Set(jobList.filter((j) => j.kind === 'download' && (j.state === 'queued' || j.state === 'running')).map((j) => j.label))
  const scope = captionScope()
  const englishVoices = voices

  return (
    <div className="ai-panel" data-testid="ai-panel">
      {jobList.length > 0 && (
        <div className="ai-jobs" data-testid="ai-jobs">
          {jobList.map((j) => (
            <JobRow key={j.id} job={j} />
          ))}
          {jobList.some((j) => j.state !== 'queued' && j.state !== 'running') && (
            <button type="button" className="ai-link" onClick={clearFinishedJobs}>
              Clear finished
            </button>
          )}
        </div>
      )}

      <Section icon={<Captions size={16} />} title="Auto captions" testId="ai-captions">
        {speechModels.length ? (
          <>
            <button type="button" className="ai-btn ai-btn--primary" data-testid="ai-quick-captions" disabled={!scope.count} data-tooltip="2-3 words at a time in white with a black outline, near the bottom third" onClick={() => void quickCaptions()}>
              Quick captions{shortcutLabel('quickCaptions') ? ` (${shortcutLabel('quickCaptions')})` : ''}
            </button>
            <p className="ai-hint">One press: 2-3 words at a time in the Classic look. Or set your own options below.</p>
            <label className="ai-field">
              <span>Speech model</span>
              <select value={chosenSpeech} onChange={(e) => setSpeechModel(e.target.value as AiModelId)}>
                {speechModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label.replace('Speech: ', '')}
                  </option>
                ))}
              </select>
            </label>
            <label className="ai-field">
              <span>Spoken language</span>
              <select value={language} onChange={(e) => setLanguage(e.target.value)} data-testid="ai-caption-language">
                {CAPTION_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="ai-field">
              <span>Caption style</span>
              <select value={captionStyle} onChange={(e) => setCaptionStyle(e.target.value)} data-testid="ai-caption-style">
                {CAPTION_STYLE_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}{p.wordStyle.animation === 'none' ? '' : ' (animated)'}
                  </option>
                ))}
                {savedStyles.map((s) => (
                  <option key={s.id} value={`user:${s.id}`}>
                    {s.name} (mine)
                  </option>
                ))}
                <option value="plain">Plain subtitles</option>
              </select>
            </label>
            <label className="ai-field">
              <span>Caption length</span>
              <select value={captionLength} onChange={(e) => setCaptionLength(e.target.value)} data-testid="ai-caption-length">
                {CAPTION_LENGTHS.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="ai-field">
              <span>Max characters per caption (optional)</span>
              <input type="number" min={8} max={120} step={1} placeholder="Preset" value={captionChars ?? ''} data-testid="ai-caption-chars" onChange={(e) => setCaptionChars(e.target.value === '' ? null : Number(e.target.value))} />
            </label>
            <label className="ai-check">
              <input type="checkbox" checked={translate} onChange={(e) => setTranslate(e.target.checked)} /> Translate captions to English
            </label>
            <label className="ai-check">
              <input type="checkbox" checked={replaceCaptions} onChange={(e) => setReplaceCaptions(e.target.checked)} data-testid="ai-caption-replace" /> Replace the current captions
            </label>
            <label className="ai-check" title="Writes hesitations such as um and uh into the captions so Smart cut can find and remove them">
              <input type="checkbox" checked={keepFillers} onChange={(e) => setKeepFillers(e.target.checked)} data-testid="ai-caption-fillers" /> Keep filler words (um, uh) so they can be removed
            </label>
            <button type="button" className="ai-btn ai-btn--primary" data-testid="ai-generate-captions" disabled={!scope.count} onClick={() => chosenSpeech && void generateCaptions({ modelId: chosenSpeech, language, translate, styleId: captionStyle, length: captionLength, maxChars: captionChars, replace: replaceCaptions, verbatim: keepFillers })}>
              Generate captions
            </button>
            <p className="ai-hint">{scope.count ? (scope.selected ? `Captions the ${scope.count} selected clip${scope.count > 1 ? 's' : ''}.` : `Captions all ${scope.count} clip${scope.count > 1 ? 's' : ''} with sound. Select clips to caption only those.`) : 'Add a clip with speech to the timeline.'} Captions land on a new text track where you can edit each one; change the animation or word timing in the caption's properties.</p>
          </>
        ) : (
          <p className="ai-hint">Download a speech model below (Whisper Base is a good start). It turns speech into editable captions without the internet.</p>
        )}
      </Section>

      <TranslateSection models={models} />

      <Section icon={<Mic size={16} />} title="Text to speech" testId="ai-tts">
        {status?.ttsAvailable ? (
          <>
            <label className="ai-field">
              <span>Voice</span>
              <select value={voice} onChange={(e) => setVoice(e.target.value)} data-testid="ai-voice">
                {voices.some((v) => !v.label) && <option value="">System voice</option>}
                {englishVoices.map((v) => (
                  <option key={v.name} value={v.name}>
                    {v.label ? `Natural: ${v.label}` : `${v.name} (${v.locale})`}
                  </option>
                ))}
              </select>
            </label>
            <label className="ai-field">
              <span>Speed {rate.toFixed(1)}x</span>
              <input type="range" min={0.5} max={2} step={0.1} value={rate} onChange={(e) => setRate(Number(e.target.value))} />
            </label>
            <textarea className="ai-textarea" rows={3} placeholder="Type what the voice should say" value={ttsText} onChange={(e) => setTtsText(e.target.value)} data-testid="ai-tts-text" />
            <div className="ai-row">
              <button type="button" className="ai-btn ai-btn--primary" data-testid="ai-tts-add" onClick={() => void speak(ttsText, { voice: voice || undefined, rate, fromSelection: false })}>
                Add at playhead
              </button>
              <button type="button" className="ai-btn" data-testid="ai-tts-selected" onClick={() => void speak('', { voice: voice || undefined, rate, fromSelection: true })}>
                Read selected text
              </button>
            </div>
            <p className="ai-hint">
              {voices.some((v) => v.label) ? 'Natural voices are generated on this computer (Kokoro). ' : 'Download “Voice: Kokoro” below for natural-sounding voices. '}
              {voices.some((v) => !v.label) ? 'System voices are the ones built into macOS (add more in System Settings › Accessibility › Spoken Content).' : ''}
            </p>
          </>
        ) : (
          <p className="ai-hint">Download “Voice: Kokoro” below for natural voices generated on this computer (macOS also offers its built-in voices).</p>
        )}
      </Section>

      <Section icon={<Wand2 size={16} />} title="Voice changer" testId="ai-voice-changer">
        <div className="ai-grid">
          <button type="button" className="ai-chip" data-testid="ai-voice-none" onClick={() => void applyVoiceEffect(null, 'None')}>
            None
          </button>
          {VOICE_PRESETS.map((p) => (
            <button key={p.id} type="button" className="ai-chip" data-testid={`ai-voice-${p.id}`} onClick={() => void applyVoiceEffect(p.id, p.label)}>
              {p.label}
            </button>
          ))}
        </div>
        <p className="ai-hint">Select a clip with sound, then pick an effect. It plays right away; pick None to get the original voice back. Pitch, timbre and intensity are in the clip's Audio properties.</p>
      </Section>

      <Section icon={<Scissors size={16} />} title="Remove background" testId="ai-cutout">
        <label className="ai-field">
          <span>Subject</span>
          <select value={subject} onChange={(e) => setSubject(e.target.value as CutoutSubject)} data-testid="ai-cutout-subject">
            <option value="people">People</option>
            <option value="object">Any object (products, animals, things)</option>
          </select>
        </label>
        <label className="ai-field" data-tooltip="Steadies the cutout edge from frame to frame (less flicker). Higher values can leave a faint trail on fast movement.">
          <span>Edge steadiness (video): {matteSmoothing < 0.15 ? 'off' : matteSmoothing < 0.4 ? 'normal' : matteSmoothing < 0.65 ? 'steady' : 'very steady'}</span>
          <input type="range" min={0} max={0.85} step={0.05} value={matteSmoothing} onChange={(e) => setMatteSmoothing(Number(e.target.value))} data-testid="ai-cutout-smoothing" />
        </label>
        <button type="button" className="ai-btn ai-btn--primary" data-testid="ai-remove-bg" disabled={!subjectReady} onClick={() => void removeBackground({ subject, smoothing: matteSmoothing })}>
          Remove background from selected clip
        </button>
        <p className="ai-hint">
          {!subjectReady
            ? subject === 'object'
              ? 'Download an object cutout model below (ISNet or U²-Net) to use this.'
              : 'Download the person cutout model below to use this.'
            : subject === 'object'
              ? 'Keeps the main subject of a video or photo (any kind) and makes the rest transparent. Clips below it on the timeline show through.'
              : 'Keeps the people in a video or photo and makes the rest transparent. Clips below it on the timeline show through.'}{' '}
          Refine the edge afterwards in the clip’s Cutout edge settings.
        </p>
      </Section>

      <Section icon={<Sparkles size={16} />} title="Enhance quality (upscale)" testId="ai-upscale">
        <label className="ai-field">
          <span>Size</span>
          <select value={upFactor} onChange={(e) => setUpFactor(Number(e.target.value) as UpscaleFactor)} data-testid="ai-upscale-factor">
            <option value={2}>2× (e.g. 540p → 1080p)</option>
            <option value={4}>4× (e.g. 480p → 4K, small photos)</option>
          </select>
        </label>
        <button type="button" className="ai-btn ai-btn--primary" data-testid="ai-upscale-run" disabled={!upscaleReady} onClick={() => void upscaleSelection(upFactor)}>
          Upscale selected clip
        </button>
        <p className="ai-hint">
          {upscaleReady
            ? 'Makes a sharper, higher-resolution copy of the selected photo or video (Real-ESRGAN) and swaps it in; undo puts the original back. Video goes up to 4K and is slow: expect a second or more per frame.'
            : 'Download the Real-ESRGAN upscaler below (5 MB) to use this.'}
        </p>
      </Section>

      <Section icon={<Eraser size={16} />} title="Remove object" testId="ai-inpaint">
        <button type="button" className="ai-btn ai-btn--primary" data-testid="ai-inpaint-open" disabled={!inpaintReady} onClick={() => openRemoveObject()}>
          Remove an object…
        </button>
        <p className="ai-hint">
          {inpaintReady
            ? 'Paint over an unwanted object, logo or person in the selected photo (or a fixed area of a video) and it is filled in from its surroundings.'
            : 'Download the LaMa inpainting model below (88 MB) to use this.'}
        </p>
      </Section>

      <Section icon={<Box size={16} />} title="3D photo" testId="ai-photo3d">
        <label className="ai-field">
          <span>Camera</span>
          <select value={motion3d} onChange={(e) => setMotion3d(e.target.value as Photo3dMotion)} data-testid="ai-photo3d-motion">
            <option value="push-in">Push in</option>
            <option value="sweep">Sweep left to right</option>
            <option value="orbit">Circle</option>
          </select>
        </label>
        <label className="ai-field">
          <span>Depth effect: {amount3d < 0.75 ? 'subtle' : amount3d > 1.4 ? 'strong' : 'normal'}</span>
          <input type="range" min={0.25} max={2} step={0.05} value={amount3d} onChange={(e) => setAmount3d(Number(e.target.value))} data-testid="ai-photo3d-amount" />
        </label>
        <button type="button" className="ai-btn ai-btn--primary" data-testid="ai-photo3d-run" disabled={!depthReady} onClick={() => void photo3dSelection(motion3d, amount3d)}>
          Make 3D photo from selected photo
        </button>
        <p className="ai-hint">
          {depthReady
            ? 'Turns the selected photo into a video of the same length (up to 20 s) where near things move more than far ones. Undo puts the photo back.'
            : 'Download the Depth Anything model below (95 MB) to use this.'}
        </p>
      </Section>

      <Section icon={<PersonStanding size={16} />} title="Body effects" testId="ai-body">
        <div className="ai-grid">
          {BODY_EFFECTS.map((b) => (
            <button
              key={b.id}
              type="button"
              className="ai-chip"
              data-testid={`ai-body-${b.id}`}
              data-tooltip={b.description}
              disabled={!cutoutReady && !objectReady}
              onClick={() => void applyBodyEffectToSelection(b.id, b.id === 'spotlight' || b.id === 'background-blur' || b.id === 'clone' ? {} : b.id === 'flame' ? { hue: bodyHue === 190 ? 22 : bodyHue } : { hue: bodyHue })}
            >
              {b.name}
            </button>
          ))}
        </div>
        <label className="ai-field">
          <span>Color</span>
          <input type="range" min={0} max={360} step={1} value={bodyHue} aria-label="Body effect color" data-testid="ai-body-hue" onChange={(e) => setBodyHue(Number(e.target.value))} style={{ accentColor: `hsl(${bodyHue} 90% 60%)` }} />
        </label>
        <p className="ai-hint">
          {cutoutReady || objectReady
            ? `Select a clip with a player, then pick an effect. The player is cut out once (cached${cutoutReady ? '' : ', with the object cutout model'}) and the effect is built from grouped layers you can tweak. Outline, Aura and Silhouette are also in Effects → Body.`
            : 'Download the person cutout model (or an object cutout model) below to use these.'}
        </p>
      </Section>

      <Section icon={<Crosshair size={16} />} title="Follow a player" testId="ai-followcam">
        <p className="ai-hint">Click a player in the frame and the camera follows them through the clip: a smooth vertical (or square, 4:5) crop that stays on your player even when the other player or ball kids cross. No model download needed.</p>
        <button type="button" className="ai-btn ai-btn--primary" data-testid="ai-followcam-run" onClick={() => openFollowCam()}>
          Follow a player…
        </button>
        <p className="ai-hint">Tennis: the app can also find the ball by itself and keep it in the shot (with your player when both fit).</p>
        <button type="button" className="ai-btn" data-testid="ai-followball-run" onClick={() => openFollowCam(undefined, false, 'ball')}>
          Follow the ball…
        </button>
      </Section>

      <Section icon={<Crop size={16} />} title="Auto reframe" testId="ai-reframe">
        <label className="ai-field">
          <span>New shape</span>
          <select value={aspect} onChange={(e) => setAspect(e.target.value as Exclude<AspectPreset, 'custom'>)} data-testid="ai-reframe-aspect">
            <option value="9:16">9:16 vertical (TikTok, Reels, Shorts)</option>
            <option value="1:1">1:1 square</option>
            <option value="4:3">4:3</option>
            <option value="16:9">16:9 widescreen</option>
          </select>
        </label>
        <label className="ai-field">
          <span>Camera motion: {smoothing < 0.35 ? 'quick' : smoothing > 0.75 ? 'calm' : 'balanced'}</span>
          <input type="range" min={0} max={1} step={0.05} value={smoothing} onChange={(e) => setSmoothing(Number(e.target.value))} />
        </label>
        <button type="button" className="ai-btn ai-btn--primary" data-testid="ai-reframe-run" onClick={() => void autoReframe(aspect, smoothing)}>
          Reframe
        </button>
        <p className="ai-hint">Changes the canvas shape and moves each video so the action stays in frame (selected clips, or all videos). {cutoutReady ? 'Follows people.' : objectReady ? 'Follows the main subject (object cutout model); download the person cutout model to follow people.' : 'Follows motion; download the person cutout model to follow people.'} The camera path is keyframes you can edit.</p>
      </Section>

      <Section icon={<Download size={16} />} title="AI models (optional downloads)" testId="ai-models">
        <p className="ai-hint">
          Every model is optional: the rest of the app never needs them. Everything runs on this Mac; a model downloads (from huggingface.co or github.com, as listed) only when you click Download, and its files are checked against SHA-256 checksums.
        </p>
        {models.map((m) => (
          <ModelRow key={m.id} m={m} busy={downloading.has(`Download ${m.label}`)} />
        ))}
        {status && (
          <button type="button" className="ai-link" onClick={() => void api.ai.revealModels()}>
            <FolderOpen size={13} /> Show models folder
          </button>
        )}
      </Section>
    </div>
  )
}
