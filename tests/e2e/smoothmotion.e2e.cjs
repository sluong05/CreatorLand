/**
 * Smooth slow-mo and motion blur, end to end in the real app.
 *
 *  1. Smooth slow-mo: a frame-numbered clip (red = 8 × source frame) slowed to
 *     0.25x. Without the option each source frame repeats 4 times; with it the
 *     export ramps evenly (red ≈ 2 × output frame). The export (sequential
 *     WebCodecs decode) matches the paused preview (exact <video> seeks).
 *  2. Motion blur: a white box keyframed across a black canvas. With motion
 *     blur its edges are smeared along the movement (wide ramp of grey), the
 *     still frames after the move stay sharp, and export matches preview.
 *  3. Speed blur: the frame-numbered clip at 4x with motion blur blends the
 *     source frames it skips (red between two frame values).
 *  4. Live playback of the slowed clip blends frames from the element's history.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/smoothmotion.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-smoothmotion-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const log = (...a) => console.log('STEP', ...a)
const W = 320
const H = 180
const F = (n) => path.join(SP, n)
const x264 = ['-c:v', 'libx264', '-crf', '2', '-g', '30', '-pix_fmt', 'yuv420p']
// red = 8 × frame (30 fps, 1 s, no wrap); a white clip for the moving box.
run(['-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=30:d=1,format=rgb24,geq=r='8*N':g='0':b='0'`, ...x264, F('ramp.mp4')])
run(['-f', 'lavfi', '-i', `color=c=white:s=${W}x${H}:r=30:d=2`, ...x264, F('white.mp4')])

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
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [F('ramp.mp4'), F('white.mp4')])
  await win.click('text=Import')
  await win.waitForSelector('.media-card >> nth=1')
  await win.waitForFunction(() => {
    const m = Object.values(window.__clPreview.editor.getState().project.media)
    return m.length === 2 && m.every((x) => x.duration > 0)
  }, null, { timeout: 30000 })
  await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = w; p.settings.height = h; p.settings.aspectPreset = '16:9'; p.settings.fps = 30 }), [W, H])
  await win.dblclick('.media-card:has-text("ramp.mp4")')
  const clipId = await P(() => Object.keys(window.__clPreview.editor.getState().project.clips)[0])
  const edit = (fn, arg) => P(([src, arg]) => window.__clPreview.editor.getState().apply('test', (p) => new Function('p', 'arg', src)(p, arg)), [`(${fn})(p, arg)`, arg])

  const exportTo = async (name, end) => {
    const out = path.join(SP, name)
    await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, out)
    const r = await P(async ([name, end]) => {
      const p = window.__clExport.project()
      const s = { ...window.__clExport.defaults(0, end), fps: 30, encoderSpeed: 'fast', includeAudio: false, quality: 'high' }
      const outPath = await window.creatorland.export.chooseOutput(name.replace(/\.[^.]+$/, ''), s.format)
      return window.creatorland.export.start(p, { ...s, outputPath: outPath })
    }, [name, end])
    assert.ok(r.ok, r.error)
    const t0 = Date.now()
    for (;;) {
      const job = await P((n) => window.creatorland.export.list().then((r) => r.history.find((j) => j.name === n) ?? null), name)
      if (job) {
        assert.equal(job.state, 'done', job.error)
        log(`${name}: ${job.notes.join(' | ')}`)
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
  const psnrVsPreview = async (raw, frames) => {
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

  // ---- 1. Smooth slow-mo: 0.25x for 2 s (source frames 0..15).
  await edit((p, id) => { const c = p.clips[id]; c.speed = 0.25; c.duration = 2_000_000 }, clipId)
  const plain = await exportTo('slow-plain.mp4', 2_000_000)
  const plainRed = []
  for (let f = 0; f < 60; f++) plainRed.push(px(plain, f, W / 2, H / 2)[0])
  log('0.25x, frames repeat:', plainRed.join(' '))
  // Open the clip's properties and turn the option on like a user would.
  await win.click(`.clip[data-clip-id="${clipId}"]`)
  await win.waitForSelector('[data-testid="smooth-slowmo"]', { timeout: 10000 })
  await win.check('[data-testid="smooth-slowmo"]')
  assert.equal(await P((id) => window.__clPreview.editor.getState().project.clips[id].slowMo, clipId), 'blend')
  const smooth = await exportTo('slow-smooth.mp4', 2_000_000)
  const red = []
  for (let f = 0; f < 56; f++) red.push(px(smooth, f, W / 2, H / 2)[0])
  log('0.25x smooth slow-mo:', red.join(' '))
  const steps = (xs) => xs.slice(1).map((v, i) => v - xs[i])
  const plainSteps = steps(plainRed)
  assert.ok(plainSteps.filter((d) => Math.abs(d) <= 1).length >= 35, 'without the option source frames repeat')
  // Expected: linear between the source frames (as the plain export shows them).
  // Source position of output frame f, in source frames (decoders show the frame at t + 1 ms).
  const expected = (f) => {
    const pos = ((f / 120) * 1e6 + 1000) / (1e6 / 30)
    const k = Math.floor(pos)
    const a = plainRed[4 * k]
    return a + ((plainRed[4 * k + 4] ?? a) - a) * (pos - k)
  }
  // Rendered frames (export's sequential decoder vs paused-preview seeks), before encoding.
  const seq = await P((ts) => window.__clExport.compareSequential(ts, 1, [160, 90]), Array.from({ length: 24 }, (_, i) => Math.round((i * 1e6) / 30)))
  log('rendered red (sequential, seek):', seq.probes.map((p) => p.join('/')).join(' '), 'PSNR', seq.diffs.join(' '))
  assert.ok(Math.min(...seq.diffs) >= 35, `sequential decode blends the same frames as seeks: ${seq.diffs.join(' ')}`)
  seq.probes.forEach(([a], f) => assert.ok(Math.abs(a - expected(f)) <= 2, `smooth slow-mo ramps evenly: frame ${f} red ${a}, expected ${expected(f)}`))
  // The encoded file follows (x264 smooths tiny frame-to-frame changes a little).
  red.forEach((v, f) => assert.ok(Math.abs(v - expected(f)) <= 4, `exported ramp: frame ${f} red ${v}, expected ${expected(f)}`))
  assert.ok(steps(red).every((d) => d >= 0 && d <= 5), `no jumps or steps back: ${red.join(' ')}`)
  const ps1 = await psnrVsPreview(smooth, [1, 2, 3, 6, 21, 33, 50])
  assert.ok(ps1 >= 35, `smooth slow-mo export matches the paused preview (worst PSNR ${ps1.toFixed(1)})`)
  log(`smooth slow-mo: even ramp, export = preview (worst PSNR ${ps1.toFixed(1)} dB), sequential = seek (${Math.min(...seq.diffs)} dB)`)

  // ---- 4. Live playback blends frames from the element's history.
  await P(() => window.__clPreview.editor.getState().setPlayhead(0))
  await P(() => document.activeElement?.blur())
  const before = await P(() => window.__clPreview.debug().blendedLive ?? 0)
  await win.keyboard.press('Space')
  await new Promise((r) => setTimeout(r, 1500))
  await win.keyboard.press('Space')
  const after = await P(() => window.__clPreview.debug().blendedLive ?? 0)
  assert.ok(after - before >= 10, `live playback draws blended frames (${after - before})`)
  log(`live playback: ${after - before} blended preview frames in 1.5 s`)

  // ---- 2. Motion blur on a keyframed white box over black.
  await win.dblclick('.media-card:has-text("white.mp4")')
  const boxId = await P((first) => Object.keys(window.__clPreview.editor.getState().project.clips).find((k) => k !== first), clipId)
  await edit((p, [first, id]) => {
    delete p.clips[first]
    const c = p.clips[id]
    c.start = 0
    c.duration = 1_000_000
    c.visual.transform.scaleX = 0.25
    c.visual.transform.scaleY = 0.25
    c.keyframes['visual.transform.x'] = [
      { id: 'k1', time: 0, value: 0.15, easing: 'linear' },
      { id: 'k2', time: 500_000, value: 0.85, easing: 'linear' }
    ]
  }, [clipId, boxId])
  const rowRamp = (raw, f) => {
    let n = 0
    for (let x = 0; x < W; x++) {
      const v = px(raw, f, x, H / 2)[0]
      if (v > 25 && v < 230) n++
    }
    return n
  }
  const sharp = await exportTo('box-sharp.mp4', 1_000_000)
  await edit((p, id) => { p.clips[id].visual.motionBlur = { enabled: true, shutter: 0.5 } }, boxId)
  const blurred = await exportTo('box-blur.mp4', 1_000_000)
  // ~448 px in 0.5 s → 15 px/frame, half a frame of shutter → ~7.5 px smear on each edge.
  const rs = rowRamp(sharp, 7)
  const rb = rowRamp(blurred, 7)
  log(`grey pixels across the moving box: sharp ${rs}, blurred ${rb}; after the move: ${rowRamp(blurred, 25)}`)
  assert.ok(rs <= 4, `without motion blur the box edges are sharp (${rs})`)
  assert.ok(rb >= 10 && rb <= 24, `motion blur smears the edges along the movement (${rb})`)
  assert.ok(rowRamp(blurred, 25) <= 4, 'no blur once the box stops')
  const ps2 = await psnrVsPreview(blurred, [3, 7, 12, 25])
  assert.ok(ps2 >= 35, `motion blur export matches the paused preview (worst PSNR ${ps2.toFixed(1)})`)
  // The blur is symmetric and keeps the box's brightness (exact float accumulation, no darkening).
  const mid = px(blurred, 7, Math.round(W * (0.15 + 0.7 * (7 / 15))), H / 2)
  log('box center while moving:', mid.join(','))
  assert.ok(mid[0] >= 250, 'blurred box keeps full brightness in its middle')
  log(`motion blur: edges smeared ${rb} px vs ${rs}, export = preview (worst PSNR ${ps2.toFixed(1)} dB)`)

  // ---- 3. Speed blur: the frame-numbered clip at 4x (source frames 0..28 in ~0.25 s).
  await edit((p, [first, box]) => {
    p.clips[box].visual.motionBlur = null
    p.clips[box].enabled = false
    const m = Object.values(p.media).find((x) => x.name === 'ramp.mp4')
    p.clips.fast = { ...JSON.parse(JSON.stringify(p.clips[box])), id: 'fast', mediaId: m.id, enabled: true, start: 0, duration: 230_000, speed: 4, keyframes: {}, visual: { ...JSON.parse(JSON.stringify(p.clips[box].visual)), transform: { ...p.clips[box].visual.transform, x: 0.5, scaleX: 1, scaleY: 1 }, motionBlur: { enabled: true, shutter: 0.5 } } }
    delete p.clips[box]
  }, [clipId, boxId])
  const fast = await exportTo('fast-blur.mp4', 230_000)
  const fr = []
  for (let f = 0; f < 6; f++) fr.push(px(fast, f, W / 2, H / 2)[0])
  log('4x with motion blur:', fr.join(' '))
  // Output frame f blends source frames 4f and 4f + 1 (half a frame of extra travel, about 2:1).
  const src = execFileSync(ff, ['-v', 'error', '-i', F('ramp.mp4'), '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 30 })
  const S = (n) => px(src, n, W / 2, H / 2)[0]
  fr.forEach((v, f) => {
    const exp = (S(4 * f) + 0.55 * S(4 * f + 1)) / 1.55
    assert.ok(Math.abs(v - exp) <= 2.5, `speed blur blends skipped frames: frame ${f} red ${v}, expected ${exp.toFixed(1)} (frames ${S(4 * f)}, ${S(4 * f + 1)})`)
  })
  const ps3 = await psnrVsPreview(fast, [1, 3, 5])
  assert.ok(ps3 >= 35, `speed blur export matches the paused preview (worst PSNR ${ps3.toFixed(1)})`)
  log(`speed blur: skipped frames blended, export = preview (worst PSNR ${ps3.toFixed(1)} dB)`)

  assert.deepEqual(errors, [], 'no renderer errors')
  log('ALL PASSED', SP)
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 5000))])
  process.exit(0)
})().catch((e) => { console.error('FAIL', e.stack || e.message); process.exit(1) })
