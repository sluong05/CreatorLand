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
const ff = require('ffmpeg-static')
const fp = require('@ffprobe-installer/ffprobe').path
fs.writeFileSync(F('cues.srt'), '1\n00:00:00,500 --> 00:00:02,000\nI love pizza\n\n2\n00:00:02,500 --> 00:00:04,000\nnothing here\n')
// Stand-in for macOS `say`: a tone whose length follows the text length (so an updated text gives new audio).
const fakeSay = F('say')
fs.writeFileSync(fakeSay, `#!/bin/sh\nif [ "$1" = "-v" ] && [ "$2" = "?" ]; then echo "Samantha            en_US    # Hello"; exit 0; fi\nout=""; txt=""; while [ $# -gt 0 ]; do [ "$1" = "-o" ] && out="$2"; [ "$1" = "-f" ] && txt="$2"; shift; done\nn=$(wc -c < "$txt"); d=$(awk "BEGIN{print 0.5+$n/10}")\n"${ff}" -v error -y -f lavfi -i sine=frequency=500:duration=$d -f wav "$out"\n`)
fs.chmodSync(fakeSay, 0o755)
// Media for the transition, speed-curve and AutoCut sections.
const runFF = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
runFF(['-f', 'lavfi', '-i', 'color=c=0x00c000:s=320x180:r=30:d=4', '-pix_fmt', 'yuv420p', F('green.mp4')])
runFF(['-f', 'lavfi', '-i', 'color=c=0x0000ff:s=320x180:r=30:d=4', '-pix_fmt', 'yuv420p', F('blue.mp4')])
runFF(['-f', 'lavfi', '-i', "color=c=black:s=320x180:r=30:d=4,format=rgb24,geq=r='mod(N*2,256)':g='128':b='0'", '-pix_fmt', 'yuv444p', '-c:v', 'libx264', '-qp', '0', F('frames.mp4')])
// 120 BPM clicks, first beat at 0.25 s.
runFF(['-f', 'lavfi', '-i', "aevalsrc='0.8*sin(2*PI*1000*t)*exp(-mod(t-0.25+0.5,0.5)*60)*gte(t,0.25)':s=44100:d=12", F('music.wav')])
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
    env: { ...process.env, CREATORLAND_CACHE: F('cache'), CREATORLAND_HOME: HOME, CREATORLAND_SAY_BIN: fakeSay }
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


  // ---- Captions: import two cues (the title is removed so frames only show captions).
  await P(() => { const e = window.__clPreview.editor.getState(); e.apply('clear', (p) => { for (const id of Object.keys(p.clips)) delete p.clips[id] }) })
  await win.click('.library__tab:has-text("Text")')
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }) }, F('cues.srt'))
  await win.click('button[aria-label="Import SRT"]')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'text').length === 2)
  const cues = async () => P(() => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'text').sort((a, b) => a.start - b.start))
  let cs = await cues()

  // ---- TX-045 automatic emoji: at most one per caption, only where a word fits; one undo step; removable.
  await win.waitForSelector('[data-testid="caption-emoji-add"]')
  h0 = await historyLen()
  await tap('[data-testid="caption-emoji-add"]')
  cs = await cues()
  assert.ok(/^I love pizza (🍕|❤️)$/u.test(cs[0].text.content), `pizza caption got its emoji: ${cs[0].text.content}`)
  assert.equal(cs[1].text.content, 'nothing here', 'no emoji where nothing fits')
  assert.equal((await historyLen()) - h0, 1, 'one undo step')
  await tap('[data-testid="caption-emoji-add"]')
  assert.equal((await cues())[0].text.content, cs[0].text.content, 'never a second emoji')
  await tap('[data-testid="caption-emoji-remove"]')
  assert.equal((await cues())[0].text.content, 'I love pizza', 'removed')
  log('caption emoji ok', cs[0].text.content)

  // ---- TX-056 spell check: text fields are checked and keep the native context menu with suggestions.
  await P((id) => window.__clPreview.editor.getState().select([id]), cs[0].id)
  await win.waitForSelector('[data-testid="text-content"]')
  assert.equal(await win.getAttribute('[data-testid="text-content"]', 'spellcheck'), 'true', 'spellcheck on')
  const prevented = await win.locator('[data-testid="text-content"]').evaluate((el) => {
    const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    el.dispatchEvent(ev)
    return ev.defaultPrevented
  })
  assert.equal(prevented, false, 'native menu allowed in text fields')
  const menu = await app.evaluate(({ BrowserWindow, Menu }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    const orig = Menu.buildFromTemplate
    let tpl = null
    Menu.buildFromTemplate = (t) => {
      tpl = t
      return { popup() {} }
    }
    wc.emit('context-menu', { preventDefault() {} }, { isEditable: true, misspelledWord: 'pizzza', dictionarySuggestions: ['pizza', 'piazza'], editFlags: { canCut: true, canCopy: true, canPaste: true }, selectionText: 'pizzza' })
    Menu.buildFromTemplate = orig
    return tpl ? tpl.map((i) => i.label || i.role || i.type) : null
  })
  assert.ok(menu && menu[0] === 'pizza' && menu[1] === 'piazza' && menu.some((l) => /^Learn spelling/.test(l)) && menu.includes('paste'), `suggestions menu: ${JSON.stringify(menu)}`)
  log('spell check ok', JSON.stringify(menu))

  // ---- TX-030 speech linked to its caption; editing the text offers "Update speech".
  await win.click('.library__tab:has-text("AI")')
  await win.waitForSelector('[data-testid="ai-tts-selected"]')
  await tap('[data-testid="ai-tts-selected"]')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'audio' && c.ttsSource), null, { timeout: 30000 })
  const speech0 = await P(() => Object.values(window.__clPreview.editor.getState().project.clips).find((c) => c.type === 'audio' && c.ttsSource))
  assert.equal(speech0.ttsSource.textClipId, cs[0].id, 'speech linked to the caption')
  assert.equal(speech0.start, cs[0].start)
  await win.click('.library__tab:has-text("Text")')
  await P((id) => window.__clPreview.editor.getState().select([id]), cs[0].id)
  await win.waitForSelector('[data-testid="speech-link"][data-stale="false"]')
  await win.fill('[data-testid="text-content"]', 'I really love pizza today')
  await win.waitForSelector('[data-testid="speech-update"]')
  await blur()
  h0 = await historyLen()
  await tap('[data-testid="speech-update"]')
  await win.waitForSelector('[data-testid="speech-link"][data-stale="false"]', { timeout: 30000 })
  const speech1 = await clip(speech0.id)
  assert.notEqual(speech1.mediaId, speech0.mediaId, 'new audio')
  assert.equal(speech1.start, speech0.start, 'same start')
  assert.ok(speech1.duration > speech0.duration, `longer text, longer speech (${speech1.duration} > ${speech0.duration})`)
  assert.equal((await historyLen()) - h0, 1, 'update speech is one undo step')
  await undo()
  assert.equal((await clip(speech0.id)).mediaId, speech0.mediaId, 'undo brings the old speech back')
  await redo()
  log('speech update ok')

  // ---- TX-053 soft subtitles: a subtitle stream in the MP4, no captions burned into the frames.
  await P(() => window.__clPreview.editor.getState().clearSelection())
  await send(app, 'export')
  await win.waitForSelector('[data-testid="export-dialog"]')
  await win.selectOption('[data-testid="export-caption-mode"]', 'soft')
  await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, F('soft.mp4'))
  await win.click('[data-testid="export-start"]')
  const t0 = Date.now()
  let job
  while (!(job = await P(async () => (await window.creatorland.export.list()).history.find((j) => j.name === 'soft.mp4')))) {
    if (Date.now() - t0 > 240000) throw new Error('export timed out')
    await win.waitForTimeout(500)
  }
  assert.equal(job.state, 'done', job.error)
  const probe = JSON.parse(execFileSync(fp, ['-v', 'error', '-show_streams', '-of', 'json', F('soft.mp4')]).toString())
  const sub = probe.streams.find((st) => st.codec_type === 'subtitle')
  assert.ok(sub && sub.codec_name === 'mov_text', `subtitle stream: ${JSON.stringify(probe.streams.map((st) => st.codec_type + ':' + st.codec_name))}`)
  const srtOut = execFileSync(ff, ['-v', 'error', '-i', F('soft.mp4'), '-map', '0:s:0', '-f', 'srt', '-']).toString()
  assert.ok(/00:00:00,500 --> 00:00:02,000\r?\nI really love pizza today/.test(srtOut), `subtitle text: ${JSON.stringify(srtOut)}`)
  // Frame at 1 s: the caption is NOT burned in (the preview renderer does draw it there).
  const frame = execFileSync(ff, ['-v', 'error', '-ss', '1', '-i', F('soft.mp4'), '-frames:v', '1', '-vf', 'scale=160:90', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
  let bright = 0
  for (let i = 0; i < frame.length; i += 3) if (frame[i] > 200 && frame[i + 1] > 200 && frame[i + 2] > 200) bright++
  assert.equal(bright, 0, 'no burned-in caption pixels')
  const live = (await frameCounts(1_000_000, { white: WHITE })).white.total
  assert.ok(live > 50, 'the editor still shows the caption')
  log('soft subtitles ok', sub.codec_name)

  // ---- Media for the rest: import through the Media tab.
  if (await win.locator('[data-testid="export-dialog"]').count()) await win.click('[data-testid="export-dialog"] .export-close')
  await win.waitForSelector('[data-testid="export-dialog"]', { state: 'detached' })
  await P(() => window.__clPreview.editor.getState().apply('clear', (p) => { p.clips = {}; p.transitions = {}; p.markers = [] }))
  await P(() => window.__clPreview.editor.getState().setPlayhead(0))
  await win.click('.library__tab:has-text("Media")')
  const mediaFiles = ['green.mp4', 'blue.mp4', 'frames.mp4', 'music.wav'].map(F)
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, mediaFiles)
  await win.click('.library-media__bar button:has-text("Import")')
  await win.waitForSelector('.media-card >> nth=3', { timeout: 30000 })
  const project = () => P(() => window.__clPreview.editor.getState().project)
  const clipsOf = async (name) => Object.values((await project()).clips).filter((c) => c.name && c.name.startsWith(name))
  const waitFor = async (fn, msg, timeout = 30000) => {
    const t0 = Date.now()
    for (;;) {
      const v = await fn()
      if (v) return v
      if (Date.now() - t0 > timeout) throw new Error('timeout: ' + msg)
      await win.waitForTimeout(150)
    }
  }
  const clearTimeline = () => P(() => window.__clPreview.editor.getState().apply('clear', (p) => { p.clips = {}; p.transitions = {}; p.markers = [] }))
  const addMedia = async (name, n = 1) => {
    const before = (await clipsOf(name)).length
    for (let i = 0; i < n; i++) await win.dblclick(`.media-card:has-text("${name}")`)
    return waitFor(async () => { const c = await clipsOf(name); return c.length === before + n ? c : null }, name + ' clips')
  }
  /** Put clips back to back on the first one's track from `start` (µs). */
  const lineUp = async (ids, start = 0) => {
    const r = await P(([ids, start]) => {
      const r = window.__clPreview.editor.getState().apply('line up', (p) => {
        const tid = p.clips[ids[0]].trackId
        let t = start
        for (const id of ids) { Object.assign(p.clips[id], { trackId: tid, start: t }); t += p.clips[id].duration }
      }, { linkage: false }) // the shots are placed by hand: overlays must not follow the moved main clip
      return { ok: r.ok, error: r.error }
    }, [ids, start])
    assert.ok(r.ok, 'line up: ' + r.error)
  }
  const selectClip = async (id) => {
    const ph = await P(() => window.__clPreview.editor.getState().playhead)
    await win.click(`.clip[data-clip-id="${id}"]`)
    await P((t) => window.__clPreview.editor.getState().setPlayhead(t), ph)
  }
  const centerPx = (t) => P(async (t) => {
    const f = await window.__clExport.renderFrame(t, 0.5)
    const bin = atob(f.rgba)
    const i = (Math.floor(f.height / 2) * f.width + Math.floor(f.width / 2)) * 4
    return [bin.charCodeAt(i), bin.charCodeAt(i + 1), bin.charCodeAt(i + 2)]
  }, t)

  // ---- TP-001 new original templates: insert the subscribe end card from its category.
  await win.click('.library__tab:has-text("Text")')
  await tap('[data-testid="template-cat-end-card"]')
  const endCards = await win.locator('.template-card').count()
  assert.ok(endCards >= 4, `end-card category lists the new templates (${endCards})`)
  const hT = await historyLen()
  await tap('[data-testid="template-builtin-end-subscribe"]')
  await waitFor(async () => Object.values((await project()).clips).some((c) => c.type === 'text' && c.text.content === 'SUBSCRIBE'), 'template inserted')
  assert.equal(await historyLen(), hT + 1, 'template insert is one undo step')
  const subscribe = Object.values((await project()).clips).find((c) => c.type === 'text' && c.text.content === 'SUBSCRIBE')
  k = await frameCounts(subscribe.start + 2_000_000, { red: 'r > 180 && g < 80 && b < 80', white: WHITE })
  assert.ok(k.red.total > 100 && k.white.total > 100, `end card renders (${JSON.stringify({ red: k.red.total, white: k.white.total })})`)
  await undo()
  await tap('[data-testid="template-cat-all"]')
  log('templates ok', endCards)

  // ---- TR-016 / TR-017 transition colour and easing: green → blue with a dip, through the properties panel.
  await win.click('.library__tab:has-text("Media")')
  await clearTimeline()
  const [g] = await addMedia('green.mp4')
  const [b] = await addMedia('blue.mp4')
  await lineUp([g.id, b.id])
  await P(([a, b]) => window.__clPreview.editor.getState().apply('tr', (p) => {
    p.transitions = { trd: { id: 'trd', type: 'fade-black', trackId: p.clips[a].trackId, fromClipId: a, toClipId: b, duration: 1_000_000 } }
  }), [g.id, b.id])
  await P(() => window.__clPreview.editor.getState().selectTransition('trd'))
  await win.waitForSelector('[data-testid="transition-options"]')
  const cut = (await clip(b.id)).start
  const mid = await centerPx(cut)
  assert.ok(mid[0] < 30 && mid[1] < 30 && mid[2] < 30, `dip to black at the cut by default (${mid})`)
  await win.fill('[data-testid="transition-color"]', '#ff0000')
  const trd = () => P(() => window.__clPreview.editor.getState().project.transitions.trd)
  assert.equal((await trd()).params.color, '#ff0000')
  const red = await centerPx(cut)
  assert.ok(red[0] > 200 && red[1] < 40 && red[2] < 40, `dip to red at the cut (${red})`)
  const early = cut - 300_000 // progress 0.2
  const linearPx = await centerPx(early)
  await win.selectOption('[data-testid="transition-easing"]', 'snap')
  assert.equal((await trd()).easing, 'snap')
  const snapPx = await centerPx(early)
  assert.ok(linearPx[0] - snapPx[0] > 40, `snap easing holds the outgoing clip longer (linear r=${linearPx[0]}, snap r=${snapPx[0]})`)
  await undo()
  assert.equal((await trd()).easing, undefined, 'easing change undoes')
  await tap('[data-testid="transition-options-reset"]')
  assert.equal((await trd()).params, undefined, 'reset clears the colour')
  log('transition options ok', { linear: linearPx, snap: snapPx, red })

  // ---- KF-016 custom speed curve: drag a point, add / delete a point at the playhead.
  await clearTimeline()
  await P(() => window.__clPreview.editor.getState().setPlayhead(0))
  const [fr] = await addMedia('frames.mp4')
  await selectClip(fr.id)
  await tap('[data-testid="speed-section"] [role="tab"]:has-text("Curve")')
  await tap('[aria-label="Speed curve Hero"]')
  await win.waitForSelector('[data-testid="speed-curve-graph"] circle')
  const hero = await clip(fr.id)
  const sampleT = hero.start + Math.round(hero.duration * 0.5)
  const before = (await centerPx(sampleT))[0]
  const h1 = await historyLen()
  // Drag point 1 (u 0.3, 1×) down to the bottom of the graph (0.1×) in several moves: one gesture.
  await win.locator('[data-testid="speed-curve-graph"]').scrollIntoViewIfNeeded()
  const pt = await win.locator('[data-testid="speed-curve-graph"] circle').nth(1).boundingBox()
  const graph = await win.locator('[data-testid="speed-curve-graph"]').boundingBox()
  await win.mouse.move(pt.x + pt.width / 2, pt.y + pt.height / 2)
  await win.mouse.down()
  for (let i = 1; i <= 5; i++) await win.mouse.move(pt.x + pt.width / 2, pt.y + pt.height / 2 + ((graph.y + graph.height - 1 - (pt.y + pt.height / 2)) * i) / 5)
  await win.mouse.up()
  const dragged = await clip(fr.id)
  assert.equal(dragged.speedCurve.preset, 'custom')
  assert.ok(dragged.speedCurve.points[1].speed < 0.3, `point dragged to slow motion (${dragged.speedCurve.points[1].speed})`)
  assert.ok(dragged.duration > hero.duration, `slower curve lengthens the clip (${hero.duration} → ${dragged.duration})`)
  assert.equal(await historyLen(), h1 + 1, 'the drag is one undo step')
  const after = (await centerPx(dragged.start + Math.round(dragged.duration * 0.5)))[0]
  assert.notEqual(after, before, `frames follow the new curve (${before} → ${after})`)
  await P((t) => window.__clPreview.editor.getState().setPlayhead(t), dragged.start + Math.round(dragged.duration * 0.9))
  await win.waitForSelector('[data-testid="speed-curve-playhead"]', { state: 'attached' }) // a vertical line has a zero-width box
  const n0 = dragged.speedCurve.points.length
  await tap('[data-testid="speed-point-at-playhead"]')
  assert.equal((await clip(fr.id)).speedCurve.points.length, n0 + 1, 'point added at the playhead')
  await win.waitForSelector('[data-testid="speed-point-at-playhead"]:has-text("Delete")')
  await tap('[data-testid="speed-point-at-playhead"]')
  assert.equal((await clip(fr.id)).speedCurve.points.length, n0, 'point at the playhead deleted')
  await undo()
  await undo()
  await undo()
  assert.equal((await clip(fr.id)).speedCurve.preset, 'hero', 'undo back to the preset')
  log('speed curve editor ok', { before, after })

  // ---- AI-020 AutoCut: six clips cut to a 120 BPM track with the Energetic style, one undo step.
  await clearTimeline()
  await P(() => window.__clPreview.editor.getState().setPlayhead(0))
  const [music] = await addMedia('music.wav')
  const shots = [...(await addMedia('green.mp4', 3)), ...(await addMedia('blue.mp4', 3))]
  await lineUp(shots.map((c) => c.id))
  await selectClip(music.id)
  await tap('[data-testid="beat-section"] button:has-text("Detect beats")')
  const summary = await win.waitForSelector('[data-testid="beat-summary"]', { timeout: 30000 })
  const bpm = Number((await summary.textContent()).match(/([\d.]+) BPM/)[1])
  assert.ok(Math.abs(bpm - 120) < 2, `detected tempo ${bpm}`)
  await tap('[data-testid="auto-cut-open"]')
  await win.waitForSelector('[data-testid="auto-cut-dialog"]')
  await tap('[data-testid="auto-cut-style-energetic"]')
  const h2 = await historyLen()
  await tap('[data-testid="auto-cut-run"]')
  await win.waitForSelector('[data-testid="auto-cut-dialog"]', { state: 'detached' })
  assert.equal(await historyLen(), h2 + 1, 'AutoCut is one undo step')
  const pr = await project()
  const cutClips = shots.map((c) => pr.clips[c.id]).sort((a, b) => a.start - b.start)
  const m = pr.clips[music.id]
  assert.ok(Math.abs(cutClips[0].start - (m.start + 250_000)) < 40_000, `starts on the first beat (${cutClips[0].start - m.start})`)
  for (let i = 0; i < cutClips.length; i++) {
    assert.ok(Math.abs(cutClips[i].duration - 1_000_000) < 40_000, `clip ${i} lasts 2 beats (${cutClips[i].duration})`)
    if (i) assert.equal(cutClips[i].start, cutClips[i - 1].start + cutClips[i - 1].duration, 'back to back')
  }
  const trs = Object.values(pr.transitions)
  assert.equal(trs.length, 5, 'a transition on every cut')
  assert.ok(trs.every((t) => t.type === 'flash'), 'style transition')
  assert.ok(cutClips.some((c) => c.keyframes && Object.keys(c.keyframes).some((p) => p.includes('scale'))), 'zoom kicks on downbeats')
  await undo()
  assert.equal(Object.keys((await project()).transitions).length, 0, 'undo removes the AutoCut')
  log('autocut ok', { bpm })

  // @@MORE@@

  const real = errors.filter((e) => !/Autofill|DevTools|net::ERR/.test(e))
  assert.deepEqual(real, [], 'no renderer errors')
  console.log('ALL PASSED')
  await app.close()
})().catch(async (e) => {
  console.error('FAIL', e)
  process.exit(1)
})
