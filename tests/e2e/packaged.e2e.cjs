/**
 * Smoke test of a PACKAGED build (electron-builder output), not the dev build:
 * the app starts, the bundled ffmpeg/ffprobe are found inside
 * app.asar.unpacked and run, a video imports (ffprobe + thumbnails) and the
 * hardware encoders FFmpeg reports are printed.
 *
 * Usage:
 *   npm run dist:mac && node tests/e2e/packaged.e2e.cjs            (macOS, GitHub macOS job)
 *   npx electron-builder --linux dir && xvfb-run -a node tests/e2e/packaged.e2e.cjs   (Linux check)
 * CREATORLAND_APP=/path/to/executable overrides the auto-detected binary.
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')

function findApp() {
  if (process.env.CREATORLAND_APP) return process.env.CREATORLAND_APP
  const rel = path.join(__dirname, '..', '..', 'release')
  const candidates = [
    path.join(rel, 'mac-arm64', 'CreatorLand.app', 'Contents', 'MacOS', 'CreatorLand'),
    path.join(rel, 'mac', 'CreatorLand.app', 'Contents', 'MacOS', 'CreatorLand'),
    path.join(rel, 'linux-unpacked', 'creatorland')
  ]
  const found = candidates.find((c) => fs.existsSync(c))
  if (!found) throw new Error('No packaged app in release/. Build one first (npm run dist:mac).')
  return found
}

const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-packaged-'))
const APP = findApp()
const log = (...a) => console.log('STEP', ...a)

;(async () => {
  console.log('packaged app:', APP)
  const app = await _electron.launch({
    executablePath: APP,
    args: process.platform === 'linux' ? ['--no-sandbox'] : [],
    env: { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: path.join(SP, 'home') }
  })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  await win.waitForSelector('.home', { timeout: 30_000 })
  assert.equal(await app.evaluate(({ app }) => app.isPackaged), true, 'running the packaged app')
  log('home screen ok')

  const info = await win.evaluate(() => window.creatorland.app.getInfo())
  console.log('arch:', info.arch, '\nffmpeg:', info.ffmpegPath, '\nffprobe:', info.ffprobePath, '\nversion:', info.ffmpegVersion)
  assert.ok(info.ffmpegPath && info.ffmpegPath.includes('app.asar.unpacked'), 'ffmpeg found inside the app bundle')
  assert.ok(info.ffprobePath && info.ffprobePath.includes('app.asar.unpacked'), 'ffprobe found inside the app bundle')
  assert.ok(info.ffmpegVersion && /ffmpeg version/i.test(info.ffmpegVersion), 'bundled ffmpeg runs')
  if (process.platform === 'darwin') assert.equal(info.arch, 'arm64', 'native Apple Silicon build (not Rosetta)')
  log('bundled binaries ok')

  // Make a clip with the BUNDLED ffmpeg, then import it through the real UI (ffprobe + thumbnails).
  const clip = path.join(SP, 'clip.mp4')
  execFileSync(info.ffmpegPath, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30:duration=2', '-pix_fmt', 'yuv420p', clip])
  await win.click('[data-testid="home-new-project"]')
  await win.waitForSelector('.toolbar')
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }) }, clip)
  await win.click('text=Import')
  await win.waitForSelector('.media-card')
  await win.waitForFunction(() => /0:0?2|00:02/.test(document.querySelector('.media-card')?.textContent ?? ''), null, { timeout: 20_000 })
  log('import + probe ok')

  const caps = await win.evaluate(() => window.creatorland.export.capabilities())
  console.log('export encoders:', caps.encoders.length, 'hardware:', JSON.stringify(caps.hardware))
  await win.screenshot({ path: path.join(SP, 'packaged.png') })
  assert.deepEqual(errors, [])
  await app.close()
  console.log('PACKAGED E2E PASSED (screenshot in ' + SP + ')')
  process.exit(0)
})().catch((e) => {
  console.error('PACKAGED E2E FAILED', e)
  process.exit(1)
})
