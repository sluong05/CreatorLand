/**
 * End-to-end test of on-canvas editing in the built app: click-select from the
 * preview, drag-move with snapping, corner resize (aspect locked), rotate,
 * crop mode, undo granularity, and the compositing controls in properties.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/canvas.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-canvas-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
run(['-f', 'lavfi', '-i', 'color=c=0x204060:s=640x360:r=30:d=3', '-pix_fmt', 'yuv420p', path.join(SP, 'background.mp4')])
// 400×200 logo: left half yellow, right half blue.
run(['-f', 'lavfi', '-i', 'color=c=yellow:s=400x200,drawbox=x=200:y=0:w=200:h=200:color=blue:t=fill', '-frames:v', '1', path.join(SP, 'logo.png')])
const log = (...a) => console.log('STEP', ...a)
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: got ${a}, expected ${b} ±${tol}`)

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
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 960))
  const first = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await first.getAttribute('data-testid')) === 'home-new-project') await first.click()
  await win.waitForSelector('.toolbar')
  const files = ['background.mp4', 'logo.png'].map((f) => path.join(SP, f))
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, files)
  await win.click('text=Import')
  await win.waitForSelector('.media-card >> nth=1')
  await win.dblclick('.media-card:has-text("background.mp4")')
  await P0()
  async function P0() {
    await win.evaluate(() => window.__clPreview.editor.getState().setPlayhead(0))
  }
  await win.dblclick('.media-card:has-text("logo.png")')
  const P = (fn, arg) => win.evaluate(fn, arg)
  const logo = () => P(() => { const s = window.__clPreview.editor.getState(); return Object.values(s.project.clips).find((c) => c.type === 'image') })
  const logoId = (await logo()).id
  // Shrink the logo to 30% so it doesn't cover the whole canvas.
  await P((id) => window.__clPreview.editor.getState().apply('setup', (p) => { Object.assign(p.clips[id].visual.transform, { scaleX: 0.3, scaleY: 0.3 }) }), logoId)
  await P(() => window.__clPreview.editor.getState().clearSelection())
  await P(() => window.__clPreview.editor.getState().setPlayhead(1000000))
  await win.waitForTimeout(200)

  const ov = await win.locator('[data-testid="canvas-overlay"]').boundingBox()
  const k = ov.width / 1920 // css px per canvas px
  const toScreen = (x, y) => ({ x: ov.x + x * k, y: ov.y + y * k })

  // ---- Select by clicking the logo on the canvas (logo box: 1920*0.3 × 960*0.3 centred).
  let c = toScreen(960, 540)
  await win.mouse.click(c.x, c.y)
  assert.deepEqual(await P(() => window.__clPreview.editor.getState().selection.clipIds), [logoId], 'click selects the top-most layer')
  assert.equal(await win.locator('.canvas-overlay__handle').count(), 8, 'eight resize handles')
  assert.equal(await win.locator('[data-handle="rotate"]').count(), 1, 'rotate handle')
  // Clicking outside the logo selects the background video.
  const bg = toScreen(100, 100)
  await win.mouse.click(bg.x, bg.y)
  assert.equal((await P(() => { const s = window.__clPreview.editor.getState(); return s.project.clips[s.selection.clipIds[0]].type })), 'video', 'click below selects lower layer')
  await win.mouse.click(c.x, c.y)
  log('select from canvas ok')

  // ---- Drag-move: +300 canvas px right, +100 down (snapping off by holding Alt).
  const undoBefore = await P(() => window.__clPreview.editor.getState().history.past.length)
  await win.keyboard.down('Alt')
  await win.mouse.move(c.x, c.y)
  await win.mouse.down()
  for (let i = 1; i <= 6; i++) await win.mouse.move(c.x + (300 * k * i) / 6, c.y + (100 * k * i) / 6)
  await win.mouse.up()
  await win.keyboard.up('Alt')
  let t = (await logo()).visual.transform
  near(t.x, 0.5 + 300 / 1920, 0.003, 'moved x')
  near(t.y, 0.5 + 100 / 1080, 0.003, 'moved y')
  assert.equal(await P(() => window.__clPreview.editor.getState().history.past.length), undoBefore + 1, 'one undo step per drag')
  log('drag move ok')

  // ---- Snapping: drag back near the centre (3 canvas px off) snaps exactly to 0.5.
  c = toScreen(960 + 300, 540 + 100)
  await win.mouse.move(c.x, c.y)
  await win.mouse.down()
  await win.mouse.move(c.x - 150 * k, c.y - 50 * k, { steps: 4 })
  await win.mouse.move(c.x - 297 * k, c.y - 97 * k, { steps: 4 })
  assert.ok((await win.locator('.canvas-overlay__guide').count()) >= 1, 'snap guide shown while dragging')
  await win.mouse.up()
  t = (await logo()).visual.transform
  near(t.x, 0.5, 1e-6, 'snapped to centre x')
  near(t.y, 0.5, 1e-6, 'snapped to centre y')
  assert.equal(await win.locator('.canvas-overlay__guide').count(), 0, 'guides hidden after drag')
  log('snapping ok')

  // ---- Corner resize (aspect locked by default): drag bottom-right outwards.
  const br = await win.locator('[data-handle="1,1"]').boundingBox()
  await win.mouse.move(br.x + br.width / 2, br.y + br.height / 2)
  await win.mouse.down()
  await win.mouse.move(br.x + br.width / 2 + 144 * k, br.y + br.height / 2 + 30 * k, { steps: 5 })
  await win.mouse.up()
  t = (await logo()).visual.transform
  near(t.scaleX, t.scaleY, 1e-6, 'aspect kept')
  near(t.scaleX, 0.3 * (576 + 144) / 576, 0.01, 'scaled by corner drag')
  log('corner resize ok', t.scaleX.toFixed(3))
  // Edge resize is free: right edge stretches width only.
  const re = await win.locator('[data-handle="1,0"]').boundingBox()
  await win.mouse.move(re.x + re.width / 2, re.y + re.height / 2)
  await win.mouse.down()
  await win.mouse.move(re.x + re.width / 2 + 100 * k, re.y + re.height / 2, { steps: 5 })
  await win.mouse.up()
  const t2 = (await logo()).visual.transform
  assert.ok(t2.scaleX > t.scaleX + 0.01 && Math.abs(t2.scaleY - t.scaleY) < 1e-6, 'edge drag changes width only')
  log('edge resize ok')

  // ---- Rotate with Shift (15° steps): drag the rotate handle to the right of the centre -> 90°.
  const rh = await win.locator('[data-handle="rotate"]').boundingBox()
  const L = await P((id) => window.__clPreview.editor.getState().project.clips[id].visual.transform, logoId)
  const centre = toScreen(L.x * 1920, L.y * 1080)
  await win.keyboard.down('Shift')
  await win.mouse.move(rh.x + rh.width / 2, rh.y + rh.height / 2)
  await win.mouse.down()
  await win.mouse.move(centre.x + 150, centre.y - 40, { steps: 4 })
  await win.mouse.move(centre.x + 200, centre.y + 2, { steps: 4 })
  await win.mouse.up()
  await win.keyboard.up('Shift')
  near((await logo()).visual.transform.rotation, 90, 1e-6, 'rotation snapped to 90°')
  await win.click('button[aria-label="Reset position, size and rotation"]')
  t = (await logo()).visual.transform
  assert.ok(t.rotation === 0 && t.scaleX === 1 && t.x === 0.5, 'reset transform')
  log('rotate ok')

  // ---- Crop mode: double-click, drag the right edge in by a quarter; left part stays in place.
  await P((id) => window.__clPreview.editor.getState().apply('size', (p) => { Object.assign(p.clips[id].visual.transform, { scaleX: 0.5, scaleY: 0.5 }) }), logoId)
  // Logo box now 960×480 centred: x 480..1440. Yellow is the left half.
  const before = await P(() => window.__clPreview.pixelAt(1000000, 600, 540))
  c = toScreen(960, 540)
  await win.mouse.dblclick(c.x, c.y)
  assert.equal(await win.locator('.canvas-overlay__handle--crop').count(), 8, 'crop handles shown')
  const rc = await win.locator('[data-handle="1,0"]').boundingBox()
  await win.mouse.move(rc.x + rc.width / 2, rc.y + rc.height / 2)
  await win.mouse.down()
  await win.mouse.move(rc.x + rc.width / 2 - 240 * k, rc.y + rc.height / 2, { steps: 5 })
  await win.mouse.up()
  const cl = await logo()
  near(cl.visual.crop.right, 0.25, 0.01, 'cropped a quarter on the right')
  const after = await P(() => window.__clPreview.pixelAt(1000000, 600, 540))
  assert.deepEqual(after.slice(0, 3).map((v) => Math.round(v / 8)), before.slice(0, 3).map((v) => Math.round(v / 8)), 'content left of the cut did not move')
  const cut = await P(() => window.__clPreview.pixelAt(1000000, 1400, 540))
  assert.ok(cut[2] > 80 && cut[0] < 80, `area right of the crop shows the background now: ${cut}`)
  await win.keyboard.press('Enter')
  assert.equal(await win.locator('.canvas-overlay__handle--crop').count(), 0, 'Enter leaves crop mode')
  log('crop ok')

  // ---- Compositing controls in properties.
  await win.selectOption('select[aria-label="Blend mode"]', 'screen')
  await win.selectOption('select[aria-label="Mask shape"]', 'ellipse')
  await win.check('input[aria-label="Remove color (green screen)"]')
  await win.check('input[aria-label="Shadow"]')
  await win.check('input[aria-label="Border"]')
  const v = (await logo()).visual
  assert.equal(v.blendMode, 'screen')
  assert.equal(v.mask.shape, 'ellipse')
  assert.ok(v.chromaKey.enabled && v.shadow.enabled && v.border.enabled, 'chroma/shadow/border toggled')
  await win.click('button[aria-label="Align left"]')
  const lt = await P(() => window.__clPreview.pixelAt(1000000, 2, 540)) // left edge of the canvas now covered by the logo (yellow, screen-blended)
  assert.ok(lt[0] > 150 && lt[1] > 150, `aligned to left edge: ${lt}`)
  log('properties controls ok')

  await win.screenshot({ path: path.join(SP, 'canvas.png') })
  assert.deepEqual(errors, [], 'no renderer errors')
  log('ALL PASSED')
  await app.close()
})().catch((e) => { console.error('FAIL', e.message); process.exit(1) })
