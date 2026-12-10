/**
 * Batch 3 stream 3d-text: per-word styling (style runs), letter case, vertical
 * text, word art, imported fonts + missing-font notice, and the rest of the
 * stream's user-facing features (see the sections below).
 *
 * Pixels are checked with the export renderer (window.__clExport.renderFrame,
 * the code path the exporter uses) and with real MP4 exports.
 * Usage: npm run build && XDG_CONFIG_HOME=$(mktemp -d) xvfb-run -a node tests/e2e/3d-text.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const assert = require('assert')
const path = require('path')
const { execFileSync } = require('child_process')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-3d-text-e2e-'))
const USER_DATA = path.join(SP, 'userData')
const HOME = path.join(SP, 'home')
const F = (n) => path.join(SP, n)
const log = (...a) => console.log('STEP', ...a)
const W = 640
const H = 360
const send = (app, cmd) => app.evaluate(({ BrowserWindow }, cmd) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', cmd), cmd)

/** A copy of a monospace system font renamed so it can't be an installed family (same-length name patch). */
function makeTestFont() {
  const candidates = ['/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf', '/System/Library/Fonts/Supplemental/Courier New.ttf']
  const src = candidates.find((p) => fs.existsSync(p))
  if (!src) return null
  const buf = fs.readFileSync(src)
  const from = src.includes('Liberation') ? 'Liberation Mono' : 'Courier New'
  const to = 'X' + from.slice(1)
  const be = (s) => {
    const b = Buffer.from(s, 'utf16le')
    for (let i = 0; i + 1 < b.length; i += 2) [b[i], b[i + 1]] = [b[i + 1], b[i]]
    return b
  }
  for (const [a, b] of [
    [be(from), be(to)],
    [Buffer.from(from, 'latin1'), Buffer.from(to, 'latin1')]
  ]) {
    let i = 0
    while ((i = buf.indexOf(a, i)) >= 0) {
      b.copy(buf, i)
      i += a.length
    }
  }
  fs.writeFileSync(F('TestMono.ttf'), buf)
  return { file: F('TestMono.ttf'), family: to }
}

