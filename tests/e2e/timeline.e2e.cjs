/**
 * End-to-end test of the multitrack timeline (phase 3) in the real Electron app.
 * Usage: npm run build && node tests/e2e/timeline.e2e.cjs  (Linux CI: under xvfb-run)
 * Covers marquee selection, dragging into a new track, ripple trim, solo,
 * markers, edit-point navigation, zoom to fit, customizable shortcuts, and a
 * performance check with ~3,000 clips over more than an hour.
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-tl-'))
const ff = require('ffmpeg-static')
execFileSync(ff, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30:duration=4', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-shortest', '-pix_fmt', 'yuv420p', path.join(SP, 'rally.mp4')])
execFileSync(ff, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=orange:size=400x300', '-frames:v', '1', path.join(SP, 'logo.png')])
execFileSync(ff, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=6', path.join(SP, 'music.wav')])
const log = (...a) => console.log('STEP', ...a)
const PPS = 60

;(async () => {
  const app = await _electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', '.'] })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  const menu = (cmd) => app.evaluate(({ BrowserWindow }, cmd) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', cmd), cmd)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 960))
  await win.waitForSelector('.toolbar, [data-testid="home-new-project"]')
  // The media/persistence work adds a home screen; start a new project if it is shown.
  if (await win.locator('[data-testid="home-new-project"]').count()) await win.click('[data-testid="home-new-project"]')
  await win.waitForSelector('.timeline')
  // Start from default shortcuts even if a previous run changed them.
  await win.evaluate(() => localStorage.removeItem('creatorland.shortcuts.v1'))
  await win.reload()
  if (await win.locator('[data-testid="home-new-project"]').count()) await win.click('[data-testid="home-new-project"]')
  await win.waitForSelector('.timeline')

  const files = ['rally.mp4', 'logo.png', 'music.wav'].map((f) => path.join(SP, f))
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, files)
  await win.click('text=Import')
  await win.waitForSelector('.media-card >> nth=2')
  const time = () => win.locator('.transport__current').textContent()
  const lanes = win.locator('.timeline__lanes')
  const clipCount = async () => Number(await lanes.getAttribute('data-clip-count'))

  // Two videos back to back on the main track, music below.
  await win.dblclick('.media-card:has-text("rally.mp4")')
  await win.keyboard.press('End')
  await win.dblclick('.media-card:has-text("rally.mp4")')
  await win.keyboard.press('Home')
  await win.dblclick('.media-card:has-text("music.wav")')
  assert.equal(await win.locator('.clip--video').count(), 2)
  assert.equal(await win.locator('.track-header').count(), 2, 'both videos on one track')
  const v = win.locator('.clip--video')
  const v0 = await v.nth(0).boundingBox()
  const v1 = await v.nth(1).boundingBox()
  assert.equal(Math.round(v1.x - v0.x), 4 * PPS, 'second clip starts at 4s')
  log('setup ok')

  // --- marquee selection: drag a box from empty space over both videos ---
  await win.mouse.click(v1.x + v1.width + 200, v1.y + v1.height / 2) // empty: deselect
  assert.equal(await win.locator('.clip.is-selected').count(), 0)
  await win.mouse.move(v1.x + v1.width + 100, v1.y + 4)
  await win.mouse.down()
  await win.mouse.move(v0.x + 30, v0.y + 10, { steps: 8 })
  assert.equal(await win.locator('.marquee').count(), 1, 'marquee visible')
  await win.mouse.up()
  assert.equal(await win.locator('.clip.is-selected').count(), 2, 'marquee selected both videos (not the music)')
  // shift-marquee over the music adds to the selection
  const m0 = await win.locator('.clip--audio').boundingBox()
  await win.keyboard.down('Shift')
  await win.mouse.move(m0.x + m0.width + 50, m0.y + m0.height / 2)
  await win.mouse.down()
  await win.mouse.move(m0.x + m0.width - 20, m0.y + m0.height / 2 + 2, { steps: 4 })
  await win.mouse.up()
  await win.keyboard.up('Shift')
  assert.equal(await win.locator('.clip.is-selected').count(), 3, 'additive marquee')
  await win.keyboard.press('Escape')
  assert.equal(await win.locator('.clip.is-selected').count(), 0, 'Escape deselects')
  log('marquee ok')

  // --- drag the second video above the top track: creates a new track ---
  const ruler = await win.locator('.timeline__ruler').boundingBox()
  await win.mouse.move(v1.x + v1.width / 2, v1.y + v1.height / 2)
  await win.mouse.down()
  await win.mouse.move(v1.x + v1.width / 2, ruler.y + ruler.height + 2, { steps: 6 })
  await win.mouse.move(v1.x + v1.width / 2, ruler.y + ruler.height / 2, { steps: 4 })
  assert.equal(await win.locator('.new-track-hint').count(), 1, 'new-track hint shown')
  await win.mouse.up()
  assert.equal(await win.locator('.track-header').count(), 3, 'new track created')
  const firstLaneClips = win.locator('.lane >> nth=0').locator('.clip')
  assert.equal(await firstLaneClips.count(), 1, 'clip moved into the new top track')
  await win.click('button[aria-label^="Undo Move clips"]')
  assert.equal(await win.locator('.track-header').count(), 2, 'one undo step removes the track again')
  log('drag to new track ok')

  // --- drag between existing tracks (video onto a fresh video track) ---
  await win.click('button:has-text("Video track")')
  const top = await win.locator('.lane >> nth=0').boundingBox()
  const vb = await v.nth(1).boundingBox()
  await win.mouse.move(vb.x + 20, vb.y + vb.height / 2)
  await win.mouse.down()
  await win.mouse.move(vb.x + 20, top.y + top.height / 2, { steps: 8 })
  await win.mouse.up()
  assert.equal(await win.locator('.lane >> nth=0').locator('.clip--video').count(), 1, 'moved across tracks')
  await win.click('button[aria-label^="Undo Move clips"]')
  await win.click('button[aria-label^="Undo Add video track"]')
  assert.equal(await win.locator('.track-header').count(), 2)
  log('move across tracks ok')

  // --- trims: normal trim stops at the neighbour, ripple trim moves it ---
  const endHandle = async (i) => {
    const b = await v.nth(i).boundingBox()
    return { x: b.x + b.width - 5, y: b.y + b.height / 2 } // inside the handle, past a selected clip's 2px border
  }
  let h = await endHandle(0)
  await win.mouse.move(h.x, h.y); await win.mouse.down(); await win.mouse.move(h.x - PPS, h.y, { steps: 6 }); await win.mouse.up()
  assert.equal(Math.round((await v.nth(0).boundingBox()).width), 3 * PPS, 'trimmed to 3s')
  assert.equal(Math.round((await v.nth(1).boundingBox()).x - v0.x), 4 * PPS, 'neighbour unchanged without ripple')
  await menu('undo')
  await win.click('.timeline__ripple')
  h = await endHandle(0)
  await win.mouse.move(h.x, h.y); await win.mouse.down(); await win.mouse.move(h.x - PPS, h.y, { steps: 6 }); await win.mouse.up()
  assert.equal(Math.round((await v.nth(0).boundingBox()).width), 3 * PPS, 'ripple trimmed to 3s')
  assert.equal(Math.round((await v.nth(1).boundingBox()).x - v0.x), 3 * PPS, 'ripple pulled the next clip to 3s')
  await win.click('.timeline__ripple')
  log('ripple trim ok')

  // --- frame-accurate: a drag lands exactly on frame boundaries ---
  const b1 = await v.nth(1).boundingBox()
  await win.mouse.move(b1.x + 30, b1.y + 10); await win.mouse.down()
  await win.mouse.move(b1.x + 30 + 37.3, b1.y + 10, { steps: 5 }); await win.mouse.up()
  const movedStart = Number(await v.nth(1).getAttribute('data-start'))
  const frames = (movedStart * 30) / 1e6
  assert.ok(Math.abs(frames - Math.round(frames)) < 1e-3 && movedStart !== 3e6, `start ${movedStart}µs is on a frame boundary`)
  await win.keyboard.press('Home')
  await win.keyboard.press('ArrowDown') // first edit point: end of clip 1 (3s)
  assert.equal(await time(), '00:00:03:00', 'next edit point')
  await win.keyboard.press('ArrowDown') // start of moved clip
  const t = await time()
  assert.match(t, /^00:00:03:\d\d$/)
  assert.notEqual(t, '00:00:03:00')
  await win.keyboard.press('ArrowUp')
  assert.equal(await time(), '00:00:03:00', 'previous edit point')
  await win.keyboard.press('Shift+ArrowRight')
  assert.equal(await time(), '00:00:04:00', 'shift+arrow = one second')
  await menu('undo')
  log('edit-point navigation ok')

  // --- solo ---
  const solo = win.locator('.track-header--audio .track-header__solo')
  await solo.click()
  assert.match(await solo.getAttribute('class'), /is-active/, 'solo on')
  await solo.click()
  log('solo ok')

  // --- markers: add, drag, rename, jump ---
  await win.mouse.click(ruler.x + 1 * PPS, ruler.y + 20)
  await win.keyboard.press('m')
  const marker = win.locator('.marker').first()
  assert.equal(await win.locator('.marker').count(), 1)
  const mb = await marker.boundingBox()
  await win.mouse.move(mb.x + mb.width / 2, mb.y + mb.height / 2); await win.mouse.down()
  await win.mouse.move(mb.x + mb.width / 2 + PPS, mb.y + mb.height / 2, { steps: 5 }); await win.mouse.up()
  assert.match(await marker.getAttribute('title'), /00:00:02:00/, 'marker dragged to 2s')
  await marker.dblclick()
  await win.locator('.marker__rename').fill('Ace')
  await win.keyboard.press('Enter')
  assert.equal(await win.locator('.marker__label').textContent(), 'Ace')
  await win.keyboard.press('Home')
  await win.keyboard.press('Shift+ArrowDown')
  assert.equal(await time(), '00:00:02:00', 'jump to next marker')
  log('markers ok')

  // --- customizable shortcuts ---
  await win.keyboard.press('Control+/')
  await win.waitForSelector('.shortcuts')
  await win.click('[data-command="addMarker"] .shortcuts__combo')
  await win.keyboard.press('Space')
  assert.match(await win.locator('.shortcuts__error').textContent(), /Play \/ pause/, 'conflict refused')
  await win.keyboard.press('Shift+K')
  assert.equal(await win.locator('[data-command="addMarker"] .shortcuts__combo').textContent(), 'Shift+K')
  await win.keyboard.press('Escape')
  assert.equal(await win.locator('.shortcuts').count(), 0, 'dialog closed')
  await win.keyboard.press('ArrowRight')
  await win.keyboard.press('m')
  assert.equal(await win.locator('.marker').count(), 1, 'old shortcut no longer adds a marker')
  await win.keyboard.press('Shift+K')
  assert.equal(await win.locator('.marker').count(), 2, 'new shortcut adds a marker')
  // typing in a field never fires it
  await win.locator('.track-header__name').first().dblclick()
  await win.keyboard.press('Shift+K')
  await win.keyboard.press('Escape')
  assert.equal(await win.locator('.marker').count(), 2, 'shortcut ignored while typing')
  await win.keyboard.press('Control+/')
  await win.click('.shortcuts button:has-text("Reset all")')
  await win.keyboard.press('Escape')
  log('shortcuts ok')

  // --- zoom to fit ---
  await win.keyboard.press('Shift+Z')
  await win.waitForTimeout(100)
  const scroll = await win.locator('.timeline__scroll').boundingBox()
  const am = await win.locator('.clip--audio').boundingBox()
  const lastRight = Math.max((await v.nth(1).boundingBox()).x + (await v.nth(1).boundingBox()).width, am.x + am.width)
  assert.ok(lastRight <= scroll.x + scroll.width && lastRight > scroll.x + scroll.width * 0.6, 'fit fills the view')
  log('zoom to fit ok')
  await win.screenshot({ path: path.join(SP, 'timeline-small.png') })

  // --- performance: ~3,000 clips over more than an hour ---
  for (let i = 0; i < 10; i++) {
    await menu('selectAll')
    await menu('duplicate')
  }
  await win.waitForTimeout(200)
  const n = await clipCount()
  const dur = Number(await lanes.getAttribute('data-duration'))
  console.log('clips', n, 'duration (s)', dur / 1e6)
  assert.ok(n >= 3000, 'many clips')
  assert.ok(dur >= 3600e6, 'over an hour')
  await win.keyboard.press('Escape')
  await win.keyboard.press('Shift+Z')
  await win.waitForTimeout(100)
  await win.locator('.timeline__zoom').fill('70') // zoom in a lot
  await win.waitForTimeout(100)
  const domClips = await win.locator('.clip').count()
  console.log('clip elements in DOM', domClips)
  assert.ok(domClips < 200, 'virtualized: only nearby clips are rendered')
  // scroll through the hour and measure frame times
  const perf = await win.evaluate(async () => {
    const el = document.querySelector('.timeline__scroll')
    const times = []
    let last = performance.now()
    for (let i = 0; i < 60; i++) {
      el.scrollLeft += el.clientWidth * 3
      await new Promise((r) => requestAnimationFrame(() => r()))
      const now = performance.now()
      times.push(now - last)
      last = now
    }
    times.sort((a, b) => a - b)
    return { median: times[30], p90: times[54], visible: document.querySelectorAll('.clip').length }
  })
  console.log('scroll frame ms', perf)
  assert.ok(perf.visible > 0, 'clips rendered after scrolling')
  assert.ok(perf.median < 50, 'scrolling stays smooth')
  // drag a clip deep into the timeline and time each move
  const anyClip = win.locator('.clip--video').first()
  const cb = await anyClip.boundingBox()
  await anyClip.click()
  await win.mouse.move(cb.x + 10, cb.y + 10)
  const t0 = Date.now()
  await win.mouse.down()
  for (let i = 1; i <= 20; i++) await win.mouse.move(cb.x + 10 - i * 3, cb.y + 10)
  await win.mouse.up()
  const perMove = (Date.now() - t0) / 20
  console.log('ms per drag move with', n, 'clips:', perMove.toFixed(1))
  assert.ok(perMove < 100, 'dragging stays responsive')
  await win.screenshot({ path: path.join(SP, 'timeline-many.png') })

  assert.deepEqual(errors, [], 'no renderer errors')
  console.log('screenshots in', SP)
  log('ALL PASSED')
  await app.close()
})().catch((e) => { console.error('FAIL', e.message); process.exit(1) })
