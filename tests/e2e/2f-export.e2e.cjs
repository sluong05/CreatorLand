/**
 * E2E for stream 2f (export & project tools): GIF export, transparent
 * background + alpha exports (PNG / ProRes 4444 / VP9), project cover (dialog,
 * dashboard card, MP4 attached picture), export notification + Dock progress
 * records, version history, unsaved prompt, Open Recent menu, projects folder,
 * new project "Auto" (match first clip), folder import, source In/Out, copy
 * media on import, home sort + multi-select trash, preview quality + adaptive
 * preview, UI scale, timeline thumbnail pref, package project.
 *
 * Usage: npm run build && XDG_CONFIG_HOME=$(mktemp -d) xvfb-run -a node tests/e2e/2f-export.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-2f-'))
const HOME = path.join(SP, 'home')
const ALT = path.join(SP, 'alt-projects')
const OUT = path.join(SP, 'out')
const MEDIA = path.join(SP, 'media')
for (const d of [ALT, OUT, MEDIA, path.join(MEDIA, 'Shoot', 'Day 1')]) fs.mkdirSync(d, { recursive: true })
const ff = require('ffmpeg-static')
const fp = require('@ffprobe-installer/ffprobe').path
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
run(['-f', 'lavfi', '-i', 'testsrc=size=360x640:rate=60:duration=2', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', path.join(MEDIA, 'tall.mp4')])
run(['-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-c:a', 'aac', '-shortest', path.join(MEDIA, 'clip.mp4')])
run(['-f', 'lavfi', '-i', 'color=c=orange:s=400x300', '-frames:v', '1', path.join(MEDIA, 'photo.png')])
run(['-f', 'lavfi', '-i', 'color=c=teal:s=300x300', '-frames:v', '1', path.join(MEDIA, 'photo2.png')])
run(['-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30:duration=1', '-pix_fmt', 'yuv420p', path.join(MEDIA, 'Shoot', 'Day 1', 'a.mp4')])
run(['-f', 'lavfi', '-i', 'color=c=red:s=64x64', '-frames:v', '1', path.join(MEDIA, 'Shoot', 'b.png')])
fs.writeFileSync(path.join(MEDIA, 'Shoot', 'notes.txt'), 'not media')
fs.writeFileSync(path.join(MEDIA, 'Shoot', '.hidden.mp4'), 'x')

const log = (...a) => console.log('STEP', ...a)
const env = {
  ...process.env,
  XDG_CONFIG_HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-2f-xdg-')),
  CREATORLAND_CACHE: path.join(SP, 'cache'),
  CREATORLAND_HOME: HOME,
  CREATORLAND_VERSION_INTERVAL_MS: '0'
}
const STATE = path.join(SP, 'State')
const probe = (file) => JSON.parse(execFileSync(fp, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', '-count_frames', file]).toString())
const rgbaAt = (file, w, h, x, y, decoder) => {
  const raw = execFileSync(ff, ['-v', 'error', ...(decoder ? ['-c:v', decoder] : []), '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 28 })
  const i = (y * w + x) * 4
  return Array.from(raw.subarray(i, i + 4))
}

const errors = []
;(async () => {
  const app = await _electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.'], env })
  const win = await app.firstWindow()
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error' && !/ERR_|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 960))
  await win.waitForSelector('.home')
  const P = (fn, arg) => win.evaluate(fn, arg)
  const send = (cmd) => app.evaluate(({ BrowserWindow }, cmd) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', cmd), cmd)
  const mockOpen = (files) => app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, files)
  const mockSave = (file) => app.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }) }, file)
  const ed = () => P(() => window.__clPreview.editor.getState().project)
  const openSettings = async (page) => {
    await P(() => window.dispatchEvent(new Event('creatorland:settings-dialog')))
    await win.waitForSelector('[data-testid="settings-dialog"]')
    await win.click(`[data-testid="settings-tab-${page}"]`)
  }
  const closeSettings = async () => {
    await win.click('[aria-label="Close settings"]')
    await win.waitForSelector('[data-testid="settings-dialog"]', { state: 'detached' })
  }
  const waitFor = async (fn, what, ms = 15000) => {
    const t0 = Date.now()
    for (;;) {
      const v = await fn()
      if (v) return v
      if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`)
      await win.waitForTimeout(150)
    }
  }
  const waitJob = async (name, timeoutMs = 240000) => {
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
  const apiExport = async (file, overrides, range) => {
    const out = path.join(OUT, file)
    await mockSave(out)
    const r = await P(async ([file, overrides, range]) => {
      const p = window.__clExport.project()
      const end = Object.values(p.clips).reduce((m, c) => Math.max(m, c.start + c.duration), 0)
      const s = { ...window.__clExport.defaults(range ? range[0] : 0, range ? range[1] : end), ...overrides }
      const outPath = await window.creatorland.export.chooseOutput(file.replace(/\.[^.]+$/, ''), s.format)
      return window.creatorland.export.start(p, { ...s, outputPath: outPath })
    }, [file, overrides, range])
    assert.ok(r.ok, `start ${file}: ${r.error}`)
    const job = await waitJob(file)
    assert.equal(job.state, 'done', `${file}: ${job.error}`)
    return out
  }

  // ---- PM-019 / PR-002: projects folder; PR-010: UI scale; PR-008 new project defaults
  await openSettings('general')
  await mockOpen([ALT])
  await win.click('[data-testid="pref-projects-folder-change"]')
  await waitFor(async () => (await win.textContent('[data-testid="pref-projects-folder"]')).includes('alt-projects'), 'projects folder shown')
  await win.selectOption('[data-testid="pref-ui-scale"]', '1.25')
  await waitFor(() => P(() => Math.abs(window.creatorland.projectTools.getZoom() - 1.25) < 0.01), 'zoom 1.25')
  await win.selectOption('[data-testid="pref-ui-scale"]', '1')
  await waitFor(() => P(() => Math.abs(window.creatorland.projectTools.getZoom() - 1) < 0.01), 'zoom 1')
  await win.selectOption('[data-testid="pref-new-fps"]', '25')
  await closeSettings()
  assert.ok((await win.textContent('.home')).includes('25'), 'home shows the new project defaults')
  log('projects folder + UI scale + defaults ok')

  // ---- PR-008: Auto (match first clip) project
  await win.click('[data-testid="home-new-auto"]')
  await win.waitForSelector('.toolbar')
  let p = await ed()
  assert.equal(p.settings.matchFirstClip, 'format')
  assert.equal(p.settings.fps, 25, 'fps pref applied')
  await mockOpen(['tall.mp4', 'clip.mp4', 'photo.png'].map((f) => path.join(MEDIA, f)))
  await win.click('text=Import')
  await win.waitForSelector('.media-card >> nth=2')
  await win.dblclick('.media-card:has-text("tall.mp4")')
  await waitFor(async () => Object.keys((await ed()).clips).length === 1, 'clip added')
  p = await ed()
  assert.deepEqual([p.settings.width, p.settings.height, p.settings.fps, p.settings.matchFirstClip], [360, 640, 60, null], 'canvas and fps from the first clip')
  log('match first clip ok')

  // ---- MI-009: source In/Out in the media preview
  await win.focus('.media-card:has-text("clip.mp4")')
  await win.keyboard.press(' ')
  await win.waitForSelector('[data-testid="source-range"]')
  await win.waitForFunction(() => document.querySelector('[data-testid="media-preview-video"]').readyState >= 1)
  const seekPreview = (t) => P((t) => { const v = document.querySelector('[data-testid="media-preview-video"]'); v.pause(); v.currentTime = t }, t)
  await seekPreview(1)
  await win.click('[data-testid="source-mark-in"]')
  await seekPreview(2)
  await win.click('[data-testid="source-mark-out"]')
  await win.waitForSelector('[data-testid="source-range-sel"]')
  const clipMedia = Object.values((await ed()).media).find((m) => m.name === 'clip.mp4')
  const range = (await ed()).media[clipMedia.id].sourceRange
  assert.ok(Math.abs(range.in - 1e6) < 50000 && Math.abs(range.out - 2e6) < 50000, `range ${JSON.stringify(range)}`)
  await win.click('button:has-text("Add In–Out to timeline")')
  await waitFor(async () => Object.values((await ed()).clips).some((c) => c.mediaId === clipMedia.id), 'In–Out clip added')
  const ioClip = Object.values((await ed()).clips).find((c) => c.mediaId === clipMedia.id)
  assert.ok(Math.abs(ioClip.sourceIn - range.in) < 2 && Math.abs(ioClip.duration - (range.out - range.in)) < 2, 'clip uses the In–Out range')
  log('source In/Out ok')

  // ---- MI-003: import a folder (recursive, media only, library folders)
  await mockOpen([path.join(MEDIA, 'Shoot')])
  await send('importFolder')
  await waitFor(async () => Object.values((await ed()).media).some((m) => m.name === 'a.mp4'), 'folder imported')
  await win.waitForTimeout(300)
  p = await ed()
  const names = Object.values(p.media).map((m) => m.name)
  assert.ok(names.includes('b.png') && !names.includes('notes.txt') && !names.includes('.hidden.mp4'), `imported: ${names}`)
  const folders = Object.values(p.mediaFolders)
  const shoot = folders.find((f) => f.name === 'Shoot')
  const day1 = folders.find((f) => f.name === 'Day 1')
  assert.ok(shoot && day1 && day1.parentId === shoot.id, 'folder tree recreated')
  assert.equal(Object.values(p.media).find((m) => m.name === 'a.mp4').folderId, day1.id)
  log('folder import ok')

  // ---- Save into the chosen projects folder
  await win.dblclick('.project-name')
  await win.fill('.project-name-input', 'Cover Test')
  await win.press('.project-name-input', 'Enter')
  await send('save')
  await win.waitForFunction(() => !document.querySelector('.project-name__dirty'))
  const savedPath = path.join(ALT, 'Cover Test.cland')
  assert.ok(fs.existsSync(savedPath), 'saved into the chosen projects folder')
  log('save into projects folder ok')

  // ---- EX-022 / PH-021 / TL-029: cover dialog, text, save image, MP4 attached picture
  await win.waitForSelector('[data-testid="cover-tile"]')
  await send('editCover')
  await win.waitForSelector('[data-testid="cover-dialog"]')
  await win.waitForSelector('[data-testid="cover-preview"]')
  await win.click('[data-testid="cover-source-frame"]')
  await win.fill('[data-testid="cover-text"]', 'Big Match')
  await win.click('[data-testid="cover-dialog"] h2')
  p = await ed()
  assert.equal(p.cover.source, 'frame')
  assert.equal(p.cover.text.text, 'Big Match')
  const coverPng = path.join(OUT, 'cover.png')
  await mockSave(coverPng)
  await win.click('[data-testid="cover-save-png"]')
  await waitFor(() => fs.existsSync(coverPng) && fs.statSync(coverPng).size > 0, 'cover png saved')
  const cp = probe(coverPng).streams[0]
  assert.equal(cp.codec_name, 'png')
  await win.click('[data-testid="cover-done"]')
  await win.waitForSelector('[data-testid="cover-dialog"]', { state: 'detached' })
  const coverJpg = path.join(STATE, 'Covers', `${p.id}.jpg`)
  await waitFor(() => fs.existsSync(coverJpg), 'cover jpg written')
  // Undo removes the cover text (it is a normal edit).
  await P(() => window.__clPreview.editor.getState().undo())
  assert.equal((await ed()).cover?.text?.text ?? '', '', 'cover edit is undoable')
  await P(() => window.__clPreview.editor.getState().redo())
  assert.equal((await ed()).cover.text.text, 'Big Match')
  // Export dialog: MP4 with embedded cover (UI path)
  await send('export')
  await win.waitForSelector('[data-testid="export-dialog"]')
  await win.waitForSelector('[data-testid="export-cover-section"]')
  assert.ok(await win.isChecked('[data-testid="export-embed-cover"]'))
  await win.fill('[data-testid="export-name"]', 'withcover')
  const mp4 = path.join(OUT, 'withcover.mp4')
  await mockSave(mp4)
  await win.click('[data-testid="export-start"]')
  const mp4Job = await waitJob('withcover.mp4')
  assert.equal(mp4Job.state, 'done', mp4Job.error)
  const mp4Probe = probe(mp4)
  const pic = mp4Probe.streams.find((s) => s.disposition && s.disposition.attached_pic === 1)
  assert.ok(pic && pic.codec_name === 'mjpeg', 'MP4 has the cover as attached picture')
  assert.ok(mp4Probe.streams.some((s) => s.codec_type === 'video' && s.codec_name === 'h264'))
  // Starting an export goes back to the editor (it runs in the background).
  await win.waitForSelector('[data-testid="export-dialog"]', { state: 'detached' })
  log('cover ok')

  // ---- EX-023 / UI-022: notification + progress records
  const notices = await app.evaluate(() => globalThis.__clExportNotices || [])
  assert.ok(notices.some((n) => n.state === 'done' && /withcover/.test(n.body + n.title)), `notice: ${JSON.stringify(notices)}`)
  const progress = await app.evaluate(() => globalThis.__clExportProgress || [])
  assert.ok(progress.some((v) => v > 0 && v <= 1) && progress[progress.length - 1] === -1, `progress bar values ${progress.slice(-5)}`)
  log('notification + dock progress ok')

  // ---- EX-012: GIF
  const gif = await apiExport('anim.gif', { format: 'gif', fps: 10, width: 180, height: 320, gifLoop: 0 }, [0, 1_000_000])
  const gp = probe(gif).streams[0]
  assert.equal(gp.codec_name, 'gif')
  assert.equal(gp.width, 180)
  assert.equal(Number(gp.nb_read_frames), 10, '1 s at 10 fps')
  log('gif ok')

  // ---- EX-021 / PH-020: transparent background → alpha in PNG / ProRes 4444 / VP9
  await P(() => {
    const st = window.__clPreview.editor.getState()
    st.apply('transparent', (d) => {
      d.settings.background = { type: 'transparent' }
      for (const c of Object.values(d.clips)) if (c.visual) Object.assign(c.visual.transform, { scaleX: 0.5, scaleY: 0.5 })
    })
  })
  const png = await apiExport('alpha.png', { format: 'png', frameMode: 'single', alpha: true }, [0, 40_000])
  const pngFile = fs.existsSync(png) ? png : fs.readdirSync(OUT).filter((f) => f.startsWith('alpha')).map((f) => path.join(OUT, f))[0]
  assert.equal(probe(pngFile).streams[0].pix_fmt, 'rgba')
  assert.equal(rgbaAt(pngFile, 360, 640, 4, 4)[3], 0, 'corner is transparent')
  assert.equal(rgbaAt(pngFile, 360, 640, 180, 320)[3], 255, 'centre is opaque')
  const webm = await apiExport('alpha.webm', { format: 'webm', videoCodec: 'vp9', alpha: true, includeAudio: false, hardware: false }, [0, 500_000])
  const wv = probe(webm).streams.find((s) => s.codec_type === 'video')
  assert.equal(wv.codec_name, 'vp9')
  assert.ok(Object.entries(wv.tags || {}).some(([k, v]) => /alpha_mode/i.test(k) && v === '1'), 'VP9 alpha_mode tag')
  assert.equal(rgbaAt(webm, 360, 640, 4, 4, 'libvpx-vp9')[3], 0, 'webm corner transparent')
  const mov = await apiExport('alpha.mov', { format: 'mov', videoCodec: 'prores', proresProfile: '4444', alpha: true, includeAudio: false, hardware: false }, [0, 500_000])
  const mv = probe(mov).streams.find((s) => s.codec_type === 'video')
  assert.ok(/^yuva444p/.test(mv.pix_fmt), `prores pix_fmt ${mv.pix_fmt}`)
  assert.ok(rgbaAt(mov, 360, 640, 4, 4)[3] < 8, 'prores corner transparent')
  await P(() => window.__clPreview.editor.getState().undo())
  assert.notEqual((await ed()).settings.background.type, 'transparent')
  log('alpha exports ok')

  // ---- PM-009: version history → open as copy
  await P(() => window.__clPreview.editor.getState().apply('rename track', (d) => { d.tracks[0].name = 'V-edited' }))
  await send('save')
  await win.waitForFunction(() => !document.querySelector('.project-name__dirty'))
  await send('projectVersions')
  await win.waitForSelector('[data-testid="versions-dialog"]')
  await win.waitForSelector('[data-testid="version-row"]')
  const versionCount = await win.locator('[data-testid="version-row"]').count()
  assert.ok(versionCount >= 2, `versions listed: ${versionCount}`)
  const origId = (await ed()).id
  await win.click('[data-testid="version-row"] >> nth=1 >> [data-testid="version-restore"]')
  await waitFor(async () => (await ed()).id !== origId, 'version opened as copy')
  p = await ed()
  assert.ok(/\(version /.test(p.name), `copy name ${p.name}`)
  assert.equal(await win.locator('.project-name__dirty').count(), 1, 'copy is unsaved')
  assert.ok(fs.existsSync(savedPath), 'original untouched')
  log('versions ok', versionCount)

  // ---- PM-015: unsaved prompt (auto-save off): Cancel / Don't Save / Save
  await openSettings('general')
  await win.uncheck('[data-testid="pref-autosave"]')
  await closeSettings()
  await send('home')
  await win.waitForSelector('.unsaved-dialog')
  await win.click('.unsaved-dialog button:has-text("Cancel")')
  await win.waitForSelector('.unsaved-dialog', { state: 'detached' })
  assert.equal(await win.locator('.toolbar').count(), 1, 'Cancel stays in the editor')
  await send('home')
  await win.click('.unsaved-dialog button:has-text("Don’t Save")')
  await win.waitForSelector('.home')
  assert.ok(!fs.readdirSync(ALT).some((f) => /\(version /.test(f)), "Don't Save writes nothing")
  log('unsaved prompt (cancel / discard) ok')

  // ---- PM-018: Open Recent menu
  const recent = await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('open-recent').submenu.items.map((i) => i.label))
  assert.ok(recent.includes('Cover Test'), `recent menu: ${recent}`)
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('recent-0').click())
  await win.waitForSelector('.toolbar')
  assert.equal((await ed()).name, 'Cover Test')
  // Edit, then go home and Save from the prompt.
  await P(() => window.__clPreview.editor.getState().apply('rename track', (d) => { d.tracks[0].name = 'Saved-from-prompt' }))
  await send('home')
  await win.click('.unsaved-dialog .btn--primary')
  await win.waitForSelector('.home')
  assert.equal(JSON.parse(fs.readFileSync(savedPath, 'utf8')).tracks[0].name, 'Saved-from-prompt', 'Save from the prompt')
  await win.check('.home label:has-text("Auto-save") input')
  log('open recent + save from prompt ok')

  // ---- UI-005: dashboard card cover, sort, multi-select trash
  await win.waitForSelector('.project-card:has-text("Cover Test") .project-card__cover img')
  const coverSrc = await win.getAttribute('.project-card:has-text("Cover Test") .project-card__cover img', 'src')
  assert.ok(/Covers/.test(decodeURIComponent(coverSrc)), `card uses the chosen cover: ${coverSrc}`)
  for (const n of ['Zeta', 'Alpha']) {
    await win.click('[data-testid="home-new-16:9"]')
    await win.waitForSelector('.toolbar')
    await win.dblclick('.project-name')
    await win.fill('.project-name-input', n)
    await win.press('.project-name-input', 'Enter')
    await send('save')
    await win.waitForFunction(() => !document.querySelector('.project-name__dirty'))
    await send('home')
    await win.waitForSelector('.home')
  }
  await win.waitForSelector('.project-card:has-text("Alpha")')
  await win.selectOption('[data-testid="home-sort"]', 'name')
  const order = await win.$$eval('.project-card', (els) => els.map((e) => e.textContent))
  const idx = (n) => order.findIndex((t) => t.includes(n))
  assert.ok(idx('Alpha') < idx('Cover Test') && idx('Cover Test') < idx('Zeta'), `sorted by name: ${order}`)
  await win.click('.project-card:has-text("Alpha")', { modifiers: ['Control'] })
  await win.click('.project-card:has-text("Zeta")', { modifiers: ['Control'] })
  await win.waitForSelector('[data-testid="home-selection"]')
  await win.click('[data-testid="home-trash-selected"]')
  await win.click('[data-testid="home-trash-confirm"]')
  await win.waitForSelector('.project-card:has-text("Zeta")', { state: 'detached' })
  assert.equal(await win.locator('.project-card:has-text("Alpha")').count(), 0)
  assert.equal(await win.locator('.project-card:has-text("Cover Test")').count(), 1)
  log('home sort + multi-select trash ok')

  // ---- PF-004 / PF-005: preview quality + adaptive preview
  await win.click('.project-card:has-text("Cover Test")')
  await win.waitForSelector('.toolbar')
  // Wait for the preview canvas to settle at its laid-out size.
  let full = null
  await waitFor(async () => {
    const q = await P(() => window.__clPreview.quality())
    const same = full && q.backWidth === full.backWidth && q.backWidth > 100
    full = q
    await win.waitForTimeout(250)
    return same
  }, 'preview size settles')
  await openSettings('playback')
  await win.selectOption('[data-testid="pref-preview-quality"]', '0.25')
  await win.check('[data-testid="pref-adaptive-preview"]')
  await closeSettings()
  const quarter = await waitFor(async () => { const q = await P(() => window.__clPreview.quality()); return q.backWidth < full.backWidth * 0.4 ? q : null }, `quarter preview (full ${full.backWidth})`)
  assert.ok(quarter.backWidth >= full.backWidth * 0.2, `quarter size ${quarter.backWidth} vs ${full.backWidth}`)
  await openSettings('playback')
  await win.selectOption('[data-testid="pref-preview-quality"]', '1')
  await closeSettings()
  await waitFor(async () => (await P(() => window.__clPreview.quality())).backWidth === full.backWidth, 'full preview again')
  // Adaptive applies while playing: play, simulate slow frames, then stop → back to the user's setting.
  await P(() => window.__clPreview.editor.getState().setPlayhead(0))
  await win.click('.transport__play')
  const lvl = await P(() => window.__clPreview.feedAdaptive(new Array(30).fill(200)))
  assert.ok(lvl <= 0.5, `adaptive level ${lvl}`)
  await win.waitForSelector('[data-testid="adaptive-badge"]')
  await waitFor(async () => (await P(() => window.__clPreview.quality())).backWidth < full.backWidth * 0.6, 'adaptive lower resolution')
  await win.click('.transport__play')
  await waitFor(async () => { const q = await P(() => window.__clPreview.quality()); return q.level === 1 && q.backWidth === full.backWidth }, 'adaptive reset after stop')
  assert.equal(await win.locator('[data-testid="adaptive-badge"]').count(), 0)
  await openSettings('playback')
  await win.uncheck('[data-testid="pref-adaptive-preview"]')
  await closeSettings()
  log('preview quality + adaptive ok')

  // ---- PR-011: thumbnails pref
  await waitFor(async () => (await win.locator('.clip__thumb').count()) > 0, 'clip thumbnails', 30000)
  await openSettings('editing')
  await win.uncheck('[data-testid="pref-thumbnails"]')
  await closeSettings()
  assert.equal(await win.locator('.clip__thumb').count(), 0, 'thumbnails off')
  await openSettings('editing')
  await win.check('[data-testid="pref-thumbnails"]')
  await closeSettings()
  log('timeline prefs ok')

  // ---- MI-022: copy media into the project folder on import
  await openSettings('general')
  await win.check('[data-testid="pref-copy-media"]')
  await closeSettings()
  await mockOpen([path.join(MEDIA, 'photo2.png')])
  await win.click('text=Import')
  await waitFor(async () => Object.values((await ed()).media).some((m) => m.name === 'photo2.png'), 'photo2 imported')
  const copied = Object.values((await ed()).media).find((m) => m.name === 'photo2.png')
  assert.ok(copied.path.startsWith(path.join(ALT, 'Media')), `copied into the project folder: ${copied.path}`)
  assert.ok(fs.existsSync(copied.path) && fs.existsSync(path.join(MEDIA, 'photo2.png')))
  // Package project still works
  const PKG = path.join(SP, 'packages')
  fs.mkdirSync(PKG)
  await send('save')
  await mockOpen([PKG])
  await send('packageProject')
  await waitFor(() => fs.existsSync(path.join(PKG, 'Cover Test', 'Cover Test.cland')), 'package written', 30000)
  await waitFor(() => fs.existsSync(path.join(PKG, 'Cover Test', 'Media')) && fs.readdirSync(path.join(PKG, 'Cover Test', 'Media')).includes('photo2.png'), 'package media')
  log('copy media + package ok')

  assert.deepEqual(errors, [], errors.join('\n'))
  await app.close()
  console.log('2f-export e2e: all passed')
})().catch((e) => {
  console.error(e)
  if (errors.length) console.error('renderer errors:\n' + errors.join('\n'))
  process.exit(1)
})
