/**
 * App shell (stream 1H): Settings window (pages, prefs that take effect,
 * shortcuts page), keyboard focus rings, cache sizes + clear with
 * regeneration, legacy containers (AVI MJPEG) converted in the job queue and
 * playing, library multi-select (batch add in selection order as one undo
 * step, batch remove with the in-use warning), offline-media check before
 * export, export presets (built-in, saved, default from Settings), automatic
 * proxies on import, and an animated GIF that plays its frames in a loop in
 * the preview and in an exported MP4.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/appshell.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-appshell-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const log = (...a) => console.log('STEP', ...a)
const F = (n) => path.join(SP, n)
const W = 320
const H = 180
const near = (got, want, tol = 6) => Math.abs(got - want) <= tol
const tag = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709']

// Stills for multi-select / missing media.
for (const [n, c] of [['p1.png', 'red'], ['p2.png', 'green'], ['p3.png', 'blue'], ['gone.png', 'white']]) run(['-f', 'lavfi', '-i', `color=c=${c}:s=${W}x${H}`, '-frames:v', '1', F(n)])
// AVI (MJPEG + PCM), flat frames with red = 4 * frame (25 fps, 2 s).
run(['-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=25:d=2,format=rgb24,geq=r='4*N':g='0':b='0'`, '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:v', 'mjpeg', '-q:v', '1', '-c:a', 'pcm_s16le', F('old.avi')])
// 1920x1080 H.264 clip for automatic proxies.
run(['-f', 'lavfi', '-i', 'testsrc=size=1920x1080:rate=25:duration=1', '-vf', 'format=yuv420p', ...tag, '-c:v', 'libx264', '-preset', 'ultrafast', F('big.mp4')])
// Animated GIF: 10 frames at 10 fps, frame i is grey level 20 + 22 * i (exact palette).
run(['-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=10:d=1,format=rgb24,geq=r='20+22*N':g='20+22*N':b='20+22*N'`, '-filter_complex', '[0]split[a][b];[a]palettegen=reserve_transparent=0[p];[b][p]paletteuse=dither=none', '-loop', '0', F('anim.gif')])
const GIF_LEVEL = (i) => 20 + 22 * i

;(async () => {
  const app = await _electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.'], env: { ...process.env, CREATORLAND_CACHE: F('cache'), CREATORLAND_HOME: F('home'), XDG_CONFIG_HOME: F('xdg') } })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  const P = (fn, arg) => win.evaluate(fn, arg)
  await P(() => {
    for (const k of ['creatorland.prefs.v1', 'creatorland.exportPresets.v1', 'creatorland.export.v1']) localStorage.removeItem(k)
  })
  await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = w; p.settings.height = h; p.settings.aspectPreset = '16:9'; p.settings.fps = 30 }), [W, H])
  const menu = (cmd) => app.evaluate(({ BrowserWindow }, c) => { for (const w of BrowserWindow.getAllWindows()) w.webContents.send('menu:command', c) }, cmd)
  const media = () => P(() => Object.values(window.__clPreview.editor.getState().project.media))
  const clips = () => P(() => Object.values(window.__clPreview.editor.getState().project.clips).sort((a, b) => a.start - b.start))
  const importFiles = async (files) => {
    await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: f }) }, files)
    const before = (await media()).length
    await win.click('text=Import')
    await win.waitForFunction((n) => Object.values(window.__clPreview.editor.getState().project.media).length >= n, before + files.length, { timeout: 30000 })
  }

  // ---------------------------------------------------------------- Settings (PR-001, PM-020)
  await menu('settings')
  await win.waitForSelector('[data-testid="settings-dialog"]')
  assert.equal(await win.getAttribute('[data-testid="settings-tab-general"]', 'aria-selected'), 'true', '⌘, opens on General')
  for (const t of ['general', 'editing', 'playback', 'export', 'shortcuts', 'storage', 'ai']) assert.equal(await win.locator(`[data-testid="settings-tab-${t}"]`).count(), 1, `page ${t}`)
  assert.match(await win.textContent('[data-testid="pref-projects-folder"]'), /home/, 'projects folder shown')
  await win.selectOption('[data-testid="pref-autosave-interval"]', '60')
  assert.equal(await P(() => JSON.parse(localStorage.getItem('creatorland.prefs.v1')).autosaveIntervalSec), 60)
  await win.click('[data-testid="settings-tab-editing"]')
  await win.fill('[data-testid="pref-photo-duration"]', '2')
  await win.press('[data-testid="pref-photo-duration"]', 'Enter')
  await win.uncheck('[data-testid="pref-snapping"]')
  assert.equal(await P(() => window.__clPreview.editor.getState().snapping), false, 'snapping default applied')
  await win.check('[data-testid="pref-snapping"]')
  await win.fill('[data-testid="pref-freeze-duration"]', '1.5')
  await win.press('[data-testid="pref-freeze-duration"]', 'Enter')
  assert.equal(await P(() => localStorage.getItem('creatorland.freezeDuration.v1')), '1500000', 'freeze length shares the existing pref')
  await win.click('[data-testid="settings-tab-shortcuts"]')
  await win.waitForSelector('.shortcuts [data-command="addMarker"]')
  await win.keyboard.press('Escape')
  await win.waitForSelector('[data-testid="settings-dialog"]', { state: 'detached' })
  // ⌘/ goes straight to the Shortcuts page.
  await win.keyboard.press('Control+/')
  await win.waitForSelector('.shortcuts')
  assert.equal(await win.getAttribute('[data-testid="settings-tab-shortcuts"]', 'aria-selected'), 'true')
  await win.keyboard.press('Escape')
  log('settings ok')

  // ---------------------------------------------------------------- Focus rings (PR-017)
  await win.focus('.toolbar button')
  await win.keyboard.press('Tab')
  const ring = await P(() => {
    const el = document.activeElement
    const cs = getComputedStyle(el)
    return { tag: el.tagName, style: cs.outlineStyle, width: cs.outlineWidth }
  })
  assert.equal(ring.style, 'solid', `keyboard focus shows a ring: ${JSON.stringify(ring)}`)
  log('focus ring ok', JSON.stringify(ring))

  // ---------------------------------------------------------------- Multi-select (MI-015)
  await importFiles([F('p1.png'), F('p2.png'), F('p3.png')])
  const card = (n) => win.locator(`.media-card:has-text("${n}")`)
  await card('p3.png').click()
  await card('p1.png').click({ modifiers: ['Control'] })
  await win.waitForSelector('[data-testid="media-selection-bar"]')
  assert.match(await win.textContent('[data-testid="media-selection-bar"]'), /2 selected/)
  await P(() => window.__clPreview.editor.getState().setPlayhead(0))
  await win.click('[data-testid="media-batch-add"]')
  await win.waitForFunction(() => Object.keys(window.__clPreview.editor.getState().project.clips).length === 2)
  let cs = await clips()
  const names = await P((ids) => ids.map((id) => window.__clPreview.editor.getState().project.media[window.__clPreview.editor.getState().project.clips[id].mediaId].name), cs.map((c) => c.id))
  assert.deepEqual(names, ['p3.png', 'p1.png'], 'added back to back in selection order')
  assert.deepEqual(cs.map((c) => [c.start, c.duration]), [[0, 2_000_000], [2_000_000, 2_000_000]], 'photo length preference used')
  await win.locator('.timeline').click({ position: { x: 5, y: 5 } }).catch(() => undefined)
  await P(() => document.activeElement && document.activeElement.blur())
  await P(() => window.__clPreview.editor.getState().undo())
  assert.equal((await clips()).length, 0, 'one undo step removes both')
  await P(() => window.__clPreview.editor.getState().redo())
  // Shift range selects all three; remove warns about the two in use.
  // The library sorts newest first and the three imports can finish in any order,
  // so range-select from the first to the last of them as shown.
  const shown = (await win.locator('.media-card').allTextContents()).map((t) => ['p1.png', 'p2.png', 'p3.png'].find((n) => t.includes(n))).filter(Boolean)
  await card(shown[0]).click()
  await card(shown[shown.length - 1]).click({ modifiers: ['Shift'] })
  assert.match(await win.textContent('[data-testid="media-selection-bar"]'), /3 selected/)
  await win.click('[data-testid="media-batch-remove"]')
  await win.waitForSelector('[data-testid="media-remove-confirm"]')
  assert.match(await win.textContent('[data-testid="media-remove-confirm"]'), /2 of 3/)
  await win.click('[data-testid="media-remove-unused"]')
  await win.waitForFunction(() => Object.keys(window.__clPreview.editor.getState().project.media).length === 2)
  assert.equal((await clips()).length, 2, 'clips kept')
  log('multi-select ok')
  await P(() => { const s = window.__clPreview.editor.getState(); s.apply('clear', (p) => { p.clips = {}; p.media = {} }) })

  // ---------------------------------------------------------------- Import formats (MI-004)
  await importFiles([F('old.avi')])
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.media).some((m) => m.name === 'old.avi' && m.convertedPath && !m.conversionNote), null, { timeout: 60000 })
  const avi = (await media()).find((m) => m.name === 'old.avi')
  assert.match(avi.convertedPath, /converted/, 'converted in the job queue')
  await P(() => window.__clPreview.editor.getState().setPlayhead(0))
  await win.dblclick('.media-card:has-text("old.avi")')
  await win.waitForFunction(() => Object.keys(window.__clPreview.editor.getState().project.clips).length === 1)
  const redAt = async (t) => {
    for (let i = 0; ; i++) {
      const px = await P(([t, w, h]) => window.__clPreview.pixelAt(t, w / 2, h / 2), [t, W, H])
      if (px[0] + px[1] + px[2] > 0 || i === 2) return px
    }
  }
  await redAt(0)
  const aviPx = await redAt(1_000_000) // source frame 25 -> red 100
  log('AVI frame at 1 s:', aviPx.join(','))
  assert.ok(near(aviPx[0], 100, 8), `AVI plays converted frames: ${aviPx}`)
  log('import formats ok')

  // ---------------------------------------------------------------- Missing media before export (EX-024)
  fs.copyFileSync(F('gone.png'), F('gone2.png'))
  await importFiles([F('gone2.png')])
  await P(() => window.__clPreview.editor.getState().setPlayhead(3_000_000))
  await win.dblclick('.media-card:has-text("gone2.png")')
  await win.waitForFunction(() => Object.keys(window.__clPreview.editor.getState().project.clips).length === 2)
  fs.unlinkSync(F('gone2.png'))
  await app.evaluate(({ dialog }) => { dialog.showSaveDialog = async () => ({ canceled: true }) })
  await menu('export')
  await win.waitForSelector('[data-testid="export-dialog"]')
  await win.click('[data-testid="export-start"]')
  await win.waitForSelector('[data-testid="export-offline"]')
  assert.match(await win.textContent('[data-testid="export-offline"]'), /gone2\.png/)
  assert.equal((await media()).find((m) => m.name === 'gone2.png').missing, true, 'marked missing')
  await win.click('[data-testid="export-offline-anyway"]')
  await win.waitForSelector('[data-testid="export-offline"]', { state: 'detached' })
  // The save dialog was cancelled, so no export started and the dialog stays open.
  await win.waitForSelector('[data-testid="export-dialog"]')
  log('offline media check ok')

  // ---------------------------------------------------------------- Export presets (EX-019)
  await win.selectOption('[data-testid="export-preset"]', 'builtin:vertical-1080p30')
  assert.equal(await win.inputValue('[data-testid="export-resolution"]'), 'custom')
  assert.equal(await win.inputValue('input[aria-label="Width"]'), '1080')
  assert.equal(await win.inputValue('input[aria-label="Height"]'), '1920')
  assert.equal(await win.inputValue('[data-testid="export-fps"]'), '30')
  assert.equal(await win.inputValue('[data-testid="export-codec"]'), 'h264')
  await win.selectOption('[data-testid="export-format"]', 'webm')
  assert.equal(await win.inputValue('[data-testid="export-preset"]'), '', 'manual change -> custom')
  await win.click('[data-testid="export-preset-save"]')
  await win.fill('[data-testid="export-preset-name"]', 'My WebM')
  await win.click('[data-testid="export-preset-confirm"]')
  const saved = await P(() => JSON.parse(localStorage.getItem('creatorland.exportPresets.v1')))
  assert.equal(saved.length, 1)
  assert.equal(saved[0].settings.format, 'webm')
  await win.click('.export-close')
  // Default preset from Settings applies when the dialog opens.
  await menu('settings')
  await win.click('[data-testid="settings-tab-export"]')
  await win.selectOption('[data-testid="pref-export-default"]', saved[0].id)
  await win.keyboard.press('Escape')
  await menu('export')
  await win.waitForSelector('[data-testid="export-dialog"]')
  assert.equal(await win.inputValue('[data-testid="export-preset"]'), saved[0].id)
  assert.equal(await win.inputValue('[data-testid="export-format"]'), 'webm')
  await win.click('.export-close')
  log('export presets ok')

  // ---------------------------------------------------------------- Automatic proxies (PF-002)
  await P(() => window.__clPreview.editor.getState().apply('clear', (p) => { p.clips = {}; p.media = {} }))
  await menu('settings')
  await win.click('[data-testid="settings-tab-playback"]')
  await win.check('[data-testid="pref-auto-proxy"]')
  await win.selectOption('[data-testid="pref-auto-proxy-size"]', '720')
  await win.keyboard.press('Escape')
  await importFiles([F('big.mp4')])
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.media).some((m) => m.name === 'big.mp4' && m.proxyPath), null, { timeout: 60000 })
  log('auto proxy ok')

  // ---------------------------------------------------------------- Cache (PR-003)
  await P(() => window.__clPreview.editor.getState().setPlayhead(0))
  await win.dblclick('.media-card:has-text("big.mp4")')
  await win.waitForFunction(() => Object.keys(window.__clPreview.editor.getState().project.clips).length === 1)
  await win.waitForSelector('.clip img, .clip__thumbs img, .clip canvas', { timeout: 20000 }).catch(() => undefined)
  await menu('settings')
  await win.click('[data-testid="settings-tab-storage"]')
  await win.waitForSelector('[data-testid="cache-list"]')
  const sizeOf = (id) => win.getAttribute(`[data-testid="cache-size-${id}"]`, 'data-bytes').then(Number)
  await win.waitForFunction(() => Number(document.querySelector('[data-testid="cache-size-proxies"]')?.getAttribute('data-bytes')) > 0)
  const thumbsBefore = await sizeOf('thumbnails')
  log('cache sizes: thumbnails', thumbsBefore, 'proxies', await sizeOf('proxies'))
  assert.ok(thumbsBefore > 0, 'posters/thumbnails were cached')
  await win.click('[data-testid="cache-clear-thumbnails"]')
  await win.waitForFunction(() => Number(document.querySelector('[data-testid="cache-size-thumbnails"]')?.getAttribute('data-bytes')) === 0, null, { timeout: 10000 }).catch(() => undefined)
  const oldProxy = (await media()).find((m) => m.name === 'big.mp4').proxyPath
  await win.click('[data-testid="cache-clear-proxies"]')
  // The clear is async: wait until the old proxy is gone (file deleted) before looking for the new one,
  // or the project's not-yet-cleared proxyPath reads as "regenerated" while its file is already deleted.
  for (let i = 0; i < 100 && fs.existsSync(oldProxy); i++) await new Promise((r) => setTimeout(r, 100))
  assert.ok(!fs.existsSync(oldProxy), 'proxy file cleared')
  await win.keyboard.press('Escape')
  // In-use items come back: the proxy is queued again and the library poster / clip thumbnails regenerate.
  let proxyFile = null
  for (let i = 0; i < 240 && !proxyFile; i++) {
    const p = (await media()).find((m) => m.name === 'big.mp4').proxyPath
    if (p && fs.existsSync(p)) proxyFile = p
    else await new Promise((r) => setTimeout(r, 250))
  }
  assert.ok(proxyFile, 'proxy regenerated on disk')
  await win.waitForFunction(() => document.querySelector('.media-card__poster') !== null, null, { timeout: 20000 })
  const thumbsDir = path.join(F('cache'), 'thumbs')
  const postersDir = path.join(F('cache'), 'posters')
  const count = (d) => (fs.existsSync(d) ? fs.readdirSync(d).length : 0)
  for (let i = 0; i < 40 && count(thumbsDir) + count(postersDir) === 0; i++) await new Promise((r) => setTimeout(r, 250))
  assert.ok(count(thumbsDir) + count(postersDir) > 0, 'thumbnails regenerated after clearing')
  log('cache ok')

  // ---------------------------------------------------------------- Animated GIF (TP-017, MI-006)
  await P(() => window.__clPreview.editor.getState().apply('clear', (p) => { p.clips = {}; p.media = {} }))
  await importFiles([F('anim.gif')])
  const gif = (await media()).find((m) => m.name === 'anim.gif')
  assert.deepEqual(gif.animation, { frames: 10, duration: 1_000_000 }, 'animation measured on import')
  await P(() => window.__clPreview.editor.getState().setPlayhead(0))
  await win.dblclick('.media-card:has-text("anim.gif")')
  await win.waitForFunction(() => Object.keys(window.__clPreview.editor.getState().project.clips).length === 1)
  const grey = async (t) => (await P(([t, w, h]) => window.__clPreview.pixelAt(t, w / 2, h / 2), [t, W, H]))[0]
  const g0 = await grey(0)
  const g3 = await grey(350_000)
  const g13 = await grey(1_350_000)
  log('GIF preview levels:', g0, g3, g13)
  assert.ok(near(g0, GIF_LEVEL(0)), `frame 0 at t=0: ${g0}`)
  assert.ok(near(g3, GIF_LEVEL(3)), `frame 3 at t=0.35 s: ${g3}`)
  assert.ok(near(g13, GIF_LEVEL(3)), `loops: frame 3 again at t=1.35 s: ${g13}`)

  const out = F('gif.mp4')
  await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, out)
  const r = await P(async () => {
    const p = window.__clExport.project()
    const s = { ...window.__clExport.defaults(0, 2_000_000), fps: 30, encoderSpeed: 'fast', includeAudio: false, quality: 'best' }
    const outPath = await window.creatorland.export.chooseOutput('gif', s.format)
    return window.creatorland.export.start(p, { ...s, outputPath: outPath })
  })
  assert.ok(r.ok, r.error)
  const t0 = Date.now()
  for (;;) {
    const job = await P(() => window.creatorland.export.list().then((r) => r.history.find((j) => j.name === 'gif.mp4') ?? null))
    if (job) {
      assert.equal(job.state, 'done', job.error)
      break
    }
    if (Date.now() - t0 > 90000) throw new Error('export timed out')
    await new Promise((r) => setTimeout(r, 300))
  }
  const frameLevel = (t) => {
    const raw = execFileSync(ff, ['-v', 'error', '-ss', String(t), '-i', out, '-frames:v', '1', '-vf', `crop=2:2:${W / 2}:${H / 2}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
    return raw[0]
  }
  const e0 = frameLevel(0.0)
  const e3 = frameLevel(0.35)
  const e13 = frameLevel(1.35)
  log('GIF export levels:', e0, e3, e13)
  assert.ok(near(e0, GIF_LEVEL(0), 8) && near(e3, GIF_LEVEL(3), 8) && near(e13, GIF_LEVEL(3), 8), `exported GIF frames animate and loop: ${e0} ${e3} ${e13}`)
  assert.ok(Math.abs(e0 - e3) > 30, 'different frames at t=0 and t=0.35 s')
  log('animated GIF ok')

  const bad = errors.filter((e) => !/Autofocus|DevTools|net::ERR_FILE_NOT_FOUND|ERR_FILE_NOT_FOUND|Failed to load resource/.test(e))
  if (bad.length) log('page errors:', bad.join('\n'))
  await app.close()
  console.log('APPSHELL E2E OK')
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
