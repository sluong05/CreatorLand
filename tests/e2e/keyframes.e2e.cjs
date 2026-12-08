/**
 * End-to-end test of the keyframe system in the built app: property diamonds,
 * auto-keying of animated values, interpolation changes, the keyframe list,
 * timeline diamonds (drag, delete), animation presets, colour adjustments and
 * volume keys. Every visual check renders through the export render API
 * (pixelAt → FrameRenderer.renderExact) AND reads the live preview canvas, so
 * preview and export are verified to agree.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/keyframes.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-kf-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
// Dark blue 4 s background with a silent-ish tone so the clip has audio; white 200×200 photo.
run(['-f', 'lavfi', '-i', 'color=c=0x102040:s=640x360:r=30:d=4', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-pix_fmt', 'yuv420p', '-shortest', path.join(SP, 'background.mp4')])
run(['-f', 'lavfi', '-i', 'color=c=white:s=200x200', '-frames:v', '1', path.join(SP, 'photo.png')])
const log = (...a) => console.log('STEP', ...a)
const S = (s) => Math.round(s * 1e6)
const isWhite = (px) => px[0] > 200 && px[1] > 200 && px[2] > 200
const isBg = (px) => px[0] < 60 && px[2] < 110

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
  const files = ['background.mp4', 'photo.png'].map((f) => path.join(SP, f))
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, files)
  await win.click('text=Import')
  await win.waitForSelector('.media-card >> nth=1')
  await P(() => window.__clPreview.editor.getState().setPlayhead(0))
  await win.dblclick('.media-card:has-text("background.mp4")')
  await P(() => window.__clPreview.editor.getState().setPlayhead(0))
  await win.dblclick('.media-card:has-text("photo.png")')
  const clipOf = (type) => P((type) => Object.values(window.__clPreview.editor.getState().project.clips).find((c) => c.type === type), type)
  const photoId = (await clipOf('image')).id
  const videoId = (await clipOf('video')).id
  const setPlayhead = (t) => P((t) => window.__clPreview.editor.getState().setPlayhead(t), t)
  const select = (id) => P((id) => window.__clPreview.editor.getState().select([id]), id)
  const exportPx = (t, x, y, proc = 'auto') => P(([t, x, y, proc]) => window.__clPreview.pixelAt(t, x, y, proc), [t, x, y, proc])
  /** Pixel of the live (paused) preview canvas at project coords (x, y). */
  const previewPx = async (t, x, y) => {
    await setPlayhead(t)
    await win.waitForTimeout(350)
    return P(([x, y]) => {
      const c = document.querySelector('[data-testid="preview-canvas"]')
      const s = c.width / window.__clPreview.editor.getState().project.settings.width
      return Array.from(c.getContext('2d').getImageData(Math.floor(x * s), Math.floor(y * s), 1, 1).data)
    }, [x, y])
  }
  const both = async (t, x, y) => [await exportPx(t, x, y), await previewPx(t, x, y)]
  const typeField = async (scope, label, value) => {
    const input = win.locator(`${scope} .num-field:has(.num-field__label:text-is("${label}")) input`).first()
    await input.fill(String(value))
    await input.press('Enter')
  }
  const keys = async (id, p) => ((await P(([id, p]) => window.__clPreview.editor.getState().project.clips[id].keyframes[p], [id, p])) || [])

  // Photo: 200 px tall at "fit" → 1080 px box; make it 20% (216 px square).
  await P((id) => window.__clPreview.editor.getState().apply('setup', (p) => { Object.assign(p.clips[id].visual.transform, { scaleX: 0.2, scaleY: 0.2 }) }), photoId)
  await select(photoId)
  await setPlayhead(0)
  await win.waitForSelector('[data-testid="keyframe-section"]')

  // ---- 1. Position diamond at 0 s, X = 20 %. Move to 2 s and type X = 80 % → auto keyframe.
  const posBtn = 'button[data-kf-paths="visual.transform.x,visual.transform.y"]'
  await typeField('.properties', 'X', 20)
  await win.click(posBtn)
  assert.equal(await win.getAttribute(posBtn, 'aria-pressed'), 'true', 'diamond filled at a key')
  await setPlayhead(S(2))
  await win.waitForTimeout(100)
  assert.equal(await win.getAttribute(posBtn, 'aria-pressed'), 'false', 'diamond outlined between keys')
  await typeField('.properties', 'X', 80)
  const xk = await keys(photoId, 'visual.transform.x')
  assert.deepEqual(xk.map((k) => [k.time, +k.value.toFixed(3)]), [[0, 0.2], [S(2), 0.8]], 'typing an animated value adds a key at the playhead')
  assert.equal((await keys(photoId, 'visual.transform.y')).length, 1, 'position diamond keyed X and Y together')
  log('position keys ok')

  // Linear: at 1 s the photo is centred (x = 960); at 0 s it sits at 20 %.
  for (const [px, pv] of [await both(S(1), 960, 540)]) assert.ok(isWhite(px) && isWhite(pv), `linear midpoint centred (export ${px}, preview ${pv})`)
  let [e0, p0] = await both(0, 384, 540)
  assert.ok(isWhite(e0) && isWhite(p0), `start position (export ${e0}, preview ${p0})`)
  ;[e0, p0] = await both(S(1), 384, 540)
  assert.ok(isBg(e0) && isBg(p0), `moved away from start at 1 s (export ${e0}, preview ${p0})`)
  log('linear interpolation renders in export and preview')

  // ---- 2. Interpolation: hold on the first X key → still at 20 % at 1.9 s; ease-in → behind linear at 1 s.
  const firstX = xk[0].id
  await win.selectOption(`[data-kf-path="visual.transform.x"] [data-kf-id="${firstX}"] select`, 'hold')
  ;[e0, p0] = await both(S(1.9), 384, 540)
  assert.ok(isWhite(e0) && isWhite(p0), `hold keeps the first value (export ${e0}, preview ${p0})`)
  await win.selectOption(`[data-kf-path="visual.transform.x"] [data-kf-id="${firstX}"] select`, 'ease-in')
  const eased = await P((id) => {
    const s = window.__clPreview.editor.getState()
    return s.project.clips[id].keyframes['visual.transform.x'][0].easing
  }, photoId)
  assert.equal(eased, 'ease-in')
  // ease-in at 50 % → 12.5 % of the way: x = 0.2 + 0.6 × 0.125 = 0.275 → 528 px.
  ;[e0, p0] = await both(S(1), 528, 540)
  assert.ok(isWhite(e0) && isWhite(p0), `ease-in lags behind linear (export ${e0}, preview ${p0})`)
  ;[e0] = await both(S(1), 960 + 130, 540)
  assert.ok(isBg(e0), `ease-in: not yet at the centre (${e0})`)
  log('hold and ease-in interpolation ok')

  // ---- 2b. Graph editor: open the curve of the first X key, pick "Snap", then drag a handle (one undo step).
  const curveBtn = `[data-kf-path="visual.transform.x"] .kf-key[data-kf-id="${firstX}"] button[aria-label="Edit the curve to the next keyframe"]`
  await win.click(curveBtn)
  await win.waitForSelector('[data-testid="kf-curve-editor"]')
  await win.click('[data-testid="kf-curve-preset-snap"]')
  let k0 = (await keys(photoId, 'visual.transform.x'))[0]
  assert.equal(k0.easing, 'bezier')
  assert.deepEqual(k0.bezier, [0.9, 0, 0.1, 1])
  assert.equal(await win.locator(`[data-kf-path="visual.transform.x"] .kf-key[data-kf-id="${firstX}"] select`).inputValue(), 'bezier', 'dropdown shows Custom curve')
  // Snap is symmetric: centred at 1 s, still near the start at 0.5 s (x = 0.2 + 0.6 × y(0.25)).
  const bez = (b, x) => {
    const c = (a1, a2, t) => 3 * (1 - t) * (1 - t) * t * a1 + 3 * (1 - t) * t * t * a2 + t * t * t
    let lo = 0, hi = 1, t = x
    for (let i = 0; i < 60; i++) { if (c(b[0], b[2], t) < x) lo = t; else hi = t; t = (lo + hi) / 2 }
    return c(b[1], b[3], t)
  }
  ;[e0, p0] = await both(S(1), 960, 540)
  assert.ok(isWhite(e0) && isWhite(p0), `snap curve centred at the midpoint (export ${e0}, preview ${p0})`)
  const xAt = (b, t) => Math.round((0.2 + 0.6 * bez(b, t / 2)) * 1920)
  ;[e0, p0] = await both(S(0.5), xAt(k0.bezier, 0.5), 540)
  assert.ok(isWhite(e0) && isWhite(p0), `snap curve position at 0.5 s (export ${e0}, preview ${p0})`)
  // Drag the first handle up and left: the photo leaves fast and overshoots.
  const undoDepth = await P(() => window.__clPreview.editor.getState().history?.past?.length ?? null)
  const h0 = await win.locator('[data-testid="kf-curve-handle-0"]').boundingBox()
  const box = await win.locator('.kf-curve__graph').boundingBox()
  await win.mouse.move(h0.x + h0.width / 2, h0.y + h0.height / 2)
  await win.mouse.down()
  for (let i = 1; i <= 6; i++) await win.mouse.move(h0.x + h0.width / 2 - (i / 6) * (h0.x - box.x), h0.y + h0.height / 2 - (i / 6) * (h0.y - box.y - 10))
  await win.mouse.up()
  k0 = (await keys(photoId, 'visual.transform.x'))[0]
  assert.ok(k0.bezier[0] < 0.15 && k0.bezier[1] > 1.2, `handle dragged to an overshoot shape: ${k0.bezier}`)
  ;[e0, p0] = await both(S(0.5), xAt(k0.bezier, 0.5), 540)
  assert.ok(isWhite(e0) && isWhite(p0), `dragged curve: export and preview follow it at 0.5 s (export ${e0}, preview ${p0})`)
  if (undoDepth !== null) assert.equal(await P(() => window.__clPreview.editor.getState().history.past.length), undoDepth + 1, 'one drag = one undo step')
  await P(() => window.__clPreview.editor.getState().undo())
  assert.deepEqual((await keys(photoId, 'visual.transform.x'))[0].bezier, [0.9, 0, 0.1, 1], 'undo restores the preset curve')
  await win.screenshot({ path: path.join(SP, 'curve-editor.png') })
  if (process.env.KF_CURVE_SCREENSHOT) fs.copyFileSync(path.join(SP, 'curve-editor.png'), process.env.KF_CURVE_SCREENSHOT)
  await win.click(curveBtn)
  await win.selectOption(`[data-kf-path="visual.transform.x"] [data-kf-id="${firstX}"] select`, 'ease-in')
  log('graph editor ok')

  // ---- 3. Timeline diamonds: two columns on the selected photo; drag the 2 s one to ~3 s, one undo step.
  const diamonds = win.locator(`.clip[data-clip-id="${photoId}"] .clip__kf`)
  assert.equal(await diamonds.count(), 2, 'two keyframe columns on the timeline clip')
  const pps = await P(() => window.__clPreview.editor.getState().pxPerSecond)
  const undoBefore = await P(() => window.__clPreview.editor.getState().history.past.length)
  const d2 = await diamonds.nth(1).boundingBox()
  await win.mouse.move(d2.x + d2.width / 2, d2.y + d2.height / 2)
  await win.mouse.down()
  await win.mouse.move(d2.x + d2.width / 2 + pps * 0.5, d2.y + d2.height / 2, { steps: 4 })
  await win.mouse.move(d2.x + d2.width / 2 + pps * 1, d2.y + d2.height / 2, { steps: 4 })
  await win.mouse.up()
  const moved = await keys(photoId, 'visual.transform.x')
  assert.ok(Math.abs(moved[1].time - S(3)) <= S(0.1), `dragged key to ~3 s: ${moved[1].time}`)
  assert.equal(await P(() => window.__clPreview.editor.getState().history.past.length), undoBefore + 1, 'one undo step per diamond drag')
  assert.equal(await win.locator('.kf-key.is-selected').count(), 1, 'dragged key highlighted in the properties list')
  // Delete key removes the selected timeline keyframes (not the clip).
  await win.keyboard.press('Delete')
  await win.waitForTimeout(100)
  assert.equal((await keys(photoId, 'visual.transform.x')).length, 1, 'Delete removed the selected keyframes')
  assert.ok(await P((id) => !!window.__clPreview.editor.getState().project.clips[id], photoId), 'clip itself kept')
  await P(() => window.__clPreview.editor.getState().undo())
  assert.equal((await keys(photoId, 'visual.transform.x')).length, 2, 'undo restores them')
  // Context menu: interpolation for a column.
  await diamonds.nth(0).click({ button: 'right' })
  await win.click('.context-menu__item:has-text("Interpolation: Ease in-out")')
  assert.equal((await keys(photoId, 'visual.transform.y'))[0].easing, 'ease-in-out', 'context menu sets interpolation for the whole column')
  assert.equal((await keys(photoId, 'visual.transform.x'))[0].easing, 'ease-in-out')
  log('timeline diamonds ok')

  // ---- 4. Removing the animation: clear X/Y keeps the value at the playhead.
  await setPlayhead(0)
  await win.click('[data-kf-path="visual.transform.x"] button[aria-label="Remove all Position X keyframes"]')
  await win.click('[data-kf-path="visual.transform.y"] button[aria-label="Remove all Position Y keyframes"]')
  const tr = (await clipOf('image')).visual.transform
  assert.ok(Math.abs(tr.x - 0.2) < 1e-6, `static value = value at playhead (${tr.x})`)
  assert.equal(Object.keys((await clipOf('image')).keyframes).length, 0, 'no keys left')
  await P((id) => window.__clPreview.editor.getState().apply('centre', (p) => { p.clips[id].visual.transform.x = 0.5 }), photoId)
  log('clear keeps value ok')

  // ---- 5. Presets: Fade in (keyframes, 1 s) → transparent at 0, opaque at 1 s; Ken Burns grows the photo.
  await typeField('[data-testid="animation-section"]', 'In/Out', 1)
  await win.selectOption('select[aria-label="Apply keyframe preset"]', 'fade-in')
  const op = await keys(photoId, 'visual.opacity')
  assert.deepEqual(op.map((k) => [k.time, k.value]), [[0, 0], [S(1), 1]], 'fade-in preset wrote keys')
  ;[e0, p0] = await both(0, 960, 540)
  assert.ok(isBg(e0) && isBg(p0), `fade-in starts transparent (export ${e0}, preview ${p0})`)
  ;[e0, p0] = await both(S(1.2), 960, 540)
  assert.ok(isWhite(e0) && isWhite(p0), `fade-in ends opaque (export ${e0}, preview ${p0})`)
  await win.selectOption('select[aria-label="Apply keyframe preset"]', 'ken-burns-in')
  const sx = await keys(photoId, 'visual.transform.scaleX')
  assert.ok(sx.length === 2 && sx[1].value > sx[0].value, 'Ken Burns push-in scales up over the clip')
  // End: scale 0.2 × 1.3 → 281 px box centred at (0.47, 0.48) = (902, 518), top edge y 378.
  // At 1.2 s (ease-in-out, ~5 % in): ~230 px box centred near (959, 539), top edge y ≈ 424.
  const dur = (await clipOf('image')).duration
  ;[e0] = await both(dur - 1000, 902, 395)
  assert.ok(isWhite(e0), `grown at the end (${e0})`)
  ;[e0] = await both(S(1.2), 902, 395)
  assert.ok(isBg(e0), `smaller early on (${e0})`)
  // In/Out procedural preset (non-keyframe) via the dropdown.
  await win.selectOption('select[aria-label="Out animation"]', 'fade')
  assert.equal((await clipOf('image')).visual.animationOut.preset, 'fade')
  log('presets ok')

  // ---- 6. Colour adjustments: keyframed brightness on the background video, GPU and CPU paths agree.
  await select(videoId)
  await setPlayhead(0)
  await win.waitForSelector('[data-testid="adjust-section"]')
  await typeField('[data-testid="adjust-section"]', 'Brightness', -50)
  await win.click('button[data-kf-paths="visual.adjustments.brightness"]')
  await setPlayhead(S(3))
  await win.waitForTimeout(100)
  await typeField('[data-testid="adjust-section"]', 'Brightness', 50)
  assert.equal((await keys(videoId, 'visual.adjustments.brightness')).length, 2, 'brightness keyframes')
  const dark = await exportPx(S(0.1), 100, 100)
  const bright = await exportPx(S(2.9), 100, 100)
  assert.ok(bright[0] + bright[1] + bright[2] > dark[0] + dark[1] + dark[2] + 120, `brightness animates: ${dark} → ${bright}`)
  const gpu = await exportPx(S(1.5), 100, 100, 'auto')
  const cpu = await exportPx(S(1.5), 100, 100, 'cpu')
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(gpu[i] - cpu[i]) <= 6, `GPU and CPU agree on keyframed adjustment: ${gpu} vs ${cpu}`)
  const live = await previewPx(S(1.5), 100, 100)
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(live[i] - gpu[i]) <= 10, `preview matches export: ${live} vs ${gpu}`)
  log('colour adjustment keys ok', dark, bright)

  // ---- 7. Volume keyframes on the video's audio: offline mix follows them.
  await setPlayhead(S(1))
  await win.click('button[data-kf-paths="audio.volume"]')
  await setPlayhead(S(3))
  await win.waitForTimeout(100)
  await typeField('.properties', 'Volume', -60) // the audio panel shows volume in dB; -60 dB (its minimum) = silent
  const vol = await keys(videoId, 'audio.volume')
  assert.deepEqual(vol.map((k) => [k.time, k.value]), [[S(1), 1], [S(3), 0]], 'volume keys')
  const loud = await P(() => window.__clPreview.mixRms(200000, 900000))
  const quiet = await P(() => window.__clPreview.mixRms(3100000, 3800000))
  assert.ok(loud[0] > 0.05 && quiet[0] < loud[0] * 0.05, `volume keyframes shape the mix: ${loud} → ${quiet}`)
  log('volume keys ok')

  await select(photoId)
  await setPlayhead(S(1.5))
  await P(() => { document.querySelector('.properties__body').scrollTop = 0 })
  await win.waitForTimeout(300)
  await win.screenshot({ path: path.join(SP, 'keyframes.png') })
  if (process.env.KF_SCREENSHOT) fs.copyFileSync(path.join(SP, 'keyframes.png'), process.env.KF_SCREENSHOT)
  assert.deepEqual(errors, [], 'no renderer errors')
  log('ALL PASSED')
  await app.close()
})().catch((e) => { console.error('FAIL', e.stack || e.message); process.exit(1) })
