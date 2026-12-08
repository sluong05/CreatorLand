/**
 * End-to-end test of adjustment layers in the built app: add one from the
 * timeline toolbar, cover the whole video, grade through it (Adjust,
 * keyframed opacity, mask, a filter and an effect from the library tabs),
 * check that layers below change and the title above doesn't, that GPU and CPU
 * pixel paths agree, that the live preview shows it, that an exported MP4
 * matches the editor's render, and that it survives save + reopen.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/adjustment.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-adj-e2e-'))
const HOME = path.join(SP, 'home')
const ff = require('ffmpeg-static')
const W = 640
const H = 360
const FPS = 30
// Fully BT.709-tagged like phone footage (smptebars' default BT.601 matrix with unknown primaries decodes
// differently in the export's WebCodecs decoder than in <video>, unrelated to adjustment layers).
execFileSync(ff, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `smptebars=s=${W}x${H}:r=${FPS}:d=3`, '-vf', 'scale=out_color_matrix=bt709:out_range=tv', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', path.join(SP, 'bars.mp4')])

const log = (...a) => console.log('STEP', ...a)
const S = (s) => Math.round(s * 1e6)
const send = (app, cmd) => app.evaluate(({ BrowserWindow }, cmd) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', cmd), cmd)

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
/** Mean |r-g| + |g-b| over a region of an RGBA buffer (0 = grey). */
function chroma(d, w, x0, y0, x1, y1) {
  let s = 0
  let n = 0
  for (let y = y0; y < y1; y += 2)
    for (let x = x0; x < x1; x += 2) {
      const i = (y * w + x) * 4
      s += Math.abs(d[i] - d[i + 1]) + Math.abs(d[i + 1] - d[i + 2])
      n++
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
  // A white title (on a text track above everything) — it must NOT be graded.
  await win.click('.library__tab:has-text("Text")')
  await win.click('.preset-card:has-text("Title")')
  const state = () => P(() => { const s = window.__clPreview.editor.getState(); return { clips: Object.values(s.project.clips), tracks: s.project.tracks, sel: s.selection.clipIds } })
  await P(() => {
    const ed = window.__clPreview.editor.getState()
    ed.apply('title', (p) => {
      for (const c of Object.values(p.clips)) if (c.type === 'text') Object.assign(c, { start: 0, duration: 3000000 }) && Object.assign(c.text, { content: 'ADJ', color: '#ff0000' }) && Object.assign(c.visual.transform, { x: 0.5, y: 0.88 })
    })
    ed.select([])
  })
  const editClip = (id, fn) => P(([id, src]) => window.__clPreview.editor.getState().apply('test', (p) => { (0, eval)(src)(p.clips[id]) }), [id, fn.toString()])
  const snap = (name, t, proc = 'auto') => P(([n, t, proc]) => window.__clPreview.snapshot(n, t, proc), [name, t, proc])
  const diff = (a, b) => P(([a, b]) => window.__clPreview.diffSnapshots(a, b), [a, b])
  const render = async (t) => Buffer.from((await P((t) => window.__clExport.renderFrame(t, 1), t)).rgba, 'base64')
  // Bars occupy the top 2/3 of the frame; the title sits near the bottom.
  const barsChroma = (buf) => chroma(buf, W, 0, 0, W, Math.round(H * 0.6))
  const titleRed = (buf) => {
    let n = 0
    for (let y = Math.round(H * 0.8); y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; if (buf[i] > 180 && buf[i + 1] < 80 && buf[i + 2] < 80) n++ }
    return n
  }

  const T = S(1.5)
  const base = await render(T)
  const baseChroma = barsChroma(base)
  const baseRed = titleRed(base)
  assert.ok(baseChroma > 100, `bars are colourful (${baseChroma})`)
  assert.ok(baseRed > 50, `red title visible (${baseRed} px)`)
  await snap('base', T)

  // ---- 1. Add from the timeline toolbar, then cover the whole video.
  await setPlayhead(S(1))
  await win.click('[data-testid="add-adjustment-layer"]')
  let st = await state()
  const adj = st.clips.find((c) => c.type === 'adjustment')
  assert.ok(adj, 'adjustment clip added')
  assert.deepEqual(st.sel, [adj.id], 'and selected')
  assert.equal(adj.start, S(1))
  const ti = st.tracks.findIndex((t) => t.id === adj.trackId)
  assert.ok(st.tracks[ti].adjustment, 'on an adjustment track')
  assert.ok(ti > st.tracks.findIndex((t) => t.kind === 'text') && ti < st.tracks.findIndex((t) => st.clips.some((c) => c.type === 'video' && c.trackId === t.id)), 'between the title track and the footage')
  await win.waitForSelector('.clip--adjustment')
  await win.waitForSelector('[data-testid="adjustment-layer-section"]')
  await win.waitForSelector('[data-testid="adjust-section"]')
  await win.waitForSelector('[data-testid="effects-properties"]')
  await win.click('[data-testid="adjustment-cover-all"]')
  st = await state()
  const a1 = st.clips.find((c) => c.id === adj.id)
  assert.equal(a1.start, 0)
  assert.equal(a1.duration, st.clips.find((c) => c.type === 'video').duration, 'covers the whole video')
  // An empty adjustment layer changes nothing.
  await snap('empty', T)
  assert.ok((await diff('empty', 'base')).max <= 1, 'neutral adjustment layer is invisible')
  log('added + covered whole video')

  // ---- 2. Adjust: saturation -100% greys the footage, not the title above it.
  await editClip(adj.id, (c) => { c.visual.adjustments.saturation = -1 })
  const grey = await render(T)
  assert.ok(barsChroma(grey) < 6, `footage below is grey (chroma ${barsChroma(grey).toFixed(1)}, was ${baseChroma.toFixed(1)})`)
  assert.ok(Math.abs(titleRed(grey) - baseRed) <= baseRed * 0.05, `title above keeps its colour (${titleRed(grey)} vs ${baseRed} red px)`)
  const kind = await snap('grey-gpu', T, 'auto')
  assert.equal(kind, 'gpu', 'WebGL2 path active (SwiftShader) so both pixel paths are compared')
  await snap('grey-cpu', T, 'cpu')
  const par = await diff('grey-gpu', 'grey-cpu')
  assert.ok(par.mean <= 1.5 && par.p99 <= 16, `GPU vs CPU agree ${JSON.stringify(par)}`)
  log('saturation through the layer; GPU/CPU parity', JSON.stringify(par), kind)

  // Live preview shows it too (the paused preview canvas).
  await setPlayhead(T)
  await win.waitForTimeout(800)
  const liveChroma = await P(() => {
    const c = document.querySelector('.preview__canvas')
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    let s = 0, n = 0
    for (let y = 0; y < Math.round(c.height * 0.6); y += 3) for (let x = 0; x < c.width; x += 3) { const i = (y * c.width + x) * 4; s += Math.abs(d[i] - d[i + 1]) + Math.abs(d[i + 1] - d[i + 2]); n++ }
    return s / n
  })
  assert.ok(liveChroma < 8, `live preview is grey (chroma ${liveChroma.toFixed(1)})`)
  log('live preview grey', liveChroma.toFixed(1))
  await win.screenshot({ path: path.join(SP, 'adjustment-inspector.png') })

  // ---- 3. Keyframed opacity mixes the look in.
  await editClip(adj.id, (c) => { c.keyframes['visual.opacity'] = [{ id: 'k0', time: 0, value: 0, easing: 'linear' }, { id: 'k1', time: 2000000, value: 1, easing: 'linear' }] })
  const c0 = barsChroma(await render(S(0.1)))
  const cMid = barsChroma(await render(S(1)))
  const cEnd = barsChroma(await render(S(2.5)))
  assert.ok(c0 > baseChroma * 0.85 && cMid < c0 * 0.7 && cMid > cEnd * 1.5 && cEnd < 6, `opacity ramp: ${c0.toFixed(0)} → ${cMid.toFixed(0)} → ${cEnd.toFixed(0)}`)
  await editClip(adj.id, (c) => { delete c.keyframes['visual.opacity'] })
  log('keyframed opacity', c0.toFixed(0), cMid.toFixed(0), cEnd.toFixed(0))

  // ---- 4. Mask: only the left half is graded.
  await editClip(adj.id, (c) => Object.assign(c.visual.mask, { shape: 'rectangle', centerX: 0.25, centerY: 0.5, width: 0.5, height: 1, feather: 0 }))
  const masked = await render(T)
  const left = chroma(masked, W, 10, 0, W / 2 - 20, Math.round(H * 0.6))
  const right = chroma(masked, W, W / 2 + 20, 0, W - 10, Math.round(H * 0.6))
  assert.ok(left < 6 && right > 80, `mask limits the look (left ${left.toFixed(1)}, right ${right.toFixed(1)})`)
  await editClip(adj.id, (c) => { c.visual.mask.shape = 'none'; c.visual.adjustments.saturation = 0 })
  log('mask', left.toFixed(1), right.toFixed(1))

  // ---- 5. Filter and effect from the library tabs, onto the selected layer.
  await P((id) => window.__clPreview.editor.getState().select([id]), adj.id)
  await win.click('.library__tab:has-text("Filters")')
  await win.waitForSelector('[data-testid^="filter-"]')
  const filterId = await win.$eval('[data-testid^="filter-"]:not([data-testid="filter-none"])', (e) => e.dataset.testid)
  await win.click(`[data-testid="${filterId}"]`)
  await win.click('.library__tab:has-text("Effects")')
  await win.click('[data-testid="effect-invert"]')
  const a2 = (await state()).clips.find((c) => c.id === adj.id)
  assert.ok(a2.visual.filter, `filter on the adjustment layer (${filterId})`)
  assert.deepEqual(a2.visual.effects.map((e) => e.type), ['invert'])
  // Invert through the layer: footage inverted, title above untouched.
  await editClip(adj.id, (c) => { c.visual.filter = null })
  const inv = await render(T)
  let invErr = 0, k = 0
  for (let y = 10; y < H * 0.6; y += 7) for (let x = 5; x < W; x += 7) { const i = (y * W + x) * 4; for (let ch = 0; ch < 3; ch++) { invErr += Math.abs(inv[i + ch] - (255 - base[i + ch])); k++ } }
  assert.ok(invErr / k < 6, `invert effect applies to the footage below (mean err ${(invErr / k).toFixed(1)})`)
  assert.ok(Math.abs(titleRed(inv) - baseRed) <= baseRed * 0.05, 'title above not inverted')
  await snap('inv-gpu', T, 'auto')
  await snap('inv-cpu', T, 'cpu')
  const par2 = await diff('inv-gpu', 'inv-cpu')
  assert.ok(par2.mean <= 1.5 && par2.p99 <= 16, `GPU vs CPU agree with effect ${JSON.stringify(par2)}`)
  log('filter + effect from the library; invert parity', JSON.stringify(par2))

  // ---- 6. Shake on the adjustment layer moves the picture below.
  await editClip(adj.id, (c) => { c.visual.effects = [{ id: 'sh', type: 'shake', enabled: true, params: {} }] })
  await snap('shake', S(0.37))
  await editClip(adj.id, (c) => { c.visual.effects = [] })
  await snap('still', S(0.37))
  assert.ok((await diff('shake', 'still')).mean > 1, 'shake moves the footage below')
  log('shake moves what is below')

  // ---- 7. Export: the MP4 matches the editor's render frame for frame.
  await editClip(adj.id, (c) => { c.visual.adjustments.saturation = -1; c.visual.adjustments.contrast = 0.4; c.keyframes['visual.opacity'] = [{ id: 'k0', time: 0, value: 0, easing: 'linear' }, { id: 'k1', time: 2000000, value: 1, easing: 'linear' }] })
  const out = path.join(SP, 'out', 'graded.mp4')
  fs.mkdirSync(path.dirname(out), { recursive: true })
  await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, out)
  await P(async () => {
    const p = window.__clExport.project()
    const s = window.__clExport.defaults(0, 3000000)
    const o = await window.creatorland.export.chooseOutput('graded', s.format)
    return window.creatorland.export.start(p, { ...s, outputPath: o })
  })
  const t0 = Date.now()
  let job
  for (;;) {
    job = await P(async () => (await window.creatorland.export.list()).history.find((j) => j.name === 'graded.mp4'))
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
  for (const n of [3, 30, 45, 75]) {
    const ref = await render(Math.round((n * 1e6) / FPS))
    db.push(psnr(frames[n], ref))
  }
  assert.ok(db.every((d) => d >= 33), `export matches editor render (PSNR ${db.map((d) => d.toFixed(1)).join(', ')})`)
  assert.ok(barsChroma(frames[75]) < 8 && barsChroma(frames[3]) > 80, `exported grade ramps in (${barsChroma(frames[3]).toFixed(0)} → ${barsChroma(frames[75]).toFixed(1)})`)
  log('export', job.summary || '', 'PSNR', db.map((d) => d.toFixed(1)).join(', '))

  // ---- 8. Save, reopen from Home: the layer, its track and its look come back.
  const beforeSave = await render(S(2.5))
  await send(app, 'save')
  await win.waitForFunction(() => !document.querySelector('.project-name__dirty'))
  const file = fs.readdirSync(path.join(HOME, 'Projects')).find((f) => f.endsWith('.cland'))
  const saved = JSON.parse(fs.readFileSync(path.join(HOME, 'Projects', file), 'utf8'))
  const sc = Object.values(saved.clips).find((c) => c.type === 'adjustment')
  assert.ok(sc && sc.visual.adjustments.saturation === -1 && sc.keyframes['visual.opacity'].length === 2, 'saved in the .cland file')
  assert.ok(saved.tracks.find((t) => t.id === sc.trackId).adjustment)
  await send(app, 'home')
  await win.waitForSelector('.project-card')
  await win.dblclick('.project-card')
  await win.waitForSelector('.clip--adjustment')
  const afterOpen = await render(S(2.5))
  const re = psnr(beforeSave, afterOpen)
  assert.ok(re >= 45, `reopened project renders the same (PSNR ${re.toFixed(1)})`)
  log('save + reopen')

  await win.screenshot({ path: path.join(SP, 'adjustment.png') })
  const real = errors.filter((e) => !/Autofill|DevTools/.test(e))
  assert.deepEqual(real, [], 'no renderer errors')
  await app.close()
  console.log('ADJUSTMENT E2E PASSED', SP)
})().catch((e) => {
  console.error('ADJUSTMENT E2E FAILED', e)
  process.exit(1)
})
