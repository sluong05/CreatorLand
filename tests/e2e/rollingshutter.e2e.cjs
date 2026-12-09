/**
 * End-to-end test of rolling-shutter correction in the built Electron app.
 * The clip is filmed by a simulated phone sensor that reads its rows top to
 * bottom over 0.6 of the frame interval (20 ms at 30 fps) while the camera
 * whips back and forth, so a vertical red bar leans and wobbles. After
 * stabilizing (rolling-shutter fix on Auto) the readout is measured from the
 * footage and the bar stands upright again, in the paused-preview render and
 * in a real MP4 export; with the fix Off it still leans.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/rollingshutter.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-rs-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const log = (...a) => console.log('STEP', ...a)

// Textured "court" with a tall red bar; camera path (px) at time t (frames); row y captured at t = N + (y/360 − ½)·0.6.
const R = 0.6
run(['-f', 'lavfi', '-i', 'color=c=gray:s=800x480:d=1',
  '-vf', "geq=lum='128+50*sin(X*0.09+sin(Y*0.021)*3)*cos(Y*0.073)+35*sin(X*0.031-Y*0.057)':cb=128:cr=128,drawbox=x=390:y=120:w=20:h=240:color=red:t=fill",
  '-frames:v', '1', path.join(SP, 'court.png')])
const T = `(N+(Y/360-0.5)*${R})`
const sx = `X+80+28*sin(0.9*${T})+10*sin(2.1*${T}+1)`
const sy = `Y+60+10*sin(0.7*${T}+2)+5*sin(1.7*${T})`
run(['-loop', '1', '-framerate', '30', '-i', path.join(SP, 'court.png'),
  '-vf', `format=gbrp,geq=interpolation=bilinear:r='r(${sx},${sy})':g='g(${sx},${sy})':b='b(${sx},${sy})',crop=640:360:0:0,format=yuv420p`,
  '-t', '4', '-c:v', 'libx264', '-crf', '12', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', path.join(SP, 'wobble.mp4')])

/** Lean of the red bar: x of its top quarter minus x of its bottom quarter (px), or null. */
function leanOf(rgba, w, h) {
  const rows = []
  for (let y = 0; y < h; y++) {
    let sx = 0, n = 0
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      if (rgba[i] - rgba[i + 1] > 70 && rgba[i] - rgba[i + 2] > 70) { sx += x; n++ }
    }
    if (n >= 2) rows.push([y, sx / n])
  }
  if (rows.length < 20) return null
  const q = Math.floor(rows.length / 4)
  const mean = (a) => a.reduce((s, r) => s + r[1], 0) / a.length
  return { lean: mean(rows.slice(0, q)) - mean(rows.slice(-q)), height: rows[rows.length - 1][0] - rows[0][0] }
}
const meanAbs = (a) => a.reduce((s, v) => s + Math.abs(v), 0) / a.length
function decodeFrames(file, w, h) {
  const raw = execFileSync(ff, ['-v', 'error', '-i', file, '-vf', `scale=${w}:${h}`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 30 })
  const size = w * h * 4
  const frames = []
  for (let o = 0; o + size <= raw.length; o += size) frames.push(raw.subarray(o, o + size))
  return frames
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
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [path.join(SP, 'wobble.mp4')])
  await win.click('text=Import')
  await win.waitForSelector('.media-card')
  const P = (fn, arg) => win.evaluate(fn, arg)
  const project = () => P(() => window.__clPreview.editor.getState().project)
  const waitFor = async (fn, msg, timeout = 60000) => {
    const t0 = Date.now()
    for (;;) {
      const v = await fn()
      if (v) return v
      if (Date.now() - t0 > timeout) throw new Error('timeout: ' + msg)
      await win.waitForTimeout(100)
    }
  }
  await win.dblclick('.media-card:has-text("wobble.mp4")')
  const clip = await waitFor(async () => Object.values((await project()).clips).find((c) => c.type === 'video'), 'clip')
  const { width: PW } = (await project()).settings
  await win.click(`.clip[data-clip-id="${clip.id}"]`)
  await win.waitForSelector('[data-testid="stabilize-section"]')

  const scale = 640 / PW
  const times = Array.from({ length: 60 }, (_, i) => Math.round((20 + i) * (1e6 / 30) + 1000))
  const leans = async () => {
    const out = []
    for (const t of times) {
      const f = await P(([t, s]) => window.__clExport.renderFrame(t, s), [t, scale])
      const l = leanOf(Buffer.from(f.rgba, 'base64'), f.width, f.height)
      assert.ok(l, `bar visible at ${t}`)
      out.push(l)
    }
    return out
  }
  const src = await leans()
  const srcLean = meanAbs(src.map((l) => l.lean))
  log('source lean (px, mean |top − bottom|)', srcLean.toFixed(2))
  assert.ok(srcLean > 3, 'the source really leans')

  // ---- 1. Stabilize: analysis measures the sensor readout (Auto).
  await win.click('[data-testid="stabilize-section"] button[data-level="recommended"]')
  const st = await waitFor(async () => (await project()).clips[clip.id].stabilization?.analysis && (await project()).clips[clip.id].stabilization, 'analysis')
  assert.ok(st.analysis.shear, 'analysis carries rolling-shutter shear')
  await win.waitForSelector('[data-testid="rs-status"]')
  const status = await win.textContent('[data-testid="rs-status"]')
  log('status', status)
  const ms = Number(/readout ([\d.]+) ms \(measured/.exec(status)?.[1])
  assert.ok(Math.abs(ms - R * 1000 / 30) < 4, `measured readout ${ms} ms vs ${(R * 1000) / 30} ms`)
  await win.locator('[data-testid="stabilize-section"]').screenshot({ path: path.join(SP, 'rolling-shutter-section.png') })

  const fixed = await leans()
  const fixedLean = meanAbs(fixed.map((l) => l.lean))
  log('stabilized + rolling-shutter fix lean', fixedLean.toFixed(2))
  assert.ok(fixedLean < srcLean * 0.3, `preview: bar leans ${fixedLean.toFixed(2)} px vs ${srcLean.toFixed(2)} source`)

  // ---- 2. Off: stabilized but not straightened, the bar still leans (scaled by the zoom).
  await win.click('[data-testid="rolling-shutter"] button[data-rs="off"]')
  assert.equal((await project()).clips[clip.id].stabilization.rollingShutter, 'off')
  const offLean = meanAbs((await leans()).map((l) => l.lean))
  log('rolling-shutter fix off lean', offLean.toFixed(2))
  assert.ok(fixedLean < offLean * 0.3, `fix on ${fixedLean.toFixed(2)} vs off ${offLean.toFixed(2)}`)

  // ---- 3. Custom: a 0 ms readout = no correction; the slider value lands on the clip (one undo step per drag).
  await win.click('[data-testid="rolling-shutter"] button[data-rs="custom"]')
  const custom = (await project()).clips[clip.id].stabilization.rollingShutter
  assert.ok(typeof custom === 'number' && Math.abs(custom - ms) < 0.11, `custom starts at the measured value (${custom})`)
  await win.locator('[data-testid="rs-readout"]').fill('0')
  assert.equal((await project()).clips[clip.id].stabilization.rollingShutter, 0)
  await win.click('[data-testid="rolling-shutter"] button[data-rs="auto"]')
  assert.equal((await project()).clips[clip.id].stabilization.rollingShutter, 'auto')

  // ---- 4. Real export: the encoded MP4's bar stands upright too.
  const out = path.join(SP, 'straight.mp4')
  await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, out)
  const started = await P(async () => {
    const p = window.__clExport.project()
    const end = Object.values(p.clips).reduce((m, c) => Math.max(m, c.start + c.duration), 0)
    const s = window.__clExport.defaults(0, end)
    const outPath = await window.creatorland.export.chooseOutput('straight', s.format)
    return window.creatorland.export.start(p, { ...s, outputPath: outPath })
  })
  assert.ok(started.ok, JSON.stringify(started))
  const job = await waitFor(async () => {
    const { history } = await P(() => window.creatorland.export.list())
    return history.find((j) => j.name === 'straight.mp4')
  }, 'export', 180000)
  assert.equal(job.state, 'done', `export: ${job.error}`)
  const H = Math.round((640 * (await project()).settings.height) / PW)
  const frames = decodeFrames(out, 640, H)
  const exp = frames.slice(20, 80).map((f) => leanOf(f, 640, H))
  assert.ok(exp.every(Boolean), 'bar visible in every exported frame')
  const expLean = meanAbs(exp.map((l) => l.lean))
  log('exported lean', expLean.toFixed(2))
  assert.ok(expLean < srcLean * 0.3, `export: bar leans ${expLean.toFixed(2)} px vs ${srcLean.toFixed(2)} source`)

  assert.deepEqual(errors.filter((e) => !/Autofill|DevTools/.test(e)), [], 'no renderer errors')
  await app.close()
  console.log('ROLLING SHUTTER E2E OK')
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
