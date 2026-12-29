/**
 * End-to-end test of the recorder: screen, camera, microphone and computer
 * sound in any combination, from the dashboard or inside a project, straight
 * onto the timeline.
 *
 * Camera and microphone are Chromium's fake devices. Their switch also replaces
 * the screen with the fake camera's picture, so on macOS the app restarts
 * without it for the screen steps: the real screen, with a drawn camera and a
 * tone. Xvfb often has no capturable screen, so on Linux getDisplayMedia answers
 * with a still picture that, like a Mac's screen, sends a frame only when it
 * changes. E2E_RESTART=1 takes the macOS restart on Linux too.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/record.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const path = require('path')
const assert = require('assert')
const { execFileSync } = require('child_process')
const ff = require('ffmpeg-static')
const fp = require('@ffprobe-installer/ffprobe').path
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-record-e2e-'))
const log = (...a) => console.log('STEP', ...a)
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: got ${a}, expected ${b} ±${tol}`)
const probe = (f) => JSON.parse(execFileSync(fp, ['-v', 'error', '-of', 'json', '-show_streams', '-show_format', f]).toString())
const REAL_SCREEN = process.platform === 'darwin'
const RESTART = REAL_SCREEN || process.env.E2E_RESTART === '1'
const errors = []

async function launch(home, fakeDevices) {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', ...(fakeDevices ? ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] : []), '.'],
    env: { ...process.env, XDG_CONFIG_HOME: path.join(home, 'config'), CREATORLAND_CACHE: path.join(home, 'cache'), CREATORLAND_HOME: home }
  })
  const win = await app.firstWindow()
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => m.type() === 'error' && errors.push('console: ' + m.text()))
  if (process.env.E2E_DEBUG) app.process().stderr.on('data', (d) => process.stdout.write('[main] ' + d))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))

  if (!REAL_SCREEN) {
    await app.evaluate(({ desktopCapturer, nativeImage }) => {
      const thumbnail = nativeImage.createEmpty()
      desktopCapturer.getSources = async () => [{ id: 'screen:1:0', name: 'Test screen', thumbnail }, { id: 'window:9:0', name: 'Test window', thumbnail }]
    })
    await win.evaluate(() => {
      // Software encoding of two big pictures is too much for a small CI machine; Macs encode in hardware.
      const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
      navigator.mediaDevices.getUserMedia = (o) => open(o.video ? { ...o, video: { ...o.video, width: 640, height: 360 } } : o)
      navigator.mediaDevices.getDisplayMedia = async (o) => {
        const c = new OffscreenCanvas(1281, 800) // odd on purpose
        const g = c.getContext('2d')
        // Not captureStream: a hidden window draws no canvases, while a screen keeps sending.
        const track = new MediaStreamTrackGenerator({ kind: 'video' })
        const w = track.writable.getWriter()
        const paint = (colour) => {
          g.fillStyle = colour
          g.fillRect(0, 0, 1281, 800)
          w.write(new VideoFrame(c, { timestamp: performance.now() * 1000 })).catch(() => undefined)
        }
        window.__paintScreen = paint
        setTimeout(() => paint('#e02020'), 150) // once the app listens
        const s = new MediaStream([track])
        if (o.audio) {
          const ctx = new AudioContext()
          const osc = ctx.createOscillator()
          const out = ctx.createMediaStreamDestination()
          osc.frequency.value = 440
          osc.connect(out)
          osc.start()
          s.addTrack(out.stream.getAudioTracks()[0])
        }
        return s
      }
    })
  }

  if (!fakeDevices) {
    await win.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async (o) => {
        const s = new MediaStream()
        if (o.video) {
          const c = new OffscreenCanvas(640, 360)
          const g = c.getContext('2d')
          const track = new MediaStreamTrackGenerator({ kind: 'video' })
          const w = track.writable.getWriter()
          let n = 0
          const timer = setInterval(() => {
            if (track.readyState === 'ended') return clearInterval(timer)
            g.fillStyle = '#2040c0'
            g.fillRect(0, 0, 640, 360)
            g.fillStyle = '#fff'
            g.fillRect((n++ * 8) % 640, 150, 60, 60)
            if (w.desiredSize > 0) w.write(new VideoFrame(c, { timestamp: performance.now() * 1000 })).catch(() => undefined)
          }, 33)
          s.addTrack(track)
        }
        if (o.audio) {
          const ctx = new AudioContext()
          const osc = ctx.createOscillator()
          const out = ctx.createMediaStreamDestination()
          osc.connect(out)
          osc.start()
          s.addTrack(out.stream.getAudioTracks()[0])
        }
        return s
      }
    })
  }

  // When the recorders really started, to check how well the files line up.
  await win.evaluate(() => {
    const start = MediaRecorder.prototype.start
    MediaRecorder.prototype.start = function (...a) {
      window.__recStart = Date.now()
      return start.apply(this, a)
    }
  })
  return { app, win }
}

;(async () => {
  let home = path.join(SP, 'home')
  let { app, win } = await launch(home, true)

  const state = () => win.evaluate(() => { const s = window.__clPreview.editor.getState(); return JSON.parse(JSON.stringify({ project: s.project, playhead: s.playhead, selection: s.selection })) })
  const visible = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible())
  const dialog = '[data-testid="record-video-dialog"]'
  const openRecorder = async () => {
    await win.click('[data-testid="record-open"]')
    await win.waitForSelector(dialog)
  }
  const choose = async (want) => {
    for (const [k, on] of Object.entries(want)) {
      const b = win.locator(`[data-testid="record-toggle-${k}"]`)
      if ((await b.getAttribute('aria-pressed')) !== String(on)) await b.click()
    }
  }
  const start = async () => {
    await win.waitForSelector('[data-testid="record-video-start"]:not([disabled])', { timeout: 20000 })
    await win.click('[data-testid="record-video-start"]')
    await win.waitForSelector('[data-testid="record-video-time"]', { state: 'attached', timeout: 20000 })
  }
  const saved = () => win.waitForSelector(dialog, { state: 'detached', timeout: 60000 })
  const takes = async () => {
    const s = await state()
    return Object.values(s.project.clips).map((clip) => ({ clip, media: s.project.media[clip.mediaId], track: s.project.tracks.findIndex((t) => t.id === clip.trackId), s }))
  }
  const clear = () => win.evaluate(() => void window.__clPreview.editor.getState().apply('clear', (p) => { for (const id of Object.keys(p.clips)) delete p.clips[id] }))
  const recordings = () => fs.readdirSync(path.join(home, 'Recordings'))

  // ---- 1. Dashboard › Record: a new project with the recorder open; camera + microphone.
  await win.click('[data-testid="home-record"]')
  await win.waitForSelector(dialog)
  await choose({ screen: false, camera: true, mic: true })
  assert.ok(await win.locator('[data-testid="record-toggle-systemAudio"]').isDisabled(), 'computer sound needs the screen')
  // The countdown can be cancelled.
  await win.waitForSelector('[data-testid="record-video-start"]:not([disabled])', { timeout: 20000 })
  await win.click('[data-testid="record-video-start"]')
  await win.waitForSelector('.record-dialog__count')
  await win.click(`${dialog} .modal__footer button:has-text("Cancel")`)
  await win.waitForSelector('[data-testid="record-countdown"]')
  await win.uncheck('[data-testid="record-countdown"]')
  await start()
  await win.waitForTimeout(2500)
  await win.click('[data-testid="record-video-stop"]')
  await saved()
  let t = await takes()
  assert.equal(t.length, 1)
  assert.ok(t[0].media.hasVideo && t[0].media.hasAudio, 'camera take has picture and sound')
  assert.match(t[0].media.path, /Recordings\/Camera .*\.mp4$/)
  near(t[0].media.duration / 1e6, 2.6, 0.5, 'camera take length')
  assert.deepEqual([t[0].clip.start, t[0].clip.visual.transform.scaleX], [0, 1])
  log('camera + mic', (t[0].media.duration / 1e6).toFixed(2), 's', t[0].media.width + 'x' + t[0].media.height)

  // One undo removes it again (clip and library entry).
  await win.evaluate(() => window.__clPreview.editor.getState().undo())
  const after = (await state()).project
  assert.deepEqual([Object.keys(after.clips).length, Object.keys(after.media).length], [0, 0], 'one undo step')

  // ---- 2. Voice only.
  await openRecorder()
  await choose({ camera: false })
  await start()
  await win.waitForTimeout(1500)
  await win.click('[data-testid="record-video-stop"]')
  await saved()
  t = await takes()
  assert.equal(t.length, 1)
  assert.equal(t[0].clip.type, 'audio')
  assert.match(t[0].media.path, /Microphone .*\.wav$/)
  assert.ok(t[0].s.project.tracks[t[0].track].voiceover, 'voice lands on a voice-over track')
  log('voice only', (t[0].media.duration / 1e6).toFixed(2), 's')
  await clear()

  // ---- 3. Screen + camera + voice + computer sound at the playhead, window hidden, stopped from outside.
  if (RESTART) {
    await app.close()
    home = path.join(SP, 'home2')
    ;({ app, win } = await launch(home, false))
    if (REAL_SCREEN) {
      // Nobody can answer macOS's camera and microphone prompts on CI; both are drawn by the test here anyway.
      log('macOS permissions', await app.evaluate(({ systemPreferences: sp }) => {
        const real = sp.getMediaAccessStatus.bind(sp)
        sp.getMediaAccessStatus = (kind) => (kind === 'screen' ? real(kind) : 'granted')
        return ['screen', 'camera', 'microphone'].map((k) => `${k}: ${real(k)}`).join(', ')
      }))
    }
    await win.click('[data-testid="home-new-project"]')
    await win.waitForSelector('[data-testid="record-open"]')
  }
  await win.evaluate(() => window.__clPreview.editor.getState().setPlayhead(1000000))
  await openRecorder()
  await choose({ screen: true, camera: true, mic: true, systemAudio: !REAL_SCREEN })
  await win.waitForSelector('[data-testid="record-screen-preview"]', { timeout: 30000 })
  await win.waitForSelector('[data-testid="record-camera-preview"]').catch(async (e) => {
    log('the recorder shows:', await win.locator(dialog).innerText())
    throw e
  })
  if (process.env.SHOT) await win.waitForTimeout(1200).then(() => win.screenshot({ path: process.env.SHOT }))
  await start()
  assert.equal(await visible(), false, 'the window hides while the screen records')
  await win.waitForTimeout(1500)
  // Turn the screen magenta at a known moment; it must show up at that moment in the file.
  const flash = REAL_SCREEN
    ? await app.evaluate(async ({ BrowserWindow, screen }) => {
        const w = new BrowserWindow({ ...screen.getPrimaryDisplay().bounds, frame: false, show: false, backgroundColor: '#ff00ff', alwaysOnTop: true })
        await w.loadURL('data:text/html,<body style="background:%23ff00ff">')
        w.showInactive()
        globalThis.__flash = w
        return Date.now()
      })
    : await win.evaluate(() => {
        window.__paintScreen('#ff00ff')
        return Date.now()
      })
  await win.waitForTimeout(1500)
  if (REAL_SCREEN) await app.evaluate(() => globalThis.__flash.destroy())
  // A menu bar click and the shortcut both send this after showing the window.
  await app.evaluate(({ app, BrowserWindow }) => {
    app.emit('activate')
    BrowserWindow.getAllWindows()[0].webContents.send('record:stopRequested')
  })
  await saved()
  assert.equal(await visible(), true, 'the window is back')
  t = await takes()
  const scr = t.find((x) => /Screen recording/.test(x.media.path))
  const cam = t.find((x) => /Camera/.test(x.media.path))
  assert.ok(t.length === 2 && scr && cam, 'screen and camera are separate clips: ' + JSON.stringify([t.map((x) => x.media.path), await win.locator('.toast').allTextContents()]))
  assert.ok(cam.track < scr.track, 'camera above the screen')
  assert.ok(cam.clip.visual.transform.scaleX < 0.5 && cam.clip.visual.transform.x > 0.7 && cam.clip.visual.transform.y > 0.7, 'camera in the corner')
  assert.deepEqual([scr.clip.start, cam.clip.start], [1000000, 1000000])
  assert.ok(scr.clip.groupId && scr.clip.groupId === cam.clip.groupId, 'grouped')
  assert.equal(scr.media.hasAudio, !REAL_SCREEN, 'computer sound with the screen')
  assert.ok(cam.media.hasAudio, 'voice with the camera')
  near(scr.media.duration / 1e6, cam.media.duration / 1e6, 0.1, 'both files equally long')
  near(scr.media.duration / 1e6, 3.2, 0.8, 'length')
  const v = probe(scr.media.path).streams.find((x) => x.codec_type === 'video')
  assert.equal(v.avg_frame_rate, '30/1')
  if (!REAL_SCREEN) {
    assert.deepEqual([v.width, v.height], [1280, 800])
    const px = execFileSync(ff, ['-v', 'error', '-ss', '0.5', '-i', scr.media.path, '-frames:v', '1', '-vf', 'scale=in_color_matrix=bt709,format=rgb24,crop=2:2:600:400', '-f', 'rawvideo', 'pipe:1'])
    log('screen colour', [...px.subarray(0, 3)].join(','), 'expected 224,32,32')
    ;[224, 32, 32].forEach((c, i) => near(px[i], c, 24, 'screen colour channel ' + i))
  }
  const raw = execFileSync(ff, ['-v', 'error', '-i', scr.media.path, '-vf', 'scale=3:3:flags=area,format=rgb24', '-f', 'rawvideo', 'pipe:1'])
  const cell = (n, k) => [...raw.subarray(n * 27 + k * 3, n * 27 + k * 3 + 3)]
  const frames = raw.length / 27
  for (let k = 0; k < frames; k += 15) log(`  ${(k / 30).toFixed(1)} s:`, Array.from({ length: 9 }, (_, c) => cell(k, c).join(',')).join(' '))
  // Loose: a Mac display's colour profile shifts the pure colour a little.
  const magenta = ([r, g, b]) => r > 170 && b > 170 && g < 110
  let n = 0
  while (n < frames && !magenta(cell(n, 4))) n++
  assert.ok(n < frames, 'the change on screen was recorded')
  const expected = (flash - (await win.evaluate(() => window.__recStart))) / 1000
  log('screen: change at', (n / 30).toFixed(2), 's in the file, made at', expected.toFixed(2), 's')
  near(n / 30, expected, REAL_SCREEN ? 0.35 : 0.15, 'screen in sync with the clock')
  log('screen + camera + voice', (scr.media.duration / 1e6).toFixed(2), (cam.media.duration / 1e6).toFixed(2), 's', scr.media.width + 'x' + scr.media.height)
  await clear()

  // ---- 4. Screen + voice + computer sound: the voice gets its own file. (No loopback device on CI Macs.)
  if (!REAL_SCREEN) {
    await openRecorder()
    await choose({ camera: false })
    await win.uncheck('[data-testid="record-hide"]')
    await start()
    assert.equal(await visible(), true, 'stays visible when asked to')
    await win.waitForTimeout(1500)
    await win.click('[data-testid="record-video-stop"]')
    await saved()
    t = await takes()
    assert.deepEqual(t.map((x) => x.clip.type).sort(), ['audio', 'video'], JSON.stringify([t.map((x) => x.media.path), await win.locator('.toast').allTextContents(), errors]))
    log('screen + computer sound, voice separate')
    await clear()
  }

  // ---- 5. Discard leaves nothing behind.
  const before = recordings()
  await openRecorder()
  await choose({ screen: false, camera: true, mic: true })
  await start()
  await win.waitForTimeout(1200)
  await win.click('[data-testid="record-video-discard"]')
  await saved()
  assert.deepEqual(recordings(), before, 'no files left')
  assert.ok(!recordings().some((f) => f.startsWith('.')), 'no temporary files')
  assert.equal((await takes()).length, 0)
  log('discard')

  assert.deepEqual(errors, [])
  await app.close()
  fs.rmSync(SP, { recursive: true, force: true })
  console.log('RECORD E2E PASSED')
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
