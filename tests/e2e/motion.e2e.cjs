/**
 * End-to-end test of speed curves, motion tracking, beat sync and multi-camera
 * in the built Electron app, driving the real UI and checking the export
 * render/mix paths.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/motion.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-motion-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const log = (...a) => console.log('STEP', ...a)
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: got ${a}, expected ${b} ±${tol}`)

// Frame-numbered video (red = frame*2 mod 256) with a 1 kHz tone, 4 s.
run(['-f', 'lavfi', '-i', "color=c=black:s=640x360:r=30:d=4,format=rgb24,geq=r='mod(N*2,256)':g='128':b='0'",
  '-f', 'lavfi', '-i', 'sine=frequency=1000:sample_rate=48000:duration=4',
  '-c:v', 'libx264', '-crf', '4', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-shortest', path.join(SP, 'frames.mp4')])
// A black/white "ball" moving over a test pattern, 4 s.
run(['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=4',
  '-f', 'lavfi', '-i', 'color=c=black:size=28x28:rate=30:duration=4,drawbox=x=7:y=7:w=14:h=14:color=white:t=fill',
  '-filter_complex', "[0][1]overlay=x='60+120*t-14':y='180+80*sin(2*t)-14':eval=frame",
  '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-g', '30', path.join(SP, 'ball.mp4')])
// Sticker image.
run(['-f', 'lavfi', '-i', 'color=c=0xff00ff:s=64x64', '-frames:v', '1', path.join(SP, 'sticker.png')])
// 100 BPM click track, 12 s.
run(['-f', 'lavfi', '-i', "aevalsrc='0.8*sin(2*PI*1000*t)*exp(-mod(t-0.3+0.6,0.6)*60)*gte(t,0.3)':s=44100:d=12", path.join(SP, 'clicks.wav')])
// Two "cameras" (red / blue) that recorded the same bursts; B started 2.5 s after A.
{
  const sr = 48000
  const n = sr * 24
  const b = Buffer.alloc(44 + n * 2)
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40)
  let seed = 5
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31) - 0.5
  const x = new Float32Array(n)
  for (let i = 0; i < n; i++) x[i] = 0.01 * rnd()
  for (let k = 0; k < 40; k++) {
    const s = Math.floor((rnd() + 0.5) * (n - 6000))
    for (let i = 0; i < 5000; i++) x[s + i] += 0.6 * rnd() * Math.exp(-i / 1500)
  }
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i])) * 32767), 44 + i * 2)
  fs.writeFileSync(path.join(SP, 'scene.wav'), b)
  run(['-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=30:d=10', '-ss', '1', '-t', '10', '-i', path.join(SP, 'scene.wav'), '-shortest', '-pix_fmt', 'yuv420p', '-c:a', 'aac', path.join(SP, 'camA.mp4')])
  run(['-f', 'lavfi', '-i', 'color=c=blue:s=320x180:r=30:d=10', '-ss', '3.5', '-t', '10', '-i', path.join(SP, 'scene.wav'), '-shortest', '-pix_fmt', 'yuv420p', '-c:a', 'aac', path.join(SP, 'camB.mp4')])
}

;(async () => {
  const app = await _electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.'], env: { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: path.join(SP, 'home') } })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  const files = ['frames.mp4', 'ball.mp4', 'sticker.png', 'clicks.wav', 'camA.mp4', 'camB.mp4'].map((f) => path.join(SP, f))
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, files)
  await win.click('text=Import')
  await win.waitForSelector('.media-card >> nth=5')
  const P = (fn, arg) => win.evaluate(fn, arg)
  const project = () => P(() => window.__clPreview.editor.getState().project)
  const clipsOf = async (name) => Object.values((await project()).clips).filter((c) => c.name.startsWith(name))
  const waitFor = async (fn, msg, timeout = 30000) => {
    const t0 = Date.now()
    for (;;) {
      const v = await fn()
      if (v) return v
      if (Date.now() - t0 > timeout) throw new Error('timeout: ' + msg)
      await win.waitForTimeout(150)
    }
  }
  const clearTimeline = () => P(() => window.__clPreview.editor.getState().apply('clear', (p) => { p.clips = {}; p.transitions = {}; p.markers = []; p.multicams = {} }))
  // Clicking a clip also seeks to the clicked time; these steps depend on the playhead, so keep it.
  const selectClip = async (id) => {
    const ph = await P(() => window.__clPreview.editor.getState().playhead)
    await win.click(`.clip[data-clip-id="${id}"]`)
    await P((t) => window.__clPreview.editor.getState().setPlayhead(t), ph)
  }

  // ---- 1. Speed curve via the UI, checked on the export frame renderer and the export mix.
  await win.dblclick('.media-card:has-text("frames.mp4")')
  const [frames] = await waitFor(() => clipsOf('frames'), 'frames clip')
  await selectClip(frames.id)
  await win.click('[data-testid="speed-section"] [role="tab"]:has-text("Curve")')
  await win.click('[aria-label="Speed curve Hero"]')
  const curved = (await project()).clips[frames.id]
  assert.equal(curved.speedCurve.preset, 'hero')
  assert.ok(curved.duration > 5e6, `hero ramp lengthens the clip (got ${curved.duration})`)
  await win.waitForSelector('[data-testid="speed-curve-graph"] circle')
  await win.locator('[data-testid="speed-section"]').screenshot({ path: path.join(SP, 'speed-curve.png') })
  const D = curved.duration
  const red = async (t) => (await P(([t]) => window.__clPreview.pixelAt(t, 960, 540), [t]))[0]
  // Normal-speed part (u≈0.1–0.2) advances ~9 frames per 0.3 s; slow part (u≈0.5) ~2 frames.
  const fast = (await red(Math.round(D * 0.15) + 300000)) - (await red(Math.round(D * 0.15)))
  const slow = (await red(Math.round(D * 0.52) + 300000)) - (await red(Math.round(D * 0.52)))
  near(fast, 18, 4, 'source advance at 1x (red = 2×frame)')
  near(slow, 4.5, 3, 'source advance at 0.25x')
  // Export mix: the 1 kHz tone keeps its pitch through the ramp (keep pitch is on by default).
  const toneSlow = await P(([a, b]) => window.__clMotion.mixTone(a, b), [Math.round(D * 0.47), Math.round(D * 0.58)])
  const toneFast = await P(([a, b]) => window.__clMotion.mixTone(a, b), [Math.round(D * 0.05), Math.round(D * 0.25)])
  near(toneSlow.hz, 1000, 25, 'pitch kept in slow section')
  near(toneFast.hz, 1000, 25, 'pitch kept in normal section')
  assert.ok(toneSlow.rms > 0.05, `ramped audio is audible (rms ${toneSlow.rms})`)
  // Turning "keep pitch" off: tape-style, the slow section drops in pitch.
  await win.click('[data-testid="speed-section"] label:has-text("Keep audio pitch") input')
  const tape = await P(([a, b]) => window.__clMotion.mixTone(a, b), [Math.round(D * 0.48), Math.round(D * 0.56)])
  near(tape.hz, 250, 40, 'pitch follows speed without keep pitch')
  log('speed curve ok', { fast, slow, keptHz: Math.round(toneSlow.hz), tapeHz: Math.round(tape.hz) })

  // ---- 2. Motion tracking via the dialog, then a sticker follows the ball.
  await clearTimeline()
  await P(() => window.__clPreview.editor.getState().setPlayhead(0))
  await win.dblclick('.media-card:has-text("ball.mp4")')
  const [ball] = await waitFor(() => clipsOf('ball'), 'ball clip')
  await selectClip(ball.id)
  await win.click('[data-testid="tracking-section"] button:has-text("Track an object")')
  await win.waitForSelector('[data-testid="tracking-stage"] img', { timeout: 20000 })
  const box = await win.locator('[data-testid="tracking-stage"]').boundingBox()
  // Ball centre at t=0 is (60, 180) in a 640×360 frame; draw a 44 px box around it.
  const sx = (x) => box.x + (x / 640) * box.width
  const sy = (y) => box.y + (y / 360) * box.height
  await win.mouse.move(sx(38), sy(158))
  await win.mouse.down()
  await win.mouse.move(sx(70), sy(190), { steps: 4 })
  await win.mouse.move(sx(82), sy(202), { steps: 4 })
  await win.mouse.up()
  await win.click('button:has-text("Start tracking")')
  const tracked = await waitFor(async () => (await project()).clips[ball.id].tracking, 'tracking result', 60000)
  assert.ok(tracked.samples.length >= 110, `tracked frames: ${tracked.samples.length}`)
  let maxErr = 0
  for (const s of tracked.samples) {
    const t = s.t / 1e6
    maxErr = Math.max(maxErr, Math.hypot(s.x * 640 - (60 + 120 * t), s.y * 360 - (180 + 80 * Math.sin(2 * t))))
  }
  assert.ok(maxErr < 6, `tracking error ${maxErr.toFixed(2)} px`)
  await win.locator('.tracking-dialog').screenshot({ path: path.join(SP, 'tracking-dialog.png') })
  await win.click('.modal button:has-text("Done")')
  // Sticker on its own track over the ball clip.
  await win.dblclick('.media-card:has-text("sticker.png")')
  const [sticker] = await waitFor(() => clipsOf('sticker'), 'sticker clip')
  await P(([sid]) => window.__clPreview.editor.getState().apply('overlay', (p) => {
    const vt = p.tracks.find((t) => t.kind === 'video')
    p.tracks.unshift({ ...vt, id: 'trk_e2e_overlay', name: 'Overlay' })
    Object.assign(p.clips[sid], { trackId: 'trk_e2e_overlay', start: 0, duration: 4000000 })
  }), [sticker.id])
  await selectClip(sticker.id)
  await win.selectOption('[data-testid="follow-section"] select', ball.id)
  const follower = await waitFor(async () => {
    const c = (await project()).clips[sticker.id]
    return c.trackingLink && c.keyframes['visual.transform.x'] ? c : null
  }, 'follower keyframes')
  const kx = follower.keyframes['visual.transform.x']
  const ky = follower.keyframes['visual.transform.y']
  // Ball moves 120 px/s across a 640 px frame shown full-width: +0.5625 of the canvas over 3 s.
  near(kx.at(-1).value - kx[0].value, (120 * (kx.at(-1).time - kx[0].time) / 1e6) / 640, 0.02, 'sticker x follows the ball')
  assert.ok(kx.length < tracked.samples.length * 0.6, `keyframes simplified (${kx.length})`)
  assert.ok(ky.length > 3, 'y keyframes follow the sine path')
  // The sticker keeps its offset from the ball (it sat at the centre when attached at t = 0, ball at (60, 180)).
  // The exact (export) renderer draws it at ball(2 s) + offset = (300 + 260, 119.5) of 640×360.
  const W = (await project()).settings.width
  const H = (await project()).settings.height
  const px = await P(([t, x, y]) => window.__clPreview.pixelAt(t, x, y), [2000000, Math.round((560 / 640) * W), Math.round((119.5 / 360) * H)])
  assert.ok(px[0] > 200 && px[1] < 60 && px[2] > 200, `sticker follows the ball at 2 s: ${px}`)
  const px0 = await P(([t, x, y]) => window.__clPreview.pixelAt(t, x, y), [0, Math.round(W / 2), Math.round(H / 2)])
  assert.ok(px0[0] > 200 && px0[1] < 60 && px0[2] > 200, `sticker where it was at attach time: ${px0}`)
  log('motion tracking ok', { samples: tracked.samples.length, maxErr: maxErr.toFixed(2), keys: kx.length })

  // ---- 3. Beats: detect, mark, cut to the beat.
  await clearTimeline()
  await win.dblclick('.media-card:has-text("clicks.wav")')
  const [music] = await waitFor(() => clipsOf('clicks'), 'music clip')
  await selectClip(music.id)
  // Found automatically when music lands on the timeline; the button stays for re-detection.
  const summary = await win.waitForSelector('[data-testid="beat-summary"]', { timeout: 30000 })
  const text = await summary.textContent()
  const bpm = Number(text.match(/([\d.]+) BPM/)[1])
  near(bpm, 100, 1.5, 'detected tempo')
  await win.click('[data-testid="beat-section"] button:has-text("Mark beats")')
  const markers = (await project()).markers
  assert.ok(markers.length >= 18, `beat markers: ${markers.length}`)
  for (const m of markers.slice(0, 6)) near(((m.time / 1e6 - 0.3) / 0.6) % 1 < 0.5 ? ((m.time / 1e6 - 0.3) / 0.6) % 1 : ((m.time / 1e6 - 0.3) / 0.6) % 1 - 1, 0, 0.06, 'marker on a click')
  // Three ball clips on the video track, cut to 2 beats each.
  for (let i = 0; i < 3; i++) await win.dblclick('.media-card:has-text("ball.mp4")')
  const balls = await waitFor(async () => { const b = await clipsOf('ball'); return b.length === 3 ? b : null }, 'three ball clips')
  // Line them up on one track (double-click drops each at the playhead on a free track).
  await P(([ids]) => window.__clPreview.editor.getState().apply('line up', (p) => {
    ids.forEach((id, i) => Object.assign(p.clips[id], { trackId: 'trk_e2e_overlay', start: i * 4000000 }))
  }), [balls.map((b) => b.id)])
  await selectClip(music.id)
  await win.selectOption('[aria-label="Beats per clip"]', '2')
  await win.click('[data-testid="beat-section"] button:has-text("Cut to beat")')
  await win.waitForTimeout(300)
  const cut = (await clipsOf('ball')).sort((a, b) => a.start - b.start)
  if (Math.abs(cut[0].duration - 1200000) > 40000) console.log('DEBUG', JSON.stringify(cut.map((c) => [c.trackId, c.start, c.duration])), await win.locator('.toast').allTextContents().catch(() => []), JSON.stringify((await project()).tracks.map((t) => [t.id, t.kind])))
  near(cut[0].duration / 1e6, 1.2, 0.04, 'clip lasts 2 beats')
  near(cut[1].start, cut[0].start + cut[0].duration, 1, 'clips back to back')
  log('beats ok', { bpm, markers: markers.length })

  // ---- 4. Multi-camera: sync two cameras by audio, then switch angle with a key.
  await clearTimeline()
  await win.dblclick('.media-card:has-text("camA.mp4")')
  await win.dblclick('.media-card:has-text("camB.mp4")')
  const cams = await waitFor(async () => { const c = await clipsOf('cam'); return c.length === 2 ? c : null }, 'camera clips')
  await P(([ids]) => window.__clPreview.editor.getState().select(ids), [cams.map((c) => c.id)])
  await win.click('[data-testid="multicam-create"] button')
  const group = await waitFor(async () => Object.values((await project()).multicams ?? {})[0], 'multicam group', 30000)
  // camB's source 0 = camA's 2.5 s, so with camA at multicam 0, camB's offset is -2.5 s.
  near(group.angles[1].offset - group.angles[0].offset, -2500000, 30000, 'angles synced by audio')
  const program = Object.values((await project()).clips).filter((c) => c.multicam)
  assert.ok(program.length >= 1)
  const t = program[0].start + 4000000
  await P(([t]) => window.__clPreview.editor.getState().setPlayhead(t), [t])
  await selectClip(program[0].id)
  await win.waitForSelector('[data-testid="multicam-section"] .angle-tile')
  await win.keyboard.press('2')
  const after = await waitFor(async () => {
    const pc = Object.values((await project()).clips).filter((c) => c.multicam)
    return pc.some((c) => c.start === t && c.multicam.angle === 1) ? pc : null
  }, 'angle switch')
  await win.waitForTimeout(500)
  await win.locator('[data-testid="multicam-section"]').scrollIntoViewIfNeeded()
  await win.locator('[data-testid="multicam-section"]').screenshot({ path: path.join(SP, 'multicam.png') })
  const switched = after.find((c) => c.start === t)
  assert.equal(switched.multicam.angle, 1)
  const before = await P(([t]) => window.__clPreview.pixelAt(t, 960, 540), [t - 500000])
  const later = await P(([t]) => window.__clPreview.pixelAt(t, 960, 540), [t + 500000])
  assert.ok(before[0] > 200 && before[2] < 60, `camera A (red) before the cut: ${before}`)
  assert.ok(later[2] > 200 && later[0] < 60, `camera B (blue) after the cut: ${later}`)
  const audioClips = Object.values((await project()).clips).filter((c) => c.type === 'audio')
  assert.equal(audioClips.length, 1, 'one continuous audio clip for the multicam')
  log('multicam ok', { offsetMs: (group.angles[1].offset - group.angles[0].offset) / 1000 })

  await win.screenshot({ path: path.join(SP, 'motion.png') })
  const bad = errors.filter((e) => !/Autofill|DevTools/.test(e))
  assert.deepEqual(bad, [], 'no renderer errors')
  console.log('MOTION E2E PASSED', SP)
  await app.close()
})().catch((e) => {
  console.error('MOTION E2E FAILED', e)
  process.exit(1)
})
