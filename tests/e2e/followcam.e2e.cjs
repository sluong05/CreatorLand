/**
 * End-to-end test of the one-click follow-cam in the built Electron app:
 * Player > "Follow player", click a player in a synthetic courtside shot
 * while a look-alike (same shirt, different shorts) crosses in front, and
 * check the canvas turns 9:16 and the camera keeps OUR player in the middle
 * of the frame through the crossing (rendered pixels, same resolver as export).
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/followcam.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-followcam-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const log = (...a) => console.log('STEP', ...a)

// Courtside 640×360, 30 fps, 4 s: blue court with lines; player A (red shirt,
// white shorts) runs right along the baseline from x=100; player B (red shirt,
// black shorts) runs left from x=540 and passes in front of A at t≈2.2 s.
const player = (shorts) => `color=c=0xc83030:s=20x44:r=30:d=4,drawbox=x=0:y=0:w=20:h=8:color=0xdcaa82:t=fill,drawbox=x=0:y=24:w=20:h=8:color=${shorts}:t=fill,drawbox=x=0:y=32:w=20:h=12:color=0xdcaa82:t=fill`
run([
  '-f', 'lavfi', '-i', 'color=c=0x285aa0:s=640x360:r=30:d=4,drawbox=x=80:y=60:w=480:h=240:color=white:t=2,drawbox=x=319:y=60:w=2:h=240:color=white:t=fill',
  '-f', 'lavfi', '-i', player('0xf0f0f0'),
  '-f', 'lavfi', '-i', player('0x18181c'),
  '-filter_complex', "[0][1]overlay=x='100+100*t-10':y='180-22':eval=frame[a];[a][2]overlay=x='540-100*t-10':y='186-22':eval=frame,noise=alls=6:allf=t",
  '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-crf', '14', '-g', '30', path.join(SP, 'court.mp4')
])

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
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [path.join(SP, 'court.mp4')])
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

  await win.dblclick('.media-card:has-text("court.mp4")')
  const clip = await waitFor(async () => Object.values((await project()).clips).find((c) => c.type === 'video'), 'clip on timeline')
  await P(() => window.__clPreview.editor.getState().setPlayhead(0))
  assert.equal((await project()).settings.aspectPreset, '16:9')

  // ---- One click on the Player's "Follow player", one click on the player.
  await win.click('[data-testid="preview-follow-player"]')
  await win.waitForSelector('[data-testid="followcam-stage"] img', { timeout: 20000 })
  assert.equal(await win.inputValue('[data-testid="followcam-format"]'), '9:16', 'defaults to vertical for a landscape project')
  const box = await win.locator('[data-testid="followcam-stage"]').boundingBox()
  await win.mouse.click(box.x + (102 / 640) * box.width, box.y + (176 / 360) * box.height)
  await win.waitForSelector('[data-testid="followcam-box"]', { timeout: 20000 })
  await win.locator('[data-testid="followcam-dialog"]').screenshot({ path: path.join(SP, 'followcam-dialog.png'), timeout: 3000 }).catch(() => undefined) // the dialog may already have closed (fast tracking)
  const done = await waitFor(async () => {
    const c = (await project()).clips[clip.id]
    return c.followCam ? c : null
  }, 'follow-cam applied', 90000)
  await win.waitForSelector('[data-testid="followcam-dialog"]', { state: 'detached' })
  const p1 = await project()
  assert.equal(p1.settings.aspectPreset, '9:16')
  assert.equal(p1.settings.width, 1080)
  assert.equal(done.visual.fit, 'fill')
  assert.ok(done.keyframes['visual.transform.x']?.length >= 2, 'camera keyframes')
  assert.ok(done.tracking.samples.length >= 100, `player track (${done.tracking.samples.length} samples)`)
  const r = done.tracking.region
  assert.ok(Math.abs(r.x * 640 - 100) < 8 && Math.abs(r.y * 360 - 180) < 10, `found the clicked player: ${JSON.stringify(r)}`)
  // The track stays on A (x = 100 + 100 t) after B crosses in front.
  for (const s of done.tracking.samples) {
    const t = s.t / 1e6
    if (t > 2.8) assert.ok(Math.abs(s.x * 640 - (100 + 100 * t)) < 10, `track at ${t.toFixed(2)} s: ${(s.x * 640).toFixed(1)} vs ${(100 + 100 * t).toFixed(1)}`)
  }
  log('follow-cam applied', { keys: done.keyframes['visual.transform.x'].length, samples: done.tracking.samples.length })

  // ---- Rendered frames: A's WHITE shorts are near the middle of the 9:16 canvas, before and after the crossing.
  // Source 360 px tall fills 1920 → ×5.333; shorts rows 182..190 → canvas y ≈ 990..1010.
  const shortsNearCentre = async (t) => {
    let best = Infinity
    for (let x = 300; x <= 780; x += 6) {
      const px = await P(([t, x]) => window.__clPreview.pixelAt(t, x, 1000), [t, x])
      if (px[0] > 190 && px[1] > 190 && px[2] > 190) best = Math.min(best, Math.abs(x - 540))
    }
    return best
  }
  for (const t of [500000, 1500000, 3000000, 3600000]) {
    const d = await shortsNearCentre(t)
    assert.ok(d < 140, `player A near the centre at ${t / 1e6} s (white shorts ${d} px from centre)`)
  }
  await P(() => window.__clPreview.editor.getState().setPlayhead(3000000))
  await win.waitForTimeout(400)
  await win.locator('.preview').screenshot({ path: path.join(SP, 'followcam-result.png') })

  // ---- Settings: calmer camera / zoom regenerate the keyframes; Fix from here opens the picker.
  await win.click(`.clip[data-clip-id="${clip.id}"]`)
  await win.waitForSelector('[data-testid="followcam-section"] [data-testid="followcam-zoom"]')
  const before = (await project()).clips[clip.id].keyframes['visual.transform.x'].map((k) => k.value)
  await win.locator('[data-testid="followcam-zoom"]').fill('1.5')
  const zoomed = await waitFor(async () => {
    const c = (await project()).clips[clip.id]
    return c.followCam.zoom === 1.5 ? c : null
  }, 'zoom applied')
  assert.equal(zoomed.visual.transform.scaleX, 1.5)
  assert.ok(zoomed.keyframes['visual.transform.y']?.length >= 2, 'zoomed in, the camera also moves vertically')
  assert.notDeepEqual(zoomed.keyframes['visual.transform.x'].map((k) => k.value), before)
  for (const t of [1500000, 3000000]) assert.ok((await shortsNearCentre(t)) < 160, `still centred at zoom 1.5 (${t / 1e6} s)`)
  await win.locator('[data-testid="followcam-section"]').screenshot({ path: path.join(SP, 'followcam-section.png') })
  await win.click('[data-testid="followcam-section"] button:has-text("Fix from here")')
  await win.waitForSelector('[data-testid="followcam-stage"] img', { timeout: 20000 })
  assert.equal(await win.locator('[data-testid="followcam-format"]').count(), 0, 'fix mode keeps the format')
  await win.keyboard.press('Escape')
  await win.waitForSelector('[data-testid="followcam-dialog"]', { state: 'detached' })

  // Undo takes the whole follow-cam back in one step... after the zoom step.
  await P(() => window.__clPreview.editor.getState().undo())
  await P(() => window.__clPreview.editor.getState().undo())
  const undone = await project()
  assert.equal(undone.settings.aspectPreset, '16:9', 'one undo step restores the canvas')
  assert.ok(!undone.clips[clip.id].followCam)

  const bad = errors.filter((e) => !/Autofill|DevTools/.test(e))
  assert.deepEqual(bad, [], 'no renderer errors')
  console.log('FOLLOWCAM E2E PASSED', SP)
  await app.close()
})().catch((e) => {
  console.error('FOLLOWCAM E2E FAILED', e)
  process.exit(1)
})
