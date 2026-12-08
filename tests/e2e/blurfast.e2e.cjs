/**
 * Fast export with a blur region (an adjustment layer with one Gaussian blur
 * and a mask, e.g. over a burned-in scoreboard): FFmpeg blurs the region itself
 * instead of the whole export going frame by frame. Checks against the
 * frame-by-frame CPU export (the preview's pixels): inside the region the blur looks the same
 * (FFmpeg's Gaussian vs the app's pyramid); outside it the footage is
 * untouched (same as a fast export without the region). Then the same with HLG footage
 * (Steven's iPhone tennis: HDR + scoreboard blur). Both exports use libx264
 * (hardware: false): two VideoToolbox encodes of this busy pattern differ by
 * ~30 dB on their own, which would hide what this test is about.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/blurfast.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-blurfast-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const log = (...a) => console.log('STEP', ...a)
const W = 640
const H = 360
const F = (n) => path.join(SP, n)
// Busy picture (fine detail is what a blur changes most), fully BT.709-tagged.
run(['-f', 'lavfi', '-i', `testsrc2=s=${W}x${H}:r=30:d=3`, '-c:v', 'libx264', '-crf', '6', '-pix_fmt', 'yuv420p', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', F('game.mp4')])
// Camera-like HLG (in-gamut codes).
run(['-f', 'lavfi', '-i', `testsrc2=s=${W}x${H}:r=30:d=3`, '-vf', 'format=gbrp10le,scale=out_color_matrix=bt2020:out_range=tv,format=yuv420p10le', '-c:v', 'libx264', '-crf', '8', '-pix_fmt', 'yuv420p10le', '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc', F('hlg.mov')])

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
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [F('game.mp4'), F('hlg.mov')])
  await win.click('text=Import')
  await win.waitForSelector('.media-card >> nth=1')
  await win.waitForFunction(() => {
    const m = Object.values(window.__clPreview.editor.getState().project.media)
    return m.length === 2 && m.every((x) => x.duration > 0)
  }, null, { timeout: 30000 })
  await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = w; p.settings.height = h; p.settings.aspectPreset = '16:9'; p.settings.fps = 30 }), [W, H])
  await win.dblclick('.media-card:has-text("game.mp4")')

  // Blur region over the top-left "scoreboard": adjustment layer covering the video, one blur, a feathered rectangle mask.
  await P(() => window.__clPreview.editor.getState().apply('seek', () => undefined))
  await win.click('[data-testid="add-adjustment-layer"]')
  await win.waitForSelector('.clip--adjustment')
  await win.click('[data-testid="adjustment-cover-all"]')
  const adjId = await P(() => Object.values(window.__clPreview.editor.getState().project.clips).find((c) => c.type === 'adjustment').id)
  await P((id) => window.__clPreview.editor.getState().apply('blur region', (p) => {
    const c = p.clips[id]
    c.visual.effects = [{ id: 'fx1', type: 'gaussian-blur', enabled: true, params: { radius: 0.03 } }]
    Object.assign(c.visual.mask, { shape: 'rectangle', centerX: 0.2, centerY: 0.15, width: 0.3, height: 0.2, rotation: 0, feather: 0.01, invert: false })
  }), adjId)

  let lastJob = null
  const exportTo = async (name, keys = [], plain = false) => {
    await P((k) => k.forEach((x) => localStorage.setItem(x, '1')), keys)
    const out = path.join(SP, name)
    await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, out)
    const t0 = Date.now()
    // plain: the same footage without the blur region (its track hidden).
    const hide = (on) => P((on) => window.__clPreview.editor.getState().apply('hide', (p) => {
      for (const c of Object.values(p.clips)) if (c.type === 'adjustment') p.tracks.find((t) => t.id === c.trackId).hidden = on
    }), on)
    if (plain) await hide(true)
    const r = await P(async ([name]) => {
      const p = window.__clExport.project()
      const s = { ...window.__clExport.defaults(0, 3_000_000), fps: 30, quality: 'best', includeAudio: false, hardware: false }
      const outPath = await window.creatorland.export.chooseOutput(name.replace(/\.[^.]+$/, ''), s.format)
      return window.creatorland.export.start(p, { ...s, outputPath: outPath })
    }, [name, plain])
    assert.ok(r.ok, r.error)
    for (;;) {
      const job = await P((n) => window.creatorland.export.list().then((r) => r.history.find((j) => j.name === n) ?? null), name)
      if (job) {
        assert.equal(job.state, 'done', job.error)
        lastJob = job
        break
      }
      if (Date.now() - t0 > 180000) throw new Error('export timed out')
      await new Promise((r) => setTimeout(r, 250))
    }
    await P((k) => k.forEach((x) => localStorage.removeItem(x)), keys)
    if (plain) await hide(false)
    log(name, `${((Date.now() - t0) / 1000).toFixed(1)} s`, JSON.stringify(lastJob.notes))
    return execFileSync(ff, ['-v', 'error', '-i', out, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 30 })
  }
  /** Worst per-frame PSNR over a rectangle. */
  const psnr = (a, b, x0, y0, x1, y1) => {
    let worst = 99
    for (let f = 0; f < 90; f += 6) {
      let se = 0
      let n = 0
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) for (let k = 0; k < 3; k++) {
        const i = ((f * H + y) * W + x) * 3 + k
        se += (a[i] - b[i]) ** 2
        n++
      }
      worst = Math.min(worst, se === 0 ? 99 : 10 * Math.log10((255 * 255) / (se / n)))
    }
    return worst
  }
  // Mean squared difference between neighbouring pixels: how sharp a rectangle is (a blur spreads an edge's step into small ones).
  const detail = (a, f, x0, y0, x1, y1) => {
    let s = 0
    let n = 0
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1 - 1; x++) {
      const i = ((f * H + y) * W + x) * 3
      s += (a[i] - a[i + 3]) ** 2 + (a[i + 1] - a[i + 4]) ** 2
      n++
    }
    return s / n
  }
  // Inside the mask, across two colour-bar edges the blur softens.
  const R = [Math.round(0.15 * W), Math.round(0.1 * H), Math.round(0.35 * W), Math.round(0.22 * H)]
  const source = execFileSync(ff, ['-v', 'error', '-i', F('game.mp4'), '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 30 })
  const check = async (tag) => {
    const cpu = await exportTo(`${tag}-cpu.mp4`, ['creatorland.export.directOff', 'creatorland.export.gpuOff'])
    const fast = await exportTo(`${tag}-fast.mp4`)
    assert.ok(lastJob.notes.some((n) => /^Fast export.*1 blur region blurred by FFmpeg/.test(n)) && !lastJob.notes.some((n) => /Frame-by-frame|rendered by the app/.test(n)), `${tag}: blur region on the fast path: ${JSON.stringify(lastJob.notes)}`)
    const inside = psnr(fast, cpu, ...R)
    // Outside the region the fast export must be the footage untouched: compare it with a fast export without the region.
    // (Against the frame export the whole picture differs ~30 dB on the macOS runners, blur or not: VideoToolbox decode +
    // canvas chroma upsampling vs FFmpeg's on this busy pattern; tests/e2e/gpuexport covers that parity.)
    const plain = await exportTo(`${tag}-plain.mp4`, [], true)
    assert.ok(!lastJob.notes.some((n) => /blur region/.test(n)), `${tag}: plain export has no blur region: ${JSON.stringify(lastJob.notes)}`)
    const outside = psnr(fast, plain, 0, Math.round(0.45 * H), W, H)
    const outsideCpu = psnr(fast, cpu, 0, Math.round(0.45 * H), W, H)
    const whole = psnr(fast, cpu, 0, 0, W, H)
    const dc = detail(cpu, 30, ...R)
    const df = detail(fast, 30, ...R)
    const sharp = detail(source, 30, ...R)
    log(`${tag}: PSNR inside the region ${inside.toFixed(1)} dB, outside ${outside.toFixed(1)} dB (vs frame export ${outsideCpu.toFixed(1)} dB), whole ${whole.toFixed(1)} dB; detail inside fast ${df.toFixed(2)} / frame export ${dc.toFixed(2)} (unblurred ${sharp.toFixed(2)})`)
    assert.ok(dc < sharp / 2, 'the frame export blurs the region')
    assert.ok(df < sharp / 2 && Math.abs(df - dc) < dc * 0.3 + 1, 'the fast export blurs it as much')
    assert.ok(inside >= 30, `${tag}: region looks the same (worst PSNR ${inside.toFixed(1)} dB)`)
    assert.ok(outside >= 38, `${tag}: rest of the picture untouched (worst PSNR ${outside.toFixed(1)} dB)`)
    assert.ok(outsideCpu >= (process.platform === 'darwin' ? 28 : 36), `${tag}: rest of the picture matches the frame export (worst PSNR ${outsideCpu.toFixed(1)} dB)`)
  }
  await check('sdr')

  // HLG footage + the same blur region (Steven's case).
  await P(() => window.__clPreview.editor.getState().apply('swap', (p) => {
    const v = Object.values(p.clips).find((c) => c.type === 'video')
    v.mediaId = Object.values(p.media).find((m) => m.name === 'hlg.mov' || (m.path || '').endsWith('hlg.mov')).id
  }))
  await check('hlg')

  assert.deepEqual(errors, [], 'no renderer errors')
  log('ALL PASSED', SP)
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 5000))])
  process.exit(0)
})().catch((e) => { console.error('FAIL', e.stack || e.message); process.exit(1) })
