/**
 * End-to-end A/V alignment over a long clip, in the built Electron app.
 *
 * Fixture: 40 s MP4 where every second starts with a white flash (video) and a
 * 1 kHz beep (audio), and ~30 ms of audio is missing in the middle of every
 * second, with the gaps kept in the timestamps (what screen recorders and
 * phones under load produce). Players lay the audio out by timestamps; if we
 * don't, the audio runs ahead by ~30 ms more every second (>1 s by the end).
 *
 * Checks, at the start, middle and end of the clip: the exact video frame
 * (export/frame path) shows the flash at the second, and the audio mix
 * (the PCM both live preview and export play) has the beep at the same time
 * and silence just before and after it.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/avsync.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-avsync-e2e-'))
const ff = require('ffmpeg-static')
const SECONDS = 40
const file = path.join(SP, 'flashbeep.mp4')
execFileSync(ff, ['-v', 'error', '-y',
  '-f', 'lavfi', '-i', `color=c=black:s=320x180:r=30:d=${SECONDS},format=rgb24,geq=r='if(lt(mod(N\\,30)\\,2)\\,255\\,0)':g='if(lt(mod(N\\,30)\\,2)\\,255\\,0)':b='if(lt(mod(N\\,30)\\,2)\\,255\\,0)'`,
  '-f', 'lavfi', '-i', `aevalsrc='if(lt(mod(t\\,1)\\,0.06)\\,0.5*sin(2*PI*1000*t)\\,0)':s=48000:d=${SECONDS}`,
  '-filter_complex', "[1:a]asetnsamples=n=1024,aselect='not(between(mod(t\\,1)\\,0.5\\,0.53))'[a]",
  '-map', '0:v', '-map', '[a]', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '10', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', file])
const log = (...a) => console.log('STEP', ...a)

;(async () => {
  const app = await _electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.'], env: { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: path.join(SP, 'home') } })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 960))
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [file])
  await win.click('text=Import')
  await win.waitForSelector('.media-card')
  await win.dblclick('.media-card:has-text("flashbeep.mp4")')
  assert.equal(await win.locator('.clip').count(), 1)
  log('imported and added the 40 s clip')

  const P = (fn, arg) => win.evaluate(fn, arg)
  const S = (s) => Math.round(s * 1e6)
  const rms = async (a, b) => (await P(([a, b]) => window.__clPreview.mixRms(a, b), [S(a), S(b)]))[0]
  const red = async (t) => (await P(([t]) => window.__clPreview.pixelAt(t, 960, 540), [S(t)]))[0]
  const BEEP = 0.5 / Math.SQRT2 // RMS of the beep
  const report = []
  for (const k of [2, 20, 38]) {
    // Video: flash on the second, dark 0.2 s before and after.
    const v = [await red(k + 0.01), await red(k - 0.2), await red(k + 0.2)]
    // Audio: beep inside [k+0.01, k+0.05], silence in the 80 ms before and in [k+0.1, k+0.4].
    const a = [await rms(k + 0.01, k + 0.05), await rms(k - 0.09, k - 0.01), await rms(k + 0.1, k + 0.4)]
    report.push(`t=${k}s video ${v.join('/')} audio ${a.map((x) => x.toFixed(3)).join('/')}`)
    assert.ok(v[0] > 200 && v[1] < 40 && v[2] < 40, `flash shows at ${k} s (${v.join('/')})`)
    assert.ok(a[0] > BEEP * 0.8, `beep is heard at ${k} s with the flash (rms ${a[0].toFixed(3)})`)
    assert.ok(a[1] < BEEP * 0.05, `no beep just before ${k} s (rms ${a[1].toFixed(3)}): audio running ahead`)
    assert.ok(a[2] < BEEP * 0.05, `no beep after ${k} s (rms ${a[2].toFixed(3)}): audio running behind`)
  }
  console.log(report.join('\n'))
  log('audio and video stay aligned across 40 s')

  // ---- Exported MP4 (H.264 + AAC): flash frames and beep onsets coincide near the clip's end.
  const out = path.join(SP, 'out')
  fs.mkdirSync(out)
  await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, path.join(out, 'tail.mp4'))
  const START = 36.5
  await P(async ([a, b]) => {
    const s = { ...window.__clExport.defaults(a, b), width: 320, height: 180, hardware: false }
    const outputPath = await window.creatorland.export.chooseOutput('tail', s.format)
    return window.creatorland.export.start(window.__clExport.project(), { ...s, outputPath })
  }, [S(START), S(39.5)])
  for (const t0 = Date.now(); ; ) {
    const done = await P(async () => (await window.creatorland.export.list()).history.find((j) => j.name === 'tail.mp4'))
    if (done) { assert.equal(done.state, 'done', `export: ${done.error}`); break }
    if (Date.now() - t0 > 180000) throw new Error('export timed out')
    await win.waitForTimeout(250)
  }
  const exported = path.join(out, 'tail.mp4')
  // Flash frames: mean luma of each decoded frame (gray 8-bit, 32x18).
  const gray = execFileSync(ff, ['-v', 'error', '-i', exported, '-vf', 'scale=32:18', '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'], { maxBuffer: 1 << 26 })
  const flashes = []
  for (let n = 0, prev = false; n * 576 < gray.length; n++) {
    const on = gray[n * 576 + 300] > 128
    if (on && !prev) flashes.push(n / 30)
    prev = on
  }
  // Beep onsets in the exported audio (AAC priming is trimmed by the MP4 edit list on decode).
  const pcm = execFileSync(ff, ['-v', 'error', '-i', exported, '-vn', '-ac', '1', '-ar', '48000', '-f', 's16le', 'pipe:1'], { maxBuffer: 1 << 26 })
  const beeps = []
  for (let i = 0, prev = false; i + 48 <= pcm.length / 2; i += 48) {
    let peak = 0
    for (let j = i; j < i + 48; j++) peak = Math.max(peak, Math.abs(pcm.readInt16LE(j * 2)))
    const on = peak > 3000
    if (on && !prev) beeps.push(i / 48000)
    prev = on
  }
  console.log('export flashes (s):', flashes.map((x) => x.toFixed(3)).join(' '), '| beeps (s):', beeps.map((x) => x.toFixed(3)).join(' '))
  assert.equal(flashes.length, 3, 'three flashes in the exported range')
  assert.equal(beeps.length, 3, 'three beeps in the exported range')
  flashes.forEach((f, i) => {
    assert.ok(Math.abs(f - (i + 0.5)) < 0.034, `flash ${i} at ${f.toFixed(3)} s, expected ${i + 0.5} s`)
    // Within one video frame of each other (and of the true time).
    assert.ok(Math.abs(beeps[i] - (i + 0.5)) < 0.034, `beep ${i} at ${beeps[i].toFixed(3)} s, expected ${i + 0.5} s`)
  })
  log('exported file keeps audio and video aligned')

  assert.deepEqual(errors, [], 'no renderer errors')
  await app.close()
  fs.rmSync(SP, { recursive: true, force: true })
  console.log('AVSYNC E2E PASSED')
})().catch(async (e) => {
  console.error(e)
  process.exit(1)
})
