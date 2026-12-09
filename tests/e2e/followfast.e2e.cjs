/**
 * Fast export of a follow-cam Reel: 16:9 footage on a 9:16 canvas with Fill
 * and moving camera keyframes (what the follow-cam writes), cut into two clips,
 * the second zoomed in (camera moves on both axes). FFmpeg scales each clip to
 * its box and crops a moving window instead of the export going frame by frame.
 *
 * Checks against the frame-by-frame CPU export (the preview's pixels), and that
 * every output frame shows the right source frame (a frame code in the picture)
 * with no repeated or skipped frame at the start of a clip. Then the same with
 * HLG footage. Both exports use libx264 (hardware: false).
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/followfast.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-followfast-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const log = (...a) => console.log('STEP', ...a)
const SW = 640
const SH = 360
// The Reel canvas.
const W = 360
const H = 640
const F = (n) => path.join(SP, n)
// Busy moving picture with a frame code: a band at the bottom whose red = 32·(frame mod 8) + 16.
const pattern = `testsrc2=s=${SW}x${SH}:r=30:d=4,format=gbrp,geq=r='if(gt(Y,${SH - 40}),32*mod(N,8)+16,r(X,Y))':g='if(gt(Y,${SH - 40}),40,g(X,Y))':b='if(gt(Y,${SH - 40}),90,b(X,Y))'`
run(['-f', 'lavfi', '-i', pattern, '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-c:v', 'libx264', '-crf', '8', '-pix_fmt', 'yuv420p', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', F('court.mp4')])
run(['-f', 'lavfi', '-i', pattern, '-vf', 'format=gbrp10le,scale=out_color_matrix=bt2020:out_range=tv,format=yuv420p10le', '-c:v', 'libx264', '-crf', '8', '-pix_fmt', 'yuv420p10le', '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc', F('hlg.mov')])

;(async () => {
  const gpuArgs = process.platform === 'linux' ? ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] : []
  const app = await _electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', ...gpuArgs, '.'], env: { ...process.env, CREATORLAND_CACHE: F('cache'), CREATORLAND_HOME: F('home') } })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  const P = (fn, arg) => win.evaluate(fn, arg)
  await P(() => ['creatorland.export.gpuOff', 'creatorland.export.directOff', 'creatorland.export.gpuSoftware'].forEach((k) => localStorage.removeItem(k)))
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [F('court.mp4'), F('hlg.mov')])
  await win.click('text=Import')
  await win.waitForSelector('.media-card >> nth=1')
  await win.waitForFunction(() => {
    const m = Object.values(window.__clPreview.editor.getState().project.media)
    return m.length === 2 && m.every((x) => x.duration > 0)
  }, null, { timeout: 30000 })
  await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = w; p.settings.height = h; p.settings.aspectPreset = '9:16'; p.settings.fps = 30 }), [W, H])
  await win.dblclick('.media-card:has-text("court.mp4")')
  await win.waitForSelector('.clip')
  // Two clips of the same footage (a cut at 1.5 s), follow-cam style: Fill, camera x (and y when zoomed) keyframes.
  await P(() => window.__clPreview.editor.getState().apply('follow', (p) => {
    const a = Object.values(p.clips).find((c) => c.type === 'video')
    a.duration = 1_500_000
    a.sourceIn = 200_000
    const b = JSON.parse(JSON.stringify(a))
    b.id = a.id + '_b'
    b.start = 1_500_000
    b.sourceIn = 2_000_000
    b.duration = 1_500_000
    p.clips[b.id] = b
    const kf = (id, t, v) => ({ id, time: t, value: v, easing: 'linear' })
    for (const c of [a, b]) {
      c.visual.fit = 'fill'
      c.keyframes = {}
    }
    // Layer centre x as a canvas fraction: 1.3 = left part of the picture, -0.3 = right part.
    a.keyframes['visual.transform.x'] = [kf('a1', 0, 1.25), kf('a2', 600_000, 0.9), kf('a3', 1_499_999, -0.25)]
    b.visual.transform.scaleX = b.visual.transform.scaleY = 1.3
    b.keyframes['visual.transform.x'] = [kf('b1', 0, -0.4), kf('b2', 1_499_999, 1.4)]
    b.keyframes['visual.transform.y'] = [kf('b3', 0, 0.35), kf('b4', 900_000, 0.45)]
  }))

  let lastJob = null
  const FRAMES = 90
  const exportTo = async (name, keys = []) => {
    await P((k) => k.forEach((x) => localStorage.setItem(x, '1')), keys)
    const out = path.join(SP, name)
    await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, out)
    const t0 = Date.now()
    const r = await P(async ([name]) => {
      const p = window.__clExport.project()
      const s = { ...window.__clExport.defaults(0, 3_000_000), fps: 30, quality: 'best', includeAudio: false, hardware: false }
      const outPath = await window.creatorland.export.chooseOutput(name.replace(/\.[^.]+$/, ''), s.format)
      return window.creatorland.export.start(p, { ...s, outputPath: outPath })
    }, [name])
    assert.ok(r.ok, r.error)
    for (;;) {
      const job = await P((n) => window.creatorland.export.list().then((r) => r.history.find((j) => j.name === n) ?? null), name)
      if (job) {
        assert.equal(job.state, 'done', job.error)
        lastJob = job
        break
      }
      if (Date.now() - t0 > 240000) throw new Error('export timed out')
      await new Promise((r) => setTimeout(r, 250))
    }
    await P((k) => k.forEach((x) => localStorage.removeItem(x)), keys)
    log(name, `${((Date.now() - t0) / 1000).toFixed(1)} s`, JSON.stringify(lastJob.notes))
    const raw = execFileSync(ff, ['-v', 'error', '-i', out, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 30 })
    assert.equal(raw.length, W * H * 3 * FRAMES, `${name}: ${FRAMES} frames of ${W}x${H}`)
    return raw
  }
  const framePsnr = (a, b, f, y0 = 0, y1 = H) => {
    let se = 0
    let n = 0
    for (let y = y0; y < y1; y++) for (let x = 0; x < W; x++) for (let k = 0; k < 3; k++) {
      const i = ((f * H + y) * W + x) * 3 + k
      se += (a[i] - b[i]) ** 2
      n++
    }
    return se === 0 ? 99 : 10 * Math.log10((255 * 255) / (se / n))
  }
  /** Source frame each output frame shows: the band's red (mean over a strip at the bottom of the canvas). */
  const codes = (a) => Array.from({ length: FRAMES }, (_, f) => {
    let s = 0
    for (let x = 20; x < W - 20; x++) s += a[((f * H + H - 6) * W + x) * 3]
    return Math.round((s / (W - 40) - 16) / 32) & 7
  })
  // Clip A: source frames 6.. (0.2 s in); clip B: 60.. (2 s in).
  const want = Array.from({ length: FRAMES }, (_, f) => (f < 45 ? 6 + f : 60 + (f - 45)) % 8)
  const check = async (tag) => {
    const cpu = await exportTo(`${tag}-cpu.mp4`, ['creatorland.export.directOff', 'creatorland.export.gpuOff'])
    const fast = await exportTo(`${tag}-fast.mp4`)
    assert.ok(lastJob.notes.some((n) => /^Fast export/.test(n)) && !lastJob.notes.some((n) => /Frame-by-frame|rendered by the app/.test(n)), `${tag}: follow-cam on the fast path: ${JSON.stringify(lastJob.notes)}`)
    // Every frame of the fast export shows the planned source frame: none repeated or skipped at a clip start.
    const got = codes(fast)
    const gotCpu = codes(cpu)
    // HLG: the code is tone-mapped (not 32·k any more): the two exports must still agree frame for frame.
    if (tag === 'sdr') assert.deepEqual(got, want, `${tag}: fast export frame sequence ${JSON.stringify(got)}`)
    assert.deepEqual(got, gotCpu, `${tag}: same frame sequence as the frame export ${JSON.stringify(got)} vs ${JSON.stringify(gotCpu)}`)
    log(`${tag}: frame sequence ok (no repeated or skipped frame at the clip starts)`)
    // Luma (detail, position) must match closely; colour edges differ more on this synthetic pattern
    // (the frame export's decoder upsamples chroma its own way, which a zoom magnifies; tests/e2e/blurfast notes the same).
    const yOf = (a, f, i) => 0.2126 * a[i] + 0.7152 * a[i + 1] + 0.0722 * a[i + 2]
    let worstY = 99
    let worstRgb = 99
    let at = -1
    let sum = 0
    for (let f = 0; f < FRAMES; f++) {
      let se = 0
      let n = 0
      // Above the frame-code band.
      for (let y = 0; y < H - 80; y++) for (let x = 0; x < W; x++) {
        const i = ((f * H + y) * W + x) * 3
        se += (yOf(fast, f, i) - yOf(cpu, f, i)) ** 2
        n++
      }
      const py = se === 0 ? 99 : 10 * Math.log10((255 * 255) / (se / n))
      const prgb = framePsnr(fast, cpu, f, 0, H - 80)
      sum += prgb
      worstRgb = Math.min(worstRgb, prgb)
      if (py < worstY) [worstY, at] = [py, f]
    }
    log(`${tag}: fast vs frame export: luma PSNR worst ${worstY.toFixed(1)} dB (frame ${at}); RGB worst ${worstRgb.toFixed(1)} dB, mean ${(sum / FRAMES).toFixed(1)} dB`)
    // HLG goes through the sampled tone-map table as well (a few dB lower on this pattern).
    const minY = (process.platform === 'darwin' ? 30 : 32) - (tag === 'hlg' ? 2 : 0)
    assert.ok(worstY >= minY, `${tag}: same picture as the frame export (luma worst ${worstY.toFixed(1)} dB at frame ${at})`)
    assert.ok(worstRgb >= (tag === 'hlg' ? 20 : 23) && sum / FRAMES >= 29, `${tag}: same colours as the frame export (RGB worst ${worstRgb.toFixed(1)} dB, mean ${(sum / FRAMES).toFixed(1)} dB)`)
  }
  await check('sdr')

  await P(() => window.__clPreview.editor.getState().apply('swap', (p) => {
    const id = Object.values(p.media).find((m) => m.name === 'hlg.mov' || (m.path || '').endsWith('hlg.mov')).id
    for (const c of Object.values(p.clips)) if (c.type === 'video') c.mediaId = id
  }))
  await check('hlg')

  assert.deepEqual(errors, [], 'no renderer errors')
  log('ALL PASSED', SP)
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 5000))])
  process.exit(0)
})().catch((e) => { console.error('FAIL', e.stack || e.message); process.exit(1) })
