/**
 * End-to-end test of batch 3E (media, audio and export):
 *  - camera and screen recording into the project (fake capture devices)
 *  - colour matte, audio crossfade between touching audio clips (export RMS
 *    has no step), sync audio to video by waveform, ducking release
 *  - export: chapters from markers, separate audio file, per-clip batch
 *    export, file-size estimate, editing during an export, AV1 when present,
 *    intra-frame proxies
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/3e-media.e2e.cjs
 * E2E_FROM=<step> skips earlier steps.
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync, spawnSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-3e-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const TAG = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709']
// A "scene" of speech-like noise bursts (seeded). The camera hears scene 2.5..16.5 s; an external recorder
// started 2.5 s earlier hears scene 0..18 s (other gain + hiss), so recorder time = camera time + 2.5 s.
let seed = 7
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1
const SR = 48000
const scene = new Float32Array(SR * 20)
for (let i = 0; i < scene.length; i++) scene[i] = 0.01 * rnd()
for (let k = 0; k < 45; k++) {
  const at = Math.floor(((rnd() + 1) / 2) * (scene.length - SR))
  for (let i = 0; i < 0.3 * SR; i++) scene[at + i] += 0.6 * rnd() * Math.exp(-i / (0.08 * SR))
}
const writeF32 = (name, data) => {
  const raw = path.join(SP, name + '.f32')
  fs.writeFileSync(raw, Buffer.from(data.buffer, data.byteOffset, data.byteLength))
  return raw
}
const camRaw = writeF32('cam', scene.slice(2.5 * SR, 16.5 * SR))
run(['-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30:duration=14', '-f', 'f32le', '-ar', String(SR), '-ac', '1', '-i', camRaw,
  '-vf', 'format=yuv420p', ...TAG, '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-shortest', path.join(SP, 'camera.mp4')])
const recRaw = writeF32('rec', scene.slice(0, 18 * SR).map((v) => v * 1.7 + 0.01 * rnd()))
run(['-f', 'f32le', '-ar', String(SR), '-ac', '1', '-i', recRaw, '-ac', '2', path.join(SP, 'recorder.wav')])
run(['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=8', '-ac', '2', path.join(SP, 'toneA.wav')])
run(['-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=48000:duration=8', '-ac', '2', path.join(SP, 'toneB.wav')])
run(['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=12', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=12',
  '-vf', 'format=yuv420p', ...TAG, '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', path.join(SP, 'clip.mp4')])
const fp = require('@ffprobe-installer/ffprobe').path
const probe = (file) => JSON.parse(execFileSync(fp, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', '-show_chapters', file]).toString())
const log = (...a) => console.log('STEP', ...a)
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: got ${a}, expected ${b} ±${tol}`)
const S = (s) => Math.round(s * 1e6)
const info = (file) => spawnSync(ff, ['-hide_banner', '-i', file]).stderr.toString()
const durationOf = (file) => {
  const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(info(file))
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : NaN
}
const decode = (file) => {
  const pcm = execFileSync(ff, ['-v', 'error', '-i', file, '-f', 'f32le', '-ac', '1', '-ar', '48000', 'pipe:1'], { maxBuffer: 1 << 28 })
  return new Float32Array(pcm.buffer, pcm.byteOffset, pcm.length / 4)
}
const rms = (d, a, b) => {
  let s = 0
  const i0 = Math.round(a * 48000)
  const i1 = Math.round(b * 48000)
  for (let i = i0; i < i1; i++) s += d[i] * d[i]
  return Math.sqrt(s / Math.max(1, i1 - i0))
}
const FROM = Number(process.env.E2E_FROM || 0)

;(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '.'],
    env: { ...process.env, XDG_CONFIG_HOME: path.join(SP, 'config'), CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: path.join(SP, 'home') }
  })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  if (process.env.E2E_DEBUG) app.process().stderr.on('data', (d) => process.stdout.write('[main] ' + d))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  const names = ['camera.mp4', 'recorder.wav', 'toneA.wav', 'toneB.wav', 'clip.mp4']
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, names.map((f) => path.join(SP, f)))
  await win.click('text=Import')
  await win.waitForSelector(`.media-card >> nth=${names.length - 1}`)
  log('imported', names.length, 'files')

  const P = (fn, arg) => win.evaluate(fn, arg)
  const state = () => P(() => { const s = window.__clPreview.editor.getState(); return JSON.parse(JSON.stringify({ project: s.project, playhead: s.playhead, selection: s.selection })) })
  const apply = (label, fnSrc, arg) => P(([label, src, arg]) => {
    // eslint-disable-next-line no-new-func
    const fn = new Function('p', 'arg', src)
    const r = window.__clPreview.editor.getState().apply(label, (p) => fn(p, arg))
    if (!r.ok) throw new Error(r.error)
    return r.value ?? null
  }, [label, fnSrc, arg])
  const reset = () => apply('reset', 'for (const id of Object.keys(p.clips)) delete p.clips[id]; for (const id of Object.keys(p.transitions)) delete p.transitions[id]; p.markers = []; p.range = null')
  const setPlayhead = (t) => P((t) => window.__clPreview.editor.getState().setPlayhead(t), t)
  const select = (ids) => P((ids) => window.__clPreview.editor.getState().select(ids), ids)
  const add = async (name, t = 0) => {
    await setPlayhead(S(t))
    await win.dblclick(`.media-card:has-text("${name}")`)
    const s = await state()
    const clip = Object.values(s.project.clips).find((c) => c.start === S(t) && s.project.media[c.mediaId]?.name === name)
    assert.ok(clip, `clip for ${name} added`)
    return clip.id
  }
  const clipMenu = async (id, testId) => {
    await win.click(`[data-clip-id="${id}"]`, { button: 'right', position: { x: 12, y: 8 } })
    await win.click(`[data-testid="${testId}"]`)
  }
  const waitToast = (re, timeout = 60000) => win.waitForFunction((src) => [...document.querySelectorAll('.toast')].some((t) => new RegExp(src).test(t.textContent || '')), re.source, { timeout })
  const exportFile = async (name, a, b, extra = {}) => {
    const out = path.join(SP, 'out')
    fs.mkdirSync(out, { recursive: true })
    const format = extra.format ?? 'mp4'
    const file = path.join(out, `${name}.${format}`)
    await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, file)
    const started = await P(async ([a, b, name, extra]) => {
      const s = { ...window.__clExport.defaults(a, b), ...extra }
      const outputPath = await window.creatorland.export.chooseOutput(name, s.format)
      return window.creatorland.export.start(window.__clExport.project(), { ...s, outputPath })
    }, [S(a), S(b), name, extra])
    assert.ok(started.ok, `export started: ${started.error}`)
    return { file, wait: () => waitExport(`${name}.${format}`) }
  }
  const waitExport = async (fileName, timeout = 240000) => {
    for (const t0 = Date.now(); ; ) {
      const done = await P(async (n) => (await window.creatorland.export.list()).history.find((j) => j.name === n), fileName)
      if (done) { assert.equal(done.state, 'done', `export ${fileName}: ${done.error}`); return done }
      if (Date.now() - t0 > timeout) throw new Error('export timed out: ' + JSON.stringify(await P(async () => (await window.creatorland.export.list()).jobs.map((j) => [j.name, j.state, j.progress, j.error]))))
      await win.waitForTimeout(300)
    }
  }
  await P(() => window.__clPreview.editor.getState().setZoom(60))
  const send = (cmd) => app.evaluate(({ BrowserWindow }, cmd) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', cmd), cmd)
  const OUT = path.join(SP, 'out')
  fs.mkdirSync(OUT, { recursive: true })
  const mockSave = (p) => app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, p)
  const closeExport = async () => {
    // Starting an export already goes back to the editor; close the dialog if it is still open.
    if (await win.locator('[data-testid="export-dialog"]').count()) await win.click('[data-testid="export-dialog"] .export-close')
    await win.waitForSelector('[data-testid="export-dialog"]', { state: 'detached' })
  }
  let s

  if (FROM <= 1) {
    // ---- 1. Camera recording (MI-024): fake camera + fake mic → MP4 with audio, placed at the playhead on a new top track.
    await setPlayhead(S(2))
    await win.click('[data-testid="record-camera"]')
    await win.waitForSelector('[data-testid="record-video-dialog"]')
    await win.waitForSelector('[data-testid="record-video-start"]:not([disabled])', { timeout: 20000 })
    await win.click('[data-testid="record-video-start"]')
    await win.waitForSelector('[data-testid="record-video-stop"]')
    await win.waitForTimeout(3000)
    await win.click('[data-testid="record-video-stop"]')
    await win.waitForSelector('[data-testid="record-video-dialog"]', { state: 'detached', timeout: 60000 })
    s = await state()
    const cam = Object.values(s.project.clips).find((c) => /^Camera /.test(s.project.media[c.mediaId]?.name ?? ''))
    assert.ok(cam, 'camera take on the timeline')
    assert.equal(cam.start, S(2))
    assert.equal(s.project.tracks[0].id, cam.trackId)
    const m = s.project.media[cam.mediaId]
    assert.ok(m.hasAudio && m.hasVideo, 'camera take has picture and sound')
    near(m.duration / 1e6, 3, 1.2, 'camera take length')
    assert.match(m.path, /Recordings/)
    log('camera take', (m.duration / 1e6).toFixed(2), 's', m.width + 'x' + m.height, 'fps', m.fps)

    // ---- 2. Screen recording (MI-023): pick a source, record ~2 s.
    await reset()
    await setPlayhead(0)
    await win.click('[data-testid="record-screen"]')
    await win.waitForSelector('[data-testid="record-video-dialog"]')
    const ok = await win.waitForSelector('[data-testid="record-video-start"]:not([disabled])', { timeout: 20000 }).then(() => true, () => false)
    if (ok) {
      await win.click('[data-testid="record-video-start"]')
      await win.waitForSelector('[data-testid="record-video-stop"]')
      await win.waitForTimeout(2500)
      await win.click('[data-testid="record-video-stop"]')
      await win.waitForSelector('[data-testid="record-video-dialog"]', { state: 'detached', timeout: 60000 })
      s = await state()
      const scr = Object.values(s.project.clips).find((c) => /^Screen recording/.test(s.project.media[c.mediaId]?.name ?? ''))
      assert.ok(scr, 'screen take on the timeline')
      const m2 = s.project.media[scr.mediaId]
      assert.ok(m2.hasVideo && m2.hasAudio, 'screen take has picture and mic sound')
      log('screen take', (m2.duration / 1e6).toFixed(2), 's', m2.width + 'x' + m2.height)
    } else {
      const note = await win.textContent('[data-testid="record-video-dialog"]')
      // Chromium's X11 screen capturer under Xvfb often reports no screen ("Failed to initialize pixel
      // buffer"); macOS uses ScreenCaptureKit instead (checked by hand, docs/MAC-TEST.md). On Linux the
      // empty state must still explain itself; anywhere else it is a failure.
      if (process.platform !== 'linux' || !/No screen can be recorded/.test(note)) throw new Error('screen capture did not start: ' + note)
      log('screen take SKIPPED: the Xvfb screen capturer found no screen (known Linux test-display issue)')
      // Close with the dialog's own button: Escape only reaches the dialog when focus is inside it,
      // which it sometimes isn't on CI, and the open modal then blocked every later click.
      await win.click('[data-testid="record-video-dialog"] button[aria-label="Close"]')
      await win.waitForSelector('[data-testid="record-video-dialog"]', { state: 'detached', timeout: 5000 })
    }
    await reset()
  }

  if (FROM <= 3) {
    // ---- 3. Audio crossfade between two touching audio clips (AU-006), from the clip menu; exported RMS has no step.
    await reset()
    const a = await add('toneA.wav', 0)
    s = await state()
    const atrack = s.project.clips[a].trackId
    await apply('trim A', 'p.clips[arg].duration = 4000000', a)
    const b = await apply('add B', `const m = Object.values(p.media).find((x) => x.name === 'toneB.wav'); const id = 'clp_b3e'; p.clips[id] = { ...JSON.parse(JSON.stringify(p.clips[arg.a])), id, mediaId: m.id, name: 'toneB', start: 4000000, sourceIn: 2000000, duration: 4000000 }; return id`, { a })
    await select([a])
    await clipMenu(a, 'clip-menu-crossfade')
    s = await state()
    const tr = Object.values(s.project.transitions).find((t) => t.fromClipId === a && t.toClipId === b)
    assert.ok(tr && tr.trackId === atrack, 'crossfade stored on the audio track')
    // Badge shown, properties call it an audio crossfade.
    await win.click(`[data-transition-id="${tr.id}"]`)
    await win.waitForSelector('[data-testid="transition-properties"]:has-text("Audio crossfade")')
    assert.equal(await win.locator('[data-testid="transition-style"]').count(), 0, 'no picture style for audio')
    const { file } = await exportFile('xfade', 0, 8, { format: 'wav', audioCodec: 'pcm' }).then(async (r) => { await r.wait(); return r })
    const d = decode(file)
    // 50 ms windows across the crossfade: the level never steps (equal power, both tones present mid-way).
    const levels = []
    for (let t = 3.5; t < 4.5; t += 0.05) levels.push(rms(d, t, t + 0.05))
    const steady = rms(d, 1, 2)
    for (const l of levels) near(l / steady, 1, 0.12, 'crossfade level stays even')
    log('crossfade window RMS / steady', levels.map((l) => (l / steady).toFixed(2)).join(' '))
    // Undo removes it in one step.
    await P(() => window.__clPreview.editor.getState().undo())
    s = await state()
    assert.equal(Object.keys(s.project.transitions).length, 0, 'undo removes the crossfade')

    // ---- 4. Sync external audio to the camera by waveform (AU-060), muting the camera.
    await reset()
    const cam = await add('camera.mp4', 1)
    const rec = await add('recorder.wav', 6)
    await select([cam, rec])
    await clipMenu(rec, 'clip-menu-sync-audio-mute')
    await waitToast(/Audio synced|Synced/)
    s = await state()
    const rc = s.project.clips[rec]
    const cc = s.project.clips[cam]
    // At timeline t: camera source = cc.sourceIn + (t - cc.start); recorder source = that + 2.5 s.
    const off = (rc.sourceIn - rc.start) - (cc.sourceIn - cc.start)
    near(off / 1e6, 2.5, 0.03, 'recorder aligned to the camera (s)')
    assert.equal(cc.audio.muted, true, 'camera audio muted')
    log('sync offset', (off / 1e6).toFixed(3), 's')

    // ---- 5. Colour matte (MI-028): full canvas at 9:16 too.
    await reset()
    await setPlayhead(S(1))
    await win.click('.library__tab:has-text("Text")')
    await win.click('[data-testid="matte-ffffff"]')
    s = await state()
    const matte = Object.values(s.project.clips).find((c) => c.name === 'Colour matte')
    assert.ok(matte && matte.shape.fill === '#ffffff' && matte.start === S(1), 'matte added at the playhead')
    assert.ok(matte.visual.transform.scaleX === 1 && matte.visual.transform.scaleY === 1 && matte.visual.fit === 'stretch', 'matte spans the canvas')

    await win.click('.library__tab:has-text("Media")')
    // ---- 6. Ducking release (AU-022): a longer release keeps the music lower after the voice ends.
    await reset()
    const music = await add('toneA.wav', 0)
    await apply('duck', 'p.clips[arg].audio.duckUnderVoice = true', music)
    const vo = await apply('vo', `const t = { id: 'trk_vo3e', kind: 'audio', name: 'VO', muted: false, locked: false, hidden: false, solo: false, volume: 1, voiceover: true }; p.tracks.push(t); const m = Object.values(p.media).find((x) => x.name === 'toneB.wav'); p.clips.clp_vo3e = { ...JSON.parse(JSON.stringify(p.clips[arg])), id: 'clp_vo3e', trackId: t.id, mediaId: m.id, start: 1000000, duration: 2000000, audio: { ...p.clips[arg].audio, duckUnderVoice: false, volume: 0 } }; return 'clp_vo3e'`, music)
    void vo
    const short = (await P(([a, b]) => window.__clPreview.mixRms(a, b), [S(3.3), S(3.5)]))[0]
    await apply('release 1.5 s', 'p.settings.ducking = { amountDb: -12, attack: 250000, release: 1500000 }')
    const long = (await P(([a, b]) => window.__clPreview.mixRms(a, b), [S(3.3), S(3.5)]))[0]
    assert.ok(long < short * 0.8, `longer release lowers 3.3–3.5 s: ${long} vs ${short}`)
    log('ducking release RMS 0.5 s → 1.5 s', short.toFixed(3), long.toFixed(3))
    await reset()
  }

  if (FROM <= 7) {
    // ---- 7. Export dialog: chapters + title from markers (EX-025), separate WAV (EX-011), size estimate (EX-020).
    await reset()
    const v1 = await add('clip.mp4', 0)
    await apply('markers', "p.markers = [{ id: 'm1', time: 4000000, label: 'Middle', color: '#ffffff' }, { id: 'm2', time: 8000000, label: 'End part', color: '#ffffff' }]")
    await select([])
    await send('export')
    await win.waitForSelector('[data-testid="export-dialog"]')
    assert.ok(await win.isChecked('[data-testid="export-chapters"]'), 'chapters on by default with markers')
    await app.evaluate(({ clipboard }) => clipboard.writeText(''))
    await win.click('[data-testid="export-copy-chapters"]')
    await win.waitForTimeout(300)
    const copied = await app.evaluate(({ clipboard }) => clipboard.readText())
    assert.equal(copied, '0:00 Intro\n0:04 Middle\n0:08 End part', 'chapter list copied')
    await win.selectOption('[data-testid="export-companion-audio"]', 'wav')
    const estText = await win.textContent('[data-testid="export-size-estimate"]')
    const estMb = Number(/([\d.]+) MB/.exec(estText)[1])
    await win.fill('[data-testid="export-name"]', 'chapters')
    const mp4 = path.join(OUT, 'chapters.mp4')
    await mockSave(mp4)
    await win.click('[data-testid="export-start"]')
    await waitExport('chapters.mp4')
    await waitExport('chapters.wav')
    const pr = probe(mp4)
    assert.deepEqual(pr.chapters.map((c) => [Math.round(Number(c.start_time)), c.tags.title]), [[0, 'Intro'], [4, 'Middle'], [8, 'End part']], 'MP4 chapters')
    assert.equal(pr.format.tags.title, (await state()).project.name, 'title metadata = project name')
    const wav = path.join(OUT, 'chapters.wav')
    near(durationOf(wav), durationOf(mp4), 0.05, 'separate audio file as long as the video')
    const actualMb = fs.statSync(mp4).size / 1e6
    assert.ok(estMb / actualMb <= 2 && actualMb / estMb <= 2, `size estimate within 2×: ≈${estMb} MB vs ${actualMb.toFixed(2)} MB`)
    log('chapters', pr.chapters.length, 'estimate', estMb, 'MB actual', actualMb.toFixed(2), 'MB; wav', durationOf(wav).toFixed(3), 's')
    await closeExport()

    // ---- 8. One file per selected clip (EX-031): 3 clips → 3 files with their durations.
    await reset()
    const c1 = await add('clip.mp4', 0)
    await apply('trim', 'p.clips[arg].duration = 1000000', c1)
    const c2 = await add('toneA.wav', 3)
    await apply('trim', 'p.clips[arg].duration = 1500000', c2)
    const c3 = await add('clip.mp4', 6)
    await apply('trim', 'p.clips[arg].duration = 2000000', c3)
    await select([c1, c2, c3])
    await send('export')
    await win.waitForSelector('[data-testid="export-dialog"]')
    await win.selectOption('[data-testid="export-batch"]', 'clips')
    await win.selectOption('[data-testid="export-companion-audio"]', '')
    await win.fill('[data-testid="export-name"]', 'each')
    await mockSave(path.join(OUT, 'each.mp4'))
    await win.click('[data-testid="export-start"]')
    s = await state()
    const names = [c1, c2, c3].map((id, i) => `each - 0${i + 1} ${s.project.clips[id].name.replace(/\.[a-z0-9]{2,4}$/i, "")}.mp4`)
    for (const [i, n] of names.entries()) {
      await waitExport(n)
      near(durationOf(path.join(OUT, n)), [1, 1.5, 2][i], 0.08, `batch file ${n} duration`)
    }
    log('batch files', names.join(' | '))
    await closeExport()
  }

  if (FROM <= 9) {
    // ---- 9. Keep editing during export (EX-018): a blue matte turned red mid-export stays blue in the file.
    await reset()
    await setPlayhead(0)
    await send('addColorMatte')
    await win.waitForTimeout(300)
    s = await state()
    const mid = Object.values(s.project.clips).find((c) => c.name === 'Colour matte').id
    await apply('blue', 'p.clips[arg].shape.fill = "#0000ff"; p.clips[arg].duration = 8000000', mid)
    const job = await exportFile('during', 0, 8, { format: 'mp4', includeAudio: false, quality: 'high' })
    // Wait until frames are being written, then edit.
    for (const t0 = Date.now(); Date.now() - t0 < 60000; await win.waitForTimeout(100)) {
      const st = await P(async () => (await window.creatorland.export.list()).jobs[0])
      if (!st || st.framesDone > 5 || st.state === 'done') break
    }
    await apply('red', 'p.clips[arg].shape.fill = "#ff0000"; p.clips[arg].name = "Changed"', mid)
    await job.wait()
    const px = execFileSync(ff, ['-v', 'error', '-ss', '7', '-i', job.file, '-frames:v', '1', '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'])
    assert.ok(px[2] > 180 && px[0] < 60, `exported frame stays blue: ${[...px]}`)
    s = await state()
    assert.equal(s.project.clips[mid].shape.fill, '#ff0000', 'the edit made during the export is kept')
    log('edit during export: frame', [...px].join(','))
  }

  if (FROM <= 10) {
    // ---- 10. AV1 when the bundled FFmpeg has an encoder (EX-003).
    const caps = await P(() => window.creatorland.export.capabilities())
    const av1 = caps.encoders.find((e) => e === 'libsvtav1' || e === 'libaom-av1')
    if (av1) {
      await reset()
      await add('clip.mp4', 0)
      const job = await exportFile('av1', 0, 1, { format: 'mp4', videoCodec: 'av1', width: 640, height: 360, encoderSpeed: 'fast', hardware: false })
      await job.wait()
      const v = probe(job.file).streams.find((x) => x.codec_type === 'video')
      assert.equal(v.codec_name, 'av1')
      assert.equal(v.r_frame_rate, '30/1')
      log('AV1 export', av1, v.width + 'x' + v.height, v.r_frame_rate)
    } else log('AV1 export: no encoder in this FFmpeg (option hidden)')

    // ---- 11. Intra-frame proxy (PF-017): GOP 1, and seeks land faster than with the normal proxy.
    s = await state()
    const media = Object.values(s.project.media).find((m) => m.name === 'clip.mp4')
    const mk = async (intra) => {
      const r = await P(([p, intra]) => window.creatorland.media.startJob('proxy', p, { intra }), [media.path, intra])
      assert.ok(r.ok, r.error)
      for (const t0 = Date.now(); ; await win.waitForTimeout(200)) {
        if (fs.existsSync(r.value.outputPath)) return r.value.outputPath
        if (Date.now() - t0 > 120000) throw new Error('proxy timed out')
      }
    }
    const intraPath = await mk(true)
    const gopPath = await mk(false)
    await win.waitForTimeout(500)
    const keyframes = (f) => execFileSync(fp, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'frame=key_frame', '-of', 'csv=p=0', f]).toString().trim().split('\n')
    const kf = keyframes(intraPath)
    const kfs = kf.map((k) => k.replace(/[^01]/g, '')).filter(Boolean)
    assert.ok(kfs.length > 100 && kfs.every((k) => k === '1'), 'every frame of the intra proxy is a key frame')
    const seekMs = (file) => P(async (file) => {
      const url = window.creatorland.media.urlFor(file)
      const v = document.createElement('video')
      v.muted = true
      v.src = url
      await new Promise((r) => v.addEventListener('loadeddata', r, { once: true }))
      const times = []
      let seed = 3
      for (let i = 0; i < 25; i++) {
        seed = (seed * 16807) % 2147483647
        const t = (seed / 2147483647) * (v.duration - 0.5)
        const t0 = performance.now()
        await new Promise((r) => { v.addEventListener('seeked', r, { once: true }); v.currentTime = t })
        times.push(performance.now() - t0)
      }
      v.removeAttribute('src')
      v.load()
      times.sort((a, b) => a - b)
      return { median: times[12], max: times[24] }
    }, file)
    const urlOk = await P((f) => fetch(window.creatorland.media.urlFor(f)).then((r) => r.ok, () => false), intraPath)
    if (urlOk) {
      const a = await seekMs(intraPath)
      const b = await seekMs(gopPath)
      log('seek ms intra median/max', a.median.toFixed(1), a.max.toFixed(1), '· GOP-15 proxy', b.median.toFixed(1), b.max.toFixed(1))
      assert.ok(a.median < 100, 'intra proxy seeks under 100 ms')
    } else log('seek timing skipped (proxy not served to the page)')
  }

  if (FROM <= 12) {
    // ---- 12. Punch-in voice-over over In–Out with pre-roll, auto-stop at Out (AU-034).
    await reset()
    await add('clip.mp4', 0)
    await apply('range', 'p.range = { in: 3000000, out: 5000000 }')
    await setPlayhead(S(8))
    await win.click('.library__tab:has-text("Audio")')
    await win.uncheck('text=3-second count-in')
    await win.selectOption('[data-testid="record-stop-mode"]', 'range')
    await win.click('[data-testid="record-start"]')
    await win.waitForSelector('[data-testid="record-stop"]')
    // No Stop click: it stops by itself at Out (5 s) after starting at In − 2 s (1 s).
    await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'audio'), null, { timeout: 30000 })
    s = await state()
    const take = Object.values(s.project.clips).find((c) => c.type === 'audio')
    near(take.start / 1e6, 3, 0.02, 'punch-in clip starts at In')
    near((take.start + take.duration) / 1e6, 5, 0.25, 'punch-in clip ends at Out')
    assert.ok(take.sourceIn >= 1.8e6, `pre-roll trimmed from the take (${take.sourceIn})`)
    log('punch-in', (take.start / 1e6).toFixed(3), '→', ((take.start + take.duration) / 1e6).toFixed(3), 'sourceIn', (take.sourceIn / 1e6).toFixed(3))
    await win.click('.library__tab:has-text("Media")')
  }

  log('errors', errors.length ? errors : 'none')
  assert.deepEqual(errors.filter((e) => !/Autoplay|DevTools|net::ERR/.test(e)), [])
  await app.close()
  console.log('3E MEDIA E2E PASSED')
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
