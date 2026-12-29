/**
 * End-to-end test of the batch-3 AI additions (stream 3g) in the built app:
 *  - AI noise removal (DeepFilterNet stage of "Reduce noise"): standard filter
 *    until the model is installed, then the neural pass (a queued AI job) in the
 *    export mix; undo.
 *  - Caption translation: bilingual track with the same cue times, undo, and
 *    "translation only" hiding the original.
 *  - Natural (Kokoro) voices in Text to speech.
 *  - Body effects (Clone ×3) and auto reframe with the object cutout model
 *    standing in for the missing person model.
 *
 * Uses CREATORLAND_AI_FAKE_ENGINES=1: deterministic stand-in networks
 * (src/main/ai/fakeEngines.ts) behind the real worker, job queue, IPC, DSP and
 * UI, because CI can't download the real models.
 *
 * Usage: npm run build && XDG_CONFIG_HOME=$(mktemp -d) xvfb-run -a node tests/e2e/3g-ai.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-3g-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
// Steady noise with a loud tone 1..2 s. Seeded: with random noise the two filters' levels compared below
// now and then landed within 1e-5 of each other by chance.
run(['-f', 'lavfi', '-i', 'anoisesrc=color=white:amplitude=0.05:sample_rate=48000:duration=4:seed=3', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1',
  '-filter_complex', '[1]volume=4,adelay=1000,apad[t];[0][t]amix=inputs=2:duration=first:normalize=0', path.join(SP, 'noisy.wav')])
// 4 s: a red "person" moving left -> right over blue; sound at 0-1 s and 2-3.5 s.
run(['-f', 'lavfi', '-i', 'color=c=blue:s=640x360:r=25:d=4', '-f', 'lavfi', '-i', 'color=c=red:s=80x160:r=25:d=4',
  '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=48000:duration=4',
  '-filter_complex', "[0][1]overlay=x='40+t*120':y=100[v];[2]volume='if(lt(t,1)+between(t,2,3.5),0.8,0)':eval=frame[a]",
  '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:a', 'aac', '-shortest', path.join(SP, 'talk.mp4')])
const log = (...a) => console.log('STEP', ...a)
const S = (s) => Math.round(s * 1e6)

;(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.'],
    env: {
      ...process.env,
      XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME || fs.mkdtempSync(path.join(os.tmpdir(), 'cl-3g-cfg-')),
      CREATORLAND_CACHE: path.join(SP, 'cache'),
      CREATORLAND_HOME: path.join(SP, 'home'),
      CREATORLAND_MODELS: path.join(SP, 'models'),
      CREATORLAND_AI_FAKE_ENGINES: '1',
      CREATORLAND_SAY_BIN: path.join(SP, 'no-say')
    }
  })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  const names = ['noisy.wav', 'talk.mp4']
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, names.map((f) => path.join(SP, f)))
  await win.click('text=Import')
  await win.waitForSelector(`.media-card >> nth=${names.length - 1}`)
  const P = (fn, arg) => win.evaluate(fn, arg)
  const state = () => P(() => { const s = window.__clPreview.editor.getState(); return JSON.parse(JSON.stringify({ clips: Object.values(s.project.clips), media: s.project.media, tracks: s.project.tracks, settings: s.project.settings })) })
  const mix = async (a, b) => (await P(([a, b]) => window.__clPreview.mixRms(a, b), [S(a), S(b)]))[0]
  const undo = () => P(() => { document.activeElement?.blur?.(); window.__clPreview.editor.getState().undo() })
  log('imported')

  // ---- AI noise removal ---------------------------------------------------------------------
  await win.dblclick('.media-card:has-text("noisy.wav")')
  let s = await state()
  const noisy = s.clips.find((c) => c.type === 'audio')
  await P((id) => window.__clPreview.editor.getState().select([id]), noisy.id)
  await win.waitForSelector('[data-testid="audio-props"]')
  const noise0 = await mix(2.3, 3.0)
  const tone0 = await mix(1.2, 1.8)
  await win.check('[data-testid="denoise-toggle"]')
  await P(() => {
    const el = document.querySelector('[aria-label="Noise reduction strength"]')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '1')
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const standard = await mix(2.3, 3.0)
  await win.check('[data-testid="denoise-ai"]')
  await win.waitForSelector('[data-testid="denoise-ai-missing"]')
  s = await state()
  assert.equal(s.clips.find((c) => c.id === noisy.id).audio.denoise.ai, true, 'AI mode stored on the clip')
  const fallback = await mix(2.3, 3.0)
  assert.ok(Math.abs(fallback - standard) < 1e-4, `without the model, AI mode uses the standard filter (${fallback} vs ${standard})`)
  console.log('noise rms: original', noise0.toFixed(4), 'standard', standard.toFixed(4))
  log('AI noise removal falls back to the standard filter without the model')

  await win.click('.library__tab:has-text("AI")')
  await win.waitForSelector('[data-testid="ai-panel"]')
  await win.click('[data-testid="ai-model-deepfilternet3"] button:has-text("Download")')
  await win.waitForSelector('[data-testid="ai-model-deepfilternet3"][data-installed="true"]', { timeout: 20000 })
  await win.waitForSelector('[data-testid="denoise-ai-missing"]', { state: 'detached', timeout: 10000 })
  const neural = await mix(2.3, 3.0)
  const toneN = await mix(1.2, 1.8)
  console.log('noise rms with neural stage (stand-in network):', neural.toFixed(5), 'tone', toneN.toFixed(4), 'of', tone0.toFixed(4))
  assert.ok(Math.abs(neural - standard) > 1e-5, `the neural pass is used once installed (${neural} vs standard ${standard})`)
  assert.ok(neural < noise0 * 0.1, `noise removed (${neural} vs ${noise0})`)
  assert.ok(toneN > tone0 * 0.6, `the tone survives (${toneN} vs ${tone0})`)
  const enhanceJobs = await P(async () => (await window.creatorland.ai.listJobs()).filter((j) => j.kind === 'enhance').map((j) => j.state))
  assert.deepEqual(enhanceJobs, ['done'], `one queued AI job did the neural pass: ${enhanceJobs}`)
  await undo()
  s = await state()
  assert.ok(!s.clips.find((c) => c.id === noisy.id).audio.denoise.ai, 'undo turns AI mode off')
  log('AI noise removal uses the neural stage once installed; undo ok')
  await P(() => window.__clPreview.editor.getState().apply('reset', (p) => { for (const id of Object.keys(p.clips)) delete p.clips[id] }))

  // ---- Captions, then translation ---------------------------------------------------------------
  await win.click('.library__tab:has-text("Media")')
  await P(() => window.__clPreview.editor.getState().setPlayhead(0))
  await win.dblclick('.media-card:has-text("talk.mp4")')
  await win.click('.library__tab:has-text("AI")')
  await win.waitForSelector('[data-testid="ai-panel"]')
  s = await state()
  const videoClipId = s.clips.find((c) => c.type === 'video').id
  assert.equal(s.clips.find((c) => c.type === 'video').start, 0, 'video at 0')
  await win.click('[data-testid="ai-model-whisper-base"] button:has-text("Download")')
  await win.waitForSelector('[data-testid="ai-model-whisper-base"][data-installed="true"]', { timeout: 20000 })
  await win.click('[data-testid="ai-generate-captions"]')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'text').length === 2, null, { timeout: 30000 })
  assert.ok(await win.isVisible('[data-testid="ai-translate"] >> text=Download a'), 'translation needs a model first')
  await win.click('[data-testid="ai-model-opus-mt-en-es"] button:has-text("Download")')
  await win.waitForSelector('[data-testid="ai-model-opus-mt-en-es"][data-installed="true"]', { timeout: 20000 })
  await win.waitForSelector('[data-testid="ai-translate-run"]')
  await win.selectOption('[data-testid="ai-translate-layout"]', 'bilingual')
  await win.click('[data-testid="ai-translate-run"]')
  await win.waitForFunction(() => window.__clPreview.editor.getState().project.tracks.some((t) => t.name === 'Captions (Spanish)'), null, { timeout: 30000 })
  s = await state()
  const capTrack = s.tracks.find((t) => t.name === 'Captions')
  const esTrack = s.tracks.find((t) => t.name === 'Captions (Spanish)')
  assert.ok(esTrack.subtitles, 'translation is a subtitle track')
  const times = (tid) => s.clips.filter((c) => c.trackId === tid).sort((a, b) => a.start - b.start).map((c) => [c.start, c.start + c.duration])
  assert.deepEqual(times(esTrack.id), times(capTrack.id), 'same cue times')
  const es = s.clips.filter((c) => c.trackId === esTrack.id).sort((a, b) => a.start - b.start)
  assert.equal(es[0].text.content, '[es] Test caption 1.')
  assert.ok(!capTrack.hidden, 'bilingual keeps the original visible')
  const orig = s.clips.filter((c) => c.trackId === capTrack.id).sort((a, b) => a.start - b.start)
  assert.ok(Math.abs(es[0].visual.transform.y - orig[0].visual.transform.y) > 0.03, 'the two lines are stacked, not on top of each other')
  await win.screenshot({ path: path.join(SP, '01-bilingual.png') })
  await undo()
  s = await state()
  assert.ok(!s.tracks.some((t) => t.name === 'Captions (Spanish)'), 'undo removes the translation')
  await win.selectOption('[data-testid="ai-translate-layout"]', 'replace')
  await win.click('[data-testid="ai-translate-run"]')
  await win.waitForFunction(() => window.__clPreview.editor.getState().project.tracks.some((t) => t.name === 'Captions (Spanish)'), null, { timeout: 30000 })
  s = await state()
  assert.equal(s.tracks.find((t) => t.name === 'Captions').hidden, true, 'translation only hides the original track')
  log('caption translation ok (bilingual, undo, translation only)')

  // ---- Natural voices ---------------------------------------------------------------------------
  assert.equal(await win.locator('[data-testid="ai-tts-add"]').count(), 0, 'no TTS without macOS voices or the Kokoro model')
  await win.click('[data-testid="ai-model-kokoro-82m"] button:has-text("Download")')
  await win.waitForSelector('[data-testid="ai-model-kokoro-82m"][data-installed="true"]', { timeout: 20000 })
  await win.waitForSelector('[data-testid="ai-tts-add"]')
  const opts = await win.$$eval('[data-testid="ai-voice"] option', (o) => o.map((x) => x.value))
  assert.ok(opts.includes('kokoro:af_heart') && opts.length >= 19, `natural voices listed: ${opts.length}`)
  await win.selectOption('[data-testid="ai-voice"]', 'kokoro:am_michael')
  await win.fill('[data-testid="ai-tts-text"]', 'Welcome to the match')
  await P(() => window.__clPreview.editor.getState().setPlayhead(500000))
  await win.click('[data-testid="ai-tts-add"]')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'audio' && c.start === 500000), null, { timeout: 30000 })
  s = await state()
  const speech = s.clips.find((c) => c.type === 'audio' && c.start === 500000)
  assert.ok(s.media[speech.mediaId].path.includes(path.join('Generated', 'Speech')), 'speech in Generated/Speech')
  assert.ok(Math.abs(speech.duration - 4 * 0.35e6) < 0.1e6, `stand-in voice length: ${speech.duration}`)
  log('natural voice text to speech ok')

  // ---- Body effect + reframe with the object model instead of the person model ------------------
  assert.ok(await win.isDisabled('[data-testid="ai-body-clone"]'), 'body effects need a cutout model')
  await win.click('[data-testid="ai-model-u2netp"] button:has-text("Download")')
  await win.waitForSelector('[data-testid="ai-model-u2netp"][data-installed="true"]', { timeout: 20000 })
  await P((id) => window.__clPreview.editor.getState().select([id]), videoClipId)
  const before = (await state()).clips.length
  await win.click('[data-testid="ai-body-clone"]')
  await win.waitForFunction((n) => Object.keys(window.__clPreview.editor.getState().project.clips).length >= n + 4, before, { timeout: 60000 })
  s = await state()
  const vgroup = s.clips.find((c) => c.id === videoClipId).groupId
  const clones = s.clips.filter((c) => c.groupId === vgroup && c.id !== videoClipId)
  assert.equal(clones.length, 4, 'player copy + 3 clones, grouped')
  assert.ok(clones.every((c) => s.media[c.mediaId].path.includes(path.join('Generated', 'Cutouts'))), 'built from the (object model) cutout')
  // t = 2 s: the box is at x 840..1080 (1920 canvas); the first clone stands 0.22 canvas widths to the right.
  const clonePx = await P(() => window.__clPreview.pixelAt(2e6, 960 + 422, 540))
  assert.ok(clonePx[0] > 120 && clonePx[2] < 140, `a clone of the player stands to the right: ${clonePx}`)
  await win.screenshot({ path: path.join(SP, '02-clone.png') })
  await undo()
  assert.equal((await state()).clips.length, before, 'undo removes the clones')
  log('Clone x3 with the object cutout model ok')

  await P((id) => window.__clPreview.editor.getState().select([id]), videoClipId)
  await win.selectOption('[data-testid="ai-reframe-aspect"]', '9:16')
  await win.click('[data-testid="ai-reframe-run"]')
  await win.waitForFunction((id) => (window.__clPreview.editor.getState().project.clips[id].keyframes['visual.transform.x'] ?? []).length >= 2, videoClipId, { timeout: 30000 })
  s = await state()
  const keys = s.clips.find((c) => c.id === videoClipId).keyframes['visual.transform.x']
  assert.ok(keys[keys.length - 1].value < keys[0].value - 0.2, `camera follows the subject right: ${keys.map((k) => k.value)}`)
  // Without the reframe the subject (source x 460..540 of 640) would be far off the 9:16 frame at 3.5 s.
  const row = []
  for (const x of [100, 300, 540, 800, 1000]) row.push(await P((x) => window.__clPreview.pixelAt(3.5e6, x, 960), x))
  assert.ok(row.some((px) => px[0] > 180 && px[2] < 90), `subject in the vertical frame at 3.5 s: ${JSON.stringify(row)}`)
  log('auto reframe with the object model ok')

  const unexpected = errors.filter((e) => !/Autofill|DevTools/.test(e))
  assert.deepEqual(unexpected, [], 'no renderer errors')
  console.log('3G AI E2E PASSED; screenshots in', SP)
  await app.close()
})().catch(async (e) => {
  console.error('3G AI E2E FAILED:', e)
  process.exit(1)
})
