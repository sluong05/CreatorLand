/**
 * Stream 1A timeline features, end to end in the real app:
 *  - Q / W delete left/right of the playhead (one undo step each);
 *  - main-track magnet (P): deleting a Main clip closes the gap and the
 *    overlay above the next clip follows it (linkage); dragging the 3rd Main
 *    clip before the 1st reorders to 3,1,2 with no gaps;
 *  - linkage toggle (`);
 *  - clicking a gap selects it, Delete closes it;
 *  - I / O set the In/Out range (shaded on the ruler), the export dialog
 *    preselects it and the export is exactly that long; ⌥X clears; the range,
 *    magnet and clip names survive save and reopen;
 *  - J / K / L shuttle (2× forward, reverse, stop);
 *  - clip rename from the context menu and from the properties panel;
 *  - context menus: clip (Separate audio, Speed, Show in media library,
 *    Paste), empty lane (Paste here at the clicked time), preview canvas
 *    (Reset transform).
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/timeline1a.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-tl1a-e2e-'))
const HOME = path.join(SP, 'home')
const ff = require('ffmpeg-static')
const fp = require('@ffprobe-installer/ffprobe').path
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const log = (...a) => console.log('STEP', ...a)
const F = (n) => path.join(SP, n)
const tag = ['-vf', 'format=yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709']
run(['-f', 'lavfi', '-i', 'testsrc=s=320x180:r=30:d=4', '-f', 'lavfi', '-i', 'sine=f=330:d=4', ...tag, '-c:v', 'libx264', '-c:a', 'aac', '-shortest', F('main.mp4')])
run(['-f', 'lavfi', '-i', 'smptebars=s=320x180:r=30:d=2', ...tag, '-c:v', 'libx264', F('ins.mp4')])
const S = (s) => Math.round(s * 1_000_000)

;(async () => {
  const app = await _electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.', `--user-data-dir=${F('userData')}`], env: { ...process.env, CREATORLAND_CACHE: F('cache'), CREATORLAND_HOME: HOME } })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  const P = (fn, arg) => win.evaluate(fn, arg)
  const menu = (cmd) => app.evaluate(({ BrowserWindow }, cmd) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', cmd), cmd)
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, ['main.mp4', 'ins.mp4'].map(F))
  await win.click('text=Import')
  await win.waitForFunction(() => {
    const m = Object.values(window.__clPreview.editor.getState().project.media)
    return m.length === 2 && m.every((x) => x.duration > 0)
  }, null, { timeout: 30000 })
  const state = () => P(() => {
    const s = window.__clPreview.editor.getState()
    return { range: s.project.range ?? null, settings: s.project.settings, playing: s.playing, playRate: s.playRate, playhead: s.playhead, selection: s.selection.clipIds }
  })
  const setPlayhead = (t) => P((t) => { const s = window.__clPreview.editor.getState(); s.clearSelection(); s.setPlayhead(t) }, t)
  const select = (ids) => P((ids) => window.__clPreview.editor.getState().select(ids), ids)
  const undo = () => P(() => window.__clPreview.editor.getState().undo())
  const addAt = async (name, t) => {
    const n = await P(() => Object.keys(window.__clPreview.editor.getState().project.clips).length)
    await setPlayhead(t)
    await win.dblclick(`.media-card:has-text("${name}")`)
    await win.waitForFunction((n) => Object.keys(window.__clPreview.editor.getState().project.clips).length === n + 1, n)
  }
  const layout = () => P(() => {
    const p = window.__clPreview.editor.getState().project
    return Object.values(p.clips)
      .map((c) => ({ id: c.id, name: c.name, type: c.type, track: p.tracks.findIndex((t) => t.id === c.trackId), start: c.start, duration: c.duration, sourceIn: c.sourceIn }))
      .sort((a, b) => a.track - b.track || a.start - b.start)
  })
  // Keyboard shortcuts go to the window; keep focus off text fields.
  const press = async (key) => {
    await P(() => document.activeElement && document.activeElement.blur && document.activeElement.blur())
    await win.keyboard.press(key)
  }

  // Main = [A 0-4][B 4-8][C 8-12]; a 2 s overlay on a video track above, starting at 9 s (over C).
  await addAt('main.mp4', 0)
  await addAt('main.mp4', S(4))
  await addAt('main.mp4', S(8))
  await addAt('ins.mp4', S(20))
  await win.click('button:has-text("Video track")')
  await P(() => window.__clPreview.editor.getState().apply('setup', (p) => {
    const c = Object.values(p.clips).find((x) => p.media[x.mediaId].name === 'ins.mp4')
    c.trackId = p.tracks[0].id
    c.start = 9_000_000
  }))
  await P(() => window.__clPreview.editor.getState().setZoom(60))
  const base = await layout()
  const mainIdx = base.find((c) => c.name === 'main.mp4').track
  const [A, B, C] = base.filter((c) => c.track === mainIdx)
  const OV = base.find((c) => c.name === 'ins.mp4')
  assert.deepEqual([A.start, B.start, C.start, OV.start, OV.track], [0, S(4), S(8), S(9), 0])
  log('timeline built')

  // ---- 1. Q / W.
  await setPlayhead(S(1))
  await select([A.id])
  await press('q')
  let L = await layout()
  let a = L.find((c) => c.id === A.id)
  assert.deepEqual([a.start, a.duration, a.sourceIn], [S(1), S(3), S(1)], 'Q trims the start to the playhead (gap left, ripple off)')
  await undo()
  assert.equal((await layout()).find((c) => c.id === A.id).duration, S(4), 'Q is one undo step')
  await setPlayhead(S(3)) // nothing selected: the Main clip under the playhead
  await press('w')
  a = (await layout()).find((c) => c.id === A.id)
  assert.deepEqual([a.start, a.duration], [0, S(3)], 'W trims the end to the playhead')
  await undo()
  log('Q/W ok')

  // ---- 2. Magnet (P): delete B closes the gap, the overlay follows C.
  await press('p')
  assert.equal((await state()).settings.mainMagnet, true)
  assert.equal(await win.locator('.timeline__magnet.is-active, .timeline__magnet[aria-pressed="true"]').count(), 1, 'magnet button shows on')
  await select([B.id])
  await press('Delete')
  L = await layout()
  assert.deepEqual(L.filter((c) => c.track === mainIdx).map((c) => [c.id, c.start]), [[A.id, 0], [C.id, S(4)]], 'no gap on Main')
  assert.equal(L.find((c) => c.id === OV.id).start, S(5), 'overlay moved with C')
  await undo()
  L = await layout()
  assert.deepEqual([L.find((c) => c.id === C.id).start, L.find((c) => c.id === OV.id).start], [S(8), S(9)], 'one undo restores both')
  log('magnet delete ok')

  // Drag C (the 3rd Main clip) before A: order C, A, B, no gaps; the overlay follows C.
  await setPlayhead(S(14))
  const cBox = await win.locator(`.clip[data-clip-id="${C.id}"]`).boundingBox()
  const pps = await P(() => window.__clPreview.editor.getState().pxPerSecond)
  const gx = cBox.x + 30
  const gy = cBox.y + cBox.height / 2
  await win.mouse.move(gx, gy)
  await win.mouse.down()
  await win.mouse.move(gx - 8.5 * pps, gy, { steps: 12 })
  assert.equal(await win.locator('[data-testid="insert-hint"]').count(), 1, 'insert slot shown while dragging on Main')
  assert.equal(Number(await win.locator('[data-testid="insert-hint"]').getAttribute('data-at')), 0)
  await win.mouse.up()
  L = await layout()
  assert.deepEqual(L.filter((c) => c.track === mainIdx).map((c) => [c.id, c.start]), [[C.id, 0], [A.id, S(4)], [B.id, S(8)]], 'reordered to 3,1,2')
  assert.equal(L.find((c) => c.id === OV.id).start, S(1), 'overlay follows C to the front')
  await undo()
  assert.deepEqual((await layout()).filter((c) => c.track === mainIdx).map((c) => c.start), [0, S(4), S(8)])
  log('magnet reorder ok')

  // ---- 3. Linkage toggle.
  await press('`')
  assert.equal((await state()).settings.linkage, false)
  await select([B.id])
  await press('Delete')
  L = await layout()
  assert.equal(L.find((c) => c.id === C.id).start, S(4), 'Main still packs')
  assert.equal(L.find((c) => c.id === OV.id).start, S(9), 'linkage off: the overlay stays')
  await undo()
  await press('`')
  assert.equal((await state()).settings.linkage, true)
  await press('p')
  assert.equal((await state()).settings.mainMagnet, false)
  log('linkage toggle ok')

  // ---- 4. Gap: open a 1 s gap before B, click it, Delete closes it.
  await P((ids) => window.__clPreview.editor.getState().apply('gap', (p) => {
    for (const id of ids) p.clips[id].start += 1_000_000
  }), [C.id, B.id])
  L = await layout()
  assert.equal(L.find((c) => c.id === B.id).start, S(5))
  const lane = await win.locator('.lane').nth(mainIdx).boundingBox()
  const lanes = await win.locator('.timeline__lanes').boundingBox()
  await win.mouse.click(lanes.x + 4.5 * pps, lane.y + lane.height / 2)
  const gap = win.locator('[data-testid="gap-selection"]')
  await gap.waitFor()
  assert.deepEqual([Number(await gap.getAttribute('data-start')), Number(await gap.getAttribute('data-end'))], [S(4), S(5)])
  await press('Delete')
  L = await layout()
  assert.equal(L.find((c) => c.id === B.id).start, S(4), 'Delete closes the gap')
  assert.equal(await gap.count(), 0)
  log('gap ok')
  // Reset the layout to the base for the rest.
  await P((base) => window.__clPreview.editor.getState().apply('reset', (p) => { for (const b of base) Object.assign(p.clips[b.id], { start: b.start }) }), base)

  // ---- 5. In/Out range, ruler shading, export preselect, exact export length.
  await setPlayhead(S(2))
  await press('i')
  await setPlayhead(S(5))
  await press('o')
  assert.deepEqual((await state()).range, { in: S(2), out: S(5) })
  const shade = win.locator('[data-testid="ruler-range"]')
  assert.equal(await shade.count(), 1, 'range shaded on the ruler')
  const shadeBox = await shade.boundingBox()
  assert.ok(Math.abs(shadeBox.width - 3 * pps) < 3, `shade width ${shadeBox.width} ~ 3 s`)
  await menu('export')
  await win.waitForSelector('[data-testid="export-dialog"]')
  assert.equal(await win.locator('[data-testid="export-range"]').inputValue(), 'marks', 'export dialog preselects the In/Out range')
  await win.fill('[data-testid="export-name"]', 'range')
  const out = path.join(SP, 'range.mp4')
  await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, out)
  await win.click('[data-testid="export-start"]')
  const t0 = Date.now()
  let job
  for (;;) {
    job = await P(async () => (await window.creatorland.export.list()).history.find((j) => j.name === 'range.mp4'))
    if (job) break
    if (Date.now() - t0 > 180000) throw new Error('range export timed out')
    await win.waitForTimeout(300)
  }
  assert.equal(job.state, 'done', job.error)
  const frames = Number(execFileSync(fp, ['-v', 'error', '-select_streams', 'v:0', '-count_frames', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', out]).toString().trim())
  assert.equal(frames, 90, 'exactly 3 s at 30 fps')
  // Starting an export goes back to the editor (it runs in the background).
  await win.waitForSelector('[data-testid="export-dialog"]', { state: 'detached' })
  log('range export ok', frames, 'frames')

  // ---- 6. J / K / L shuttle.
  await setPlayhead(S(1))
  await press('l')
  await win.waitForFunction(() => window.__clPreview.editor.getState().playing)
  await press('l')
  assert.equal((await state()).playRate, 2)
  const p0 = (await state()).playhead
  const w0 = Date.now()
  await win.waitForTimeout(1000)
  const p1 = (await state()).playhead
  const speed = (p1 - p0) / 1000 / (Date.now() - w0)
  assert.ok(speed > 1.4 && speed < 2.6, `L L plays at ~2x (measured ${speed.toFixed(2)}x)`)
  await press('k')
  assert.equal((await state()).playing, false)
  await setPlayhead(S(6))
  await press('j')
  await win.waitForTimeout(600)
  const back = (await state()).playhead
  assert.ok(back < S(6) - S(0.2), `J plays backwards (${back})`)
  await press('k')
  const st6 = await state()
  assert.deepEqual([st6.playing, st6.playRate], [false, 1])
  log('shuttle ok', speed.toFixed(2))

  // ---- 7. Rename from the clip menu and from properties.
  await setPlayhead(S(14))
  await win.locator(`.clip[data-clip-id="${A.id}"]`).click({ button: 'right', position: { x: 20, y: 10 } })
  await win.click('[data-testid="clip-menu-rename"]')
  const ren = win.locator('[data-testid="clip-rename"]')
  await ren.waitFor()
  await ren.fill('Opening shot')
  await ren.press('Enter')
  assert.equal((await layout()).find((c) => c.id === A.id).name, 'Opening shot')
  assert.ok((await win.locator(`.clip[data-clip-id="${A.id}"] .clip__label`).textContent()).includes('Opening shot'), 'label shows the new name')
  await select([B.id])
  await win.dblclick('[data-testid="prop-clip-name"]')
  await win.fill('[data-testid="prop-clip-name-input"]', 'Middle')
  await win.press('[data-testid="prop-clip-name-input"]', 'Enter')
  assert.equal((await layout()).find((c) => c.id === B.id).name, 'Middle')
  log('rename ok')

  // ---- 8. Context menus.
  // Clip: Separate audio creates a linked audio clip.
  await win.locator(`.clip[data-clip-id="${A.id}"]`).click({ button: 'right', position: { x: 20, y: 10 } })
  await win.click('[data-testid="clip-menu-separate-audio"]')
  const sep = await P((id) => Object.values(window.__clPreview.editor.getState().project.clips).find((c) => c.type === 'audio' && c.linkedClipId === id), A.id)
  assert.ok(sep, 'separated audio linked to A')
  // Clip: Speed > 2× halves B.
  await win.locator(`.clip[data-clip-id="${B.id}"]`).click({ button: 'right', position: { x: 20, y: 10 } })
  await win.hover('[data-testid="clip-menu-speed"]')
  await win.click('[data-testid="clip-menu-speed-2"]')
  assert.equal((await layout()).find((c) => c.id === B.id).duration, S(2), 'speed 2x from the menu')
  await undo()
  // Clip: Show in media library selects the card.
  await win.locator(`.clip[data-clip-id="${OV.id}"]`).click({ button: 'right', position: { x: 20, y: 10 } })
  await win.click('[data-testid="clip-menu-reveal"]')
  await win.waitForSelector('.media-card.is-selected:has-text("ins.mp4")')
  // Clip: Copy, then empty lane > Paste here at 16 s on the overlay track.
  await win.locator(`.clip[data-clip-id="${OV.id}"]`).click({ button: 'right', position: { x: 20, y: 10 } })
  await win.click('[data-testid="clip-menu-copy"]')
  const ovLane = await win.locator('.lane').nth(0).boundingBox()
  await win.mouse.click(lanes.x + 16 * pps, ovLane.y + ovLane.height / 2, { button: 'right' })
  await win.click('[data-testid="lane-menu-paste"]')
  L = await layout()
  const pasted = L.filter((c) => c.name === 'ins.mp4' && c.id !== OV.id)
  assert.equal(pasted.length, 1)
  assert.ok(Math.abs(pasted[0].start - S(16)) <= S(1 / 30) && pasted[0].track === 0, `pasted at 16 s on the clicked track (${pasted[0].start})`)
  log('clip + lane menus ok')
  // Canvas: Reset transform.
  await setPlayhead(S(1))
  await P((id) => window.__clPreview.editor.getState().apply('move', (p) => { p.clips[id].visual.transform.x = 0.3; p.clips[id].visual.transform.rotation = 20 }), A.id)
  await select([A.id])
  const canvas = await win.locator('[data-testid="canvas-overlay"]').boundingBox()
  await win.mouse.click(canvas.x + canvas.width * 0.3, canvas.y + canvas.height / 2, { button: 'right' })
  await win.click('[data-testid="canvas-menu-reset"]')
  const t = await P((id) => window.__clPreview.editor.getState().project.clips[id].visual.transform, A.id)
  assert.deepEqual([t.x, t.y, t.rotation], [0.5, 0.5, 0], 'reset transform from the canvas menu')
  log('canvas menu ok')

  // ---- 9. ⌥X clears; save + reopen keeps range, magnet and names.
  await press('p')
  await press('Alt+x')
  assert.equal((await state()).range, null, '⌥X clears the range')
  await setPlayhead(S(1))
  await press('i')
  await setPlayhead(S(3))
  await press('o')
  await P(() => window.__clPreview.editor.getState().apply('name', (p) => { p.name = 'TL1A' }))
  await menu('save')
  const file = path.join(HOME, 'Projects', 'TL1A.cland')
  for (let i = 0; i < 40 && !fs.existsSync(file); i++) await win.waitForTimeout(250)
  await win.waitForFunction(() => window.__clPreview.editor.getState().revision === window.__clPreview.editor.getState().savedRevision)
  await P(() => window.__clPreview.editor.getState().loadProject({ ...window.__clPreview.editor.getState().project, range: null, name: 'other' }))
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }) }, file)
  await menu('openProject')
  await win.waitForFunction(() => window.__clPreview.editor.getState().project.name === 'TL1A', null, { timeout: 15000 })
  const re = await state()
  assert.deepEqual(re.range, { in: S(1), out: S(3) }, 'range survives reopen')
  assert.equal(re.settings.mainMagnet, true, 'magnet survives reopen')
  assert.equal((await layout()).find((c) => c.id === A.id).name, 'Opening shot', 'name survives reopen')
  log('persistence ok')

  assert.deepEqual(errors, [])
  await app.close()
  console.log('TIMELINE 1A E2E PASSED')
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
