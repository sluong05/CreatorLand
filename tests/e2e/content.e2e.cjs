/**
 * End-to-end test of the bundled content packs:
 *  - caption fonts: bundled families load in the editor, the font picker lists
 *    them, text drawn in Anton differs from the fallback font, and a PNG export
 *    (rendered in the hidden export window) matches the preview pixel for pixel;
 *  - tennis title / caption-style templates insert with their bundled fonts;
 *  - stickers: an original tennis sticker and a Noto emoji land on the timeline
 *    and draw (the emoji's tennis-ball colour shows in the preview);
 *  - Tennis & sport colour looks: "Ball Pop" keeps the ball colour and greys a
 *    blue court.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/content.e2e.cjs
 */
const { _electron } = require('playwright-core')
const { execFileSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const assert = require('assert')
const path = require('path')

const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-content-e2e-'))
const W = 640
const H = 360
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
// Left half tennis-ball yellow-green, right half hard-court blue.
run(['-f', 'lavfi', '-i', `color=c=0xc6f432:s=${W / 2}x${H}`, '-f', 'lavfi', '-i', `color=c=0x3a7bd5:s=${W / 2}x${H}`, '-filter_complex', '[0][1]hstack', '-frames:v', '1', path.join(SP, 'court.png')])

const log = (...a) => console.log('STEP', ...a)
const S = (s) => Math.round(s * 1e6)

;(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.'],
    env: { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: path.join(SP, 'home') }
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
  const clips = () => P(() => Object.values(window.__clPreview.editor.getState().project.clips))
  const setPlayhead = (t) => P((t) => window.__clPreview.editor.getState().setPlayhead(t), t)
  const snap = (name, t) => P(([n, t]) => window.__clPreview.snapshot(n, t), [name, t])
  const diff = (a, b) => P(([a, b]) => window.__clPreview.diffSnapshots(a, b), [a, b])
  const pixel = (t, x, y) => P(([t, x, y]) => window.__clPreview.pixelAt(t, x, y), [t, x, y])
  await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = w; p.settings.height = h }), [W, H])

  // ---- 1. Bundled fonts are registered and loaded in the editor window.
  await win.waitForFunction(() => document.fonts.check('400 40px "Anton"') && document.fonts.check('900 40px "Montserrat"') && document.fonts.check('italic 800 40px "Kanit"'), null, { timeout: 15000 })
  const loaded = await P(() => [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/"/g, '')))
  assert.ok(new Set(loaded).size >= 22, `22 bundled families loaded: ${new Set(loaded).size}`)
  log('fonts loaded', new Set(loaded).size)

  // ---- 2. Tennis match title template inserts with its bundled fonts.
  await win.click('.library__tab:has-text("Text")')
  await win.waitForSelector('[data-testid="template-group-subtitle"]')
  await setPlayhead(0)
  await win.click('[data-testid="template-builtin-tennis-match-title"]')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'text').length === 2)
  const texts = (await clips()).filter((c) => c.type === 'text')
  assert.deepEqual(texts.map((c) => c.text.fontFamily).sort(), ['Anton', 'Barlow Condensed'])
  const title = texts.find((c) => c.text.fontFamily === 'Anton')
  // Template clips are grouped (a click selects the group); select just the title.
  await P((id) => window.__clPreview.editor.setState({ selection: { clipIds: [id], trackId: null } }), title.id)
  // The font picker lists the bundled fonts by group, then the installed ones.
  await win.click('[data-testid="font-family"]')
  await win.waitForFunction(() => JSON.parse(document.querySelector('.font-picker__list')?.dataset.sections || '[]').some(([l, f]) => l === 'Installed fonts' && f.length > 0), null, { timeout: 15000 })
  const groups = await win.$eval('.font-picker__list', (el) => JSON.parse(el.dataset.sections))
  await win.keyboard.press('Escape')
  const bold = groups.find(([l]) => l === 'CreatorLand: Bold & condensed')
  assert.ok(bold && bold[1].includes('Anton') && bold[1].includes('Bebas Neue'), JSON.stringify(groups.map((g) => g[0])))
  assert.ok(groups.some(([l]) => l === 'Installed fonts'), 'installed fonts listed after the bundled ones')
  log('template + font picker ok', groups.map((g) => g[0]).join(', '))

  // ---- 3. Anton actually draws: switching to a font that doesn't exist changes the pixels.
  const t = S(2)
  await snap('anton', t)
  const setFont = (f) => P(([id, f]) => window.__clPreview.editor.getState().apply('font', (p) => { p.clips[id].text.fontFamily = f }), [title.id, f])
  await setFont('No Such Font CL')
  await snap('fallback', t)
  const d = await diff('anton', 'fallback')
  assert.ok(d.mean > 0.5, `bundled font renders differently from the fallback: ${JSON.stringify(d)}`)
  await setFont('Anton')
  log('Anton differs from fallback', d.mean.toFixed(2))

  // ---- 4. PNG export (hidden export window) matches the preview render, so it has the fonts too.
  const out = path.join(SP, 'title.png')
  await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, out)
  const r = await P(async ([t]) => {
    const p = window.__clExport.project()
    const s = { ...window.__clExport.defaults(0, t + 33334), format: 'png', frameMode: 'single', range: { start: t, end: t + 33334 } }
    const outPath = await window.creatorland.export.chooseOutput('title', 'png')
    return window.creatorland.export.start(p, { ...s, outputPath: outPath })
  }, [t])
  assert.ok(r.ok, r.error)
  for (let i = 0; ; i++) {
    const h = await P(async () => (await window.creatorland.export.list()).history.find((j) => j.name.startsWith('title')))
    if (h) {
      assert.equal(h.state, 'done', h.error)
      break
    }
    if (i > 400) throw new Error('export timed out')
    await win.waitForTimeout(250)
  }
  const raw = execFileSync(ff, ['-v', 'error', '-i', out, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 28 })
  const ref = Buffer.from((await P(([t]) => window.__clExport.renderFrame(t, 1), [t])).rgba, 'base64')
  assert.equal(raw.length, ref.length)
  let sum = 0
  let lit = 0
  for (let i = 0; i < raw.length; i++) if ((i & 3) !== 3) {
    sum += Math.abs(raw[i] - ref[i])
    if (raw[i] > 200) lit++
  }
  assert.ok(lit > 2000, `title text visible in the export (${lit} bright samples)`)
  assert.ok(sum / (raw.length * 0.75) < 0.5, `exported title equals the preview render (mean ${(sum / (raw.length * 0.75)).toFixed(3)})`)
  log('export uses the bundled fonts')

  // ---- 5. Caption style template: bundled font + word animation.
  await setPlayhead(S(10))
  await win.click('[data-testid="template-builtin-caption-bold-pop"]')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'text' && c.text.wordStyle && c.text.wordStyle.animation === 'pop'))
  const cap = (await clips()).find((c) => c.type === 'text' && c.text.wordStyle)
  assert.equal(cap.text.fontFamily, 'Montserrat')
  assert.equal(cap.start, S(10))
  log('caption style ok')

  // ---- 6. Stickers: tennis pack + emoji.
  await P(() => window.__clPreview.editor.getState().apply('clear', (p) => { for (const id of Object.keys(p.clips)) delete p.clips[id] }))
  await setPlayhead(0)
  await win.click('.library__tab:has-text("Stickers")')
  await win.click('.fx-chip:has-text("Tennis")')
  assert.ok((await win.locator('[data-testid^="sticker-tennis-"]').count()) >= 20, 'tennis stickers listed')
  await win.click('[data-testid="sticker-tennis-ace"]')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.name && c.name.startsWith('tennis-ace')))
  await win.click('[data-testid="sticker-set-emoji"]')
  await win.fill('.fx-tab input[type="search"]', 'tennis')
  await win.waitForSelector('[data-testid="sticker-emoji-1f3be"]')
  assert.equal(await win.locator('[data-testid="emoji-grid"] .fx-card').count(), 1, 'search finds the tennis emoji')
  await P(() => window.__clPreview.editor.getState().apply('clear', (p) => { for (const id of Object.keys(p.clips)) delete p.clips[id] }))
  await win.click('[data-testid="sticker-emoji-1f3be"]')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.name && c.name.startsWith('emoji-1f3be')))
  const emoji = (await clips()).find((c) => c.name.startsWith('emoji-1f3be'))
  assert.equal(emoji.visual.animationLoop.preset, 'float', 'sports emoji float')
  const media = await P((id) => window.__clPreview.editor.getState().project.media[id], emoji.mediaId)
  assert.ok(/emoji-1f3be-v\d+\.png$/.test(media.path) && fs.existsSync(media.path), media.path)
  // Noto's tennis emoji is a blue racket with a yellow-green ball up and left of the centre.
  let ball = 0
  for (let x = 280; x <= 304; x += 6) for (let y = 140; y <= 164; y += 6) {
    const px = await pixel(S(0.1), x, y)
    if (px[1] > 150 && px[0] > 120 && px[2] < 110) ball++
  }
  assert.ok(ball >= 8, `emoji tennis ball drawn in the preview (${ball}/25 yellow-green samples)`)
  log('stickers ok')

  // ---- 7. Tennis & sport looks: Ball Pop keeps the ball colour, greys the blue court.
  await P(() => window.__clPreview.editor.getState().apply('clear', (p) => { for (const id of Object.keys(p.clips)) delete p.clips[id] }))
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [path.join(SP, 'court.png')])
  await win.click('.library__tab:has-text("Media")')
  await win.click('text=Import')
  await win.waitForSelector('.media-card:has-text("court.png")')
  await win.dblclick('.media-card:has-text("court.png")')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'image'))
  const img = (await clips()).find((c) => c.type === 'image')
  await P((id) => window.__clPreview.editor.getState().select([id]), img.id)
  const before = [await pixel(S(0.5), 80, 180), await pixel(S(0.5), 560, 180)]
  await win.click('.library__tab:has-text("Filters")')
  await win.click('.fx-chip:has-text("Tennis & sport")')
  assert.equal(await win.locator('.fx-grid [data-testid^="filter-"]:not([data-testid="filter-none"])').count(), 10, '10 tennis looks')
  await win.click('[data-testid="filter-ball-pop"]')
  await win.waitForFunction((id) => window.__clPreview.editor.getState().project.clips[id].visual.filter?.presetId === 'ball-pop', img.id)
  const after = [await pixel(S(0.5), 80, 180), await pixel(S(0.5), 560, 180)]
  const sat = (p) => Math.max(p[0], p[1], p[2]) - Math.min(p[0], p[1], p[2])
  assert.ok(sat(after[0]) > sat(before[0]) * 0.7, `ball colour kept: ${before[0]} -> ${after[0]}`)
  assert.ok(sat(after[1]) < sat(before[1]) * 0.35, `blue court greyed: ${before[1]} -> ${after[1]}`)
  log('ball pop look ok', before, after)

  const relevant = errors.filter((e) => !/Autofill|DevTools/.test(e))
  assert.deepEqual(relevant, [], 'no renderer errors')
  await app.close()
  console.log('CONTENT E2E OK')
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
