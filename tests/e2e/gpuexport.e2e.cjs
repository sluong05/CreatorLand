/**
 * GPU export path: timelines the FFmpeg fast path can't cut alone (here a 2×
 * speed clip with a semi-transparent picture-in-picture and colour bars) are
 * drawn on a GPU canvas and encoded with WebCodecs, FFmpeg only muxes. This
 * checks the result has the right frames and colours: frame by frame against
 * the CPU frame export (same compositor, libx264), and flat colour patches
 * against their exact values. CI has no hardware encoder, so the test allows
 * WebCodecs' software encoder (creatorland.export.gpuSoftware); on a Mac with a
 * hardware encoder (the macOS build workflow) the default export takes the GPU
 * path and the CPU reference is made with creatorland.export.gpuOff.
 * GPU_BENCH=1 adds a timed 1080p comparison (logged, not asserted).
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/gpuexport.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-gpuexport-e2e-'))
const ff = require('ffmpeg-static')
const fp = require('@ffprobe-installer/ffprobe').path
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const log = (...a) => console.log('STEP', ...a)
const W = 640
const H = 360
const F = (n) => path.join(SP, n)
const x264 = ['-c:v', 'libx264', '-crf', '4', '-g', '30', '-pix_fmt', 'yuv420p']
// Clip A: frame-numbered (red = 2*frame in the top-left block) with colour bars below.
run(['-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=30:d=6,format=rgb24,geq=r='if(lt(Y,120),2*N,if(lt(X,160),235,if(lt(X,320),16,if(lt(X,480),128,60))))':g='if(lt(Y,120),0,if(lt(X,160),40,if(lt(X,320),200,if(lt(X,480),128,90))))':b='if(lt(Y,120),0,if(lt(X,160),40,if(lt(X,320),60,if(lt(X,480),128,220))))'`, ...x264, F('a.mp4')])
run(['-f', 'lavfi', '-i', `color=c=0x2060c0:s=${W}x${H}:r=30:d=6`, ...x264, F('b.mp4')])
// iPhone-style HDR: 10-bit HLG / BT.2020, Chromium tone-maps it. The test pattern's RGB is taken as
// HLG R'G'B' and converted with the BT.2020 matrix so every code is in gamut, like camera footage.
// (A plain format=yuv420p10le relabel gives out-of-gamut codes, which Chromium's decode paths
// tone-map differently on some machines: 28 dB between them on the public macOS runners.)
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
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [F('a.mp4'), F('b.mp4'), F('hlg.mov')])
  await win.click('text=Import')
  await win.waitForSelector('.media-card >> nth=2')
  await win.waitForFunction(() => {
    const m = Object.values(window.__clPreview.editor.getState().project.media)
    return m.length === 3 && m.every((x) => x.duration > 0)
  }, null, { timeout: 30000 })
  await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = w; p.settings.height = h; p.settings.aspectPreset = '16:9'; p.settings.fps = 30 }), [W, H])
  await win.dblclick('.media-card:has-text("a.mp4")')
  await win.dblclick('.media-card:has-text("b.mp4")')
  // A at 2× speed for 3 s (source frames 0..178), B as a small half-transparent PiP in the corner for 1–2 s.
  await P(() => window.__clPreview.editor.getState().apply('layout', (p) => {
    const cs = Object.values(p.clips).sort((x, y) => x.start - y.start)
    const [a, b] = cs
    a.start = 0
    a.speed = 2
    a.duration = 3_000_000
    const top = p.tracks.find((t) => t.kind === 'video' && t.id !== a.trackId) ?? p.tracks.find((t) => t.kind === 'video')
    b.trackId = top.id
    b.start = 1_000_000
    b.duration = 1_000_000
    b.visual.transform.scaleX = b.visual.transform.scaleY = 0.25
    b.visual.opacity = 0.5
  }))

  let lastJob = null
  const exportTo = async (name, sw = false, extra = {}) => {
    const out = path.join(SP, name)
    await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, out)
    const t0 = Date.now()
    const r = await P(async ([name, sw, extra]) => {
      const p = window.__clExport.project()
      const s = { ...window.__clExport.defaults(0, 3_000_000), fps: 30, quality: 'best', includeAudio: true, ...(sw ? { hardware: false } : {}), ...extra }
      const outPath = await window.creatorland.export.chooseOutput(name.replace(/\.[^.]+$/, ''), s.format)
      return window.creatorland.export.start(p, { ...s, outputPath: outPath })
    }, [name, sw, extra])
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
    log(name, `${((Date.now() - t0) / 1000).toFixed(1)} s`, JSON.stringify(lastJob.notes), lastJob.summary)
    return { out, raw: execFileSync(ff, ['-v', 'error', '-i', out, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 30 }) }
  }

  const hw = await P(async ([w, h]) => {
    try {
      return (await VideoEncoder.isConfigSupported({ codec: 'avc1.64002a', width: w, height: h, framerate: 30, bitrate: 4e6, hardwareAcceleration: 'prefer-hardware', avc: { format: 'annexb' } })).supported
    } catch {
      return false
    }
  }, [W, H])
  log(`hardware H.264 encoder: ${hw ? 'yes' : 'no'} (${process.platform})`)
  let cpu
  if (hw) {
    await P(() => localStorage.setItem('creatorland.export.gpuOff', '1'))
    cpu = await exportTo('cpu.mp4')
    await P(() => localStorage.removeItem('creatorland.export.gpuOff'))
  } else {
    // Without a hardware encoder and without the software opt-in, the CPU frame export runs as before.
    cpu = await exportTo('cpu.mp4')
    assert.ok(lastJob.notes.some((n) => /^CPU frame export \(GPU encoding not possible/.test(n)), `cpu fallback note: ${JSON.stringify(lastJob.notes)}`)
    await P(() => localStorage.setItem('creatorland.export.gpuSoftware', '1'))
  }
  const gpu = await exportTo('gpu.mp4')
  await P(() => localStorage.removeItem('creatorland.export.gpuSoftware'))
  const kind = hw ? 'hardware' : 'software'
  assert.ok(lastJob.notes.some((n) => new RegExp(`^GPU export: frames drawn on the GPU and encoded by the ${kind} H\\.264 encoder`).test(n)), `gpu path used: ${JSON.stringify(lastJob.notes)}`)
  assert.ok(!lastJob.notes.some((n) => /CPU frame export/.test(n)), 'no fallback')

  const probe = JSON.parse(execFileSync(fp, ['-v', 'error', '-print_format', 'json', '-show_streams', '-count_frames', gpu.out]).toString())
  const v = probe.streams.find((s) => s.codec_type === 'video')
  assert.equal(v.codec_name, 'h264')
  assert.equal(Number(v.nb_read_frames), 90, 'every frame')
  assert.equal(v.avg_frame_rate, '30/1')
  assert.ok(Math.abs(Number(v.duration) - 3) < 0.04, `duration ${v.duration}`)
  assert.ok(probe.streams.some((s) => s.codec_type === 'audio'), 'audio muxed')
  log('tags', v.color_space, v.color_range, v.color_primaries, v.color_transfer)
  assert.equal(v.color_space, 'bt709', 'tagged BT.709')
  // Range is whatever the encoder produced (tagged accordingly; the colour bars below prove the
  // tags are right). Transfer is tagged BT.709 like the CPU export, so players show both the same.
  assert.equal(v.color_transfer, 'bt709', 'transfer tagged like the CPU export')

  const px = (raw, frame, x, y) => {
    const i = (frame * W * H + y * W + x) * 3
    return [raw[i], raw[i + 1], raw[i + 2]]
  }
  // Same frames as the CPU export: red = 2 × source frame, and 2× speed = 2 source frames per output frame.
  for (const f of [0, 1, 15, 29, 30, 45, 60, 89]) {
    const g = px(gpu.raw, f, 20, 20)[0]
    const c = px(cpu.raw, f, 20, 20)[0]
    const want = (4 * f) % 256
    assert.ok(Math.abs(g - c) <= 4 && Math.abs(g - want) <= 6, `frame ${f}: gpu red ${g}, cpu red ${c}, want ${want}`)
  }
  // Colour bars match their exact values and the CPU export within encoder rounding (hardware
  // encoders convert RGB → YUV themselves; VideoToolbox lands within ±6 on saturated red).
  const TOL = 6
  const bars = [[80, 250, [235, 40, 40]], [240, 250, [16, 200, 60]], [400, 250, [128, 128, 128]], [560, 250, [60, 90, 220]]]
  for (const f of [10, 50]) {
    for (const [x, y, want] of bars) {
      const g = px(gpu.raw, f, x, y)
      const c = px(cpu.raw, f, x, y)
      for (let k = 0; k < 3; k++) {
        assert.ok(Math.abs(g[k] - want[k]) <= TOL, `frame ${f} bar at ${x}: gpu ${g} cpu ${c} want ${want}`)
        assert.ok(Math.abs(g[k] - c[k]) <= TOL, `frame ${f} bar at ${x}: gpu ${g} cpu ${c} want ${want}`)
      }
    }
  }
  // Whole frames: PSNR against the CPU export (both lossy, so not identical).
  let worst = 99
  for (let f = 0; f < 90; f++) {
    let se = 0
    for (let k = f * W * H * 3; k < (f + 1) * W * H * 3; k++) se += (gpu.raw[k] - cpu.raw[k]) ** 2
    worst = Math.min(worst, se === 0 ? 99 : 10 * Math.log10((255 * 255) / (se / (W * H * 3))))
  }
  assert.ok(worst >= 35, `GPU export matches the CPU export (worst PSNR ${worst.toFixed(1)} dB)`)
  log(`GPU export matches the CPU frame export: same frames, colours within ±${TOL}, worst PSNR ${worst.toFixed(1)} dB`)

  // ---- HDR (HLG) footage: tone-mapped by Chromium on the GPU and CPU paths; the fast (FFmpeg)
  // path applies Chromium's mapping sampled as a 3D LUT (features/export/hdrLut.ts).
  const psnr = (a, b) => {
    let w = 99
    for (let f = 0; f < 90; f += 7) {
      let se = 0
      for (let k = f * W * H * 3; k < (f + 1) * W * H * 3; k++) se += (a.raw[k] - b.raw[k]) ** 2
      w = Math.min(w, se === 0 ? 99 : 10 * Math.log10((255 * 255) / (se / (W * H * 3))))
    }
    return w
  }
  // Where a fast/frame export pair differs: per frame (and against the neighbouring frames), per
  // channel mean, luma only, and after 4×4 box averaging (insensitive to chroma upsampling).
  const diagnose = (tag, a, b) => {
    const fp = (fa, fb, mode) => {
      let se = 0
      let n = 0
      const px = (r, f, x, y) => { const i = ((f * H + y) * W + x) * 3; return [r[i], r[i + 1], r[i + 2]] }
      if (mode === 'box') {
        for (let y = 0; y + 4 <= H; y += 4) for (let x = 0; x + 4 <= W; x += 4) for (let k = 0; k < 3; k++) {
          let sa = 0
          let sb = 0
          for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { sa += px(a.raw, fa, x + i, y + j)[k]; sb += px(b.raw, fb, x + i, y + j)[k] }
          se += ((sa - sb) / 16) ** 2
          n++
        }
      } else {
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const u = px(a.raw, fa, x, y)
          const v = px(b.raw, fb, x, y)
          if (mode === 'luma') { se += (0.2126 * (u[0] - v[0]) + 0.7152 * (u[1] - v[1]) + 0.0722 * (u[2] - v[2])) ** 2; n++ } else for (let k = 0; k < 3; k++) { se += (u[k] - v[k]) ** 2; n++ }
        }
      }
      return se === 0 ? 99 : 10 * Math.log10((255 * 255) / (se / n))
    }
    for (const f of [0, 14, 42, 84]) {
      const m = [0, 1, 2].map((k) => { let s = 0; for (let i = f * W * H * 3 + k; i < (f + 1) * W * H * 3; i += 3) s += a.raw[i] - b.raw[i]; return (s / (W * H)).toFixed(2) })
      log(`DIAG ${tag} frame ${f}: rgb ${fp(f, f).toFixed(1)} dB (vs frame ${f - 1}: ${f > 0 ? fp(f, f - 1).toFixed(1) : '-'}, ${f + 1}: ${fp(f, f + 1).toFixed(1)}), luma ${fp(f, f, 'luma').toFixed(1)}, 4x4 box ${fp(f, f, 'box').toFixed(1)}, mean diff ${m.join('/')}`)
    }
  }
  const only = async (name) => {
    await P(() => window.__clPreview.editor.getState().apply('clear', (p) => { p.clips = {}; p.transitions = {} }))
    await win.dblclick(`.media-card:has-text("${name}")`)
  }
  const exportWith = async (name, keys, sw = false) => {
    await P((k) => k.forEach((x) => localStorage.setItem(x, '1')), keys)
    try {
      return await exportTo(name, sw)
    } finally {
      await P((k) => k.forEach((x) => localStorage.removeItem(x)), keys)
    }
  }
  // The frame-by-frame CPU export is the reference (same pixels as the preview).
  const cpuRef = (name, sw = false) => exportWith(name, ['creatorland.export.directOff', 'creatorland.export.gpuOff'], sw)
  // Camera-like HLG (in-gamut codes: the test pattern's RGB taken as HLG R'G'B'), H.264 and, where
  // this Chromium decodes it (Mac: VideoToolbox), HEVC like iPhone footage. Both encoded with libx264:
  // two VideoToolbox encodes of this busy pattern differ by 30-34 dB on their own.
  const fastHdr = async (file) => {
    await only(file)
    const c = await cpuRef(`${file}-cpu.mp4`, true)
    const d = await exportTo(`${file}-fast.mp4`, true)
    assert.ok(lastJob.notes.some((n) => /^Fast export/.test(n)) && !lastJob.notes.some((n) => /Frame-by-frame/.test(n)), `HDR takes the fast path: ${JSON.stringify(lastJob.notes)}`)
    const p = psnr(d, c)
    if (p < 36) diagnose(file, d, c)
    assert.ok(p >= 36, `${file}: HDR fast export matches the CPU export (worst PSNR ${p.toFixed(1)} dB)`)
    for (let k = 0; k < 3; k++) {
      let sd = 0
      let sc = 0
      for (let i = k; i < W * H * 3 * 30; i += 3) { sd += d.raw[i]; sc += c.raw[i] }
      const diff = (sd - sc) / (W * H * 30)
      assert.ok(Math.abs(diff) <= 1.5, `${file}: HDR fast export channel ${k} mean differs by ${diff.toFixed(2)}`)
    }
    log(`${file}: HLG fast export matches the CPU frame export (worst PSNR ${p.toFixed(1)} dB)`)
  }
  const hlgReal = (codec, file) => run(['-f', 'lavfi', '-i', `testsrc2=s=${W}x${H}:r=30:d=3`, '-vf', 'format=gbrp10le,scale=out_color_matrix=bt2020:out_range=tv,format=yuv420p10le', ...codec, '-pix_fmt', 'yuv420p10le', '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc', F(file)])
  const importFile = async (file) => {
    await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [F(file)])
    await win.click('text=Import')
    await win.waitForSelector(`.media-card:has-text("${file}")`)
    await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.media).every((x) => x.duration > 0), null, { timeout: 30000 })
  }
  hlgReal(['-c:v', 'libx264', '-crf', '8'], 'hlg-real.mov')
  await importFile('hlg-real.mov')
  await fastHdr('hlg-real.mov')
  const hasX265 = execFileSync(ff, ['-hide_banner', '-encoders']).toString().includes('libx265')
  const hevcDecode = await P(async () => {
    try { return (await VideoDecoder.isConfigSupported({ codec: 'hvc1.2.4.L93.B0' })).supported } catch { return false }
  })
  if (hasX265 && hevcDecode) {
    hlgReal(['-c:v', 'libx265', '-tag:v', 'hvc1', '-x265-params', 'log-level=error:crf=8:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc'], 'hlg-hevc.mov')
    await importFile('hlg-hevc.mov')
    await fastHdr('hlg-hevc.mov')
  } else log(`HEVC HLG check skipped (libx265: ${hasX265}, HEVC decoder: ${hevcDecode})`)
  await only('hlg.mov')
  const hg = await exportWith('hdr-gpu.mp4', ['creatorland.export.directOff', ...(hw ? [] : ['creatorland.export.gpuSoftware'])])
  assert.ok(lastJob.notes.some((n) => /^GPU export/.test(n)), `HDR goes to the GPU path: ${JSON.stringify(lastJob.notes)}`)
  const hc = await cpuRef('hdr-cpu.mp4')
  const hdrGpu = psnr(hg, hc)
  if (hdrGpu < 35) {
    diagnose('hdr gpu/cpu', hg, hc)
    // The worst pixels of frame 42, with the same pixel from a software-encoded GPU export.
    await P(() => ['creatorland.export.directOff', 'creatorland.export.gpuSoftware'].forEach((k) => localStorage.setItem(k, '1')))
    const hgs = await exportTo('hdr-gpu-sw.mp4', true)
    await P(() => ['creatorland.export.directOff', 'creatorland.export.gpuSoftware'].forEach((k) => localStorage.removeItem(k)))
    const errs = []
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = ((42 * H + y) * W + x) * 3
      errs.push([Math.abs(hg.raw[i] - hc.raw[i]) + Math.abs(hg.raw[i + 1] - hc.raw[i + 1]) + Math.abs(hg.raw[i + 2] - hc.raw[i + 2]), x, y, i])
    }
    errs.sort((a, b) => b[0] - a[0])
    const px = (r, i) => `${r.raw[i]},${r.raw[i + 1]},${r.raw[i + 2]}`
    log(`DIAG hdr worst pixels (x,y cpu | gpu hw | gpu sw): ${errs.slice(0, 12).map(([, x, y, i]) => `(${x},${y} ${px(hc, i)} | ${px(hg, i)} | ${px(hgs, i)})`).join(' ')}`)
    let big = 0
    for (const e of errs) if (e[0] > 30) big++
    log(`DIAG hdr pixels off by >30 levels: ${big} of ${W * H}`)
    // Chroma planes (BT.709) of frame 42: shifted against each other, and the CPU one blurred.
    const f = 42
    const plane = (r, k) => {
      const o = new Float32Array(W * H)
      for (let i = 0; i < W * H; i++) {
        const j = (f * W * H + i) * 3
        const R = r.raw[j]
        const G = r.raw[j + 1]
        const B = r.raw[j + 2]
        const Y = 0.2126 * R + 0.7152 * G + 0.0722 * B
        o[i] = k ? (R - Y) / 1.5748 : (B - Y) / 1.8556
      }
      return o
    }
    const blur = (p, n) => {
      const o = new Float32Array(W * H)
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        let t = 0
        let c = 0
        for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) {
          const yy = y + j
          const xx = x + i
          if (yy >= 0 && yy < H && xx >= 0 && xx < W) { t += p[yy * W + xx]; c++ }
        }
        o[y * W + x] = t / c
      }
      return o
    }
    const cmp = (u, v, dx, dy) => {
      let se = 0
      let n = 0
      for (let y = 4; y < H - 4; y++) for (let x = 4; x < W - 4; x++) { se += (u[y * W + x] - v[(y + dy) * W + x + dx]) ** 2; n++ }
      return 10 * Math.log10((255 * 255) / (se / n))
    }
    // Colour transforms that might sit in the hardware encoder's input path, applied to the CPU export.
    const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    const unlin = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)
    const oetf709 = (v) => (v < 0.018 ? 4.5 * v : 1.099 * v ** 0.45 - 0.099)
    const inv709 = (v) => (v < 0.081 ? v / 4.5 : ((v + 0.099) / 1.099) ** (1 / 0.45))
    const M = {
      'p3->srgb': [[1.2249, -0.2247, 0], [-0.042, 1.0419, 0], [-0.0197, -0.0786, 1.0979]],
      'srgb->p3': [[0.8225, 0.1774, 0], [0.0332, 0.9669, 0], [0.0171, 0.0724, 0.9108]]
    }
    const variants = {
      ...Object.fromEntries(Object.entries(M).map(([n, m]) => [n, (c) => { const l = c.map(lin); return m.map((r) => unlin(Math.min(1, Math.max(0, r[0] * l[0] + r[1] * l[1] + r[2] * l[2])))) }])),
      'srgb->709 oetf': (c) => c.map((v) => oetf709(lin(v))),
      '709->srgb': (c) => c.map((v) => unlin(inv709(v)))
    }
    for (const [n, fn] of Object.entries(variants)) {
      let se = 0
      for (let i = f * W * H * 3; i < (f + 1) * W * H * 3; i += 3) {
        const o = fn([hc.raw[i] / 255, hc.raw[i + 1] / 255, hc.raw[i + 2] / 255])
        for (let k = 0; k < 3; k++) se += (o[k] * 255 - hg.raw[i + k]) ** 2
      }
      log(`DIAG hdr colour transform ${n} on the CPU export: ${(10 * Math.log10((255 * 255) / (se / (W * H * 3)))).toFixed(1)} dB vs the GPU export`)
    }
    // Per-colour error: mean GPU - CPU by the CPU pixel's dominant channel.
    const bins = {}
    for (let i = f * W * H * 3; i < (f + 1) * W * H * 3; i += 3) {
      const c = [hc.raw[i], hc.raw[i + 1], hc.raw[i + 2]]
      const key = c.map((v) => (v > 170 ? 'H' : v > 85 ? 'M' : 'L')).join('')
      const b = (bins[key] ??= [0, 0, 0, 0])
      for (let k = 0; k < 3; k++) b[k] += hg.raw[i + k] - c[k]
      b[3]++
    }
    log(`DIAG hdr mean gpu-cpu by colour (RGB levels L/M/H): ${Object.entries(bins).filter(([, b]) => b[3] > 500).map(([k, b]) => `${k}:${b.slice(0, 3).map((v) => (v / b[3]).toFixed(1)).join('/')}(${b[3]})`).join(' ')}`)
    for (const k of [0, 1]) {
      const g = plane(hg, k)
      const c = plane(hc, k)
      const shifts = []
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) shifts.push(`${dx},${dy}:${cmp(g, c, dx, dy).toFixed(1)}`)
      log(`DIAG hdr ${k ? 'Cr' : 'Cb'} gpu vs cpu shifted ${shifts.join(' ')}; cpu blurred r1 ${cmp(g, blur(c, 1), 0, 0).toFixed(1)} r2 ${cmp(g, blur(c, 2), 0, 0).toFixed(1)}; both blurred r2 ${cmp(blur(g, 2), blur(c, 2), 0, 0).toFixed(1)}`)
    }
  }
  assert.ok(hdrGpu >= 35, `HDR GPU export matches the CPU export (worst PSNR ${hdrGpu.toFixed(1)} dB)`)
  log(`HDR (HLG) footage: GPU export matches the CPU export (worst PSNR ${hdrGpu.toFixed(1)} dB)`)
  if (!hw) {
    // The hardware encoders' chroma pre-filter (chromaPrefilter.ts), here in front of the software encoder.
    const hp = await exportWith('hdr-gpu-prefilter.mp4', ['creatorland.export.directOff', 'creatorland.export.gpuSoftware', 'creatorland.export.chromaPrefilter'])
    const pre = psnr(hp, hc)
    if (pre < 35) diagnose('hdr prefilter/cpu', hp, hc)
    assert.ok(pre >= 35, `HDR GPU export with the chroma pre-filter matches the CPU export (worst PSNR ${pre.toFixed(1)} dB)`)
    log(`chroma pre-filter: GPU export still matches the CPU export (worst PSNR ${pre.toFixed(1)} dB)`)
  }


  if (process.env.GPU_BENCH) {
    // 1080p, the 3 s HLG clip upscaled: CPU frame export vs GPU export (timed, logged).
    await P(() => window.__clPreview.editor.getState().apply('bench', (p) => {
      p.settings.width = 1920
      p.settings.height = 1080
    }))
    const bench = async (name, key) => {
      if (key) await P((k) => localStorage.setItem(k, '1'), key)
      const t0 = Date.now()
      await exportTo(name)
      const s = (Date.now() - t0) / 1000
      if (key) await P((k) => localStorage.removeItem(k), key)
      return s
    }
    const cpuS = await bench('bench-cpu.mp4', 'creatorland.export.gpuOff')
    const gpuS = await bench('bench-gpu.mp4', hw ? null : 'creatorland.export.gpuSoftware')
    log(`BENCH 1080p HLG 3 s at 30 fps (90 frames): CPU frame export ${cpuS.toFixed(1)} s, GPU export (${kind} encoder) ${gpuS.toFixed(1)} s`)
  }

  assert.deepEqual(errors, [], 'no renderer errors')
  log('ALL PASSED', SP)
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 5000))])
  process.exit(0)
})().catch((e) => { console.error('FAIL', e.stack || e.message); process.exit(1) })
