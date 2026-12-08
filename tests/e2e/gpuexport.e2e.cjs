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
run(['-f', 'lavfi', '-i', `testsrc2=s=${W}x${H}:r=30:d=3`, '-vf', 'hue=s=0.5,format=yuv420p10le', '-c:v', 'libx264', '-crf', '8', '-pix_fmt', 'yuv420p10le', '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc', F('hlg.mov')])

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

  // ---- HDR (HLG) footage: tone-mapped by Chromium on both paths.
  await P(() => window.__clPreview.editor.getState().apply('clear', (p) => { p.clips = {}; p.transitions = {} }))
  await win.dblclick('.media-card:has-text("hlg.mov")')
  const hdrCompare = async () => {
    if (!hw) await P(() => localStorage.setItem('creatorland.export.gpuSoftware', '1'))
    const g = await exportTo('hdr-gpu.mp4')
    assert.ok(lastJob.notes.some((n) => /HDR footage/.test(n)) && lastJob.notes.some((n) => /^GPU export/.test(n)), `HDR goes to the GPU path: ${JSON.stringify(lastJob.notes)}`)
    await P(() => { localStorage.removeItem('creatorland.export.gpuSoftware'); localStorage.setItem('creatorland.export.gpuOff', '1') })
    const c = await exportTo('hdr-cpu.mp4')
    await P(() => localStorage.removeItem('creatorland.export.gpuOff'))
    if (process.env.HDR_DIAG) {
      // Diagnostics: which export moved away from the editor's own render of the same frame?
      for (const f of [0, 45, 84]) {
        const ref = Buffer.from((await P((t) => window.__clExport.renderFrame(t, 1), Math.round((f * 1e6) / 30))).rgba, 'base64')
        const stats = (raw) => {
          let se = 0, dr = 0, dg = 0, db = 0, n = 0
          for (let i = 0; i < W * H; i++) {
            const a = f * W * H * 3 + i * 3
            const r0 = ref[i * 4], g0 = ref[i * 4 + 1], b0 = ref[i * 4 + 2]
            dr += raw[a] - r0; dg += raw[a + 1] - g0; db += raw[a + 2] - b0
            se += (raw[a] - r0) ** 2 + (raw[a + 1] - g0) ** 2 + (raw[a + 2] - b0) ** 2
            n++
          }
          return `psnr ${(10 * Math.log10((255 * 255) / (se / (3 * n)))).toFixed(1)} meanDiff ${(dr / n).toFixed(1)},${(dg / n).toFixed(1)},${(db / n).toFixed(1)}`
        }
        const pt = (buf, x, y, rgba) => { const i = rgba ? (y * W + x) * 4 : f * W * H * 3 + (y * W + x) * 3; return [buf[i], buf[i + 1], buf[i + 2]].join('/') }
        console.log(`HDRDIAG f${f} gpu-vs-editor ${stats(g.raw)} | cpu-vs-editor ${stats(c.raw)} | samples editor ${[[40, 60], [320, 180], [600, 300]].map(([x, y]) => pt(ref, x, y, true)).join(' ')} gpu ${[[40, 60], [320, 180], [600, 300]].map(([x, y]) => pt(g.raw, x, y)).join(' ')} cpu ${[[40, 60], [320, 180], [600, 300]].map(([x, y]) => pt(c.raw, x, y)).join(' ')}`)
      }
    }
    let w = 99
    for (let f = 0; f < 90; f += 7) {
      let se = 0
      for (let k = f * W * H * 3; k < (f + 1) * W * H * 3; k++) se += (g.raw[k] - c.raw[k]) ** 2
      w = Math.min(w, se === 0 ? 99 : 10 * Math.log10((255 * 255) / (se / (W * H * 3))))
    }
    return w
  }
  const hdrPsnr = await hdrCompare()
  assert.ok(hdrPsnr >= 35, `HDR GPU export matches the CPU export (worst PSNR ${hdrPsnr.toFixed(1)} dB)`)
  log(`HDR (HLG) footage: GPU export matches the CPU export (worst PSNR ${hdrPsnr.toFixed(1)} dB)`)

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
