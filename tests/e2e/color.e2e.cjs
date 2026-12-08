/**
 * End-to-end test of the color tools (HSL, curves, color wheels) in the built
 * app: each tool is driven through the Color section UI, rendered through BOTH
 * pixel paths (WebGL2 shader and the CPU fallback) and compared, animated with
 * keyframes, exported to PNG through the export worker (must equal the
 * preview render) and saved into the .cland file.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/color.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-color-e2e-'))
const HOME = path.join(SP, 'home')
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const W = 640
const H = 360
run(['-f', 'lavfi', '-i', `testsrc2=s=${W}x${H}:r=30:d=1`, '-frames:v', '1', path.join(SP, 'scene.png')])
run(['-f', 'lavfi', '-i', `smptebars=s=${W}x${H}:r=30:d=3`, '-pix_fmt', 'yuv420p', path.join(SP, 'bars.mp4')])

const log = (...a) => console.log('STEP', ...a)
const S = (s) => Math.round(s * 1e6)
const OUT = process.env.CREATORLAND_SHOTS || SP

;(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.'],
    env: { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: HOME }
  })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error' && !/ERR_|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  const first = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await first.getAttribute('data-testid')) === 'home-new-project') await first.click()
  await win.waitForSelector('.toolbar')
  const P = (fn, arg) => win.evaluate(fn, arg)
  await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = w; p.settings.height = h }), [W, H])
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, ['scene.png', 'bars.mp4'].map((f) => path.join(SP, f)))
  await win.click('text=Import')
  await win.waitForSelector('.media-card >> nth=1')
  const setPlayhead = (t) => P((t) => window.__clPreview.editor.getState().setPlayhead(t), t)
  await setPlayhead(0)
  await win.dblclick('.media-card:has-text("scene.png")')
  const clip = (id) => P((id) => window.__clPreview.editor.getState().project.clips[id], id)
  const imageId = await P(() => Object.values(window.__clPreview.editor.getState().project.clips).find((c) => c.type === 'image').id)
  const select = (id) => P((id) => window.__clPreview.editor.getState().select([id]), id)
  const editClip = (id, fn) => P(([id, src]) => window.__clPreview.editor.getState().apply('test', (p) => { (0, eval)(src)(p.clips[id]) }), [id, fn.toString()])
  const snap = (name, t, proc) => P(([n, t, proc]) => window.__clPreview.snapshot(n, t, proc), [name, t, proc])
  const diff = (a, b) => P(([a, b]) => window.__clPreview.diffSnapshots(a, b), [a, b])
  const pixel = (t, x, y, proc = 'auto') => P(([t, x, y, proc]) => window.__clPreview.pixelAt(t, x, y, proc), [t, x, y, proc])
  const check = async (label, t, base, { minChange = 0.8, maxMean = 1.5, maxP99 = 16 } = {}) => {
    const kind = await snap('gpu', t, 'auto')
    assert.equal(await snap('cpu', t, 'cpu'), 'cpu', 'CPU fallback used for the comparison')
    const par = await diff('gpu', 'cpu')
    const chg = await diff('gpu', base)
    assert.equal(kind, 'gpu', 'WebGL2 path must be active (SwiftShader) so both paths are compared')
    assert.ok(par.mean <= maxMean && par.p99 <= maxP99, `${label}: GPU vs CPU differ ${JSON.stringify(par)}`)
    assert.ok(chg.mean >= minChange, `${label}: no visible change vs ${base} ${JSON.stringify(chg)}`)
    log(`${label}: GPU=CPU (mean ${par.mean.toFixed(2)}, p99 ${par.p99}), change vs ${base} mean ${chg.mean.toFixed(1)}`)
    return { par, chg }
  }
  const typeField = async (scope, label, value) => {
    const input = win.locator(`${scope} .num-field:has(.num-field__label:text-is("${label}")) input`).first()
    await input.fill(String(value))
    await input.press('Enter')
  }

  await snap('base', S(0.5), 'auto')
  await select(imageId)
  await win.waitForSelector('[data-testid="color-section"]')
  await win.locator('[data-testid="color-section"]').scrollIntoViewIfNeeded()

  // ---- 1. HSL: push blue saturation and shift green's hue through the UI.
  await win.click('[data-testid="color-tab-hsl"]')
  await win.click('[data-testid="hsl-hue-blue"]')
  await typeField('[data-testid="color-section"]', 'Saturation', -100)
  let c = await clip(imageId)
  assert.equal(c.visual.color.hsl.blue.saturation, -1, 'blue saturation written')
  assert.equal(c.visual.color.hsl.red.saturation, 0, 'other hues untouched')
  // Pure blue region of testsrc2 goes grey, a red region stays red.
  const { par: hslPar } = await check('HSL blue -100', S(0.5), 'base')
  await win.click('[data-testid="hsl-hue-green"]')
  await typeField('[data-testid="color-section"]', 'Hue', 100)
  assert.equal((await clip(imageId)).visual.color.hsl.green.hue, 1)
  await check('HSL + green hue', S(0.5), 'base')
  assert.equal(await win.locator('.color-swatch.is-edited').count(), 2, 'edited hues are marked')
  await snap('hsl', S(0.5), 'auto')

  // ---- 2. Curves: click to add a point on the RGB curve and drag it up.
  await editClip(imageId, (c) => { delete c.visual.color })
  await win.click('[data-testid="color-tab-curves"]')
  const box = await win.locator('[data-testid="curve-editor"]').boundingBox()
  const at = (x, y) => [box.x + box.width * (6 + x * 204) / 216, box.y + box.height * (6 + (1 - y) * 204) / 216]
  let [mx, my] = at(0.5, 0.5)
  await win.mouse.move(mx, my)
  await win.mouse.down()
  ;[mx, my] = at(0.5, 0.75)
  await win.mouse.move(mx, my, { steps: 5 })
  await win.mouse.up()
  c = await clip(imageId)
  assert.equal(c.visual.color.curves.master.length, 3, `point added ${JSON.stringify(c.visual.color.curves.master)}`)
  assert.ok(Math.abs(c.visual.color.curves.master[1].y - 0.75) < 0.03, 'dragged up to ~0.75')
  await check('curves RGB lift', S(0.5), 'base')
  // Pull the blue channel down at its top end.
  await win.click('[data-testid="curve-ch-blue"]')
  const top = win.locator('[data-testid="curve-pt-1"]')
  const tb = await top.boundingBox()
  await win.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2)
  await win.mouse.down()
  ;[mx, my] = at(1, 0.6)
  await win.mouse.move(mx, my, { steps: 5 })
  await win.mouse.up()
  c = await clip(imageId)
  assert.ok(Math.abs(c.visual.color.curves.blue[1].y - 0.6) < 0.03, `blue endpoint ${JSON.stringify(c.visual.color.curves.blue)}`)
  await check('curves + blue', S(0.5), 'base')
  // Double-click removes the added master point.
  await win.click('[data-testid="curve-ch-master"]')
  await win.dblclick('[data-testid="curve-pt-1"]')
  assert.equal((await clip(imageId)).visual.color.curves.master.length, 2, 'double-click removes a point')

  // ---- 3. Wheels: drag the shadows puck toward blue, raise highlight brightness.
  await editClip(imageId, (c) => { delete c.visual.color })
  await win.click('[data-testid="color-tab-wheels"]')
  const disc = await win.locator('[data-testid="wheel-disc-lift"]').boundingBox()
  const cx0 = disc.x + disc.width / 2
  const cy0 = disc.y + disc.height / 2
  const ang = (240 * Math.PI) / 180
  await win.mouse.move(cx0, cy0)
  await win.mouse.down()
  await win.mouse.move(cx0 + Math.cos(ang) * disc.width * 0.4, cy0 - Math.sin(ang) * disc.height * 0.4, { steps: 5 })
  await win.mouse.up()
  c = await clip(imageId)
  const lift = c.visual.color.wheels.lift
  const deg = ((Math.atan2(lift.y, lift.x) * 180) / Math.PI + 360) % 360
  assert.ok(Math.abs(deg - 240) < 4 && Math.hypot(lift.x, lift.y) > 0.7, `lift puck ${JSON.stringify(lift)}`)
  await typeField('[data-testid="wheel-gain"]', 'Bright', 40)
  assert.equal((await clip(imageId)).visual.color.wheels.gain.luma, 0.4)
  await check('wheels', S(0.5), 'base')
  await win.screenshot({ path: path.join(OUT, 'color-wheels.png') })

  // ---- 4. Everything at once + keyframes: blue saturation animates 0 → -1.
  await editClip(imageId, (c) => {
    c.visual.color.hsl.blue.saturation = 0
    c.visual.color.curves.master = [{ x: 0, y: 0 }, { x: 0.25, y: 0.18 }, { x: 0.75, y: 0.85 }, { x: 1, y: 1 }]
    c.keyframes['visual.color.hsl.blue.saturation'] = [
      { id: 'k1', time: 0, value: 0, easing: 'linear' },
      { id: 'k2', time: 2000000, value: -1, easing: 'linear' }
    ]
  })
  await check('all tools', S(0.5), 'base')
  await snap('kf-early', S(0.1), 'auto')
  await snap('kf-late', S(1.9), 'auto')
  const kfd = await diff('kf-early', 'kf-late')
  assert.ok(kfd.mean > 0.5, `keyframed HSL animates ${JSON.stringify(kfd)}`)
  await check('keyframed at 1.9 s', S(1.9), 'base')
  log('keyframed blue saturation animates')

  // ---- 5. Export a still through the export worker; equals the preview render.
  await setPlayhead(S(0.5))
  await win.click('[data-testid="color-tab-hsl"]')
  await win.screenshot({ path: path.join(OUT, 'color-hsl.png') })
  await win.click('[data-testid="color-tab-curves"]')
  await win.screenshot({ path: path.join(OUT, 'color-curves.png') })
  const out = path.join(SP, 'still.png')
  await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, out)
  const r = await P(async ([t]) => {
    const p = window.__clExport.project()
    const s = { ...window.__clExport.defaults(0, t + 33334), format: 'png', frameMode: 'single', range: { start: t, end: t + 33334 } }
    const outPath = await window.creatorland.export.chooseOutput('still', 'png')
    return window.creatorland.export.start(p, { ...s, outputPath: outPath })
  }, [S(0.5)])
  assert.ok(r.ok, r.error)
  for (let i = 0; ; i++) {
    const h = await P(async () => (await window.creatorland.export.list()).history.find((j) => j.name.startsWith('still')))
    if (h) {
      assert.equal(h.state, 'done', h.error)
      break
    }
    if (i > 400) throw new Error('export timed out')
    await win.waitForTimeout(250)
  }
  const raw = execFileSync(ff, ['-v', 'error', '-i', out, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 28 })
  const ref = Buffer.from((await P(([t]) => window.__clExport.renderFrame(t, 1), [S(0.5)])).rgba, 'base64')
  let sum = 0
  for (let i = 0; i < raw.length; i++) if ((i & 3) !== 3) sum += Math.abs(raw[i] - ref[i])
  const mean = sum / (raw.length * 0.75)
  assert.ok(mean < 0.5, `exported PNG equals preview render (mean ${mean.toFixed(3)})`)
  await snap('final', S(0.5), 'auto')
  assert.ok((await diff('final', 'base')).mean > 0.8, 'export frame is graded')
  log(`export matches preview (mean diff ${mean.toFixed(3)})`)

  // ---- 6. Video clip with a grade (not the plain fast export path).
  await setPlayhead(S(1.0))
  await win.dblclick('.media-card:has-text("bars.mp4")')
  const videoId = await P(() => Object.values(window.__clPreview.editor.getState().project.clips).find((c) => c.type === 'video').id)
  await snap('vbase', S(1.5), 'auto')
  await select(videoId)
  await win.click('[data-testid="color-tab-hsl"]')
  await win.click('[data-testid="hsl-hue-yellow"]')
  await typeField('[data-testid="color-section"]', 'Lightness', -80)
  assert.equal((await clip(videoId)).visual.color.hsl.yellow.lightness, -0.8)
  await check('video HSL', S(1.5), 'vbase', { minChange: 0.3 })

  // ---- 6b. Adjustment layer: the Color section grades everything below it.
  await setPlayhead(S(0))
  await snap('abase', S(1.5), 'auto')
  await win.click('[data-testid="add-adjustment-layer"]')
  const adjId = await P(() => Object.values(window.__clPreview.editor.getState().project.clips).find((c) => c.type === 'adjustment').id)
  await win.click('[data-testid="adjustment-cover-all"]')
  await win.waitForSelector('[data-testid="color-section"]')
  await win.click('[data-testid="color-tab-wheels"]')
  await typeField('[data-testid="wheel-gamma"]', 'Bright', -60)
  assert.equal((await clip(adjId)).visual.color.wheels.gamma.luma, -0.6)
  await check('adjustment layer wheels', S(1.5), 'abase')
  await editClip(adjId, (c) => { c.enabled = false })

  // ---- 7. Saved in the .cland file.
  await P(() => window.__clPreview.editor.getState().apply('name', (p) => { p.name = 'Color Test' }))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', 'save'))
  const file = path.join(HOME, 'Projects', 'Color Test.cland')
  for (let i = 0; i < 40 && !fs.existsSync(file); i++) await win.waitForTimeout(250)
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.equal(saved.clips[videoId].visual.color.hsl.yellow.lightness, -0.8)
  assert.equal(saved.clips[imageId].visual.color.curves.master.length, 4)
  assert.equal(saved.clips[imageId].keyframes['visual.color.hsl.blue.saturation'].length, 2)
  log('color grade saved in .cland')

  // Reset clears everything.
  await select(imageId)
  await win.click('[data-testid="color-section"] button[aria-label="Reset color"]')
  c = await clip(imageId)
  assert.ok(!c.keyframes['visual.color.hsl.blue.saturation'] && c.visual.color.hsl.blue.saturation === 0 && c.visual.color.curves.master.length === 2 && c.visual.color.wheels.lift.x === 0, 'reset removes the grade')
  await snap('reset', S(0.5), 'auto')
  assert.ok((await diff('reset', 'base')).max <= 1, 'reset restores the original pixels')

  assert.deepEqual(errors, [], 'no renderer errors')
  console.log('PASS color e2e')
  await app.close()
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
