/**
 * End-to-end test of compound clips (TL-019 / KB-022 / KB-047) in the built
 * app: two video clips (with sound) and a title are combined with Alt+G into
 * one compound clip (renders exactly as before, one undo step), the compound is
 * trimmed by dragging its start handle, opened by double-click (breadcrumb),
 * edited inside (undoable, shows in the parent), scaled down like a video clip,
 * shown in the live preview, exported (video frames match the editor's render,
 * the sound inside is in the file), broken apart with Alt+Shift+G and saved +
 * reopened.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/compound.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-compound-e2e-'))
const HOME = path.join(SP, 'home')
const ff = require('ffmpeg-static')
const W = 640
const H = 360
const FPS = 30
const tag = ['-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709']
const mk = (name, src, freq) =>
  execFileSync(ff, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `${src}=s=${W}x${H}:r=${FPS}:d=2`, '-f', 'lavfi', '-i', `sine=frequency=${freq}:sample_rate=48000:duration=2`, ...tag, '-c:v', 'libx264', '-c:a', 'aac', '-shortest', path.join(SP, name)])
mk('a.mp4', 'testsrc2', 440)
mk('b.mp4', 'smptebars', 880)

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
/** Mean brightness of a region. */
function mean(d, w, x0, y0, x1, y1) {
  let s = 0
  let n = 0
  for (let y = y0; y < y1; y += 2)
    for (let x = x0; x < x1; x += 2) {
      const i = (y * w + x) * 4
      s += d[i] + d[i + 1] + d[i + 2]
      n += 3
    }
  return s / n
}

