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
// iPhone-style HDR: 10-bit HLG / BT.2020 (Chromium tone-maps it; the FFmpeg fast path can't).
run(['-f', 'lavfi', '-i', `testsrc2=s=${W}x${H}:r=30:d=3`, '-vf', 'format=yuv420p10le', '-c:v', 'libx264', '-crf', '8', '-pix_fmt', 'yuv420p10le', '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc', F('hlg.mov')])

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
  const exportTo = async (name) => {
    const out = path.join(SP, name)
    await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, out)
    const t0 = Date.now()
    const r = await P(async (name) => {
      const p = window.__clExport.project()
      const s = { ...window.__clExport.defaults(0, 3_000_000), fps: 30, quality: 'best', includeAudio: true }
      const outPath = await window.creatorland.export.chooseOutput(name.replace(/\.[^.]+$/, ''), s.format)
      return window.creatorland.export.start(p, { ...s, outputPath: outPath })
    }, name)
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
  const only = async (name) => {
    await P(() => window.__clPreview.editor.getState().apply('clear', (p) => { p.clips = {}; p.transitions = {} }))
    await win.dblclick(`.media-card:has-text("${name}")`)
  }
  const exportWith = async (name, keys) => {
    await P((k) => k.forEach((x) => localStorage.setItem(x, '1')), keys)
    try {
      return await exportTo(name)
    } finally {
      await P((k) => k.forEach((x) => localStorage.removeItem(x)), keys)
    }
  }
  // The frame-by-frame CPU export is the reference (same pixels as the preview).
  const cpuRef = (name) => exportWith(name, ['creatorland.export.directOff', 'creatorland.export.gpuOff'])
  await only('hlg.mov')
  const hg = await exportWith('hdr-gpu.mp4', ['creatorland.export.directOff', ...(hw ? [] : ['creatorland.export.gpuSoftware'])])
  assert.ok(lastJob.notes.some((n) => /^GPU export/.test(n)), `HDR goes to the GPU path: ${JSON.stringify(lastJob.notes)}`)
  const hc = await cpuRef('hdr-cpu.mp4')
  const hdrGpu = psnr(hg, hc)
  assert.ok(hdrGpu >= 35, `HDR GPU export matches the CPU export (worst PSNR ${hdrGpu.toFixed(1)} dB)`)
  log(`HDR (HLG) footage: GPU export matches the CPU export (worst PSNR ${hdrGpu.toFixed(1)} dB)`)

  // Camera-like HLG (in-gamut codes: the test pattern's RGB taken as HLG R'G'B'), H.264 and, where
  // this Chromium decodes it (Mac: VideoToolbox), HEVC like iPhone footage.
  const fastHdr = async (file) => {
    await only(file)
    const c = await cpuRef(`${file}-cpu.mp4`)
    const d = await exportTo(`${file}-fast.mp4`)
    assert.ok(lastJob.notes.some((n) => /^Fast export/.test(n)) && !lastJob.notes.some((n) => /Frame-by-frame/.test(n)), `HDR takes the fast path: ${JSON.stringify(lastJob.notes)}`)
    const p = psnr(d, c)
    if (p < 36 || process.env.HLG_DIAG) await hlgDiag(file, c)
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
  // Which tone-map table / chroma upsampling matches this machine's decoder for `file` (logged).
  const hlgDiag = async (file, cpu) => {
    const tables = { memory: Buffer.from(await P(() => window.__clExport.hlgLut()), 'base64') }
    const pic = await P(() => window.__clExport.hlgProbePicture())
    fs.writeFileSync(F('probe.yuv'), Buffer.from(pic.data, 'base64'))
    const hevc = /hevc/.test(file)
    run(['-f', 'rawvideo', '-pix_fmt', 'yuv420p10le', '-s', `${pic.width}x${pic.height}`, '-r', '30', '-i', F('probe.yuv'), '-vf', 'loop=loop=9:size=1',
      ...(hevc ? ['-c:v', 'libx265', '-tag:v', 'hvc1', '-x265-params', 'log-level=error:lossless=1:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc'] : ['-c:v', 'libx264', '-qp', '0']),
      '-pix_fmt', 'yuv420p10le', '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc', F(`probe-${file}`)])
    await importFile(`probe-${file}`)
    await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = w; p.settings.height = h }), [pic.width, pic.height])
    await only(`probe-${file}`)
    for (const [name, seq] of [['decoded', true], ['video', false]]) {
      const img = await P((s) => window.__clExport.renderFrame(100_000, 1, s), seq)
      const px = Buffer.from(img.rgba, 'base64')
      const n = 33 ** 3
      const t = Buffer.alloc(n * 3)
      for (let i = 0; i < n; i++) {
        const k = ((Math.floor(i / 192) * 6 + 3) * img.width + (i % 192) * 6 + 3) * 4
        t[3 * i] = px[k]; t[3 * i + 1] = px[k + 1]; t[3 * i + 2] = px[k + 2]
      }
      tables[name] = t
    }
    await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = w; p.settings.height = h }), [W, H])
    await only(file)
    const res = []
    for (const [name, t] of Object.entries(tables)) {
      const lines = ['LUT_3D_SIZE 33']
      for (let i = 0; i < 33 ** 3; i++) lines.push(`${(t[3 * i] / 255).toFixed(6)} ${(t[3 * i + 1] / 255).toFixed(6)} ${(t[3 * i + 2] / 255).toFixed(6)}`)
      fs.writeFileSync(F(`${name}.cube`), lines.join('\n') + '\n')
      for (const chroma of ['neighbor', 'bilinear', 'bicubic']) {
        const raw = execFileSync(ff, ['-v', 'error', '-i', F(file), '-vf', `scale=flags=${chroma}+full_chroma_int,format=yuv444p16le,mergeplanes=0x000102:gbrp16le,lut3d=file=${F(`${name}.cube`)}:interp=tetrahedral,format=rgb24`, '-f', 'rawvideo', '-'], { maxBuffer: 1 << 30 })
        res.push(`${name}/${chroma} ${psnr({ raw }, cpu).toFixed(1)} dB`)
      }
    }
    let same = 0
    for (let i = 0; i < tables.memory.length; i++) if (Math.abs(tables.memory[i] - tables.decoded[i]) <= 2) same++
    log(`HLG DIAG ${file}: ${res.join(', ')}; memory vs decoded table entries within ±2: ${(100 * same / tables.memory.length).toFixed(1)}%`)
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
