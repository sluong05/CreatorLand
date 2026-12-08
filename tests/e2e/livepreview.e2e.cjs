/**
 * Live effect previews in the built app:
 *  - hovering an effect / filter card shows it on the clip in the player,
 *    without changing the project or adding an undo step; leaving restores it;
 *  - animated effects keep moving in the paused player and on the hovered card;
 *  - card thumbnails come from the user's clip, transition cards from the two
 *    clips at the cut;
 *  - clicking still adds the effect (to the clip under the playhead when
 *    nothing is selected).
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/livepreview.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const path = require('path')
const assert = require('assert')
const { execFileSync } = require('child_process')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-live-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const F = (n) => path.join(SP, n)
const W = 640
const H = 360
run(['-f', 'lavfi', '-i', `testsrc2=s=${W}x${H}:r=30:d=3`, '-pix_fmt', 'yuv420p', F('a.mp4')])
run(['-f', 'lavfi', '-i', `smptebars=s=${W}x${H}:r=30:d=3`, '-pix_fmt', 'yuv420p', F('b.mp4')])
const log = (...a) => console.log('STEP', ...a)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

;(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.'],
    env: { ...process.env, CREATORLAND_CACHE: F('cache'), CREATORLAND_HOME: F('home') }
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
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [F('a.mp4'), F('b.mp4')])
  await win.click('text=Import')
  await win.waitForSelector('.media-card >> nth=1')
  await win.waitForFunction(() => {
    const m = Object.values(window.__clPreview.editor.getState().project.media)
    return m.length === 2 && m.every((x) => x.duration > 0)
  }, null, { timeout: 30000 })
  await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = w; p.settings.height = h; p.settings.aspectPreset = '16:9'; p.settings.fps = 30 }), [W, H])
  await win.dblclick('.media-card:has-text("a.mp4")')
  await win.dblclick('.media-card:has-text("b.mp4")')
  // A then B back to back on one track (a cut at 3 s).
  const ids = await P(() => {
    const ed = window.__clPreview.editor.getState()
    const order = Object.values(ed.project.clips).map((c) => c.id)
    ed.apply('layout', (p) => {
      const [a, b] = order.map((id) => p.clips[id]).sort((x, y) => (x.mediaId < y.mediaId ? -1 : 1))
      const byName = (c) => p.media[c.mediaId].name
      const A = byName(a).startsWith('a') ? a : b
      const B = A === a ? b : a
      A.start = 0
      A.duration = 3_000_000
      B.trackId = A.trackId
      B.start = 3_000_000
      B.duration = 3_000_000
    })
    const cs = Object.values(window.__clPreview.editor.getState().project.clips).sort((x, y) => x.start - y.start)
    return cs.map((c) => c.id)
  })
  assert.equal(ids.length, 2)
  const cutTime = await P((id) => { const c = window.__clPreview.editor.getState().project.clips[id]; return c.start + c.duration }, ids[0])
  // Paused on clip A, nothing selected.
  await P(() => { const s = window.__clPreview.editor.getState(); s.clearSelection(); s.setPlayhead(1_000_000) })
  const undoDepth = () => P(() => window.__clPreview.editor.getState().history.past.length)
  const projectRef = () => P(() => JSON.stringify(window.__clPreview.editor.getState().project.clips))
  /** Downscaled copy of the live player canvas, stored under `name`. */
  const grab = (name) => P((name) => {
    const src = document.querySelector('[data-testid="preview-canvas"]')
    const c = document.createElement('canvas')
    c.width = 160
    c.height = 90
    const g = c.getContext('2d', { willReadFrequently: true })
    g.drawImage(src, 0, 0, 160, 90)
    ;(window.__grabs ??= {})[name] = Array.from(g.getImageData(0, 0, 160, 90).data)
  }, name)
  const diff = (a, b) => P(([a, b]) => {
    const x = window.__grabs[a]
    const y = window.__grabs[b]
    let s = 0
    let n = 0
    for (let i = 0; i < x.length; i++) if ((i & 3) !== 3) { s += Math.abs(x[i] - y[i]); n++ }
    return s / n
  }, [a, b])
  await sleep(1200)
  await grab('base')
  await sleep(300)
  await grab('base2')
  assert.ok((await diff('base', 'base2')) < 1, 'paused player is stable')
  const depth0 = await undoDepth()
  const clips0 = await projectRef()

  // ---- 1. Effect hover preview in the player.
  await win.click('.library__tab:has-text("Effects")')
  await win.waitForSelector('[data-testid="effect-invert"]')
  await win.waitForFunction(() => window.__clLiveThumbs().fromClip, null, { timeout: 15000 })
  log('effect thumbnails come from the clip', JSON.stringify(await P(() => window.__clLiveThumbs())))
  await win.hover('[data-testid="effect-invert"]')
  await sleep(600)
  await grab('invert')
  await win.screenshot({ path: F('hover-invert.png') })
  const dInv = await diff('base', 'invert')
  assert.ok(dInv > 40, `hovering Invert changes the player (${dInv.toFixed(1)})`)
  assert.equal(await undoDepth(), depth0, 'hover adds no undo step')
  assert.equal(await projectRef(), clips0, 'hover does not change the project')
  // Leaving restores the frame.
  await win.mouse.move(5, 5)
  await sleep(500)
  await grab('after')
  const dBack = await diff('base', 'after')
  assert.ok(dBack < 1, `leaving the card restores the player (${dBack.toFixed(2)})`)
  log(`hover Invert: player changed by ${dInv.toFixed(1)}, restored to ${dBack.toFixed(2)}, no undo step`)

  // ---- 2. Animated effects move while paused (player + card).
  for (const type of ['shake', 'glitch']) {
    await win.hover(`[data-testid="effect-${type}"]`)
    await sleep(500)
    await win.waitForSelector(`[data-testid="effect-${type}"] [data-testid="fx-card-live"]`)
    const card = () => P((type) => {
      const c = document.querySelector(`[data-testid="effect-${type}"] canvas`)
      return Array.from(c.getContext('2d').getImageData(0, 0, c.width, c.height).data.filter((_, i) => i % 16 === 0))
    }, type)
    await grab(`${type}1`)
    const c1 = await card()
    await sleep(370)
    await grab(`${type}2`)
    const c2 = await card()
    const dPlayer = await diff(`${type}1`, `${type}2`)
    const dCard = c1.reduce((s, v, i) => s + Math.abs(v - c2[i]), 0) / c1.length
    assert.ok(dPlayer > 1, `${type}: paused player animates (${dPlayer.toFixed(2)})`)
    assert.ok(dCard > 1, `${type}: hovered card animates (${dCard.toFixed(2)})`)
    assert.equal(await undoDepth(), depth0)
    log(`${type}: player frames differ by ${dPlayer.toFixed(1)}, card frames by ${dCard.toFixed(1)}`)
  }
  await win.mouse.move(5, 5)
  await sleep(400)

  // ---- 3. Filter hover preview.
  await win.click('.library__tab:has-text("Filters")')
  await win.waitForSelector('[data-testid="filter-mono"]')
  await win.hover('[data-testid="filter-mono"]')
  await sleep(600)
  await grab('mono')
  await win.screenshot({ path: F('hover-filter.png') })
  const dMono = await diff('base', 'mono')
  assert.ok(dMono > 5, `hovering a filter changes the player (${dMono.toFixed(1)})`)
  const sat = (name) => P((name) => {
    const d = window.__grabs[name]
    let s = 0
    for (let i = 0; i < d.length; i += 4) s += Math.abs(d[i] - d[i + 1]) + Math.abs(d[i + 1] - d[i + 2])
    return s / (d.length / 4)
  }, name)
  const [s0, s1] = [await sat('base'), await sat('mono')]
  assert.ok(s1 < s0 * 0.4, `mono preview desaturates (${s0.toFixed(1)} -> ${s1.toFixed(1)})`)
  assert.equal(await undoDepth(), depth0, 'filter hover adds no undo step')
  assert.equal(await projectRef(), clips0)
  await win.mouse.move(5, 5)
  log(`hover Mono filter: player changed by ${dMono.toFixed(1)}`)

  // ---- 4. Click still applies, to the clip under the playhead (nothing selected).
  await win.click('.library__tab:has-text("Effects")')
  await win.click('[data-testid="effect-invert"]')
  await win.mouse.move(5, 5)
  const fx = await P((id) => window.__clPreview.editor.getState().project.clips[id].visual.effects.map((e) => e.type), ids[0])
  assert.deepEqual(fx, ['invert'], 'click adds the effect to the clip under the playhead')
  assert.equal(await undoDepth(), depth0 + 1, 'click adds exactly one undo step')
  await sleep(500)
  await grab('committed')
  assert.ok((await diff('invert', 'committed')) < 3, 'committed look matches the hover preview')
  log('click applies the previewed effect (one undo step, same pixels as the preview)')

  // ---- 5. Transition cards use the clips at the cut.
  await P((t) => window.__clPreview.editor.getState().setPlayhead(t), cutTime - 100_000)
  await win.click('.library__tab:has-text("Transitions")')
  await win.waitForFunction(() => window.__clLiveThumbs().transitionFrames, null, { timeout: 15000 })
  log('transition cards draw the two clips at the cut')

  await win.screenshot({ path: F('live.png') })
  assert.deepEqual(errors, [], errors.join('\n'))
  console.log('LIVE PREVIEW E2E PASSED', SP)
  await app.close()
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
