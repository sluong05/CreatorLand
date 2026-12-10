/**
 * Stream 4D e2e: image AI with GitHub-hosted, licence-clean models.
 *
 *  1. Model manager: the Real-ESRGAN (BSD-3-Clause, github.com) and LaMa
 *     (Apache-2.0, GitHub-hosted OpenCV Zoo export) rows are optional
 *     downloads with size, licence and source; Verify files passes.
 *  2. Upscale a photo 4× (PH-013) from the AI tab: the clip's media becomes a
 *     4× PNG in Generated/Upscaled, preview and export show it, one undo puts
 *     the original back, redo re-applies it.
 *  3. Upscale a low-res video 2× (VE-031 / AI-023): same duration and frame
 *     count, sound kept, exported frames match the source picture.
 *  4. Remove object on a photo (PH-011): brush over a red ball in the Remove
 *     object dialog; the ball is gone, the rest of the photo unchanged.
 *  5. Remove a static logo from a video (AI-030): logo gone on every frame,
 *     low flicker, rest unchanged; the command opens the same dialog.
 *  6. 3D photo (PH-024): a photo clip becomes a video clip of the same length
 *     (depth parallax, 30 fps) in one undo step; its frames move over time.
 *
 * Uses the REAL models when their files are in /home/claude/dl-models (or
 * CREATORLAND_TEST_REALESRGAN / CREATORLAND_TEST_LAMA); otherwise (CI) the
 * stand-in engines (CREATORLAND_AI_FAKE_ENGINES) run the same pipeline.
 *
 * Usage: npm run build && XDG_CONFIG_HOME=$(mktemp -d) xvfb-run -a node tests/e2e/4d-imageai.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const crypto = require('crypto')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-4d-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const log = (...a) => console.log('STEP', ...a)
const F = (n) => path.join(SP, n)
const TAGS = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709']
const W = 160
const H = 120

// Photo for upscaling: dark square on a warm background (96×64).
run(['-f', 'lavfi', '-i', 'color=c=0xC89664:s=96x64[bg];color=c=0x203070:s=30x24[b];[bg][b]overlay=x=30:y=20', '-frames:v', '1', F('small.png')])
// Low-res video for upscaling: 80×60, 5 fps, 1 s, with a tone.
run(['-f', 'lavfi', '-i', 'testsrc2=s=80x60:r=5:d=1', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-vf', 'format=yuv420p', ...TAGS, '-c:v', 'libx264', '-crf', '8', '-c:a', 'aac', '-shortest', F('lowres.mp4')])
// Textured photo with a red ball (240×160) and the same texture without it.
const tex = "geq=r='110+60*sin((X+Y)/6)':g='100+40*sin((X-Y)/9)':b='80'"
run(['-f', 'lavfi', '-i', `nullsrc=s=240x160,${tex}`, '-frames:v', '1', F('clean.png')])
run(['-i', F('clean.png'), '-vf', "geq=r='if(lt(hypot(X-160\\,Y-70)\\,16)\\,230\\,r(X\\,Y))':g='if(lt(hypot(X-160\\,Y-70)\\,16)\\,20\\,g(X\\,Y))':b='if(lt(hypot(X-160\\,Y-70)\\,16)\\,20\\,b(X\\,Y))'", F('ball.png')])
// Video with a static white logo (20×14 at 120,10) on stripes: 160×120, 5 fps, 1 s.
run(['-f', 'lavfi', '-i', "nullsrc=s=160x120:r=5:d=1,geq=r='if(lt(mod(X,16),8),60,180)':g='90':b='120'[bg];color=c=white:s=20x14:r=5:d=1[l];[bg][l]overlay=x=120:y=10,format=yuv420p", ...TAGS, '-c:v', 'libx264', '-crf', '4', F('logo.mp4')])

// Real models (GitHub downloads) when available, installed like a finished download.
const ESR = process.env.CREATORLAND_TEST_REALESRGAN || '/home/claude/dl-models/realesrgan/realesr-general-x4v3.pth'
const LAMA = process.env.CREATORLAND_TEST_LAMA || '/home/claude/dl-models/lama/inpainting_lama_2025jan.onnx'
const DEPTH = process.env.CREATORLAND_TEST_DEPTH || '/home/claude/dl-models/depth-anything/depth_anything_v2_vits.onnx'
const haveReal = fs.existsSync(ESR) && fs.existsSync(LAMA) && fs.existsSync(DEPTH)
function install(id, repo, file, src) {
  const dir = F(`models/files/${id}`)
  fs.mkdirSync(dir, { recursive: true })
  if (haveReal) fs.copyFileSync(src, path.join(dir, file))
  else fs.writeFileSync(path.join(dir, file), 'stand-in model for the fake engine')
  fs.mkdirSync(F('models/.installed'), { recursive: true })
  const sha = crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, file))).digest('hex')
  fs.writeFileSync(F(`models/.installed/${id}.json`), JSON.stringify({ id, repo, installedAt: new Date().toISOString(), files: { [file]: sha } }))
}
install('realesr-general-x4v3', 'xinntao/Real-ESRGAN', 'realesr-general-x4v3.pth', ESR)
install('lama-inpaint', 'advimman/lama', 'inpainting_lama_2025jan.onnx', LAMA)
install('depth-anything-v2-small', 'DepthAnything/Depth-Anything-V2', 'depth_anything_v2_vits.onnx', DEPTH)
log(haveReal ? 'using the REAL Real-ESRGAN, LaMa and Depth Anything models' : 'using the stand-in engines (real model files not found)')

/** RGB of a file's frame n at w×h. */
const rgbOf = (file, w, h, n = 0) => execFileSync(ff, ['-v', 'error', '-i', file, '-vf', `select=eq(n\\,${n}),scale=${w}:${h}:flags=neighbor`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { maxBuffer: 1 << 26 })
const sizeOf = (file) => execFileSync(require('@ffprobe-installer/ffprobe').path, ['-v', 'error', '-select_streams', 'v:0', '-count_frames', '-show_entries', 'stream=width,height,nb_read_frames', '-of', 'csv=p=0', file]).toString().trim().split(',').map(Number)
const hasAudio = (file) => execFileSync(ff, ['-v', 'error', '-i', file, '-map', '0:a:0', '-t', '0.2', '-f', 'null', '-']) && true

;(async () => {
  const cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-4d-cfg-'))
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
  const files = ['small.png', 'lowres.mp4', 'ball.png', 'logo.mp4', 'clean.png']
  await app.evaluate(({ dialog }, files) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files })
  }, files.map(F))
  await win.click('text=Import')
  await win.waitForSelector('.media-card >> nth=4')
  await win.waitForFunction(() => {
    const m = Object.values(window.__clPreview.editor.getState().project.media)
    return m.length === 5 && m.every((x) => x.duration > 0 || x.kind === 'image')
  }, null, { timeout: 30000 })
  await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => {
    p.settings.width = w
    p.settings.height = h
    p.settings.aspectPreset = 'custom'
    p.settings.fps = 30
  }), [W, H])
  const state = () => P(() => window.__clPreview.editor.getState().project)
  const menu = (cmd) => app.evaluate(({ BrowserWindow }, cmd) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', cmd), cmd)
  const undo = async () => {
    await P(() => document.activeElement?.blur())
    await P(() => window.__clPreview.editor.getState().undo())
  }
  const redo = () => P(() => window.__clPreview.editor.getState().redo())
  for (const f of files) await win.dblclick(`.media-card:has-text("${f}")`)
  await win.waitForFunction(() => Object.keys(window.__clPreview.editor.getState().project.clips).length === 5)
  const clipFor = async (name) => {
    const p = await state()
    const m = Object.values(p.media).find((x) => x.name === name)
    return Object.values(p.clips).find((c) => c.mediaId === m.id)
  }
  const ids = {}
  for (const f of files) ids[f] = (await clipFor(f)).id
  // Added at the playhead on stacked tracks: spread them out in time so each one is alone on screen.
  await P((list) => window.__clPreview.editor.getState().apply('spread', (p) => list.forEach((id, i) => (p.clips[id].start = i * 6_000_000))), files.map((f) => ids[f]))
  const select = async (id) => {
    await P((id) => window.__clPreview.editor.getState().select([id]), id)
  }
  const mediaOfClip = async (id) => {
    const p = await state()
    return p.media[p.clips[id].mediaId]
  }
  /** Wait for a clip's media to change from `before`; returns the new media asset. */
  const waitSwap = async (id, before, timeout = 240000) => {
    await win.waitForFunction(([id, before]) => {
      const p = window.__clPreview.editor.getState().project
      return p.clips[id] && p.clips[id].mediaId !== before
    }, [id, before], { timeout, polling: 250 })
    return mediaOfClip(id)
  }

  // ---------------------------------------------------------------- 1. model manager
  await win.click('.library__tab:has-text("AI")')
  await win.waitForSelector('[data-testid="ai-model-realesr-general-x4v3"]')
  const esrRow = await win.textContent('[data-testid="ai-model-realesr-general-x4v3"]')
  assert.ok(/BSD-3-Clause/.test(esrRow) && /github\.com/.test(esrRow), esrRow)
  const lamaRow = await win.textContent('[data-testid="ai-model-lama-inpaint"]')
  assert.ok(/Apache-2\.0/.test(lamaRow) && /githubusercontent\.com/.test(lamaRow), lamaRow)
  if (haveReal) {
    for (const id of ['realesr-general-x4v3', 'lama-inpaint']) {
      await win.click(`[data-testid="ai-model-verify-${id}"]`)
      await win.waitForSelector(`[data-testid="ai-model-check-${id}"][data-intact="true"]`, { timeout: 60000 })
    }
    log('model rows + verify (published checksums): intact')
  } else log('model rows: licence, source')

  // ---------------------------------------------------------------- 2. upscale a photo 4×
  await select(ids['small.png'])
  const smallBefore = (await mediaOfClip(ids['small.png'])).id
  await win.waitForSelector('[data-testid="ai-upscale-run"]:not([disabled])', { timeout: 20000 })
  await win.selectOption('[data-testid="ai-upscale-factor"]', '4')
  await win.click('[data-testid="ai-upscale-run"]')
  const up = await waitSwap(ids['small.png'], smallBefore)
  assert.ok(/Generated[\\/]Upscaled[\\/]small \(upscaled 4x\) \w+\.png$/.test(up.path), up.path)
  assert.deepEqual([up.width, up.height], [384, 256])
  assert.ok((await state()).clips[ids['small.png']].name.endsWith('(upscaled 4×)'))
  {
    // Inside the dark square and on the background, the colours stay the source's.
    const px = rgbOf(up.path, 384, 256)
    const at = (x, y) => [...px.subarray((y * 384 + x) * 3, (y * 384 + x) * 3 + 3)]
    const near = (a, b, tol) => a.every((v, i) => Math.abs(v - b[i]) <= tol)
    assert.ok(near(at(180, 128), [0x20, 0x30, 0x70], 12), `square ${at(180, 128)}`)
    assert.ok(near(at(20, 20), [0xc8, 0x96, 0x64], 12), `background ${at(20, 20)}`)
  }
  // The export renderer draws the upscaled picture where the clip is, like the original.
  {
    const clip = (await state()).clips[ids['small.png']]
    const frame = async () => Buffer.from((await P(([t]) => window.__clExport.renderFrame(t, 1), [clip.start + 100_000])).rgba, 'base64')
    const after = await frame()
    await undo()
    const before = await frame()
    await redo()
    let d = 0
    for (let i = 0; i < before.length; i++) if (i % 4 !== 3) d += Math.abs(before[i] - after[i])
    const c = (Math.floor(H / 2) * W + Math.floor(W / 2)) * 4
    log(`photo export frame: centre ${after[c]},${after[c + 1]},${after[c + 2]} (original ${before[c]},${before[c + 1]},${before[c + 2]}), mean diff ${(d / (W * H * 3)).toFixed(2)}`)
    assert.ok(Math.abs(after[c] - 0x20) < 16 && Math.abs(after[c + 2] - 0x70) < 16, 'export renderer draws the square of the upscaled photo')
    assert.ok(d / (W * H * 3) < 6, 'export renderer draws the upscaled photo in place of the original')
  }
  await undo()
  assert.equal((await mediaOfClip(ids['small.png'])).id, smallBefore, 'undo puts the original back')
  await redo()
  assert.equal((await mediaOfClip(ids['small.png'])).id, up.id, 'redo re-applies the upscale')
  log('photo upscaled 4× → 384×256 PNG; undo/redo')

  // ---------------------------------------------------------------- 3. upscale a video 2×
  await select(ids['lowres.mp4'])
  const lowBefore = (await mediaOfClip(ids['lowres.mp4'])).id
  const lowClipBefore = (await state()).clips[ids['lowres.mp4']]
  await win.selectOption('[data-testid="ai-upscale-factor"]', '2')
  await win.click('[data-testid="ai-upscale-run"]')
  await win.waitForSelector('[data-testid="ai-job"][data-kind="upscale"]', { timeout: 20000 })
  const vup = await waitSwap(ids['lowres.mp4'], lowBefore)
  const [vw, vh, vframes] = sizeOf(vup.path)
  assert.deepEqual([vw, vh], [160, 120])
  assert.equal(vframes, 5, 'same frame count')
  assert.ok(vup.hasAudio && hasAudio(vup.path), 'sound kept')
  const lowClip = (await state()).clips[ids['lowres.mp4']]
  assert.equal(lowClip.duration, lowClipBefore.duration, 'clip keeps its length')
  assert.equal(lowClip.sourceIn, 0)
  {
    // Every frame matches the source picture (testsrc2 changes each frame).
    for (const n of [0, 4]) {
      const a = rgbOf(F('lowres.mp4'), 160, 120, n)
      const b = rgbOf(vup.path, 160, 120, n)
      let d = 0
      for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i])
      log(`video frame ${n}: mean diff vs source ${(d / a.length).toFixed(1)}`)
      assert.ok(d / a.length < 20, 'upscaled frame matches the source frame')
    }
  }
  log('video upscaled 2× → 160×120 MP4, 5 frames, sound');

  // ---------------------------------------------------------------- 4. remove object on a photo
  await select(ids['ball.png'])
  const ballBefore = (await mediaOfClip(ids['ball.png'])).id
  await win.click('[data-testid="ai-inpaint-open"]')
  await win.waitForSelector('[data-testid="remove-object-dialog"]')
  await win.waitForSelector('[data-testid="remove-object-stage"] img', { timeout: 20000 })
  const setBrush = (v) =>
    P((v) => {
      const el = document.querySelector('[data-testid="remove-object-brush"]')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, String(v))
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }, v)
  await setBrush(0.06)
  const paint = async (pts) => {
    const box = await (await win.$('[data-testid="remove-object-stage"]')).boundingBox()
    const at = ([x, y]) => [box.x + x * box.width, box.y + y * box.height]
    await win.mouse.move(...at(pts[0]))
    await win.mouse.down()
    for (const p of pts.slice(1)) await win.mouse.move(...at(p), { steps: 4 })
    await win.mouse.up()
  }
  // A scribble over the ball (centre 160,70, radius 16 in 240×160).
  await paint([[150 / 240, 60 / 160], [172 / 240, 62 / 160], [170 / 240, 75 / 160], [150 / 240, 80 / 160], [160 / 240, 70 / 160]])
  await paint([[148 / 240, 70 / 160], [172 / 240, 70 / 160]])
  await win.waitForSelector('[data-testid="remove-object-mask"][data-strokes="2"]')
  await win.click('[data-testid="remove-object-undo"]')
  await win.waitForSelector('[data-testid="remove-object-mask"][data-strokes="1"]')
  await paint([[160 / 240, 56 / 160], [160 / 240, 84 / 160]])
  await win.click('[data-testid="remove-object-run"]')
  const inp = await waitSwap(ids['ball.png'], ballBefore)
  assert.ok(/Object removed[\\/]ball \(object removed\) \w+\.png$/.test(inp.path), inp.path)
  {
    const clean = rgbOf(F('clean.png'), 240, 160)
    const out = rgbOf(inp.path, 240, 160)
    let red = 0
    let far = 0
    let farN = 0
    for (let y = 0; y < 160; y++)
      for (let x = 0; x < 240; x++) {
        const i = (y * 240 + x) * 3
        const d = Math.hypot(x - 160, y - 70)
        if (d < 16 && out[i] > 200 && out[i + 1] < 60) red++
        if (d > 50) {
          far += Math.abs(out[i] - clean[i]) + Math.abs(out[i + 1] - clean[i + 1]) + Math.abs(out[i + 2] - clean[i + 2])
          farN += 3
        }
      }
    log(`photo object removal: ${red} red pixels left, outside diff ${(far / farN).toFixed(2)}`)
    assert.equal(red, 0, 'the ball is gone')
    assert.ok(far / farN < 1, 'the rest of the photo is unchanged')
  }
  await undo()
  assert.equal((await mediaOfClip(ids['ball.png'])).id, ballBefore, 'undo restores the photo')
  await redo()

  // ---------------------------------------------------------------- 5. remove a static logo from a video
  await select(ids['logo.mp4'])
  const logoBefore = (await mediaOfClip(ids['logo.mp4'])).id
  await menu('removeObject')
  await win.waitForSelector('[data-testid="remove-object-dialog"]')
  await win.waitForSelector('[data-testid="remove-object-stage"] img', { timeout: 20000 })
  assert.ok(/every frame/.test(await win.textContent('[data-testid="remove-object-run"]')))
  await setBrush(0.08)
  await paint([[122 / 160, 17 / 120], [138 / 160, 17 / 120]])
  await win.click('[data-testid="remove-object-run"]')
  const lg = await waitSwap(ids['logo.mp4'], logoBefore, 400000)
  const [lw, lh, lframes] = sizeOf(lg.path)
  assert.deepEqual([lw, lh, lframes], [160, 120, 5])
  {
    const src = rgbOf(F('logo.mp4'), 160, 120, 2)
    const a = rgbOf(lg.path, 160, 120, 2)
    const b = rgbOf(lg.path, 160, 120, 3)
    let white = 0
    let flicker = 0
    let n = 0
    for (let y = 10; y < 24; y++)
      for (let x = 120; x < 140; x++) {
        const i = (y * 160 + x) * 3
        if (a[i] > 220 && a[i + 1] > 220 && a[i + 2] > 220) white++
        flicker += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])
        n += 3
      }
    let far = 0
    for (let y = 60; y < 120; y++) for (let x = 0; x < 100; x++) far += Math.abs(a[(y * 160 + x) * 3] - src[(y * 160 + x) * 3])
    log(`video logo removal: ${white} white pixels left, flicker ${(flicker / n).toFixed(2)}/255, outside diff ${(far / 6000).toFixed(2)}`)
    assert.equal(white, 0, 'the logo is gone')
    assert.ok(flicker / n < 3, 'low flicker')
    assert.ok(far / 6000 < 3, 'the rest of the frame is unchanged')
  }
  await undo()
  assert.equal((await mediaOfClip(ids['logo.mp4'])).id, logoBefore, 'undo restores the video')

  // ---------------------------------------------------------------- 6. 3D photo
  const photoId = ids['clean.png']
  await P((id) => window.__clPreview.editor.getState().apply('2 s', (p) => (p.clips[id].duration = 2_000_000)), photoId)
  await select(photoId)
  const photoBefore = (await mediaOfClip(photoId)).id
  await win.selectOption('[data-testid="ai-photo3d-motion"]', 'sweep')
  await win.waitForSelector('[data-testid="ai-photo3d-run"]:not([disabled])', { timeout: 20000 })
  await win.click('[data-testid="ai-photo3d-run"]')
  const p3 = await waitSwap(photoId, photoBefore)
  const c3 = (await state()).clips[photoId]
  assert.equal(c3.type, 'video', 'the photo clip is now a video clip')
  assert.equal(c3.duration, 2_000_000, 'same length')
  const [pw, ph, pframes] = sizeOf(p3.path)
  assert.deepEqual([pw, ph, pframes], [240, 160, 60])
  {
    const a = rgbOf(p3.path, 240, 160, 0)
    const b = rgbOf(p3.path, 240, 160, 59)
    let d = 0
    for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i])
    log(`3D photo: first vs last frame mean diff ${(d / a.length).toFixed(1)}`)
    assert.ok(d / a.length > 2, 'the picture moves')
    const r = await P(([t]) => window.__clExport.renderFrame(t, 1), [c3.start + 1_000_000])
    const rgba = Buffer.from(r.rgba, 'base64')
    let sum = 0
    for (let i = 0; i < rgba.length; i += 4) sum += rgba[i]
    assert.ok(sum / (rgba.length / 4) > 60, 'the export renderer draws the 3D photo video')
  }
  await undo()
  assert.equal((await state()).clips[photoId].type, 'image', 'undo puts the photo back')
  assert.equal((await mediaOfClip(photoId)).id, photoBefore)

  assert.deepEqual(errors.filter((e) => !/Autofill|DevTools|favicon/.test(e)), [], 'no page errors')
  console.log('4D IMAGE AI E2E PASSED')
  await app.close()
  fs.rmSync(SP, { recursive: true, force: true })
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
