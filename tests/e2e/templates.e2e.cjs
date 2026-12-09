/**
 * Edit templates end to end, through the real UI:
 *  1. Build an intro: red clip + green clip with a cross-dissolve, a scale
 *     keyframe and a title over them. Templates tab › name it › Intro › Save.
 *     The template file lands in <home>/Templates/Edit Templates.
 *  2. Clear the timeline, put an existing (yellow) video on it, import blue and
 *     magenta clips, click the template, fill both placeholders in the dialog,
 *     Add to timeline. The intro goes at 0 and pushes the yellow video right;
 *     the new clips keep the template's lengths, keyframes, transition and title,
 *     and the preview shows the NEW footage.
 *  3. Right-click a clip › Replace clip… swaps footage and keeps its length.
 *  4. A template whose placeholders are left empty keeps the sample footage.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/templates.e2e.cjs
 *        TEMPLATES_SHOTS=<dir> saves screenshots of the tab and the dialog.
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-templates-e2e-'))
const ff = require('ffmpeg-static')
const log = (...a) => console.log('STEP', ...a)
const W = 320
const H = 180
const F = (n) => path.join(SP, n)
const SHOTS = process.env.TEMPLATES_SHOTS
const make = (name, color, seconds) =>
  execFileSync(ff, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=${W}x${H}:r=30:d=${seconds}`, '-c:v', 'libx264', '-crf', '10', '-g', '15', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', F(name)])
make('red.mp4', 'red', 4)
make('green.mp4', 'green', 4)
make('yellow.mp4', 'yellow', 3)
make('blue.mp4', 'blue', 5)
make('magenta.mp4', 'magenta', 6)
const S = (s) => Math.round(s * 1e6)

;(async () => {
  const app = await _electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.'], env: { ...process.env, CREATORLAND_CACHE: F('cache'), CREATORLAND_HOME: F('home') } })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  await win.setViewportSize({ width: 1400, height: 860 }).catch(() => {})
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  const P = (fn, arg) => win.evaluate(fn, arg)
  const project = () => P(() => window.__clPreview.editor.getState().project)
  const importFiles = async (names) => {
    await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, names.map(F))
    await win.click('.library__tab:has-text("Media")')
    await win.click('text=Import')
    await win.waitForFunction((n) => Object.values(window.__clPreview.editor.getState().project.media).filter((m) => n.includes(m.name) && m.duration > 0).length === n.length, names, { timeout: 30000 })
  }
  const mediaId = async (name) => (await project()).media && Object.values((await project()).media).find((m) => m.name === name).id
  const rgb = async (t) => {
    for (let i = 0; ; i++) {
      const px = await P(([t, w, h]) => window.__clPreview.pixelAt(t, Math.round(w * 0.12), Math.round(h * 0.15)), [t, W, H])
      if (px[0] + px[1] + px[2] > 0 || i === 2) return px.slice(0, 3)
      log(`black exact render at ${t} µs, retrying`)
    }
  }
  const near = (px, want, tol = 40) => px.every((v, i) => Math.abs(v - want[i]) <= tol)

  // ---------- 1. Build and save an intro ----------
  await importFiles(['red.mp4', 'green.mp4'])
  await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = w; p.settings.height = h; p.settings.aspectPreset = 'custom'; p.settings.fps = 30 }), [W, H])
  const red = await mediaId('red.mp4')
  const green = await mediaId('green.mp4')
  // Place the two clips with the real "add to timeline" (double-click), then shape them.
  await win.dblclick('.media-card:has-text("red.mp4")')
  await win.waitForFunction(() => Object.keys(window.__clPreview.editor.getState().project.clips).length === 1)
  await win.dblclick('.media-card:has-text("green.mp4")')
  await win.waitForFunction(() => Object.keys(window.__clPreview.editor.getState().project.clips).length === 2)
  await P(() => {
    const s = window.__clPreview.editor.getState()
    const r = s.apply('shape intro', (p) => {
      const [a, b] = Object.values(p.clips).sort((x, y) => x.start - y.start)
      a.duration = 2_000_000
      b.start = 2_000_000
      b.trackId = a.trackId
      p.tracks = p.tracks.filter((t) => t.kind !== 'video' || Object.values(p.clips).some((c) => c.trackId === t.id))
      b.duration = 3_000_000
      a.keyframes['visual.transform.scale'] = [{ id: 'k1', time: 0, value: 1, easing: 'linear' }, { id: 'k2', time: 2_000_000, value: 1.25, easing: 'linear' }]
      p.transitions.trn_e2e = { id: 'trn_e2e', type: 'cross-dissolve', trackId: a.trackId, fromClipId: a.id, toClipId: b.id, duration: 500_000 }
    })
    if (!r.ok) throw new Error(r.error)
    s.setPlayhead(500_000)
  })
  await win.click('.library__tab:has-text("Text")')
  await win.click('.preset-card:has-text("Default text")')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'text'))
  await P(() => window.__clPreview.editor.getState().clearSelection())

  await win.click('.library__tab:has-text("Templates")')
  await win.waitForSelector('[data-testid="tpl-save-section"]')
  const toggles = await win.$$('[data-testid="tpl-slot-toggle"] input')
  assert.equal(toggles.length, 2, 'both video clips are listed')
  for (const t of toggles) assert.ok(await t.isChecked(), 'videos are placeholders by default')
  await win.fill('[data-testid="tpl-name"]', 'Game day intro')
  await win.click('[data-testid="tpl-kind-intro"]')
  if (SHOTS) await win.screenshot({ path: path.join(SHOTS, 'templates-tab-save.png') })
  await win.click('[data-testid="tpl-save"]')
  await win.waitForSelector('[data-testid="tpl-card"]')
  const dir = F('home/Templates/Edit Templates')
  const files = fs.readdirSync(dir)
  assert.equal(files.length, 1, 'one template file')
  const saved = JSON.parse(fs.readFileSync(path.join(dir, files[0]), 'utf8'))
  assert.equal(saved.name, 'Game day intro')
  assert.equal(saved.kind, 'intro')
  assert.equal(saved.slots.length, 2)
  assert.equal(Object.keys(saved.project.clips).length, 3)
  log('saved template', files[0])

  // ---------- 2. Use it in a "new" edit ----------
  await P(() => window.__clPreview.editor.getState().apply('clear', (p) => { p.clips = {}; p.transitions = {}; p.markers = [] }) && window.__clPreview.editor.getState().setPlayhead(0))
  await importFiles(['yellow.mp4', 'blue.mp4', 'magenta.mp4'])
  await win.dblclick('.media-card:has-text("yellow.mp4")')
  await win.waitForFunction(() => Object.keys(window.__clPreview.editor.getState().project.clips).length === 1)
  const yellowClip = Object.values((await project()).clips)[0].id
  await win.click('.library__tab:has-text("Templates")')
  await win.click('[data-testid="tpl-card"] .tpl-card__main')
  await win.waitForSelector('[data-testid="tpl-apply-dialog"]')
  assert.equal(await win.$eval('[data-testid="tpl-apply-where"]', (e) => e.value), 'start', 'an intro goes at the start')
  const blue = await mediaId('blue.mp4')
  const magenta = await mediaId('magenta.mp4')
  const selects = await win.$$('[data-testid="tpl-apply-slot"] select')
  assert.equal(selects.length, 2)
  await selects[0].selectOption(blue)
  await selects[1].selectOption(magenta)
  await win.waitForSelector(`[data-testid="tpl-apply-slot"][data-filled="${magenta}"]`)
  if (SHOTS) await win.screenshot({ path: path.join(SHOTS, 'templates-use-dialog.png') })
  await win.click('[data-testid="tpl-apply-confirm"]')
  await win.waitForSelector('[data-testid="tpl-apply-dialog"]', { state: 'detached' })

  let p = await project()
  const clips = Object.values(p.clips).sort((a, b) => a.start - b.start)
  log('after apply:', JSON.stringify(clips.map((c) => [c.type, c.start, c.duration, c.mediaId && p.media[c.mediaId].name, p.tracks.findIndex((t) => t.id === c.trackId)])))
  const vids = clips.filter((c) => c.type === 'video')
  assert.deepEqual(vids.map((c) => [p.media[c.mediaId].name, c.start, c.duration]), [['blue.mp4', 0, S(2)], ['magenta.mp4', S(2), S(3)], ['yellow.mp4', S(5.5), S(3)]])
  assert.equal(vids[2].id, yellowClip, 'existing video pushed right by the intro length (title runs to 5.5 s)')
  const mainId = p.tracks.filter((t) => t.kind === 'video' && !t.adjustment).pop().id
  assert.ok(vids.slice(0, 2).every((c) => c.trackId === mainId), 'intro footage on the main track')
  assert.deepEqual(vids[0].keyframes['visual.transform.scale'].map((k) => k.value), [1, 1.25], 'keyframes kept')
  const trs = Object.values(p.transitions)
  assert.equal(trs.length, 1)
  assert.deepEqual([trs[0].type, trs[0].fromClipId, trs[0].toClipId], ['cross-dissolve', vids[0].id, vids[1].id], 'transition kept between the new clips')
  assert.ok(clips.some((c) => c.type === 'text' && c.text.content === 'Default text'), 'title kept')
  assert.ok(!Object.values(p.media).some((m) => m.name === 'red.mp4' && Object.values(p.clips).some((c) => c.mediaId === m.id)), 'sample footage replaced')
  const at1 = await rgb(S(1))
  const at3 = await rgb(S(3.5))
  const at6 = await rgb(S(6.5))
  log('preview colours', at1, at3, at6)
  assert.ok(near(at1, [0, 0, 255]), `blue at 1 s: ${at1}`)
  assert.ok(near(at3, [255, 0, 255]), `magenta at 3.5 s: ${at3}`)
  assert.ok(near(at6, [255, 255, 0]), `yellow at 6.5 s: ${at6}`)

  // ---------- 3. Replace clip from the context menu ----------
  await P(() => window.__clPreview.editor.getState().setPlayhead(0))
  await win.click(`.clip[data-clip-id="${vids[1].id}"]`, { button: 'right' }).catch(async () => {
    // Fallback selector: clip elements carry data-start.
    await win.click(`.clip[data-start="${S(2)}"]`, { button: 'right' })
  })
  await win.click('text=Replace clip…')
  await win.waitForSelector('[data-testid="tpl-replace-dialog"]')
  await win.click(`[data-testid="tpl-replace-choice"][data-media-id="${green}"]`)
  await win.waitForSelector('[data-testid="tpl-replace-dialog"]', { state: 'detached' })
  p = await project()
  const replaced = p.clips[vids[1].id]
  assert.deepEqual([p.media[replaced.mediaId].name, replaced.start, replaced.duration], ['green.mp4', S(2), S(3)], 'replaced in place')
  assert.equal(Object.values(p.transitions).length, 1, 'transition survived the replace')
  const g = await rgb(S(3.5))
  assert.ok(near(g, [0, 128, 0]), `green after replace: ${g}`)

  // ---------- 4. Empty placeholders keep the sample footage ----------
  await win.click('[data-testid="tpl-card"] .tpl-card__main')
  await win.waitForSelector('[data-testid="tpl-apply-dialog"]')
  await win.selectOption('[data-testid="tpl-apply-where"]', 'end')
  await win.click('[data-testid="tpl-apply-confirm"]')
  await win.waitForSelector('[data-testid="tpl-apply-dialog"]', { state: 'detached' })
  p = await project()
  const tail = Object.values(p.clips).filter((c) => c.type === 'video' && c.start >= S(8.5)).sort((a, b) => a.start - b.start)
  assert.deepEqual(tail.map((c) => [p.media[c.mediaId].name, c.start]), [['red.mp4', S(8.5)], ['green.mp4', S(10.5)]], 'outro placement with sample footage')
  const r = await rgb(S(9.5))
  assert.ok(near(r, [255, 0, 0]), `sample red at 9.5 s: ${r}`)

  // Undo removes the whole template in one step.
  const before = Object.keys(p.clips).length
  await P(() => window.__clPreview.editor.getState().undo())
  assert.equal(Object.keys((await project()).clips).length, before - 3, 'one undo step')

  if (SHOTS) {
    await win.click('.library__tab:has-text("Templates")')
    await win.screenshot({ path: path.join(SHOTS, 'templates-tab.png') })
  }
  const bad = errors.filter((e) => !/Autofocus|DevTools/.test(e))
  assert.deepEqual(bad, [], 'no renderer errors')
  await app.close()
  console.log('templates e2e: OK')
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