;(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', `--user-data-dir=${path.join(SP, 'userdata')}`, '.'],
    env: { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: HOME, XDG_CONFIG_HOME: path.join(SP, 'xdg') }
  })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => {
    if (m.type() === 'error') errors.push('console: ' + m.text())
  })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  await win.click('button[data-testid="home-new-project"]')
  await win.waitForSelector('.toolbar')
  const P = (fn, arg) => win.evaluate(fn, arg)
  await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = w; p.settings.height = h }), [W, H])
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [path.join(SP, 'a.mp4'), path.join(SP, 'b.mp4')])
  await win.click('text=Import')
  await win.waitForFunction(() => document.querySelectorAll('.media-card').length === 2)
  const setPlayhead = (t) => P((t) => window.__clPreview.editor.getState().setPlayhead(t), t)
  await setPlayhead(0)
  await win.dblclick('.media-card:has-text("a.mp4")')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).length === 1)
  await setPlayhead(S(2))
  await win.dblclick('.media-card:has-text("b.mp4")')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).length === 2)
  await win.click('.library__tab:has-text("Text")')
  await win.click('.preset-card:has-text("Title")')
  await P(() => {
    const ed = window.__clPreview.editor.getState()
    ed.apply('title', (p) => {
      for (const c of Object.values(p.clips)) if (c.type === 'text') Object.assign(c, { start: 500000, duration: 3000000 }) && Object.assign(c.text, { content: 'NEST', color: '#ff0000' }) && Object.assign(c.visual.transform, { x: 0.5, y: 0.85 })
    })
    ed.select([])
  })
  const state = () => P(() => { const s = window.__clPreview.editor.getState(); return { clips: Object.values(s.project.clips), tracks: s.project.tracks, sel: s.selection.clipIds, open: s.project.openSequences, sequences: s.project.sequences, playhead: s.playhead, pps: s.pxPerSecond } })
  const render = async (t) => Buffer.from((await P((t) => window.__clExport.renderFrame(t, 1), t)).rgba, 'base64')
  const undoLabel = () => P(() => { const h = window.__clPreview.editor.getState().history; return h.past.length ? h.past[h.past.length - 1].label : null })
  let st = await state()
  const vids = st.clips.filter((c) => c.type === 'video').sort((a, b) => a.start - b.start)
  assert.equal(vids.length, 2)
  assert.equal(vids[1].start, S(2), 'second clip right after the first')
  const mainTrack = vids[0].trackId
  const TIMES = [S(0.25), S(1.5), S(2.5), S(3.6)]
  const ref = []
  for (const t of TIMES) ref.push(await render(t))
  log('timeline: 2 clips + title')

  // ---- 1. Select all three, Alt+G: one compound clip on the main track at 0, one undo step.
  await P((ids) => window.__clPreview.editor.getState().select(ids), st.clips.map((c) => c.id))
  await P(() => document.activeElement && document.activeElement.blur && document.activeElement.blur())
  await win.keyboard.press('Alt+KeyG')
  await win.waitForSelector('.clip--compound')
  st = await state()
  assert.equal(st.clips.length, 1, 'three clips became one')
  const comp = st.clips[0]
  assert.equal(comp.type, 'compound')
  assert.equal(comp.trackId, mainTrack, 'on the lowest (main) track')
  assert.equal(comp.start, 0)
  assert.equal(comp.duration, S(4))
  assert.deepEqual(st.sel, [comp.id], 'compound selected')
  assert.equal(await undoLabel(), 'Create compound clip')
  for (let i = 0; i < TIMES.length; i++) {
    const db = psnr(await render(TIMES[i]), ref[i])
    assert.ok(db >= 40, `compound renders like the original clips at ${TIMES[i] / 1e6}s (PSNR ${db.toFixed(1)})`)
  }
  const clipCount = (n) => win.waitForFunction((n) => Object.keys(window.__clPreview.editor.getState().project.clips).length === n, n, { timeout: 5000 })
  await send(app, 'undo')
  await clipCount(3)
  await send(app, 'redo')
  await clipCount(1)
  await P((id) => window.__clPreview.editor.getState().select([id]), comp.id)
  await win.waitForSelector('[data-testid="compound-section"]')
  await win.screenshot({ path: path.join(SP, 'compound-selected.png') })
  log('Alt+G created compound', comp.id)

  // ---- 2. Trim: drag its start handle right by ~0.5 s.
  const box = await win.locator('.clip--compound').boundingBox()
  const pps = st.pps
  const hx = box.x + 5
  const hy = box.y + box.height / 2
  await win.mouse.move(hx, hy)
  await win.mouse.down()
  await win.mouse.move(hx + pps * 0.5, hy, { steps: 6 })
  await win.mouse.up()
  st = await state()
  let c = st.clips.find((x) => x.type === 'compound')
  assert.ok(Math.abs(c.start - S(0.5)) <= S(1 / FPS) + 1, `trimmed start ≈ 0.5 s (${c.start})`)
  assert.equal(c.sourceIn, c.start, 'in-point moved with the trim')
  assert.equal(c.start + c.duration, S(4), 'end unchanged')
  assert.ok(psnr(await render(S(1.5)), ref[1]) >= 40, 'trimmed compound still shows the same picture at 1.5 s')
  const trimmedStart = c.start
  log('trimmed', c.start, c.sourceIn)

  // ---- 3. Double-click: edit inside (breadcrumb), change the title colour, undo / redo inside.
  await setPlayhead(S(1.5))
  await win.dblclick('.clip--compound')
  await win.waitForSelector('[data-testid="compound-crumbs"]')
  await win.screenshot({ path: path.join(SP, 'compound-inside.png') })
  st = await state()
  assert.equal(st.open.length, 1, 'one level open')
  assert.equal(st.clips.length, 3, 'the three clips are inside')
  const parentPlayhead = st.open[0].parentPlayhead
  assert.equal(st.playhead, parentPlayhead - c.start + c.sourceIn, 'playhead maps into the sequence')
  const inner = st.clips.find((x) => x.type === 'text')
  await P((id) => window.__clPreview.editor.getState().apply('Title colour', (p) => { p.clips[id].text.color = '#00ff00' }), inner.id)
  const insideGreen = await render(S(1.5))
  assert.ok(psnr(insideGreen, ref[1]) < 35, 'inside: the title colour changed')
  const colour = (c) => win.waitForFunction(([id, c]) => window.__clPreview.editor.getState().project.clips[id]?.text.color === c, [inner.id, c], { timeout: 5000 })
  await send(app, 'undo')
  await colour('#ff0000')
  await send(app, 'redo')
  await colour('#00ff00')
  await win.click('[data-testid="compound-crumb-root"]')
  await win.waitForSelector('[data-testid="compound-crumbs"]', { state: 'detached' })
  st = await state()
  assert.equal(st.open, undefined, 'back at the main timeline')
  assert.equal(st.playhead, parentPlayhead, 'parent playhead restored')
  const afterEdit = await render(S(1.5))
  const pe = psnr(afterEdit, insideGreen)
  assert.ok(pe >= 40 && psnr(afterEdit, ref[1]) < 35, `the edit shows in the parent (PSNR vs inside ${pe.toFixed(1)})`)
  log('edited inside, shows in parent')

  // ---- 4. Like a video clip: scale it to 50 % (both videos and the title scale).
  c = st.clips.find((x) => x.type === 'compound')
  await P((id) => window.__clPreview.editor.getState().apply('Scale', (p) => { Object.assign(p.clips[id].visual.transform, { scaleX: 0.5, scaleY: 0.5 }) }), c.id)
  const scaled = await render(S(1.5))
  assert.ok(mean(scaled, W, 0, 0, Math.round(W * 0.2), H) < 8, 'outside the scaled compound is the black canvas')
  assert.ok(mean(scaled, W, Math.round(W * 0.3), Math.round(H * 0.3), Math.round(W * 0.7), Math.round(H * 0.7)) > 30, 'inside shows the footage')
  // GPU and CPU pixel paths agree with an effect on the compound.
  await P((id) => window.__clPreview.editor.getState().apply('fx', (p) => { p.clips[id].visual.adjustments.saturation = -0.5 }), c.id)
  const kind = await P(([t]) => window.__clPreview.snapshot('gpu', t, 'auto'), [S(2.5)])
  await P(([t]) => window.__clPreview.snapshot('cpu', t, 'cpu'), [S(2.5)])
  const par = await P(() => window.__clPreview.diffSnapshots('gpu', 'cpu'))
  assert.ok(par.mean <= 1.5 && par.p99 <= 16, `GPU (${kind}) vs CPU agree ${JSON.stringify(par)}`)
  log('scaled + adjusted like a video clip', JSON.stringify(par))

  // ---- 5. Live preview draws the nested videos (their decoders run under per-instance ids).
  await setPlayhead(S(2.5))
  await win.waitForTimeout(1200)
  const live = await P(() => {
    const cv = document.querySelector('.preview__canvas')
    const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data
    let s = 0, n = 0
    for (let y = Math.round(cv.height * 0.35); y < cv.height * 0.6; y += 3) for (let x = Math.round(cv.width * 0.35); x < cv.width * 0.65; x += 3) { const i = (y * cv.width + x) * 4; s += Math.abs(d[i] - d[i + 1]) + Math.abs(d[i + 1] - d[i + 2]); n++ }
    return s / n
  })
  assert.ok(live > 10, `live preview shows the bars inside the compound (chroma ${live.toFixed(1)})`)
  const rms = await P(([a, b]) => window.__clPreview.mixRms(a, b), [S(1), S(1.5)])
  assert.ok(rms[0] > 0.02, `preview mix hears the sound inside (${rms[0].toFixed(3)})`)
  log('live preview + mix', live.toFixed(1), rms[0].toFixed(3))

  // ---- 6. Export: frames match the editor's render, sound present.
  const out = path.join(SP, 'out', 'compound.mp4')
  fs.mkdirSync(path.dirname(out), { recursive: true })
  await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, out)
  await P(async () => {
    const p = window.__clExport.project()
    const s = window.__clExport.defaults(0, 4000000)
    const o = await window.creatorland.export.chooseOutput('compound', s.format)
    return window.creatorland.export.start(p, { ...s, outputPath: o })
  })
  const t0 = Date.now()
  let job
  for (;;) {
    job = await P(async () => (await window.creatorland.export.list()).history.find((j) => j.name === 'compound.mp4'))
    if (job) break
    if (Date.now() - t0 > 240000) throw new Error('export timed out')
    await win.waitForTimeout(250)
  }
  assert.equal(job.state, 'done', `export: ${job.error}`)
  const raw = execFileSync(ff, ['-v', 'error', '-i', out, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 30 })
  const size = W * H * 4
  const frames = []
  for (let o = 0; o + size <= raw.length; o += size) frames.push(raw.subarray(o, o + size))
  assert.equal(frames.length, 4 * FPS)
  const db = []
  for (const n of [5, 30, 45, 75, 105]) db.push(psnr(frames[n], await render(Math.round((n * 1e6) / FPS))))
  assert.ok(db.every((d) => d >= 33), `export matches the editor render (PSNR ${db.map((d) => d.toFixed(1)).join(', ')})`)
  assert.ok(mean(frames[5], W, 0, 0, W, H) < 3, 'before the trimmed compound starts the frame is black')
  const pcm = execFileSync(ff, ['-v', 'error', '-i', out, '-vn', '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1 << 28 })
  const samples = new Float32Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.length / 4))
  const rmsAt = (a, b) => {
    let s = 0
    const i0 = Math.round(a * 48000)
    const i1 = Math.round(b * 48000)
    for (let i = i0; i < i1; i++) s += samples[i] * samples[i]
    return Math.sqrt(s / (i1 - i0))
  }
  const quiet = rmsAt(0.05, 0.4)
  const loudA = rmsAt(1, 1.8)
  const loudB = rmsAt(2.2, 3.8)
  assert.ok(quiet < 0.005 && loudA > 0.03 && loudB > 0.03, `exported sound: trimmed-off part silent (${quiet.toFixed(4)}), both clips audible (${loudA.toFixed(3)}, ${loudB.toFixed(3)})`)
  log('export', job.summary || '', 'PSNR', db.map((d) => d.toFixed(1)).join(', '), 'audio', loudA.toFixed(3), loudB.toFixed(3))

  // ---- 7. Save + reopen: the compound and its contents come back.
  const beforeSave = await render(S(2.5))
  await send(app, 'save')
  await win.waitForFunction(() => !document.querySelector('.project-name__dirty'))
  const file = fs.readdirSync(path.join(HOME, 'Projects')).find((f) => f.endsWith('.cland'))
  const saved = JSON.parse(fs.readFileSync(path.join(HOME, 'Projects', file), 'utf8'))
  const sc = Object.values(saved.clips).find((x) => x.type === 'compound')
  assert.ok(sc && saved.sequences && saved.sequences[sc.sequenceId] && Object.keys(saved.sequences[sc.sequenceId].clips).length === 3, 'compound + sequence saved')
  assert.equal(saved.openSequences, undefined)
  await send(app, 'home')
  await win.waitForSelector('.project-card')
  await win.dblclick('.project-card')
  await win.waitForSelector('.clip--compound')
  const re = psnr(beforeSave, await render(S(2.5)))
  assert.ok(re >= 45, `reopened project renders the same (PSNR ${re.toFixed(1)})`)
  log('save + reopen')

  // ---- 8. Alt+Shift+G breaks it apart: the clips come back at their times (trim honoured).
  st = await state()
  c = st.clips.find((x) => x.type === 'compound')
  await P(([id, sc]) => { const e = window.__clPreview.editor.getState(); e.apply('reset look', (p) => { Object.assign(p.clips[id].visual.transform, { scaleX: 1, scaleY: 1 }); p.clips[id].visual.adjustments.saturation = 0 }); e.select([id]) }, [c.id])
  const whole = await render(S(2.5))
  await P(() => document.activeElement && document.activeElement.blur && document.activeElement.blur())
  await win.keyboard.press('Alt+Shift+KeyG')
  await win.waitForSelector('.clip--compound', { state: 'detached' })
  st = await state()
  const back = st.clips.sort((a, b) => a.start - b.start)
  assert.deepEqual(back.map((x) => x.type).sort(), ['text', 'video', 'video'])
  const v0 = back.find((x) => x.type === 'video')
  assert.equal(v0.start, trimmedStart, 'first video starts where the trimmed compound did')
  assert.equal(v0.sourceIn, trimmedStart, 'with the trimmed in-point')
  assert.equal(back.find((x) => x.type === 'text').start, S(0.5))
  assert.ok(psnr(await render(S(2.5)), whole) >= 40, 'broken apart renders the same')
  assert.equal(await undoLabel(), 'Break apart compound clip')
  log('Alt+Shift+G broke it apart')

  await win.screenshot({ path: path.join(SP, 'compound.png') })
  const real = errors.filter((e) => !/Autofill|DevTools/.test(e))
  assert.deepEqual(real, [], 'no renderer errors')
  await app.close()
  console.log('COMPOUND E2E PASSED', SP)
})().catch((e) => {
  console.error('COMPOUND E2E FAILED', e)
  process.exit(1)
})
