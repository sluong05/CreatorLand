/**
 * End-to-end test of the Blur region tool in the built app: one click on
 * "Blur region" (nothing selected = whole video), drag a box on the preview,
 * check that only the box is blurred (footage elsewhere and the title above are
 * untouched), move / resize it with real pointer events, switch to Pixelate,
 * compare GPU and CPU paths, follow a motion track with the mask, and check an
 * exported MP4 matches the editor's render.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/blurregion.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-blurregion-e2e-'))
const SHOTS = process.env.CREATORLAND_SHOTS || SP
const HOME = path.join(SP, 'home')
const ff = require('ffmpeg-static')
const W = 640
const H = 360
const FPS = 30
execFileSync(ff, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `smptebars=s=${W}x${H}:r=${FPS}:d=3`, '-vf', 'scale=out_color_matrix=bt709:out_range=tv', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', path.join(SP, 'bars.mp4')])

const log = (...a) => console.log('STEP', ...a)
const S = (s) => Math.round(s * 1e6)

function psnr(a, b) {
  let se = 0
  let n = 0
  for (let i = 0; i < a.length; i += 4)
    for (let c = 0; c < 3; c++) {
      const d = a[i + c] - b[i + c]
      se += d * d
      n++
    }
  return se === 0 ? 99 : 10 * Math.log10((255 * 255) / (se / n))
}
/** Largest step between horizontal neighbours (sum of RGB) in a box: high = sharp bar edges, low = blurred. */
function sharpness(d, x0, y0, x1, y1) {
  let m = 0
  for (let y = y0; y < y1; y += 3)
    for (let x = x0; x < x1 - 1; x++) {
      const i = (y * W + x) * 4
      const s = Math.abs(d[i] - d[i + 4]) + Math.abs(d[i + 1] - d[i + 5]) + Math.abs(d[i + 2] - d[i + 6])
      if (s > m) m = s
    }
  return m
}
/** Mean |a-b| over RGB in a box. */
function boxDiff(a, b, x0, y0, x1, y1) {
  let s = 0
  let n = 0
  for (let y = y0; y < y1; y += 2)
    for (let x = x0; x < x1; x += 2) {
      const i = (y * W + x) * 4
      for (let c = 0; c < 3; c++) s += Math.abs(a[i + c] - b[i + c])
      n += 3
    }
  return s / n
}

