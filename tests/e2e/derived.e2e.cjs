/**
 * Stream 2H e2e: derived video renders and cutout/model features in the real app.
 *
 *  1. Optical-flow smooth slow-mo (VE-008 / KF-017 / AI-029): a white square
 *     moving 12 px per source frame, slowed to 0.25×. Frame blending shows two
 *     half-bright ghosts between source frames; with "Optical flow" picked in
 *     the Smooth motion section the media job renders the span with FFmpeg
 *     minterpolate, and the paused preview, the export renderer and the
 *     exported file all show ONE solid square at intermediate positions.
 *     Cancelling a render leaves no file; undo returns to blending.
 *  2. Reduce noise (VE-029 / FX-023 / AI-024): a grainy flat clip; Medium cuts
 *     the grain on the flat patch by ≥ 40% in preview and export; Off restores
 *     the original pixels.
 *  3. Any-object background removal (AI-010 / PH-009 / MK-012 / FX-028): a
 *     product shot (no person) cut out from the AI tab with Subject "Any
 *     object" using the REAL U²-Net small model when its file is available
 *     (CREATORLAND_TEST_OBJECT_MODELS or /home/claude/dl-models; else the
 *     stand-in engine): IoU ≥ 0.9 against the true shape.
 *  4. Cutout edge (MK-013): Shrink 4 px from the properties panel narrows the
 *     cutout by ~8 px; GPU render = CPU render.
 *  5. Model manager (AI-040): disk path, source, Optional badge, Verify files.
 *
 * Usage: npm run build && XDG_CONFIG_HOME=$(mktemp -d) xvfb-run -a node tests/e2e/derived.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-derived-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const log = (...a) => console.log('STEP', ...a)
const W = 160
const H = 48
const F = (n) => path.join(SP, n)
const TAGS = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709']
const x264 = ['-c:v', 'libx264', '-crf', '4', '-g', '10', ...TAGS]
// 10 fps, 3 s: a 16×16 white square moving 12 px right per frame on black.
run(['-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=10:d=3[bg];color=c=white:s=16x16:r=10:d=3[b];[bg][b]overlay=x='4+mod(120*t\\,130)':y=16,format=yuv420p`, ...x264, F('ball.mp4')])
// 25 fps, 2 s: flat grey with strong grain.
run(['-f', 'lavfi', '-i', `color=c=gray:s=${W}x${H}:r=25:d=2`, '-vf', 'noise=alls=10:allf=t,format=yuv420p', '-c:v', 'libx264', '-crf', '2', ...TAGS, F('grain.mp4')])
// Product shot: a blue box (90×110 at 100,40) on a light grey table, 320×180.
const PW = 320
const PH = 180
run(['-f', 'lavfi', '-i', `color=c=0xE6E6E6:s=${PW}x${PH}[bg];color=c=0x2850C0:s=90x110[b];[bg][b]overlay=x=100:y=40`, '-frames:v', '1', F('product.png')])
// The real general-object model, installed like a finished download (checksums in the marker).
const REAL = process.env.CREATORLAND_TEST_OBJECT_MODELS || '/home/claude/dl-models'
const haveReal = fs.existsSync(path.join(REAL, 'u2netp.onnx'))
{
  // Without the real file (CI), a stand-in file is "installed" so the UI enables; the fake engine does the cutout.
  fs.mkdirSync(F('models/files/u2netp'), { recursive: true })
  if (haveReal) fs.copyFileSync(path.join(REAL, 'u2netp.onnx'), F('models/files/u2netp/u2netp.onnx'))
  else fs.writeFileSync(F('models/files/u2netp/u2netp.onnx'), 'stand-in model for the fake engine')
  fs.mkdirSync(F('models/.installed'), { recursive: true })
  const sha = require('crypto').createHash('sha256').update(fs.readFileSync(F('models/files/u2netp/u2netp.onnx'))).digest('hex')
  fs.writeFileSync(F('models/.installed/u2netp.json'), JSON.stringify({ id: 'u2netp', repo: 'xuebinqin/U-2-Net', installedAt: new Date().toISOString(), files: { 'u2netp.onnx': sha } }))
}

;(async () => {
  const cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-derived-cfg-'))
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', `--user-data-dir=${path.join(cfg, 'ud')}`, '.'],
    env: { ...process.env, XDG_CONFIG_HOME: cfg, CREATORLAND_CACHE: F('cache'), CREATORLAND_HOME: F('home'), CREATORLAND_MODELS: F('models'), ...(haveReal ? {} : { CREATORLAND_AI_FAKE_ENGINES: '1' }) }
  })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => {
    if (m.type() === 'error') errors.push('console: ' + m.text())
  })
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 20000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  const P = (fn, arg) => win.evaluate(fn, arg)
  await app.evaluate(({ dialog }, files) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files })
  }, [F('ball.mp4'), F('grain.mp4'), F('product.png')])
  await win.click('text=Import')
  await win.waitForSelector('.media-card >> nth=2')
  await win.waitForFunction(() => {
    const m = Object.values(window.__clPreview.editor.getState().project.media)
    return m.length === 3 && m.every((x) => x.duration > 0 || x.kind === 'image')
  }, null, { timeout: 30000 })
  await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => {
    p.settings.width = w
    p.settings.height = h
    p.settings.aspectPreset = 'custom'
    p.settings.fps = 30
  }), [W, H])
  const edit = (fn, arg) => P(([src, arg]) => window.__clPreview.editor.getState().apply('test', (p) => new Function('p', 'arg', src)(p, arg)), [`(${fn})(p, arg)`, arg])
  const state = () => P(() => window.__clPreview.editor.getState().project)

  const exportTo = async (name, end) => {
    const out = path.join(SP, name)
    await app.evaluate(({ dialog }, p) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: p })
    }, out)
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
      if (Date.now() - t0 > 240000) throw new Error('export timed out')
      await new Promise((r) => setTimeout(r, 250))
    }
    return execFileSync(ff, ['-v', 'error', '-i', out, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 30 })
  }
  /** Gray of an RGBA render (base64) or a gray frame buffer. */
  const renderGray = async (t) => {
    const r = await P(([t]) => window.__clExport.renderFrame(t, 1), [t])
    const rgba = Buffer.from(r.rgba, 'base64')
    const g = new Uint8Array(W * H)
    for (let i = 0; i < W * H; i++) g[i] = Math.round(0.2126 * rgba[i * 4] + 0.7152 * rgba[i * 4 + 1] + 0.0722 * rgba[i * 4 + 2])
    return g
  }
  /** The paused live preview canvas, scaled to project size, as gray. */
  const previewGray = async () => {
    const data = await P(([w, h]) => {
      const src = document.querySelector('[data-testid="preview-canvas"]')
      const c = document.createElement('canvas')
      c.width = w
      c.height = h
      const cx = c.getContext('2d', { willReadFrequently: true })
      cx.drawImage(src, 0, 0, w, h)
      return Array.from(cx.getImageData(0, 0, w, h).data)
    }, [W, H])
    const g = new Uint8Array(W * H)
    for (let i = 0; i < W * H; i++) g[i] = Math.round(0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2])
    return g
  }
  const profile = (g) => {
    const out = []
    for (let x = 0; x < W; x++) {
      let s = 0
      for (let y = 18; y < 30; y++) s += g[y * W + x]
      out.push(s / 12)
    }
    return out
  }
  const half = (q) => q.filter((v) => v > 60 && v < 190).length
  const solid = (q) => q.filter((v) => v >= 190).length
  const centre = (q) => {
    let s = 0
    let n = 0
    q.forEach((v, x) => {
      if (v >= 128) {
        s += x
        n++
      }
    })
    return n ? s / n : -1
  }
  const flatStd = (g) => {
    let m = 0
    for (const v of g) m += v
    m /= g.length
    let s = 0
    for (const v of g) s += (v - m) ** 2
    return Math.sqrt(s / g.length)
  }
  const waitState = (want, timeout = 120000) => win.waitForFunction((w) => w.includes(document.querySelector('[data-testid="derived-status"]')?.getAttribute('data-state')), want, { timeout })

  // ---------------------------------------------------------------- 1. optical flow
  await win.dblclick('.media-card:has-text("ball.mp4")')
  const ballId = await P(() => Object.keys(window.__clPreview.editor.getState().project.clips)[0])
  // 0.25×: 4 s of timeline read 1 s of source (10 source frames).
  await edit((p, id) => {
    const c = p.clips[id]
    c.speed = 0.25
    c.duration = 4_000_000
  }, ballId)
  await win.click(`.clip[data-clip-id="${ballId}"]`)
  await win.waitForSelector('[data-testid="smooth-slowmo"]', { timeout: 10000 })
  await win.check('[data-testid="smooth-slowmo"]')
  // Source frames 2 and 3 are at 0.2 s and 0.3 s = timeline 0.8 s and 1.2 s; halfway = 1.0 s.
  const tMid = 1_000_000 - 1000
  const blendMid = profile(await renderGray(tMid))
  log('blend half/solid columns:', half(blendMid), solid(blendMid))
  assert.ok(half(blendMid) >= 20, 'frame blending ghosts')
  await win.click('[data-testid="slowmo-method"] [data-method="flow"]')
  assert.equal((await state()).clips[ballId].slowMo, 'flow')
  // Until the render is ready the clip still blends; then the paused preview uses the render.
  await waitState(['ready'])
  const proj = await state()
  const ballMedia = Object.values(proj.media).find((m) => m.name === 'ball.mp4')
  assert.equal(ballMedia.derived.length, 1)
  assert.equal(ballMedia.derived[0].flowFps, 120)
  assert.ok(fs.existsSync(ballMedia.derived[0].path), 'render in the cache')
  log('flow render:', path.basename(ballMedia.derived[0].path), ballMedia.derived[0].startUs, ballMedia.derived[0].endUs)
  const flowMid = profile(await renderGray(tMid))
  log('flow half/solid columns:', half(flowMid), solid(flowMid), 'centre', centre(flowMid).toFixed(1))
  assert.ok(half(flowMid) <= 6 && solid(flowMid) >= 12, 'one solid square, no ghost (export renderer)')
  const c2 = centre(profile(await renderGray(800_000 + 1000)))
  const c3 = centre(profile(await renderGray(1_200_000 + 1000)))
  assert.ok(centre(flowMid) > c2 + 3 && centre(flowMid) < c3 - 3, `intermediate position ${c2} < ${centre(flowMid)} < ${c3}`)
  // Paused live preview at the same time.
  await P((t) => window.__clPreview.editor.getState().setPlayhead(t), tMid)
  await new Promise((r) => setTimeout(r, 1500))
  const prevMid = profile(await previewGray())
  log('preview half/solid columns:', half(prevMid), solid(prevMid), 'centre', centre(prevMid).toFixed(1))
  assert.ok(half(prevMid) <= 8 && solid(prevMid) >= 10, 'paused preview shows the interpolated square')
  assert.ok(Math.abs(centre(prevMid) - centre(flowMid)) <= 1.5, 'preview = export renderer')
  // Export: every frame between source frames is solid (no ghosts), positions increase smoothly.
  const raw = await exportTo('flow.mp4', 2_000_000)
  const frames = raw.length / (W * H)
  assert.ok(frames >= 59, `frames ${frames}`)
  const ghosts = []
  const cs = []
  for (let f = 0; f < 60; f++) {
    const q = profile(raw.subarray(f * W * H, (f + 1) * W * H))
    if (half(q) > 8) ghosts.push(`${f}:${half(q)}`)
    cs.push(centre(q))
  }
  log('export centres:', cs.map((c) => c.toFixed(0)).join(' '))
  log('export frames with half-bright columns:', ghosts.join(' ') || 'none')
  // Frame blending ghosts in 3 of every 4 output frames (45 of 60); minterpolate leaves at most a few soft ones.
  assert.ok(ghosts.length <= 6, `ghosted export frames: ${ghosts.length}`)
  // Smooth motion: centre advances ~1 px per output frame (12 px per source frame / 12 output frames), never jumps 12.
  const steps = cs.slice(1).map((c, i) => c - cs[i]).filter((d) => d > -50)
  assert.ok(Math.max(...steps) <= 5, `max step ${Math.max(...steps)}`)
  // Undo returns to blending; redo to optical flow (render reused).
  await P(() => document.activeElement?.blur())
  await P(() => window.__clPreview.editor.getState().undo())
  assert.equal((await state()).clips[ballId].slowMo, 'blend')
  await P(() => window.__clPreview.editor.getState().redo())
  assert.equal((await state()).clips[ballId].slowMo, 'flow')
  // Changing speed asks for a new render; cancel it: no file stays, the clip blends.
  await edit((p, id) => {
    const c = p.clips[id]
    c.speed = 0.2
    c.duration = 5_000_000
  }, ballId)
  // Click Cancel the moment the progress row shows (the render of this tiny clip is quick).
  await win.waitForFunction(() => {
    const b = document.querySelector('[data-testid="derived-cancel"]')
    if (b) b.click()
    return !!b
  }, null, { timeout: 20000, polling: 'raf' })
  await waitState(['cancelled'], 20000)
  const partial = fs.readdirSync(F('cache/derived')).filter((f) => f.includes('partial'))
  assert.deepEqual(partial, [], 'cancel leaves no partial file')
  assert.equal(fs.readdirSync(F('cache/derived')).filter((f) => f.endsWith('.mp4')).length, 1, 'only the finished render')
  log('cancelled render leaves no file')
  // Render again from the panel.
  await win.click('[data-testid="derived-render"]')
  await waitState(['ready'])
  log('render again: ready')

  // ---------------------------------------------------------------- 2. reduce noise
  await edit((p) => {
    for (const id of Object.keys(p.clips)) delete p.clips[id]
    for (const t of p.tracks) t.clipIds = []
  })
  await P(() => window.__clPreview.editor.getState().setPlayhead(0))
  await win.dblclick('.media-card:has-text("grain.mp4")')
  const grainId = await P(() => Object.keys(window.__clPreview.editor.getState().project.clips)[0])
  assert.equal((await state()).clips[grainId].start, 0)
  const t1 = 1_000_000
  const before = flatStd(await renderGray(t1))
  await win.click(`.clip[data-clip-id="${grainId}"]`)
  await win.waitForSelector('[data-testid="denoise-section"]', { timeout: 10000 })
  await win.click('[data-testid="denoise-section"] [data-level="medium"]')
  assert.equal((await state()).clips[grainId].noiseReduction, 'medium')
  await waitState(['ready'])
  const after = flatStd(await renderGray(t1))
  log(`grain std: ${before.toFixed(2)} -> ${after.toFixed(2)} (export renderer)`)
  assert.ok(after < before * 0.6, 'noise down by at least 40%')
  await P((t) => window.__clPreview.editor.getState().setPlayhead(t), t1 + 40_000)
  await new Promise((r) => setTimeout(r, 1500))
  const prevStd = flatStd(await previewGray())
  log(`preview grain std: ${prevStd.toFixed(2)}`)
  assert.ok(prevStd < before * 0.6, 'preview is denoised too')
  const draw = await exportTo('denoise.mp4', 1_600_000)
  const exStd = flatStd(draw.subarray(25 * W * H, 26 * W * H))
  log(`export grain std: ${exStd.toFixed(2)}`)
  assert.ok(exStd < before * 0.6, 'export is denoised')
  await win.click('[data-testid="denoise-section"] [data-level="off"]')
  assert.equal((await state()).clips[grainId].noiseReduction, undefined)
  const restored = flatStd(await renderGray(t1))
  assert.ok(Math.abs(restored - before) < 0.01, 'off restores the original')
  // Export from the dialog right after picking High: the dialog finishes the render first.
  await win.click('[data-testid="denoise-section"] [data-level="high"]')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', 'export'))
  await win.waitForSelector('[data-testid="export-dialog"]')
  await win.fill('[data-testid="export-name"]', 'dialog-high')
  const dlgOut = F('dialog-high.mp4')
  await app.evaluate(({ dialog }, p) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: p })
  }, dlgOut)
  await win.click('[data-testid="export-start"]')
  await win.waitForSelector('[data-testid="export-queue-tab"][aria-selected="true"]', { timeout: 120000 })
  for (let i = 0; ; i++) {
    const job = await P(() => window.creatorland.export.list().then((r) => r.history.find((j) => j.name === 'dialog-high.mp4') ?? null))
    if (job) {
      assert.equal(job.state, 'done', job.error)
      break
    }
    if (i > 900) throw new Error('dialog export timed out')
    await new Promise((r) => setTimeout(r, 200))
  }
  const hi = execFileSync(ff, ['-v', 'error', '-i', dlgOut, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 30 })
  const hiStd = flatStd(hi.subarray(25 * W * H, 26 * W * H))
  log(`dialog export (High, render finished before export): grain std ${hiStd.toFixed(2)}`)
  assert.ok(hiStd < before * 0.4, 'dialog export waited for the High render')
  await win.click('[data-testid="export-dialog"] button.export-close')
  await win.waitForSelector('[data-testid="export-dialog"]', { state: 'detached' })

  // ---------------------------------------------------------------- 3. any-object cutout
  log(haveReal ? 'object cutout with the real U2-Net small model' : 'object cutout with the stand-in engine (real model file not found)')
  await edit((p, [w, h]) => {
    for (const id of Object.keys(p.clips)) delete p.clips[id]
    for (const t of p.tracks) t.clipIds = []
    p.settings.width = w
    p.settings.height = h
  }, [PW, PH])
  await P(() => window.__clPreview.editor.getState().setPlayhead(0))
  await win.dblclick('.media-card:has-text("product.png")')
  const prodId = await P(() => Object.keys(window.__clPreview.editor.getState().project.clips)[0])
  const prodMedia = (await state()).clips[prodId].mediaId
  await win.click(`.clip[data-clip-id="${prodId}"]`)
  await win.click('.library__tab:has-text("AI")')
  await win.waitForSelector('[data-testid="ai-cutout-subject"]')
  await win.selectOption('[data-testid="ai-cutout-subject"]', 'object')
  // The model list loads asynchronously (slow on 2-core CI): wait for the button to enable.
  await win.waitForSelector('[data-testid="ai-remove-bg"]:not([disabled])', { timeout: 20000 }).catch(() => undefined)
  assert.ok(!(await win.isDisabled('[data-testid="ai-remove-bg"]')), 'object cutout enabled with an object model installed')
  await win.click('[data-testid="ai-remove-bg"]')
  // MK-012: non-destructive (the clip keeps its media; visual.cutout points at the PNG).
  await win.waitForFunction((id) => !!window.__clPreview.editor.getState().project.clips[id].visual.cutout?.path, prodId, { timeout: 120000 })
  const cutPath = (await state()).clips[prodId].visual.cutout.path
  assert.equal((await state()).clips[prodId].mediaId, prodMedia, 'original media kept')
  assert.ok(cutPath.endsWith('.png') && cutPath.includes(path.join('Generated', 'Cutouts')), cutPath)
  const grayP = async (t) => {
    const r = await P(([t]) => window.__clExport.renderFrame(t, 1), [t])
    const rgba = Buffer.from(r.rgba, 'base64')
    return { rgba, kept: (x, y) => rgba[(y * PW + x) * 4 + 2] > 60 }
  }
  const box = { x0: 100, y0: 40, x1: 190, y1: 150 }
  const iouBox = (kept) => {
    let inter = 0
    let uni = 0
    for (let y = 0; y < PH; y++)
      for (let x = 0; x < PW; x++) {
        const a = kept(x, y)
        const b = x >= box.x0 && x < box.x1 && y >= box.y0 && y < box.y1
        if (a && b) inter++
        if (a || b) uni++
      }
    return inter / uni
  }
  const cut = await grayP(500_000)
  const score = iouBox(cut.kept)
  log(`object cutout IoU vs the true box: ${score.toFixed(3)}`)
  assert.ok(score >= 0.9, 'clean alpha around the product')
  assert.ok(!cut.kept(20, 20) && !cut.kept(300, 170), 'table removed (project background shows)')

  // ---------------------------------------------------------------- 4. cutout edge
  await win.click(`.clip[data-clip-id="${prodId}"]`)
  await win.waitForSelector('[data-testid="matte-edge-section"]', { timeout: 10000 })
  const widthAt = (kept, y) => {
    let n = 0
    for (let x = 0; x < PW; x++) if (kept(x, y)) n++
    return n
  }
  const before4 = widthAt(cut.kept, 95)
  const shrinkInput = win.locator('[data-testid="matte-edge-section"] input').first()
  await shrinkInput.fill('4')
  await shrinkInput.press('Enter')
  await win.waitForFunction((id) => window.__clPreview.editor.getState().project.clips[id].visual.matte?.choke === 4, prodId, { timeout: 5000 })
  const choked = await grayP(500_000)
  const after4 = widthAt(choked.kept, 95)
  log(`cutout width ${before4} -> ${after4} px with Shrink 4 px`)
  assert.ok(before4 - after4 >= 7 && before4 - after4 <= 9, 'shrinks ~4 px per side')
  const feather = win.locator('[data-testid="matte-edge-section"] input').nth(1)
  await feather.fill('2')
  await feather.press('Enter')
  await win.waitForFunction((id) => window.__clPreview.editor.getState().project.clips[id].visual.matte?.feather === 2, prodId, { timeout: 5000 })
  const kinds = [await P(() => window.__clPreview.snapshot('mgpu', 500_000, 'auto')), await P(() => window.__clPreview.snapshot('mcpu', 500_000, 'cpu'))]
  const diff = await P(() => window.__clPreview.diffSnapshots('mgpu', 'mcpu'))
  log(`edge refinement ${kinds.join(' vs ')}: mean ${diff.mean.toFixed(3)} p99 ${diff.p99} max ${diff.max}`)
  assert.ok(diff.p99 <= 2 && diff.max <= 6, 'GPU = CPU')
  await P(() => document.activeElement?.blur())
  await P(() => window.__clPreview.editor.getState().undo())
  await P(() => window.__clPreview.editor.getState().undo())
  assert.equal((await state()).clips[prodId].visual.matte?.choke ?? 0, 0, 'undo restores the edge')

  // ---------------------------------------------------------------- 5. model manager
  await win.click('.library__tab:has-text("AI")')
  await win.waitForSelector('[data-testid="ai-model-isnet-general"]')
  const isnetRow = await win.textContent('[data-testid="ai-model-isnet-general"]')
  assert.ok(/Optional/.test(isnetRow) && /Apache-2\.0/.test(isnetRow) && /github\.com/.test(isnetRow) && /about 171 MB/.test(isnetRow), isnetRow)
  if (haveReal) {
    const pathText = await win.textContent('[data-testid="ai-model-path-u2netp"]')
    assert.ok(pathText.includes(path.join('files', 'u2netp')), pathText)
    await win.click('[data-testid="ai-model-verify-u2netp"]')
    await win.waitForSelector('[data-testid="ai-model-check-u2netp"][data-intact="true"]', { timeout: 20000 })
    log('model verify: intact')
  }


  assert.deepEqual(errors.filter((e) => !/Autofill|DevTools|favicon/.test(e)), [], 'no page errors')
  console.log('DERIVED E2E PASSED')
  await app.close()
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
