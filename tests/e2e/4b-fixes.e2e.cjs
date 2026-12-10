/**
 * Batch 4b e2e (re-audit fixes), in the built Electron app:
 *  - AI-040 install a model from a folder (no network): wrong folders are
 *    refused with a reason, a good one installs, Verify passes.
 *  - AI-001 auto captions on a speed-ramped clip start where the ramp plays
 *    the speech (checked against the mixed audio).
 *  - MK-012 background removal is non-destructive: media/sound kept, cutout at
 *    the source size, toggle off/on in the Cutout tab (undo), trims keep the
 *    cutout, persists through save + reopen, export renderer agrees.
 *  - CO-011 an imported LUT keeps working after a rename (stable id), inside a
 *    compound clip in a real export; an old path reference migrates on open.
 *  - PM-022 a project saved by a newer CreatorLand is refused with a clear message.
 *  - PR-020 primary button labels ≥ 4.5:1 (normal and high contrast).
 *
 * Runs with CREATORLAND_AI_FAKE_ENGINES=1 (deterministic stand-in models).
 * Usage: npm run build && xvfb-run -a node tests/e2e/4b-fixes.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const crypto = require('crypto')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-4b-e2e-'))
const HOME = path.join(SP, 'home')
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const W = 640
const H = 360
const tag = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709']
// 4 s: a red "person" moving left -> right over blue; sound at 0-1 s and 2-3.5 s.
run(['-f', 'lavfi', '-i', `color=c=blue:s=${W}x${H}:r=25:d=4`, '-f', 'lavfi', '-i', 'color=c=red:s=80x160:r=25:d=4',
  '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=48000:duration=4',
  '-filter_complex', "[0][1]overlay=x='40+t*120':y=100,format=yuv420p[v];[2]volume='if(lt(t,1)+between(t,2,3.5),0.8,0)':eval=frame[a]",
  '-map', '[v]', '-map', '[a]', ...tag, '-c:v', 'libx264', '-c:a', 'aac', '-shortest', path.join(SP, 'talk.mp4')])
run(['-f', 'lavfi', '-i', `color=c=0x3060a0:s=${W}x${H}:r=25:d=2`, '-vf', 'format=yuv420p', ...tag, '-c:v', 'libx264', path.join(SP, 'plain.mp4')])
// A LUT that maps every colour to pure red.
const lutDir = path.join(SP, 'Looks')
fs.mkdirSync(lutDir)
fs.writeFileSync(path.join(lutDir, 'Redden.cube'), 'TITLE "Redden"\nLUT_3D_SIZE 2\n' + '1 0 0\n'.repeat(8))
// Model folders for AI-040.
const goodModel = path.join(SP, 'copied-models')
fs.mkdirSync(path.join(goodModel, 'Xenova', 'modnet', 'onnx'), { recursive: true })
fs.writeFileSync(path.join(goodModel, 'Xenova', 'modnet', 'config.json'), '{}')
fs.writeFileSync(path.join(goodModel, 'Xenova', 'modnet', 'onnx', 'model.onnx'), 'stand-in model bytes')
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')
fs.writeFileSync(path.join(goodModel, 'Xenova', 'modnet', 'SHA256SUMS'), `${sha(path.join(goodModel, 'Xenova', 'modnet', 'onnx', 'model.onnx'))}  onnx/model.onnx\n`)
const emptyFolder = path.join(SP, 'empty')
fs.mkdirSync(emptyFolder)
const wrongU2 = path.join(SP, 'wrong-u2')
fs.mkdirSync(wrongU2)
fs.writeFileSync(path.join(wrongU2, 'u2netp.onnx'), 'not the published file')

const log = (...a) => console.log('STEP', ...a)
const S = (s) => Math.round(s * 1e6)
const send = (app, cmd) => app.evaluate(({ BrowserWindow }, cmd) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', cmd), cmd)
const mockOpen = (app, files) => app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, files)
const lum = (h) => {
  const v = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]
}
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }

;(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', `--user-data-dir=${path.join(SP, 'userdata')}`, '.'],
    env: { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: HOME, CREATORLAND_MODELS: path.join(SP, 'models'), CREATORLAND_AI_FAKE_ENGINES: '1', XDG_CONFIG_HOME: path.join(SP, 'xdg') }
  })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  await win.click('button[data-testid="home-new-project"]')
  await win.waitForSelector('.toolbar')
  const P = (fn, arg) => win.evaluate(fn, arg)
  await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = w; p.settings.height = h; p.settings.background = { type: 'color', color: '#ffff00' } }), [W, H])
  await mockOpen(app, [path.join(SP, 'talk.mp4'), path.join(SP, 'plain.mp4')])
  await win.click('text=Import')
  await win.waitForFunction(() => document.querySelectorAll('.media-card').length === 2)
  await P(() => window.__clPreview.editor.getState().setPlayhead(0))
  await win.dblclick('.media-card:has-text("talk.mp4")')
  await win.waitForFunction(() => Object.keys(window.__clPreview.editor.getState().project.clips).length === 1)
  const project = () => P(() => window.__clPreview.editor.getState().project)
  const clipId = Object.keys((await project()).clips)[0]
  const clip = async () => (await project()).clips[clipId]
  const toasts = () => P(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' | '))
  const pixel = (t, x, y) => P(([t, x, y]) => window.__clPreview.pixelAt(t, x, y), [t, x, y])
  const exportPixel = async (t, x, y) => {
    const r = await P((t) => window.__clExport.renderFrame(t, 1), t)
    const rgba = Buffer.from(r.rgba, 'base64')
    const i = (y * W + x) * 4
    return [rgba[i], rgba[i + 1], rgba[i + 2]]
  }
  const blur = () => P(() => document.activeElement && document.activeElement.blur && document.activeElement.blur())
  log('project ready')

  // ------------------------------------------------------------------ AI-040
  await win.click('.library__tab:has-text("AI")')
  await win.waitForSelector('[data-testid="ai-model-modnet"][data-installed="false"]')
  await mockOpen(app, [emptyFolder])
  await win.click('[data-testid="ai-model-import-modnet"]')
  await win.waitForFunction(() => /not a .*model folder/.test([...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' ')), null, { timeout: 10000 })
  await mockOpen(app, [wrongU2])
  await win.click('[data-testid="ai-model-import-u2netp"]')
  await win.waitForFunction(() => /not the published file/.test([...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' ')), null, { timeout: 10000 })
  assert.equal(await win.getAttribute('[data-testid="ai-model-u2netp"]', 'data-installed'), 'false', 'wrong file not installed')
  await mockOpen(app, [goodModel])
  await win.click('[data-testid="ai-model-import-modnet"]')
  await win.waitForSelector('[data-testid="ai-model-modnet"][data-installed="true"]', { timeout: 15000 })
  assert.match(await toasts(), /installed from the folder.*checksums match the folder's list/)
  await win.click('[data-testid="ai-model-verify-modnet"]')
  await win.waitForSelector('[data-testid="ai-model-check-modnet"][data-intact="true"]', { timeout: 10000 })
  log('AI-040 install from folder: refused empty + wrong-checksum folders, installed modnet, Verify intact')

  // ------------------------------------------------------------------ AI-001
  await win.click('[data-testid="ai-model-whisper-base"] button:has-text("Download")')
  await win.waitForSelector('[data-testid="ai-model-whisper-base"][data-installed="true"]', { timeout: 20000 })
  // Slow first half (0.5x), fast second half (2x); the source span stays 4 s (curves are normalised).
  await P((id) => window.__clPreview.editor.getState().apply('ramp', (p) => {
    p.clips[id].speedCurve = { preset: 'custom', points: [{ u: 0, speed: 0.5 }, { u: 0.45, speed: 0.5 }, { u: 0.55, speed: 2 }, { u: 1, speed: 2 }] }
  }), clipId)
  await P((id) => window.__clPreview.editor.getState().select([id]), clipId)
  await win.click('[data-testid="ai-generate-captions"]')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'text').length >= 2, null, { timeout: 30000 })
  const caps = Object.values((await project()).clips).filter((c) => c.type === 'text').sort((a, b) => a.start - b.start)
  assert.equal(caps.length, 2, 'two speech bursts -> two captions')
  const rms = async (a, b) => (await P(([a, b]) => window.__clPreview.mixRms(a, b), [a, b]))[0]
  const t2 = caps[1].start
  // Linear mapping (old) would put source 2 s at 2 s; the ramp plays it later (slow half lasts longer).
  const before = await rms(t2 - S(0.3), t2 - S(0.08))
  const after = await rms(t2 + S(0.08), t2 + S(0.3))
  log(`AI-001 caption 2 at ${(t2 / 1e6).toFixed(2)} s; audio before ${before.toFixed(3)} after ${after.toFixed(3)}`)
  assert.ok(Math.abs(t2 - S(2)) > S(0.4), 'ramp moved the caption away from the linear position')
  assert.ok(before < 0.01 && after > 0.04, 'caption starts where the ramped clip plays the speech')
  // Clean up: captions and the ramp go (undo x2).
  await blur()
  await send(app, 'undo')
  await send(app, 'undo')
  await win.waitForFunction((id) => !window.__clPreview.editor.getState().project.clips[id].speedCurve, clipId)
  assert.equal(Object.values((await project()).clips).filter((c) => c.type === 'text').length, 0)

  // ------------------------------------------------------------------ MK-012
  const mediaBefore = (await clip()).mediaId
  await P((id) => window.__clPreview.editor.getState().select([id]), clipId)
  await win.waitForSelector('[data-testid="prop-tab-cutout"]')
  await win.click('[data-testid="prop-tab-cutout"]')
  await win.waitForSelector('[data-testid="cutout-run-people"]:not([disabled])', { timeout: 10000 })
  await win.click('[data-testid="cutout-run-people"]')
  await win.waitForFunction((id) => !!window.__clPreview.editor.getState().project.clips[id].visual.cutout?.path, clipId, { timeout: 60000 })
  let c = await clip()
  assert.equal(c.mediaId, mediaBefore, 'clip keeps its original media')
  assert.equal(c.visual.cutout.enabled, true)
  assert.deepEqual([c.visual.cutout.width, c.visual.cutout.height], [W, H], 'cutout at the source size')
  assert.equal(c.visual.cutout.startUs, 0)
  assert.ok(c.visual.cutout.endUs >= S(3.9), 'short video cut out whole (trim handles)')
  assert.ok(c.visual.cutout.path.includes(path.join('Generated', 'Cutouts')))
  const probe = require('child_process').spawnSync(ff, ['-hide_banner', '-i', c.visual.cutout.path]).stderr.toString()
  assert.ok(/Video:/.test(probe) && !/Audio:/.test(probe), 'cutout render has no audio (the clip plays its original sound)')
  assert.ok((await rms(S(0.1), S(0.9))) > 0.04, 'clip still has its sound')
  const person = await pixel(0, 80, 180)
  let bg = await pixel(0, 500, 50)
  assert.ok(person[0] > 180 && person[2] < 90, `person kept: ${person}`)
  assert.ok(bg[0] > 200 && bg[1] > 200 && bg[2] < 80, `background removed (canvas yellow): ${bg}`)
  const ebg = await exportPixel(0, 500, 50)
  assert.ok(ebg[0] > 200 && ebg[1] > 200 && ebg[2] < 80, `export renderer agrees: ${ebg}`)
  // Toggle off / on without re-running (undoable).
  await win.uncheck('[data-testid="cutout-enabled"]')
  await win.waitForFunction((id) => window.__clPreview.editor.getState().project.clips[id].visual.cutout.enabled === false, clipId)
  bg = await pixel(0, 500, 50)
  assert.ok(bg[2] > 200 && bg[0] < 60, `off: original background back: ${bg}`)
  assert.equal((await clip()).visual.cutout.path, c.visual.cutout.path, 'render kept while off')
  await win.check('[data-testid="cutout-enabled"]')
  await win.waitForFunction((id) => window.__clPreview.editor.getState().project.clips[id].visual.cutout.enabled === true, clipId)
  await blur()
  await send(app, 'undo')
  await win.waitForFunction((id) => window.__clPreview.editor.getState().project.clips[id].visual.cutout.enabled === false, clipId)
  await send(app, 'redo')
  await win.waitForFunction((id) => window.__clPreview.editor.getState().project.clips[id].visual.cutout.enabled === true, clipId)
  // Trim: start 1 s into the source; the cutout still covers it (no "partial" warning).
  await P((id) => window.__clPreview.editor.getState().apply('trim', (p) => { const k = p.clips[id]; k.sourceIn = 1e6; k.duration = 3e6 }), clipId)
  bg = await pixel(0, 500, 50)
  const moved = await pixel(0, 200, 180) // box at source 1 s: x 160..240
  assert.ok(bg[0] > 200 && bg[2] < 80 && moved[0] > 180 && moved[2] < 90, `trimmed clip still cut out: bg ${bg}, person ${moved}`)
  assert.equal(await win.locator('[data-testid="cutout-partial"]').count(), 0, 'trim stays covered')
  await win.screenshot({ path: path.join(SP, 'mk012-cutout-tab.png') })
  log('MK-012 non-destructive cutout: media + sound kept, source size, toggle, undo, trims')

  // ------------------------------------------------------------------ CO-011
  await mockOpen(app, [lutDir])
  const pack = await P(() => window.creatorland.library.importPack('luts'))
  assert.ok(pack.ok, JSON.stringify(pack))
  const lutId = pack.value.files[0].id
  assert.match(lutId, /^user:#[0-9a-f-]{36}$/, 'imported LUT has a stable id')
  await P(() => window.__clPreview.editor.getState().setPlayhead(4e6))
  await win.click('.library__tab:has-text("Media")')
  await win.dblclick('.media-card:has-text("plain.mp4")')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'video').length === 2)
  const plainId = Object.values((await project()).clips).find((k) => k.type === 'video' && k.id !== clipId).id
  await P(([id, lut]) => window.__clPreview.editor.getState().apply('Set LUT', (p) => { p.clips[id].visual.lut = { presetId: lut, intensity: 1 } }), [plainId, lutId])
  const plainStart = (await project()).clips[plainId].start
  await win.waitForFunction(async (t) => { const px = await window.__clPreview.pixelAt(t, 320, 180); return px[0] > 200 && px[1] < 60 }, plainStart + 500000, { timeout: 10000 })
  // Rename the LUT file in the library: the clip keeps working (stable id).
  const renamed = await P((name) => window.creatorland.library.renamePackFile('luts', name, 'Redden.cube', 'Crimson'), pack.value.name)
  assert.deepEqual(renamed, { ok: true, value: 'Crimson.cube' })
  assert.equal(fs.existsSync(path.join(HOME, 'Library', 'LUTs', pack.value.name, 'Crimson.cube')), true)
  const relisted = await P(() => window.creatorland.library.listPacks('luts'))
  assert.equal(relisted[0].files[0].id, lutId, 'same id after the rename')
  // The LUT clip goes inside a compound clip; a real export (fresh export window) uses the LUT from frame 0.
  await P((id) => window.__clPreview.editor.getState().select([id]), plainId)
  await blur()
  await win.keyboard.press('Alt+KeyG')
  await win.waitForSelector('.clip--compound')
  const comp = Object.values((await project()).clips).find((k) => k.type === 'compound')
  assert.ok(comp, 'compound created')
  const out = path.join(SP, 'out', 'lut.mp4')
  fs.mkdirSync(path.dirname(out), { recursive: true })
  await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, out)
  await P(async ([a, b]) => {
    const p = window.__clExport.project()
    const s = window.__clExport.defaults(a, b)
    const o = await window.creatorland.export.chooseOutput('lut', s.format)
    return window.creatorland.export.start(p, { ...s, outputPath: o })
  }, [comp.start, comp.start + 1e6])
  const t0 = Date.now()
  let job
  for (;;) {
    job = await P(async () => (await window.creatorland.export.list()).history.find((j) => j.name === 'lut.mp4'))
    if (job) break
    if (Date.now() - t0 > 240000) throw new Error('export timed out')
    await win.waitForTimeout(250)
  }
  assert.equal(job.state, 'done', `export: ${job.error}`)
  const raw = execFileSync(ff, ['-v', 'error', '-i', out, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
  const ci = (180 * W + 320) * 3
  log(`CO-011 exported first frame centre ${raw[ci]},${raw[ci + 1]},${raw[ci + 2]}`)
  assert.ok(raw[ci] > 200 && raw[ci + 1] < 70 && raw[ci + 2] < 70, 'renamed LUT applied inside the compound from the first exported frame')

  // Save; then a copy of the project that still uses the old path reference (written before stable ids) migrates on open.
  await send(app, 'save')
  await win.waitForFunction(() => !document.querySelector('.project-name__dirty'), null, { timeout: 10000 })
  const file = fs.readdirSync(path.join(HOME, 'Projects')).find((f) => f.endsWith('.cland'))
  const saved = JSON.parse(fs.readFileSync(path.join(HOME, 'Projects', file), 'utf8'))
  assert.equal(saved.schemaVersion, 2, 'PM-022: saved with schema 2')
  const savedCut = saved.clips[clipId].visual.cutout
  assert.ok(savedCut && savedCut.enabled && savedCut.path, 'cutout saved')
  const legacy = JSON.parse(JSON.stringify(saved))
  legacy.id = 'legacy-project'
  legacy.name = 'Legacy LUT'
  legacy.schemaVersion = 1
  let rewrote = 0
  for (const sq of Object.values(legacy.sequences || {})) for (const k of Object.values(sq.clips)) if (k.visual?.lut?.presetId === lutId) { k.visual.lut.presetId = `user:${pack.value.name}/Redden.cube`; rewrote++ }
  assert.equal(rewrote, 1, 'the LUT clip lives in the compound sequence')
  const legacyPath = path.join(SP, 'Legacy LUT.cland')
  fs.writeFileSync(legacyPath, JSON.stringify(legacy))
  await mockOpen(app, [legacyPath])
  await send(app, 'openProject')
  await win.waitForFunction(() => window.__clPreview.editor.getState().project.name === 'Legacy LUT', null, { timeout: 15000 })
  const opened = await project()
  const inner = Object.values(opened.sequences).flatMap((s) => Object.values(s.clips)).find((k) => k.visual?.lut)
  assert.equal(inner.visual.lut.presetId, lutId, 'old path reference (to the renamed file) migrated to the stable id')
  assert.equal(opened.schemaVersion, 2, 'schema-1 file migrated')
  // MK-012 persisted through save + reopen.
  assert.equal(opened.clips[clipId].visual.cutout.enabled, true)
  bg = await pixel(0, 500, 50)
  assert.ok(bg[0] > 200 && bg[2] < 80, `reopened: cutout still on: ${bg}`)
  log('CO-011 stable LUT id: rename-safe, compound export, legacy ref migrated; MK-012 persisted')

  // ------------------------------------------------------------------ PM-022
  const newer = { ...legacy, id: 'future', name: 'From the future', schemaVersion: 99 }
  const newerPath = path.join(SP, 'Future.cland')
  fs.writeFileSync(newerPath, JSON.stringify(newer))
  fs.writeFileSync(`${newerPath}.bak`, JSON.stringify({ ...legacy, id: 'future', name: 'Old backup' }))
  await send(app, 'save')
  await win.waitForFunction(() => !document.querySelector('.project-name__dirty'), null, { timeout: 10000 })
  await mockOpen(app, [newerPath])
  await send(app, 'openProject')
  await win.waitForFunction(() => /saved by a newer version of CreatorLand.*Update CreatorLand/.test([...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' ')), null, { timeout: 15000 })
  assert.equal((await project()).name, 'Legacy LUT', 'current project stays open; neither the file nor its backup opened')
  assert.equal(JSON.parse(fs.readFileSync(newerPath, 'utf8')).schemaVersion, 99, 'newer file untouched')
  log('PM-022 newer project refused:', (await toasts()).match(/This project[^|]*/)[0])

  // ------------------------------------------------------------------ PR-020
  const labels = async () => P(() => {
    const out = []
    for (const b of document.querySelectorAll('.btn--primary, .icon-btn--primary, .ai-btn--primary')) {
      const cs = getComputedStyle(b)
      const stops = [...cs.backgroundImage.matchAll(/rgb\((\d+), (\d+), (\d+)\)/g)].map((m) => '#' + [m[1], m[2], m[3]].map((v) => Number(v).toString(16).padStart(2, '0')).join(''))
      const col = cs.color.match(/\d+/g).slice(0, 3).map((v) => Number(v).toString(16).padStart(2, '0')).join('')
      if (stops.length) out.push({ text: b.textContent.trim().slice(0, 20), color: '#' + col, stops })
    }
    return out
  })
  const check = async (mode) => {
    const ls = await labels()
    assert.ok(ls.length >= 1, 'primary buttons on screen')
    let min = 99
    for (const l of ls) for (const s of l.stops) min = Math.min(min, ratio(l.color, s))
    log(`PR-020 ${mode}: ${ls.length} accent buttons, min label contrast ${min.toFixed(2)}`)
    assert.ok(min >= 4.5, `${mode}: accent button labels ≥ 4.5:1 (${min.toFixed(2)})`)
  }
  await check('dark')
  await P(() => { document.documentElement.dataset.contrast = 'high' })
  await check('high contrast')
  await P(() => { delete document.documentElement.dataset.contrast })

  assert.deepEqual(errors.filter((e) => !/Autofill|ERR_FILE_NOT_FOUND|net::|DevTools/.test(e)), [], 'no page errors')
  await app.close()
  fs.rmSync(SP, { recursive: true, force: true })
  console.log('4B-FIXES E2E OK')
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
