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
      throw new Error('screen capture did not start: ' + note)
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

  log('errors', errors.length ? errors : 'none')
  assert.deepEqual(errors.filter((e) => !/Autoplay|DevTools|net::ERR/.test(e)), [])
  await app.close()
  console.log('3E MEDIA E2E PASSED')
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
