/**
 * End-to-end test of stream 4c (speech) in the built Electron app, with the
 * test stand-in engines (the real Whisper / Spleeter models are checked by the
 * opt-in unit tests, see tests/main/sherpaWhisper.test.ts and spleeter.test.ts):
 *
 *  - speech models are offered from github.com (sherpa-onnx release, pinned);
 *  - AI-006 / TX-046 / AU-054: auto captions with "Keep filler words" put the
 *    hesitations into the word-timed captions; Smart cut finds and removes
 *    exactly those spans in one undo step;
 *  - AU-020: a clip's "Voice / music" setting removes the vocals (or keeps
 *    only the voice) non-destructively: full mix while the model is missing,
 *    separated once it is installed, the same in the preview mix and the
 *    exported WAV; undo / redo; saved with the project.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/4c-speech.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-4c-speech-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
// 4 s of picture with "speech" (loud) at 0-1.5 s and 2-3.5 s.
run(['-f', 'lavfi', '-i', 'color=c=0x101830:s=640x360:r=30:d=4', '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=48000:duration=4',
  '-filter_complex', "[1]volume='if(lt(t,1.5)+between(t,2,3.5),0.8,0)':eval=frame[a]",
  '-map', '0:v', '-map', '[a]', '-vf', 'format=yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:v', 'libx264', '-c:a', 'aac', '-shortest', path.join(SP, 'talk.mp4')])
// A "song": 100 Hz (the band) + 1 kHz (the voice, for the stand-in separator), 0.3 each.
run(['-f', 'lavfi', '-i', 'aevalsrc=0.3*sin(2*PI*100*t)+0.3*sin(2*PI*1000*t)|0.3*sin(2*PI*100*t)+0.3*sin(2*PI*1000*t):s=48000:d=4', '-c:a', 'pcm_s16le', path.join(SP, 'song.wav')])
const log = (...a) => console.log('STEP', ...a)

/** Amplitude of a tone in mono f32 samples at 48 kHz (by correlation). */
function toneLevel(x, freq, from = 0, to = x.length) {
  let c = 0
  let s = 0
  for (let i = from; i < to; i++) {
    c += x[i] * Math.cos((2 * Math.PI * freq * i) / 48000)
    s += x[i] * Math.sin((2 * Math.PI * freq * i) / 48000)
  }
  return (2 * Math.hypot(c, s)) / (to - from)
}

