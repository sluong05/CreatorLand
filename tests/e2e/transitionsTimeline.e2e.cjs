/**
 * Transitions on the timeline and library drag and drop (stream 1c).
 *
 * Three flat-colour clips (A red 0–3 s, B green 3–6 s, C blue 6–9 s):
 *  - drag "Dissolve" from the Transitions tab onto the A|B cut (the drop
 *    highlights that cut; the playhead sits at the other cut);
 *  - a badge appears on the cut; clicking selects it and opens Transition
 *    properties; the duration field and dragging the badge's edge change the
 *    duration (one undo step each) and the rendered window follows;
 *  - style picker, Apply to all cuts (properties and library card menu);
 *  - Delete removes the selected transition (a hard cut in the render), the
 *    badge's context menu removes too;
 *  - the export has the transition where the preview has it, and a hard cut
 *    where it was removed;
 *  - effects / filters dropped on a clip apply to that clip only; a sticker,
 *    text and a text template dropped on the timeline land at the drop time.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/transitionsTimeline.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-trtl-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const log = (...a) => console.log('STEP', ...a)
const W = 320
const H = 180
const F = (n) => path.join(SP, n)
const tag = ['-vf', 'format=yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:v', 'libx264', '-crf', '4', '-g', '30']
for (const [n, c] of [['a', 'red'], ['b', 'lime'], ['c', 'blue']]) run(['-f', 'lavfi', '-i', `color=c=${c}:s=${W}x${H}:r=30:d=4`, ...tag, F(`${n}.mp4`)])
const S = (s) => Math.round(s * 1e6)

;(async () => {
  const app = await _electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.'], env: { ...process.env, CREATORLAND_CACHE: F('cache'), CREATORLAND_HOME: F('home') } })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  const P = (fn, arg) => win.evaluate(fn, arg)
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [F('a.mp4'), F('b.mp4'), F('c.mp4')])
  await win.click('text=Import')
  await win.waitForSelector('.media-card >> nth=2')
  await win.waitForFunction(() => {
    const m = Object.values(window.__clPreview.editor.getState().project.media)
    return m.length === 3 && m.every((x) => x.duration > 0)
  }, null, { timeout: 30000 })
  await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = w; p.settings.height = h; p.settings.aspectPreset = '16:9'; p.settings.fps = 30 }), [W, H])
  for (const n of ['a', 'b', 'c']) await win.dblclick(`.media-card:has-text("${n}.mp4")`)
  await win.waitForFunction(() => Object.keys(window.__clPreview.editor.getState().project.clips).length === 3)
  const ids = await P(() => {
    const ed = window.__clPreview.editor.getState()
    ed.apply('layout', (p) => {
      const cs = Object.values(p.clips).sort((x, y) => x.name.localeCompare(y.name))
      const main = p.tracks.filter((t) => t.kind === 'video').pop().id
      cs.forEach((c, i) => {
        c.trackId = main
        c.start = i * 3_000_000
        c.duration = 3_000_000
      })
    })
    ed.setZoom(60)
    return Object.values(window.__clPreview.editor.getState().project.clips).sort((x, y) => x.start - y.start).map((c) => c.id)
  })
  const [A, B, C] = ids
  const st = (fn, arg) => P(new Function('arg', `const s = window.__clPreview.editor.getState(); return (${fn})(s, arg)`), arg)
  const transitions = () => st((s) => Object.values(s.project.transitions).sort((a, b) => a.duration - b.duration))
  const undoDepth = () => st((s) => s.history.past.length)
  const pixel = async (t) => {
    for (let i = 0; ; i++) {
      const px = await P(([t, w, h]) => window.__clPreview.pixelAt(t, w / 2, h / 2), [t, W, H])
      if (px[0] + px[1] + px[2] > 0 || i === 2) return px
    }
  }
  const lanes = await win.$('.timeline__lanes')
  const xAt = async (t) => (await lanes.boundingBox()).x + (t / 1e6) * (await st((s) => s.pxPerSecond))
  const laneY = async (trackId) => {
    const b = await (await win.$(`.lane[data-track-id="${trackId}"]`)).boundingBox()
    return b.y + b.height / 2
  }
  const mainTrack = await st((s, a) => s.project.clips[a].trackId, A)
  // Toasts sit over the bottom of the timeline: wait them out before clicking there.
  const noToasts = () => win.waitForFunction(() => !document.querySelector('.toast'), null, { timeout: 20000 })
  const tab = (name) => win.click(`.library__tab:has-text("${name}")`)
  /** HTML5 drag of a library card onto the timeline at (x, y); returns the hint shown during dragover. */
  const dragCard = async (card, x, y, hintSel) => {
    const dt = await win.evaluateHandle(() => new DataTransfer())
    await win.dispatchEvent(card, 'dragstart', { dataTransfer: dt })
    await win.dispatchEvent('.timeline__scroll', 'dragover', { dataTransfer: dt, clientX: x, clientY: y })
    let hint = null
    if (hintSel) {
      const h = await win.waitForSelector(hintSel, { timeout: 3000 })
      hint = { at: await h.getAttribute('data-at'), clip: await h.getAttribute('data-clip-id') }
    }
    await win.dispatchEvent('.timeline__scroll', 'drop', { dataTransfer: dt, clientX: x, clientY: y })
    await win.dispatchEvent(card, 'dragend', { dataTransfer: dt })
    return hint
  }

  await pixel(S(1)) // warm-up: the first exact render can come back before the decoder has a frame

  // ---- 1. Drag Dissolve onto the A|B cut (playhead parked at the B|C cut).
  await st((s) => { s.clearSelection(); s.setPlayhead(6_000_000) })
  await tab('Transitions')
  const y0 = await laneY(mainTrack)
  const hint = await dragCard('[data-testid="transition-cross-dissolve"]', (await xAt(S(3))) + 12, y0, '[data-testid="drop-cut"]')
  assert.equal(hint.at, String(S(3)), 'the A|B cut is highlighted while dragging')
  let trs = await transitions()
  assert.equal(trs.length, 1, 'one transition')
  assert.deepEqual([trs[0].fromClipId, trs[0].toClipId, trs[0].type, trs[0].duration], [A, B, 'cross-dissolve', S(0.8)], 'dropped on A|B, not at the playhead')
  assert.equal(await st((s) => s.selection.transitionId), trs[0].id, 'the new transition is selected')
  log('dragged Dissolve onto the A|B cut')

  // ---- 2. Badge on the cut; click selects; properties show.
  await win.waitForSelector('[data-testid="transition-badge"]')
  const badge = await (await win.$('[data-testid="transition-badge"]')).boundingBox()
  assert.ok(Math.abs(badge.x + badge.width / 2 - (await xAt(S(3)))) <= 2, 'badge centred on the cut')
  assert.ok(Math.abs(badge.width - 0.8 * 60) <= 2, `badge as wide as the transition (${badge.width})`)
  await st((s) => s.clearSelection())
  await win.mouse.click(badge.x + badge.width / 2, badge.y + badge.height / 2)
  assert.equal(await st((s) => s.selection.transitionId), trs[0].id, 'click selects the transition')
  await win.waitForSelector('[data-testid="transition-properties"]')
  // Preview: inside the 0.8 s window both clips show, outside only A.
  let mid = await pixel(S(3))
  assert.ok(mid[0] > 60 && mid[1] > 60, `dissolve at the cut blends red and green: ${mid}`)
  let pre = await pixel(S(2.5))
  assert.ok(pre[0] > 200 && pre[1] < 30, `before the window only A: ${pre}`)
  log('badge selects; preview blends at the cut', mid, pre)

  // ---- 3. Duration field: 1.5 s, one undo step; the render window widens.
  let d0 = await undoDepth()
  const field = await win.$('[data-testid="transition-duration"] input')
  await field.fill('1.5')
  await field.press('Enter')
  await P(() => document.activeElement && document.activeElement.blur())
  trs = await transitions()
  assert.equal(trs[0].duration, S(1.5), 'duration typed')
  assert.equal((await undoDepth()) - d0, 1, 'one undo step')
  pre = await pixel(S(2.5))
  assert.ok(pre[1] > 25, `2.5 s is now inside the 1.5 s window: ${pre}`)
  log('duration field 1.5 s; window widened', pre)

  // ---- 4. Drag the badge's end edge 30 px right: +1 s, clamped to 3 s max; one undo step.
  d0 = await undoDepth()
  let bb = await (await win.$('[data-testid="transition-badge"]')).boundingBox()
  await win.mouse.move(bb.x + bb.width - 2, bb.y + bb.height / 2)
  await win.mouse.down()
  for (let i = 1; i <= 6; i++) await win.mouse.move(bb.x + bb.width - 2 + i * 5, bb.y + bb.height / 2)
  await win.mouse.up()
  trs = await transitions()
  assert.ok(Math.abs(trs[0].duration - S(2.5)) <= S(0.1), `edge drag lengthens it (${trs[0].duration})`)
  assert.equal((await undoDepth()) - d0, 1, 'edge drag is one undo step')
  bb = await (await win.$('[data-testid="transition-badge"]')).boundingBox()
  await win.mouse.move(bb.x + bb.width - 2, bb.y + bb.height / 2)
  await win.mouse.down()
  await win.mouse.move(bb.x + bb.width + 200, bb.y + bb.height / 2)
  await win.mouse.up()
  assert.equal((await transitions())[0].duration, S(3), 'clamped to the shorter clip (3 s)')
  await st((s) => { s.undo(); s.undo() })
  assert.equal((await transitions())[0].duration, S(1.5), 'undo restores 1.5 s')
  log('edge drag changes the duration (clamped), undoable')

  // ---- 5. Style picker.
  await win.selectOption('[data-testid="transition-style"]', 'iris')
  assert.equal((await transitions())[0].type, 'iris')
  await st((s) => s.undo())
  assert.equal((await transitions())[0].type, 'cross-dissolve')

  // ---- 6. Apply to all cuts (properties): both cuts, one undo step.
  await st((s, id) => s.selectTransition(id), trs[0].id)
  d0 = await undoDepth()
  await win.click('[data-testid="transition-apply-all"]')
  trs = await transitions()
  assert.equal(trs.length, 2, 'two cuts, two transitions')
  assert.ok(trs.every((t) => t.type === 'cross-dissolve' && t.duration === S(1.5)), JSON.stringify(trs))
  assert.equal((await undoDepth()) - d0, 1, 'apply to all is one undo step')
  await win.waitForFunction(() => document.querySelectorAll('[data-testid="transition-badge"]').length === 2)
  log('apply to all cuts')

  // ---- 7. Delete key removes the selected (B|C) transition: hard cut there.
  const bc = trs.find((t) => t.fromClipId === B)
  const bcBadge = await (await win.$(`[data-transition-id="${bc.id}"]`)).boundingBox()
  await noToasts()
  await win.mouse.click(bcBadge.x + bcBadge.width / 2, bcBadge.y + bcBadge.height / 2)
  assert.equal(await st((s) => s.selection.transitionId), bc.id)
  d0 = await undoDepth()
  await win.keyboard.press('Delete')
  trs = await transitions()
  assert.equal(trs.length, 1, 'Delete removed it')
  assert.equal(trs[0].fromClipId, A, 'the A|B transition stays')
  assert.equal((await undoDepth()) - d0, 1, 'one undo step')
  assert.equal(await st((s) => Object.keys(s.project.clips).length), 3, 'no clip deleted')
  const g = await pixel(S(5.9))
  const bl = await pixel(S(6.1))
  assert.ok(g[1] > 200 && g[2] < 30, `hard cut: green before 6 s (${g})`)
  assert.ok(bl[2] > 200 && bl[1] < 30, `hard cut: blue after 6 s (${bl})`)
  log('Delete removes the selected transition; preview shows a hard cut', g, bl)

  // ---- 8. Context menu: Remove transition; undo brings it back.
  await noToasts()
  const abBadge = await (await win.$('[data-testid="transition-badge"]')).boundingBox()
  await win.mouse.click(abBadge.x + abBadge.width / 2, abBadge.y + abBadge.height / 2, { button: 'right' })
  await win.click('.context-menu >> text=Remove transition')
  assert.equal((await transitions()).length, 0, 'context menu removed it')
  await st((s) => s.undo())
  assert.equal((await transitions()).length, 1, 'undo restores it')
  log('context menu remove + undo')

  // ---- 9. Export: transition at A|B like the preview, hard cut at B|C.
  const out = F('out.mp4')
  await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, out)
  const r = await P(async () => {
    const p = window.__clExport.project()
    const s = { ...window.__clExport.defaults(0, 9_000_000), fps: 30, encoderSpeed: 'fast', includeAudio: false }
    const outPath = await window.creatorland.export.chooseOutput('out', s.format)
    return window.creatorland.export.start(p, { ...s, outputPath: outPath })
  })
  assert.ok(r.ok, r.error)
  for (const t0 = Date.now(); ; ) {
    const job = await P(() => window.creatorland.export.list().then((r) => r.history.find((j) => j.name === 'out.mp4') ?? null))
    if (job) {
      assert.equal(job.state, 'done', job.error)
      break
    }
    if (Date.now() - t0 > 240000) throw new Error('export timed out')
    await new Promise((r) => setTimeout(r, 300))
  }
  const raw = execFileSync(ff, ['-v', 'error', '-i', out, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 30 })
  const epx = (frame) => {
    const i = (frame * W * H + (H / 2) * W + W / 2) * 4
    return [raw[i], raw[i + 1], raw[i + 2]]
  }
  for (const f of [72, 90, 105]) {
    const want = await pixel(Math.round((f * 1e6) / 30))
    const got = epx(f)
    assert.ok(got.every((v, k) => Math.abs(v - want[k]) <= 16), `export frame ${f} ${got} matches the preview ${want}`)
  }
  assert.ok(epx(72)[1] > 25 && epx(72)[0] > 60, `export: 2.4 s inside the 1.5 s dissolve (${epx(72)})`)
  assert.ok(epx(177)[1] > 200 && epx(177)[2] < 30 && epx(183)[2] > 200 && epx(183)[1] < 30, `export: hard cut at 6 s (${epx(177)} / ${epx(183)})`)
  log('export matches: dissolve at 3 s, hard cut at 6 s', epx(72), epx(90), epx(177), epx(183))

  // ---- 10. Library card menu: Apply to all cuts (main track), one undo step.
  await st((s, a) => s.select([a]), A)
  d0 = await undoDepth()
  await win.click('[data-testid="transition-fade-black"]', { button: 'right' })
  await win.click('.context-menu >> text=Apply to all cuts')
  trs = await transitions()
  assert.equal(trs.length, 2)
  assert.ok(trs.every((t) => t.type === 'fade-black'), 'library apply to all')
  assert.equal((await undoDepth()) - d0, 1)
  await st((s) => s.undo())
  log('library card menu: apply to all cuts')

  // ---- 11. Effect dropped on B applies to B only; filter dropped on C applies to C only.
  await st((s) => s.clearSelection())
  await tab('Effects')
  let h = await dragCard('[data-testid="effect-grayscale"]', await xAt(S(4.5)), y0, '[data-testid="drop-clip"]')
  assert.equal(h.clip, B, 'clip B highlighted')
  const fx = await st((s, ids) => ids.map((id) => s.project.clips[id].visual.effects.map((e) => e.type)), ids)
  assert.deepEqual(fx, [[], ['grayscale'], []], 'effect on B only')
  await tab('Filters')
  const filterCard = await win.$('.fx-grid [data-testid^="filter-"]:not([data-testid="filter-none"])')
  const filterId = (await filterCard.getAttribute('data-testid')).slice('filter-'.length)
  h = await dragCard('.fx-grid [data-testid^="filter-"]:not([data-testid="filter-none"])', await xAt(S(7)), y0, '[data-testid="drop-clip"]')
  assert.equal(h.clip, C)
  const filters = await st((s, ids) => ids.map((id) => s.project.clips[id].visual.filter?.presetId ?? null), ids)
  assert.deepEqual(filters, [null, null, filterId], 'filter on C only')
  // Dropping an effect on empty space makes it its own segment (FX-004, batch 2); undo removes it.
  await tab('Effects')
  await dragCard('[data-testid="effect-grayscale"]', await xAt(S(12)), y0)
  const seg = await st((s) => Object.values(s.project.clips).find((c) => c.type === 'adjustment'))
  assert.ok(seg && seg.start === S(12) && seg.visual.effects[0].type === 'grayscale', 'effect dropped off a clip becomes a segment')
  await st((s) => s.undo())
  assert.equal(await st((s) => Object.values(s.project.clips).reduce((n, c) => n + c.visual.effects.length, 0)), 1, 'segment undone')
  log('effect and filter drops hit the clip under the pointer', filterId)

  // ---- 12. Sticker onto V2 at 1 s; text onto the timeline at 5 s; template at 7 s.
  await win.click('button:has-text("Video track")')
  const v2 = await st((s) => s.project.tracks[0].id)
  const yV2 = await laneY(v2)
  await tab('Stickers')
  const before = await st((s) => Object.keys(s.project.clips))
  h = await dragCard('.fx-grid--stickers [data-testid^="sticker-"]', await xAt(S(1)), yV2, '[data-testid="drop-spot"]')
  assert.equal(h.at, String(S(1)))
  await win.waitForFunction((n) => Object.keys(window.__clPreview.editor.getState().project.clips).length === n + 1, before.length, { timeout: 20000 })
  const sticker = await st((s, before) => Object.values(s.project.clips).find((c) => !before.includes(c.id)), before)
  assert.equal(sticker.start, S(1), 'sticker at the drop time')
  assert.equal(sticker.trackId, v2, 'sticker on the dropped-on track')
  await tab('Text')
  await dragCard('[data-testid="text-preset-default"]', await xAt(S(5)), yV2, '[data-testid="drop-spot"]')
  const text = await st((s) => Object.values(s.project.clips).find((c) => c.type === 'text'))
  assert.ok(text, 'text clip added')
  assert.equal(text.start, S(5), 'text at the drop time')
  const tplCard = '.template-card[data-testid^="template-"]'
  await win.waitForSelector(tplCard)
  const n0 = await st((s) => Object.keys(s.project.clips).length)
  await dragCard(tplCard, await xAt(S(7)), yV2)
  const added = await st((s, n0) => Object.values(s.project.clips).slice(n0), n0)
  assert.ok(added.length >= 1, 'template clips added')
  assert.equal(Math.min(...added.map((c) => c.start)), S(7), 'template at the drop time')
  log('sticker, text and template dropped at the pointer', sticker.start, text.start)

  assert.deepEqual(errors, [], 'no renderer errors')
  log('ALL PASSED', SP)
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 5000))])
  process.exit(0)
})().catch((e) => { console.error('FAIL', e.stack || e.message); process.exit(1) })
