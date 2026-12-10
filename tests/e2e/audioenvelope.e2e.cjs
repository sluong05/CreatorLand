/**
 * End-to-end test of audio on the timeline (stream 1D): the volume line and
 * fade handles on clips, the waveform following the envelope, audio
 * crossfades under video transitions, and pan / channel select. Edits go
 * through the real timeline and properties UI; results are measured on the
 * offline mix (`__clPreview.mixRms`, the export mixer) and on exported WAV
 * files decoded with FFmpeg.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/audioenvelope.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-audioenv-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
// lavfi sine amplitude is 1/8: RMS 0.125/√2 per channel (mono is upmixed at full level).
const TONE = 0.125 / Math.SQRT2
const sine = (f, d) => `sine=frequency=${f}:sample_rate=48000:duration=${d}`
run(['-f', 'lavfi', '-i', sine(1000, 6), path.join(SP, 'tone.wav')])
// Stereo file: 1 kHz on the left channel, silence on the right (a lav mic on L).
run(['-f', 'lavfi', '-i', "aevalsrc='0.125*sin(2*PI*1000*t)|0':s=48000:d=4", path.join(SP, 'lavmic.wav')])
const cam = (name, f) =>
  run(['-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30:duration=6', '-f', 'lavfi', '-i', sine(f, 6), '-vf', 'format=yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-b:a', '192k', '-shortest', path.join(SP, name)])
cam('camA.mp4', 1000)
cam('camB.mp4', 440)
const log = (...a) => console.log('STEP', ...a)
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: got ${a}, expected ${b} ±${tol}`)
const db = (x) => 20 * Math.log10(x)
const S = (s) => Math.round(s * 1e6)

;(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '.'],
    // Own config dir: the single-instance lock lives there, so parallel e2e runs don't collide.
    env: { ...process.env, XDG_CONFIG_HOME: path.join(SP, 'config'), CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: path.join(SP, 'home') }
  })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  const names = ['tone.wav', 'lavmic.wav', 'camA.mp4', 'camB.mp4']
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, names.map((f) => path.join(SP, f)))
  await win.click('text=Import')
  await win.waitForSelector(`.media-card >> nth=${names.length - 1}`)
  log('imported', names.length, 'files')

  const P = (fn, arg) => win.evaluate(fn, arg)
  const state = () => P(() => { const s = window.__clPreview.editor.getState(); return JSON.parse(JSON.stringify({ project: s.project, playhead: s.playhead })) })
  const mix2 = (a, b) => P(([a, b]) => window.__clPreview.mixRms(a, b), [S(a), S(b)])
  const mix = async (a, b) => (await mix2(a, b))[0]
  const reset = () => P(() => window.__clPreview.editor.getState().apply('reset', (p) => {
    for (const id of Object.keys(p.clips)) delete p.clips[id]
    for (const id of Object.keys(p.transitions)) delete p.transitions[id]
  }))
  const add = async (name, t = 0) => {
    await P(([t]) => window.__clPreview.editor.getState().setPlayhead(t), [S(t)])
    await win.dblclick(`.media-card:has-text("${name}")`)
    const s = await state()
    const clip = Object.values(s.project.clips).find((c) => c.start === S(t) && s.project.media[c.mediaId].name === name)
    assert.ok(clip, `clip for ${name} added`)
    await P(([id]) => window.__clPreview.editor.getState().select([id]), [clip.id])
    await win.waitForSelector('[data-testid="audio-props"]')
    return clip.id
  }
  const exportWav = async (name, a, b) => {
    const out = path.join(SP, 'out')
    fs.mkdirSync(out, { recursive: true })
    const file = path.join(out, `${name}.wav`)
    await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, file)
    await P(async ([a, b, name]) => {
      const s = { ...window.__clExport.defaults(a, b), format: 'wav', audioCodec: 'pcm' }
      const outputPath = await window.creatorland.export.chooseOutput(name, s.format)
      return window.creatorland.export.start(window.__clExport.project(), { ...s, outputPath })
    }, [S(a), S(b), name])
    for (const t0 = Date.now(); ; ) {
      const done = await P(async (n) => (await window.creatorland.export.list()).history.find((j) => j.name === n), `${name}.wav`)
      if (done) { assert.equal(done.state, 'done', `export: ${done.error}`); break }
      if (Date.now() - t0 > 180000) throw new Error('export timed out')
      await win.waitForTimeout(250)
    }
    const pcm = execFileSync(ff, ['-v', 'error', '-i', file, '-f', 'f32le', '-ac', '2', '-ar', '48000', 'pipe:1'], { maxBuffer: 1 << 28 })
    const f = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.length / 4)
    /** RMS of channel ch over [a, b) seconds of the export. */
    return (ch, a, b) => {
      let s = 0
      let n = 0
      for (let i = Math.round(a * 48000); i < Math.round(b * 48000); i++) { s += f[i * 2 + ch] ** 2; n++ }
      return Math.sqrt(s / Math.max(1, n))
    }
  }
  const envBox = async (id) => win.locator(`.clip[data-clip-id="${id}"] [data-testid="clip-envelope"]`).boundingBox()
  const pps = async (id) => {
    const s = await state()
    return (await win.locator(`.clip[data-clip-id="${id}"]`).boundingBox()).width / (s.project.clips[id].duration / 1e6)
  }

  // ---- 1. Volume line: drag it down to -6 dB (dB readout, one undo step, mix -6 dB).
  const toneId = await add('tone.wav')
  near(await mix(1, 2), TONE, 0.004, 'tone at unity')
  let b = await envBox(toneId)
  // Line positions follow core/audio/envelope.ts dbToLinePos: 0 dB at 75 % of the height, -48 dB at the bottom.
  const lineY = (db) => b.y + (1 - (db >= 0 ? 0.75 : (0.75 * (db + 48)) / 48)) * b.height
  const x = b.x + b.width / 2
  await win.mouse.move(x, lineY(0))
  await win.mouse.down()
  await win.mouse.move(x, lineY(-3), { steps: 3 })
  await win.mouse.move(x, lineY(-6), { steps: 3 })
  const tip = await win.textContent('[data-testid="clip-envelope-tip"]')
  await win.mouse.up()
  let s = await state()
  const vol = s.project.clips[toneId].audio.volume
  console.log('volume after drag', vol, db(vol).toFixed(2), 'dB, readout', tip)
  near(db(vol), -6, 0.75, 'line drag sets about -6 dB')
  assert.match(tip, /^-\d+\.\d dB$/, 'dB readout while dragging')
  near(Number(tip.replace(' dB', '')), db(vol), 0.06, 'readout matches the value')
  near(db((await mix(1, 2)) / TONE), db(vol), 0.2, 'mix follows the line')
  assert.equal(await P(() => window.__clPreview.editor.getState().undo()), 'Clip volume', 'one undo step: Clip volume')
  s = await state()
  assert.equal(s.project.clips[toneId].audio.volume, 1, 'undo restores unity')
  log('volume line ok')

  // ---- 1b. With volume keyframes the line is drawn through them, and a drag moves the whole envelope.
  await P((id) => window.__clPreview.editor.getState().apply('test', (p) => {
    const c = p.clips[id]
    c.keyframes['audio.volume'] = [{ id: 'k1', time: 1e6, value: 1, easing: 'linear' }, { id: 'k2', time: 3e6, value: 0.25, easing: 'linear' }]
  }), toneId)
  const pts = await P((id) => document.querySelector(`.clip[data-clip-id="${id}"] .clip-env__line`).getAttribute('points'), toneId)
  const ys = pts.split(' ').map((q) => Number(q.split(',')[1]))
  assert.ok(Math.max(...ys) - Math.min(...ys) > 5, 'envelope line follows the keyframes')
  b = await envBox(toneId)
  const px = await pps(toneId)
  await win.mouse.move(b.x + 0.5 * px, lineY(0))
  await win.mouse.down()
  await win.mouse.move(b.x + 0.5 * px, lineY(-6), { steps: 4 })
  await win.mouse.up()
  s = await state()
  const ks = s.project.clips[toneId].keyframes['audio.volume']
  near(db(ks[0].value), db(s.project.clips[toneId].audio.volume) , 0.01, 'static volume moved with the keys')
  near(db(ks[1].value) - db(ks[0].value), db(0.25), 0.05, 'keys keep their relative levels')
  near(db(ks[0].value), -6, 0.75, 'envelope lowered by ~6 dB')
  await P(() => window.__clPreview.editor.getState().undo())
  await P((id) => window.__clPreview.editor.getState().apply('test', (p) => { p.clips[id].keyframes = {} }), toneId)
  log('volume line with keyframes ok')

  // ---- 2. Fade handles: drag the fade-in handle 1 s right and the fade-out handle 0.5 s left.
  await P(([id]) => window.__clPreview.editor.getState().select([id]), [toneId])
  const dragHandle = async (sel, dx) => {
    const h = await win.locator(`.clip[data-clip-id="${toneId}"] [data-testid="${sel}"]`).boundingBox()
    await win.mouse.move(h.x + h.width / 2, h.y + h.height / 2)
    await win.mouse.down()
    await win.mouse.move(h.x + h.width / 2 + dx / 2, h.y + h.height / 2, { steps: 3 })
    await win.mouse.move(h.x + h.width / 2 + dx, h.y + h.height / 2, { steps: 3 })
    const t = await win.textContent('[data-testid="clip-envelope-tip"]')
    await win.mouse.up()
    return t
  }
  const p1 = await pps(toneId)
  const fadeTip = await dragHandle('fade-in-handle', p1 * 1)
  s = await state()
  assert.equal(s.project.clips[toneId].audio.fadeIn, 1000000, 'fade-in handle sets 1.0 s')
  assert.equal(fadeTip, 'Fade in 1.00 s', 'fade readout')
  assert.equal(await P(() => window.__clPreview.editor.getState().undo()), 'Fade in', 'fade drag is one undo step')
  await P(() => window.__clPreview.editor.getState().redo())
  await dragHandle('fade-out-handle', -p1 * 0.5)
  s = await state()
  assert.equal(s.project.clips[toneId].audio.fadeOut, 500000, 'fade-out handle sets 0.5 s')
  // Shown in Properties.
  const fadeField = await win.locator('[data-testid="audio-props"] .num-field', { hasText: 'Fade in' }).locator('input').inputValue()
  near(Number(fadeField), 1, 0.001, 'Properties shows the fade-in')
  // Linear 1 s fade: RMS over the first 0.5 s = TONE × sqrt(mean(t²)) = TONE × 0.2887.
  near(await mix(0, 0.5), TONE * 0.2887, 0.003, 'fade-in shape in the mix')
  near(await mix(5.75, 6), TONE * 0.2887, 0.004, 'fade-out shape in the mix')
  const cb = await win.locator(`.clip[data-clip-id="${toneId}"]`).boundingBox()
  await win.screenshot({ path: path.join(SP, 'audioenvelope-fades.png'), clip: { x: cb.x - 4, y: cb.y - 4, width: cb.width + 8, height: cb.height + 8 } })
  // Ramps drawn on the clip.
  assert.equal(await win.locator(`.clip[data-clip-id="${toneId}"] .clip-env__fade`).count(), 2, 'both fade ramps drawn')
  // Fades can't overlap: dragging the fade-in far right stops at the fade-out.
  await dragHandle('fade-in-handle', p1 * 20)
  s = await state()
  assert.equal(s.project.clips[toneId].audio.fadeIn, s.project.clips[toneId].duration - 500000, 'fade-in clamps at the fade-out')
  await P(() => window.__clPreview.editor.getState().undo())
  log('fade handles ok')

  // ---- 3. Waveform follows the envelope: the 1 s fade-in starts from nothing.
  await win.waitForSelector(`.clip[data-clip-id="${toneId}"] canvas.clip__wave`)
  await win.waitForTimeout(200)
  const cols = await P((id) => {
    const cv = document.querySelector(`.clip[data-clip-id="${id}"] canvas.clip__wave`)
    const ctx = cv.getContext('2d')
    const { width, height } = cv
    const d = ctx.getImageData(0, 0, width, height).data
    const col = (x) => { let n = 0; for (let y = 0; y < height; y++) if (d[(y * width + x) * 4 + 3] > 0) n++; return n }
    return { start: col(1), mid: col(Math.floor(width / 2)), height }
  }, toneId)
  console.log('waveform columns', JSON.stringify(cols))
  assert.ok(cols.start < cols.mid * 0.25, `waveform rises from silence under the fade-in (${cols.start} vs ${cols.mid})`)
  log('waveform follows envelope ok')

  // ---- 4. Export: fades in the exported WAV match the mix.
  let wav = await exportWav('fades', 0, 6)
  near(wav(0, 0, 0.5), TONE * 0.2887, 0.004, 'export: fade-in shape')
  near(wav(0, 1.5, 2.5), TONE, 0.004, 'export: full level after the fade')
  near(wav(0, 5.75, 6), TONE * 0.2887, 0.005, 'export: fade-out shape')
  log('export fades ok')

  // ---- 5. Pan and channel select (Properties): L-tone / R-silence file.
  await reset()
  const lrId = await add('lavmic.wav')
  let [l, r] = await mix2(1, 2)
  near(l, TONE, 0.004, 'left tone')
  near(r, 0, 0.001, 'right silent')
  await win.selectOption('[data-testid="channel-mode"]', 'left')
  ;[l, r] = await mix2(1, 2)
  near(l, TONE, 0.004, 'left only: L')
  near(r, TONE, 0.004, 'left only: equal L and R')
  await win.selectOption('[data-testid="channel-mode"]', 'mono')
  ;[l, r] = await mix2(1, 2)
  near(l, TONE / 2, 0.003, 'mono mix: L')
  near(r, TONE / 2, 0.003, 'mono mix: R')
  await win.selectOption('[data-testid="channel-mode"]', 'swap')
  ;[l, r] = await mix2(1, 2)
  near(l, 0, 0.001, 'swap: L silent')
  near(r, TONE, 0.004, 'swap: R has the tone')
  await win.selectOption('[data-testid="channel-mode"]', 'left')
  const panInput = win.locator('[data-testid="audio-pan"] .num-field', { hasText: 'Pan' }).locator('input')
  await panInput.fill('-100')
  await panInput.press('Enter')
  ;[l, r] = await mix2(1, 2)
  near(r, 0, 0.001, 'pan -1 silences R')
  near(l, 2 * TONE, 0.008, 'pan -1: both channels on the left')
  await panInput.fill('100')
  await panInput.press('Enter')
  ;[l, r] = await mix2(1, 2)
  near(l, 0, 0.001, 'pan +1 silences L')
  s = await state()
  assert.equal(s.project.clips[lrId].audio.pan, 1)
  assert.equal(s.project.clips[lrId].audio.channels, 'left')
  // Pan keyframes: hard left at 0 s, hard right at 2 s → centred at 1 s.
  await P((id) => window.__clPreview.editor.getState().apply('test', (p) => {
    p.clips[id].keyframes['audio.pan'] = [{ id: 'p1', time: 0, value: -1, easing: 'linear' }, { id: 'p2', time: 2e6, value: 1, easing: 'linear' }]
  }), lrId)
  ;[l, r] = await mix2(0.98, 1.02)
  near(l / r, 1, 0.05, 'pan keyframes: centred halfway')
  ;[l, r] = await mix2(0.05, 0.15)
  assert.ok(r < l * 0.25, `pan keyframes: left at the start (${l}, ${r})`)
  wav = await exportWav('pan', 0, 3)
  assert.ok(wav(1, 0.05, 0.15) < wav(0, 0.05, 0.15) * 0.25, 'export: pan keyframes start on the left')
  near(wav(0, 0.98, 1.02) / wav(1, 0.98, 1.02), 1, 0.06, 'export: centred halfway')
  assert.ok(wav(0, 2.5, 2.9) < 0.002 && wav(1, 2.5, 2.9) > TONE, 'export: right at the end')
  await P((id) => window.__clPreview.editor.getState().apply('test', (p) => { p.clips[id].keyframes = {} }), lrId)
  log('pan and channels ok')

  // ---- 6. Crossfade under a video transition (both clips trimmed so they have handles).
  await reset()
  const aId = await add('camA.mp4')
  const bId = await add('camB.mp4', 3)
  await P((ids) => window.__clPreview.editor.getState().apply('test', (p) => {
    const [a, b] = ids.map((id) => p.clips[id])
    b.trackId = a.trackId
    Object.assign(a, { start: 0, sourceIn: 1e6, duration: 3e6 })
    Object.assign(b, { start: 3e6, sourceIn: 1e6, duration: 3e6 })
  }), [aId, bId])
  // Hard cut first: A's audio stops at 3 s.
  await P((id) => window.__clPreview.editor.getState().apply('test', (p) => { p.clips[id].audio.muted = true }), bId)
  assert.ok((await mix(3.1, 3.4)) < 0.001, 'no transition: A stops at the cut')
  await P((ids) => window.__clPreview.editor.getState().apply('test', (p) => { p.transitions.tr1 = { id: 'tr1', type: 'cross-dissolve', trackId: p.clips[ids[0]].trackId, fromClipId: ids[0], toClipId: ids[1], duration: 1e6 } }), [aId, bId])
  const aTail = await mix(3.1, 3.4)
  assert.ok(aTail > TONE * 0.2, `transition: A keeps playing past the cut (${aTail})`)
  await P((id) => window.__clPreview.editor.getState().apply('test', (p) => { p.clips[id].audio.muted = false }), bId)
  // Equal-power: total RMS stays steady through the transition (no dip, no step).
  const windows = []
  for (let t = 2.2; t < 3.8; t += 0.1) windows.push(await mix(t, t + 0.1))
  console.log('crossfade rms', windows.map((v) => v.toFixed(4)).join(' '))
  for (const v of windows) near(v, TONE, TONE * 0.12, 'steady level through the crossfade')
  // Both tones present mid-transition: each alone is at 1/√2 (-3 dB).
  await P((id) => window.__clPreview.editor.getState().apply('test', (p) => { p.clips[id].audio.muted = true }), bId)
  near(await mix(2.95, 3.05), TONE * Math.SQRT1_2, 0.006, 'outgoing clip at -3 dB at the cut')
  await P((ids) => window.__clPreview.editor.getState().apply('test', (p) => { p.clips[ids[1]].audio.muted = false; p.clips[ids[0]].audio.muted = true }), [aId, bId])
  near(await mix(2.95, 3.05), TONE * Math.SQRT1_2, 0.006, 'incoming clip at -3 dB at the cut')
  assert.ok((await mix(2.6, 2.7)) > 0.01, 'incoming clip starts before the cut')
  await P((id) => window.__clPreview.editor.getState().apply('test', (p) => { p.clips[id].audio.muted = false }), aId)
  // Export: same steady level across the transition.
  wav = await exportWav('crossfade', 0, 6)
  const ex = []
  for (let t = 2.2; t < 3.8; t += 0.1) ex.push(wav(0, t, t + 0.1))
  console.log('export crossfade rms', ex.map((v) => v.toFixed(4)).join(' '))
  for (const v of ex) near(v, TONE, TONE * 0.15, 'export: steady level through the crossfade')
  log('crossfade ok')

  await win.screenshot({ path: path.join(SP, 'audioenvelope.png') })
  assert.deepEqual(errors, [], 'no renderer errors')
  log('ALL PASSED', SP)
  await app.close()
})().catch((e) => { console.error('FAIL', e.stack || e.message); process.exit(1) })