;(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.'],
    env: { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: HOME }
  })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  await win.click('button[data-testid="home-new-project"]')
  await win.waitForSelector('.toolbar')
  const P = (fn, arg) => win.evaluate(fn, arg)
  await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = w; p.settings.height = h }), [W, H])
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [path.join(SP, 'bars.mp4')])
  await win.click('text=Import')
  await win.waitForSelector('.media-card')
  const setPlayhead = (t) => P((t) => window.__clPreview.editor.getState().setPlayhead(t), t)
  await setPlayhead(0)
  await win.dblclick('.media-card:has-text("bars.mp4")')
  // A red title above everything, bottom right: it must stay sharp.
  await win.click('.library__tab:has-text("Text")')
  await win.click('.preset-card:has-text("Title")')
  await P(() => {
    const ed = window.__clPreview.editor.getState()
    ed.apply('title', (p) => {
      for (const c of Object.values(p.clips)) if (c.type === 'text') Object.assign(c, { start: 0, duration: 3000000 }) && Object.assign(c.text, { content: 'SHARP', color: '#ff0000' }) && Object.assign(c.visual.transform, { x: 0.7, y: 0.88 })
    })
    ed.select([])
  })
  const state = () => P(() => { const s = window.__clPreview.editor.getState(); return { clips: Object.values(s.project.clips), tracks: s.project.tracks, sel: s.selection.clipIds } })
  const region = async () => (await state()).clips.find((c) => c.type === 'adjustment' && c.blurRegion)
  const editClip = (id, fn) => P(([id, src]) => window.__clPreview.editor.getState().apply('test', (p) => { (0, eval)(src)(p.clips[id]) }), [id, fn.toString()])
  const snap = (name, t, proc = 'auto') => P(([n, t, proc]) => window.__clPreview.snapshot(n, t, proc), [name, t, proc])
  const diff = (a, b) => P(([a, b]) => window.__clPreview.diffSnapshots(a, b), [a, b])
  const render = async (t) => Buffer.from((await P((t) => window.__clExport.renderFrame(t, 1), t)).rgba, 'base64')
  const T = S(1.5)
  const base = await render(T)
  // Top bars span y 0..240; the box we draw covers x 32..224, y 18..108.
  const IN = [48, 30, 208, 96]
  const OUT = [300, 30, 620, 220]
  const baseSharp = sharpness(base, ...IN)
  assert.ok(baseSharp > 150, `bars have sharp edges inside the future box (${baseSharp})`)

  // ---- 1. One click: whole video, selected, waiting for a box.
  await setPlayhead(S(1))
  await win.click('[data-testid="add-blur-region"]')
  let st = await state()
  let rc = await region()
  assert.ok(rc, 'blur region added')
  assert.deepEqual(st.sel, [rc.id], 'and selected')
  assert.equal(rc.start, 0)
  assert.equal(rc.duration, st.clips.find((c) => c.type === 'video').duration, 'covers the whole video')
  assert.deepEqual(rc.visual.effects.map((e) => e.type), ['gaussian-blur'])
  const ti = st.tracks.findIndex((t) => t.id === rc.trackId)
  assert.ok(st.tracks[ti].adjustment && ti > st.tracks.findIndex((t) => t.kind === 'text'), 'below the title track')
  await win.waitForSelector('[data-testid="blur-region-section"]')
  await win.waitForSelector('[data-testid="blur-region-draw"]')
  assert.equal(await win.$('[data-testid="effects-properties"]'), null, 'focused inspector (no generic effects list)')
  log('added: whole video, draw mode on')

  // ---- 2. Drag a box on the preview.
  const overlay = await win.locator('[data-testid="canvas-overlay"]').boundingBox()
  const scr = (x, y) => ({ x: overlay.x + (x / W) * overlay.width, y: overlay.y + (y / H) * overlay.height })
  const drag = async (from, to) => {
    const a = scr(...from)
    const b = scr(...to)
    await win.mouse.move(a.x, a.y)
    await win.mouse.down()
    await win.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 })
    await win.mouse.move(b.x, b.y, { steps: 4 })
    await win.mouse.up()
  }
  await drag([32, 18], [224, 108])
  rc = await region()
  const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`)
  near(rc.visual.mask.centerX, 128 / W, 0.01, 'box centre x')
  near(rc.visual.mask.centerY, 63 / H, 0.01, 'box centre y')
  near(rc.visual.mask.width, 192 / W, 0.01, 'box width')
  near(rc.visual.mask.height, 90 / H, 0.01, 'box height')
  assert.equal(await win.$('[data-testid="blur-region-draw"]'), null, 'draw mode ends after the drag')
  await win.waitForSelector('[data-testid="blur-region-body"]')
  log('box drawn', JSON.stringify(rc.visual.mask))

  // ---- 3. Only the box is blurred.
  const blurred = await render(T)
  const inSharp = sharpness(blurred, ...IN)
  const outDiff = boxDiff(blurred, base, ...OUT)
  assert.ok(inSharp < baseSharp * 0.35, `inside the box is blurred (edge ${inSharp} vs ${baseSharp})`)
  assert.ok(outDiff < 1, `outside the box is untouched (mean diff ${outDiff.toFixed(2)})`)
  const titleDiff = boxDiff(blurred, base, 300, 300, 620, 356)
  assert.ok(titleDiff < 1, `title stays sharp (mean diff ${titleDiff.toFixed(2)})`)
  const kind = await snap('blur-gpu', T, 'auto')
  assert.equal(kind, 'gpu', 'WebGL2 path active (SwiftShader) so both pixel paths are compared')
  await snap('blur-cpu', T, 'cpu')
  const par = await diff('blur-gpu', 'blur-cpu')
  assert.ok(par.mean <= 1.5 && par.p99 <= 20, `GPU vs CPU agree ${JSON.stringify(par)}`)
  log('blurred inside only', inSharp, outDiff.toFixed(2), 'parity', JSON.stringify(par))

  // Live preview too.
  await setPlayhead(T)
  await win.waitForTimeout(800)
  const live = await P(([x0, y0, x1, y1]) => {
    const c = document.querySelector('.preview__canvas')
    const sx = c.width / 640
    const sy = c.height / 360
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    const edge = (a, b, y) => {
      let m = 0
      for (let x = Math.round(a * sx); x < Math.round(b * sx) - 1; x++) {
        const i = (Math.round(y * sy) * c.width + x) * 4
        m = Math.max(m, Math.abs(d[i] - d[i + 4]) + Math.abs(d[i + 1] - d[i + 5]) + Math.abs(d[i + 2] - d[i + 6]))
      }
      return m
    }
    return { inside: edge(x0, x1, 60), outside: edge(300, 620, 60) }
  }, IN)
  assert.ok(live.inside < live.outside * 0.4, `live preview blurs the box only ${JSON.stringify(live)}`)
  await win.screenshot({ path: path.join(SHOTS, 'blur-region.png') })
  log('live preview', JSON.stringify(live))

  // ---- 4. Move by dragging inside, resize with a handle (real pointer events), undo.
  await drag([128, 63], [168, 83])
  rc = await region()
  near(rc.visual.mask.centerX, 168 / W, 0.01, 'moved x')
  near(rc.visual.mask.centerY, 83 / H, 0.01, 'moved y')
  near(rc.visual.mask.width, 192 / W, 0.002, 'move keeps width')
  // Right-edge handle: drag from x=264 to x=304 widens by 40 px, left edge stays.
  await drag([264, 83], [304, 83])
  rc = await region()
  near(rc.visual.mask.width, 232 / W, 0.01, 'resized width')
  near(rc.visual.mask.centerX - rc.visual.mask.width / 2, 72 / W, 0.01, 'left edge stays')
  await P(() => window.__clPreview.editor.getState().undo())
  rc = await region()
  near(rc.visual.mask.width, 192 / W, 0.002, 'undo resize in one step')
  await P(() => window.__clPreview.editor.getState().undo())
  rc = await region()
  near(rc.visual.mask.centerX, 128 / W, 0.002, 'undo move in one step')
  log('move / resize / undo')

  // ---- 5. Pixelate.
  await win.click('[data-testid="blur-style-pixelate"]')
  rc = await region()
  assert.deepEqual(rc.blurRegion, { style: 'pixelate' })
  assert.deepEqual(rc.visual.effects.map((e) => e.type), ['pixelate'])
  const pix = await render(T)
  assert.ok(boxDiff(pix, base, ...IN) > 3, 'pixelate changes the box')
  assert.ok(boxDiff(pix, base, ...OUT) < 1, 'and nothing outside')
  await snap('pix-gpu', T, 'auto')
  await snap('pix-cpu', T, 'cpu')
  const par2 = await diff('pix-gpu', 'pix-cpu')
  assert.ok(par2.mean <= 1.5 && par2.p99 <= 20, `pixelate GPU vs CPU agree ${JSON.stringify(par2)}`)
  await win.click('[data-testid="blur-style-blur"]')
  log('pixelate', JSON.stringify(par2))

  // ---- 5b. Strong settings still hide the whole box (regression: the mask used to be applied
  // BEFORE the effects, so a strong blur / big pixelate blocks pulled in the transparent
  // pixels outside it and the box faded back to the sharp picture underneath).
  // Inside the box the result must equal the same effect over the whole frame.
  const INNER = [52, 34, 204, 92]
  const insideMatchesUnmasked = async (id, label) => {
    const masked = await render(T)
    const shape = await P((id) => window.__clPreview.editor.getState().project.clips[id].visual.mask.shape, id)
    await editClip(id, (c) => { c.visual.mask.shape = 'none' })
    const whole = await render(T)
    await P(([id, shape]) => window.__clPreview.editor.getState().apply('test', (p) => { p.clips[id].visual.mask.shape = shape }), [id, shape])
    const err = boxDiff(masked, whole, ...INNER)
    const fromSharp = boxDiff(masked, base, ...INNER)
    assert.ok(err < 1, `${label}: inside the box matches the unmasked effect (mean diff ${err.toFixed(2)}, ${fromSharp.toFixed(1)} from the sharp source)`)
    assert.ok(boxDiff(masked, base, ...OUT) < 1, `${label}: outside untouched`)
    return err
  }
  {
    const fx = (await region()).visual.effects[0].id
    await editClip(rc.id, (c) => { c.visual.effects[0].params.radius = 0.06 })
    const e1 = await insideMatchesUnmasked(rc.id, 'strong blur region')
    await win.click('[data-testid="blur-style-pixelate"]')
    await editClip(rc.id, (c) => { c.visual.effects[0].params.size = 0.05 })
    const e2 = await insideMatchesUnmasked(rc.id, 'big-block pixelate region')
    await snap('strong-gpu', T, 'auto')
    await snap('strong-cpu', T, 'cpu')
    const par3 = await diff('strong-gpu', 'strong-cpu')
    assert.ok(par3.mean <= 1.5 && par3.p99 <= 20, `strong pixelate GPU vs CPU agree ${JSON.stringify(par3)}`)
    await win.click('[data-testid="blur-style-blur"]')
    void fx
    log('strong settings cover the box', e1.toFixed(2), e2.toFixed(2), JSON.stringify(par3))
  }
  // Same on an ordinary masked video clip (the "duplicate the clip" way), with Blur + Pixelate stacked.
  {
    const dupId = await P(() => {
      const ed = window.__clPreview.editor.getState()
      const p = ed.project
      const v = Object.values(p.clips).find((c) => c.type === 'video')
      let id = null
      ed.apply('dup', (d) => {
        const top = { id: 'trk_dup', kind: 'video', name: 'Video 2', locked: false, hidden: false, muted: false }
        const tr = d.tracks.find((t) => t.kind === 'video' && !t.adjustment)
        Object.assign(top, Object.fromEntries(Object.entries(tr).filter(([k]) => !(k in top) && k !== 'id')))
        d.tracks.splice(d.tracks.indexOf(tr), 0, top)
        const c = JSON.parse(JSON.stringify(d.clips[v.id]))
        c.id = 'clp_dup'
        c.trackId = 'trk_dup'
        c.audio.volume = 0
        Object.assign(c.visual.mask, { shape: 'rectangle', centerX: 128 / 640, centerY: 63 / 360, width: 192 / 640, height: 90 / 360, feather: 0 })
        c.visual.effects = [
          { id: 'fx_b', type: 'gaussian-blur', enabled: true, params: { radius: 0.04 } },
          { id: 'fx_p', type: 'pixelate', enabled: true, params: { size: 0.03 } }
        ]
        d.clips[c.id] = c
        id = c.id
      })
      return id
    })
    // Hide the region so only the duplicate clip blurs.
    await editClip(rc.id, (c) => { c.enabled = false })
    const e3 = await insideMatchesUnmasked(dupId, 'masked duplicate clip with blur + pixelate')
    await editClip(rc.id, (c) => { c.enabled = true })
    await P(() => window.__clPreview.editor.getState().apply('undup', (d) => { delete d.clips.clp_dup; d.tracks = d.tracks.filter((t) => t.id !== 'trk_dup') }))
    await P((id) => window.__clPreview.editor.getState().select([id]), rc.id)
    log('masked duplicate clip', e3.toFixed(2))
  }

  // ---- 6. Follow a motion track: the mask moves with the tracked point.
  const video = (await state()).clips.find((c) => c.type === 'video')
  await P((vid) => window.__clPreview.editor.getState().apply('track', (p) => {
    const samples = Array.from({ length: 91 }, (_, i) => ({ t: Math.round((i / 90) * 3e6), x: 0.2 + 0.4 * (i / 90), y: 0.2, w: 0.1, h: 0.1, confidence: 1 }))
    p.clips[vid].tracking = { region: { x: 0.2, y: 0.2, w: 0.1, h: 0.1 }, startTime: 0, samples }
  }), video.id)
  await P((id) => window.__clPreview.editor.getState().select([id]), rc.id)
  await setPlayhead(0)
  await win.waitForSelector('[data-testid="follow-section"]')
  await win.selectOption('select[aria-label="Follow a tracked clip"]', video.id)
  rc = await region()
  assert.equal(rc.trackingLink && rc.trackingLink.target, 'mask', 'mask follows the track')
  assert.ok(rc.keyframes['visual.mask.centerX'] && !rc.keyframes['visual.transform.x'])
  const early = await render(S(0.1))
  const late = await render(S(2.5))
  // At 2.5 s the point moved 0.4*2.4/3 = 0.32 of the width to the right: old spot sharp again, new spot blurred.
  const oldSpot = [48, 30, 160, 96]
  const newSpot = [48 + 205, 30, 160 + 205, 96]
  assert.ok(sharpness(early, ...oldSpot) < baseSharp * 0.35, 'blurred at the start position early')
  assert.ok(sharpness(late, ...newSpot) < sharpness(base, ...newSpot) * 0.35, 'blurred at the tracked position later')
  assert.ok(boxDiff(late, base, ...oldSpot) < 1.5, 'start position sharp again later')
  log('follows motion track')
  await P((id) => window.__clPreview.editor.getState().apply('detach', (p) => {
    const c = p.clips[id]
    for (const k of ['visual.mask.centerX', 'visual.mask.centerY']) delete c.keyframes[k]
    c.trackingLink = null
    c.visual.mask.centerX = 128 / 640
    c.visual.mask.centerY = 63 / 360
  }), rc.id)

  // ---- 7. Export matches the editor render, box blurred.
  const out = path.join(SP, 'out', 'blurred.mp4')
  fs.mkdirSync(path.dirname(out), { recursive: true })
  await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, out)
  await P(async () => {
    const p = window.__clExport.project()
    const s = window.__clExport.defaults(0, 3000000)
    const o = await window.creatorland.export.chooseOutput('blurred', s.format)
    return window.creatorland.export.start(p, { ...s, outputPath: o })
  })
  const t0 = Date.now()
  let job
  for (;;) {
    job = await P(async () => (await window.creatorland.export.list()).history.find((j) => j.name === 'blurred.mp4'))
    if (job) break
    if (Date.now() - t0 > 180000) throw new Error('export timed out')
    await win.waitForTimeout(250)
  }
  assert.equal(job.state, 'done', `export: ${job.error}`)
  const raw = execFileSync(ff, ['-v', 'error', '-i', out, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 30 })
  const size = W * H * 4
  const frames = []
  for (let o = 0; o + size <= raw.length; o += size) frames.push(raw.subarray(o, o + size))
  assert.equal(frames.length, 90)
  const db = []
  for (const n of [3, 45, 85]) {
    const ref = await render(Math.round((n * 1e6) / FPS))
    db.push(psnr(frames[n], ref))
    // The region must not export worse than the untouched footage around it.
    const errIn = boxDiff(frames[n], ref, ...IN)
    const errOut = boxDiff(frames[n], ref, ...OUT)
    assert.ok(errIn <= errOut + 0.5, `frame ${n}: box matches the render as well as the rest (${errIn.toFixed(2)} vs ${errOut.toFixed(2)})`)
  }
  // Ungraded sharp-edged bars cost x264 ~1 dB more than adjustment.e2e's greyed frames, hence 31.
  assert.ok(db.every((d) => d >= 31), `export matches editor render (PSNR ${db.map((d) => d.toFixed(1)).join(', ')})`)
  for (const n of [3, 45, 85]) assert.ok(sharpness(frames[n], ...IN) < baseSharp * 0.4, `exported frame ${n} is blurred in the box (${sharpness(frames[n], ...IN)})`)
  log('export', 'PSNR', db.map((d) => d.toFixed(1)).join(', '))

  const real = errors.filter((e) => !/Autofill|DevTools/.test(e))
  assert.deepEqual(real, [], 'no renderer errors')
  await app.close()
  console.log('BLUR REGION E2E PASSED', SP)
})().catch((e) => {
  console.error('BLUR REGION E2E FAILED', e)
  process.exit(1)
})
