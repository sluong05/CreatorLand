/**
 * End-to-end test of the render cache (stream 3f) in the built app:
 *  - PF-006: heavy sections (stacked effects) are marked on the ruler's render
 *    bar; "Render preview" renders them in a hidden worker window with the
 *    export renderer; the bar turns to "rendered"; the paused preview shows the
 *    cached file frame-accurately (pixel = exact render at that time) and
 *    playback draws from it; an edit inside a section turns it back to
 *    "needs render" (live drawing) while untouched sections stay rendered;
 *    undo finds the old render again (content-addressed); Settings › Storage
 *    lists and clears it.
 *  - KB-047: "Pre-process" on a compound clip renders its span.
 *  - EX-029: exporting the same timeline twice reuses the app-rendered
 *    transition windows from the cache; both files decode to identical frames
 *    (framemd5), the second export is timed.
 *  - PF-018: a scripted session (SOAK_SECONDS, default 60) of playing, scrubbing
 *    and editing (effects, opacity, scale, undo / redo) across 50 clips; renderer
 *    RSS, JS heap after GC, GPU process memory and live WebGL objects sampled;
 *    no growth beyond warm-up limits.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/rendercache.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-rendercache-e2e-'))
const HOME = path.join(SP, 'home')
const OUT = path.join(SP, 'out')
fs.mkdirSync(OUT)
const ff = require('ffmpeg-static')
const W = 640
const H = 360
const FPS = 30
const SOAK_SECONDS = Number(process.env.SOAK_SECONDS || 60)
const tag = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709']
// Every frame a different flat colour: a wrong frame is obvious from one pixel.
execFileSync(ff, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=${FPS}:d=6,geq=r='mod(N*7,256)':g='mod(N*13+60,256)':b='mod(N*29+20,256)'`, '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', ...tag, '-c:v', 'libx264', '-g', '15', path.join(SP, 'a.mp4')])
execFileSync(ff, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=${W}x${H}:r=${FPS}:d=4`, '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', ...tag, '-c:v', 'libx264', path.join(SP, 'b.mp4')])

const log = (...a) => console.log('STEP', ...a)
const S = (s) => Math.round(s * 1e6)
const frameT = (i) => Math.round((i * 1e6) / FPS)

;(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--js-flags=--expose-gc', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', `--user-data-dir=${path.join(SP, 'userdata')}`, '.'],
    env: { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: HOME, XDG_CONFIG_HOME: path.join(SP, 'xdg') }
  })
  const win = await app.firstWindow()
  // Why a stored render was refused (the export error itself doesn't say).
  app.process().stderr.on('data', (d) => String(d).split('\n').filter((l) => l.includes('[export]')).forEach((l) => console.log('[main]', os.cpus()[0].model, l)))
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => {
    if (m.type() === 'error') errors.push('console: ' + m.text())
  })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  await win.click('button[data-testid="home-new-project"]')
  await win.waitForSelector('.toolbar')
  const P = (fn, arg) => win.evaluate(fn, arg)
  const send = (cmd) => app.evaluate(({ BrowserWindow }, cmd) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', cmd), cmd)
  const waitFor = async (fn, what, ms = 60000) => {
    const t0 = Date.now()
    for (;;) {
      const v = await fn()
      if (v) return v
      if (Date.now() - t0 > ms) throw new Error(`timed out: ${what}`)
      await win.waitForTimeout(150)
    }
  }
  const rc = () => P(() => window.__clRenderCache.state())
  const states = async () => (await rc()).segments.map((s) => s.state)
  const renderDone = async (what) => waitFor(async () => {
    const s = await rc()
    if (!s.job) {
      const st = await P(() => window.__clRenderCache.status())
      if (st.job && st.job.state === 'failed') throw new Error(`render failed: ${st.job.error}`)
    }
    return !s.job && s.segments.every((x) => x.state === 'cached')
  }, what, 300000)
  const scanned = () => P(() => window.__clRenderCache.ensureScanned())
  const setPlayhead = (t) => P((t) => window.__clPreview.editor.getState().setPlayhead(t), t)
  await P(([w, h, fps]) => window.__clPreview.editor.getState().apply('size', (p) => Object.assign(p.settings, { width: w, height: h, fps })), [W, H, FPS])
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [path.join(SP, 'a.mp4'), path.join(SP, 'b.mp4')])
  await win.click('text=Import')
  await win.waitForFunction(() => document.querySelectorAll('.media-card').length === 2)
  await setPlayhead(0)
  await win.dblclick('.media-card:has-text("a.mp4")')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).length === 1)
  const clipA = await P(() => Object.keys(window.__clPreview.editor.getState().project.clips)[0])
  // Two stacked effects (deterministic ones: flat colours stay flat) make the clip "heavy".
  await P((id) => window.__clPreview.editor.getState().apply('Effects', (p) => {
    p.clips[id].visual.effects = [
      { id: 'fx1', type: 'invert', enabled: true, params: { amount: 1 } },
      { id: 'fx2', type: 'gaussian-blur', enabled: true, params: { radius: 0.01 } }
    ]
  }), clipA)
  await P(() => window.__clPreview.editor.getState().select([]))

  // ---- PF-006: heavy sections are marked
  await scanned()
  await waitFor(async () => (await states()).join() === 'heavy,heavy,heavy', 'three heavy segments')
  await win.waitForSelector('[data-testid="render-bar"] [data-state="heavy"]')
  log('heavy sections marked', JSON.stringify((await rc()).costs))

  // ---- PF-006: Render preview (⌥⌘R / menu command) renders them in the background
  const t0 = Date.now()
  await send('renderPreview')
  await waitFor(async () => (await rc()).job, 'render job started', 10000).catch(() => null)
  await renderDone('all segments rendered')
  const renderSecs = (Date.now() - t0) / 1000
  await win.waitForSelector('[data-testid="render-bar"] [data-state="cached"]')
  let status = await P(() => window.__clRenderCache.status())
  assert.equal(status.preview.files, 3, 'three cached segment files')
  log(`rendered 180 frames in ${renderSecs.toFixed(1)} s (${(180 / renderSecs).toFixed(1)} fps), ${(status.preview.bytes / 1024).toFixed(0)} KB`)

  // ---- PF-006: the paused preview shows the cached file, frame-accurately
  const canvasPx = () => P(() => {
    const c = document.querySelector('[data-testid="preview-canvas"]')
    return Array.from(c.getContext('2d').getImageData(Math.floor(c.width / 2), Math.floor(c.height / 2), 1, 1).data)
  })
  const dbg = () => P(() => window.__clPreview.debug())
  for (const i of [5, 59, 60, 61, 133, 179]) {
    const t = frameT(i) + 10_000
    const before = (await dbg()).cacheFrames
    await setPlayhead(t)
    await waitFor(async () => { const d = await dbg(); return d.cacheFrames > before && d.lastCached }, `cached frame drawn at frame ${i}`, 15000)
    // Let the exact seek land (the preview draws live until it has).
    await win.waitForTimeout(150)
    const want = await P(([t, x, y]) => window.__clPreview.pixelAt(t, x, y), [t, W / 2, H / 2])
    const next = await P(([t, x, y]) => window.__clPreview.pixelAt(t, x, y), [frameT(i + 1) + 10_000, W / 2, H / 2])
    let got
    await waitFor(async () => {
      got = await canvasPx()
      return [0, 1, 2].every((c) => Math.abs(got[c] - want[c]) <= 8)
    }, `frame ${i}: cached ${got} vs exact ${want}`, 8000)
    const d = await dbg()
    const segIdx = Math.floor(i / 60)
    const s = await rc()
    assert.equal(d.lastCached.key, s.keys[segIdx], `frame ${i} drawn from its segment's file`)
    assert.ok([0, 1, 2].some((c) => Math.abs(next[c] - got[c]) > 12) || i === 179, `frame ${i} distinguishable from the next`)
  }
  log('paused preview from the cache = exact render (6 frames, incl. segment boundaries)')

  // ---- PF-006: playback draws from the cache, in step with the clock; A/B against live compositing
  const playFor = async (ms) => {
    await setPlayhead(0)
    await win.waitForTimeout(300)
    await P(() => {
      window.__rafN = 0
      window.__rafOn = true
      const tick = () => { if (window.__rafOn) { window.__rafN++; requestAnimationFrame(tick) } }
      requestAnimationFrame(tick)
    })
    const before = await dbg()
    await send('playPause')
    const samples = []
    const t0 = Date.now()
    while (Date.now() - t0 < ms) {
      await win.waitForTimeout(250)
      samples.push(await P(() => ({ d: window.__clPreview.debug(), keys: window.__clRenderCache.state().keys })))
    }
    await send('playPause')
    const raf = await P(() => { window.__rafOn = false; return window.__rafN })
    const last = samples[samples.length - 1].d
    const clockSecs = (last.time - (samples[0].d.time ?? 0)) / 1e6
    return { samples, raf, fps: raf / (ms / 1000), cached: last.cacheFrames - before.cacheFrames, clockSecs }
  }
  await P(() => window.__clRenderCache.setEnabled(false))
  const live = await playFor(2500)
  await P(() => window.__clRenderCache.setEnabled(true))
  const cachedRun = await playFor(2500)
  const offsets = cachedRun.samples
    .filter((s) => s.d.lastCached && s.d.time != null)
    .map((s) => {
      const seg = s.keys.indexOf(s.d.lastCached.key)
      return (seg * 2 + s.d.lastCached.mediaTime - s.d.time / 1e6) * FPS
    })
  console.log(`live compositing: ${live.fps.toFixed(1)} drawn fps, ${live.cached} cached frames; render cache: ${cachedRun.fps.toFixed(1)} drawn fps, ${cachedRun.cached} cached frames`)
  console.log('cached frame offsets vs clock (frames):', offsets.map((o) => o.toFixed(1)).join(' '))
  assert.equal(live.cached, 0, 'cache off: nothing drawn from it')
  // (rAF frames also count the second before playback starts, when nothing is drawn.)
  assert.ok(cachedRun.cached >= Math.max(8, cachedRun.raf * 0.4), `playback drew from the cache (${cachedRun.cached} of ${cachedRun.raf} frames)`)
  assert.ok(cachedRun.fps >= live.fps, 'playing from the cache is at least as smooth as live compositing')
  // Under heavy CPU load the presented frame lags the audio clock a little, but it must not drift away.
  const steady = offsets.slice(2)
  assert.ok(steady.length >= 3 && steady.every((o) => Math.abs(o) <= 24), 'cached frames follow the playback clock')
  log(`playback from the cache: ${cachedRun.cached} frames; ${cachedRun.fps.toFixed(1)} vs ${live.fps.toFixed(1)} fps live`)

  // ---- PF-006: an edit invalidates only the sections it touches; undo finds the render again
  await setPlayhead(S(0.2))
  await win.click('.library__tab:has-text("Text")')
  await win.click('.preset-card:has-text("Title")')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'text'))
  await P(() => window.__clPreview.editor.getState().apply('title', (p) => {
    for (const c of Object.values(p.clips)) if (c.type === 'text') Object.assign(c, { start: 200000, duration: 800000 })
  }))
  await scanned()
  await waitFor(async () => (await states()).join() === 'heavy,cached,cached', 'only the first section needs rendering')
  await win.waitForSelector('[data-testid="render-bar"] [data-state="heavy"]')
  const live0 = (await dbg()).cacheFrames
  await setPlayhead(S(0.5))
  await win.waitForTimeout(400)
  assert.equal((await dbg()).cacheFrames, live0, 'edited section draws live')
  // Undo twice (move + add title): the old render is valid again.
  await P(() => document.activeElement && document.activeElement.blur())
  await P(() => { window.__clPreview.editor.getState().undo(); window.__clPreview.editor.getState().undo() })
  await scanned()
  await waitFor(async () => (await states()).join() === 'cached,cached,cached', 'undo brings the render back')
  log('edit → needs render (live); undo → rendered again')

  // ---- KB-047: Pre-process a compound clip
  await P((id) => window.__clPreview.editor.getState().select([id]), clipA)
  await win.keyboard.press('Alt+G')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'compound'))
  await scanned()
  await waitFor(async () => (await states()).every((s) => s === 'heavy'), 'compound is a new picture source (needs render)')
  const comp = await P(() => Object.values(window.__clPreview.editor.getState().project.clips).find((c) => c.type === 'compound').id)
  await win.click(`.clip[data-clip-id="${comp}"]`, { button: "right" })
  await win.click('[data-testid="clip-menu-preprocess"]')
  await renderDone('compound pre-processed')
  log('compound clip pre-processed')

  // ---- Settings › Storage lists the render cache and clears it
  await P(() => window.dispatchEvent(new Event('creatorland:settings-dialog')))
  await win.waitForSelector('[data-testid="settings-dialog"]')
  await win.click('[data-testid="settings-tab-storage"]')
  await waitFor(async () => Number(await win.getAttribute('[data-testid="cache-size-render"]', 'data-bytes')) > 0, 'render cache size shown')
  await win.click('[data-testid="cache-clear-render"]')
  await waitFor(async () => Number(await win.getAttribute('[data-testid="cache-size-render"]', 'data-bytes')) === 0, 'render cache cleared')
  // (The clear button disables itself, so focus has left the dialog: close with its button.)
  await win.click('[aria-label="Close settings"]')
  await win.waitForSelector('[data-testid="settings-dialog"]', { state: 'detached' })
  await waitFor(async () => (await states()).every((s) => s === 'heavy'), 'cleared → needs render again')
  status = await P(() => window.__clRenderCache.status())
  assert.equal(status.preview.files, 0)
  log('Settings › Storage shows and clears the render cache')

  // ---- EX-029: export twice; app-rendered transition windows are reused bit-exactly
  await P(() => window.__clPreview.editor.getState().select(Object.keys(window.__clPreview.editor.getState().project.clips)))
  await win.keyboard.press('Alt+Shift+G')
  await win.waitForFunction(() => !Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'compound'))
  await setPlayhead(S(6))
  await win.click('.library__tab:has-text("Media")')
  await win.dblclick('.media-card:has-text("b.mp4")')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).length === 2)
  await P(() => window.__clPreview.editor.getState().apply('cuts', (p) => {
    const [a, b] = Object.values(p.clips).sort((x, y) => x.start - y.start)
    a.visual.effects = []
    a.duration = 3000000
    b.start = 3000000
    b.duration = 3000000
    p.transitions.trx1 = { id: 'trx1', type: 'crossfade', trackId: a.trackId, fromClipId: a.id, toClipId: b.id, duration: 600000 }
  }))
  const mockSave = (file) => app.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }) }, file)
  const exportOnce = async (file) => {
    await mockSave(path.join(OUT, file))
    const t0 = Date.now()
    const r = await P(async (file) => {
      const p = window.__clExport.project()
      const s = { ...window.__clExport.defaults(0, 6000000) }
      const outPath = await window.creatorland.export.chooseOutput(file.replace(/\.[^.]+$/, ''), s.format)
      return window.creatorland.export.start(p, { ...s, outputPath: outPath })
    }, file)
    assert.ok(r.ok, r.error)
    const job = await waitFor(() => P(async (f) => (await window.creatorland.export.list()).history.find((j) => j.outputPath === f), path.join(OUT, file)).catch(() => null), `export ${file}`, 240000).catch(async (e) => {
      console.error('export state:', JSON.stringify(await P(() => window.creatorland.export.list()).catch(() => null)).slice(0, 3000))
      throw e
    })
    assert.equal(job.state, 'done', `${file}: ${job.error}`)
    return { job, secs: (Date.now() - t0) / 1000, out: path.join(OUT, file) }
  }
  const e1 = await exportOnce('first.mp4')
  const e2 = await exportOnce('second.mp4')
  const notes = (j) => (j.notes || []).join(' ')
  console.log('export 1:', e1.secs.toFixed(1), 's —', notes(e1.job))
  console.log('export 2:', e2.secs.toFixed(1), 's —', notes(e2.job))
  assert.match(notes(e1.job), /rendered by the app/, 'first export rendered the transition window itself')
  assert.match(notes(e2.job), /reused from the render cache/, 'second export reused the window')
  const md5 = (f) => execFileSync(ff, ['-v', 'error', '-i', f, '-map', '0:v', '-f', 'framemd5', '-']).toString().split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(',').pop().trim())
  const m1 = md5(e1.out)
  const m2 = md5(e2.out)
  assert.equal(m1.length, 180)
  assert.deepEqual(m2, m1, 'both exports decode to identical frames')
  status = await P(() => window.__clRenderCache.status())
  assert.ok(status.export.files >= 1, 'export window kept in the render cache')
  log(`export reuse: identical frames; ${e1.secs.toFixed(1)} s → ${e2.secs.toFixed(1)} s`)
  // Heavier: stacked effects on the first clip → its whole span is app-rendered; measure the reuse speed-up.
  await P(() => window.__clPreview.editor.getState().apply('fx', (p) => {
    const [a] = Object.values(p.clips).sort((x, y) => x.start - y.start)
    a.visual.effects = [
      { id: 'xfx1', type: 'invert', enabled: true, params: { amount: 1 } },
      { id: 'xfx2', type: 'gaussian-blur', enabled: true, params: { radius: 0.01 } }
    ]
  }))
  const e3 = await exportOnce('third.mp4')
  const e4 = await exportOnce('fourth.mp4')
  console.log('export 3:', e3.secs.toFixed(1), 's —', notes(e3.job))
  console.log('export 4:', e4.secs.toFixed(1), 's —', notes(e4.job))
  assert.match(notes(e4.job), /reused from the render cache/, 'effects window reused')
  assert.deepEqual(md5(e4.out), md5(e3.out), 'effects export: identical frames')
  assert.notDeepEqual(md5(e3.out), m1, 'the effects changed the picture (new key, not a stale reuse)')
  log(`export reuse with effects: identical frames; ${e3.secs.toFixed(1)} s → ${e4.secs.toFixed(1)} s (${(e3.secs / e4.secs).toFixed(1)}×)`)

  // ---- PF-018: long-session soak (play + scrub across 50 clips), renderer memory
  await P(() => window.__clPreview.editor.getState().apply('fifty', (p) => {
    for (const id of Object.keys(p.transitions)) delete p.transitions[id]
    const [a, b] = Object.values(p.clips).sort((x, y) => x.start - y.start)
    const track = a.trackId
    for (const id of Object.keys(p.clips)) if (id !== a.id && id !== b.id) delete p.clips[id]
    let t = 0
    for (let i = 0; i < 50; i++) {
      const src = i % 2 ? b : a
      const id = i < 2 ? src.id : `soak${i}`
      p.clips[id] = { ...JSON.parse(JSON.stringify(src)), id, trackId: track, start: t, duration: 500000, sourceIn: (i * 97000) % 2500000 }
      t += 500000
    }
  }))
  // Count live WebGL textures / framebuffers / buffers (GPU memory the app owns) from here on.
  await P(() => {
    const live = (window.__glLive = { tex: new Set(), fb: new Set(), buf: new Set(), texBytes: new Map(), made: 0, uploads: 0 })
    for (const C of [WebGLRenderingContext, WebGL2RenderingContext]) {
      const pr = C.prototype
      const wrap = (make, del, set) => {
        const m = pr[make]
        const d = pr[del]
        pr[make] = function (...a) { const o = m.apply(this, a); if (o) { set.add(o); live.made++ } return o }
        pr[del] = function (o) { set.delete(o); live.texBytes.delete(o); return d.call(this, o) }
      }
      wrap('createTexture', 'deleteTexture', live.tex)
      wrap('createFramebuffer', 'deleteFramebuffer', live.fb)
      wrap('createBuffer', 'deleteBuffer', live.buf)
      // Approximate texture bytes: last level-0 upload size × 4 bytes per pixel.
      const bound = new WeakMap()
      const bind = pr.bindTexture
      pr.bindTexture = function (target, t) { bound.set(this, t); return bind.call(this, target, t) }
      const up = pr.texImage2D
      pr.texImage2D = function (...a) {
        const t = bound.get(this)
        live.uploads++
        if (t && a[1] === 0) {
          const src = a.length >= 9 ? { width: a[3], height: a[4] } : a[5]
          const w = src && (src.videoWidth || src.displayWidth || src.width)
          const h = src && (src.videoHeight || src.displayHeight || src.height)
          if (w && h) live.texBytes.set(t, w * h * 4)
        }
        return up.apply(this, a)
      }
    }
  })
  const mem = async () => {
    const m = await app.evaluate(({ app, BrowserWindow }) => {
      const pid = BrowserWindow.getAllWindows()[0].webContents.getOSProcessId()
      const all = app.getAppMetrics()
      const metric = all.find((x) => x.pid === pid)
      const gpu = all.filter((x) => x.type === 'GPU').reduce((n, x) => n + x.memory.workingSetSize, 0)
      return { rss: metric ? metric.memory.workingSetSize : 0, gpu }
    })
    // Heap after a full GC: what is really retained, not garbage waiting for collection.
    const r = await P(() => {
      if (window.gc) window.gc()
      const l = window.__glLive
      let bytes = 0
      for (const t of l.tex) bytes += l.texBytes.get(t) || 0
      return { heap: performance.memory ? performance.memory.usedJSHeapSize : 0, made: l.made, uploads: l.uploads, tex: l.tex.size, fb: l.fb.size, buf: l.buf.size, texMB: bytes / 1048576, images: window.__clPreview.debug().imageCache }
    })
    const d = await dbg()
    return { rssMB: m.rss / 1024, gpuMB: m.gpu / 1024, heapMB: r.heap / 1048576, made: r.made, uploads: r.uploads, videos: d.videoElements, tex: r.tex, fb: r.fb, buf: r.buf, texMB: r.texMB, images: r.images }
  }
  const editor = (fn, arg) => P(fn, arg)
  let editN = 0
  // One minute of a user's session, scripted: play, scrub, edit (effects, opacity, scale, slip), undo / redo.
  const cycle = async () => {
    await setPlayhead(0)
    await send('playPause')
    await win.waitForTimeout(3000)
    await send('playPause')
    for (let k = 0; k < 15; k++) {
      await setPlayhead(Math.floor(Math.random() * 25_000_000))
      await win.waitForTimeout(80)
    }
    for (let k = 0; k < 6; k++) {
      editN++
      await editor((n) => {
        const st = window.__clPreview.editor.getState()
        const clips = Object.values(st.project.clips).filter((c) => c.type === 'video').sort((x, y) => x.start - y.start)
        const c = clips[(n * 7) % clips.length]
        switch (n % 6) {
          case 0: st.apply('fx', (p) => { p.clips[c.id].visual.effects = [{ id: `sfx${n}`, type: 'invert', enabled: true, params: { amount: 1 } }] }); break
          case 1: st.apply('fx off', (p) => { p.clips[c.id].visual.effects = [] }); break
          case 2: st.apply('opacity', (p) => { p.clips[c.id].visual.opacity = 0.5 + (n % 5) / 10 }); break
          case 3: st.apply('scale', (p) => { const tr = p.clips[c.id].visual.transform; tr.scaleX = tr.scaleY = 1 + (n % 4) / 10 }); break
          case 4: st.apply('slip', (p) => { p.clips[c.id].sourceIn = (n * 33000) % 1500000 }); break
          case 5: st.undo(); st.redo(); st.undo(); break
        }
      }, editN)
      await win.waitForTimeout(60)
    }
    await scanned()
  }
  await cycle()
  await cycle()
  const warm = await mem()
  const samplesMem = [warm]
  const tSoak = Date.now()
  let cycles = 0
  while ((Date.now() - tSoak) / 1000 < SOAK_SECONDS) {
    await cycle()
    cycles++
    samplesMem.push(await mem())
  }
  const end = await mem()
  const fmt = (m) => `rss ${m.rssMB.toFixed(0)} MB, js heap ${m.heapMB.toFixed(1)} MB, GPU process ${m.gpuMB.toFixed(0)} MB, GL objects created since soak start ${m.made}, still alive: textures ${m.tex} (~${m.texMB.toFixed(0)} MB) / framebuffers ${m.fb} / buffers ${m.buf}; ${m.uploads} texture uploads; video elements ${m.videos}`
  console.log('soak samples (rss/heap/gpu/tex):', samplesMem.map((m) => `${m.rssMB.toFixed(0)}/${m.heapMB.toFixed(0)}/${m.gpuMB.toFixed(0)}/${m.tex}`).join(' '))
  console.log(`soak ${SOAK_SECONDS}s, ${cycles} cycles, ${editN} edits:\n  warm: ${fmt(warm)}\n  end:  ${fmt(end)}`)
  console.log('  image caches at end:', JSON.stringify(end.images))
  assert.ok(end.rssMB <= warm.rssMB * 1.5, `renderer memory within 1.5× of the warm-up (${warm.rssMB.toFixed(0)} → ${end.rssMB.toFixed(0)} MB)`)
  assert.ok(end.heapMB <= warm.heapMB * 1.3 + 15, `JS heap after GC stays flat (${warm.heapMB.toFixed(1)} → ${end.heapMB.toFixed(1)} MB)`)
  assert.ok(end.tex <= warm.tex + 8 && end.fb <= warm.fb + 8, `GL objects stay bounded (textures ${warm.tex} → ${end.tex}, framebuffers ${warm.fb} → ${end.fb})`)
  assert.ok(end.videos <= 24, 'video element pool stays capped')
  log('soak ok')

  const bad = errors.filter((e) => !/Autofill|ResizeObserver|DevTools|net::ERR_ABORTED/.test(e))
  assert.deepEqual(bad, [], 'no renderer errors')
  await app.close()
  console.log('rendercache e2e: PASS')
})().catch(async (e) => {
  console.error(e)
  process.exit(1)
})