;(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.'],
    env: { ...process.env, XDG_CONFIG_HOME: path.join(SP, 'xdg'), CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: path.join(SP, 'home'), CREATORLAND_MODELS: path.join(SP, 'models'), CREATORLAND_AI_FAKE_ENGINES: '1' }
  })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [path.join(SP, 'talk.mp4'), path.join(SP, 'song.wav')])
  await win.click('text=Import')
  await win.waitForSelector('.media-card:has-text("song.wav")')
  const P = (fn, arg) => win.evaluate(fn, arg)
  const state = () => P(() => window.__clPreview.editor.getState())
  const ofType = (t) => P((t) => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === t).sort((a, b) => a.start - b.start), t)
  const total = (cs) => cs.reduce((a, c) => a + c.duration, 0)
  const send = (cmd) => app.evaluate(({ BrowserWindow }, cmd) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', cmd), cmd)
  const undo = async () => {
    await P(() => document.activeElement && document.activeElement.blur && document.activeElement.blur())
    await send('undo')
  }
  const redo = async () => {
    await P(() => document.activeElement && document.activeElement.blur && document.activeElement.blur())
    await send('redo')
  }
  const select = (ids) => P((ids) => window.__clPreview.editor.getState().select(ids), ids)
  await win.dblclick('.media-card:has-text("talk.mp4")')
  const talk = (await ofType('video'))[0]
  assert.ok(talk, 'talk clip added')

  // ---- Speech models come from GitHub (pinned sherpa-onnx release).
  await win.click('.library__tab:has-text("AI")')
  const row = win.locator('[data-testid="ai-model-whisper-base"]')
  assert.ok((await row.textContent()).includes('from github.com'), 'Whisper is downloaded from github.com')
  assert.ok((await row.textContent()).includes('MIT'), 'licence shown')
  assert.ok((await win.locator('[data-testid="ai-model-spleeter-2stems"]').textContent()).includes('from github.com'))
  await win.click('[data-testid="ai-model-whisper-base"] button:has-text("Download")')
  await win.waitForSelector('[data-testid="ai-model-whisper-base"][data-installed="true"]', { timeout: 20000 })
  log('speech model installed (test engines), source github.com')

  // ---- AI-006: captions that keep the filler words, then remove them with Smart cut.
  await win.check('[data-testid="ai-caption-fillers"]')
  await win.click('[data-testid="ai-generate-captions"]')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'text').length === 2, null, { timeout: 30000 })
  let caps = await ofType('text')
  assert.deepEqual(caps.map((c) => c.text.content), ['Um, test caption 1.', 'Um, test caption 2.'])
  assert.deepEqual(caps[0].text.words.map((w) => w.text), ['Um,', 'test', 'caption', '1.'])
  const umSpans = caps.map((c) => c.text.words[0].end - c.text.words[0].start)
  log('verbatim captions', JSON.stringify(caps.map((c) => c.text.words[0])))
  await win.click('.library__tab:has-text("Smart cut")')
  await select([talk.id])
  await win.click('[data-testid="transcript-find-fillers"]')
  await win.waitForSelector('[data-testid="transcript-filler-count"][data-count="2"]')
  await win.screenshot({ path: path.join(SP, '01-fillers.png') })
  await win.click('[data-testid="transcript-remove-fillers"]')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'text').every((c) => !/^Um/.test(c.text.content)))
  const removed = 4e6 - total(await ofType('video'))
  log('fillers removed', removed, 'expected', umSpans)
  assert.ok(Math.abs(removed - (umSpans[0] + umSpans[1])) < 70_000, `exactly the two "um" spans were cut (${removed})`)
  caps = await ofType('text')
  assert.deepEqual(caps.map((c) => c.text.content), ['test caption 1.', 'test caption 2.'], 'captions lost the fillers')
  await undo()
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'text').every((c) => /^Um/.test(c.text.content)))
  assert.equal(total(await ofType('video')), 4e6, 'one undo restores the video')
  log('filler removal + undo ok')

  // ---- AU-020: remove vocals from the song (preview mix + export), non-destructively.
  await P(() => window.__clPreview.editor.getState().setPlayhead(10e6))
  await win.click('.library__tab:has-text("Media")')
  await win.dblclick('.media-card:has-text("song.wav")')
  const song = (await ofType('audio')).find((c) => c.start === 10e6)
  assert.ok(song, 'song clip added at 10 s')
  await select([song.id])
  await win.waitForSelector('[data-testid="audio-stem"]')
  const mixRms = () => P(() => window.__clPreview.mixRms(10.2e6, 13.8e6)).then((r) => r[0])
  const full = await mixRms()
  assert.ok(Math.abs(full - 0.3) < 0.02, `full mix ${full}`)
  await win.selectOption('[data-testid="audio-stem"]', 'music')
  await win.waitForFunction((id) => window.__clPreview.editor.getState().project.clips[id].audio.stem === 'music', song.id)
  await win.waitForSelector('[data-testid="audio-stem-missing"]')
  const missing = await mixRms()
  assert.ok(Math.abs(missing - full) < 0.01, `model missing: the full mix plays (${missing})`)
  log('stem set without model: full mix', missing.toFixed(3))
  await win.click('.library__tab:has-text("AI")')
  await win.click('[data-testid="ai-model-spleeter-2stems"] button:has-text("Download")')
  await win.waitForSelector('[data-testid="ai-model-spleeter-2stems"][data-installed="true"]', { timeout: 20000 })
  await win.waitForSelector('[data-testid="audio-stem-missing"]', { state: 'detached', timeout: 10000 })
  let music = 0
  for (let i = 0; i < 120; i++) {
    music = await mixRms()
    if (Math.abs(music - 0.212) < 0.02) break
    await win.waitForTimeout(500)
  }
  assert.ok(Math.abs(music - 0.3 / Math.SQRT2) < 0.02, `remove vocals: only the 100 Hz band remains in the preview mix (${music})`)
  log('preview mix after separation', music.toFixed(3))
  await win.screenshot({ path: path.join(SP, '02-remove-vocals.png') })

  // Export the song range as WAV: the voice (1 kHz) is gone, the band (100 Hz) stays.
  const exportWav = async (name, a, b) => {
    const file = path.join(SP, `${name}.wav`)
    await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, file)
    const r = await P(async ([a, b, name]) => {
      const s = { ...window.__clExport.defaults(a, b), format: 'wav', audioCodec: 'pcm' }
      const outputPath = await window.creatorland.export.chooseOutput(name, s.format)
      return window.creatorland.export.start(window.__clExport.project(), { ...s, outputPath })
    }, [a, b, name])
    assert.ok(r.ok, r.error)
    for (const t0 = Date.now(); ; ) {
      const done = await P(async (n) => (await window.creatorland.export.list()).history.find((j) => j.name === n), `${name}.wav`)
      if (done) { assert.equal(done.state, 'done', `export: ${done.error}`); break }
      if (Date.now() - t0 > 180000) throw new Error('export timed out')
      await win.waitForTimeout(250)
    }
    const pcm = execFileSync(ff, ['-v', 'error', '-i', file, '-f', 'f32le', '-ac', '1', '-ar', '48000', 'pipe:1'], { maxBuffer: 1 << 28 })
    return new Float32Array(pcm.buffer, pcm.byteOffset, pcm.length / 4)
  }
  let x = await exportWav('karaoke', 10e6, 14e6)
  let band = toneLevel(x, 100, 9600, x.length - 9600)
  let voice = toneLevel(x, 1000, 9600, x.length - 9600)
  log('export remove vocals: 100 Hz', band.toFixed(3), '1 kHz', voice.toFixed(4))
  assert.ok(band > 0.25, `band kept in export (${band})`)
  assert.ok(voice < 0.01, `voice removed in export (${voice})`)

  // Isolate voice: the opposite.
  await win.selectOption('[data-testid="audio-stem"]', 'vocals')
  await win.waitForFunction((id) => window.__clPreview.editor.getState().project.clips[id].audio.stem === 'vocals', song.id)
  x = await exportWav('acapella', 10e6, 14e6)
  band = toneLevel(x, 100, 9600, x.length - 9600)
  voice = toneLevel(x, 1000, 9600, x.length - 9600)
  log('export isolate voice: 100 Hz', band.toFixed(4), '1 kHz', voice.toFixed(3))
  assert.ok(voice > 0.25 && band < 0.01, 'only the voice in export')

  // Undo / redo, and the original file is untouched.
  await undo()
  await win.waitForFunction((id) => window.__clPreview.editor.getState().project.clips[id].audio.stem === 'music', song.id)
  await undo()
  await win.waitForFunction((id) => !window.__clPreview.editor.getState().project.clips[id].audio.stem, song.id)
  const back = await mixRms()
  assert.ok(Math.abs(back - full) < 0.01, `undo: full mix again (${back})`)
  await redo()
  await win.waitForFunction((id) => window.__clPreview.editor.getState().project.clips[id].audio.stem === 'music', song.id)
  const orig = execFileSync(ff, ['-v', 'error', '-i', path.join(SP, 'song.wav'), '-f', 'f32le', '-ac', '1', 'pipe:1'], { maxBuffer: 1 << 26 })
  const o = new Float32Array(orig.buffer, orig.byteOffset, orig.length / 4)
  assert.ok(toneLevel(o, 1000) > 0.25, 'the original file still has the voice')
  log('undo / redo ok; original untouched')

  // Saved with the project.
  await send('save')
  await win.waitForFunction(() => !document.querySelector('.project-name__dirty'), null, { timeout: 15000 })
  const find = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? find(path.join(d, e.name)) : e.name.endsWith('.cland') ? [path.join(d, e.name)] : []))
  const files = find(path.join(SP, 'home'))
  assert.equal(files.length, 1, 'project saved')
  const saved = JSON.parse(fs.readFileSync(files[0], 'utf8'))
  assert.equal(saved.clips[song.id].audio.stem, 'music', 'stem saved in the project')
  log('saved', files[0])

  const relevant = errors.filter((x) => !/Autofill|DevTools/.test(x))
  assert.deepEqual(relevant, [], 'no renderer errors')
  console.log('4C SPEECH E2E PASSED', SP)
  await app.close()
})().catch(async (e) => {
  console.error(e)
  process.exit(1)
})
