/**
 * End-to-end test of the (currently empty) bundled sound-effects library:
 *  - the Sounds tab shows the "no sound effects" notice, lists only the
 *    generated music loops, and shows no credits;
 *  - a project that used a sound effect which is no longer on disk opens fine:
 *    the sound is flagged as missing media, its clip stays on the timeline and
 *    the offline mix (the one export uses) still runs.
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
const SOUNDS_COUNT = 6 // generated music loops in core/audio/synth.ts

const log = (...a) => console.log('STEP', ...a)
const S = (s) => Math.round(s * 1e6)
const send = (app, cmd) => app.evaluate(({ BrowserWindow }, cmd) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', cmd), cmd)

// A sound effect copied into the user's library by an older version of the app.
const OLD_DIR = path.join(HOME, 'Library', 'Sound Effects', 'whoosh')
const OLD = path.join(OLD_DIR, 'Whoosh, fast and hard.wav')
fs.mkdirSync(OLD_DIR, { recursive: true })
execFileSync(require('ffmpeg-static'), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=660:duration=1', OLD])

;(async () => {
  assert.equal(catalog.sounds.length, 0, 'bundled library is empty')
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

  // ---- 1. Sounds tab: empty notice, only the music loops, no credits.
  await win.click('.library__tab:has-text("Sounds")')
  await win.waitForSelector('[data-testid="sfx-empty"]')
  const count = Number((await win.textContent('[data-testid="sound-count"]')).replace(/[^\d]/g, ''))
  assert.equal(count, SOUNDS_COUNT, `only music listed, got ${count}`)
  assert.equal(await win.locator('[data-testid^="sound-sfx-"]').count(), 0, 'no bundled effects listed')
  assert.equal(await win.locator('.fx-credits').count(), 0, 'no credits for an empty library')
  log('empty library ok')

  // ---- 2. A project that used a sound effect, saved, then the file disappears.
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

  assert.deepEqual(errors.filter((e) => !/Autoplay|play\(\) request was interrupted/.test(e)), [], 'no renderer errors')
  await app.close()
  console.log('SFX E2E OK')
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
