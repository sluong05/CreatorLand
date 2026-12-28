/**
 * End-to-end test of the offline AI tools in the built Electron app: model
 * downloads (UI + marker files), auto captions, text to speech, voice changer,
 * background removal (VP9 alpha decoded by the real preview renderer) and auto
 * reframe, plus cancelling a job.
 *
 * Runs with CREATORLAND_AI_FAKE_ENGINES=1 (deterministic stand-in models,
 * src/main/ai/fakeEngines.ts) and a fake `say`, because CI can't download the
 * real models or run macOS voices. Everything else is real: the utility-process
 * worker, FFmpeg decoding/encoding, IPC, UI and the edits applied to the project.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/ai.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-ai-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
// 4 s: a red "person" moving left -> right over blue; sound at 0-1 s and 2-3.5 s.
run(['-f', 'lavfi', '-i', 'color=c=blue:s=640x360:r=25:d=4', '-f', 'lavfi', '-i', 'color=c=red:s=80x160:r=25:d=4',
  '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=48000:duration=4',
  '-filter_complex', "[0][1]overlay=x='40+t*120':y=100[v];[2]volume='if(lt(t,1)+between(t,2,3.5),0.8,0)':eval=frame[a]",
  '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', path.join(SP, 'talk.mp4')])
const fakeSay = path.join(SP, 'say')
fs.writeFileSync(fakeSay, `#!/bin/sh\nif [ "$1" = "-v" ] && [ "$2" = "?" ]; then echo "Samantha            en_US    # Hello"; echo "Daniel              en_GB    # Hello"; exit 0; fi\nout=""; while [ $# -gt 0 ]; do [ "$1" = "-o" ] && out="$2"; shift; done\n"${ff}" -v error -y -f lavfi -i sine=frequency=500:duration=1.5 -f wav "$out"\n`)
fs.chmodSync(fakeSay, 0o755)
const log = (...a) => console.log('STEP', ...a)

;(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.'],
    env: { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: path.join(SP, 'home'), CREATORLAND_MODELS: path.join(SP, 'models'), CREATORLAND_AI_FAKE_ENGINES: '1', CREATORLAND_SAY_BIN: fakeSay }
  })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 960))
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [path.join(SP, 'talk.mp4')])
  await win.click('text=Import')
  await win.waitForSelector('.media-card')
  await win.dblclick('.media-card:has-text("talk.mp4")')
  assert.equal(await win.locator('.clip').count(), 1)
  const P = (fn, arg) => win.evaluate(fn, arg)
  const state = () => P(() => {
    const s = window.__clPreview.editor.getState()
    return { clips: Object.values(s.project.clips), media: s.project.media, settings: s.project.settings, tracks: s.project.tracks }
  })
  const videoClipId = (await state()).clips[0].id
  const selectVideo = () => P((id) => window.__clPreview.editor.getState().select([id]), videoClipId)
  log('project ready')

  // ---- Models: optional, nothing installed until the user clicks Download.
  await win.click('.library__tab:has-text("AI")')
  await win.waitForSelector('[data-testid="ai-panel"]')
  for (const id of ['whisper-tiny', 'whisper-base', 'whisper-small', 'modnet']) {
    assert.equal(await win.getAttribute(`[data-testid="ai-model-${id}"]`, 'data-installed'), 'false', `${id} not installed at start`)
  }
  assert.ok(await win.isDisabled('[data-testid="ai-remove-bg"]'), 'cutout disabled without model')
  assert.equal(await win.locator('[data-testid="ai-generate-captions"]').count(), 0, 'captions need a model first')
  await win.screenshot({ path: path.join(SP, '01-ai-panel.png') })
  await win.click('[data-testid="ai-model-whisper-base"] button:has-text("Download")')
  await win.waitForSelector('[data-testid="ai-model-whisper-base"][data-installed="true"]', { timeout: 20000 })
  await win.click('[data-testid="ai-model-modnet"] button:has-text("Download")')
  await win.waitForSelector('[data-testid="ai-model-modnet"][data-installed="true"]', { timeout: 20000 })
  assert.ok(fs.existsSync(path.join(SP, 'models', '.installed', 'whisper-base.json')))
  log('downloads (test engines) installed whisper-base and modnet')

  // ---- Cancel: a job killed mid-way is reported cancelled and installs nothing.
  const cancelled = await P(async () => {
    const r = await window.creatorland.ai.startJob({ kind: 'download', modelId: 'whisper-small' }, 'Download small')
    await new Promise((res) => setTimeout(res, 30))
    await window.creatorland.ai.cancelJob(r.value.id)
    for (let i = 0; i < 100; i++) {
      const j = (await window.creatorland.ai.listJobs()).find((x) => x.id === r.value.id)
      if (j.state !== 'running' && j.state !== 'queued') return j.state
      await new Promise((res) => setTimeout(res, 50))
    }
    return 'timeout'
  })
  assert.equal(cancelled, 'cancelled')
  assert.equal(await P(async () => (await window.creatorland.ai.status()).models.find((m) => m.id === 'whisper-small').installed), false)
  log('cancel ok')

  // ---- Auto captions (whole timeline): two speech bursts -> two caption clips at 0 s and 2 s.
  await win.click('[data-testid="ai-generate-captions"]')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'text'), null, { timeout: 30000 })
  let s = await state()
  const caps = s.clips.filter((c) => c.type === 'text').sort((a, b) => a.start - b.start)
  assert.equal(caps.length, 2, 'two captions')
  assert.equal(caps[0].text.content, 'Test caption 1.')
  assert.ok(Math.abs(caps[0].start) < 0.15e6 && Math.abs(caps[0].start + caps[0].duration - 1e6) < 0.15e6, 'first caption 0-1 s')
  assert.ok(Math.abs(caps[1].start - 2e6) < 0.15e6 && Math.abs(caps[1].start + caps[1].duration - 3.5e6) < 0.15e6, 'second caption 2-3.5 s')
  assert.equal(s.tracks[0].kind, 'text', 'captions on a new top track')
  assert.equal(s.tracks[0].name, 'Captions')
  await win.screenshot({ path: path.join(SP, '02-captions.png') })
  log('auto captions ok')

  // ---- One press: select the clip, Ctrl/Cmd+P -> short captions in the Classic look, replacing the old ones; one undo step.
  await selectVideo()
  await win.evaluate(() => document.activeElement?.blur())
  await win.keyboard.press(process.platform === 'darwin' ? 'Meta+P' : 'Control+P')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'text' && c.text.fontFamily === 'Montserrat'), null, { timeout: 30000 })
  s = await state()
  const quick = s.clips.filter((c) => c.type === 'text').sort((a, b) => a.start - b.start)
  assert.deepEqual(quick.map((c) => c.text.content), ['Test caption 1.', 'Test caption 2.'], 'quick captions replaced the old ones')
  for (const c of quick) {
    assert.ok(c.text.stroke.enabled && !c.text.background.enabled && c.text.wordStyle.animation === 'none', 'white text, black outline, no box')
    assert.equal(c.visual.transform.y, 0.84, 'wide video: lower position')
  }
  await win.screenshot({ path: path.join(SP, '02b-quick-captions.png') })
  await P(() => window.__clPreview.editor.getState().undo())
  s = await state()
  assert.notEqual(s.clips.find((c) => c.type === 'text').text.fontFamily, 'Montserrat', 'one undo brings the earlier captions back')
  log('quick captions shortcut ok')

  // ---- Text to speech at the playhead, and for a selected caption.
  await win.fill('[data-testid="ai-tts-text"]', 'Game, set and match!')
  await win.selectOption('[data-testid="ai-voice"]', 'Daniel')
  await win.click('[data-testid="ai-tts-add"]')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'audio' && c.name.startsWith('Speech')), null, { timeout: 20000 })
  s = await state()
  const speech = s.clips.find((c) => c.type === 'audio')
  assert.ok(s.media[speech.mediaId].path.includes(path.join('home', 'Generated', 'Speech')), 'speech saved in Generated/Speech')
  assert.ok(Math.abs(speech.duration - 1.5e6) < 0.1e6, 'speech clip length')
  await P((id) => window.__clPreview.editor.getState().select([id]), caps[1].id)
  await win.click('[data-testid="ai-tts-selected"]')
  await win.waitForFunction((t) => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'audio' && c.start === t), caps[1].start, { timeout: 20000 })
  log('text to speech ok')

  // ---- Voice changer on the video's sound: a clip setting (non-destructive, AU-023), None removes it.
  await selectVideo()
  const plainRms = await P(() => window.__clPreview.mixRms(0, 900000))
  await win.click('[data-testid="ai-voice-robot"]')
  await win.waitForFunction((id) => window.__clPreview.editor.getState().project.clips[id].audio.voiceEffect?.preset === 'robot', videoClipId, { timeout: 20000 })
  s = await state()
  assert.equal(s.clips.find((c) => c.id === videoClipId).audioDetached, false, 'the sound stays on the video clip')
  const rms = await P(() => window.__clPreview.mixRms(0, 900000))
  assert.ok(rms[0] > 0.02, `processed voice is heard (rms ${rms[0]})`)
  await win.click('[data-testid="ai-voice-none"]')
  s = await state()
  assert.equal(s.clips.find((c) => c.id === videoClipId).audio.voiceEffect, null, 'None removes the effect without undo')
  const back = await P(() => window.__clPreview.mixRms(0, 900000))
  assert.ok(Math.abs(back[0] - plainRms[0]) < 1e-4, `original voice back (${back[0]} vs ${plainRms[0]})`)
  log('voice changer ok')

  // ---- Body effects: cutout copy above the clip with a neon outline; spotlight; afterimage trail.
  await selectVideo()
  const countClips = () => P(() => Object.keys(window.__clPreview.editor.getState().project.clips).length)
  const before = await countClips()
  await win.locator('[data-testid="ai-body-hue"]').fill('120')
  await win.click('[data-testid="ai-body-outline"]')
  await win.waitForFunction((n) => Object.keys(window.__clPreview.editor.getState().project.clips).length > n, before, { timeout: 60000 })
  s = await state()
  const outlined = s.clips.find((c) => c.visual?.effects?.some((e) => e.type === 'body-outline'))
  assert.ok(outlined, 'cutout copy with Body Outline added')
  assert.equal(outlined.visual.effects[0].params.hue, 120)
  assert.ok(s.media[outlined.mediaId].path.endsWith('.webm'), 'player layer uses the cutout')
  assert.ok(s.media[s.clips.find((c) => c.id === videoClipId).mediaId].path.endsWith('talk.mp4'), 'original clip keeps its footage')
  assert.ok(outlined.groupId && outlined.groupId === s.clips.find((c) => c.id === videoClipId).groupId, 'grouped with the clip')
  // t = 0: red box spans x 120..360, y 300..780 on the 1920x1080 canvas. Just right of it the blue background turns green.
  const edge = await P(() => window.__clPreview.pixelAt(0, 364, 540))
  const inner = await P(() => window.__clPreview.pixelAt(0, 240, 540))
  const far = await P(() => window.__clPreview.pixelAt(0, 1500, 540))
  assert.ok(edge[1] > 150 && edge[1] > edge[2], `green outline next to the player: ${edge}`)
  assert.ok(inner[0] > 180 && inner[1] < 90, `player untouched: ${inner}`)
  assert.ok(far[2] > 180 && far[1] < 80, `background far away untouched: ${far}`)
  await win.screenshot({ path: path.join(SP, '02b-body-outline.png') })
  await P(() => window.__clPreview.editor.getState().undo())
  assert.equal(await countClips(), before, 'undo removes the body effect')
  log('body outline ok')

  await selectVideo()
  const blueBefore = await P(() => window.__clPreview.pixelAt(0, 1500, 540))
  await win.click('[data-testid="ai-body-spotlight"]')
  await win.waitForFunction((n) => Object.keys(window.__clPreview.editor.getState().project.clips).length > n, before, { timeout: 60000 })
  const spotBg = await P(() => window.__clPreview.pixelAt(0, 1500, 540))
  const spotPlayer = await P(() => window.__clPreview.pixelAt(0, 240, 540))
  assert.ok(spotBg[2] < blueBefore[2] * 0.6 && Math.abs(spotBg[2] - spotBg[0]) < 60, `background darker and grey: ${blueBefore} -> ${spotBg}`)
  assert.ok(spotPlayer[0] > 180 && spotPlayer[1] < 90 && spotPlayer[2] < 90, `player keeps its colour: ${spotPlayer}`)
  await win.screenshot({ path: path.join(SP, '02c-body-spotlight.png') })
  await P(() => window.__clPreview.editor.getState().undo())
  log('spotlight ok')

  await selectVideo()
  const trailBg = await P(() => window.__clPreview.pixelAt(2e6, 820, 540))
  await win.click('[data-testid="ai-body-trail"]')
  await win.waitForFunction((n) => Object.keys(window.__clPreview.editor.getState().project.clips).length >= n + 4, before, { timeout: 60000 })
  // t = 2 s: the box spans x 840..1080; a ghost from ~0.1 s earlier shows just left of it.
  const ghost = await P(() => window.__clPreview.pixelAt(2e6, 820, 540))
  assert.ok(ghost[0] > trailBg[0] + 40, `ghost of the player trails behind: ${trailBg} -> ${ghost}`)
  await win.screenshot({ path: path.join(SP, '02d-body-trail.png') })
  await P(() => window.__clPreview.editor.getState().undo())
  assert.equal(await countClips(), before)
  log('afterimage trail ok')

  // ---- Remove background: clip switches to a VP9-alpha WebM; the canvas colour shows through.
  await P(() => window.__clPreview.editor.getState().apply('bg', (p) => { p.settings.background = { type: 'color', color: '#ffff00' } }))
  await selectVideo()
  await win.click('[data-testid="ai-remove-bg"]')
  // MK-012: non-destructive. The clip keeps its media (and sound); visual.cutout points at the render.
  const mediaBefore = (await state()).clips.find((c) => c.id === videoClipId).mediaId
  await win.waitForFunction((id) => !!window.__clPreview.editor.getState().project.clips[id].visual.cutout?.path, videoClipId, { timeout: 60000 })
  s = await state()
  const cutClip = s.clips.find((c) => c.id === videoClipId)
  assert.equal(cutClip.mediaId, mediaBefore, 'original media kept')
  assert.ok(cutClip.visual.cutout.path.endsWith('.webm') && cutClip.visual.cutout.path.includes(path.join('Generated', 'Cutouts')), 'cutout saved in Generated/Cutouts')
  assert.ok(s.media[mediaBefore].hasAudio, 'clip keeps the sound (original media)')
  // Project is 1920x1080, source 640x360 -> x3. At t=0 the red box spans x 40..120, y 100..260 (source px).
  const person = await P(() => window.__clPreview.pixelAt(0, 80 * 3, 180 * 3))
  const background = await P(() => window.__clPreview.pixelAt(0, 500 * 3, 50 * 3))
  assert.ok(person[0] > 180 && person[2] < 90, `person kept: ${person}`)
  assert.ok(background[0] > 200 && background[1] > 200 && background[2] < 80, `background transparent (canvas yellow shows): ${background}`)
  await win.screenshot({ path: path.join(SP, '03-cutout.png') })
  log('background removal ok')

  // ---- Auto reframe to 9:16: canvas changes, camera keyframes follow the subject to the right.
  await selectVideo()
  await win.selectOption('[data-testid="ai-reframe-aspect"]', '9:16')
  await win.click('[data-testid="ai-reframe-run"]')
  await win.waitForFunction((id) => (window.__clPreview.editor.getState().project.clips[id].keyframes['visual.transform.x'] ?? []).length >= 2, videoClipId, { timeout: 30000 })
  s = await state()
  assert.equal(s.settings.width, 1080)
  assert.equal(s.settings.height, 1920)
  const vclip = s.clips.find((c) => c.id === videoClipId)
  const keys = vclip.keyframes['visual.transform.x']
  assert.equal(vclip.visual.fit, 'fill')
  assert.ok(keys[keys.length - 1].value < keys[0].value - 0.2, `camera pans right: ${keys.map((k) => k.value)}`)
  // The person stays near the middle of the vertical frame: sample a pixel at the centre at t=0 and t=3.5s.
  for (const t of [0.5e6, 3.5e6]) {
    const px = await P((t) => window.__clPreview.pixelAt(t, 540, 960), t)
    assert.ok(px[0] > 180 && px[2] < 90, `subject centred at ${t / 1e6}s: ${px}`)
  }
  await win.screenshot({ path: path.join(SP, '04-reframe.png') })
  log('auto reframe ok')

  const unexpected = errors.filter((e) => !/Autofill|DevTools/.test(e))
  assert.deepEqual(unexpected, [], 'no renderer errors')
  console.log('AI E2E PASSED; screenshots in', SP)
  await app.close()
})().catch(async (e) => {
  console.error('AI E2E FAILED:', e)
  process.exit(1)
})
