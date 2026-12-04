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
  const home = win.locator('[data-testid="home-new-project"]')
  if (await home.count()) await home.first().click()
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
  await win.waitForFunction(() => document.querySelectorAll('[data-testid="font-family"] option').length > 1, null, { timeout: 15000 })
  const fonts = await win.locator('[data-testid="font-family"] option').allTextContents()
  log('fonts found', fonts.length)
  assert.ok(fonts.length > 1, 'font list populated')
  if (fs.existsSync('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf')) assert.ok(fonts.includes('DejaVu Sans'), 'installed fonts are listed')
  const pick = fonts.find((f) => /DejaVu Serif|Georgia|Times/.test(f)) ?? fonts[1]
  await win.selectOption('[data-testid="font-family"]', pick)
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
  assert.equal(await win.locator('[data-testid="anim-in"]').inputValue(), 'none', 'undo animation')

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
