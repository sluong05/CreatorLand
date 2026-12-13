/**
 * End-to-end test of "Follow ball" in the built Electron app: a synthetic
 * courtside rally (60 fps) with a small ball flying from one end to the other
 * and back while a player runs; Player > "Follow ball", click the player,
 * and check the app finds the ball by itself (worker thread), turns the canvas
 * 9:16 and keeps the BALL inside the rendered frame (pixels from the same
 * resolver as export). Then "Ball only" from the clip's Follow-cam section.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/followball.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-followball-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const log = (...a) => console.log('STEP', ...a)

// 960×540, 60 fps, 4 s. Ball (6×6, yellow-white) flies left→right over
// 0.5–2 s and right→left over 2–3.5 s along an arc; a player (20×50) jogs
// right from x=200 near the bottom.
const ballX = "if(lt(t,2),120+480*(t-0.5),840-480*(t-2))"
const ballY = "250-120*sin(PI*if(lt(t,2),(t-0.5)/1.5,(t-2)/1.5))"
const ballOn = 'between(t,0.5,3.5)'
run([
  '-f', 'lavfi', '-i', 'color=c=0x285aa0:s=960x540:r=60:d=4,drawbox=x=120:y=120:w=720:h=330:color=white:t=3,drawbox=x=0:y=0:w=960:h=110:color=0x2a3a30:t=fill',
  '-f', 'lavfi', '-i', 'color=c=0xf0f0f0:s=20x50:r=60:d=4,drawbox=x=0:y=26:w=20:h=10:color=0x18181c:t=fill,drawbox=x=0:y=36:w=20:h=14:color=0xdcaa82:t=fill',
  '-f', 'lavfi', '-i', 'color=c=0xe6f0b4:s=6x6:r=60:d=4',
  '-filter_complex', `[0][1]overlay=x='200+40*t':y=400:eval=frame[a];[a][2]overlay=x='${ballX}-3':y='${ballY}-3':enable='${ballOn}':eval=frame,noise=alls=5:allf=t`,
  '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-crf', '12', '-g', '60', path.join(SP, 'rally.mp4')
])
const ballAt = (t) => {
  if (t < 0.5 || t > 3.5) return null
  const u = t < 2 ? (t - 0.5) / 1.5 : (t - 2) / 1.5
  return { x: t < 2 ? 120 + 480 * (t - 0.5) : 840 - 480 * (t - 2), y: 250 - 120 * Math.sin(Math.PI * u) }
}

;(async () => {
  const app = await _electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.'], env: { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: path.join(SP, 'home') } })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [path.join(SP, 'rally.mp4')])
  await win.click('text=Import')
  await win.waitForSelector('.media-card')
  const P = (fn, arg) => win.evaluate(fn, arg)
  const project = () => P(() => window.__clPreview.editor.getState().project)
  const waitFor = async (fn, msg, timeout = 30000) => {
    const t0 = Date.now()
    for (;;) {
      const v = await fn()
      if (v) return v
      if (Date.now() - t0 > timeout) throw new Error('timeout: ' + msg)
      await win.waitForTimeout(150)
    }
  }

  await win.dblclick('.media-card:has-text("rally.mp4")')
  const clip = await waitFor(async () => Object.values((await project()).clips).find((c) => c.type === 'video'), 'clip on timeline')
  await P(() => window.__clPreview.editor.getState().setPlayhead(0))

  // ---- Player > Follow ball, then click the player (ball + player).
  await win.click('[data-testid="preview-follow-ball"]')
  await win.waitForSelector('[data-testid="followcam-stage"] img', { timeout: 20000 })
  assert.equal(await win.inputValue('[data-testid="followcam-subject"]'), 'ball')
  assert.equal(await win.inputValue('[data-testid="followcam-format"]'), '9:16')
  await win.locator('[data-testid="followcam-dialog"]').screenshot({ path: path.join(SP, 'followball-dialog.png') })
  const box = await win.locator('[data-testid="followcam-stage"]').boundingBox()
  await win.mouse.click(box.x + (210 / 960) * box.width, box.y + (425 / 540) * box.height)
  const done = await waitFor(async () => {
    const c = (await project()).clips[clip.id]
    return c.followCam ? c : null
  }, 'follow-ball applied', 120000)
  await win.waitForSelector('[data-testid="followcam-dialog"]', { state: 'detached' })
  const p1 = await project()
  assert.equal(p1.settings.aspectPreset, '9:16')
  assert.equal(done.followCam.subject, 'ball-player')
  assert.ok(done.tracking.samples.length >= 100, 'player track')
  const bt = done.ballTrack.samples
  assert.ok(bt.length >= 200, `ball track at the source rate (${bt.length} samples)`)
  let n = 0
  let seen = 0
  let worst = 0
  for (const s of bt) {
    const g = ballAt(s.t / 1e6)
    if (!g || s.t / 1e6 < 0.55 || s.t / 1e6 > 3.45) continue
    n++
    if (s.confidence <= 0) continue
    seen++
    worst = Math.max(worst, Math.hypot(s.x * 960 - g.x, s.y * 540 - g.y))
  }
  assert.ok(seen / n > 0.85, `ball seen in ${seen}/${n} frames`)
  assert.ok(worst < 14, `ball track within ${worst.toFixed(1)} px`)
  log('follow-ball applied', { keys: done.keyframes['visual.transform.x'].length, seen, n, worst: worst.toFixed(1) })

  // ---- Rendered frames: the ball's canvas x is inside the 9:16 frame.
  // Source 540 px tall fills 1920 → ×3.556; find the brightest yellowish pixel row of the ball.
  const ballInFrame = async (t) => {
    const g = ballAt(t / 1e6)
    const cy = Math.round(g.y * (1920 / 540))
    for (let x = 6; x < 1080; x += 12) {
      const px = await P(([t, x, y]) => window.__clPreview.pixelAt(t, x, y), [t, x, cy])
      if (px[0] > 190 && px[1] > 200 && px[2] < 210 && px[2] > 120) return x
    }
    return -1
  }
  for (const t of [800000, 1400000, 1900000, 2600000, 3200000]) {
    const x = await ballInFrame(t)
    assert.ok(x >= 0, `ball visible in the 9:16 frame at ${t / 1e6} s`)
  }
  await P(() => window.__clPreview.editor.getState().setPlayhead(1400000))
  await win.waitForTimeout(400)
  await win.locator('.preview').screenshot({ path: path.join(SP, 'followball-result.png') })

  // ---- Section: ball-only from the Follow-cam section; smoothness keeps the subject.
  await win.click(`.clip[data-clip-id="${clip.id}"]`)
  await win.waitForSelector('[data-testid="followcam-subject-note"]')
  assert.match(await win.textContent('[data-testid="followcam-subject-note"]'), /ball and keeps your player/)
  await win.locator('[data-testid="followcam-section"]').screenshot({ path: path.join(SP, 'followball-section.png') })
  await win.locator('[data-testid="followcam-smoothing"]').fill('0.9')
  await waitFor(async () => (await project()).clips[clip.id].followCam.smoothing === 0.9, 'smoothness applied')
  assert.equal((await project()).clips[clip.id].followCam.subject, 'ball-player')
  await win.click('[data-testid="followcam-section"] button:has-text("Redo ball")')
  await win.waitForSelector('[data-testid="followcam-ball-only"]', { timeout: 20000 })
  await win.click('[data-testid="followcam-ball-only"]')
  await waitFor(async () => (await project()).clips[clip.id].followCam?.subject === 'ball', 'ball-only applied', 120000)
  await win.waitForSelector('[data-testid="followcam-dialog"]', { state: 'detached' })
  for (const t of [1400000, 2600000]) assert.ok((await ballInFrame(t)) >= 0, `ball-only: ball in frame at ${t / 1e6} s`)

  // One undo goes back to ball + player.
  await P(() => window.__clPreview.editor.getState().undo())
  assert.equal((await project()).clips[clip.id].followCam.subject, 'ball-player')

  const bad = errors.filter((e) => !/Autofill|DevTools/.test(e))
  assert.deepEqual(bad, [], 'no renderer errors')
  console.log('FOLLOWBALL E2E PASSED', SP)
  await app.close()
})().catch((e) => {
  console.error('FOLLOWBALL E2E FAILED', e)
  process.exit(1)
})
