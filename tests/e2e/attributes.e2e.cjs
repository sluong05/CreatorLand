/**
 * Copy / paste attributes, Apply to all and multi-clip property editing in the
 * built app. Three clips of the same colour-bars file sit back to back. Clip A
 * gets an Adjust grade, a filter and a 120% scale; "Copy attributes" (clip
 * right-click menu) then Edit > Paste Attributes… on clip B with "Position,
 * size & crop" unticked must give B the same grade and filter (one undo step),
 * keep B's scale, and render B exactly like A in the preview (GPU = CPU) and in
 * exported stills. "Apply to all" in the Filter section copies the filter to
 * every clip on the track. With B and C selected the Properties panel shows the
 * shared sections, "—" for differing values, and an opacity change applies to
 * both as one undo step. The result is saved into the .cland file.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/attributes.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-attributes-e2e-'))
const HOME = path.join(SP, 'home')
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const W = 320
const H = 180
run(['-f', 'lavfi', '-i', `smptebars=s=${W}x${H}:r=30:d=2`, '-vf', 'format=yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:v', 'libx264', '-crf', '12', path.join(SP, 'bars.mp4')])

const log = (...a) => console.log('STEP', ...a)
const S = (s) => Math.round(s * 1e6)

;(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.'],
    env: { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: HOME, XDG_CONFIG_HOME: path.join(SP, 'config') }
  })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error' && !/ERR_|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  const first = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await first.getAttribute('data-testid')) === 'home-new-project') await first.click()
  await win.waitForSelector('.toolbar')
  const P = (fn, arg) => win.evaluate(fn, arg)
  await P(() => localStorage.removeItem('creatorland.pasteAttributes.groups.v1'))
  await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = w; p.settings.height = h; p.settings.fps = 30 }), [W, H])
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [path.join(SP, 'bars.mp4')])
  await win.click('text=Import')
  await win.waitForSelector('.media-card')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.media).some((m) => m.duration > 0), null, { timeout: 30000 })
  const setPlayhead = (t) => P((t) => window.__clPreview.editor.getState().setPlayhead(t), t)
  const clipsSorted = () => P(() => Object.values(window.__clPreview.editor.getState().project.clips).sort((a, b) => a.start - b.start))
  for (const t of [0, S(2), S(4)]) {
    const n = (await clipsSorted()).length
    await setPlayhead(t)
    await win.dblclick('.media-card:has-text("bars.mp4")')
    await win.waitForFunction((n) => Object.keys(window.__clPreview.editor.getState().project.clips).length === n + 1, n)
  }
  const [A, B, C] = (await clipsSorted()).map((c) => c.id)
  log('clips:', JSON.stringify((await clipsSorted()).map((c) => [c.start, c.duration, c.trackId])))
  assert.deepEqual((await clipsSorted()).map((c) => c.start), [0, S(2), S(4)], 'three clips back to back')
  const clip = (id) => P((id) => window.__clPreview.editor.getState().project.clips[id], id)
  const select = (ids) => P((ids) => window.__clPreview.editor.getState().select(ids), ids)
  const snap = (name, t, proc = 'auto') => P(([n, t, proc]) => window.__clPreview.snapshot(n, t, proc), [name, t, proc])
  const diff = (a, b) => P(([a, b]) => window.__clPreview.diffSnapshots(a, b), [a, b])
  const historyLen = () => P(() => window.__clPreview.editor.getState().history.past.length)
  const menu = (cmd) => app.evaluate(({ BrowserWindow }, cmd) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', cmd), cmd)

  // Plain B, before anything is pasted.
  await snap('a-plain', S(0.5))
  await snap('b-plain', S(2.5))
  assert.ok((await diff('a-plain', 'b-plain')).mean < 1, 'the same footage looks the same in A and B')

  // ---- 1. Give A a look: Adjust (brightness/contrast/saturation), a filter and 120% scale.
  const filterId = await P(() => window.__clPreview.editor.getState().apply('look', (p) => {
    const c = p.clips[Object.values(p.clips).sort((a, b) => a.start - b.start)[0].id]
    Object.assign(c.visual.adjustments, { brightness: 0.25, contrast: 0.3, saturation: -0.6, temperature: 0.4 })
    c.visual.filter = { presetId: 'peach', intensity: 0.9 }
  }))
  assert.ok(filterId.ok)
  // The graded look at 100% scale: what B must look like after pasting everything but the transform.
  await snap('a-look', S(0.5))
  assert.ok((await diff('a-look', 'a-plain')).mean > 5, 'A visibly graded')
  await P(() => window.__clPreview.editor.getState().apply('scale', (p) => {
    const c = Object.values(p.clips).sort((a, b) => a.start - b.start)[0]
    c.visual.transform.scaleX = 1.2
    c.visual.transform.scaleY = 1.2
  }))

  // ---- 2. Right-click A > Copy attributes; select B; Edit > Paste Attributes… ; untick the transform.
  await win.click(`[data-clip-id="${A}"]`, { button: 'right' })
  await win.click('.context-menu >> text=Copy attributes')
  await win.waitForSelector('text=Copied the attributes')
  await select([B])
  const before = await historyLen()
  await menu('pasteAttributes')
  await win.waitForSelector('[data-testid="paste-attributes-dialog"]')
  assert.equal(await win.isChecked('[data-testid="paste-attr-adjust"]'), true, 'Adjust ticked by default')
  assert.equal(await win.isChecked('[data-testid="paste-attr-filter"]'), true, 'Filter ticked by default')
  assert.equal(await win.isChecked('[data-testid="paste-attr-speed"]'), false, 'Speed unticked by default (it changes lengths)')
  await win.uncheck('[data-testid="paste-attr-transform"]')
  await win.screenshot({ path: path.join(SP, 'paste-dialog.png') })
  await win.click('[data-testid="paste-attr-confirm"]')
  await win.waitForSelector('[data-testid="paste-attributes-dialog"]', { state: 'detached' })
  let b = await clip(B)
  const a = await clip(A)
  assert.deepEqual(b.visual.adjustments, a.visual.adjustments, 'B has A’s adjustments')
  assert.deepEqual(b.visual.filter, a.visual.filter, 'B has A’s filter')
  assert.equal(b.visual.transform.scaleX, 1, 'transform unticked: B keeps its scale')
  assert.equal((await historyLen()) - before, 1, 'one undo step')
  log('pasted Adjust + Filter onto B, transform untouched, one undo step')

  // ---- 3. B renders exactly like A: preview GPU and CPU, and exported stills.
  const kind = await snap('b-gpu', S(2.5), 'auto')
  log('auto pixel path:', kind)
  assert.equal(await snap('b-cpu', S(2.5), 'cpu'), 'cpu')
  const ab = await diff('a-look', 'b-gpu')
  const gc = await diff('b-gpu', 'b-cpu')
  const changed = await diff('b-gpu', 'b-plain')
  log(`preview: A vs B mean ${ab.mean.toFixed(2)} p99 ${ab.p99}; B GPU vs CPU mean ${gc.mean.toFixed(2)}; B vs before ${changed.mean.toFixed(1)}`)
  assert.ok(ab.mean < 1 && ab.p99 <= 6, `A and B render the same ${JSON.stringify(ab)}`)
  assert.ok(gc.mean < 1.5 && gc.p99 <= 16, `GPU = CPU for B ${JSON.stringify(gc)}`)
  assert.ok(changed.mean > 5, 'B changed by the paste')

  const exportStill = async (name, t) => {
    const out = path.join(SP, `${name}.png`)
    await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, out)
    const r = await P(async ([t, name]) => {
      const p = window.__clExport.project()
      const s = { ...window.__clExport.defaults(0, t + 33334), format: 'png', frameMode: 'single', range: { start: t, end: t + 33334 } }
      const outPath = await window.creatorland.export.chooseOutput(name, 'png')
      return window.creatorland.export.start(p, { ...s, outputPath: outPath })
    }, [t, name])
    assert.ok(r.ok, r.error)
    for (let i = 0; ; i++) {
      const h = await P(async (n) => (await window.creatorland.export.list()).history.find((j) => j.name.startsWith(n)), name)
      if (h) {
        assert.equal(h.state, 'done', h.error)
        break
      }
      if (i > 400) throw new Error('export timed out')
      await win.waitForTimeout(250)
    }
    return execFileSync(ff, ['-v', 'error', '-i', out, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 28 })
  }
  const meanDiff = (x, y) => {
    let sum = 0
    for (let i = 0; i < x.length; i++) if ((i & 3) !== 3) sum += Math.abs(x[i] - y[i])
    return sum / (x.length * 0.75)
  }
  // Export A at 100% scale (scale change undone afterwards) so A and B frames are comparable.
  await P(() => window.__clPreview.editor.getState().apply('scale back', (p) => { const c = Object.values(p.clips).sort((a, b) => a.start - b.start)[0]; c.visual.transform.scaleX = 1; c.visual.transform.scaleY = 1 }))
  const stillA = await exportStill('still-a', S(0.5))
  await P(() => window.__clPreview.editor.getState().undo())
  const stillB = await exportStill('still-b', S(2.5))
  const refB = Buffer.from((await P((t) => window.__clExport.renderFrame(t, 1), S(2.5))).rgba, 'base64')
  const exAB = meanDiff(stillA, stillB)
  const exPrev = meanDiff(stillB, refB)
  log(`export: still A vs still B mean ${exAB.toFixed(2)}; still B vs preview render ${exPrev.toFixed(2)}`)
  assert.ok(exAB < 1, 'exported A and B frames match')
  assert.ok(exPrev < 0.5, 'exported B equals the preview render')

  // ---- 4. Undo / redo the paste.
  await P(() => window.__clPreview.editor.getState().undo())
  assert.equal((await clip(B)).visual.filter, null, 'undo removes the pasted filter')
  await P(() => window.__clPreview.editor.getState().redo())
  assert.deepEqual((await clip(B)).visual.filter, a.visual.filter, 'redo restores it')

  // Last choice is remembered: transform stays unticked next time.
  await select([C])
  await menu('pasteAttributes')
  await win.waitForSelector('[data-testid="paste-attributes-dialog"]')
  assert.equal(await win.isChecked('[data-testid="paste-attr-transform"]'), false, 'remembers the last choice')
  await win.keyboard.press('Escape')
  await win.waitForSelector('[data-testid="paste-attributes-dialog"]', { state: 'detached' })
  assert.equal((await clip(C)).visual.filter, null, 'cancel pastes nothing')

  // Menu items carry the shortcuts.
  const accels = await app.evaluate(({ Menu }) => {
    const out = {}
    const walk = (items) => items.forEach((i) => { if (/Attributes/.test(i.label)) out[i.label] = i.accelerator; if (i.submenu) walk(i.submenu.items) })
    walk(Menu.getApplicationMenu().items)
    return out
  })
  assert.deepEqual(accels, { 'Copy Attributes': 'CmdOrCtrl+Alt+C', 'Paste Attributes…': 'CmdOrCtrl+Alt+V' })
  await select([A])
  await menu('copyAttributes')
  await win.waitForSelector('text=Copied the attributes of')

  // ---- 5. Apply to all (Filter section of A): C gets the filter too; one undo step.
  await win.waitForSelector('[data-testid="apply-all-filter"]')
  const h0 = await historyLen()
  await win.click('[data-testid="apply-all-filter"]')
  await win.waitForFunction((id) => !!window.__clPreview.editor.getState().project.clips[id].visual.filter, C)
  assert.deepEqual((await clip(C)).visual.filter, a.visual.filter, 'Apply to all set the filter on C')
  assert.equal((await clip(C)).visual.adjustments.brightness, 0, 'only the filter group')
  assert.equal((await historyLen()) - h0, 1, 'one undo step')
  log('Apply to all: filter on every clip of the track')

  // ---- 6. Multi-clip editing: B and C selected.
  await select([B, C])
  await win.waitForSelector('[data-testid="multi-clip-properties"]')
  assert.ok(!(await win.locator('text=Multi-clip editing arrives').count()), 'placeholder gone')
  assert.equal(await win.getAttribute('[data-testid="multi-adjust-brightness"]', 'data-mixed'), 'true', 'differing brightness shows as mixed')
  assert.equal(await win.locator('[data-testid="multi-adjust-brightness"] + span').textContent(), '—')
  assert.equal(await win.inputValue('[data-testid="multi-filter-preset"]'), 'peach', 'shared filter shown')
  const h1 = await historyLen()
  await win.locator('[data-testid="multi-opacity"]').fill('0.5')
  await win.waitForFunction(([b, c]) => {
    const p = window.__clPreview.editor.getState().project
    return p.clips[b].visual.opacity === 0.5 && p.clips[c].visual.opacity === 0.5
  }, [B, C])
  assert.equal((await historyLen()) - h1, 1, 'multi edit is one undo step')
  assert.equal((await clip(A)).visual.opacity, 1, 'unselected A untouched')
  await win.selectOption('[data-testid="multi-animationIn"]', 'fade')
  assert.equal((await clip(B)).visual.animationIn.preset, 'fade')
  assert.equal((await clip(C)).visual.animationIn.preset, 'fade')
  await win.click('[data-testid="multi-mute"]')
  assert.ok((await clip(B)).audio.muted && (await clip(C)).audio.muted, 'mute both')
  await win.screenshot({ path: path.join(SP, 'multi-clip.png') })
  await P(() => { const s = window.__clPreview.editor.getState(); s.undo(); s.undo() })
  b = await clip(B)
  assert.equal(b.audio.muted, false)
  assert.equal(b.visual.animationIn, null)
  assert.equal(b.visual.opacity, 0.5, 'two undos leave the opacity change')
  await P(() => window.__clPreview.editor.getState().undo())
  assert.equal((await clip(B)).visual.opacity, 1)
  assert.equal((await clip(C)).visual.opacity, 1, 'one undo reverts both clips')
  log('multi-clip editing: mixed values, shared edits, single undo steps')

  // ---- 7. Saved into the project file.
  await P(() => window.__clPreview.editor.getState().apply('name', (p) => { p.name = 'Attr Test' }))
  await menu('save')
  const file = path.join(HOME, 'Projects', 'Attr Test.cland')
  for (let i = 0; i < 40 && !fs.existsSync(file); i++) await win.waitForTimeout(250)
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.deepEqual(saved.clips[B].visual.adjustments, a.visual.adjustments)
  assert.deepEqual(saved.clips[C].visual.filter, a.visual.filter)
  log('pasted attributes saved in .cland')

  assert.deepEqual(errors, [], 'no renderer errors')
  console.log('PASS attributes e2e', SP)
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 5000))])
  process.exit(0)
})().catch((e) => {
  console.error('FAIL', e.stack || e.message)
  process.exit(1)
})
