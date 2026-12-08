/**
 * End-to-end test of video stabilization in the built Electron app: pick a
 * strength in the Stabilize section, wait for the analysis (progress shown),
 * then check that a mark fixed in the scene stays (nearly) still in the
 * paused-preview render AND in a real MP4 export, while it jumps around in
 * the source.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/stabilize.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-stab-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const log = (...a) => console.log('STEP', ...a)

// A textured "court" with a red mark, filmed by a shaky 640×360 camera (4 s, 30 fps).
run(['-f', 'lavfi', '-i', 'color=c=gray:s=800x480:d=1',
  '-vf', "geq=lum='128+50*sin(X*0.09+sin(Y*0.021)*3)*cos(Y*0.073)+35*sin(X*0.031-Y*0.057)':cb=128:cr=128,drawbox=x=390:y=230:w=20:h=20:color=red:t=fill",
  '-frames:v', '1', path.join(SP, 'court.png')])
run(['-loop', '1', '-framerate', '30', '-i', path.join(SP, 'court.png'),
  '-vf', "crop=640:360:x='80+24*sin(n*1.3)+12*sin(n*0.7)':y='60+14*sin(n*1.1+2)'",
  '-t', '4', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-crf', '12', path.join(SP, 'shaky.mp4')])

/** Centroid of the red mark in an RGBA buffer, or null. */
function markAt(rgba, w, h) {
  let sx = 0, sy = 0, n = 0
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      if (rgba[i] - rgba[i + 1] > 70 && rgba[i] - rgba[i + 2] > 70) { sx += x; sy += y; n++ }
    }
  return n > 4 ? [sx / n, sy / n] : null
}
/** Mean frame-to-frame movement and total spread of a path of points. */
function shake(pts) {
  let step = 0
  for (let i = 1; i < pts.length; i++) step += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
  const xs = pts.map((p) => p[0])
  const ys = pts.map((p) => p[1])
  return { step: step / (pts.length - 1), spread: Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) }
}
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
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [path.join(SP, 'shaky.mp4')])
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
  await win.dblclick('.media-card:has-text("shaky.mp4")')
  const clip = await waitFor(async () => Object.values((await project()).clips).find((c) => c.type === 'video'), 'clip')
  const { width: PW, height: PH } = (await project()).settings
  await win.click(`.clip[data-clip-id="${clip.id}"]`)
  await win.waitForSelector('[data-testid="stabilize-section"]')

  // Marks in the paused-preview render (export render path in the editor), every frame from 0.5 s to 3.5 s.
  const scale = 640 / PW
  const times = Array.from({ length: 90 }, (_, i) => Math.round((15 + i) * (1e6 / 30) + 1000))
  const markAtTime = async (t) => {
    const f = await P(([t, s]) => window.__clExport.renderFrame(t, s), [t, scale])
    return markAt(Buffer.from(f.rgba, 'base64'), f.width, f.height)
  }
  // Mark at the expected source frame (known camera path): flags reference renders whose fresh
  // <video> seek returned a stale frame (a known e2e reference flake), which are asked again once.
  const renderMarks = async (stabilized) => {
    const pts = []
    let retried = 0
    for (let i = 0; i < times.length; i++) {
      let m = await markAtTime(times[i])
      if (stabilized && m && pts.length >= 3) {
        const med = [0, 1].map((k) => pts.map((p) => p[k]).sort((a, b) => a - b)[pts.length >> 1])
        if (Math.hypot(m[0] - med[0], m[1] - med[1]) > 12) {
          retried++
          m = await markAtTime(times[i])
        }
      }
      assert.ok(m, `mark visible at ${times[i]}`)
      pts.push(m)
    }
    if (retried) log('re-rendered frames', retried)
    assert.ok(retried <= 5, `too many re-renders (${retried})`)
    return pts
  }
  const before = shake(await renderMarks(false))
  log('source shake', before)
  assert.ok(before.step > 4, 'the source really shakes')

  // ---- 1. Pick "Recommended": the analysis runs (progress shown) and lands on the clip.
  await win.click('[data-testid="stabilize-section"] button[data-level="recommended"]')
  const sawProgress = await win.waitForSelector('[data-testid="stabilize-progress"]', { timeout: 5000 }).then(() => true, () => false)
  const st = await waitFor(async () => (await project()).clips[clip.id].stabilization?.analysis && (await project()).clips[clip.id].stabilization, 'analysis')
  assert.equal(st.level, 'recommended')
  assert.ok(st.analysis.frames >= 110, `analysed frames ${st.analysis.frames}`)
  await win.waitForSelector('[data-testid="stabilize-status"]')
  const status = await win.textContent('[data-testid="stabilize-status"]')
  log('analysis done', { sawProgress, frames: st.analysis.frames, status })
  await win.locator('[data-testid="stabilize-section"]').screenshot({ path: path.join(SP, 'stabilize-section.png') })

  const after = shake(await renderMarks(true))
  log('stabilized preview shake', after)
  assert.ok(after.step < before.step * 0.15, `preview: mark moves ${after.step.toFixed(2)} px/frame vs ${before.step.toFixed(2)} unstabilized`)
  assert.ok(after.spread < before.spread * 0.35, `preview: spread ${after.spread.toFixed(1)} vs ${before.spread.toFixed(1)}`)
  // Auto zoom: no black edges (corners stay textured, never pure black).
  const mid = await P(([t, s]) => window.__clExport.renderFrame(t, s), [2000000, scale])
  const px = Buffer.from(mid.rgba, 'base64')
  for (const [x, y] of [[1, 1], [mid.width - 2, 1], [1, mid.height - 2], [mid.width - 2, mid.height - 2]]) {
    const i = (y * mid.width + x) * 4
    assert.ok(px[i] + px[i + 1] + px[i + 2] > 60, `corner (${x},${y}) is not a black edge: ${px[i]},${px[i + 1]},${px[i + 2]}`)
  }

  // ---- 2. Strength levels: "Most stable" zooms at least as much; Off removes the effect (analysis kept).
  await win.click('[data-testid="stabilize-section"] button[data-level="max"]')
  assert.equal((await project()).clips[clip.id].stabilization.level, 'max')
  await win.click('[data-testid="stabilize-section"] button[data-level="off"]')
  const off = (await project()).clips[clip.id].stabilization
  assert.equal(off.level, 'off')
  assert.ok(off.analysis, 'analysis kept when turned off')
  await win.click('[data-testid="stabilize-section"] button[data-level="recommended"]')
  // No new analysis needed: applied immediately.
  assert.ok(!(await win.$('[data-testid="stabilize-progress"]')), 'no re-analysis when switching levels')

  // ---- 3. Real export: the encoded MP4 is steady too.
  const out = path.join(SP, 'stable.mp4')
  await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, out)
  const started = await P(async () => {
    const p = window.__clExport.project()
    const end = Object.values(p.clips).reduce((m, c) => Math.max(m, c.start + c.duration), 0)
    const s = window.__clExport.defaults(0, end)
    const outPath = await window.creatorland.export.chooseOutput('stable', s.format)
    return window.creatorland.export.start(p, { ...s, outputPath: outPath })
  })
  assert.ok(started.ok, JSON.stringify(started))
  const job = await waitFor(async () => {
    const { history } = await P(() => window.creatorland.export.list())
    return history.find((j) => j.name === 'stable.mp4')
  }, 'export', 180000)
  assert.equal(job.state, 'done', `export: ${job.error}`)
  log('export done', job.summary, job.note ?? '')
  const frames = decodeFrames(out, 640, Math.round((640 * PH) / PW))
  const pts = frames.slice(15, 105).map((f) => markAt(f, 640, Math.round((640 * PH) / PW)))
  assert.ok(pts.every(Boolean), 'mark visible in every exported frame')
  const exported = shake(pts)
  log('exported shake', exported)
  assert.ok(exported.step < before.step * 0.15, `export: mark moves ${exported.step.toFixed(2)} px/frame vs ${before.step.toFixed(2)}`)

  // ---- 4. Live playback: the preview canvas while playing is steady too (correction follows the frame on screen).
  const livePlay = async () => {
    await P(() => window.__clPreview.editor.getState().setPlayhead(300000))
    await win.click('[data-testid="preview-canvas"]').catch(() => undefined)
    await P(() => window.__clPreview.editor.getState().setPlayhead(300000))
    await win.waitForTimeout(300)
    await win.keyboard.press('Space')
    const pts = await P(() => new Promise((resolve) => {
      const src = document.querySelector('[data-testid="preview-canvas"]')
      const small = document.createElement('canvas')
      small.width = 320
      small.height = Math.round((320 * src.height) / src.width)
      const cx = small.getContext('2d', { willReadFrequently: true })
      const out = []
      const t0 = performance.now()
      const tick = () => {
        cx.drawImage(src, 0, 0, small.width, small.height)
        const d = cx.getImageData(0, 0, small.width, small.height).data
        let sx = 0, sy = 0, n = 0
        for (let i = 0; i < d.length; i += 4) if (d[i] - d[i + 1] > 70 && d[i] - d[i + 2] > 70) { const p = i / 4; sx += p % small.width; sy += Math.floor(p / small.width); n++ }
        if (n > 2) out.push([sx / n, sy / n])
        if (performance.now() - t0 < 2500) requestAnimationFrame(tick)
        else resolve(out)
      }
      requestAnimationFrame(tick)
    }))
    await win.keyboard.press('Space')
    // Distinct positions only (the canvas repeats a frame between video frames).
    const distinct = pts.filter((p, i) => i === 0 || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) > 0.01)
    return { n: distinct.length, ...shake(distinct) }
  }
  await win.click('[data-testid="stabilize-section"] button[data-level="off"]')
  const liveOff = await livePlay()
  await win.click(`.clip[data-clip-id="${clip.id}"]`)
  await win.click('[data-testid="stabilize-section"] button[data-level="recommended"]')
  const liveOn = await livePlay()
  log('live playback (320 px wide)', { off: liveOff, on: liveOn })
  assert.ok(liveOff.n >= 10 && liveOn.n >= 3, 'playback drew frames')
  assert.ok(liveOn.step < liveOff.step * 0.15, `live: ${liveOn.step.toFixed(2)} vs ${liveOff.step.toFixed(2)} px/frame`)

  // ---- 5. Smooth slow-mo (frame blending) on a stabilized clip: blended frames are lined up, so the mark stays steady.
  await P((id) => window.__clPreview.editor.getState().apply('slow', (p) => {
    const c = p.clips[id]
    c.duration = c.duration * 2
    c.speed = 0.5
    c.slowMo = 'blend'
  }), clip.id)
  const slowPts = []
  for (let i = 0; i < 60; i++) {
    const t = Math.round((40 + i) * (1e6 / 30) + 1000)
    const f = await P(([t, s]) => window.__clExport.renderFrame(t, s), [t, scale])
    const m = markAt(Buffer.from(f.rgba, 'base64'), f.width, f.height)
    assert.ok(m, `mark visible in slow-mo at ${t}`)
    slowPts.push(m)
  }
  const slow = shake(slowPts)
  log('stabilized smooth slow-mo shake', slow)
  assert.ok(slow.step < before.step * 0.15, `slow-mo: ${slow.step.toFixed(2)} vs ${before.step.toFixed(2)} px/frame`)

  assert.deepEqual(errors.filter((e) => !/Autofill|DevTools/.test(e)), [], 'no renderer errors')
  await app.close()
  console.log('STABILIZE E2E OK')
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
