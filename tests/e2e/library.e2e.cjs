/**
 * E2E: media library (phase 2). Posters, conversion job for a codec Chromium
 * can't play, search/filter/sort, folders, rename, preview dialog, proxies,
 * replace/relink. Usage: npm run build && xvfb-run -a node tests/e2e/library.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-lib-'))
const ff = require('ffmpeg-static')
const gen = (args, name) => execFileSync(ff, ['-v', 'error', '-y', ...args, path.join(SP, name)])
gen(['-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-shortest', '-pix_fmt', 'yuv420p'], 'beach.mp4')
gen(['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25:duration=2', '-c:v', 'mpeg2video'], 'old camera.mkv')
gen(['-f', 'lavfi', '-i', 'color=c=orange:size=400x300', '-frames:v', '1'], 'logo.png')
gen(['-f', 'lavfi', '-i', 'sine=frequency=220:duration=5'], 'music.wav')
gen(['-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30:duration=3', '-pix_fmt', 'yuv420p'], 'beach v2.mp4')
const log = (...a) => console.log('STEP', ...a)
const send = (app, cmd) => app.evaluate(({ BrowserWindow }, cmd) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', cmd), cmd)
const mockOpen = (app, files) => app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, files)

;(async () => {
  const app = await _electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', '.'], env: { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: path.join(SP, 'home') } })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error' && !/ERR_|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 960))
  await win.waitForSelector('.toolbar')
  const newBtn = win.locator('[data-testid="home-new-project"]')
  if (await newBtn.count()) await newBtn.click()

  await mockOpen(app, ['beach.mp4', 'old camera.mkv', 'logo.png', 'music.wav'].map((f) => path.join(SP, f)))
  await win.click('text=Import')
  await win.waitForSelector('.media-card >> nth=3')
  // Posters for the video and image; the MPEG-2 file converts in the background, then gets one too.
  await win.waitForFunction(() => document.querySelectorAll('.media-card__poster').length >= 2, null, { timeout: 20000 })
  await win.waitForSelector('[data-media-id] >> text=old camera.mkv')
  await win.waitForFunction(() => {
    const card = [...document.querySelectorAll('.media-card')].find((c) => c.textContent.includes('old camera.mkv'))
    return card && card.querySelector('.media-card__poster') && !card.querySelector('.media-card__progress')
  }, null, { timeout: 60000 })
  log('posters + MPEG-2 conversion ok')
  await win.screenshot({ path: path.join(SP, '01-library.png') })

  // Search / filter / sort
  await win.fill('input[aria-label="Search media"]', 'beach')
  assert.equal(await win.locator('.media-card').count(), 1, 'search')
  await win.fill('input[aria-label="Search media"]', '')
  await win.selectOption('select[aria-label="Filter media"]', 'audio')
  assert.equal(await win.locator('.media-card').count(), 1, 'filter audio')
  await win.selectOption('select[aria-label="Filter media"]', 'all')
  await win.selectOption('select[aria-label="Sort media"]', 'name')
  assert.equal((await win.locator('.media-card__name').first().textContent()).trim(), 'beach.mp4', 'sort by name')
  await win.selectOption('select[aria-label="Sort media"]', 'duration')
  assert.equal((await win.locator('.media-card__name').first().textContent()).trim(), 'music.wav', 'sort by duration')
  log('search/filter/sort ok')

  // Rename media via context menu (display name only)
  await win.click('.media-card:has-text("logo.png")', { button: 'right' })
  await win.click('.context-menu__item:has-text("Rename")')
  await win.fill('.media-card__rename', 'Scoreboard logo')
  await win.press('.media-card__rename', 'Enter')
  await win.waitForSelector('.media-card__name:text("Scoreboard logo")')
  assert.ok(fs.existsSync(path.join(SP, 'logo.png')), 'original file untouched')
  log('rename ok')

  // Folders: create + rename, move media into it, open it, breadcrumbs, undo
  await win.click('button[aria-label="New folder"]')
  await win.fill('.media-card__rename', 'Graphics')
  await win.press('.media-card__rename', 'Enter')
  await win.waitForSelector('.media-card--folder:has-text("Graphics")')
  await win.click('.media-card:has-text("Scoreboard logo")', { button: 'right' })
  await win.click('.context-menu__item:has-text("Move to Graphics")')
  assert.equal(await win.locator('.media-card:has-text("Scoreboard logo")').count(), 0, 'moved out of root')
  await win.dblclick('.media-card--folder:has-text("Graphics")')
  await win.waitForSelector('.library-crumbs')
  assert.equal(await win.locator('.media-card').count(), 1, 'folder shows its media')
  // Imports go into the open folder
  await mockOpen(app, [path.join(SP, 'beach v2.mp4')])
  await win.click('text=Import')
  await win.waitForSelector('.media-card:has-text("beach v2.mp4")')
  await win.click('.library-crumbs button:has-text("Media")')
  assert.equal(await win.locator('.media-card:has-text("beach v2.mp4")').count(), 0, 'import landed in folder')
  // Searching looks everywhere
  await win.fill('input[aria-label="Search media"]', 'Scoreboard')
  assert.equal(await win.locator('.media-card').count(), 1, 'search finds media inside folders')
  await win.fill('input[aria-label="Search media"]', '')
  log('folders ok')

  // Preview dialog with metadata
  await win.click('.media-card:has-text("beach.mp4")', { button: 'right' })
  await win.click('.context-menu__item:has-text("Preview and info")')
  await win.waitForSelector('.media-preview video')
  const meta = await win.locator('.media-preview__meta').textContent()
  assert.ok(meta.includes('320 × 180') && meta.includes('30 fps') && meta.includes('h264'), 'metadata shown: ' + meta)
  await win.waitForFunction(() => document.querySelector('.media-preview video').readyState >= 2, null, { timeout: 10000 })
  await win.screenshot({ path: path.join(SP, '02-preview.png') })
  await win.keyboard.press('Escape')
  assert.equal(await win.locator('.media-preview').count(), 0, 'dialog closed')
  log('preview ok')

  // Proxy
  await win.click('.media-card:has-text("beach.mp4")', { button: 'right' })
  await win.click('.context-menu__item:has-text("Create proxy")')
  await win.waitForSelector('.media-card:has-text("beach.mp4") .media-card__badge:text("P")', { timeout: 30000 })
  log('proxy ok')

  // Reuse: same media added twice
  await win.dblclick('.media-card:has-text("beach.mp4")')
  await win.dblclick('.media-card:has-text("beach.mp4")')
  assert.equal(await win.locator('.clip--video').count(), 2, 'media reused')

  // Replace file (relink to another file)
  await mockOpen(app, [path.join(SP, 'beach v2.mp4')])
  await win.click('.media-card:has-text("beach.mp4")', { button: 'right' })
  await win.click('.context-menu__item:has-text("Replace file")')
  await win.waitForFunction(() => [...document.querySelectorAll('.media-card')].some((c) => c.textContent.includes('beach.mp4') && c.title.endsWith('beach v2.mp4')))
  assert.equal(await win.locator('.clip--video').count(), 2, 'clips kept after relink')
  log('replace/relink ok')

  // Audio tab shows only audio
  await win.click('.library__tab:has-text("Audio")')
  assert.equal(await win.locator('.media-card').count(), 1)
  await win.click('.library__tab:has-text("Media")')
  await win.screenshot({ path: path.join(SP, '03-final.png') })
  assert.deepEqual(errors, [], 'no renderer errors')
  console.log('screenshots in', SP)
  log('ALL PASSED')
  await app.close()
})().catch((e) => { console.error('FAIL', e.message); process.exit(1) })
