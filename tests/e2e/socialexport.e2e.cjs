/**
 * End-to-end test of the Instagram Reels / TikTok export: File › Export for
 * Reels opens the dialog on the Reels preset, the upload checks flag captions
 * under the app buttons, "Move captions up" fixes them, and the exported file
 * is an upload-ready 1080×1920 H.264/AAC MP4 at the footage's 59.94 fps with
 * the captions burned in.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/socialexport.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-social-e2e-'))
const OUT = path.join(SP, 'out')
fs.mkdirSync(OUT)
const SHOTS = process.env.SHOTS_DIR
const ff = require('ffmpeg-static')
const fp = require('@ffprobe-installer/ffprobe').path
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
// 4 s vertical clip at 59.94 fps (like a phone) in flat blue, with a tone.
run(['-f', 'lavfi', '-i', 'color=c=0x2050c0:s=1080x1920:r=60000/1001:d=4', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=4',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', path.join(SP, 'rally.mp4')])
const log = (...a) => console.log('STEP', ...a)

;(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.'],
    env: { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: path.join(SP, 'home'), XDG_CONFIG_HOME: path.join(SP, 'config') }
  })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  const P = (fn, arg) => win.evaluate(fn, arg)
  const send = (cmd) => app.evaluate(({ BrowserWindow }, cmd) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', cmd), cmd)
  const shot = async (name) => SHOTS && (await win.screenshot({ path: path.join(SHOTS, name) }))

  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [path.join(SP, 'rally.mp4')])
  await win.click('text=Import')
  await win.waitForSelector('.media-card')
  await P(() => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = 1080; p.settings.height = 1920; p.settings.fps = 30; p.settings.aspectPreset = '9:16' }))
  await win.dblclick('.media-card:has-text("rally.mp4")')
  await P(() => window.__clPreview.editor.getState().setPlayhead(0))
  // Two captions at the default position (near the bottom).
  await win.click('.library__tab:has-text("Text")')
  await win.click('[data-testid="add-subtitle"]')
  await win.locator('.cue__text').nth(0).fill('WHAT A SHOT')
  const capCount = await P(() => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'text').length)
  assert.equal(capCount, 1)
  log('timeline built')

  // File › Export for Instagram Reels…
  await send('exportReels')
  await win.waitForSelector('[data-testid="export-social-checks"][data-platform="reels"]')
  assert.equal(await win.inputValue('[data-testid="export-preset"]'), 'builtin:instagram-reels')
  assert.equal(await win.getAttribute('[data-testid="export-platform-reels"]', 'aria-pressed'), 'true')
  assert.equal(await win.inputValue('[data-testid="export-caption-mode"]'), 'burned')
  assert.match(await win.textContent('[data-testid="export-start"]'), /Export for Instagram Reels/)
  const fpsShown = await win.inputValue('[data-testid="export-fps"]')
  const level = (id) => win.getAttribute(`[data-testid="export-social-checks"] li[data-check="${id}"]`, 'data-level')
  assert.equal(await level('size'), 'ok')
  assert.equal(await level('format'), 'ok')
  assert.equal(await level('fps'), 'ok')
  assert.equal(await level('captions'), 'warn', 'default captions sit under the Reels buttons')
  await shot('reels-checks-before.png')
  await win.click('[data-testid="export-fit-captions"]')
  await win.waitForSelector('[data-testid="export-social-checks"] li[data-check="captions"][data-level="ok"]')
  const y = await P(() => Object.values(window.__clPreview.editor.getState().project.clips).find((c) => c.type === 'text').visual.transform.y)
  assert.ok(Math.abs(y - 0.72) < 1e-6, `caption moved up to 0.72, got ${y}`)
  await shot('reels-checks-after.png')
  log('captions moved into the safe area')

  // TikTok button switches the target; Reels again via the button.
  await win.click('[data-testid="export-platform-tiktok"]')
  await win.waitForSelector('[data-testid="export-social-checks"][data-platform="tiktok"]')
  assert.equal(await win.inputValue('[data-testid="export-preset"]'), 'builtin:tiktok')
  await win.click('[data-testid="export-platform-reels"]')
  await win.waitForSelector('[data-testid="export-social-checks"][data-platform="reels"]')

  const outPath = path.join(OUT, 'rally-reels.mp4')
  await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, outPath)
  await win.fill('[data-testid="export-name"]', 'rally-reels')
  await win.click('[data-testid="export-start"]')
  const t0 = Date.now()
  let job
  for (;;) {
    job = await P(async () => (await window.creatorland.export.list()).history.find((j) => j.name === 'rally-reels.mp4'))
    if (job) break
    if (Date.now() - t0 > 240000) throw new Error('export timed out')
    await win.waitForTimeout(300)
  }
  assert.equal(job.state, 'done', `export: ${job.error}`)
  log('exported', job.summary, `${(job.finishedAt - job.startedAt) / 1000}s`)

  const pr = JSON.parse(execFileSync(fp, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', outPath]).toString())
  const v = pr.streams.find((s) => s.codec_type === 'video')
  const a = pr.streams.find((s) => s.codec_type === 'audio')
  assert.equal(v.codec_name, 'h264')
  assert.equal(v.profile, 'High')
  assert.equal(v.pix_fmt, 'yuv420p')
  assert.deepEqual([v.width, v.height], [1080, 1920])
  assert.equal(v.r_frame_rate, '60000/1001', 'keeps the 59.94 fps footage rate (project is 30)')
  assert.equal(await Promise.resolve(fpsShown), 'source')
  assert.equal(a.codec_name, 'aac')
  assert.equal(Number(a.sample_rate), 48000)
  assert.equal(pr.streams.filter((s) => s.codec_type === 'subtitle').length, 0, 'no subtitle stream: captions are burned in')
  const dur = Number(pr.format.duration)
  assert.ok(Math.abs(dur - 4) < 0.1, `duration ${dur}`)
  const mbps = Number(pr.format.bit_rate) / 1e6
  assert.ok(mbps < 25, `bitrate ${mbps} Mbit/s under the Reels cap`)
  // moov atom first (fast start), so uploads can start processing early.
  const head = fs.readFileSync(outPath).subarray(0, 4096).toString('latin1')
  assert.ok(head.indexOf('moov') >= 0 && head.indexOf('moov') < (head.indexOf('mdat') >>> 0), 'faststart')
  // Captions burned in: the caption row (y≈0.72) differs from the plain blue background; the old row (0.88) is plain.
  const frame = execFileSync(ff, ['-v', 'error', '-ss', '0.5', '-i', outPath, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 26 })
  const rowVariance = (fy) => {
    const yy = Math.round(fy * 1920)
    let n = 0
    for (let dy = -40; dy <= 40; dy += 4) for (let x = 100; x < 980; x += 2) {
      const o = ((yy + dy) * 1080 + x) * 3
      if (Math.abs(frame[o] - 0x20) + Math.abs(frame[o + 1] - 0x50) + Math.abs(frame[o + 2] - 0xc0) > 60) n++
    }
    return n
  }
  const atCaption = rowVariance(0.72)
  const atOld = rowVariance(0.88)
  log('caption pixels', { atCaption, atOld })
  assert.ok(atCaption > 200, 'caption text drawn at the new position')
  assert.ok(atOld < 20, 'nothing left at the old position')
  if (SHOTS) run(['-ss', '0.5', '-i', outPath, '-frames:v', '1', '-vf', 'scale=540:960', path.join(SHOTS, 'reels-export-frame.png')])

  assert.deepEqual(errors, [])
  await app.close()
  fs.rmSync(SP, { recursive: true, force: true })
  console.log('SOCIAL EXPORT E2E PASSED')
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
