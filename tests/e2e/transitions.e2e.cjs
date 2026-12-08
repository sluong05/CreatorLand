/**
 * Transitions keep both clips moving. A transition is centered on the cut, so
 * the outgoing clip runs out of footage halfway through and the incoming clip
 * has none before its start; both used to freeze there (a visible "pause" in
 * spin and circle). This exports a real circle (iris) transition between two
 * frame-numbered clips and checks, frame by frame in the exported file, that
 * the incoming clip (center of the circle) and the outgoing clip (corner,
 * outside the circle) both keep advancing, then that the export matches the
 * paused preview inside the transition, for spin as well.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/transitions.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-transitions-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const log = (...a) => console.log('STEP', ...a)
const W = 320
const H = 180
const F = (n) => path.join(SP, n)
const x264 = ['-c:v', 'libx264', '-crf', '4', '-g', '30', '-pix_fmt', 'yuv420p']
// Flat frames: clip A's red = 2*frame, clip B's green = 2*frame (30 fps, 4 s, no wrap).
run(['-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=30:d=4,format=rgb24,geq=r='2*N':g='0':b='0'`, ...x264, F('a.mp4')])
run(['-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=30:d=4,format=rgb24,geq=r='0':g='2*N':b='0'`, ...x264, F('b.mp4')])

;(async () => {
  const app = await _electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.'], env: { ...process.env, CREATORLAND_CACHE: F('cache'), CREATORLAND_HOME: F('home') } })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  const P = (fn, arg) => win.evaluate(fn, arg)
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [F('a.mp4'), F('b.mp4')])
  await win.click('text=Import')
  await win.waitForSelector('.media-card >> nth=1')
  await win.waitForFunction(() => {
    const m = Object.values(window.__clPreview.editor.getState().project.media)
    return m.length === 2 && m.every((x) => x.duration > 0)
  }, null, { timeout: 30000 })
  await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = w; p.settings.height = h; p.settings.aspectPreset = '16:9'; p.settings.fps = 30 }), [W, H])
  // A: 0–3 s, B: 3–6 s, both added by the app itself.
  await win.dblclick('.media-card:has-text("a.mp4")')
  await win.dblclick('.media-card:has-text("b.mp4")')
  const ids = await P(() => {
    const ed = window.__clPreview.editor.getState()
    ed.apply('layout', (p) => {
      const cs = Object.values(p.clips).sort((x, y) => x.start - y.start)
      cs[0].duration = 3_000_000
      cs[1].start = 3_000_000
      cs[1].duration = 3_000_000
    })
    return Object.values(window.__clPreview.editor.getState().project.clips).sort((x, y) => x.start - y.start).map((c) => c.id)
  })
  const setTransition = (type) => P(([a, b, type]) => window.__clPreview.editor.getState().apply('tr', (p) => {
    p.transitions = { tr1: { id: 'tr1', type, fromClipId: a, toClipId: b, duration: 1_000_000 } }
  }), [ids[0], ids[1], type])

  let lastJob = null
  const exportTo = async (name) => {
    const out = path.join(SP, name)
    await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, out)
    const r = await P(async (name) => {
      const p = window.__clExport.project()
      const s = { ...window.__clExport.defaults(0, 6_000_000), fps: 30, encoderSpeed: 'fast', includeAudio: false }
      const outPath = await window.creatorland.export.chooseOutput(name.replace(/\.[^.]+$/, ''), s.format)
      return window.creatorland.export.start(p, { ...s, outputPath: outPath })
    }, name)
    assert.ok(r.ok, r.error)
    const t0 = Date.now()
    for (;;) {
      const job = await P((n) => window.creatorland.export.list().then((r) => r.history.find((j) => j.name === n) ?? null), name)
      if (job) {
        assert.equal(job.state, 'done', job.error)
        lastJob = job
        break
      }
      if (Date.now() - t0 > 180000) throw new Error('export timed out')
      await new Promise((r) => setTimeout(r, 250))
    }
    return execFileSync(ff, ['-v', 'error', '-i', out, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 30 })
  }
  const px = (raw, frame, x, y) => {
    const i = (frame * W * H + y * W + x) * 4
    return [raw[i], raw[i + 1], raw[i + 2]]
  }

  // ---- Circle: window 2.5–3.5 s = output frames 75..104.
  await setTransition('iris')
  const raw = await exportTo('iris.mp4')
  const bGreen = []
  const aRed = []
  for (let f = 76; f <= 104; f++) bGreen.push(px(raw, f, W / 2, H / 2)[1])
  for (let f = 75; f <= 101; f++) aRed.push(px(raw, f, 2, 2)[0])
  log('circle center (incoming clip, green):', bGreen.join(' '))
  log('circle corner (outgoing clip, red):', aRed.join(' '))
  const monotonic = (xs) => xs.every((v, i) => i === 0 || v >= xs[i - 1] - 2)
  assert.ok(monotonic(bGreen), 'incoming clip never goes backwards')
  assert.ok(monotonic(aRed), 'outgoing clip never goes backwards')
  // Before the fix the incoming clip sat on its first frame (green 0) until the cut at frame 90,
  // and the outgoing clip sat on its last frame (red ~178) from frame 90 on. Now the incoming
  // clip eases in from rest (D/8 = 125 ms, ~4 source frames, by the cut).
  assert.ok(px(raw, 90, W / 2, H / 2)[1] >= 4, `incoming clip already moving at the cut (green ${px(raw, 90, W / 2, H / 2)[1]})`)
  assert.ok(px(raw, 98, 2, 2)[0] - px(raw, 90, 2, 2)[0] >= 6, 'outgoing clip still moving after the cut')
  // No frozen stretch: once the clips are visibly moving (rate >= ~0.3x), no source frame is
  // held for more than 4 output frames (before the fix: 15). Source frame = channel / 2.
  const longestRun = (xs) => {
    const n = xs.map((v) => Math.round(v / 2))
    let max = 1
    let cur = 1
    for (let i = 1; i < n.length; i++) {
      cur = n[i] === n[i - 1] ? cur + 1 : 1
      max = Math.max(max, cur)
    }
    return max
  }
  assert.ok(longestRun(bGreen.slice(10)) <= 4, `incoming clip doesn't freeze: ${bGreen.join(' ')}`)
  assert.ok(longestRun(aRed.slice(0, 18)) <= 4, `outgoing clip doesn't freeze: ${aRed.join(' ')}`)
  // After the transition, B plays at normal speed from where the ease left it (frame 15 at 3.5 s).
  assert.ok(Math.abs(px(raw, 120, W / 2, H / 2)[1] - 2 * 30) <= 4, 'incoming clip continues in sync after the transition')
  log('circle transition: both clips keep moving through the export')

  // ---- Fast path: only the transition window (30 frames) is rendered by the app; FFmpeg cuts the rest.
  assert.ok(lastJob.notes.some((n) => /^Fast export: .*1 transition\/effect window \(30 frames\) rendered by the app/.test(n)), `fast export with a rendered window: ${JSON.stringify(lastJob.notes)}`)
  // Same pixels as the frame-by-frame export, frame for frame (the window itself is identical).
  await P(() => localStorage.setItem('creatorland.export.directOff', '1'))
  const slow = await exportTo('iris-frames.mp4')
  await P(() => localStorage.removeItem('creatorland.export.directOff'))
  assert.ok(lastJob.notes.every((n) => !/^Fast export/.test(n)), 'reference export is frame by frame')
  assert.equal(raw.length, slow.length, 'same frame count')
  const N = raw.length / (W * H * 4)
  const framePsnr = (a, b, i) => {
    let se = 0
    for (let k = i * W * H * 4; k < (i + 1) * W * H * 4; k += 4) for (let c = 0; c < 3; c++) se += (a[k + c] - b[k + c]) ** 2
    return se === 0 ? 99 : 10 * Math.log10((255 * 255) / (se / (W * H * 3)))
  }
  let worstWin = 99
  let worstCut = 99
  for (let i = 0; i < N; i++) {
    const v = framePsnr(raw, slow, i)
    if (i >= 75 && i < 105) worstWin = Math.min(worstWin, v)
    else worstCut = Math.min(worstCut, v)
  }
  assert.ok(worstWin >= 45, `transition window matches the frame-by-frame export (worst PSNR ${worstWin.toFixed(1)})`)
  assert.ok(worstCut >= 35, `cuts match the frame-by-frame export (worst PSNR ${worstCut.toFixed(1)})`)
  log(`fast export with the transition rendered by the app matches the frame-by-frame export (worst PSNR window ${worstWin.toFixed(1)}, cuts ${worstCut.toFixed(1)} dB)`)

  // ---- Export matches the paused preview inside the transition (circle and spin).
  const psnr = async (raw, frames) => {
    let worst = 99
    for (const i of frames) {
      const ref = Buffer.from((await P(([t]) => window.__clExport.renderFrame(t, 1), [Math.round((i * 1e6) / 30)])).rgba, 'base64')
      const got = raw.subarray(i * W * H * 4, (i + 1) * W * H * 4)
      let se = 0
      for (let k = 0; k < got.length; k += 4) for (let c = 0; c < 3; c++) se += (got[k + c] - ref[k + c]) ** 2
      worst = Math.min(worst, se === 0 ? 99 : 10 * Math.log10((255 * 255) / (se / ((got.length / 4) * 3))))
    }
    return worst
  }
  log('comparing with preview')
  const frames = [76, 82, 89, 90, 91, 97, 103]
  const wi = await psnr(raw, frames)
  assert.ok(wi >= 30, `circle export matches preview (worst PSNR ${wi.toFixed(1)})`)
  await setTransition('spin')
  const spin = await exportTo('spin.mp4')
  const ws = await psnr(spin, frames)
  assert.ok(ws >= 30, `spin export matches preview (worst PSNR ${ws.toFixed(1)})`)
  log(`export matches the paused preview inside the transition (worst PSNR circle ${wi.toFixed(1)}, spin ${ws.toFixed(1)} dB)`)

  // ---- Shader transitions (both clips blended per pixel) export like the preview.
  await setTransition('ink')
  const ink = await exportTo('ink.mp4')
  // 37% in, the ink blot has spread from the center (incoming green) but not reached the corner (outgoing red).
  // Outgoing clip A is bright red there (~150-170); incoming B is still nearly black (green ~2).
  const incomingShare = (x0, y0, x1, y1, fr = 86) => {
    let g = 0
    let n = 0
    for (let y = Math.round(y0); y < y1; y += 2) for (let x = Math.round(x0); x < x1; x += 2) {
      if (px(ink, fr, x, y)[0] < 40) g++
      n++
    }
    return g / n
  }
  const inkCenter = incomingShare(W / 4, H / 4, (3 * W) / 4, (3 * H) / 4)
  const inkCorner = incomingShare(0, 0, W / 8, H / 8)
  assert.ok(inkCenter > 0.25, `ink: the center mostly shows the incoming clip (${inkCenter.toFixed(2)})`)
  assert.ok(inkCorner < 0.05, `ink: the corner still shows the outgoing clip (${inkCorner.toFixed(2)})`)
  const wInk = await psnr(ink, frames)
  assert.ok(wInk >= 30, `ink export matches preview (worst PSNR ${wInk.toFixed(1)})`)
  await setTransition('film-burn')
  const burn = await exportTo('film-burn.mp4')
  // Mid-transition the burn adds bright warm light on top of the red/green clips.
  let warm = 0
  for (let y = 0; y < H; y += 4) for (let x = 0; x < W; x += 4) {
    const [r, g, b] = px(burn, 90, x, y)
    if (r > 200 && g > 120 && b > 40) warm++
  }
  assert.ok(warm > 50, `film burn: warm highlights at the cut (${warm} samples)`)
  const wBurn = await psnr(burn, frames)
  assert.ok(wBurn >= 30, `film burn export matches preview (worst PSNR ${wBurn.toFixed(1)})`)
  log(`shader transitions export like the preview (ink center ${inkCenter.toFixed(2)} incoming; worst PSNR ink ${wInk.toFixed(1)}, film burn ${wBurn.toFixed(1)} dB; ${warm} warm samples)`)

  assert.deepEqual(errors, [], 'no renderer errors')
  log('ALL PASSED', SP)
  // A finished export's worker can keep Electron from quitting promptly.
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 5000))])
  process.exit(0)
})().catch((e) => { console.error('FAIL', e.stack || e.message); process.exit(1) })
