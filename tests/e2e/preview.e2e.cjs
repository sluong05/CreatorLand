/**
 * End-to-end test of the preview engine in the built Electron app:
 * frame-accurate video decoding, live preview seeking, playback sync between
 * the audio clock and video frames, offline audio mixing, and the GPU layer
 * pass (chroma key, masks, rounded corners) + layer order.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/preview.e2e.cjs
 *
 * Fixture video encodes its own frame number: red channel = (frame * 2) mod 256,
 * so a sampled pixel tells exactly which source frame is on screen.
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-preview-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
// 4 s, 30 fps, frame-numbered video + 1 kHz sine audio (ffmpeg sine amplitude = 1/8).
run(['-f', 'lavfi', '-i', "color=c=black:s=640x360:r=30:d=4,format=rgb24,geq=r='mod(N*2,256)':g='128':b='0'",
  '-f', 'lavfi', '-i', 'sine=frequency=1000:sample_rate=48000:duration=4',
  '-c:v', 'libx264', '-crf', '4', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-shortest', path.join(SP, 'frames.mp4')])
// Green-screen still: pure green with a red square in the middle half.
run(['-f', 'lavfi', '-i', 'color=c=0x00ff00:s=200x200,drawbox=x=50:y=50:w=100:h=100:color=0xff0000:t=fill', '-frames:v', '1', path.join(SP, 'greenscreen.png')])
const log = (...a) => console.log('STEP', ...a)
const FPS = 30
const frameTime = (n) => Math.round((n * 1e6) / FPS)
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: got ${a}, expected ${b} ±${tol}`)

;(async () => {
  const app = await _electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.'] /* software WebGL on GPU-less CI */, env: { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: path.join(SP, 'home') } })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 960))
  // The app may open on a projects dashboard first.
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  const files = ['frames.mp4', 'greenscreen.png'].map((f) => path.join(SP, f))
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, files)
  await win.click('text=Import')
  await win.waitForSelector('.media-card >> nth=1')
  await win.dblclick('.media-card:has-text("frames.mp4")')
  assert.equal(await win.locator('.clip').count(), 1)
  log('imported and added video')

  const P = (fn, arg) => win.evaluate(fn, arg)
  // ---- 1. Exact (export-path) frame rendering: every sampled frame must be the right one.
  for (const n of [0, 1, 17, 59, 100, 119]) {
    const px = await P(([t]) => window.__clPreview.pixelAt(t, 960, 540), [frameTime(n)])
    near(px[0], (n * 2) % 256, 3, `exact render frame ${n} red`)
    near(px[1], 128, 6, `exact render frame ${n} green`)
  }
  log('exact frame rendering ok (6 frames)')

  // ---- 2. Live preview while paused: seek, wait for decoder, read the preview canvas.
  const previewPixel = () => P(() => {
    const c = document.querySelector('[data-testid="preview-canvas"]')
    const ctx = c.getContext('2d')
    return Array.from(ctx.getImageData(Math.floor(c.width / 2), Math.floor(c.height / 2), 1, 1).data)
  })
  for (const n of [45, 46, 12]) {
    await P(([t]) => window.__clPreview.editor.getState().setPlayhead(t), [frameTime(n)])
    await win.waitForTimeout(400)
    near((await previewPixel())[0], (n * 2) % 256, 3, `paused preview frame ${n}`)
  }
  // Arrow key steps exactly one frame.
  await win.click('.preview__stage', { position: { x: 5, y: 5 } })
  await win.keyboard.press('ArrowRight')
  await win.waitForTimeout(400)
  near((await previewPixel())[0], 26, 3, 'frame step shows next frame')
  log('paused preview seeking ok')

  // ---- 3. Offline mix (export audio path) equals the source level, follows clip volume and mute.
  const rms0 = await P(() => window.__clPreview.mixRms(500000, 1500000))
  near(rms0[0], 0.125 / Math.SQRT2, 0.01, 'mixed RMS L at unity')
  near(rms0[1], 0.125 / Math.SQRT2, 0.01, 'mixed RMS R at unity')
  await P(() => {
    const ed = window.__clPreview.editor.getState()
    const id = Object.keys(ed.project.clips)[0]
    ed.apply('vol', (p) => { p.clips[id].audio.volume = 0.5 })
  })
  const rmsHalf = await P(() => window.__clPreview.mixRms(500000, 1500000))
  near(rmsHalf[0], 0.125 / Math.SQRT2 / 2, 0.006, 'mixed RMS at volume 0.5')
  await P(() => {
    const ed = window.__clPreview.editor.getState()
    ed.apply('mute', (p) => { p.tracks[0].muted = true })
  })
  const rmsMuted = await P(() => window.__clPreview.mixRms(500000, 1500000))
  assert.ok(rmsMuted[0] < 1e-4, 'muted track is silent')
  await P(() => {
    const ed = window.__clPreview.editor.getState()
    ed.apply('unmute', (p) => { p.tracks[0].muted = false; p.clips[Object.keys(p.clips)[0]].audio.volume = 1 })
  })
  log('offline audio mix ok', rms0.map((v) => v.toFixed(4)).join(','), rmsHalf[0].toFixed(4))

  // ---- 4. Playback: clock advances in real time; displayed frame tracks the playhead.
  await P(() => window.__clPreview.editor.getState().setPlayhead(0))
  // Count animation frames while playing, to tell a machine that can't keep up
  // (2-core CI with software GL) from real A/V drift.
  await P(() => {
    window.__rafN = 0
    const tick = () => { window.__rafN++; if (window.__rafN < 1e6) requestAnimationFrame(tick) }
    requestAnimationFrame(tick)
  })
  const raf0 = Date.now()
  await win.keyboard.press('Space')
  const samples = []
  const t0 = Date.now()
  for (let i = 0; i < 8; i++) {
    await win.waitForTimeout(250)
    samples.push(await P(() => {
      const c = document.querySelector('[data-testid="preview-canvas"]')
      const px = c.getContext('2d').getImageData(Math.floor(c.width / 2), Math.floor(c.height / 2), 1, 1).data
      return { t: window.__clPreview.editor.getState().playhead, red: px[0], dbg: window.__clPreview.debug(), wall: Date.now() }
    }))
  }
  await win.keyboard.press('Space')
  const last = samples[samples.length - 1]
  console.log('playback clock:', last.dbg.clock, 'audio ctx:', last.dbg.contextState, 'sources:', last.dbg.activeSources, 'videos:', last.dbg.videoElements)
  console.log('playhead samples (s):', samples.map((s) => (s.t / 1e6).toFixed(3)).join(' '))
  // Start-up (audio context resume, first decode) may take a moment on slow
  // machines, but must be short; once running, the clock must keep real time.
  const first = samples.findIndex((s) => s.t > 0)
  assert.ok(first >= 0 && (samples[first].wall - t0) / 1000 < 1.5, 'playback started within 1.5 s')
  // Rate from the live clock: the store's playhead only moves when a frame is
  // drawn, and a CPU-starved runner can skip frames for a few hundred ms.
  const ref = samples[Math.min(first, samples.length - 4)]
  console.log('clock samples (s):', samples.map((s) => (s.dbg.time == null ? '-' : (s.dbg.time / 1e6).toFixed(3))).join(' '))
  near((last.dbg.time - ref.dbg.time) / 1e6, (last.wall - ref.wall) / 1000, 0.2, 'playback clock advanced in real time')
  if (last.dbg.clock === 'audio') assert.ok(samples.some((s) => s.dbg.activeSources > 0), 'audio sources were scheduled while playing')
  // Sync: every sample (after start-up) shows a frame within ±3 frames (100 ms) of the playhead.
  let worst = 0
  for (const s of samples.slice(1)) {
    const shown = s.red / 2
    // red wraps at 256 (frame 128); the fixture is 120 frames so no wrap.
    const expected = (s.t * FPS) / 1e6
    worst = Math.max(worst, Math.abs(shown - expected))
  }
  console.log('offsets', samples.map((s) => (s.red / 2 - (s.t * FPS) / 1e6).toFixed(1)).join(' '))
  console.log('max A/V frame offset during playback:', worst.toFixed(2), 'frames')
  const fps = (await P(() => window.__rafN)) / ((Date.now() - raf0) / 1000)
  console.log('animation frames per second while playing:', fps.toFixed(1))
  const signed = samples.slice(1).map((s) => s.red / 2 - (s.t * FPS) / 1e6)
  const offs = signed.map(Math.abs)
  if (fps >= 24) {
    // The machine keeps up: allow a single sample up to 5 frames off, every other one ≤ 3.
    assert.ok(worst <= 5, `video stays within 5 frames of the clock (worst ${worst.toFixed(2)})`)
    assert.ok(offs.filter((o) => o > 3).length <= 1, `video stays within 3 frames of the clock on all but one sample (${offs.map((o) => o.toFixed(1)).join(' ')})`)
  } else {
    // CPU-starved (the decoder and compositor can't hold 30 fps), so single
    // samples jump around. Real drift still shows: a video running at the
    // wrong rate or stuck makes the offset trend away (30 frames/s when
    // stuck), and a constant offset moves the mean. Check both.
    const ts = samples.slice(1).map((s) => s.wall / 1000)
    const mt = ts.reduce((a, b) => a + b, 0) / ts.length
    const mo = signed.reduce((a, b) => a + b, 0) / signed.length
    const slope = ts.reduce((a, t, i) => a + (t - mt) * (signed[i] - mo), 0) / ts.reduce((a, t) => a + (t - mt) ** 2, 0)
    console.log(`starved machine: mean offset ${mo.toFixed(2)} frames, trend ${slope.toFixed(2)} frames/s`)
    assert.ok(Math.abs(mo) <= 6, `video has no constant offset from the clock (mean ${mo.toFixed(2)} frames)`)
    assert.ok(Math.abs(slope) <= 6, `video runs at the clock's rate (offset trend ${slope.toFixed(2)} frames/s)`)
  }
  log('playback sync ok')

  // ---- 5. Layer pass: chroma key, mask, rounded corners; overlay above main.
  // Every sample is rendered with the WebGL2 processor AND the CPU fallback; both must agree.
  const dbg = await P(() => window.__clPreview.debug())
  assert.equal(dbg.processor, 'gpu', `WebGL2 layer processor active (${dbg.gpuError})`)
  const pix = async (x, y) => {
    const g = await P(([x, y]) => window.__clPreview.pixelAt(1000000, x, y, 'auto'), [x, y])
    const c = await P(([x, y]) => window.__clPreview.pixelAt(1000000, x, y, 'cpu'), [x, y])
    for (let i = 0; i < 4; i++) near(c[i], g[i], 8, `CPU fallback matches GPU at ${x},${y} ch${i}`)
    return g
  }
  await P(() => window.__clPreview.editor.getState().setPlayhead(1000000))
  await win.dblclick('.media-card:has-text("greenscreen.png")')
  assert.equal(await win.locator('.clip').count(), 2)
  // Image fits the 1080p canvas: 1080×1080 box at x 420..1500; red square at 690..1230.
  let px = await pix(500, 100)
  near(px[1], 255, 6, 'green screen visible before keying')
  await P(() => {
    const ed = window.__clPreview.editor.getState()
    const id = Object.values(ed.project.clips).find((c) => c.type === 'image').id
    ed.apply('key', (p) => { Object.assign(p.clips[id].visual.chromaKey, { enabled: true, color: '#00ff00', similarity: 0.4, smoothness: 0.1, spill: 0.1 }) })
  })
  px = await pix(500, 100)
  near(px[0], 60, 4, 'keyed area shows the video below (frame 30 red)')
  near(px[1], 128, 8, 'keyed area shows the video below (green 128)')
  px = await pix(960, 540)
  assert.ok(px[0] > 230 && px[1] < 30, `red subject kept after keying: ${px}`)
  log('chroma key ok')
  // Ellipse mask over the image: corners of the box disappear, center stays.
  await P(() => {
    const ed = window.__clPreview.editor.getState()
    const id = Object.values(ed.project.clips).find((c) => c.type === 'image').id
    ed.apply('mask', (p) => {
      const v = p.clips[id].visual
      v.chromaKey.enabled = false
      Object.assign(v.mask, { shape: 'ellipse', centerX: 0.5, centerY: 0.5, width: 1, height: 1, rotation: 0, feather: 0, invert: false })
    })
  })
  px = await pix(440, 20)
  near(px[0], 60, 4, 'outside ellipse mask shows video below')
  px = await pix(960, 60)
  near(px[1], 255, 6, 'inside ellipse mask shows the image')
  // Blend mode multiply: green image × video (60,128,0) -> (0,128,0)
  await P(() => {
    const ed = window.__clPreview.editor.getState()
    const id = Object.values(ed.project.clips).find((c) => c.type === 'image').id
    ed.apply('blend', (p) => { const v = p.clips[id].visual; v.mask.shape = 'none'; v.blendMode = 'multiply' })
  })
  px = await pix(500, 100)
  near(px[0], 0, 4, 'multiply red')
  near(px[1], 128, 8, 'multiply green')
  // Rounded corners: the very corner pixel of the box is transparent.
  await P(() => {
    const ed = window.__clPreview.editor.getState()
    const id = Object.values(ed.project.clips).find((c) => c.type === 'image').id
    ed.apply('round', (p) => { const v = p.clips[id].visual; v.blendMode = 'normal'; v.cornerRadius = 0.2 })
  })
  px = await pix(425, 5)
  near(px[0], 60, 4, 'rounded corner shows the video below')
  px = await pix(500, 540)
  near(px[1], 255, 6, 'rounded image edge middle still visible')
  log('mask / blend / rounded corners ok')
  // Layer order: move the overlay track below the main track -> video covers the image.
  await P(() => {
    const ed = window.__clPreview.editor.getState()
    ed.apply('reorder', (p) => { p.tracks.reverse() })
  })
  px = await pix(960, 540)
  near(px[0], 60, 4, 'lower track is covered by the higher track')
  log('layer order ok')

  await win.screenshot({ path: path.join(SP, 'preview.png') })
  assert.deepEqual(errors, [], 'no renderer errors')
  log('ALL PASSED')
  await app.close()
})().catch((e) => { console.error('FAIL', e.message); process.exit(1) })
