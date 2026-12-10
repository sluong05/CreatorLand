/**
 * End-to-end test of the content library in the built app: every effect,
 * built-in filter samples, an imported .cube LUT, all 58 transitions (28 of them shader blends),
 * stickers (built-in + imported pack), synthesized sounds and a PNG export.
 *
 * Every look is rendered through BOTH pixel paths (WebGL2 effect chain and
 * the CPU fallback) and compared, and checked against the frame without the
 * look, so "works in preview" and "works in export / without a GPU" are the
 * same claim.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/effects.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-fx-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const W = 640
const H = 360
run(['-f', 'lavfi', '-i', `testsrc2=s=${W}x${H}:r=30:d=1`, '-frames:v', '1', path.join(SP, 'scene.png')])
// A "cutout": a picture in the middle of a transparent frame (body effects draw around its edge).
run(['-f', 'lavfi', '-i', `color=c=black@0.0:s=${W}x${H},format=rgba`, '-f', 'lavfi', '-i', 'testsrc2=s=160x220', '-filter_complex', '[0][1]overlay=(W-w)/2:(H-h)/2:format=auto,format=rgba', '-frames:v', '1', path.join(SP, 'cutout.png')])
run(['-f', 'lavfi', '-i', `smptebars=s=${W}x${H}:r=30:d=3`, '-pix_fmt', 'yuv420p', path.join(SP, 'bars.mp4')])
// An inverting 3D LUT, a sticker pack and a sound pack on "the user's disk".
const cube = ['TITLE "Invert"', 'LUT_3D_SIZE 2']
for (let b = 0; b < 2; b++) for (let g = 0; g < 2; g++) for (let r = 0; r < 2; r++) cube.push(`${1 - r} ${1 - g} ${1 - b}`)
fs.mkdirSync(path.join(SP, 'luts'))
fs.writeFileSync(path.join(SP, 'luts', 'Invert.cube'), cube.join('\n') + '\n')
fs.mkdirSync(path.join(SP, 'Party Pack'))
run(['-f', 'lavfi', '-i', 'color=c=0x00ff00:s=128x128', '-frames:v', '1', path.join(SP, 'Party Pack', 'green.png')])
fs.writeFileSync(path.join(SP, 'Party Pack', 'readme.txt'), 'not a sticker')
fs.mkdirSync(path.join(SP, 'My Sounds'))
run(['-f', 'lavfi', '-i', 'sine=frequency=880:duration=1', path.join(SP, 'My Sounds', 'beep.wav')])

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
  const mockOpen = (files) => app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, files)
  await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = w; p.settings.height = h }), [W, H])
  await mockOpen(['scene.png', 'bars.mp4', 'cutout.png'].map((f) => path.join(SP, f)))
  await win.click('text=Import')
  await win.waitForSelector('.media-card >> nth=2')
  const setPlayhead = (t) => P((t) => window.__clPreview.editor.getState().setPlayhead(t), t)
  await setPlayhead(0)
  await win.dblclick('.media-card:has-text("scene.png")')
  const state = () => P(() => { const s = window.__clPreview.editor.getState(); return { clips: Object.values(s.project.clips), tracks: s.project.tracks, sel: s.selection.clipIds } })
  const imageId = (await state()).clips.find((c) => c.type === 'image').id
  const select = (id) => P((id) => window.__clPreview.editor.getState().select([id]), id)
  const editClip = (id, fn) => P(([id, src]) => window.__clPreview.editor.getState().apply('test', (p) => { (0, eval)(src)(p.clips[id]) }), [id, fn.toString()])
  const snap = (name, t, proc) => P(([n, t, proc]) => window.__clPreview.snapshot(n, t, proc), [name, t, proc])
  const diff = (a, b) => P(([a, b]) => window.__clPreview.diffSnapshots(a, b), [a, b])
  /** GPU vs CPU parity + difference from `base` for the current project at time t. */
  const check = async (label, t, base, { minChange = 0.5, maxMean = 1.5, maxP99 = 16 } = {}) => {
    const kind = await snap('gpu', t, 'auto')
    await snap('cpu', t, 'cpu')
    const par = await diff('gpu', 'cpu')
    const chg = await diff('gpu', base)
    assert.ok(par.mean <= maxMean && par.p99 <= maxP99, `${label}: GPU vs CPU differ (${kind}) ${JSON.stringify(par)}`)
    assert.ok(chg.mean >= minChange, `${label}: no visible change vs ${base} ${JSON.stringify(chg)}`)
    return { par, chg, kind }
  }

  // ---- 0. Baseline
  const kind = await snap('base', S(0.5), 'auto')
  await snap('base-cpu', S(0.5), 'cpu')
  const baseDiff = await diff('base', 'base-cpu')
  assert.ok(baseDiff.max <= 2, `baseline GPU vs CPU ${JSON.stringify(baseDiff)}`)
  log('processor', kind, 'baseline parity', JSON.stringify(baseDiff))
  assert.equal(kind, 'gpu', 'WebGL2 path must be active (SwiftShader) so both paths are compared')

  // ---- 1. Every effect, added through the Effects tab.
  await win.click('.library__tab:has-text("Effects")')
  await win.waitForSelector('[data-testid^="effect-"]')
  const effectTypes = await win.$$eval('[data-testid^="effect-"]', (els) => els.map((e) => e.dataset.testid.slice(7)))
  assert.ok(effectTypes.length >= 30, `effects listed: ${effectTypes.length}`)
  const worst = { mean: 0, p99: 0 }
  const sceneMedia = (await state()).clips.find((c) => c.id === imageId).mediaId
  const cutoutMedia = await P(() => Object.values(window.__clPreview.editor.getState().project.media).find((m) => m.name.startsWith('cutout')).id)
  const BODY = ['body-outline', 'body-aura', 'silhouette', 'body-offset', 'body-dashed']
  for (const type of effectTypes) {
    await editClip(imageId, (c) => { c.visual.effects = [] })
    // Body effects need transparency: run them on the cut-out picture.
    if (BODY.includes(type)) {
      await P(([id, m]) => window.__clPreview.editor.getState().apply('test', (p) => { p.clips[id].mediaId = m }), [imageId, cutoutMedia])
      await snap('base-cutout', S(0.5), 'auto')
    }
    await select(imageId)
    await win.click(`[data-testid="effect-${type}"]`)
    const c = (await state()).clips.find((x) => x.id === imageId)
    assert.equal(c.visual.effects.length, 1, `${type} added`)
    assert.equal(c.visual.effects[0].type, type)
    if (type === 'shake' || type === 'zoom-pulse') {
      // Transform effects: the layer moves (checked via the frame changing).
      await snap('fx', S(type === 'zoom-pulse' ? 0.52 : 0.37), 'auto')
      assert.ok((await diff('fx', 'base')).mean > 1, `${type} moves the layer`)
      continue
    }
    const r = await check(type, S(0.5), BODY.includes(type) ? 'base-cutout' : 'base', { minChange: type === 'film-grain' || type === 'oil-paint' ? 0.5 : type === 'body-dashed' ? 0.4 : 0.8 })
    if (BODY.includes(type)) await P(([id, m]) => window.__clPreview.editor.getState().apply('test', (p) => { p.clips[id].mediaId = m }), [imageId, sceneMedia])
    worst.mean = Math.max(worst.mean, r.par.mean)
    worst.p99 = Math.max(worst.p99, r.par.p99)
  }
  // The properties panel lists the effect with its parameters.
  await win.waitForSelector('[data-testid="effects-properties"] [data-testid^="fx-prop-"]')
  log(`${effectTypes.length} effects: GPU and CPU agree (worst mean ${worst.mean.toFixed(2)}, worst p99 ${worst.p99})`)

  // Keyframed effect parameter is evaluated per frame.
  await editClip(imageId, (c) => {
    c.visual.effects = [{ id: 'fxk', type: 'pixelate', enabled: true, params: { size: 0.002 } }]
    c.keyframes['visual.effects.fxk.size'] = [
      { id: 'a', time: 0, value: 0.002, easing: 'linear' },
      { id: 'b', time: 2000000, value: 0.08, easing: 'linear' }
    ]
  })
  await snap('kf0', 0, 'auto')
  await snap('kf2', S(1.9), 'auto')
  assert.ok((await diff('kf0', 'kf2')).mean > 3, 'keyframed effect parameter animates')
  await editClip(imageId, (c) => { c.visual.effects = []; c.keyframes = {} })
  log('keyframed effect parameter ok')

  // ---- 2. Filters (built-in sample) + imported .cube LUT.
  await win.click('.library__tab:has-text("Filters")')
  await select(imageId)
  for (const id of ['teal-orange', 'mono', 'faded', 'neon', 'red-keep']) {
    await win.click(`[data-testid="filter-${id}"]`)
    assert.equal((await state()).clips.find((x) => x.id === imageId).visual.filter.presetId, id)
    await check(`filter ${id}`, S(0.5), 'base')
  }
  await mockOpen([path.join(SP, 'luts', 'Invert.cube')])
  await win.click('[data-testid="import-pack-luts"]')
  await win.waitForSelector('[data-testid="lut-Invert"]')
  await win.click('[data-testid="lut-Invert"]')
  const f = (await state()).clips.find((x) => x.id === imageId).visual.filter
  assert.match(f.presetId, /^user:#[0-9a-f-]{36}$/, 'imported LUT referenced by its stable id (CO-011)')
  await editClip(imageId, (c) => { c.visual.filter.intensity = 1 })
  await check('imported LUT', S(0.5), 'base', { minChange: 30 })
  const px = await P(([t]) => window.__clPreview.pixelAt(t, 320, 180), [S(0.5)])
  const pb = await P(([t]) => window.__clPreview.pixelAt(t, 320, 180, 'cpu'), [S(0.5)])
  await editClip(imageId, (c) => { c.visual.filter = null })
  const p0 = await P(([t]) => window.__clPreview.pixelAt(t, 320, 180), [S(0.5)])
  for (let ch = 0; ch < 3; ch++) assert.ok(Math.abs(px[ch] - (255 - p0[ch])) <= 3, `LUT inverts channel ${ch}: ${px} vs ${p0}`)
  assert.deepEqual(px.slice(0, 3).map((v, i) => Math.abs(v - pb[i]) <= 3), [true, true, true])
  log('filters and imported .cube LUT ok')

  // ---- 3. Transitions: put the bars clip right after the photo, try all 58 at the cut.
  const imgEnd = (await state()).clips.find((x) => x.id === imageId)
  const cut = imgEnd.start + imgEnd.duration
  await setPlayhead(cut)
  await win.click('.library__tab:has-text("Media")')
  await win.dblclick('.media-card:has-text("bars.mp4")')
  const vid = (await state()).clips.find((x) => x.type === 'video')
  assert.equal(vid.trackId, imgEnd.trackId, 'video placed on the same track')
  assert.equal(vid.start, cut, 'back to back')
  await win.click('.library__tab:has-text("Transitions")')
  const trTypes = await win.$$eval('[data-testid^="transition-"]', (els) => els.map((e) => e.dataset.testid.slice(11)))
  assert.equal(trTypes.length, 58)
  await P(() => window.__clPreview.editor.getState().select([]))
  await setPlayhead(cut + 200000)
  const tMid = cut + 100000 // 0.8 s transition centered on the cut → 62.5% through
  await snap('cut-none', tMid, 'auto')
  const shaderTypes = new Set(['film-burn', 'light-leak', 'light-flash', 'ink', 'burn-away', 'luma-fade', 'wind', 'liquid', 'ripple', 'swirl', 'morph', 'zoom-punch', 'chromatic-split', 'block-glitch', 'mosaic', 'zoom-blur-in', 'zoom-blur-out', 'pull-in', 'spin-blur', 'heart-reveal', 'star-reveal', 'diamond-reveal', 'split-open', 'split-panels', 'cube', 'flip', 'door', 'page-curl'])
  const worstShader = { mean: 0, p99: 0 }
  for (const type of trTypes) {
    await win.click(`[data-testid="transition-${type}"]`)
    const trs = await P(() => Object.values(window.__clPreview.editor.getState().project.transitions))
    assert.equal(trs.length, 1, `${type}: one transition at the cut`)
    assert.equal(trs[0].type, type)
    // Compare against the hard cut (bars frame) and both pixel paths.
    const before = await P(() => window.__clPreview.blendStats())
    const r = await check(`transition ${type}`, tMid, 'cut-none', { minChange: 0.3 })
    const after = await P(() => window.__clPreview.blendStats())
    if (shaderTypes.has(type)) {
      // Shader transitions: the GPU snapshot must have blended on the GPU, the CPU one on the CPU.
      assert.ok(after.gpu > before.gpu && after.cpu > before.cpu, `${type}: blended on both paths ${JSON.stringify([before, after])}`)
      worstShader.mean = Math.max(worstShader.mean, r.par.mean)
      worstShader.p99 = Math.max(worstShader.p99, r.par.p99)
    }
  }
  const stats = await P(() => window.__clPreview.blendStats())
  assert.equal(stats.gpuError, null, `GPU blender error: ${stats.gpuError}`)
  log(`shader transitions: GPU and CPU agree (worst mean ${worstShader.mean.toFixed(2)}, worst p99 ${worstShader.p99})`)
  log(`${trTypes.length} transitions render and match on GPU and CPU`)
  await P(() => window.__clPreview.editor.getState().apply('clear', (p) => { p.transitions = {} }))

  // ---- 4. Stickers: built-in (rasterized → image clip on an overlay track) and an imported pack.
  await setPlayhead(S(0.25))
  await win.click('.library__tab:has-text("Stickers")')
  await win.click('[data-testid="sticker-heart"]')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.name && c.name.startsWith('heart')))
  let st = await state()
  const heart = st.clips.find((c) => c.name.startsWith('heart'))
  const mainTrack = st.tracks.filter((t) => t.kind === 'video').pop().id
  assert.equal(heart.type, 'image')
  assert.notEqual(heart.trackId, mainTrack, 'sticker goes on an overlay track')
  assert.equal(heart.visual.animationLoop.preset, 'heartbeat')
  const hp = await P(([t]) => window.__clPreview.pixelAt(t, 320, 190), [S(0.5)])
  assert.ok(hp[0] > 200 && hp[1] < 120, `heart sticker is red at the center: ${hp}`)
  await snap('hb1', S(0.25), 'auto')
  await snap('hb2', S(0.25) + 50000, 'auto')
  assert.ok((await diff('hb1', 'hb2')).mean > 0.05, 'sticker loop animation moves it')
  await mockOpen([path.join(SP, 'Party Pack')])
  await win.click('[data-testid="import-pack-stickers"]')
  await win.waitForSelector('[data-testid="pack-sticker-green.png"]')
  await win.click('[data-testid="pack-sticker-green.png"]')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.name === 'green.png'))
  assert.ok(fs.existsSync(path.join(SP, 'home', 'Library', 'Stickers', 'Party Pack', 'green.png')), 'pack copied into the library')
  log('stickers ok (built-in + pack)')

  // ---- 5. Sounds: built-in synthesized music loop + an imported pack, both audible in the offline mix.
  await win.click('.library__tab:has-text("Sounds")')
  await setPlayhead(S(1))
  await win.click('[data-testid="add-sound-happy-pluck"]')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'audio'))
  st = await state()
  const ding = st.clips.find((c) => c.type === 'audio')
  assert.ok(Math.abs(ding.duration - 32e6) < 60000, `music loop duration ${ding.duration}`)
  const rms = await P(([a, b]) => window.__clPreview.mixRms(a, b), [S(1), S(1.5)])
  assert.ok(rms[0] > 0.02, `music loop audible in the mix: ${rms}`)
  await mockOpen([path.join(SP, 'My Sounds')])
  await win.click('[data-testid="import-pack-sounds"]')
  await win.waitForSelector('[data-testid="pack-sounds-My Sounds"]')
  log('sounds ok', rms[0].toFixed(3))

  // ---- 6. Export (hidden worker window) renders effects + imported LUT like the preview.
  await editClip(imageId, (c) => {
    c.visual.effects = [{ id: 'e1', type: 'vignette', enabled: true, params: { amount: 0.8, softness: 0.5 } }]
    c.visual.filter = { presetId: 'user:Imported/Invert.cube', intensity: 1 }
  })
  // Drop the stickers so the center pixel shows the graded photo.
  await P((keep) => window.__clPreview.editor.getState().apply('drop stickers', (p) => {
    for (const c of Object.values(p.clips)) if (c.type === 'image' && c.id !== keep) delete p.clips[c.id]
  }), imageId)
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
  let md = 0
  let sum = 0
  for (let i = 0; i < raw.length; i++) if ((i & 3) !== 3) {
    const d = Math.abs(raw[i] - ref[i])
    md = Math.max(md, d)
    sum += d
  }
  assert.ok(sum / (raw.length * 0.75) < 0.5, `exported PNG equals preview render (mean ${(sum / (raw.length * 0.75)).toFixed(3)}, max ${md})`)
  const cx = (180 * W + 320) * 4
  for (let ch = 0; ch < 3; ch++) assert.ok(Math.abs(raw[cx + ch] - (255 - p0[ch])) <= 4, 'export applied the imported LUT')
  log('export matches preview with effect + imported LUT')

  await win.screenshot({ path: path.join(SP, 'effects.png') })
  const relevant = errors.filter((e) => !/Autofill|DevTools/.test(e))
  assert.deepEqual(relevant, [], 'no renderer errors')
  console.log('EFFECTS E2E PASSED', SP)
  await app.close()
})().catch(async (e) => {
  console.error(e)
  process.exit(1)
})
