/**
 * End-to-end test of masks in the built app: the new shapes (star, polygon,
 * heart, text), expand / feather / invert, and the pen tool drawn with real
 * pointer events on the preview canvas, including whole-path keyframes.
 *
 * Every check renders through BOTH pixel paths (WebGL2 and the CPU fallback)
 * and compares them; the live preview and a PNG export are compared with the
 * export renderer; the saved .cland is read back.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/mask.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-mask-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const W = 640
const H = 360
run(['-f', 'lavfi', '-i', `color=c=0xff0000:s=${W}x${H}`, '-frames:v', '1', path.join(SP, 'red.png')])
const SHOTS = process.env.CREATORLAND_SHOTS || SP

const log = (...a) => console.log('STEP', ...a)
const S = (s) => Math.round(s * 1e6)

;(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.'],
    env: { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: path.join(SP, 'home') }
  })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  const first = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await first.getAttribute('data-testid')) === 'home-new-project') await first.click()
  await win.waitForSelector('.toolbar')
  const P = (fn, arg) => win.evaluate(fn, arg)
  await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = w; p.settings.height = h }), [W, H])
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [path.join(SP, 'red.png')])
  await win.click('text=Import')
  await win.waitForSelector('.media-card')
  const setPlayhead = (t) => P((t) => window.__clPreview.editor.getState().setPlayhead(t), t)
  await setPlayhead(0)
  await win.dblclick('.media-card:has-text("red.png")')
  const clip = () => P(() => Object.values(window.__clPreview.editor.getState().project.clips).find((c) => c.type === 'image'))
  const id = (await clip()).id
  await P((id) => window.__clPreview.editor.getState().select([id]), id)
  await win.waitForSelector('[data-testid="mask-section"]')

  const snap = (name, t, proc) => P(([n, t, proc]) => window.__clPreview.snapshot(n, t, proc), [name, t, proc])
  const diff = (a, b) => P(([a, b]) => window.__clPreview.diffSnapshots(a, b), [a, b])
  const px = (t, x, y, proc = 'auto') => P(([t, x, y, proc]) => window.__clPreview.pixelAt(t, x, y, proc), [t, x, y, proc])
  const red = async (t, x, y) => (await px(t, x, y))[0]
  const typeField = async (label, value) => {
    const input = win.locator(`[data-testid="mask-section"] .num-field:has(.num-field__label:text-is("${label}")) input`).first()
    await input.fill(String(value))
    await input.press('Enter')
  }
  /** GPU vs CPU parity at time t; returns the GPU snapshot name. */
  const parity = async (label, t = S(0.5)) => {
    const kind = await snap(`${label}-gpu`, t, 'auto')
    await snap(`${label}-cpu`, t, 'cpu')
    const d = await diff(`${label}-gpu`, `${label}-cpu`)
    assert.equal(kind, 'gpu', 'WebGL2 path must be active (SwiftShader) so both paths are compared')
    assert.ok(d.mean <= 0.6 && d.p99 <= 8, `${label}: GPU vs CPU differ ${JSON.stringify(d)}`)
    return d
  }

  // ---- 1. Star: inside / between the arms / tip, then expand, feather, invert
  await win.selectOption('[data-testid="mask-shape"]', 'star')
  let c = await clip()
  assert.equal(c.visual.mask.shape, 'star')
  // Mask box = 60% of 640×360 = 384×216 centred; star tip up at y = 72.
  assert.ok((await red(S(0.5), 320, 180)) > 200, 'star centre shows the clip')
  assert.ok((await red(S(0.5), 410, 110)) < 40, 'between two arms is masked out')
  assert.ok((await red(S(0.5), 320, 90)) > 200, 'inside the top arm')
  assert.ok((await red(S(0.5), 320, 60)) < 40, 'above the tip is masked out')
  let d = await parity('star')
  log('star ok', JSON.stringify(d))
  await typeField('Expand', 10) // 10% of the 360 px side = 36 px
  assert.ok((await red(S(0.5), 320, 50)) > 200, 'expanded star reaches above the old tip')
  assert.ok((await red(S(0.5), 320, 20)) < 40, 'but not 52 px above it')
  await parity('star-expand')
  await typeField('Expand', -3)
  assert.ok((await red(S(0.5), 320, 90)) < 40, 'shrunk star loses the arm tip')
  await typeField('Expand', 0)
  await typeField('Feather', 20)
  const mid = await red(S(0.5), 320, 72)
  assert.ok(mid > 40 && mid < 220, `feathered tip is partial (${mid})`)
  await parity('star-feather')
  await typeField('Points', 8)
  await typeField('Round', 60)
  await parity('star-round')
  await win.click('[data-testid="mask-invert"]')
  assert.ok((await red(S(0.5), 320, 180)) < 40, 'inverted: centre masked out')
  assert.ok((await red(S(0.5), 10, 10)) > 200, 'inverted: corner shows the clip')
  await win.click('[data-testid="mask-invert"]')
  await typeField('Feather', 0)
  log('star expand / feather / round / invert ok')

  // ---- 2. Polygon, heart, text
  await win.selectOption('[data-testid="mask-shape"]', 'polygon')
  await typeField('Sides', 6)
  assert.ok((await red(S(0.5), 320, 180)) > 200, 'hexagon centre')
  await parity('polygon')
  await win.selectOption('[data-testid="mask-shape"]', 'heart')
  assert.ok((await red(S(0.5), 320, 190)) > 200, 'heart centre')
  assert.ok((await red(S(0.5), 320, 80)) < 40, 'heart notch at the top centre is masked out')
  assert.ok((await red(S(0.5), 140, 270)) < 40, 'heart bottom-left corner is masked out')
  await parity('heart')
  await win.selectOption('[data-testid="mask-shape"]', 'text')
  await win.fill('[data-testid="mask-text"]', 'ACE')
  c = await clip()
  assert.equal(c.visual.mask.text, 'ACE')
  await snap('text-gpu', S(0.5), 'auto')
  const coverage = await P(() => window.__clPreview.diffSnapshots('text-gpu', 'heart-gpu'))
  assert.ok(coverage.mean > 1, 'text mask differs from the heart')
  await parity('text')
  // Letters show the clip, the gap between lines / around letters does not.
  let inside = 0
  for (let x = 140; x < 500; x += 6) if ((await red(S(0.5), x, 180)) > 200) inside++
  assert.ok(inside > 8 && inside < 55, `text row is partly covered (${inside}/60)`)
  log('polygon / heart / text ok')

  // ---- 3. Pen tool with real pointer events on the canvas overlay
  await win.selectOption('[data-testid="mask-shape"]', 'pen')
  await win.waitForSelector('[data-testid="mask-pen-overlay"]')
  const overlay = await win.locator('[data-testid="canvas-overlay"]').boundingBox()
  const scr = (x, y) => ({ x: overlay.x + (x / W) * overlay.width, y: overlay.y + (y / H) * overlay.height })
  const clickAt = async (x, y) => {
    const p = scr(x, y)
    await win.mouse.click(p.x, p.y)
  }
  // No path yet: the whole layer stays visible.
  assert.ok((await red(S(0.5), 10, 10)) > 200, 'empty pen path does not hide the layer')
  await clickAt(160, 80)
  await clickAt(480, 80)
  // Third point dragged: pulls out bezier handles.
  {
    const a = scr(480, 280)
    const b = scr(540, 330)
    await win.mouse.move(a.x, a.y)
    await win.mouse.down()
    await win.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 3 })
    await win.mouse.move(b.x, b.y, { steps: 3 })
    await win.mouse.up()
  }
  await clickAt(160, 280)
  c = await clip()
  assert.equal(c.visual.mask.points.length, 4, 'four anchors placed')
  assert.ok(Math.abs(c.visual.mask.points[2].outX) > 0.05, 'dragged anchor has a bezier handle')
  assert.equal(c.visual.mask.closed, false)
  // Close by clicking the first anchor.
  await clickAt(160, 80)
  c = await clip()
  assert.equal(c.visual.mask.closed, true, 'clicking the first anchor closes the path')
  assert.equal(c.visual.mask.points.length, 4, 'closing adds no anchor')
  assert.ok((await red(S(0.5), 320, 180)) > 200, 'inside the pen path')
  assert.ok((await red(S(0.5), 40, 180)) < 40, 'left of the pen path')
  assert.ok((await red(S(0.5), 440, 292)) > 200, 'the curve bulges past the straight edge')
  await parity('pen')
  await win.screenshot({ path: path.join(SHOTS, 'mask-pen-editing.png') })
  log('pen path drawn and closed')

  // Drag an anchor; undo puts it back in one step.
  {
    const a = scr(160, 80)
    const b = scr(60, 40)
    await win.mouse.move(a.x, a.y)
    await win.mouse.down()
    await win.mouse.move(b.x, b.y, { steps: 4 })
    await win.mouse.up()
  }
  c = await clip()
  assert.ok(Math.abs(c.visual.mask.points[0].x - 60 / W) < 0.01 && Math.abs(c.visual.mask.points[0].y - 40 / H) < 0.01, 'anchor moved')
  assert.ok((await red(S(0.5), 90, 70)) > 200, 'moved corner now covers 90,70')

  // ---- 4. Path keyframes: key at 0 s, move at 2 s, morph at 1 s
  await setPlayhead(0)
  await win.click('[data-testid="mask-section"] .mask-pen__keys .kf-btn')
  c = await clip()
  assert.equal(Object.keys(c.keyframes).filter((k) => k.startsWith('visual.mask.points.')).length, 24, 'path key on every coordinate')
  await setPlayhead(S(2))
  {
    const a = scr(480, 80)
    const b = scr(600, 20)
    await win.mouse.move(a.x, a.y)
    await win.mouse.down()
    await win.mouse.move(b.x, b.y, { steps: 4 })
    await win.mouse.up()
  }
  c = await clip()
  const kx = c.keyframes['visual.mask.points.1.x']
  assert.equal(kx.length, 2, 'dragging at 2 s added a second path key')
  assert.ok((await red(S(0), 560, 60)) < 40, 'at 0 s the corner is not there yet')
  assert.ok((await red(S(2), 560, 60)) > 200, 'at 2 s the moved corner covers it')
  const morph = await px(S(1), 520, 70)
  assert.ok(morph[0] > 200, 'at 1 s the path is half way')
  await parity('pen-morph', S(1))
  // The keyframe panel shows ONE "Mask path" row with two keys.
  await win.waitForSelector('[data-testid="keyframe-section"] [data-kf-path="visual.mask.points"]')
  assert.equal(await win.locator('[data-kf-path="visual.mask.points"] .kf-key').count(), 2)
  assert.equal(await win.locator('[data-testid="keyframe-section"] [data-kf-path^="visual.mask.points."]').count(), 0, 'no per-coordinate rows')
  log('path keyframes morph ok')

  // Live preview canvas = export renderer at the morph frame.
  await setPlayhead(S(1))
  await win.waitForTimeout(400)
  const live = await P(([x, y]) => {
    const cv = document.querySelector('[data-testid="preview-canvas"]')
    const s = cv.width / window.__clPreview.editor.getState().project.settings.width
    return Array.from(cv.getContext('2d').getImageData(Math.floor(x * s), Math.floor(y * s), 1, 1).data)
  }, [520, 70])
  assert.ok(Math.abs(live[0] - morph[0]) < 30, `preview canvas matches export render (${live} vs ${morph})`)

  // Delete an anchor with the keyboard (select by clicking it first).
  {
    const p0 = scr(160, 280)
    await win.mouse.click(p0.x, p0.y)
    await win.keyboard.press('Delete')
  }
  c = await clip()
  assert.equal(c.visual.mask.points.length, 3, 'Delete removed the selected anchor')
  assert.ok(Object.keys(c.keyframes).every((k) => !k.startsWith('visual.mask.points.3.')), 'its keys were removed')
  assert.ok(await clip(), 'clip itself was not deleted')
  await win.keyboard.press('Escape')
  await win.waitForSelector('[data-testid="mask-pen-overlay"]', { state: 'detached' })
  await win.waitForSelector('[data-testid="mask-outline"]')
  log('delete anchor + leave pen mode ok')

  // ---- 5. PNG export equals the export render
  const out = path.join(SP, 'still.png')
  await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, out)
  const r = await P(async ([t]) => {
    const p = window.__clExport.project()
    const s = { ...window.__clExport.defaults(0, t + 33334), format: 'png', frameMode: 'single', range: { start: t, end: t + 33334 } }
    const outPath = await window.creatorland.export.chooseOutput('still', 'png')
    return window.creatorland.export.start(p, { ...s, outputPath: outPath })
  }, [S(1)])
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
  const ref = Buffer.from((await P(([t]) => window.__clExport.renderFrame(t, 1), [S(1)])).rgba, 'base64')
  let md = 0
  let sum = 0
  for (let i = 0; i < raw.length; i++) if ((i & 3) !== 3) {
    const dd = Math.abs(raw[i] - ref[i])
    md = Math.max(md, dd)
    sum += dd
  }
  assert.ok(sum / (raw.length * 0.75) < 0.5, `exported PNG equals the render (mean ${(sum / (raw.length * 0.75)).toFixed(3)}, max ${md})`)
  assert.ok(raw[(70 * W + 520) * 4] > 200 && raw[(180 * W + 40) * 4] < 40, 'export shows the pen mask')
  log('PNG export matches')

  // ---- 6. Saved .cland keeps the shape, anchors and path keys
  await win.dblclick('.project-name')
  await win.fill('.project-name-input', 'Mask Test')
  await win.press('.project-name-input', 'Enter')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', 'save'))
  await win.waitForFunction(() => !document.querySelector('.project-name__dirty'))
  const file = path.join(SP, 'home', 'Projects', 'Mask Test.cland')
  assert.ok(fs.existsSync(file), `saved ${file}`)
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
  const sc = saved.clips[id]
  assert.equal(sc.visual.mask.shape, 'pen')
  assert.equal(sc.visual.mask.points.length, 3)
  assert.equal(sc.visual.mask.closed, true)
  assert.equal(sc.keyframes['visual.mask.points.1.x'].length, 2)
  log('saved .cland ok')

  // Screenshot of a feathered star for the thread.
  await win.selectOption('[data-testid="mask-shape"]', 'star')
  await typeField('Feather', 6)
  await setPlayhead(S(0.5))
  await win.waitForTimeout(400)
  await win.screenshot({ path: path.join(SHOTS, 'mask-star.png') })
  await win.selectOption('[data-testid="mask-shape"]', 'text')
  await typeField('Feather', 0)
  await win.waitForTimeout(400)
  await win.screenshot({ path: path.join(SHOTS, 'mask-text.png') })

  const relevant = errors.filter((e) => !/Autofill|DevTools/.test(e))
  assert.deepEqual(relevant, [], 'no renderer errors')
  console.log('MASK E2E PASSED', SP)
  await app.close()
})().catch(async (e) => {
  console.error(e)
  process.exit(1)
})
