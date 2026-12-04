/**
 * End-to-end test of the bundled sound-effects library in the built app:
 * the Sounds tab lists the whole library, search and categories filter it,
 * hovering a row previews it, + adds it at the playhead, dragging it onto the
 * timeline places it where it was dropped, and the added sound is audible in
 * the offline mix (the same mix export uses).
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/sfx.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-sfx-e2e-'))
const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, '../../resources/sfx/catalog.json'), 'utf8'))

const log = (...a) => console.log('STEP', ...a)
const S = (s) => Math.round(s * 1e6)

;(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '.'],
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
  const count = async () => Number((await win.textContent('[data-testid="sound-count"]')).replace(/[^\d]/g, ''))

  // ---- 1. The tab lists the generated originals plus the whole bundled library.
  await win.click('.library__tab:has-text("Sounds")')
  await win.waitForFunction((n) => Number(document.querySelector('[data-testid="sound-count"]')?.textContent.replace(/[^\d]/g, '')) > n, catalog.sounds.length)
  const all = await count()
  assert.ok(all >= catalog.sounds.length + 30, `listed ${all}`)
  // Long lists render a page at a time.
  const rows = await win.$$eval('[data-testid="sound-list"] > .fx-sound', (els) => els.length)
  assert.ok(rows <= 150, `rendered rows ${rows}`)
  await win.click('[data-testid="sounds-more"]')
  assert.ok((await win.$$eval('[data-testid="sound-list"] > .fx-sound', (els) => els.length)) > rows, 'show more renders more rows')
  log('listed', all, 'sounds')

  // ---- 2. Search (name, tags, description; every word) and categories.
  await win.fill('.fx-tab input[type="search"]', 'applause')
  await win.waitForFunction(() => Number(document.querySelector('[data-testid="sound-count"]').textContent.replace(/[^\d]/g, '')) < 20)
  const applause = await count()
  assert.ok(applause >= 4, `applause results ${applause}`)
  await win.fill('.fx-tab input[type="search"]', 'tennis racket')
  await win.waitForSelector('[data-testid="sound-sfx-ad-racket-hit"]')
  await win.fill('.fx-tab input[type="search"]', '')
  await win.click('.fx-chip:has-text("Crowd & applause")')
  const crowd = await count()
  assert.equal(crowd, catalog.sounds.filter((s) => s.cat === 'crowd').length, 'crowd category')
  await win.click('.fx-chip:has-text("Whooshes & transitions")')
  const whooshes = await count()
  assert.ok(whooshes > catalog.sounds.filter((s) => s.cat === 'whoosh').length, 'whooshes include the generated originals')
  log('search + categories ok', { applause, crowd, whooshes })

  // ---- 3. Hover previews the sound (played from the app bundle).
  await win.fill('.fx-tab input[type="search"]', 'whoosh fast hard')
  const row = '[data-testid="sound-sfx-wz-whoosh-fast-hard"]'
  await win.waitForSelector(row)
  await win.hover(row)
  await win.waitForSelector(`${row}.is-playing`, { timeout: 5000 })
  await win.mouse.move(5, 5)
  await win.waitForSelector(`${row}:not(.is-playing)`, { timeout: 5000 })
  // Turning hover preview off stops hover playback.
  await win.uncheck('.fx-sounds__hover input')
  await win.hover(row)
  await win.waitForTimeout(600)
  assert.equal(await win.$(`${row}.is-playing`), null, 'no hover preview when turned off')
  await win.check('.fx-sounds__hover input')
  log('hover preview ok')

  // ---- 4. + adds it at the playhead; the copy lives in the user's library.
  await P((t) => window.__clPreview.editor.getState().setPlayhead(t), S(1))
  await win.click('[data-testid="add-sound-sfx-wz-whoosh-fast-hard"]')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'audio'))
  let cs = await clips()
  const added = cs.find((c) => c.type === 'audio')
  assert.equal(added.start, S(1), 'added at the playhead')
  const media = await P((id) => window.__clPreview.editor.getState().project.media[id], added.mediaId)
  assert.ok(media.path.startsWith(path.join(SP, 'home', 'Library', 'Sound Effects')), `copied into the library: ${media.path}`)
  assert.ok(fs.existsSync(media.path))
  const rms = await P(([a, b]) => window.__clPreview.mixRms(a, b), [S(1), S(1.25)])
  assert.ok(rms[0] > 0.01, `whoosh audible in the mix: ${rms}`)
  log('add at playhead ok', rms[0].toFixed(3))

  // ---- 5. Drag a sound onto the timeline: it lands where it was dropped.
  await win.click('.fx-chip:has-text("All")')
  await win.fill('.fx-tab input[type="search"]', 'applause crowd')
  const dragRow = '[data-testid="sound-sfx-wz-celebration-applause-big"]'
  await win.waitForSelector(dragRow)
  const lane = await win.$('.timeline__scroll')
  const box = await lane.boundingBox()
  const dropX = box.x + box.width * 0.6
  const dropY = box.y + 60
  const dt = await win.evaluateHandle(() => new DataTransfer())
  await win.dispatchEvent(dragRow, 'dragstart', { dataTransfer: dt })
  await win.dispatchEvent('.timeline__scroll', 'dragover', { dataTransfer: dt, clientX: dropX, clientY: dropY })
  await win.dispatchEvent('.timeline__scroll', 'drop', { dataTransfer: dt, clientX: dropX, clientY: dropY })
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'audio').length === 2, null, { timeout: 10000 })
  cs = await clips()
  const dropped = cs.find((c) => c.type === 'audio' && c.id !== added.id)
  assert.ok(dropped.start > S(1.5), `dropped at the pointer, not the playhead: ${dropped.start}`)
  assert.ok(dropped.name.toLowerCase().includes('applause'), dropped.name)
  const rms2 = await P(([a, b]) => window.__clPreview.mixRms(a, b), [dropped.start + S(0.2), dropped.start + S(0.8)])
  assert.ok(rms2[0] > 0.01, `applause audible in the mix: ${rms2}`)
  log('drag to timeline ok', dropped.start, rms2[0].toFixed(3))

  // ---- 6. Credits list the CC0 sources.
  await win.click('.fx-credits summary')
  const credits = await win.$$eval('.fx-credits li', (els) => els.length)
  assert.equal(credits, Object.keys(catalog.sources).length)

  assert.deepEqual(errors.filter((e) => !/Autoplay|play\(\) request was interrupted/.test(e)), [], 'no renderer errors')
  await app.close()
  console.log('SFX E2E OK')
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
