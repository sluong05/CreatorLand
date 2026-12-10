/**
 * E2E for stream 3b (preferences, accessibility, library and template
 * management): light / system theme (PR-010), reduced motion (PR-019), high
 * contrast + AA text tokens (PR-020), ruler slider + live timecode (PR-018),
 * F6 panel focus cycling (PR-021), default caption style (PR-022), hardware
 * decode / encode toggles that switch for real across a relaunch (PR-005),
 * auto-save interval writes the file in time (PR-006 / PM-007), timeline prefs
 * kept across a restart (PR-011), shift step + return to start (PR-012), reset
 * all settings (PR-014), proxy size + folder (PF-003), dashboard list view +
 * multi-select duplicate / trash (PM-003 / PM-004), remove unused media
 * (MI-013), starred media (MI-021), LUT rename / delete (CO-011), template
 * rename / duplicate / reorder (TP-005), template packs + presets files
 * (TP-023), and text fields in "Use template" (TP-007).
 *
 * Usage: npm run build && XDG_CONFIG_HOME=$(mktemp -d) xvfb-run -a node tests/e2e/3b-prefs.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-3b-'))
const HOME = path.join(SP, 'home')
const MEDIA = path.join(SP, 'media')
const OUT = path.join(SP, 'out')
const PROXIES = path.join(SP, 'MyProxies')
const LUTS = path.join(SP, 'Looks')
for (const d of [MEDIA, OUT, PROXIES, LUTS]) fs.mkdirSync(d, { recursive: true })
const ff = require('ffmpeg-static')
const fp = require('@ffprobe-installer/ffprobe').path
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const tag = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709']
run(['-f', 'lavfi', '-i', 'testsrc=size=1920x1080:rate=30:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-vf', 'format=yuv420p', ...tag, '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', path.join(MEDIA, 'big.mp4')])
run(['-f', 'lavfi', '-i', 'color=c=orange:s=400x300', '-frames:v', '1', path.join(MEDIA, 'photo1.png')])
run(['-f', 'lavfi', '-i', 'color=c=teal:s=300x300', '-frames:v', '1', path.join(MEDIA, 'photo2.png')])
run(['-f', 'lavfi', '-i', 'color=c=navy:s=300x300', '-frames:v', '1', path.join(MEDIA, 'photo3.png')])
const cube = (scale) => ['LUT_3D_SIZE 2', ...[0, 1].flatMap((b) => [0, 1].flatMap((g) => [0, 1].map((r) => `${r * scale} ${g} ${b}`)))].join('\n') + '\n'
fs.writeFileSync(path.join(LUTS, 'Warm.cube'), cube(1))
fs.writeFileSync(path.join(LUTS, 'Dim.cube'), cube(0.5))

const log = (...a) => console.log('STEP', ...a)
const env = {
  ...process.env,
  XDG_CONFIG_HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-3b-xdg-')),
  CREATORLAND_CACHE: path.join(SP, 'cache'),
  CREATORLAND_HOME: HOME
}
const USER_DATA = path.join(SP, 'userdata')
const SETTINGS_FILE = path.join(SP, 'State', 'settings', 'app-settings.json')
const probe = (file) => JSON.parse(execFileSync(fp, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file]).toString())
const errors = []

async function launch() {
  const app = await _electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', `--user-data-dir=${USER_DATA}`, '.'], env })
  const win = await app.firstWindow()
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error' && !/ERR_|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()) })
  win.on('dialog', (d) => void d.accept())
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 960))
  await win.waitForSelector('.home')
  const P = (fn, arg) => win.evaluate(fn, arg)
  const h = {
    app,
    win,
    P,
    send: (cmd) => app.evaluate(({ BrowserWindow }, cmd) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', cmd), cmd),
    mockOpen: (files) => app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, files),
    mockSave: (file) => app.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }) }, file),
    st: () => P(() => { const s = window.__clPreview.editor.getState(); return { project: s.project, playhead: s.playhead, snapping: s.snapping, pps: s.pxPerSecond, selection: s.selection.clipIds } }),
    openSettings: async (page) => {
      await P(() => window.dispatchEvent(new Event('creatorland:settings-dialog')))
      await win.waitForSelector('[data-testid="settings-dialog"]')
      await win.click(`[data-testid="settings-tab-${page}"]`)
    },
    closeSettings: async () => {
      await win.click('[aria-label="Close settings"]')
      await win.waitForSelector('[data-testid="settings-dialog"]', { state: 'detached' })
    },
    waitFor: async (fn, what, ms = 20000) => {
      const t0 = Date.now()
      for (;;) {
        const v = await fn()
        if (v) return v
        if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`)
        await win.waitForTimeout(150)
      }
    },
    libTab: async (label) => {
      await win.click(`.library__tab:has-text("${label}")`)
    },
    menu: async (selector, testId) => {
      await win.click(selector, { button: 'right' })
      await win.click(`[data-testid="${testId}"]`)
    },
    prefs: () => P(() => JSON.parse(localStorage.getItem('creatorland.prefs.v1') || '{}'))
  }
  return h
}

;(async () => {
  let h = await launch()
  let { app, win, P, waitFor, st } = h

  // ---------------------------------------------------------------- PR-010 theme
  await h.openSettings('general')
  const bg = () => P(() => getComputedStyle(document.body).backgroundColor)
  assert.equal(await bg(), 'rgb(11, 11, 15)', 'dark by default')
  await win.selectOption('[data-testid="pref-theme"]', 'light')
  await waitFor(async () => (await P(() => document.documentElement.dataset.theme)) === 'light', 'light theme')
  assert.equal(await bg(), 'rgb(233, 235, 240)', 'light background token')
  assert.equal(await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource), 'light', 'native theme follows')
  // Every text token is ≥ 4.5:1 on the panel backgrounds, in both themes (PR-020).
  const contrast = () =>
    P(() => {
      const cs = getComputedStyle(document.documentElement)
      const hex = (n) => cs.getPropertyValue(n).trim()
      const lum = (h) => {
        const v = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
        return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]
      }
      const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
      let min = 99
      // Text tokens and accent text on every background incl. hover/active bg-3/4 (re-audit PR-020).
      for (const t of ['--text-0', '--text-1', '--text-2', '--text-3', '--accent']) for (const b of ['--bg-0', '--bg-1', '--bg-2', '--bg-3', '--bg-4']) min = Math.min(min, ratio(hex(t), hex(b)))
      // Labels on accent fills (primary buttons: Export, AI, template CTAs), also brightened 8% on hover.
      const bright = (h) => '#' + [1, 3, 5].map((i) => Math.min(255, Math.round(parseInt(h.slice(i, i + 2), 16) * 1.08)).toString(16).padStart(2, '0')).join('')
      for (const f of ['--accent-fill-from', '--accent-fill-to', '--accent-fill']) min = Math.min(min, ratio(hex('--on-accent'), hex(f)), ratio(hex('--on-accent'), bright(hex(f))))
      return min
    })
  // The rendered primary button really paints the accent fill gradient (not the bright brand stops).
  const primaryFill = () =>
    P(() => {
      const b = document.querySelector('.btn--primary, .icon-btn--primary')
      return b ? getComputedStyle(b).backgroundImage : ''
    })
  const minLight = await contrast()
  await win.selectOption('[data-testid="pref-theme"]', 'system')
  await waitFor(async () => (await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)) === 'system', 'system theme source')
  const sysDark = await app.evaluate(({ nativeTheme }) => nativeTheme.shouldUseDarkColors)
  await waitFor(async () => (await P(() => document.documentElement.dataset.theme)) === (sysDark ? 'dark' : 'light'), 'system theme applied')
  await win.selectOption('[data-testid="pref-theme"]', 'dark')
  await waitFor(async () => (await P(() => document.documentElement.dataset.theme)) === 'dark', 'dark again')
  const minDark = await contrast()
  log('contrast min light', minLight.toFixed(2), 'dark', minDark.toFixed(2))
  assert.ok(minLight >= 4.5 && minDark >= 4.5, 'AA contrast for every text token, accent text and accent-button label')
  const fill = await primaryFill()
  assert.ok(!fill || (fill.includes('rgb(196, 55, 43)') && fill.includes('rgb(168, 31, 187)')), `primary buttons use the AA accent fill: ${fill}`)

  // ---------------------------------------------------------------- PR-020 high contrast, PR-019 reduced motion
  await win.check('[data-testid="pref-high-contrast"]')
  assert.equal(await P(() => document.documentElement.dataset.contrast), 'high')
  assert.notEqual(await P(() => getComputedStyle(document.documentElement).getPropertyValue('--text-3').trim()), '#9a9fb0', 'high contrast text')
  const minHigh = await contrast()
  log('contrast min high contrast', minHigh.toFixed(2))
  assert.ok(minHigh >= 4.5, 'high contrast keeps text and accent-button labels ≥ 4.5:1')
  await win.uncheck('[data-testid="pref-high-contrast"]')
  await win.selectOption('[data-testid="pref-reduce-motion"]', 'on')
  assert.equal(await P(() => document.documentElement.dataset.motion), 'reduce')
  assert.equal(await P(() => getComputedStyle(document.querySelector('[data-testid="pref-reset"]')).transitionDuration), '0s', 'no UI transitions')
  await h.closeSettings()
  log('theme / contrast / motion ok')

  // ---------------------------------------------------------------- editor with media
  await win.click('[data-testid="home-new-project"]')
  await win.waitForSelector('.toolbar')
  await h.mockOpen(['big.mp4', 'photo1.png', 'photo2.png', 'photo3.png'].map((f) => path.join(MEDIA, f)))
  await win.click('text=Import')
  await waitFor(async () => Object.values((await st()).project.media).filter((m) => m.duration > 0 || m.kind === 'image').length === 4, 'media imported', 30000)
  await win.dblclick('.media-card:has-text("big.mp4")')
  await waitFor(async () => Object.keys((await st()).project.clips).length >= 1, 'clip placed')

  // ---- PR-019: animated effect cards stay still until clicked
  await h.libTab('Effects')
  const animated = win.locator('.fx-card:has(.fx-card__badge:has-text("Animated"))').first()
  await animated.hover()
  await win.waitForTimeout(400)
  assert.equal(await win.locator('[data-testid="fx-card-live"]').count(), 0, 'no animation on hover with reduced motion')
  await P(() => window.__clPreview.editor.getState().clearSelection())
  await animated.click()
  await waitFor(async () => (await win.locator('[data-testid="fx-card-live"]').count()) === 1, 'animates after a click')
  await win.mouse.move(5, 5)
  await h.openSettings('general')
  await win.selectOption('[data-testid="pref-reduce-motion"]', 'off')
  await h.closeSettings()
  await animated.hover()
  await waitFor(async () => (await win.locator('[data-testid="fx-card-live"]').count()) === 1, 'animates on hover without reduced motion')
  await win.mouse.move(5, 5)
  log('reduced motion ok')

  // ---- PR-018: ruler slider + live timecode; clip and canvas names
  await P(() => { const s = window.__clPreview.editor.getState(); s.setPlaying(false); s.setPlayhead(1_000_000) })
  await waitFor(async () => (await win.getAttribute('[data-testid="timeline-ruler"]', 'aria-valuetext')) === '00:00:01:00 (1 second, frame 0)', 'ruler value text')
  assert.equal(await win.getAttribute('[data-testid="timeline-ruler"]', 'role'), 'slider')
  assert.equal(await win.getAttribute('[data-testid="timeline-ruler"]', 'aria-valuenow'), '1')
  await waitFor(async () => (await win.textContent('[data-testid="playhead-live"]')) === 'Playhead 00:00:01:00', 'live region')
  assert.match(await win.getAttribute('.clip', 'aria-label'), /^Video clip big\.mp4, starts at 0\.00 s, 2\.00 s long/)
  assert.equal(await win.getAttribute('[data-testid="preview-canvas"]', 'aria-label'), 'Video preview')

  // ---- PR-021: F6 / Shift+F6 cycle panels
  await P(() => document.activeElement && document.activeElement.blur())
  const panel = () => P(() => document.activeElement && document.activeElement.closest('section.panel')?.getAttribute('aria-label'))
  const seq = []
  for (let i = 0; i < 5; i++) {
    await win.keyboard.press('F6')
    seq.push(await panel())
  }
  assert.deepEqual(seq, ['Library', 'Preview', 'Properties', 'Timeline', 'Library'], `F6 order ${seq}`)
  await win.keyboard.press('Shift+F6')
  assert.equal(await panel(), 'Timeline', 'Shift+F6 goes back')
  await P(() => document.activeElement && document.activeElement.blur())
  log('a11y ok')

  // ---- PR-012: shift step in frames, return to start when stopped
  await h.openSettings('playback')
  await win.selectOption('[data-testid="pref-shift-step-unit"]', 'frames')
  assert.equal(await win.inputValue('[data-testid="pref-shift-step"]'), '5')
  await win.check('[data-testid="pref-stop-returns"]')
  await h.closeSettings()
  await P(() => window.__clPreview.editor.getState().setPlayhead(0))
  await win.keyboard.press('Shift+ArrowRight')
  const fps = (await st()).project.settings.fps
  assert.equal((await st()).playhead, Math.round((5 * 1e6) / fps), '⇧→ moves 5 frames')
  await win.keyboard.press('Shift+ArrowLeft')
  assert.equal((await st()).playhead, 0)
  await P(() => window.__clPreview.editor.getState().setPlayhead(200_000))
  await win.keyboard.press('Space')
  await waitFor(async () => (await st()).playhead > 400_000, 'playing')
  await win.keyboard.press('Space')
  await waitFor(async () => (await st()).playhead === 200_000, 'back to where playing started')
  log('navigation prefs ok')

  // ---- PR-022: default caption style used by auto captions and subtitle import
  await h.openSettings('editing')
  await win.selectOption('[data-testid="pref-caption-style"]', 'pop-green')
  await h.closeSettings()
  // (The AI panel's caption style select needs a speech model, which this e2e does not install.)
  fs.writeFileSync(path.join(SP, 'subs.srt'), '1\n00:00:00,000 --> 00:00:01,000\nHello there\n')
  await h.libTab('Text')
  await h.mockOpen([path.join(SP, 'subs.srt')])
  await win.click('[aria-label="Import SRT"]')
  const sub = await waitFor(async () => Object.values((await st()).project.clips).find((c) => c.type === 'text' && c.text.content === 'Hello there'), 'subtitle imported')
  assert.equal(sub.text.fontWeight, 900, 'imported subtitles take the caption style (Pop: weight 900)')
  assert.equal(sub.text.uppercase, true)
  await P((id) => window.__clPreview.editor.getState().apply('rm', (p) => { const t = p.clips[id].trackId; delete p.clips[id]; p.tracks = p.tracks.filter((x) => x.id !== t) }), sub.id)
  log('caption style ok')

  // ---- PF-003: proxy size and folder
  await h.openSettings('playback')
  await win.selectOption('[data-testid="pref-proxy-resolution"]', '720')
  await h.mockOpen([PROXIES])
  await win.click('[data-testid="pref-proxy-folder-change"]')
  await waitFor(async () => (await win.textContent('[data-testid="pref-proxy-folder"]')).includes('MyProxies'), 'proxy folder shown')
  await h.closeSettings()
  await h.libTab('Media')
  await h.menu('.media-card:has-text("big.mp4")', 'media-menu-favorite')
  await win.click('.media-card:has-text("big.mp4")', { button: 'right' })
  await win.click('text=Create proxy for smoother preview')
  const proxied = await waitFor(async () => Object.values((await st()).project.media).find((m) => m.proxyPath), 'proxy made', 90000)
  assert.ok(proxied.proxyPath.startsWith(PROXIES), `proxy in the chosen folder: ${proxied.proxyPath}`)
  const pv = probe(proxied.proxyPath).streams.find((s) => s.codec_type === 'video')
  assert.equal(pv.height, 720, '720p proxy')
  assert.equal(pv.width, 1280, '1280 px wide')
  log('proxy prefs ok')

  // ---- MI-021: starred media (set above from the card menu) + favourites filter
  assert.equal(proxied.favorite, true, 'starred from the menu')
  await win.selectOption('[aria-label="Filter media"]', 'favorites')
  await waitFor(async () => (await win.locator('.media-card').count()) === 1, 'favourites filter')
  await win.selectOption('[aria-label="Filter media"]', 'all')
  await win.locator('.media-card:has-text("photo1.png")').hover()
  await win.click('.media-card:has-text("photo1.png") [data-testid="media-star"]')
  await waitFor(async () => Object.values((await st()).project.media).filter((m) => m.favorite).length === 2, 'two starred')
  log('favourites ok')

  // ---- MI-013: remove all unused media (one undo step)
  const mediaCount = async () => Object.keys((await st()).project.media).length
  assert.equal(await mediaCount(), 4)
  await win.click('[data-testid="media-remove-all-unused"]')
  await waitFor(async () => (await mediaCount()) === 1, 'unused removed')
  await P(() => window.__clPreview.editor.getState().undo())
  assert.equal(await mediaCount(), 4, 'undo restores them')
  log('remove unused ok')

  // ---- CO-011: rename / delete one imported LUT
  await h.libTab('Filters')
  await h.mockOpen([LUTS])
  await win.click('[data-testid="import-pack-luts"]')
  await win.waitForSelector('[data-testid="lut-Warm"]')
  const clipId = Object.keys((await st()).project.clips)[0]
  await P((id) => window.__clPreview.editor.getState().select([id]), clipId)
  await win.click('[data-testid="lut-Warm"]')
  // Imported LUTs are referenced by a stable id (CO-011 batch 4), which a rename keeps.
  await waitFor(async () => /^user:#/.test(((await st()).project.clips[clipId].visual.filter || {}).presetId || ''), 'LUT applied')
  const warmId = (await st()).project.clips[clipId].visual.filter.presetId
  await h.menu('[data-testid="lut-Warm"]', 'lut-menu-rename')
  await win.fill('[data-testid="lut-rename-input"]', 'Golden hour')
  await win.press('[data-testid="lut-rename-input"]', 'Enter')
  await win.waitForSelector('[data-testid="lut-Golden hour"]')
  await waitFor(async () => (await P(() => window.creatorland.library.listPacks('luts')))[0].files.some((f) => f.name === 'Golden hour.cube'), 'renamed on disk')
  assert.equal((await st()).project.clips[clipId].visual.filter.presetId, warmId, 'clip keeps the LUT through the rename (stable id)')
  await h.menu('[data-testid="lut-Dim"]', 'lut-menu-delete')
  await win.waitForSelector('[data-testid="lut-Dim"]', { state: 'detached' })
  assert.equal(await win.locator('[data-testid="lut-Golden hour"]').count(), 1, 'other LUT kept')
  log('LUT management ok')

  // ---- PR-011: timeline prefs (snapping kept across restart below; waveforms, default zoom)
  await h.openSettings('editing')
  await win.uncheck('[data-testid="pref-waveforms"]')
  await win.selectOption('[data-testid="pref-default-zoom"]', '100')
  await win.uncheck('[data-testid="pref-follow-playhead"]')
  await h.closeSettings()
  assert.equal(await win.locator('.clip__wave').count(), 0, 'waveforms off')
  await win.keyboard.press('n') // snapping off from the timeline shortcut
  await waitFor(async () => (await h.prefs()).snappingDefault === false, 'snapping remembered')

  // ---- PR-005: hardware encoding / decoding
  await h.openSettings('export')
  await win.uncheck('[data-testid="pref-hw-encode"]')
  await h.openSettings('playback')
  await win.uncheck('[data-testid="pref-hw-decode"]')
  await win.waitForSelector('[data-testid="pref-relaunch"]')
  assert.equal(JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')).hardwareDecoding, false, 'saved for the next launch')
  await h.closeSettings()
  await h.send('export')
  await win.waitForSelector('[data-testid="export-hardware"]')
  assert.equal(await win.isChecked('[data-testid="export-hardware"]'), false, 'export dialog starts with software encoding')
  await win.click('.export-close')
  await win.waitForSelector('[data-testid="export-dialog"]', { state: 'detached' })

  // ---- PR-006 / PM-007: a 10 s auto-save interval writes the edit within the
  // interval plus one 5 s background tick (RECOVERY_MS), i.e. well before the 30 s default.
  await h.openSettings('general')
  await win.selectOption('[data-testid="pref-autosave-interval"]', '10')
  await h.closeSettings()
  await h.send('save')
  const savedPath = await waitFor(() => P(() => { const s = window.__clPreview.editor.getState(); return s.revision === s.savedRevision && s.projectPath }), 'saved once')
  await P(() => window.__clPreview.editor.getState().apply('rename track', (d) => { d.tracks[0].name = 'Autosaved-3b' }))
  const t0 = Date.now()
  await waitFor(() => fs.readFileSync(savedPath, 'utf8').includes('Autosaved-3b'), 'auto-saved', 20000)
  const took = Date.now() - t0
  log('auto-save took', took, 'ms')
  assert.ok(took >= 4000, `not saved at once: the interval counts from the last save (${took} ms)`)
  assert.ok(took <= 16500, `edit on disk within 10 s + one tick (${took} ms)`)

  // ---------------------------------------------------------------- templates (TP-005 / TP-007 / TP-023)
  await h.libTab('Text')
  await P(() => window.__clPreview.editor.getState().setPlayhead(0))
  await win.click('[data-testid="text-preset-title"]')
  const titleId = await waitFor(async () => Object.values((await st()).project.clips).find((c) => c.type === 'text')?.id, 'title added')
  await P((id) => window.__clPreview.editor.getState().select([id]), titleId)
  await win.fill('.text-lib__save input', 'Guest card')
  await win.click('.text-lib__save button:has-text("Save")')
  const textCard = '.template-card:has-text("Guest card")'
  await win.waitForSelector(textCard)
  await h.menu(textCard, 'text-tpl-duplicate')
  await win.waitForSelector('.template-card:has-text("Guest card copy")')
  await h.menu('.template-card:has-text("Guest card copy")', 'text-tpl-rename')
  await win.fill('[data-testid="text-tpl-rename-input"]', 'Name strap')
  await win.press('[data-testid="text-tpl-rename-input"]', 'Enter')
  await win.waitForSelector('.template-card:has-text("Name strap")')
  await h.menu('.template-card:has-text("Name strap")', 'text-tpl-first')
  await waitFor(async () => {
    const names = await win.$$eval('.template-card .template-card__name', (els) => els.map((e) => e.textContent))
    return names.indexOf('Name strap') >= 0 && names.indexOf('Name strap') < names.indexOf('Guest card')
  }, 'moved to front')
  log('text templates ok')

  // Edit template from the whole timeline (video placeholder + title text field).
  await P(() => window.__clPreview.editor.getState().clearSelection())
  await h.libTab('Templates')
  await win.fill('[data-testid="tpl-name"]', 'My intro')
  await win.click('[data-testid="tpl-save"]')
  await win.waitForSelector('[data-testid="tpl-card"]:has-text("My intro")')
  await h.menu('[data-testid="tpl-card"]:has-text("My intro")', 'tpl-menu-duplicate')
  await win.waitForSelector('[data-testid="tpl-card"]:has-text("My intro copy")')
  const cards = () => win.$$eval('[data-testid="tpl-card"]', (els) => els.map((e) => e.textContent))
  const before = await cards()
  assert.ok(before.findIndex((t) => t.includes('My intro copy')) === before.findIndex((t) => t.includes('My intro') && !t.includes('copy')) + 1, `copy right after the original: ${before}`)
  await h.menu('[data-testid="tpl-card"]:has-text("My intro copy")', 'tpl-menu-first')
  await waitFor(async () => (await cards())[0].includes('My intro copy'), 'copy first')
  await h.menu('[data-testid="tpl-card"]:has-text("My intro copy")', 'tpl-menu-later')
  await waitFor(async () => (await cards())[1].includes('My intro copy'), 'copy moved later')
  // TP-023: export as a pack, delete, import back with media.
  const pack = path.join(OUT, 'My intro.cltemplatepack')
  await h.mockSave(pack)
  await h.menu('[data-testid="tpl-card"]:has-text("My intro copy")', 'tpl-menu-export')
  await waitFor(() => fs.existsSync(pack), 'pack written')
  await win.click('[data-testid="tpl-card"]:has-text("My intro copy")', { button: 'right' })
  await win.click('[role="menuitem"]:has-text("Delete template")')
  await waitFor(async () => (await cards()).length === 1, 'deleted')
  await h.mockOpen([pack])
  await win.click('[data-testid="tpl-import"]')
  await waitFor(async () => (await cards()).length === 2, 'imported')
  const imported = await P(async () => (await window.creatorland.editTemplates.list()).value.find((t) => t.name === 'My intro copy'))
  const im = Object.values(imported.project.media)
  assert.ok(im.length >= 1 && im.every((m) => !m.missing && m.path.includes(path.join('Edit Templates', 'Media'))), 'imported with its media present')
  // TP-007: "Use template" with a new title.
  await win.click('[data-testid="tpl-card"]:has-text("My intro copy") .tpl-card__main')
  await win.waitForSelector('[data-testid="tpl-apply-texts"]')
  await win.fill('[data-testid="tpl-apply-text"]', 'Match day')
  await win.click('[data-testid="tpl-apply-confirm"]')
  await waitFor(async () => Object.values((await st()).project.clips).some((c) => c.type === 'text' && c.text.content === 'Match day'), 'title reads Match day')
  log('edit templates ok')

  // TP-023: presets file (text templates, styles, colour + export presets).
  const presets = path.join(OUT, 'mine.clpresets')
  await h.mockSave(presets)
  await h.openSettings('export')
  await win.click('[data-testid="presets-export"]')
  await waitFor(() => fs.existsSync(presets), 'presets file written')
  const pf = JSON.parse(fs.readFileSync(presets, 'utf8'))
  assert.equal(pf.format, 'creatorland-presets')
  assert.deepEqual(pf.textTemplates.map((t) => t.name).sort(), ['Guest card', 'Name strap'])
  await h.mockOpen([presets])
  await win.click('[data-testid="presets-import"]')
  await waitFor(async () => (await P(async () => (await window.creatorland.text.listTemplates()).length)) === 4, 'text templates imported as copies')
  await h.closeSettings()
  log('presets files ok')

  await h.send('save')
  await waitFor(async () => !(await P(() => window.__clPreview.editor.getState().project && document.querySelector('.project-name__dirty'))), 'saved')
  const projectPath = await P(() => window.__clPreview.editor.getState().projectPath)
  await app.close()

  // ================================================================ relaunch
  h = await launch()
  ;({ app, win, P, waitFor, st } = h)
  assert.equal(await app.evaluate(({ app }) => app.commandLine.hasSwitch('disable-accelerated-video-decode')), true, 'software decoding this launch')
  assert.equal((await P(() => window.creatorland.appSettings.get())).hardwareDecodingActive, false)
  assert.equal((await h.prefs()).snappingDefault, false)
  // TP-005: the renamed template is still renamed after a restart.
  const tplNames = await P(async () => (await window.creatorland.text.listTemplates()).map((t) => t.name))
  assert.ok(tplNames.includes('Name strap') && !tplNames.includes('Guest card copy'), `renamed template kept: ${tplNames}`)
  // Open the project again: snapping still off, default zoom, favourites kept.
  await win.click(`.project-card[data-project-path="${projectPath}"] .project-card__cover`)
  await win.waitForSelector('.toolbar')
  const s2 = await st()
  assert.equal(s2.snapping, false, 'snapping still off after a restart')
  assert.equal(s2.pps, 100, 'default zoom applied on open')
  assert.equal(Object.values(s2.project.media).filter((m) => m.favorite).length, 2, 'stars kept after save and reopen')
  await h.libTab('Media')
  await win.selectOption('[aria-label="Filter media"]', 'favorites')
  await waitFor(async () => (await win.locator('.media-card').count()) === 2, 'favourites filter after reopen')
  // Plays and exports with software decoding.
  await P(() => { const s = window.__clPreview.editor.getState(); s.setPlayhead(0); s.setPlaying(true) })
  await waitFor(async () => (await st()).playhead > 300_000, 'plays with software decoding')
  await P(() => window.__clPreview.editor.getState().setPlaying(false))
  const out = path.join(OUT, 'sw.mp4')
  await h.mockSave(out)
  const r = await P(async () => {
    const p = window.__clExport.project()
    const s = { ...window.__clExport.defaults(0, 1_000_000) }
    const outPath = await window.creatorland.export.chooseOutput('sw', s.format)
    return window.creatorland.export.start(p, { ...s, outputPath: outPath })
  })
  assert.ok(r.ok, r.error)
  await waitFor(async () => (await P(async () => (await window.creatorland.export.list()).history.find((j) => j.name === 'sw.mp4')))?.state === 'done', 'software-decoded export', 180000)
  assert.ok(probe(out).streams.some((s) => s.codec_type === 'video'), 'exported video')
  log('relaunch: decoding / timeline / favourites ok')

  // ---------------------------------------------------------------- PM-003 / PM-004 dashboard
  await h.send('home')
  await win.waitForSelector('.home')
  for (let i = 0; i < 2; i++) await P((p) => window.creatorland.project.duplicate(p), projectPath)
  await h.send('home')
  await win.click('[data-testid="home-view-list"]')
  await win.waitForSelector('[data-testid="project-grid"][data-view="list"]')
  const nCards = () => win.locator('.project-card').count()
  await waitFor(async () => (await nCards()) === 3, 'three projects')
  const row = win.locator('.project-card').first()
  assert.match(await row.locator('[data-col="duration"]').textContent(), /\d/, 'list shows duration')
  assert.match(await row.locator('[data-col="modified"]').textContent(), /\d/, 'list shows the modified date')
  assert.equal(await P(() => localStorage.getItem('creatorland.home.view')), 'list')
  await win.locator('.project-card').nth(0).click({ modifiers: ['Control'] })
  await win.locator('.project-card').nth(1).click({ modifiers: ['Control'] })
  await win.click('[data-testid="home-duplicate-selected"]')
  await waitFor(async () => (await nCards()) === 5, 'duplicated two')
  for (let i = 0; i < 3; i++) await win.locator('.project-card').nth(i).click({ modifiers: ['Control'] })
  await win.click('[data-testid="home-trash-selected"]')
  await win.click('[data-testid="home-trash-confirm"]')
  await waitFor(async () => (await nCards()) === 2, 'trashed three')
  log('dashboard ok')

  // ---------------------------------------------------------------- PR-014 reset everything
  await P(() => localStorage.setItem('creatorland.shortcuts.v1', JSON.stringify({ playPause: ['X'] })))
  await P(() => localStorage.setItem('creatorland.layout.v1', JSON.stringify({ leftWidth: 500, rightWidth: 300, timelineHeight: 250 })))
  await h.openSettings('general')
  await win.selectOption('[data-testid="pref-theme"]', 'light')
  await win.click('[data-testid="pref-reset"]')
  await win.click('[data-testid="pref-reset-confirm"]')
  await waitFor(async () => (await P(() => document.documentElement.dataset.theme)) === 'dark', 'theme reset')
  const after = await P(() => ({ prefs: JSON.parse(localStorage.getItem('creatorland.prefs.v1')), shortcuts: JSON.parse(localStorage.getItem('creatorland.shortcuts.v1') || 'null'), layout: JSON.parse(localStorage.getItem('creatorland.layout.v1')), view: localStorage.getItem('creatorland.home.view') }))
  assert.equal(after.prefs.theme, 'dark')
  assert.equal(after.prefs.snappingDefault, true)
  assert.equal(after.prefs.shiftStepUnit, 'seconds')
  assert.deepEqual(after.shortcuts && after.shortcuts.playPause, ['Space'], 'shortcuts back to defaults')
  assert.deepEqual(after.layout, { leftWidth: 320, rightWidth: 320, timelineHeight: 300 }, 'layout back to defaults')
  assert.equal(after.view, null, 'dashboard view pref cleared')
  const main = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'))
  assert.deepEqual(main, { hardwareDecoding: true, proxyFolder: null, theme: 'dark' }, 'main-process settings reset')
  assert.equal(await win.isChecked('[data-testid="pref-high-contrast"]'), false)
  await h.closeSettings()
  log('reset ok')

  assert.deepEqual(errors, [], errors.join('\n'))
  await app.close()
  console.log('3b-prefs e2e OK')
})().catch((e) => {
  console.error(e)
  console.error(errors.join('\n'))
  process.exit(1)
})
