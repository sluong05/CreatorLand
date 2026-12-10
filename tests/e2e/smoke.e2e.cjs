/**
 * End-to-end smoke test of the built Electron app.
 * Usage: npm run build && npm run test:e2e   (on Linux CI: xvfb-run -a npm run test:e2e)
 * Generates its own media fixtures with the bundled ffmpeg, mocks only the
 * native file dialog, and drives the real UI. Exits non-zero on any failure.
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-e2e-'))
const ff = require('ffmpeg-static')
execFileSync(ff, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30:duration=4', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-shortest', '-pix_fmt', 'yuv420p', path.join(SP, 'tennis match.mp4')])
execFileSync(ff, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=orange:size=400x300', '-frames:v', '1', path.join(SP, 'logo.png')])
execFileSync(ff, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=6', path.join(SP, 'music.wav')])
console.log('fixtures + screenshots in', SP)
const log = (...a) => console.log('STEP', ...a)
let errors = []
;(async () => {
  const app = await _electron.launch({ env: { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: path.join(SP, 'home') }, executablePath: require('electron') /* resolves the binary, downloading it on first use (Electron 45+) */, args: ['--no-sandbox', '.'] })
  const win = await app.firstWindow()
  errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 960))
  // The app opens on the Home dashboard; start a new project.
  await win.click('[data-testid="home-new-project"]')
  await win.waitForSelector('.toolbar')
  await win.screenshot({ path: path.join(SP, '01-empty.png') })
  // Mock the native file dialog in main, then use the real Import button.
  const files = ['tennis match.mp4', 'logo.png', 'music.wav'].map((f) => path.join(SP, f))
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, files)
  await win.click('text=Import')
  await win.waitForSelector('.media-card >> nth=2')
  assert.equal(await win.locator('.media-card').count(), 3, 'three media imported')
  log('imported 3 files')
  // Media services: thumbnails, waveform, poster served from the cache via clmedia://
  const derived = await win.evaluate(async (files) => {
    const api = window.creatorland.media
    const strip = await api.thumbnails(files[0], { intervalSec: 1, height: 40 })
    const wave = await api.waveform(files[2])
    const poster = await api.poster(files[1])
    const img = await fetch(strip.urls[0])
    let refused = 0
    try { await api.thumbnails('/etc/passwd', { intervalSec: 1, height: 40 }) } catch { refused = 1 }
    return { n: strip.urls.length, interval: strip.intervalSec, peaks: wave.peaks.length, pps: wave.peaksPerSecond, status: img.status, poster: poster.startsWith('clmedia://'), refused }
  }, files)
  assert.ok(derived.n >= 3 && derived.interval === 1, 'thumbnail strip')
  assert.ok(derived.peaks >= 590 && derived.pps === 100, 'waveform peaks')
  assert.equal(derived.status, 200, 'cached thumbnail served')
  assert.ok(derived.poster, 'poster url')
  assert.equal(derived.refused, 1, 'non-imported path refused')
  log('media services ok')
  // Double-click video to add to timeline, then logo, then music
  await win.dblclick('.media-card:has-text("tennis match.mp4")')
  await win.dblclick('.media-card:has-text("logo.png")')
  await win.dblclick('.media-card:has-text("music.wav")')
  assert.equal(await win.locator('.clip').count(), 3)
  assert.equal(await win.locator('.track-header').count(), 3, 'overlay track auto-created for the logo')
  log('added 3 clips')
  // Select logo clip and change transform via properties
  await win.click('.clip--image')
  const xInput = win.locator('.num-field:has-text("X") input').first()
  await xInput.fill('80'); await xInput.press('Enter')
  const wInput = win.locator('.num-field:has-text("W") input').first()
  await wInput.fill('30'); await wInput.press('Enter')
  await win.waitForTimeout(100)
  assert.equal(await win.locator('.num-field:has-text("H") input').first().inputValue(), '30', 'aspect-locked scale')
  log('transform ok')
  // Add text
  await win.click('.library__tab:has-text("Text")')
  await win.click('.preset-card:has-text("Title")')
  assert.equal(await win.locator('.clip').count(), 4)
  log('added text')
  // Move playhead via ruler click and split the video
  const ruler = await win.locator('.timeline__ruler').boundingBox()
  await win.mouse.click(ruler.x + 60 * 2, ruler.y + 10) // 2s at 60px/s
  assert.equal(await win.locator('.transport__current').textContent(), '00:00:02:00')
  await win.click('.clip--video')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', 'split'))
  await win.waitForTimeout(100)
  assert.equal(await win.locator('.clip').count(), 5, 'split created a clip')
  log('split ok')
  // Drag the second half of the video to the right by 60px (1s)
  const halves = win.locator('.clip--video')
  const b = await halves.nth(1).boundingBox()
  await win.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await win.mouse.down()
  await win.mouse.move(b.x + b.width / 2 + 30, b.y + b.height / 2, { steps: 5 })
  await win.mouse.move(b.x + b.width / 2 + 60, b.y + b.height / 2, { steps: 5 })
  await win.mouse.up()
  const b2 = await halves.nth(1).boundingBox()
  assert.equal(Math.round(b2.x - b.x), 60, 'drag moved clip 1s')
  log('drag ok')
  await win.click('.preview__stage', { position: { x: 5, y: 5 } })
  await win.screenshot({ path: path.join(SP, '02-edited.png') })
  // Undo the drag (single step), check position restored
  await win.click('button[aria-label^="Undo Move clips"]')
  const b3 = await halves.nth(1).boundingBox()
  assert.equal(Math.round(b3.x - b.x), 0, 'undo restored in one step')
  // Redo with keyboard
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', 'redo'))
  await win.waitForTimeout(100)
  assert.equal(Math.round((await halves.nth(1).boundingBox()).x - b.x), 60, 'redo')
  log('undo/redo ok')
  // Play for ~1s
  await win.keyboard.press('Space')
  await win.waitForTimeout(1000)
  await win.keyboard.press('Space')
  assert.notEqual(await win.locator('.transport__current').textContent(), '00:00:02:00', 'playback advanced')
  log('playback ok')
  // Arrow key frame step
  const before = await win.locator('.transport__current').textContent()
  await win.keyboard.press('ArrowRight')
  assert.notEqual(await win.locator('.transport__current').textContent(), before, 'frame step')
  // Shortcuts don't fire while typing: focus the text area and press Space
  await win.click('.clip--text')
  const ta = win.locator('.prop-textarea')
  await ta.fill('Match Point')
  await ta.press('Space')
  assert.equal(await win.locator('.transport__play').getAttribute('aria-label'), 'Play', 'space in a text field must not start playback')
  log('shortcut guard ok')
  // Context menu on clip
  await win.click('.clip--image', { button: 'right' })
  assert.ok((await win.locator('.context-menu__item').count()) >= 6, 'context menu')
  await win.keyboard.press('Escape')
  // Resize left panel by dragging the resizer
  const rz = await win.locator('.resizer--vertical').first().boundingBox()
  await win.mouse.move(rz.x + 2, rz.y + rz.height / 2); await win.mouse.down(); await win.mouse.move(rz.x + 82, rz.y + rz.height / 2, { steps: 4 }); await win.mouse.up()
  assert.ok((await win.locator('.library').boundingBox()).width > 330, 'panel resized')
  log('resize ok')
  // Aspect ratio switch
  await win.selectOption('select[aria-label="Aspect ratio"]', '9:16')
  await win.waitForTimeout(200)
  await win.click('.preview__stage', { position: { x: 5, y: 5 } })
  await win.mouse.click(ruler.x + 90, ruler.y + 10)
  await win.screenshot({ path: path.join(SP, '03-vertical.png') })
  await win.selectOption('select[aria-label="Aspect ratio"]', '16:9')
  await win.mouse.click(ruler.x + 90, ruler.y + 10)
  await win.screenshot({ path: path.join(SP, '04-final.png') })
  assert.deepEqual(errors, [], 'no renderer errors')
  log('ALL PASSED')
  await app.close()
})().catch((e) => { console.error('FAIL', e.message); try { console.error('page errors:', JSON.stringify(errors)) } catch {} process.exit(1) })

