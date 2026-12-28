/**
 * End-to-end test of export in the built Electron app. Exports run through the
 * real pipeline (hidden worker window → shared FrameRenderer → FFmpeg), then the
 * output files are decoded with FFmpeg and compared with frames rendered by the
 * editor window's render path (the paused-preview renderer).
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/export.e2e.cjs
 *
 * Fixture video encodes its own frame number: red = (frame * 2) mod 256.
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-export-e2e-'))
const OUT = path.join(SP, 'out')
fs.mkdirSync(OUT)
const ff = require('ffmpeg-static')
const fp = require('@ffprobe-installer/ffprobe').path
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
run(['-f', 'lavfi', '-i', "color=c=black:s=640x360:r=30:d=4,format=rgb24,geq=r='mod(N*2,256)':g='128':b='0'",
  '-f', 'lavfi', '-i', 'sine=frequency=1000:sample_rate=48000:duration=4',
  '-c:v', 'libx264', '-crf', '4', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-shortest', path.join(SP, 'frames.mp4')])
// Transparent logo: blue disc on transparent background.
run(['-f', 'lavfi', '-i', "color=c=black@0:s=200x200,format=rgba,geq=r='0':g='80':b='255':a='if(lt(hypot(X-100,Y-100),90),255,0)'", '-frames:v', '1', path.join(SP, 'logo.png')])
const log = (...a) => console.log('STEP', ...a)
const FPS = 30
const W = 640
const H = 360
const frameTime = (n) => Math.round((n * 1e6) / FPS)
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: got ${a}, expected ${b} ±${tol}`)

function probe(file) {
  return JSON.parse(execFileSync(fp, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', '-count_frames', file]).toString())
}
/** Decode all video frames of `file` to RGBA buffers. */
function decodeFrames(file, w, h) {
  const raw = execFileSync(ff, ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 30 })
  const size = w * h * 4
  const frames = []
  for (let o = 0; o + size <= raw.length; o += size) frames.push(raw.subarray(o, o + size))
  return frames
}
function decodeAudio(file, channels = 2) {
  const raw = execFileSync(ff, ['-v', 'error', '-i', file, '-f', 'f32le', '-ac', String(channels), '-ar', '48000', '-'], { maxBuffer: 1 << 30 })
  return new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4)
}
function psnr(a, b) {
  let se = 0
  let n = 0
  for (let i = 0; i < a.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const d = a[i + c] - b[i + c]
      se += d * d
      n++
    }
  }
  const mse = se / n
  return mse === 0 ? 99 : 10 * Math.log10((255 * 255) / mse)
}
function maxDiff(a, b) {
  let m = 0
  for (let i = 0; i < a.length; i += 4) for (let c = 0; c < 3; c++) m = Math.max(m, Math.abs(a[i + c] - b[i + c]))
  return m
}
const px = (buf, w, x, y) => Array.from(buf.subarray((y * w + x) * 4, (y * w + x) * 4 + 4))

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
  const files = ['frames.mp4', 'logo.png'].map((f) => path.join(SP, f))
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, files)
  await win.click('text=Import')
  await win.waitForSelector('.media-card >> nth=1')
  const P = (fn, arg) => win.evaluate(fn, arg)
  // Small canvas keeps the software-rendered CI run fast; layout is resolution independent.
  await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = w; p.settings.height = h; p.settings.aspectPreset = '16:9' }), [W, H])
  await win.dblclick('.media-card:has-text("frames.mp4")')
  await P(() => window.__clPreview.editor.getState().setPlayhead(0))
  await win.dblclick('.media-card:has-text("logo.png")')
  // Logo: bottom-right corner, small, rotated, 80% opacity; fade-in via opacity keyframes.
  await P(() => {
    const ed = window.__clPreview.editor.getState()
    const img = Object.values(ed.project.clips).find((c) => c.type === 'image')
    const vid = Object.values(ed.project.clips).find((c) => c.type === 'video')
    ed.apply('logo', (p) => {
      const c = p.clips[img.id]
      c.start = 0
      c.duration = vid.duration
      Object.assign(c.visual.transform, { x: 0.85, y: 0.75, scaleX: 0.35, scaleY: 0.35, rotation: 20 })
      c.visual.opacity = 0.8
      c.keyframes['visual.opacity'] = [{ time: 0, value: 0, easing: 'linear' }, { time: 1000000, value: 0.8, easing: 'linear' }]
    })
  })
  // Title text from the Text panel.
  await win.click('.library__tab:has-text("Text")')
  await win.click('.preset-card:has-text("Title")')
  const clipCount = await P(() => Object.keys(window.__clPreview.editor.getState().project.clips).length)
  assert.equal(clipCount, 3, 'video + logo + title on the timeline')
  // Title spans the video exactly (the preset's default duration is longer).
  await P(() => {
    const ed = window.__clPreview.editor.getState()
    const vid = Object.values(ed.project.clips).find((c) => c.type === 'video')
    ed.apply('fit title', (p) => { for (const c of Object.values(p.clips)) if (c.type === 'text') { c.start = 0; c.duration = vid.duration } })
  })
  await P(() => window.__clPreview.editor.getState().setPlayhead(0))
  log('timeline built')

  let outName = ''
  const setSaveTarget = (p) => app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, p)
  const waitJob = async (name, timeoutMs = 180000) => {
    const t0 = Date.now()
    for (;;) {
      const st = await P(async (n) => {
        const { jobs, history } = await window.creatorland.export.list()
        return { active: jobs.find((j) => j.name === n), done: history.find((j) => j.name === n) }
      }, name)
      if (st.done) return st.done
      if (Date.now() - t0 > timeoutMs) throw new Error(`export ${name} timed out: ${JSON.stringify(st.active)}`)
      await win.waitForTimeout(250)
    }
  }
  /** Queue an export through the API (same path as the dialog) with overrides. */
  const apiExport = async (file, overrides) => {
    const out = path.join(OUT, file)
    await setSaveTarget(out)
    return P(async ([file, overrides]) => {
      const p = window.__clExport.project()
      const end = Object.values(p.clips).reduce((m, c) => Math.max(m, c.start + c.duration), 0)
      const s = { ...window.__clExport.defaults(0, end), ...overrides }
      const outPath = await window.creatorland.export.chooseOutput(file.replace(/\.[^.]+$/, ''), s.format)
      return window.creatorland.export.start(p, { ...s, outputPath: outPath })
    }, [file, overrides])
  }

  // ---- 1. Cmd+E opens the dialog; export MP4 (H.264 + AAC) through the UI.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', 'export'))
  await win.waitForSelector('[data-testid="export-dialog"]')
  await win.fill('[data-testid="export-name"]', 'movie')
  outName = path.join(OUT, 'movie.mp4')
  await setSaveTarget(outName)
  await win.click('[data-testid="export-start"]')
  // The export runs in the background: the dialog closes, the queue is one click away.
  await win.waitForSelector('[data-testid="export-dialog"]', { state: 'detached' })
  // (the export's hidden worker window is open now too, so send the command to every window)
  await app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) w.webContents.send('menu:command', 'export') })
  await win.click('[data-testid="export-queue-tab"]')
  const sawProgress = await win.waitForSelector('[data-testid="export-job"]', { timeout: 10000 }).then(() => true)
  const mp4 = await waitJob('movie.mp4')
  assert.equal(mp4.state, 'done', `mp4 export: ${mp4.error}`)
  assert.ok(sawProgress)
  log('UI export done', mp4.summary, `${(mp4.finishedAt - mp4.startedAt) / 1000}s`)
  const pr = probe(outName)
  const v = pr.streams.find((s) => s.codec_type === 'video')
  const a = pr.streams.find((s) => s.codec_type === 'audio')
  assert.equal(v.codec_name, 'h264')
  assert.equal(v.width, W)
  assert.equal(v.height, H)
  assert.equal(v.r_frame_rate, '30/1')
  assert.equal(Number(v.nb_read_frames), 120, '4 s at 30 fps = 120 frames')
  assert.equal(v.color_space, 'bt709')
  assert.equal(a.codec_name, 'aac')
  assert.equal(Number(a.sample_rate), 48000)
  near(Number(pr.format.duration), 4, 0.05, 'mp4 duration')

  // Frame-for-frame: every exported frame shows the right source frame (sample a spot no overlay covers).
  const frames = decodeFrames(outName, W, H)
  assert.equal(frames.length, 120)
  const redErr = frames.map((f, n) => px(f, W, 40, 330)[0] - ((n * 2) % 256))
  const worstRed = Math.max(...redErr.map(Math.abs))
  const bad = redErr.map((e, n) => [n, e]).filter(([, e]) => Math.abs(e) > 4)
  assert.ok(worstRed <= 4, `every exported frame is the right source frame (worst red error ${worstRed}; frame:error ${bad.map(([n, e]) => n + ':' + e).join(' ')})`)
  // Whole-frame parity with the editor's renderer (video, rotated keyframed logo, title text).
  const psnrs = []
  for (const n of [0, 15, 30, 59, 90, 119]) {
    const ref = await P(([t]) => window.__clExport.renderFrame(t, 1), [frameTime(n)])
    const buf = Buffer.from(ref.rgba, 'base64')
    assert.equal(ref.width, W)
    let db = psnr(frames[n], buf)
    psnrs.push(db.toFixed(1))
    if (db < 33) {
      // Diagnostics: where the frames differ (4×4 grid of mean |diff|) and the mean colour of the worst cell.
      const cells = []
      let worst = { d: -1 }
      for (let gy = 0; gy < 4; gy++)
        for (let gx = 0; gx < 4; gx++) {
          let d = 0, k = 0, ea = [0, 0, 0], ra = [0, 0, 0]
          for (let y = (gy * H) / 4; y < ((gy + 1) * H) / 4; y += 2)
            for (let x = (gx * W) / 4; x < ((gx + 1) * W) / 4; x += 2) {
              const i = (y * W + x) * 4
              for (let c = 0; c < 3; c++) { d += Math.abs(frames[n][i + c] - buf[i + c]); ea[c] += frames[n][i + c]; ra[c] += buf[i + c] }
              k++
            }
          cells.push((d / k / 3).toFixed(0))
          if (d / k > worst.d) worst = { d: d / k, gx, gy, exp: ea.map((v) => Math.round(v / k)), ref: ra.map((v) => Math.round(v / k)) }
        }
      console.log(`frame ${n} diff grid:`, cells.join(' '), 'worst cell', JSON.stringify(worst))
      for (const dn of [-1, 1]) {
        const alt = await P(([t]) => window.__clExport.renderFrame(t, 1), [frameTime(n + dn)])
        console.log(`frame ${n} vs render of frame ${n + dn}: PSNR ${psnr(frames[n], Buffer.from(alt.rgba, 'base64')).toFixed(1)}`)
      }
      const again = await P(([t]) => window.__clExport.renderFrame(t, 1), [frameTime(n)])
      const db2 = psnr(frames[n], Buffer.from(again.rgba, 'base64'))
      console.log(`frame ${n} vs a second render: PSNR ${db2.toFixed(1)}; render vs render ${psnr(buf, Buffer.from(again.rgba, 'base64')).toFixed(1)}`)
      // The reference render (a fresh <video> seek) occasionally hands back a stale frame
      // (seen on CI: frame 0 instead of the last frame) and disagrees with its own second
      // render. The exported frame is judged against the second render then.
      db = db2
    }
    assert.ok(db >= 33, `frame ${n} matches the preview render (PSNR ${db.toFixed(1)} dB)`)
  }
  log('mp4 matches preview renders, PSNR dB:', psnrs.join(' '), 'worst red', worstRed)
  // Audio: the 1 kHz tone at its source level for the whole duration.
  const pcm = decodeAudio(outName)
  near(pcm.length / 2 / 48000, 4, 0.03, 'audio length')
  let s = 0
  const from = 48000 * 0.5 * 2
  const to = 48000 * 3.5 * 2
  for (let i = from; i < to; i++) s += pcm[i] * pcm[i]
  near(Math.sqrt(s / (to - from)), 0.125 / Math.SQRT2, 0.01, 'exported audio RMS matches source')

  // ---- 2. PNG of the frame at the playhead is identical to the preview render.
  await P(() => window.__clPreview.editor.getState().setPlayhead(1500000))
  let r = await apiExport('still.png', { format: 'png', frameMode: 'single', range: { start: 1500000, end: 1533333 } })
  assert.ok(r.ok, r.error)
  let job = await waitJob('still.png')
  assert.equal(job.state, 'done', job.error)
  const still = decodeFrames(path.join(OUT, 'still.png'), W, H)[0]
  const ref = Buffer.from((await P(() => window.__clExport.renderFrame(1500000, 1))).rgba, 'base64')
  const md = maxDiff(still, ref)
  assert.ok(md <= 1, `PNG frame equals the preview render (max channel diff ${md})`)
  log('png frame exact', md)

  // ---- 3. Range export + 720p preset size + JPG + sequence.
  r = await apiExport('range.mp4', { range: { start: 1000000, end: 2000000 }, width: 1280, height: 720, includeAudio: false })
  assert.ok(r.ok, r.error)
  job = await waitJob('range.mp4')
  assert.equal(job.state, 'done', job.error)
  const rp = probe(path.join(OUT, 'range.mp4'))
  assert.equal(rp.streams.length, 1, 'no audio stream')
  assert.equal(rp.streams[0].width, 1280)
  assert.equal(Number(rp.streams[0].nb_read_frames), 30)
  const rf = decodeFrames(path.join(OUT, 'range.mp4'), 1280, 720)
  near(px(rf[0], 1280, 80, 660)[0], 60, 4, 'range starts at frame 30')
  near(px(rf[29], 1280, 80, 660)[0], 118, 4, 'range ends at frame 59')
  r = await apiExport('seq.jpg', { format: 'jpg', frameMode: 'sequence', range: { start: 0, end: 200000 }, jpgQuality: 95 })
  job = await waitJob('seq.jpg')
  assert.equal(job.state, 'done', job.error)
  assert.equal(job.outputFiles.length, 6, '0.2 s at 30 fps = 6 images')
  assert.ok(fs.existsSync(path.join(OUT, 'seq_00006.jpg')))
  log('range / 720p / jpg sequence ok')

  // ---- 4. Other formats and codecs: MOV ProRes + PCM, WebM VP9 + Opus, HEVC, MP3, WAV, custom fps, letterbox.
  const cases = [
    ['prores.mov', { format: 'mov', videoCodec: 'prores', audioCodec: 'pcm', range: { start: 0, end: 500000 } }, (p) => { assert.equal(p.streams[0].codec_name, 'prores'); assert.equal(p.streams[1].codec_name, 'pcm_s16le') }],
    ['vp9.webm', { format: 'webm', videoCodec: 'vp9', encoderSpeed: 'fast', range: { start: 0, end: 500000 } }, (p) => { assert.equal(p.streams[0].codec_name, 'vp9'); assert.equal(p.streams[1].codec_name, 'opus') }],
    ['hevc.mp4', { format: 'mp4', videoCodec: 'hevc', encoderSpeed: 'fast', range: { start: 0, end: 500000 }, fps: 25 }, (p) => { assert.equal(p.streams[0].codec_name, 'hevc'); assert.equal(p.streams[0].codec_tag_string, 'hvc1'); assert.equal(p.streams[0].r_frame_rate, '25/1') }],
    ['ntsc.mp4', { range: { start: 0, end: 1000000 }, fps: 29.97, rateControl: 'bitrate', videoBitrateKbps: 2000 }, (p) => { assert.equal(p.streams[0].r_frame_rate, '30000/1001'); assert.equal(Number(p.streams[0].nb_read_frames), 30) }],
    ['square.mp4', { range: { start: 0, end: 300000 }, width: 360, height: 360, includeAudio: false }, (p) => { assert.equal(p.streams[0].width, 360); assert.equal(p.streams[0].height, 360) }],
    ['song.mp3', { format: 'mp3', sampleRate: 44100, audioBitrateKbps: 192 }, (p) => { assert.equal(p.streams[0].codec_name, 'mp3'); assert.equal(Number(p.streams[0].sample_rate), 44100); near(Number(p.format.duration), 4, 0.1, 'mp3 duration') }],
    ['mix.wav', { format: 'wav', bitDepth: 24, channels: 1 }, (p) => { assert.equal(p.streams[0].codec_name, 'pcm_s24le'); assert.equal(p.streams[0].channels, 1); near(Number(p.format.duration), 4, 0.01, 'wav duration') }]
  ]
  for (const [file, o, check] of cases) {
    const res = await apiExport(file, o)
    assert.ok(res.ok, `${file}: ${res.error}`)
  }
  // All of these were queued at once: the queue runs them one after another.
  const queued = await P(async () => (await window.creatorland.export.list()).jobs.map((j) => j.state))
  assert.ok(queued.filter((s) => s === 'queued').length >= 4, `jobs wait in the queue: ${queued}`)
  for (const [file, , check] of cases) {
    const j = await waitJob(file)
    assert.equal(j.state, 'done', `${file}: ${j.error}`)
    check(probe(path.join(OUT, file)))
  }
  // Letterbox: square output of a 16:9 project has black bars top and bottom.
  const sq = decodeFrames(path.join(OUT, 'square.mp4'), 360, 360)
  assert.ok(px(sq[0], 360, 180, 10)[0] < 20 && px(sq[0], 360, 180, 10)[1] < 20, 'letterbox bar is black')
  near(px(sq[0], 360, 20, 230)[1], 128, 8, 'picture inside the letterbox')
  // WAV equals the source tone (mono fold-down of identical L/R keeps the level).
  const wav = decodeAudio(path.join(OUT, 'mix.wav'), 1)
  s = 0
  for (let i = 24000; i < 48000 * 3.5; i++) s += wav[i] * wav[i]
  near(Math.sqrt(s / (48000 * 3.5 - 24000)), 0.125 / Math.SQRT2, 0.01, 'mono wav keeps the level')
  log('formats ok:', cases.map((c) => c[0]).join(', '))

  // ---- 5. Cancel removes the partial file; refusing to overwrite an original.
  r = await apiExport('cancel.mov', { format: 'mov', videoCodec: 'prores', proresProfile: '4444', width: 3840, height: 2160 })
  assert.ok(r.ok, r.error)
  for (let i = 0; i < 200; i++) {
    const st = await P(async () => (await window.creatorland.export.list()).jobs[0])
    if (st && st.framesDone >= 2) break
    await win.waitForTimeout(100)
  }
  await win.click('text=Queue')
  await win.click('[data-testid="export-cancel"]')
  job = await waitJob('cancel.mov')
  assert.equal(job.state, 'cancelled')
  await win.waitForTimeout(500)
  assert.ok(!fs.existsSync(path.join(OUT, 'cancel.mov')), 'partial output removed on cancel')
  await setSaveTarget(path.join(SP, 'frames.mp4'))
  r = await P(async () => {
    const p = window.__clExport.project()
    const outPath = await window.creatorland.export.chooseOutput('frames', 'mp4')
    return window.creatorland.export.start(p, { ...window.__clExport.defaults(0, 1000000), outputPath: outPath })
  })
  assert.ok(!r.ok && /overwrite/i.test(r.error), `refuses to overwrite an imported file: ${JSON.stringify(r)}`)
  const before = fs.statSync(path.join(SP, 'frames.mp4')).size
  assert.ok(before > 0)
  // Outputs that were never chosen in the save dialog are refused.
  r = await P(async ([o]) => window.creatorland.export.start(window.__clExport.project(), { ...window.__clExport.defaults(0, 1000000), outputPath: o }), [path.join(OUT, 'sneaky.mp4')])
  assert.ok(!r.ok, 'unchosen output path refused')
  log('cancel + overwrite protection ok')

  // ---- 6. History persists and is shown in the dialog.
  const hist = await P(async () => (await window.creatorland.export.list()).history.map((h) => `${h.name}:${h.state}`))
  assert.ok(hist.includes('movie.mp4:done') && hist.includes('cancel.mov:cancelled'), `history: ${hist}`)
  assert.ok((await win.locator('[data-testid="export-job"][data-state="done"]').count()) >= 10, 'history rows shown')
  await win.screenshot({ path: path.join(SP, 'export-queue.png') })
  await win.click('[role="tab"]:has-text("Export")')
  await win.screenshot({ path: path.join(SP, 'export-dialog.png') })
  console.log('screenshots in', SP)
  assert.deepEqual(errors, [], 'no renderer errors')
  log('ALL PASSED')
  await app.close()
})().catch((e) => { console.error('FAIL', e.stack || e.message); process.exit(1) })
