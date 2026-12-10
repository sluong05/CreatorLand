/**
 * End-to-end test of text, templates and subtitles in the built Electron app.
 * Usage: npm run build && node tests/e2e/text.e2e.cjs   (Linux CI: xvfb-run -a ...)
 * Uses a throwaway user-data folder so saved templates never touch real data.
 * Mocks only the native open/save dialogs.
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-text-e2e-'))
const USER_DATA = path.join(SP, 'userData')
const SRT_IN = path.join(SP, 'match.srt')
const SRT_OUT = path.join(SP, 'exported.srt')
fs.writeFileSync(SRT_IN, '﻿1\r\n00:00:01,000 --> 00:00:02,500\r\nFirst serve\r\n\r\n2\r\n00:00:02,500 --> 00:00:04,000\r\n<i>What a rally!</i>\r\n\r\n3\r\n00:00:04,200 --> 00:00:06,000\r\nGame, set and match\r\n')
console.log('screenshots in', SP)
const log = (...a) => console.log('STEP', ...a)

;(async () => {
  const app = await _electron.launch({ env: { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: path.join(SP, 'home') }, executablePath: require('electron'), args: ['--no-sandbox', '.', `--user-data-dir=${USER_DATA}`] })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  // Newer builds open on a projects dashboard first.
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 30000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  const shot = (name) => win.screenshot({ path: path.join(SP, name) })
  const canvasColorCount = (rgb, tol = 40) =>
    win.evaluate(([rgb, tol]) => {
      const c = document.querySelector('.preview__canvas')
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
      let n = 0
      for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - rgb[0]) < tol && Math.abs(d[i + 1] - rgb[1]) < tol && Math.abs(d[i + 2] - rgb[2]) < tol) n++
      return n
    }, [rgb, tol])

  // --- Title text with full styling -------------------------------------------
  await win.click('.library__tab:has-text("Text")')
  await win.click('.preset-card:has-text("Title")')
  await win.fill('[data-testid="text-content"]', 'Match Point')
  // Font picker: a searchable list (windowed), so read the total count and search for the font.
  await win.click('[data-testid="font-family"]')
  await win.waitForFunction(() => Number(document.querySelector('.font-picker__list')?.getAttribute('data-count') ?? 0) > 1, null, { timeout: 15000 })
  const fontCount = Number(await win.locator('.font-picker__list').getAttribute('data-count'))
  log('fonts found', fontCount)
  assert.ok(fontCount > 1, 'font list populated')
  const hasDejaVu = fs.existsSync('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf')
  if (hasDejaVu) {
    await win.fill('[data-testid="font-search"]', 'DejaVu Sans')
    assert.ok(await win.locator('[data-testid="font-option"][data-font="DejaVu Sans"]').count(), 'installed fonts are listed')
  }
  await win.fill('[data-testid="font-search"]', hasDejaVu ? 'DejaVu Serif' : '')
  const pick = await win.locator('[data-testid="font-option"]').first().getAttribute('data-font')
  await win.locator('[data-testid="font-option"]').first().click()
  const whiteBefore = await canvasColorCount([255, 255, 255])
  assert.ok(whiteBefore > 500, 'white title text is drawn')
  await win.check('[data-testid="text-background"]')
  await win.locator('.prop-section:has([data-testid="text-background"]) input[type="color"]').fill('#ff0000')
  await win.locator('.prop-section:has([data-testid="text-background"]) .num-field:has-text("Opacity") input').fill('100')
  await win.locator('.prop-section:has([data-testid="text-background"]) .num-field:has-text("Opacity") input').press('Enter')
  await win.waitForTimeout(150)
  assert.ok((await canvasColorCount([255, 0, 0])) > 2000, 'red background box drawn')
  await win.check('[data-testid="text-outline"]')
  await win.locator('.prop-section:has([data-testid="text-outline"]) input[type="color"]').fill('#00ff00')
  await win.waitForTimeout(150)
  assert.ok((await canvasColorCount([0, 255, 0])) > 200, 'green outline drawn')
  await win.check('[data-testid="text-shadow"]')
  await win.selectOption('[data-testid="anim-in"]', 'typewriter')
  log('styled title')
  await shot('t1-styled-title.png')
  // Typewriter at the clip start: nothing typed yet, so no white glyph fill.
  assert.ok((await canvasColorCount([255, 255, 255], 20)) < whiteBefore / 4, 'typewriter hides text at the start')
  // Undo restores one step at a time (animation choice).
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', 'undo'))
  // The undo lands on the next render: wait for it (on a slow CI runner an immediate read can beat it).
  await win.waitForFunction(() => document.querySelector('[data-testid="anim-in"]')?.value === 'none', null, { timeout: 5000 }).catch(() => undefined)
  assert.equal(await win.locator('[data-testid="anim-in"]').inputValue(), 'none', 'undo animation')

  // --- Curve: bends the text into an arc (box grows taller, text still drawn) ---
  const redBox = () =>
    win.evaluate(() => {
      const c = document.querySelector('.preview__canvas')
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
      let top = Infinity, bottom = -1, left = Infinity, right = -1
      for (let i = 0; i < d.length; i += 4) {
        if (d[i] > 215 && d[i + 1] < 40 && d[i + 2] < 40) {
          const x = (i / 4) % c.width, y = Math.floor(i / 4 / c.width)
          top = Math.min(top, y); bottom = Math.max(bottom, y); left = Math.min(left, x); right = Math.max(right, x)
        }
      }
      return { w: right - left, h: bottom - top }
    })
  const flatBox = await redBox()
  const curveInput = win.locator('.prop-section:has([data-testid="text-curve-slider"]) .num-field input')
  await curveInput.fill('70')
  await curveInput.press('Enter')
  await win.waitForTimeout(200)
  assert.equal(await win.locator('[data-testid="text-curve-slider"]').inputValue(), '70', 'slider follows the curve value')
  const curvedBox = await redBox()
  log('curve box', flatBox, curvedBox)
  assert.ok(curvedBox.h > flatBox.h * 1.5 && curvedBox.w < flatBox.w, 'curved text box is taller and narrower')
  assert.ok((await canvasColorCount([255, 255, 255], 20)) > whiteBefore / 4, 'curved text is drawn')
  await shot('t1b-curved-title.png')
  // Typewriter still works on curved text: nothing typed at the clip start.
  await win.selectOption('[data-testid="anim-in"]', 'typewriter')
  await win.waitForTimeout(200)
  assert.ok((await canvasColorCount([255, 255, 255], 20)) < whiteBefore / 4, 'typewriter hides curved text at the start')
  // Real export of the curved typewriter title: early frame has few letters, a later frame all of them.
  {
    const { execFileSync } = require('child_process')
    const ff = require('ffmpeg-static')
    const out = path.join(SP, 'curved.mp4')
    await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, out)
    const r = await win.evaluate(async () => {
      const p = window.__clExport.project()
      const outPath = await window.creatorland.export.chooseOutput('curved', 'mp4')
      return window.creatorland.export.start(p, { ...window.__clExport.defaults(0, 1000000), outputPath: outPath })
    })
    assert.ok(r.ok, `export started: ${JSON.stringify(r)}`)
    const t0 = Date.now()
    let job
    while (!(job = await win.evaluate(async () => (await window.creatorland.export.list()).history.find((j) => j.name === 'curved.mp4')))) {
      if (Date.now() - t0 > 120000) throw new Error('curved export timed out')
      await win.waitForTimeout(250)
    }
    assert.equal(job.state, 'done', job.error)
    const whiteAt = (sec) => {
      const raw = execFileSync(ff, ['-v', 'error', '-ss', String(sec), '-i', out, '-frames:v', '1', '-s', '480x270', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 24 })
      let n = 0
      for (let i = 0; i < raw.length; i += 3) if (raw[i] > 225 && raw[i + 1] > 225 && raw[i + 2] > 225) n++
      return n
    }
    const early = whiteAt(0.1)
    const late = whiteAt(0.8)
    log('curved export white px', early, late)
    assert.ok(late > 300 && early < late / 2, 'exported curved title types in letter by letter')
    execFileSync(ff, ['-v', 'error', '-y', '-ss', '0.8', '-i', out, '-frames:v', '1', path.join(SP, 't1c-curved-export.png')])
  }
  // Undo the typewriter, then the curve (one step each; wait for each to land).
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', 'undo'))
  await win.waitForFunction(() => document.querySelector('[data-testid="anim-in"]').value === 'none', null, { timeout: 5000 })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', 'undo'))
  await win.waitForFunction(() => document.querySelector('[data-testid="text-curve-slider"]').value === '0', null, { timeout: 5000 }).catch(() => {})
  assert.equal(await win.locator('[data-testid="text-curve-slider"]').inputValue(), '0', 'undo curve')

  // --- Templates --------------------------------------------------------------
  await win.click('[data-testid="template-builtin-tennis-scoreboard"]')
  await win.waitForSelector('.properties .panel__title:has-text("6 clips selected")')
  log('inserted scoreboard template')
  await shot('t2-scoreboard.png')
  await win.fill('input[aria-label="Template name"]', 'My Scoreboard')
  await win.click('.text-lib__save button:has-text("Save")')
  await win.waitForSelector('.template-card:has-text("My Scoreboard")')
  const stored = JSON.parse(fs.readFileSync(path.join(USER_DATA, 'text-templates.json'), 'utf8'))
  assert.equal(stored.templates.length, 1)
  assert.equal(stored.templates[0].items.length, 6, 'all six layers saved')
  log('saved template to disk')

  // --- Subtitles: import, edit, add, export -----------------------------------
  await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }) }, SRT_IN)
  await win.click('button[aria-label="Import SRT"]')
  await win.waitForSelector('.cue-list .cue >> nth=2')
  assert.equal(await win.locator('.cue-list .cue').count(), 3)
  assert.equal(await win.locator('.cue__text').nth(1).inputValue(), 'What a rally!', 'tags stripped')
  await win.locator('.cue__text').nth(1).fill('What a rally! 32 shots')
  await win.click('[data-testid="add-subtitle"]') // playhead is at 0: room until the first cue at 1s
  assert.equal(await win.locator('.cue-list .cue').count(), 4)
  await win.locator('.cue__time').nth(2).click() // jump to "What a rally"
  await win.waitForTimeout(150)
  await shot('t3-subtitles.png')
  await app.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }) }, SRT_OUT)
  await win.click('button[aria-label="Export SRT"]')
  for (let i = 0; i < 50 && !fs.existsSync(SRT_OUT); i++) await win.waitForTimeout(100)
  const out = fs.readFileSync(SRT_OUT, 'utf8')
  assert.match(out, /^1\n00:00:00,000 --> 00:00:01,000\nSubtitle\n/)
  assert.match(out, /00:00:02,500 --> 00:00:04,000\nWhat a rally! 32 shots\n/)
  assert.equal(out.match(/-->/g).length, 4)
  log('exported srt')

  // Subtitle style can be applied to the whole track from the properties panel.
  await win.locator('.cue__time').nth(1).click()
  await win.click('button:has-text("Apply this style to all subtitles")')
  await win.waitForSelector('.toast:has-text("Styled 3 other subtitles")')

  // --- Shapes ---------------------------------------------------------------
  await win.click('button[aria-label="Add Star"]')
  await win.waitForSelector('select[aria-label="Shape kind"]')
  assert.equal(await win.locator('select[aria-label="Shape kind"]').inputValue(), 'star')
  await shot('t4-final.png')
  assert.deepEqual(errors, [], 'no renderer errors')
  log('ALL PASSED')
  await app.close()
})().catch((e) => { console.error('FAIL', e.stack || e.message); process.exit(1) })
