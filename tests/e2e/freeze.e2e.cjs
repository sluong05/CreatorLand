/**
 * One-click freeze frame. Imports a frame-numbered clip (red = 2 × frame),
 * parks the playhead at 1 s and clicks the timeline's Freeze frame button.
 * Checks that the clip is split there with a held frame in between and the
 * rest pushed right, that the preview shows the same source frame for the
 * whole hold and resumes from it afterwards, that the length field ripples
 * the track, that Edit > Freeze Frame (Cmd/Ctrl+Shift+F) does the same, and
 * that both export paths (fast FFmpeg cut and frame by frame) hold exactly
 * that source frame.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/freeze.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-freeze-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const log = (...a) => console.log('STEP', ...a)
const W = 320
const H = 180
const F = (n) => path.join(SP, n)
// Flat frames: red = 2*frame (30 fps, 4 s).
run(['-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=30:d=4,format=rgb24,geq=r='2*N':g='0':b='0'`, '-c:v', 'libx264', '-crf', '4', '-g', '30', '-pix_fmt', 'yuv420p', F('a.mp4')])
const near = (got, want, tol = 4) => Math.abs(got - want) <= tol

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
  await P(() => localStorage.removeItem('creatorland.freezeDuration.v1'))
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [F('a.mp4')])
  await win.click('text=Import')
  await win.waitForSelector('.media-card')
  await win.waitForFunction(() => {
    const m = Object.values(window.__clPreview.editor.getState().project.media)
    return m.length === 1 && m[0].duration > 0
  }, null, { timeout: 30000 })
  await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = w; p.settings.height = h; p.settings.aspectPreset = '16:9'; p.settings.fps = 30 }), [W, H])
  await win.dblclick('.media-card:has-text("a.mp4")')
  await win.waitForFunction(() => Object.keys(window.__clPreview.editor.getState().project.clips).length === 1)
  const clips = () => P(() => Object.values(window.__clPreview.editor.getState().project.clips).sort((a, b) => a.start - b.start).map((c) => ({ id: c.id, start: c.start, duration: c.duration, sourceIn: c.sourceIn, freeze: !!c.freezeFrame })))
  const setPlayhead = (t) => P((t) => { const s = window.__clPreview.editor.getState(); s.clearSelection(); s.setPlayhead(t) }, t)
  // pixelAt builds a fresh renderer (and <video> element) per call. On the 2-core CI runner that
  // first exact seek occasionally yields no frame at all (black, red 0) although the same call
  // returns the right frame on retry (seen once in CI run 48006201159). A wrong frame still fails:
  // only a fully black read is retried, and it is logged.
  const red = async (t) => {
    for (let i = 0; ; i++) {
      const px = await P(([t, w, h]) => window.__clPreview.pixelAt(t, w / 2, h / 2), [t, W, H])
      if (px[0] + px[1] + px[2] > 0 || i === 2) return px[0]
      log(`black exact render at ${t} µs, retrying`)
    }
  }

  // ---- Toolbar button: playhead at 1 s (source frame 30, red 60).
  await setPlayhead(1_000_000)
  await win.click('.timeline__freeze')
  let cs = await clips()
  log('after freeze:', JSON.stringify(cs))
  assert.equal(cs.length, 3, 'split into before / hold / after')
  assert.deepEqual(cs.map((c) => [c.start, c.duration, c.freeze]), [[0, 1_000_000, false], [1_000_000, 3_000_000, true], [4_000_000, 3_000_000, false]])
  assert.equal(cs[1].sourceIn, 1_000_000, 'hold shows the frame under the playhead')
  assert.equal(cs[2].sourceIn, 1_000_000, 'after the hold the clip resumes from the frozen frame')
  assert.equal(await P(() => window.__clPreview.editor.getState().selection.clipIds[0]), cs[1].id, 'the new hold is selected')
  await win.waitForSelector('[data-testid="freeze-section"]')
  if (process.env.FREEZE_SCREENSHOT) await win.screenshot({ path: process.env.FREEZE_SCREENSHOT })

  await red(1_000_000) // warm-up: the first exact render after import can come back before the decoder has a frame
  const samples = []
  for (const t of [1_000_000, 1_500_000, 2_500_000, 3_966_000]) samples.push(await red(t))
  log('preview red during the hold:', samples.join(' '))
  assert.ok(samples.every((v) => near(v, 60)), `preview holds frame 30 (red 60): ${samples.join(' ')}`)
  const before = await red(966_667)
  const resume = await red(4_000_000)
  const later = await red(4_500_000)
  log(`preview red before ${before}, at resume ${resume}, 0.5 s later ${later}`)
  assert.ok(near(before, 58), 'frame before the hold')
  assert.ok(near(resume, 60), 'resumes on the frozen frame')
  assert.ok(near(later, 90), 'then plays on normally')

  // ---- Length field: 3 s -> 2 s ripples the clip after it.
  const input = win.locator('[data-testid="freeze-section"] input')
  await input.fill('2')
  await input.press('Enter')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.freezeFrame && c.duration === 2_000_000))
  cs = await clips()
  assert.deepEqual(cs.map((c) => c.start), [0, 1_000_000, 3_000_000], 'later clip moved left with the shorter hold')
  assert.equal(await P(() => localStorage.getItem('creatorland.freezeDuration.v1')), '2000000', 'new length becomes the default')
  log('length field: hold now 2 s, rest of the track rippled')

  // ---- Export 0..5 s and check the file frame by frame.
  const exportFile = async (name) => {
    const out = F(name)
    await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, out)
    const r = await P(async () => {
      const p = window.__clExport.project()
      const s = { ...window.__clExport.defaults(0, 5_000_000), fps: 30, encoderSpeed: 'fast', includeAudio: false }
      const outPath = await window.creatorland.export.chooseOutput('x', s.format)
      return window.creatorland.export.start(p, { ...s, outputPath: outPath })
    })
    assert.ok(r.ok, r.error)
    const t0 = Date.now()
    for (;;) {
      const job = await P((n) => window.creatorland.export.list().then((r) => r.history.find((j) => j.name === n) ?? null), name)
      if (job) {
        assert.equal(job.state, 'done', job.error)
        log('export notes:', JSON.stringify(job.notes))
        break
      }
      if (Date.now() - t0 > 60000) throw new Error('export timed out: ' + JSON.stringify(await P(() => window.creatorland.export.list())))
      await new Promise((r) => setTimeout(r, 250))
    }
    return execFileSync(ff, ['-v', 'error', '-i', out, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 30 })
  }
  for (const mode of ['fast', 'frame-by-frame']) {
    if (mode !== 'fast') await P(() => localStorage.setItem('creatorland.export.directOff', '1'))
    const raw = await exportFile(`freeze-${mode}.mp4`)
    const N = raw.length / (W * H * 4)
    const R = (f) => raw[(f * W * H + (H / 2) * W + W / 2) * 4]
    assert.equal(N, 150, 'five seconds at 30 fps')
    // Compare with the source file's own decoded frames (x264 makes the reds a little uneven).
    const srcRaw = execFileSync(ff, ['-v', 'error', '-i', F('a.mp4'), '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 30 })
    const S = (f) => srcRaw[(f * W * H + (H / 2) * W + W / 2) * 4]
    const hold = []
    for (let f = 30; f < 90; f++) hold.push(R(f))
    log(`source red, frames 28..32: ${[28, 29, 30, 31, 32].map(S).join(' ')}`)
    log('export red, frames 25..35:', Array.from({ length: 11 }, (_, i) => R(25 + i)).join(' '))
    log('export red, frames 85..100:', Array.from({ length: 16 }, (_, i) => R(85 + i)).join(' '))
    assert.ok(Math.max(...hold) - Math.min(...hold) <= 1, `export hold is one still picture: ${hold.join(' ')}`)
    assert.ok(near(hold[0], S(30), 3), `export holds source frame 30 (${hold[0]} vs ${S(30)})`)
    assert.ok(!near(hold[0], S(29), 1), 'and not the frame before it')
    for (let f = 20; f < 30; f++) assert.ok(near(R(f), S(f), 3), `export frame ${f} before the hold`)
    for (let k = 0; k < 20; k++) assert.ok(near(R(90 + k), S(30 + k), 3), `export resumes from source frame 30 (${90 + k}: ${R(90 + k)} vs ${S(30 + k)})`)
    log(`${mode} export: frames 30-89 all show source frame 30, playback resumes at frame 90`)
  }
  await P(() => localStorage.removeItem('creatorland.export.directOff'))

  // ---- Undo, then the Edit menu command (and its shortcut) does the same.
  await P(() => { const s = window.__clPreview.editor.getState(); s.undo(); s.undo() })
  assert.equal((await clips()).length, 1, 'undo restores the single clip')
  // Cmd/Ctrl+Shift+F is a native Edit-menu accelerator (it reaches the renderer as the menu command
  // below; Playwright key presses don't trigger native accelerators).
  const accel = await app.evaluate(({ Menu }) => {
    const find = (items) => { for (const i of items) { if (i.label === 'Freeze Frame') return i.accelerator; const s = i.submenu && find(i.submenu.items); if (s) return s } return null }
    return find(Menu.getApplicationMenu().items)
  })
  assert.equal(accel, 'CmdOrCtrl+Shift+F', 'Edit > Freeze Frame has the shortcut')
  await setPlayhead(500_000)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', 'freezeFrame'))
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).length === 3)
  cs = await clips()
  assert.equal(cs[1].sourceIn, 500_000, 'Edit > Freeze Frame freezes at the playhead')
  log('Edit > Freeze Frame works')

  // ---- Nothing under the playhead: a clear message, no change.
  await setPlayhead(20_000_000)
  await win.click('.timeline__freeze')
  await win.waitForSelector('text=Put the playhead over a video clip')
  assert.equal((await clips()).length, 3)

  assert.deepEqual(errors, [], 'no renderer errors')
  log('ALL PASSED', SP)
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 5000))])
  process.exit(0)
})().catch((e) => { console.error('FAIL', e.stack || e.message); process.exit(1) })