;(async () => {
  const font = makeTestFont()
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '.', `--user-data-dir=${USER_DATA}`],
    env: { ...process.env, CREATORLAND_CACHE: F('cache'), CREATORLAND_HOME: HOME }
  })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => {
    if (m.type() === 'error') errors.push('console: ' + m.text())
  })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 30000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  const P = (fn, arg) => win.evaluate(fn, arg)
  await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = w; p.settings.height = h; p.settings.aspectPreset = 'custom' }), [W, H])
  const clip = (id) => P((id) => window.__clPreview.editor.getState().project.clips[id], id)
  const selected = () => P(() => window.__clPreview.editor.getState().selection.clipIds[0])
  const undo = () => P(() => window.__clPreview.editor.getState().undo())
  const redo = () => P(() => window.__clPreview.editor.getState().redo())
  const historyLen = () => P(() => window.__clPreview.editor.getState().history.past.length)
  const editText = (id, fn) => P(([id, src]) => window.__clPreview.editor.getState().apply('test', (p) => new Function('t', src)(p.clips[id].text)), [id, fn])
  /** Click without pointer hit-testing (the sticky property tabs can cover a just-scrolled control). */
  const tap = (sel) => win.locator(sel).first().dispatchEvent('click')
  const blur = () => P(() => document.activeElement && document.activeElement.blur && document.activeElement.blur())
  /** Pixel counts and ink bounds per predicate in the export renderer's frame at `t` (µs). */
  const frameCounts = (t, kinds) =>
    P(
      async ([t, kinds]) => {
        const f = await window.__clExport.renderFrame(t, 0.5)
        const bin = atob(f.rgba)
        const out = {}
        for (const k of Object.keys(kinds)) out[k] = { total: 0, minX: 1e9, maxX: -1, minY: 1e9, maxY: -1 }
        const tests = Object.fromEntries(Object.entries(kinds).map(([k, src]) => [k, new Function('r', 'g', 'b', `return ${src}`)]))
        for (let i = 0, px = 0; i < bin.length; i += 4, px++) {
          const r = bin.charCodeAt(i)
          const g = bin.charCodeAt(i + 1)
          const b = bin.charCodeAt(i + 2)
          const x = px % f.width
          const y = Math.floor(px / f.width)
          for (const k in tests) {
            if (!tests[k](r, g, b)) continue
            const o = out[k]
            o.total++
            if (x < o.minX) o.minX = x
            if (x > o.maxX) o.maxX = x
            if (y < o.minY) o.minY = y
            if (y > o.maxY) o.maxY = y
          }
        }
        return out
      },
      [t, kinds]
    )
  const WHITE = 'r > 215 && g > 215 && b > 215'
  const YELLOW = 'r > 200 && g > 200 && b < 90'
  const BLUEISH = 'b > 120 && r < 90 && g < 120'
  const RED = 'r > 180 && g < 90 && b < 90'
  const AT = 1_000_000

  // ---- A title ------------------------------------------------------------------
  await win.click('.library__tab:has-text("Text")')
  await win.click('[data-testid="text-preset-default"]')
  const id = await selected()
  await win.fill('[data-testid="text-content"]', 'white yellow white')
  await editText(id, 't.fontSize = 0.1; t.shadow.enabled = false')
  const select = (a, b) =>
    win.locator('[data-testid="text-content"]').evaluate(
      (el, [a, b]) => {
        el.focus()
        el.setSelectionRange(a, b)
        el.dispatchEvent(new Event('select', { bubbles: true }))
      },
      [a, b]
    )

  // ---- TX-023 style part of the text: colour one word yellow --------------------------
  let k = await frameCounts(AT, { white: WHITE, yellow: YELLOW })
  assert.ok(k.white.total > 200 && k.yellow.total < 5, `plain white text (${JSON.stringify(k)})`)
  await select(6, 12)
  await win.waitForSelector('[data-testid="text-runs"]')
  let h0 = await historyLen()
  await win.locator('[data-testid="text-run-color"]').fill('#ffff00')
  let c = await clip(id)
  assert.deepEqual(c.text.runs, [{ start: 6, end: 12, color: '#ffff00' }], 'run stored')
  assert.equal((await historyLen()) - h0, 1, 'one undo step')
  k = await frameCounts(AT, { white: WHITE, yellow: YELLOW })
  assert.ok(k.yellow.total > 100 && k.white.total > 100, `yellow word among white words (${JSON.stringify(k)})`)
  // The yellow word sits between the white ones.
  assert.ok(k.yellow.minX > k.white.minX + 20 && k.yellow.maxX < k.white.maxX - 20, 'yellow in the middle')
  // Typing elsewhere keeps the word yellow.
  await win.fill('[data-testid="text-content"]', 'big white yellow white')
  c = await clip(id)
  assert.equal(c.text.content.slice(c.text.runs[0].start, c.text.runs[0].end), 'yellow', 'run follows the edit')
  const yellowAfter = (await frameCounts(AT, { yellow: YELLOW })).yellow.total
  assert.ok(Math.abs(yellowAfter - k.yellow.total) < k.yellow.total * 0.15, `same yellow word (${yellowAfter} vs ${k.yellow.total})`)
  // Bold + bigger selection grows the box.
  const wBefore = (await frameCounts(AT, { ink: WHITE + ' || ' + YELLOW })).ink
  await select(10, 16)
  await tap('button[aria-label="Bold selection"]')
  c = await clip(id)
  assert.equal(c.text.runs[0].fontWeight >= 700 || c.text.fontWeight >= 700, true)
  await editText(id, 't.runs = t.runs.map((r) => ({ ...r, scale: 1.8 }))')
  const wBig = (await frameCounts(AT, { ink: WHITE + ' || ' + YELLOW })).ink
  assert.ok(wBig.maxX - wBig.minX > wBefore.maxX - wBefore.minX + 20 && wBig.maxY - wBig.minY > wBefore.maxY - wBefore.minY + 10, 'bigger run widens and heightens the text')
  await undo()
  log('style runs ok', JSON.stringify(k.yellow))

  // ---- TX-008 letter case --------------------------------------------------------
  await blur()
  await win.fill('[data-testid="text-content"]', 'now you are')
  await editText(id, 'delete t.runs; t.fontSize = 0.16')
  const plain = (await frameCounts(AT, { white: WHITE })).white
  await win.selectOption('[data-testid="text-case"]', 'title')
  assert.equal((await clip(id)).text.textCase, 'title')
  const titled = (await frameCounts(AT, { white: WHITE })).white
  assert.ok(titled.minY < plain.minY - 2, `capitals rise above the x-height (${titled.minY} < ${plain.minY})`)
  await win.selectOption('[data-testid="text-case"]', 'upper')
  const upper = (await frameCounts(AT, { white: WHITE })).white
  assert.ok(upper.total > titled.total, 'all caps has more ink')
  await win.selectOption('[data-testid="text-case"]', 'none')
  await editText(id, 't.fontSize = 0.1')
  log('case ok', plain.minY, titled.minY)

  // ---- TX-009 vertical text -------------------------------------------------------
  await win.fill('[data-testid="text-content"]', 'ABCD')
  const flat = (await frameCounts(AT, { white: WHITE })).white
  await tap('button[aria-label="Vertical text"]')
  assert.equal((await clip(id)).text.direction, 'vertical')
  const tall = (await frameCounts(AT, { white: WHITE })).white
  assert.ok(flat.maxX - flat.minX > (flat.maxY - flat.minY) * 2, 'horizontal is wide')
  assert.ok(tall.maxY - tall.minY > (tall.maxX - tall.minX) * 2, `vertical is tall (${JSON.stringify(tall)})`)
  // The selection box on the canvas follows the drawn text.
  const box = await win.locator(`.canvas-overlay__box[data-clip-id="${id}"]`).boundingBox()
  assert.ok(box && box.height > box.width * 1.5, 'canvas box is tall')
  await tap('button[aria-label="Vertical text"]')
  log('vertical ok')

  // ---- TX-020 word art -------------------------------------------------------------
  await win.fill('[data-testid="text-content"]', 'WORD ART')
  h0 = await historyLen()
  await tap('[data-testid="text-style-wa-block"]')
  c = await clip(id)
  assert.ok(c.text.extrude && c.text.extrude.depth > 0, 'extrude set')
  assert.equal((await historyLen()) - h0, 1)
  k = await frameCounts(AT, { white: WHITE, blue: BLUEISH })
  assert.ok(k.blue.total > 150 && k.white.total > 100, `3D block under white letters (${JSON.stringify(k)})`)
  assert.ok(k.blue.maxX > k.white.maxX && k.blue.maxY > k.white.maxY, 'depth extends down-right')
  await tap('[data-testid="text-style-wa-candy-stripe"]')
  k = await frameCounts(AT, { white: WHITE, red: RED })
  assert.ok(k.red.total > 100 && k.white.total > 50, `striped fill (${JSON.stringify(k)})`)
  assert.equal((await clip(id)).text.extrude, null, 'preset replaced the extrusion')
  await win.selectOption('[data-testid="text-texture"]', 'none')
  assert.equal((await clip(id)).text.texture, null)
  await tap('[data-testid="text-style-clean-white"]')
  log('word art ok')

  // ---- TX-006 imported font ----------------------------------------------------------
  if (font) {
    await win.fill('[data-testid="text-content"]', 'iiiiii\nMMMMMM')
    await editText(id, 't.align = "left"')
    await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }) }, font.file)
    await tap('[data-testid="text-import-font"]')
    await win.waitForFunction((fam) => window.__clPreview.editor.getState().project.clips[window.__clPreview.editor.getState().selection.clipIds[0]].text.fontFamily === fam, font.family)
    assert.ok(fs.existsSync(path.join(HOME, 'Library', 'Fonts', 'TestMono.ttf')), 'font copied into the library')
    assert.ok(await P((fam) => document.fonts.check(`20px "${fam}"`) && [...document.fonts].some((f) => f.family.replace(/"/g, '') === fam), font.family), 'FontFace registered')
    // Monospace: both lines have the same width (they wouldn't with the fallback font).
    const lines = await P(async () => {
      const f = await window.__clExport.renderFrame(1_000_000, 0.5)
      const bin = atob(f.rgba)
      const rows = [1e9, -1, 1e9, -1]
      for (let i = 0, px = 0; i < bin.length; i += 4, px++) {
        if (!(bin.charCodeAt(i) > 200 && bin.charCodeAt(i + 1) > 200 && bin.charCodeAt(i + 2) > 200)) continue
        const x = px % f.width
        const y = Math.floor(px / f.width)
        const j = y < f.height / 2 ? 0 : 2
        rows[j] = Math.min(rows[j], x)
        rows[j + 1] = Math.max(rows[j + 1], x)
      }
      return rows
    })
    const wI = lines[1] - lines[0]
    const wM = lines[3] - lines[2]
    assert.ok(wI > 30 && Math.abs(wI - wM) < 10, `imported monospace font draws (i ${wI} vs M ${wM})`)
    log('imported font ok', font.family, wI, wM)
  } else log('imported font skipped (no source font on this machine)')

  // ---- TX-006 missing font: notice names it; replace everywhere ----------------------
  await editText(id, 't.fontFamily = "Nowhere Sans 77"')
  await send(app, 'save')
  await win.waitForFunction(() => !document.querySelector('.project-name__dirty'))
  await send(app, 'home')
  await win.waitForSelector('.project-card')
  await win.dblclick('.project-card')
  await win.waitForSelector('.toolbar')
  const reId = await P(() => Object.values(window.__clPreview.editor.getState().project.clips).find((c) => c.type === 'text').id)
  await P((id) => window.__clPreview.editor.getState().select([id]), reId)
  await win.waitForSelector('[data-testid="missing-font-notice"][data-family="Nowhere Sans 77"]')
  assert.ok((await win.textContent('[data-testid="missing-font-notice"]')).includes('Nowhere Sans 77'), 'notice names the font')
  h0 = await historyLen()
  await tap('[data-testid="missing-font-replace"]')
  const replaced = (await clip(reId)).text.fontFamily
  assert.notEqual(replaced, 'Nowhere Sans 77')
  assert.equal((await historyLen()) - h0, 1, 'replace is one undo step')
  await win.waitForSelector('[data-testid="missing-font-notice"]', { state: 'detached' })
  log('missing font ok', replaced)

  // @@MORE@@

  const real = errors.filter((e) => !/Autofill|DevTools|net::ERR/.test(e))
  assert.deepEqual(real, [], 'no renderer errors')
  console.log('ALL PASSED')
  await app.close()
})().catch(async (e) => {
  console.error('FAIL', e)
  process.exit(1)
})
