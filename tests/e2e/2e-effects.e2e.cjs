/**
 * End-to-end test of batch 2e (effects, colour tools, transitions, layouts) in
 * the built app:
 *  - FX-004/FX-022: an effect clicked with no clip under the playhead becomes a
 *    timeline segment; "Main track only" keeps a title above it untouched.
 *  - CO-004/CO-025: clarity + brilliance + filter-first order, GPU = CPU;
 *    adjust intensity (mix) 0 = no adjust.
 *  - CO-023: white-balance eyedropper neutralises a warm grey.
 *  - CO-014: scopes on a pure red frame (parade, vectorscope).
 *  - CO-018: before/after split compare in the player, no undo step.
 *  - TR-012: hovering a transition card loops it in the player, leaving restores.
 *  - FX-012/VE-038: split-screen 2×2 layout of the selected clips, GPU = CPU.
 *  - TR-024: one animation applied to several clips in one undo step.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/2e-effects.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-2e-e2e-'))
const ff = require('ffmpeg-static')
const W = 640
const H = 360
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
run(['-f', 'lavfi', '-i', `smptebars=s=${W}x${H}:r=30:d=3`, '-vf', 'scale=out_color_matrix=bt709:out_range=tv', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', path.join(SP, 'bars.mp4')])
run(['-f', 'lavfi', '-i', `color=c=0x968C80:s=${W}x${H}`, '-frames:v', '1', path.join(SP, 'warm.png')])
run(['-f', 'lavfi', '-i', `color=c=0xff0000:s=${W}x${H}`, '-frames:v', '1', path.join(SP, 'red.png')])

const log = (...a) => console.log('STEP', ...a)
const S = (s) => Math.round(s * 1e6)
const chromaOf = (px) => Math.abs(px[0] - px[1]) + Math.abs(px[1] - px[2])

;(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', `--user-data-dir=${path.join(SP, 'userData')}`, '.'],
    env: { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: path.join(SP, 'home'), XDG_CONFIG_HOME: path.join(SP, 'config') }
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
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, ['bars.mp4', 'warm.png', 'red.png'].map((f) => path.join(SP, f)))
  await win.click('text=Import')
  await win.waitForSelector('.media-card >> nth=2')
  const setPlayhead = (t) => P((t) => window.__clPreview.editor.getState().setPlayhead(t), t)
  const state = () => P(() => { const s = window.__clPreview.editor.getState(); return { clips: Object.values(s.project.clips), tracks: s.project.tracks, sel: s.selection.clipIds, transitions: Object.values(s.project.transitions), playhead: s.playhead } })
  const clip = (id) => P((id) => window.__clPreview.editor.getState().project.clips[id], id)
  const select = (ids) => P((ids) => window.__clPreview.editor.getState().select(ids), ids)
  const historyLen = () => P(() => window.__clPreview.editor.getState().history.past.length)
  const undo = () => P(() => window.__clPreview.editor.getState().undo())
  const editClip = (id, fn) => P(([id, src]) => window.__clPreview.editor.getState().apply('test', (p) => { (0, eval)(src)(p.clips[id]) }), [id, fn.toString()])
  const snap = (name, t, proc = 'auto') => P(([n, t, proc]) => window.__clPreview.snapshot(n, t, proc), [name, t, proc])
  const diff = (a, b) => P(([a, b]) => window.__clPreview.diffSnapshots(a, b), [a, b])
  const pixelAt = (t, x, y) => P(([t, x, y]) => window.__clPreview.pixelAt(t, x, y), [t, x, y])
  const parity = async (label, t) => {
    const kind = await snap(`${label}-gpu`, t, 'auto')
    await snap(`${label}-cpu`, t, 'cpu')
    const par = await diff(`${label}-gpu`, `${label}-cpu`)
    assert.equal(kind, 'gpu', `${label}: WebGL2 path active so both pixel paths are compared`)
    assert.ok(par.mean <= 1.5 && par.p99 <= 16, `${label}: GPU vs CPU agree ${JSON.stringify(par)}`)
    return par
  }

  // Main track: bars (0–3 s), warm grey photo, red photo, back to back.
  await setPlayhead(0)
  await win.dblclick('.media-card:has-text("bars.mp4")')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).length === 1)
  await setPlayhead(S(3))
  await win.dblclick('.media-card:has-text("warm.png")')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).length === 2)
  let st = await state()
  const bars = st.clips.find((c) => c.type === 'video').id
  const warm = st.clips.find((c) => c.type === 'image').id
  const warmEnd = (await clip(warm)).start + (await clip(warm)).duration
  await setPlayhead(warmEnd)
  await win.dblclick('.media-card:has-text("red.png")')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).length === 3)
  st = await state()
  const red = st.clips.find((c) => c.type === 'image' && c.id !== warm).id
  const R = await clip(red)
  assert.equal((await clip(warm)).trackId, (await clip(bars)).trackId, 'one main track')
  assert.equal(R.start, warmEnd, 'red follows warm (a cut for the transition step)')
  const end = R.start + R.duration
  log('timeline', JSON.stringify(st.clips.map((c) => [c.name, c.start, c.duration])))

  // A red title above everything (on a text track).
  await setPlayhead(0)
  await win.click('.library__tab:has-text("Text")')
  await win.click('.preset-card:has-text("Title")')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'text'))
  const title = (await state()).clips.find((c) => c.type === 'text').id
  await editClip(title, (c) => { c.start = 0; c.duration = 3000000; c.text.content = 'TOP'; c.text.color = '#ff0000'; c.visual.transform.x = 0.5; c.visual.transform.y = 0.88 })
  await select([])
  const render = async (t) => Buffer.from((await P((t) => window.__clExport.renderFrame(t, 1), t)).rgba, 'base64')
  /** Strongly red pixels in the bottom band (the title). */
  const titleRed = async (t) => {
    const buf = await render(t)
    let n = 0
    for (let y = Math.round(H * 0.8); y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; if (buf[i] > 180 && buf[i + 1] < 80 && buf[i + 2] < 80) n++ }
    return n
  }
  const baseRed = await titleRed(S(1.5))
  assert.ok(baseRed > 40, `title visible (${baseRed})`)

  // ---- FX-004 / FX-022: click an effect with nothing under the playhead → a segment there.
  await win.click('.library__tab:has-text("Effects")')
  await win.waitForSelector('[data-testid="effect-invert"]')
  await setPlayhead(end + S(1))
  await select([])
  let h0 = await historyLen()
  await win.click('[data-testid="effect-invert"]')
  st = await state()
  const seg = st.clips.find((c) => c.type === 'adjustment')
  assert.ok(seg, 'effect segment created')
  assert.equal(seg.start, end + S(1))
  assert.equal(seg.duration, S(2), '2 s segment')
  assert.deepEqual(seg.visual.effects.map((e) => e.type), ['invert'])
  assert.equal(seg.applyTo, 'below')
  assert.equal((await historyLen()) - h0, 1, 'one undo step')
  // Move it over the bars and check both "apply to" modes.
  await editClip(seg.id, (c) => { c.start = 0; c.duration = 3000000 })
  // Its track to the top (above the title track), as a user can by reordering tracks.
  await P((tid) => window.__clPreview.editor.getState().apply('reorder', (p) => { const i = p.tracks.findIndex((t) => t.id === tid); p.tracks.unshift(...p.tracks.splice(i, 1)) }), seg.trackId)
  await select([seg.id])
  await win.waitForSelector('[data-testid="adjustment-apply-to"]')
  const barsPx = await pixelAt(S(1.5), 80, 60)
  const invRed = await titleRed(S(1.5))
  assert.ok(invRed < baseRed * 0.2, `'All layers below' inverts the title too (${invRed} vs ${baseRed})`)
  await win.selectOption('[data-testid="adjustment-apply-to"]', 'main')
  assert.equal((await clip(seg.id)).applyTo, 'main')
  const mainRed = await titleRed(S(1.5))
  assert.ok(Math.abs(mainRed - baseRed) <= baseRed * 0.05, `'Main track only' leaves the title (${mainRed} vs ${baseRed})`)
  const barsInv = await pixelAt(S(1.5), 80, 60)
  await editClip(seg.id, (c) => { c.enabled = false })
  const barsOrig = await pixelAt(S(1.5), 80, 60)
  await editClip(seg.id, (c) => { c.enabled = true })
  for (let k = 0; k < 3; k++) assert.ok(Math.abs(barsInv[k] - (255 - barsOrig[k])) <= 6, `main track still inverted ${barsInv} vs ${barsOrig} (${barsPx})`)
  await parity('segment-main', S(1.5))
  // Clean up: delete the segment.
  await P((id) => window.__clPreview.editor.getState().apply('rm', (p) => { delete p.clips[id] }), seg.id)
  log('FX-004/FX-022 effect segment + apply-to main', invRed, mainRed, baseRed)

  // ---- CO-004 / CO-025: clarity + brilliance + filter-first, adjust mix.
  await snap('bars-base', S(1.5))
  await select([bars])
  await win.waitForSelector('[data-testid="adjust-section"]')
  await editClip(bars, (c) => { c.visual.adjustments.clarity = 0.8; c.visual.adjustments.brilliance = 0.7 })
  await parity('clarity', S(1.5))
  assert.ok((await diff('clarity-gpu', 'bars-base')).mean > 0.5, 'clarity + brilliance change the picture')
  await win.click('.library__tab:has-text("Filters")')
  await win.click('[data-testid="filter-teal-orange"]')
  assert.ok((await clip(bars)).visual.filter, 'filter set')
  await editClip(bars, (c) => { c.visual.adjustments.saturation = -0.6; c.visual.adjustments.contrast = 0.5 })
  await snap('adjust-first', S(1.5))
  await win.selectOption('[data-testid="look-order"]', 'filter-first')
  assert.equal((await clip(bars)).visual.lookOrder, 'filter-first')
  await parity('filter-first', S(1.5))
  assert.ok((await diff('filter-first-gpu', 'adjust-first')).mean > 0.3, `order matters ${JSON.stringify(await diff('filter-first-gpu', 'adjust-first'))}`)
  // Adjust intensity 0 = the adjustments are off.
  const mixInput = '[data-testid="adjust-mix"] input'
  await win.fill(mixInput, '0')
  await win.press(mixInput, 'Enter')
  assert.equal((await clip(bars)).visual.adjustMix, 0)
  await snap('mix0', S(1.5))
  await editClip(bars, (c) => { for (const k of Object.keys(c.visual.adjustments)) c.visual.adjustments[k] = 0; c.visual.adjustMix = 1 })
  await snap('noadj', S(1.5))
  const m0 = await diff('mix0', 'noadj')
  assert.ok(m0.max <= 2, `mix 0 equals no adjustments ${JSON.stringify(m0)}`)
  await win.fill(mixInput, '50')
  await win.press(mixInput, 'Enter')
  assert.equal((await clip(bars)).visual.adjustMix, 0.5)
  await editClip(bars, (c) => { c.visual.filter = null; c.visual.lookOrder = 'adjust-first'; c.visual.adjustMix = 1 })
  log('CO-004 clarity/brilliance, CO-025 order + mix: GPU = CPU')

  // ---- CO-023: white balance eyedropper on the warm grey photo.
  const tWarm = (await clip(warm)).start + S(0.5)
  await setPlayhead(tWarm)
  await select([warm])
  await win.waitForSelector('[data-testid="wb-pick"]')
  const before = await pixelAt(tWarm, W / 2, H / 2)
  assert.ok(before[0] - before[2] > 12, `photo is warm ${before}`)
  await win.click('[data-testid="wb-pick"]')
  await win.waitForSelector('[data-testid="key-picker-layer"]')
  h0 = await historyLen()
  await win.click('[data-testid="key-picker-layer"]', { position: await win.$eval('[data-testid="key-picker-layer"]', (e) => { const b = e.getBoundingClientRect(); return { x: b.width / 2, y: b.height / 2 } }) })
  await win.waitForFunction((id) => window.__clPreview.editor.getState().project.clips[id].visual.adjustments.temperature !== 0, warm)
  assert.equal((await historyLen()) - h0, 1, 'white balance is one undo step')
  const wa = (await clip(warm)).visual.adjustments
  const after = await pixelAt(tWarm, W / 2, H / 2)
  assert.ok(Math.abs(after[0] - after[2]) <= 8 && Math.abs(after[1] - (after[0] + after[2]) / 2) <= 8, `neutral after the pick ${after} (T ${wa.temperature.toFixed(3)}, tint ${wa.tint.toFixed(3)})`)
  await parity('wb', tWarm)
  log('CO-023 white balance', before, '→', after)

  // ---- TR-024: one animation on several clips, one undo step.
  await select([bars, warm, red])
  await win.waitForSelector('[data-testid="multi-animationIn"]')
  h0 = await historyLen()
  await win.selectOption('[data-testid="multi-animationIn"]', 'fade')
  for (const id of [bars, warm, red]) assert.equal((await clip(id)).visual.animationIn.preset, 'fade', 'fade on every selected clip')
  assert.equal((await historyLen()) - h0, 1, 'one undo step')
  await undo()
  for (const id of [bars, warm, red]) assert.equal((await clip(id)).visual.animationIn, null)
  log('TR-024 batch animation')

  // ---- CO-014: scopes on a pure red frame.
  await select([])
  const tRed = R.start + S(1)
  await setPlayhead(tRed)
  await win.check('[data-testid="toggle-scopes"]')
  await win.waitForSelector('[data-testid="scopes-panel"] [data-testid="scopes-canvas"]')
  for (const m of await win.$$eval('[data-testid="scopes-mode"] option', (os) => os.map((o) => o.value))) {
    await win.selectOption('[data-testid="scopes-mode"]', m)
    await win.waitForTimeout(250)
  }
  await win.waitForTimeout(400)
  const sc = await P(() => window.__clPreview.scopes())
  assert.ok(sc, 'scopes measured')
  assert.ok(sc.paradeMean[0] > 245 && sc.paradeMean[1] < 10 && sc.paradeMean[2] < 10, `parade of red ${JSON.stringify(sc.paradeMean)}`)
  assert.deepEqual(sc.vectorPeak, sc.redTarget, 'vectorscope peak on the red target')
  await win.uncheck('[data-testid="toggle-scopes"]')
  assert.equal(await win.$('[data-testid="scopes-panel"]'), null)
  log('CO-014 scopes', JSON.stringify(sc))

  // ---- CO-018: before/after compare (bars greyed by Adjust; left half shows the original).
  await editClip(bars, (c) => { c.visual.adjustments.saturation = -1 })
  await setPlayhead(S(1.5))
  await win.waitForTimeout(500)
  const cw = await P(() => document.querySelector('[data-testid="preview-canvas"]').width)
  const ch = await P(() => document.querySelector('[data-testid="preview-canvas"]').height)
  const live = (fx, fy) => P(([x, y]) => window.__clPreview.livePixel(x, y), [Math.round(fx * cw), Math.round(fy * ch)])
  const offL = await live(0.2, 0.3)
  const offR = await live(0.8, 0.3)
  assert.ok(chromaOf(offL) < 12 && chromaOf(offR) < 12, `graded = grey ${offL} ${offR}`)
  h0 = await historyLen()
  await win.check('[data-testid="toggle-compare"]')
  await win.waitForSelector('[data-testid="compare-divider"]')
  await win.waitForTimeout(600)
  const onL = await live(0.2, 0.3)
  const onR = await live(0.8, 0.3)
  assert.ok(chromaOf(onL) > 60, `left of the divider shows the original colours ${onL}`)
  assert.ok(chromaOf(onR) < 12, `right of the divider stays graded ${onR}`)
  assert.equal(await historyLen(), h0, 'compare adds no undo step')
  await win.uncheck('[data-testid="toggle-compare"]')
  await win.waitForTimeout(500)
  assert.ok(chromaOf(await live(0.2, 0.3)) < 12, 'compare off restores the graded view')
  await editClip(bars, (c) => { c.visual.adjustments.saturation = 0 })
  log('CO-018 compare', onL, onR)

  // ---- TR-012: hover a transition card → it loops in the player at the cut; leaving restores.
  await select([])
  await setPlayhead(warmEnd)
  await win.click('.library__tab:has-text("Transitions")')
  await win.waitForSelector('[data-testid="transition-cube"]')
  await win.mouse.move(5, 5)
  await win.waitForTimeout(500)
  const restPx = await live(0.5, 0.5)
  h0 = await historyLen()
  await win.hover('[data-testid="transition-cube"]')
  const seen = new Set()
  for (let k = 0; k < 20; k++) {
    await win.waitForTimeout(120)
    seen.add((await live(0.5, 0.5)).slice(0, 3).map((v) => v >> 4).join(','))
  }
  assert.ok(seen.size >= 3, `the transition animates in the player (${[...seen].join(' | ')})`)
  st = await state()
  assert.equal(st.transitions.length, 0, 'hover adds no transition')
  assert.equal(st.playhead, warmEnd, 'playhead unchanged')
  assert.equal(await historyLen(), h0, 'no undo step')
  await win.mouse.move(5, 5)
  await win.waitForTimeout(600)
  assert.deepEqual(await live(0.5, 0.5), restPx, 'leaving restores the frame exactly')
  log('TR-012 hover preview', seen.size, 'distinct frames')

  // ---- FX-012 / VE-038: 2×2 split screen of bars, warm and red.
  await select([bars, warm, red])
  await win.click('.library__tab:has-text("Effects")')
  h0 = await historyLen()
  await win.click('[data-testid="layout-4-grid"]')
  assert.equal((await historyLen()) - h0, 1, 'layout is one undo step')
  st = await state()
  const placed = [bars, warm, red].map((id) => st.clips.find((c) => c.id === id))
  assert.deepEqual([...new Set(placed.map((c) => c.start))], [0], 'all start together')
  assert.equal(new Set(placed.map((c) => c.trackId)).size, 3, 'each on its own track')
  const tL = S(1)
  const q = async (fx, fy) => pixelAt(tL, Math.round(fx * W), Math.round(fy * H))
  const tl = await q(0.25, 0.15)
  const tr = await q(0.75, 0.25)
  const bl = await q(0.25, 0.75)
  const br = await q(0.75, 0.75)
  assert.ok(chromaOf(tl) > 60, `top-left: bars ${tl}`)
  assert.ok(Math.abs(tr[0] - tr[2]) <= 10 && tr[0] > 100, `top-right: the (white-balanced) grey photo ${tr}`)
  assert.ok(bl[0] > 230 && bl[1] < 30 && bl[2] < 30, `bottom-left: red ${bl}`)
  assert.ok(br[0] + br[1] + br[2] < 30, `bottom-right: empty ${br}`)
  // No letterbox: the panel edges are picture right up to the quadrant border.
  const edge = await q(0.49, 0.6)
  assert.ok(edge[0] > 230 && edge[1] < 30, `red panel reaches its edge ${edge}`)
  await parity('layout', tL)
  await undo()
  assert.equal((await clip(red)).start, R.start, 'undo restores the timeline')
  log('FX-012/VE-038 2×2 layout', tl, tr, bl, br)

  await win.screenshot({ path: path.join(SP, '2e-effects.png') })
  const real = errors.filter((e) => !/Autofill|DevTools/.test(e))
  assert.deepEqual(real, [], 'no renderer errors')
  await app.close()
  console.log('2E-EFFECTS E2E PASSED', SP)
})().catch((e) => {
  console.error('2E-EFFECTS E2E FAILED', e)
  process.exit(1)
})
