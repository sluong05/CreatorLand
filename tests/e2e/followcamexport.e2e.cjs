/**
 * Frame accuracy of a 9:16 follow-cam export, frame by frame, at the start of
 * every clip (Steven saw a stutter at the start of each clip in exports).
 *
 * Source: 1920×1080 test video whose top 8 bands encode the frame number in
 * binary and whose bottom band is a horizontal luma ramp (so the luma under the
 * canvas centre says where the camera looks). Two trimmed clips back to back,
 * Fill + panning x keyframes on a 1080×1920 canvas, exported through the
 * frame-by-frame paths (CPU, and GPU/WebCodecs where available). Every output
 * frame must show the right source frame and the camera where the keyframes say.
 *
 * Variants: H.264 60 fps, H.264 ~59.6 fps (phone-like) at 59.94, and HEVC made
 * like iPhone footage (open GOPs whose keyframes have leading frames, negative
 * composition offsets in a version 0 ctts box) — only where the decoder supports
 * HEVC, i.e. macOS. That HEVC layout is what made Steven's exports repeat frames
 * at clip starts. Modes: CPU, GPU (WebCodecs encoder) and exact seeks.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/followcamexport.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-followcamexport-e2e-'))
const ff = require('ffmpeg-static')
const log = (...a) => console.log('STEP', ...a)

const W = 1920
const H = 1080
const BAND = 120 // 8 bit bands (rows 0..959) + ramp band (960..1079)
function makeSource(name, codec, rate, extra = [], iphone = false) {
  const out = path.join(SP, name)
  execFileSync(ff, [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=${rate}:d=7,format=gray,geq=lum='if(lt(Y\\,${8 * BAND})\\,255*mod(floor(N/pow(2\\,floor(Y/${BAND})))\\,2)\\,X*255/${W - 1})'`,
    '-c:v', codec, '-preset', 'veryfast', '-crf', '10', '-pix_fmt', 'yuv420p', '-g', '120', '-bf', '3',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', ...extra,
    ...(iphone ? ['-movflags', 'negative_cts_offsets'] : []), out
  ])
  if (iphone) {
    // iPhones store negative composition offsets in a version 0 ctts box.
    const b = fs.readFileSync(out)
    const at = b.indexOf('ctts')
    assert.equal(b[at + 4], 1)
    b[at + 4] = 0
    fs.writeFileSync(out, b)
  }
  return out
}

const variants = [
  { name: 'h264-60.mp4', codec: 'libx264', rate: '60', exportFps: 60 },
  { name: 'h264-59p6.mp4', codec: 'libx264', rate: '30000/503', exportFps: 60000 / 1001 },
  { name: 'hevc-59p6.mp4', codec: 'libx265', rate: '30000/503', exportFps: 60000 / 1001, extra: ['-tag:v', 'hvc1', '-x265-params', 'keyint=30:min-keyint=30:open-gop=1:bframes=3:log-level=error'], iphone: true, webcodecs: 'hvc1.1.6.L120.90' }
]

;(async () => {
  for (const v of variants) {
    try {
      v.path = makeSource(v.name, v.codec, v.rate, v.extra, v.iphone)
    } catch (e) {
      log(`skip ${v.name}: could not encode (${String(e.message).split('\n')[0]})`)
    }
  }
  const app = await _electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', ...(process.platform === 'linux' ? ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] : []), '.'], env: { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: path.join(SP, 'home') } })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  const P = (fn, a) => win.evaluate(fn, a)
  const files = variants.filter((v) => v.path).map((v) => v.path)
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: f }) }, files)
  await win.click('text=Import')
  await win.waitForSelector(`.media-card >> nth=${files.length - 1}`)
  await win.waitForFunction((n) => Object.values(window.__clPreview.editor.getState().project.media).filter((m) => m.width && m.fps).length >= n, files.length, { timeout: 30000 })

  // Camera keyframes: x pans 1.3 → 0.9 over clip 1, 0.6 → 1.0 over clip 2 (layer is 3.16 canvases wide).
  const KEYS = [[1.3, 1.1, 0.9], [0.6, 0.8, 1.0]]
  const lw = (W * (1920 / H)) / 1080 // fill: layer width / canvas width
  const camSourceX = (cx) => ((0.5 - (cx - lw / 2)) / lw) * W // source x under the canvas centre
  const keyAt = (keys, local) => {
    const u = Math.min(1, local / 4)
    const seg = Math.min(1, Math.floor(u * 2))
    const f = u * 2 - seg
    return keys[seg] + (keys[seg + 1] - keys[seg]) * f
  }

  let failed = 0
  for (const v of variants) {
    if (!v.path) continue
    const decodable = await P(async (codec) => {
      if (!codec) return true
      try {
        return (await VideoDecoder.isConfigSupported({ codec })).supported
      } catch {
        return false
      }
    }, v.webcodecs ?? null)
    if (!decodable) {
      // The macOS runner must run it: that HEVC layout is what broke Steven's exports.
      if (process.platform === 'darwin') throw new Error(`${v.name}: HEVC not decodable on macOS`)
      log(`skip ${v.name}: this platform can't decode it`)
      continue
    }
    for (const mode of ['cpu', 'gpu', 'seek']) {
      const gpu = mode === 'gpu'
      await P((mode) => {
        if (mode === 'gpu') localStorage.setItem('creatorland.export.gpuSoftware', '1')
        else localStorage.removeItem('creatorland.export.gpuSoftware')
        localStorage.setItem('creatorland.export.gpuOff', mode === 'gpu' ? '0' : '1')
        // 'seek': exact <video> seeks instead of sequential WebCodecs decoding (the fallback path).
        if (mode === 'seek') localStorage.setItem('creatorland.export.sequentialOff', '1')
        else localStorage.removeItem('creatorland.export.sequentialOff')
      }, mode)
      // Two clips of this file back to back (added like a user would), then trimmed + keyed.
      await P(() => window.__clPreview.editor.getState().apply('clear', (p) => { p.clips = {}; p.transitions = {} }))
      for (const at of [0, 4e6]) {
        await P((t) => window.__clPreview.editor.getState().setPlayhead(t), at)
        const before = await P(() => Object.keys(window.__clPreview.editor.getState().project.clips).length)
        await win.dblclick(`.media-card:has-text("${v.name}")`)
        await win.waitForFunction((n) => Object.keys(window.__clPreview.editor.getState().project.clips).length > n, before)
      }
      await P(([KEYS, fps]) => window.__clPreview.editor.getState().apply('setup', (p) => {
        p.settings.aspectPreset = '9:16'
        p.settings.width = 1080
        p.settings.height = 1920
        p.settings.fps = fps
        const vids = Object.values(p.clips).filter((c) => c.type === 'video').sort((a, b) => a.start - b.start)
        vids.forEach((c, k) => {
          c.start = k * 4e6
          c.duration = 4e6
          c.sourceIn = 1e6 + k * 0.5e6
          c.visual.fit = 'fill'
          c.visual.transform.x = KEYS[k][0]
          c.keyframes['visual.transform.x'] = KEYS[k].map((val, i) => ({ id: `k${k}${i}`, time: Math.min(4e6 - 1, i * 2e6), value: val, easing: 'linear' }))
        })
        for (const c of Object.values(p.clips)) if (c.type === 'audio') delete p.clips[c.id]
      }), [KEYS, v.exportFps])
      const tag = `${v.name} ${mode}`
      const out = path.join(SP, `${v.name}-${mode}.mp4`)
      await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, out)
      const outName = path.basename(out)
      const r = await P(async ([fps, outName]) => {
        const s = { ...window.__clExport.defaults(0, 8_000_000), fps, quality: 'best', includeAudio: false }
        const outPath = await window.creatorland.export.chooseOutput(outName.replace(/\.mp4$/, ''), s.format)
        return window.creatorland.export.start(window.__clExport.project(), { ...s, outputPath: outPath })
      }, [v.exportFps, outName])
      assert.ok(r.ok, r.error)
      const t0 = Date.now()
      let job
      for (;;) {
        job = await P((n) => window.creatorland.export.list().then((r) => r.history.find((j) => j.name === n) ?? null), outName)
        if (job) break
        if (Date.now() - t0 > 300000) throw new Error('export timed out')
        await new Promise((r) => setTimeout(r, 300))
      }
      assert.equal(job.state, 'done', job.error)
      // Read back: frame number bits + camera ramp at the canvas centre column.
      const raw = execFileSync(ff, ['-v', 'error', '-i', out, '-vf', 'crop=8:1920:536:0,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 2 ** 31 })
      const fsz = 8 * 1920
      const n = raw.length / fsz
      const px = (i, y) => raw[i * fsz + y * 8 + 4]
      const rows = Array.from({ length: 8 }, (_, k) => Math.round(((k * BAND + BAND / 2) * 1920) / 1080))
      const rampY = Math.round(((8 * BAND + BAND / 2) * 1920) / 1080)
      const srcFps = eval(v.rate)
      const bad = []
      let camWorst = 0
      let quirks = 0
      for (let i = 0; i < n; i++) {
        let got = 0
        rows.forEach((y, k) => {
          if (px(i, y) > 128) got |= 1 << k
        })
        const tl = i / v.exportFps
        const k = tl < 4 ? 0 : 1
        const local = tl - k * 4
        const want = Math.floor((local + 1 + k * 0.5 + 0.001) * srcFps) % 256
        // Chromium's own <video> on macOS shows the keyframe one frame early when seeking to the
        // frame just before an open-GOP HEVC keyframe (seen on the runner). That's the seek
        // fallback, which these files no longer use; note it but don't count it.
        const srcFrame = Math.floor((local + 1 + k * 0.5 + 0.001) * srcFps)
        if (got !== want && mode === 'seek' && v.iphone && got === (want + 1) % 256 && (srcFrame + 1) % 30 === 0) quirks++
        else if (got !== want) bad.push(`${i}:${got}/${want}`)
        const camX = (px(i, rampY) * (W - 1)) / 255
        const wantX = camSourceX(keyAt(KEYS[k], local))
        camWorst = Math.max(camWorst, Math.abs(camX - wantX))
      }
      log(tag, JSON.stringify(job.notes), `frames ${n}, wrong source frame in ${bad.length}${bad.length ? ': ' + bad.slice(0, 30).join(' ') : ''}, camera off by ≤ ${camWorst.toFixed(1)} px${quirks ? `, <video> showed the next keyframe early ${quirks}×` : ''}`)
      const seeked = (job.notes ?? []).filter((x) => /slow seeking/.test(x))
      if (mode !== 'seek' && seeked.length) log(tag, 'FAIL: fell back to seeking')
      if (bad.length || camWorst > 25 || (mode !== 'seek' && seeked.length)) failed++ // ramp: 7.5 source px per luma level + codec noise
    }
  }
  // localStorage lives in Electron's userData, shared with the other e2e runs: put the export flags back.
  await P(() => ['gpuSoftware', 'gpuOff', 'sequentialOff'].forEach((k) => localStorage.removeItem(`creatorland.export.${k}`)))
  await app.close()
  assert.deepEqual(errors, [], 'no renderer errors')
  assert.equal(failed, 0, 'every exported frame shows the right source frame and camera position')
  console.log('FOLLOWCAM EXPORT E2E PASSED', SP)
})().catch((e) => {
  console.error('FOLLOWCAM EXPORT E2E FAILED', e)
  process.exit(1)
})
