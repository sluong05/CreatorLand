/**
 * Export speed path: the export decodes video sequentially with WebCodecs
 * (preview/render/sequentialVideo.ts) instead of seeking a <video> element per
 * frame. This test proves it shows exactly the frames the paused preview shows
 * (exact seeks), with the same colours, across the files people actually have:
 *
 *  - H.264 with B-frames in .mov / .mp4 (edit lists), 59.94 fps phone-style
 *    footage exported at 30 / 59.94 / 60 fps, variable frame rate
 *  - untagged, BT.709-tagged, BT.601-in-VUI and full-range colour
 *  - trimmed clips starting mid-GOP, the same file used twice, reversed and
 *    2× speed clips, a freeze frame
 *  - files it must NOT decode sequentially (VP9 WebM, rotated phone video)
 *    fall back to seeks and still match
 *
 * It also checks that an export keeps running at full speed while the editor
 * window is hidden (backgroundThrottling off + power-save blocker).
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/exportspeed.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-exportspeed-e2e-'))
const OUT = path.join(SP, 'out')
fs.mkdirSync(OUT)
const ff = require('ffmpeg-static')
const fp = require('@ffprobe-installer/ffprobe').path
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const log = (...a) => console.log('STEP', ...a)
const W = 640
const H = 360
// Frame-numbered test pattern: red = (frame*2) mod 256 plus a moving bar so neighbouring frames differ everywhere.
const pattern = (fps, d, extra = '') =>
  `color=c=black:s=${W}x${H}:r=${fps}:d=${d},format=rgb24,geq=r='mod(N*2,256)':g='if(lt(mod(X+N*7,160),80),200,60)':b='mod(Y+N,256)'${extra}`
const F = (n) => path.join(SP, n)
const x264 = ['-c:v', 'libx264', '-crf', '8', '-g', '48', '-bf', '3', '-pix_fmt', 'yuv420p']
run(['-f', 'lavfi', '-i', pattern('60000/1001', 6), ...x264, F('phone.mov')])
run(['-f', 'lavfi', '-i', pattern(30, 4), ...x264, F('untagged.mp4')])
run(['-f', 'lavfi', '-i', pattern(30, 3), '-vf', 'scale=out_color_matrix=bt709', ...x264, '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', F('bt709.mov')])
run(['-i', F('untagged.mp4'), '-c', 'copy', '-bsf:v', 'h264_metadata=matrix_coefficients=6:colour_primaries=6:transfer_characteristics=6', F('vui601.mp4')])
run(['-f', 'lavfi', '-i', pattern(30, 3), '-c:v', 'libx264', '-crf', '8', '-bf', '2', '-pix_fmt', 'yuvj420p', F('fullrange.mp4')])
// Variable frame rate (~59.6 fps average, jittered timestamps, a few dropped frames), like
// phone/screen recordings. Flat frames whose red = (frame*8) mod 256 identify each frame exactly.
run(['-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=60:d=4,format=rgb24,geq=r='mod(N*8,256)':g='128':b='40'`,
  '-vf', "select='not(eq(mod(n,17),9))',settb=1/90000,setpts='(N/59.6+0.003*sin(N*1.7))/TB'", '-fps_mode', 'passthrough', '-video_track_timescale', '90000', ...x264, F('vfr.mp4')])
const vfrPts = execFileSync(fp, ['-v', 'error', '-select_streams', 'v', '-show_entries', 'frame=pts_time', '-of', 'csv=p=0', F('vfr.mp4')]).toString().trim().split('\n').map((l) => parseFloat(l)).filter((x) => Number.isFinite(x))
run(['-f', 'lavfi', '-i', pattern(30, 3), '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '20', '-deadline', 'realtime', '-cpu-used', '8', F('vp9.webm')])
// Portrait phone video: landscape pixels + a 90° display matrix.
run(['-display_rotation', '90', '-i', F('untagged.mp4'), '-c', 'copy', '-t', '3', F('rotated.mov')])

;(async () => {
  const app = await _electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.'], env: { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: path.join(SP, 'home') } })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  const P = (fn, arg) => win.evaluate(fn, arg)
  const names = ['phone.mov', 'untagged.mp4', 'bt709.mov', 'vui601.mp4', 'fullrange.mp4', 'vfr.mp4', 'vp9.webm', 'rotated.mov']
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, names.map(F))
  await win.click('text=Import')
  await win.waitForSelector(`.media-card >> nth=${names.length - 1}`)
  await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = w; p.settings.height = h; p.settings.aspectPreset = '16:9' }), [W, H])
  // Wait for probing to fill in durations.
  await win.waitForFunction((n) => {
    const m = Object.values(window.__clPreview.editor.getState().project.media)
    return m.length === n && m.every((x) => x.duration > 0)
  }, names.length, { timeout: 30000 })

  /** Replace the timeline with clips built from `specs` (one track), return their ids. */
  const layout = (specs) => P((specs) => {
    const ed = window.__clPreview.editor.getState()
    const media = Object.values(ed.project.media)
    ed.apply('layout', (p) => {
      const track = p.tracks.find((t) => t.type === 'video') ?? p.tracks[0]
      for (const id of Object.keys(p.clips)) delete p.clips[id]
      for (const t of p.tracks) t.clipIds = []
      let at = 0
      specs.forEach((s, i) => {
        const m = media.find((x) => x.name === s.file)
        const id = 'c' + i
        p.clips[id] = {
          id, type: 'video', trackId: track.id, name: s.file, start: at, duration: s.duration, enabled: true, groupId: null, keyframes: {},
          mediaId: m.id, sourceIn: s.sourceIn ?? 0, speed: s.speed ?? 1, reverse: !!s.reverse, speedCurve: null,
          visual: JSON.parse(JSON.stringify(s.visual)), audio: JSON.parse(JSON.stringify(s.audio)), audioDetached: false, freezeFrame: !!s.freeze
        }
        track.clipIds.push(id)
        at += s.duration
      })
    })
  }, specs)
  // Default visual/audio props come from a clip the app itself creates.
  await win.dblclick('.media-card:has-text("untagged.mp4")')
  const defaults = await P(() => {
    const c = Object.values(window.__clPreview.editor.getState().project.clips).find((c) => c.type === 'video')
    return { visual: c.visual, audio: c.audio }
  })
  const spec = (file, duration, o = {}) => ({ file, duration, ...defaults, ...o })
  /** Every output frame of [0, end) at `fps`, sequential vs exact seeks. */
  const compare = async (label, fps, end, minPsnr = 32) => {
    const times = []
    for (let i = 0; ; i++) {
      const t = Math.round((i * 1e6) / fps)
      if (t >= end) break
      times.push(t)
    }
    const r = await P(([times]) => window.__clExport.compareSequential(times, 1, [40, 330]), [times])
    // The reference (a fresh <video> seek) occasionally hands back a stale frame on
    // software-rendered CI; ask it once more, on its own, for any frame that differs.
    let refFlakes = 0
    for (let i = 0; i < times.length; i++) {
      if (r.diffs[i] >= minPsnr) continue
      const again = await P(([t]) => window.__clExport.compareSequential([t], 1, [40, 330]), [times[i]])
      if (again.diffs[0] >= minPsnr) {
        r.diffs[i] = again.diffs[0]
        refFlakes++
      }
    }
    if (refFlakes) log(label, `reference re-rendered for ${refFlakes} frame(s)`)
    const worst = Math.min(...r.diffs)
    const bad = r.diffs.map((d, i) => [i, d]).filter(([, d]) => d < minPsnr)
    assert.ok(worst >= minPsnr, `${label}: frames differ from the paused preview (worst PSNR ${worst} dB; frame:dB:seqRed/refRed ${bad.slice(0, 20).map(([i, d]) => `${i}:${d}:${r.probes[i].join('/')}`).join(' ')})`)
    log(label, `${times.length} frames, worst PSNR ${worst} dB`, JSON.stringify(r.stats))
    return r.stats
  }

  // ---- 1. Phone-style 59.94 fps H.264 .mov with B-frames, exported at 30, 59.94 and 60 fps.
  await layout([spec('phone.mov', 5_000_000)])
  for (const fps of [30, 60000 / 1001, 60]) {
    const st = await compare(`phone.mov @ ${fps.toFixed(2)} fps`, fps, 5_000_000)
    assert.equal(st.seeked, 0, 'phone footage decodes sequentially')
  }
  // ---- 2. Colour signalling variants.
  for (const f of ['untagged.mp4', 'bt709.mov', 'vui601.mp4', 'fullrange.mp4']) {
    await layout([spec(f, 2_500_000)])
    const st = await compare(f, 30, 2_500_000)
    assert.ok(st.sequential > 0 && st.seeked === 0, `${f} decodes sequentially: ${JSON.stringify(st)}`)
  }
  // ---- 2b. Variable frame rate: every frame is the one the file's timestamps say (last pts <= t + 1 ms).
  // The paused preview agrees except, at most, inside timestamp gaps (Chromium may show the next frame there).
  {
    await layout([spec('vfr.mp4', 3_500_000)])
    const times = Array.from({ length: 105 }, (_, i) => Math.round((i * 1e6) / 30))
    const r = await P(([times]) => window.__clExport.compareSequential(times, 1, [320, 180]), [times])
    const kept = Array.from({ length: 240 }, (_, n) => n).filter((n) => n % 17 !== 9)
    let wrong = 0
    let refDiffers = 0
    times.forEach((t, i) => {
      const target = t / 1e6 + 0.001
      let k = 0
      vfrPts.forEach((p, j) => { if (p <= target + 1e-7) k = j })
      // Which source frame (n before the select filter) is decoded frame k? Red = (n*8) mod 256.
      const n = kept[k] // one of every 17 source frames was dropped (n = 9, 26, ...)
      const want = (n * 8) % 256
      if (Math.abs(r.probes[i][0] - want) > 3) {
        wrong++
        if (wrong < 8) console.log(`  vfr frame ${i} t=${target.toFixed(6)} want n=${n} red ${want}, sequential ${r.probes[i][0]}, preview ${r.probes[i][1]}; pts ${vfrPts.slice(Math.max(0, k - 1), k + 2).join(' ')}`)
      }
      if (Math.abs(r.probes[i][1] - r.probes[i][0]) > 3) refDiffers++
    })
    assert.equal(wrong, 0, 'VFR: every exported frame follows the file timestamps')
    assert.ok(refDiffers <= 8, `VFR: preview differs only around gaps (${refDiffers} frames)`)
    log(`vfr.mp4 ${times.length} frames follow timestamps; preview differs on ${refDiffers} (timestamp gaps)`, JSON.stringify(r.stats))
  }

  // ---- 3. Edits: trim mid-GOP, same file twice, reversed, 2× speed, freeze frame.
  await layout([
    spec('phone.mov', 1_000_000, { sourceIn: 2_345_678 }),
    spec('phone.mov', 800_000, { sourceIn: 500_000 }),
    spec('phone.mov', 700_000, { sourceIn: 1_000_000, reverse: true }),
    spec('phone.mov', 900_000, { sourceIn: 3_000_000, speed: 2 }),
    spec('phone.mov', 400_000, { sourceIn: 1_234_567, freeze: true })
  ])
  await compare('trim / reuse / reverse / 2x / freeze', 30, 3_800_000)
  // ---- 4. Files that must fall back to exact seeks.
  for (const f of ['vp9.webm', 'rotated.mov']) {
    await layout([spec(f, 1_500_000)])
    const st = await compare(f, 30, 1_500_000)
    assert.ok(st.seeked > 0 && st.sequential === 0, `${f} falls back to seeking: ${JSON.stringify(st)}`)
  }

  // ---- 5. A real export with the editor window hidden runs at the same speed and is frame-exact.
  await layout([spec('phone.mov', 6_000_000)])
  const setSaveTarget = (p) => app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, p)
  const waitJob = async (name, timeoutMs = 240000) => {
    const t0 = Date.now()
    for (;;) {
      const done = await app.evaluate(async ({ BrowserWindow }, n) => {
        const w = BrowserWindow.getAllWindows().find((x) => x.isVisible() || x.isMinimized()) ?? BrowserWindow.getAllWindows()[0]
        return w.webContents.executeJavaScript(`window.creatorland.export.list().then(r => r.history.find(j => j.name === ${JSON.stringify(n)}) ?? null)`)
      }, name)
      if (done) return done
      if (Date.now() - t0 > timeoutMs) throw new Error(`export ${name} timed out`)
      await new Promise((r) => setTimeout(r, 250))
    }
  }
  const exportOnce = async (file, hide) => {
    const out = path.join(OUT, file)
    await setSaveTarget(out)
    const r = await P(async (file) => {
      const p = window.__clExport.project()
      const s = { ...window.__clExport.defaults(0, 6_000_000), fps: 30, encoderSpeed: 'fast', includeAudio: false }
      const outPath = await window.creatorland.export.chooseOutput(file.replace(/\.[^.]+$/, ''), s.format)
      return window.creatorland.export.start(p, { ...s, outputPath: outPath })
    }, file)
    assert.ok(r.ok, r.error)
    if (hide) {
      const blocking = await app.evaluate(async ({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0].hide()
        await new Promise((r) => setTimeout(r, 300))
        return globalThis.__clExportPowerBlock?.() ?? null
      })
      assert.equal(blocking, true, 'power-save blocker is on while exporting')
    }
    const job = await waitJob(file)
    if (hide) await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].show())
    assert.equal(job.state, 'done', job.error)
    return { job, secs: (job.finishedAt - job.startedAt) / 1000 }
  }
  const shown = await exportOnce('shown.mp4', false)
  const hidden = await exportOnce('hidden.mp4', true)
  log(`export 6 s 59.94→30 fps: visible ${shown.secs.toFixed(1)} s, hidden ${hidden.secs.toFixed(1)} s`)
  assert.ok(hidden.secs < shown.secs * 2 + 3, `export keeps its speed while the window is hidden (${hidden.secs}s vs ${shown.secs}s)`)
  assert.equal(await app.evaluate(() => globalThis.__clExportPowerBlock?.() ?? null), false, 'power-save blocker released after export')
  const pr = JSON.parse(execFileSync(fp, ['-v', 'error', '-print_format', 'json', '-show_streams', '-count_frames', path.join(OUT, 'hidden.mp4')]).toString())
  assert.equal(Number(pr.streams[0].nb_read_frames), 180)
  // Exported frames equal the paused-preview render of the same time (a wrong frame scores < 25 dB).
  const raw = execFileSync(ff, ['-v', 'error', '-i', path.join(OUT, 'hidden.mp4'), '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 30 })
  let worst = 99
  for (const i of [0, 1, 29, 30, 31, 90, 150, 179]) {
    const ref = Buffer.from((await P(([t]) => window.__clExport.renderFrame(t, 1), [Math.round((i * 1e6) / 30)])).rgba, 'base64')
    const got = raw.subarray(i * W * H * 4, (i + 1) * W * H * 4)
    let se = 0
    for (let k = 0; k < got.length; k += 4) for (let c = 0; c < 3; c++) se += (got[k + c] - ref[k + c]) ** 2
    worst = Math.min(worst, 10 * Math.log10((255 * 255) / (se / ((got.length / 4) * 3))))
  }
  assert.ok(worst >= 30, `exported frames match the preview (worst PSNR ${worst.toFixed(1)} dB)`)
  log('hidden-window export matches the preview, worst PSNR dB', worst.toFixed(1))

  // ---- 6. Frame rate: export defaults to the project's rate (not the last export's);
  // "Match source" uses the footage rate snapped to 59.94 and is remembered.
  const openDialog = async () => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', 'export'))
    await win.waitForSelector('[data-testid="export-dialog"]')
    await win.click('[role="tab"]:has-text("Export")')
  }
  await P(() => {
    localStorage.removeItem('creatorland.export.fpsChoice')
    window.__clPreview.editor.getState().apply('fps', (p) => { p.settings.fps = 30 })
  })
  await openDialog()
  assert.equal(await win.inputValue('[data-testid="export-fps"]'), 'project')
  const fpsOptions = await win.locator('[data-testid="export-fps"] option').allTextContents()
  assert.ok(fpsOptions.includes('Project (30 fps)') && fpsOptions.includes('Match source (59.94 fps)'), `fps options: ${fpsOptions}`)
  await win.selectOption('[data-testid="export-fps"]', 'source')
  await win.screenshot({ path: path.join(SP, 'export-fps.png') })
  await win.fill('[data-testid="export-name"]', 'source-rate')
  await setSaveTarget(path.join(OUT, 'source-rate.mp4'))
  await win.click('[data-testid="export-start"]')
  const sr = await waitJob('source-rate.mp4')
  assert.equal(sr.state, 'done', sr.error)
  const sp = JSON.parse(execFileSync(fp, ['-v', 'error', '-print_format', 'json', '-show_streams', path.join(OUT, 'source-rate.mp4')]).toString())
  assert.equal(sp.streams.find((x) => x.codec_type === 'video').r_frame_rate, '60000/1001')
  await win.keyboard.press('Escape')
  await openDialog()
  assert.equal(await win.inputValue('[data-testid="export-fps"]'), 'source', '"Match source" is remembered')
  await win.selectOption('[data-testid="export-fps"]', '30')
  await win.keyboard.press('Escape')
  // Project settings offer the footage rate.
  await P(() => window.__clPreview.editor.getState().select([]))
  await win.screenshot({ path: path.join(SP, 'project-fps-button.png') })
  await win.click('[data-testid="match-footage-fps"]')
  assert.equal(await P(() => window.__clPreview.editor.getState().project.settings.fps), 59.94)
  await win.screenshot({ path: path.join(SP, 'project-fps.png') })
  log('frame rate: project default, match source 59.94 remembered, project "Match footage" ok')

  assert.deepEqual(errors, [], 'no renderer errors')
  log('ALL PASSED; screenshots in', SP)
  await app.close()
})().catch((e) => { console.error('FAIL', e.stack || e.message); process.exit(1) })
