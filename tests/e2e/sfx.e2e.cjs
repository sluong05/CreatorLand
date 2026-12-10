/**
 * End-to-end test of the bundled sound-effects library (Steven's 12 sounds plus
 * 107 Freesound CC0 sounds):
 *  - a project that used a sound effect which is no longer on disk (the CC0
 *    library removed in Dec 2026) opens fine: the sound is flagged as missing
 *    media, its clip stays on the timeline and the offline mix still runs;
 *  - the Sounds tab lists the library, its categories and search filter it,
 *    hovering a row previews it, + adds the tennis hit at the playhead (audible
 *    in the offline mix export uses), and dragging applause onto the timeline
 *    places it where it was dropped; credits list the source.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/sfx.e2e.cjs
 */
const { _electron } = require('playwright-core')
const { execFileSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-sfx-e2e-'))
const HOME = path.join(SP, 'home')
const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, '../../resources/sfx/catalog.json'), 'utf8'))
const MUSIC_COUNT = 6 // generated music loops in core/audio/synth.ts

const log = (...a) => console.log('STEP', ...a)
const S = (s) => Math.round(s * 1e6)
const send = (app, cmd) => app.evaluate(({ BrowserWindow }, cmd) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', cmd), cmd)

// A sound effect copied into the user's library by an older version of the app.
const OLD_DIR = path.join(HOME, 'Library', 'Sound Effects', 'whoosh')
const OLD = path.join(OLD_DIR, 'Whoosh, fast and hard.wav')
fs.mkdirSync(OLD_DIR, { recursive: true })
execFileSync(require('ffmpeg-static'), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=660:duration=1', OLD])

;(async () => {
  const N = catalog.sounds.length
  assert.equal(N, 119, 'bundled library has 119 sounds')
  const searchText = (x) => `${x.name} ${x.tags.join(' ')} ${x.desc || ''} ${x.cat}`.toLowerCase()
  const expectHits = (q) => catalog.sounds.filter((x) => q.toLowerCase().split(/\s+/).every((w) => searchText(x).includes(w))).length
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '.'],
    env: { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: HOME }
  })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error' && !/ERR_|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  const first = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await first.getAttribute('data-testid')) === 'home-new-project') await first.click()
  await win.waitForSelector('.toolbar')
  const P = (fn, arg) => win.evaluate(fn, arg)
  const clips = () => P(() => Object.values(window.__clPreview.editor.getState().project.clips))

  // ---- 1. A project that used a sound effect, saved, then the file disappears.
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [OLD])
  await win.click('.library__tab:has-text("Media")').catch(() => {})
  await win.click('text=Import')
  await win.waitForSelector('.media-card')
  await win.dblclick('.media-card')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'audio'))
  await win.dblclick('.project-name')
  await win.fill('.project-name-input', 'Old SFX')
  await win.press('.project-name-input', 'Enter')
  await send(app, 'save')
  await win.waitForFunction(() => !document.querySelector('.project-name__dirty'))
  await send(app, 'home')
  await win.waitForSelector('.project-card:has-text("Old SFX")')
  fs.rmSync(OLD)
  await win.dblclick('.project-card:has-text("Old SFX")')
  await win.waitForSelector('.toolbar')
  await win.click('.library__tab:has-text("Media")').catch(() => {})
  await win.waitForSelector('.media-card.is-missing')
  const cs = await clips()
  const clip = cs.find((c) => c.type === 'audio')
  assert.ok(clip, 'clip kept on the timeline')
  const rms = await P(([a, b]) => window.__clPreview.mixRms(a, b), [clip.start, clip.start + S(0.5)])
  assert.ok(Array.isArray(rms) && rms.every((v) => Number.isFinite(v)), `mix still runs: ${rms}`)
  log('missing sound effect ok', rms)
  const oldClipId = clip.id
  const newAudio = async () => (await clips()).filter((c) => c.type === 'audio' && c.id !== oldClipId)
  const count = async () => Number((await win.textContent('[data-testid="sound-count"]')).replace(/[^\d]/g, ''))

  // ---- 2. Sounds tab lists the music loops plus every bundled sound.
  await win.click('.library__tab:has-text("Sounds")')
  await win.waitForFunction((n) => Number(document.querySelector('[data-testid="sound-count"]')?.textContent.replace(/[^\d]/g, '')) === n, MUSIC_COUNT + N)
  assert.equal(await win.locator('[data-testid="sfx-empty"]').count(), 0, 'no empty notice')
  assert.equal(await win.locator('[data-testid^="sound-sfx-"]').count(), N, 'all bundled sounds listed')
  log('listed', await count(), 'sounds')

  // ---- 3. Categories and search.
  const inCat = (c) => catalog.sounds.filter((x) => x.cat === c).length
  for (const [label, id] of [['Tennis', 'tennis'], ['Crowd', 'crowd'], ['Pops, clicks & dings', 'ui'], ['Hits & impacts', 'impact'], ['Comedy & reactions', 'comedy'], ['Camera & tech', 'tech']]) {
    await win.click(`.fx-chip:has-text("${label}")`)
    assert.equal(await count(), inCat(id), `${label} category`)
  }
  await win.click('.fx-chip:has-text("Tennis")')
  const tennisRows = await win.$$eval('[data-testid^="sound-sfx-"]', (els) => els.map((e) => e.getAttribute('data-testid')))
  for (const id of ['tennis-ball-bounce', 'tennis-ball-hit', 'tennis-smash', 'tennis-referee-whistle']) assert.ok(tennisRows.includes(`sound-sfx-${id}`), id)
  await win.click('.fx-chip:has-text("All")')
  await win.fill('.fx-tab input[type="search"]', 'referee whistle')
  await win.waitForFunction(() => document.querySelector('[data-testid="sound-count"]').textContent.trim().startsWith('1 '))
  await win.waitForSelector('[data-testid="sound-sfx-tennis-referee-whistle"]')
  await win.fill('.fx-tab input[type="search"]', 'record scratch')
  await win.waitForFunction((n) => Number(document.querySelector('[data-testid="sound-count"]').textContent.replace(/[^\d]/g, '')) === n, expectHits('record scratch'))
  await win.fill('.fx-tab input[type="search"]', 'whoosh')
  await win.waitForSelector('[data-testid="sound-sfx-whoosh-2"]')
  log('search + categories ok')

  // ---- 4. Hover previews the sound (played from the app bundle).
  await win.fill('.fx-tab input[type="search"]', 'tennis hit')
  const row = '[data-testid="sound-sfx-tennis-ball-hit"]'
  await win.waitForSelector(row)
  await win.hover(row)
  await win.waitForSelector(`${row}.is-playing`, { timeout: 5000 })
  await win.mouse.move(5, 5)
  log('hover preview ok')

  // ---- 5. + adds it at the playhead; the copy lives in the user's library and is audible.
  await P((t) => window.__clPreview.editor.getState().setPlayhead(t), S(20))
  await win.click('[data-testid="add-sound-sfx-tennis-ball-hit"]')
  await win.waitForFunction((old) => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'audio' && c.id !== old), oldClipId)
  const [added] = await newAudio()
  assert.equal(added.start, S(20), 'added at the playhead')
  const media = await P((id) => window.__clPreview.editor.getState().project.media[id], added.mediaId)
  assert.equal(media.path, path.join(HOME, 'Library', 'Sound Effects', 'tennis', 'Tennis ball hit.ogg'))
  assert.ok(fs.existsSync(media.path))
  const hit = await P(([a, b]) => window.__clPreview.mixRms(a, b), [S(20), S(20.2)])
  assert.ok(hit[0] > 0.01, `tennis hit audible in the mix: ${hit}`)
  log('add at playhead ok', hit[0].toFixed(3))

  // ---- 6. Drag applause onto the timeline: it lands where it was dropped.
  await win.fill('.fx-tab input[type="search"]', 'applause')
  const dragRow = '[data-testid="sound-sfx-crowd-applause"]'
  await win.waitForSelector(dragRow)
  const lane = await win.$('.timeline__scroll')
  const box = await lane.boundingBox()
  const dropX = box.x + box.width * 0.6
  const dropY = box.y + 60
  const dt = await win.evaluateHandle(() => new DataTransfer())
  await win.dispatchEvent(dragRow, 'dragstart', { dataTransfer: dt })
  await win.dispatchEvent('.timeline__scroll', 'dragover', { dataTransfer: dt, clientX: dropX, clientY: dropY })
  await win.dispatchEvent('.timeline__scroll', 'drop', { dataTransfer: dt, clientX: dropX, clientY: dropY })
  await win.waitForFunction((old) => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'audio' && c.id !== old).length === 2, oldClipId, { timeout: 10000 })
  const dropped = (await newAudio()).find((c) => c.id !== added.id)
  assert.notEqual(dropped.start, S(20), 'dropped at the pointer, not the playhead')
  assert.ok(dropped.name.toLowerCase().includes('applause'), dropped.name)
  const clap = await P(([a, b]) => window.__clPreview.mixRms(a, b), [dropped.start + S(0.5), dropped.start + S(2)])
  assert.ok(clap[0] > 0.01, `applause audible in the mix: ${clap}`)
  log('drag to timeline ok', dropped.start, clap[0].toFixed(3))

  // ---- 7. Credits list the sources, and every Freesound sound with its author.
  await win.click('.fx-credits summary')
  const credits = await win.$$eval('.fx-credits > ul:first-of-type li', (els) => els.map((e) => e.textContent))
  for (const src of Object.values(catalog.sources)) assert.ok(credits.includes(`${src.title} by ${src.author} (${src.license})`), src.title)
  const perSound = await win.$$eval('[data-testid="sfx-credits-per-sound"] li', (els) => els.map((e) => e.textContent))
  assert.equal(perSound.length, 107, 'every Freesound sound credited')
  assert.ok(perSound.includes('Referee whistle: SpliceSound (freesound.org/s/218318/)'), perSound.slice(0, 3).join(' | '))
  // A new Freesound sound plays: + adds the tennis smash and it is audible.
  await win.fill('.fx-tab input[type="search"]', 'smash')
  await P((t) => window.__clPreview.editor.getState().setPlayhead(t), S(40))
  await win.click('[data-testid="add-sound-sfx-tennis-smash"]')
  await win.waitForFunction((old) => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'audio' && c.id !== old).length === 3, oldClipId)
  const smash = await P(([a, b]) => window.__clPreview.mixRms(a, b), [S(40), S(40.3)])
  assert.ok(smash[0] > 0.01, `tennis smash audible in the mix: ${smash}`)
  log('credits + freesound sound ok', smash[0].toFixed(3))

  assert.deepEqual(errors.filter((e) => !/Autoplay|play\(\) request was interrupted/.test(e)), [], 'no renderer errors')
  await app.close()
  console.log('SFX E2E OK')
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
