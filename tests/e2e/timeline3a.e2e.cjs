/**
 * Stream 3A timeline / keyboard / player features, end to end in the real app:
 *  0. UI-024 welcome card on the first launch; Help › Getting started;
 *  1. VE-042 bring to front / send backward (keys + Arrange menu), one undo step;
 *  2. VE-026 Move to main track (ripple insert) and back to an overlay track;
 *  3. VE-041 duration field: a photo becomes exactly 2.5 s, ripple mode pushes the next clip;
 *  4. VE-044 ⌥-drag a clip's end: 4 s → 2 s makes it 2×;
 *  5. TR-023 In animation ramp on the clip, drag its grip to change the length;
 *  6. TL-043 filter badge appears and goes away;
 *  7. TL-034 clip marker moves with the clip; KB-029 ⌥M next colour; KB-030 ⇧M / ⌥⇧M;
 *  8. KB-024 volume keys (10 × +0.1 dB = +1 dB in one undo step); KB-025 ⌘R shows Speed;
 *  9. KB-005 ⇧→ steps 10 frames with the Settings option; KB-021 ⌘⇧A deselects; TL-050 track height;
 * 10. TL-031 ⌥-wheel scrolls sideways; TL-052 selecting an off-screen clip scrolls to it;
 * 11. KB-033 player zoom keys; KB-034 rulers + a guide dragged from the ruler (saved, undoable);
 * 12. KB-038 F6 cycles panel focus;
 * 13. UI-016 delete track → toast Undo restores it;
 * 14. PM-014 history: click the 3rd entry undoes 3 steps, redo works;
 * 15. KB-002 reassign a taken key; KB-039 menu accelerators / checkmarks follow the map;
 * 16. UI-007 transitions search; PF-016 fps meter; EX-015 snapshot PNG;
 * 17. UI-023 window size restored after relaunch.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/timeline3a.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-tl3a-e2e-'))
const HOME = path.join(SP, 'home')
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const log = (...a) => console.log('STEP', ...a)
const F = (n) => path.join(SP, n)
const tag = ['-vf', 'format=yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709']
run(['-f', 'lavfi', '-i', 'testsrc=s=320x180:r=30:d=4', '-f', 'lavfi', '-i', 'sine=f=330:d=4', ...tag, '-c:v', 'libx264', '-c:a', 'aac', '-shortest', F('main.mp4')])
run(['-f', 'lavfi', '-i', 'smptebars=s=320x180:r=30:d=2', ...tag, '-c:v', 'libx264', F('ins.mp4')])
run(['-f', 'lavfi', '-i', 'color=c=red:s=200x200', '-frames:v', '1', F('pic.png')])
const S = (s) => Math.round(s * 1_000_000)
const FRAME = Math.round(1e6 / 30)

const launch = () =>
  _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.', `--user-data-dir=${F('userData')}`],
    env: { ...process.env, CREATORLAND_CACHE: F('cache'), CREATORLAND_HOME: HOME, XDG_CONFIG_HOME: F('xdg') }
  })

;(async () => {
  let app = await launch()
  let win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => {
    if (m.type() === 'error') errors.push('console: ' + m.text())
  })
  // ---- 0. First launch: welcome card on the home screen.
  await win.waitForSelector('button[data-testid="home-new-project"]', { timeout: 15000 })
  await win.waitForSelector('[data-testid="welcome-card"]', { timeout: 5000 })
  await win.click('[data-testid="welcome-open"]')
  await win.waitForSelector('[data-testid="getting-started"]')
  await win.keyboard.press('Escape')
  await win.waitForSelector('[data-testid="getting-started"]', { state: 'detached' })
  assert.equal(await win.locator('[data-testid="welcome-card"]').count(), 0, 'welcome card shown once')
  await win.click('button[data-testid="home-new-project"]')
  await win.waitForSelector('.toolbar')
  await win.addStyleTag({ content: '.toasts { pointer-events: none !important; }' })
  const P = (fn, arg) => win.evaluate(fn, arg)
  const menu = (cmd) => app.evaluate(({ BrowserWindow }, cmd) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', cmd), cmd)
  await menu('gettingStarted')
  await win.waitForSelector('[data-testid="getting-started"]')
  await win.keyboard.press('Escape')
  log('welcome card + getting started ok')

  await app.evaluate(({ dialog }, files) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files })
  }, ['main.mp4', 'ins.mp4', 'pic.png'].map(F))
  await win.click('text=Import')
  await win.waitForFunction(() => {
    const m = Object.values(window.__clPreview.editor.getState().project.media)
    return m.length === 3 && m.every((x) => x.width > 0)
  }, null, { timeout: 30000 })
  const ed = (fn, arg) => P(fn, arg)
  const setPlayhead = (t) => ed((t) => window.__clPreview.editor.getState().setPlayhead(t), t)
  const select = (ids) => ed((ids) => window.__clPreview.editor.getState().select(ids, { expandGroups: false }), ids)
  const undo = () => ed(() => window.__clPreview.editor.getState().undo())
  const blur = () => P(() => document.activeElement && document.activeElement.blur && document.activeElement.blur())
  const press = async (key) => {
    await blur()
    await win.keyboard.press(key)
  }
  const clips = () =>
    ed(() => {
      const p = window.__clPreview.editor.getState().project
      return Object.values(p.clips)
        .map((c) => ({ id: c.id, name: p.media[c.mediaId] ? p.media[c.mediaId].name : c.name, type: c.type, track: p.tracks.findIndex((t) => t.id === c.trackId), start: c.start, duration: c.duration, speed: c.speed, markers: c.markers }))
        .sort((a, b) => a.track - b.track || a.start - b.start)
    })
  const st = () => ed(() => {
    const s = window.__clPreview.editor.getState()
    return { playhead: s.playhead, selection: s.selection.clipIds, tracks: s.project.tracks.length, pps: s.pxPerSecond, past: s.history.past.length }
  })
  const addAt = async (name, t) => {
    const n = await ed(() => Object.keys(window.__clPreview.editor.getState().project.clips).length)
    await setPlayhead(t)
    await win.dblclick(`.media-card:has-text("${name}")`)
    await win.waitForFunction((n) => Object.keys(window.__clPreview.editor.getState().project.clips).length === n + 1, n)
  }
  const byName = async (n) => (await clips()).find((c) => c.name === n)

  // Main = [A 0-4][B 4-8]; OV (ins.mp4, 1-3 s) on Video 2; PIC (pic.png, 1-6 s) on Video 3 above it.
  await addAt('main.mp4', 0)
  await addAt('main.mp4', S(4))
  await win.click('button:has-text("Video track")')
  await win.click('button:has-text("Video track")')
  await addAt('ins.mp4', S(20))
  await addAt('pic.png', S(30))
  await ed(() =>
    window.__clPreview.editor.getState().apply('setup', (p) => {
      const ov = Object.values(p.clips).find((x) => p.media[x.mediaId].name === 'ins.mp4')
      const pic = Object.values(p.clips).find((x) => p.media[x.mediaId].name === 'pic.png')
      ov.trackId = p.tracks[1].id
      ov.start = 1_000_000
      pic.trackId = p.tracks[0].id
      pic.start = 1_000_000
    })
  )
  await ed(() => window.__clPreview.editor.getState().setZoom(60))
  let L = await clips()
  const mainIdx = L.find((c) => c.name === 'main.mp4').track
  const [A, B] = L.filter((c) => c.track === mainIdx)
  const OV = await byName('ins.mp4')
  const PIC = await byName('pic.png')
  assert.deepEqual([OV.track, PIC.track], [1, 0])
  log('timeline built')

  // ---- 1. VE-042 layer order.
  await select([OV.id])
  await press('Control+Alt+BracketRight')
  let ov = await byName('ins.mp4')
  let pic = await byName('pic.png')
  assert.ok(ov.track < pic.track, `bring to front puts the overlay above the photo (${ov.track} < ${pic.track})`)
  assert.equal(ov.start, S(1), 'keeps its time')
  await undo()
  assert.equal((await byName('ins.mp4')).track, 1, 'one undo step')
  await select([PIC.id])
  await win.click(`.clip[data-clip-id="${PIC.id}"]`, { button: 'right' })
  await win.hover('[data-testid="clip-menu-arrange"]')
  await win.click('[data-testid="clip-menu-send-backward"]')
  pic = await byName('pic.png')
  ov = await byName('ins.mp4')
  assert.ok(pic.track > ov.track && pic.track < (await byName('main.mp4')).track + 1, 'send backward puts the photo under the overlay, above main')
  await undo()
  log('layer order ok')

  // ---- 2. VE-026 move to main / overlay.
  await select([OV.id])
  await win.click(`.clip[data-clip-id="${OV.id}"]`, { button: 'right' })
  await win.click('[data-testid="clip-menu-to-main"]')
  L = await clips()
  const mainNow = L.find((c) => c.id === A.id).track
  ov = L.find((c) => c.id === OV.id)
  assert.equal(ov.track, mainNow, 'on the main track')
  assert.equal(ov.start, 0, 'inserted at the nearer edge of A (1 s → 0)')
  assert.equal(L.find((c) => c.id === A.id).start, S(2), 'A pushed right by 2 s')
  assert.equal(L.find((c) => c.id === B.id).start, S(6), 'B pushed right by 2 s')
  await win.click(`.clip[data-clip-id="${OV.id}"]`, { button: 'right' })
  await win.click('[data-testid="clip-menu-to-overlay"]')
  ov = await byName('ins.mp4')
  assert.notEqual(ov.track, (await clips()).find((c) => c.id === A.id).track, 'back on an overlay track')
  await undo()
  await undo()
  assert.deepEqual((await byName('ins.mp4')).track, 1, 'undo restores')
  log('main/overlay ok')

  // ---- 3. VE-041 duration field (ripple).
  await ed(() => window.__clPreview.editor.getState().setRippleMode(true))
  await select([PIC.id])
  await win.click('[data-testid="prop-clip-duration"]')
  await win.fill('[data-testid="prop-clip-duration-input"]', '2.5')
  await win.keyboard.press('Enter')
  await win.waitForFunction((id) => window.__clPreview.editor.getState().project.clips[id].duration === 2_500_000, PIC.id)
  await undo()
  // Ripple: B follows A's new end.
  await select([A.id])
  await win.click('[data-testid="prop-clip-duration"]')
  await win.fill('[data-testid="prop-clip-duration-input"]', '3')
  await win.keyboard.press('Enter')
  L = await clips()
  assert.equal(L.find((c) => c.id === A.id).duration, S(3))
  assert.equal(L.find((c) => c.id === B.id).start, S(3), 'ripple mode pulls B to A’s end')
  await undo()
  await ed(() => window.__clPreview.editor.getState().setRippleMode(false))
  log('duration field ok')

  // ---- 4. VE-044 ⌥-drag the end of B (4 s → 2 s) = 2×.
  await select([B.id])
  await win.waitForSelector(`.clip.is-selected[data-clip-id="${B.id}"]`)
  const pps = (await st()).pps
  const hb = await win.locator(`.clip[data-clip-id="${B.id}"] .clip__handle--end`).boundingBox()
  await win.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2)
  await win.keyboard.down('Alt')
  await win.mouse.down()
  await win.mouse.move(hb.x + hb.width / 2 - 2 * pps, hb.y + hb.height / 2, { steps: 10 })
  await win.mouse.up()
  await win.keyboard.up('Alt')
  const b2 = (await clips()).find((c) => c.id === B.id)
  assert.ok(Math.abs(b2.duration - S(2)) <= FRAME, `B now ~2 s (${b2.duration})`)
  assert.ok(Math.abs(b2.speed - 2) < 0.05, `speed ~2× (${b2.speed})`)
  assert.match(await win.locator(`.clip[data-clip-id="${B.id}"] .clip__badge`).first().innerText(), /2(\.0\d)?×/)
  await undo()
  assert.equal((await clips()).find((c) => c.id === B.id).speed, 1, 'one undo step')
  log('speed by drag ok')

  // ---- 5. TR-023 animation ramp.
  await ed((id) => window.__clPreview.editor.getState().apply('anim', (p) => void (p.clips[id].visual.animationIn = { preset: 'fade', duration: 1_000_000 })), PIC.id)
  await select([PIC.id])
  const ramp = win.locator(`.clip[data-clip-id="${PIC.id}"] [data-testid="clip-anim-in"]`)
  await ramp.waitFor()
  assert.ok(Math.abs(Number(await ramp.getAttribute('data-width')) - pps) <= 1, '1 s ramp is 1 s wide')
  // hover() waits until the grip is stable and actually receives the pointer (the selected
  // clip re-lays out on a slow runner), then the box is read at that settled position.
  const gripLoc = win.locator(`.clip[data-clip-id="${PIC.id}"] [data-testid="clip-anim-in-grip"]`)
  await gripLoc.hover()
  const grip = await gripLoc.boundingBox()
  const pastBefore = (await st()).past
  await win.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
  await win.mouse.down()
  await win.mouse.move(grip.x + grip.width / 2 + pps, grip.y + grip.height / 2, { steps: 6 })
  await win.mouse.up()
  const animD = await ed((id) => window.__clPreview.editor.getState().project.clips[id].visual.animationIn.duration, PIC.id)
  if (Math.abs(animD - S(2)) > FRAME) {
    const diag = await P(([x, y]) => {
      const el = document.elementFromPoint(x, y)
      const ls = {}
      for (let i = 0; i < localStorage.length; i++) ls[localStorage.key(i)] = localStorage.getItem(i === -1 ? '' : localStorage.key(i)).slice(0, 80)
      return { hit: el && `${el.tagName}.${el.className} ${el.getAttribute('data-testid') || ''} in ${el.closest('.clip')?.getAttribute('data-clip-id')}`, ls }
    }, [grip.x + grip.width / 2, grip.y + grip.height / 2])
    console.log('GRIP DIAG', JSON.stringify({ pic: PIC.id, grip, pps, past: (await st()).past, pastBefore, diag }))
  }
  assert.ok(Math.abs(animD - S(2)) <= FRAME, `dragging the grip makes it ~2 s (${animD})`)
  assert.equal((await st()).past, pastBefore + 1, 'one undo step for the drag')
  log('animation ramp ok')

  // ---- 6. TL-043 badges.
  await ed((id) => window.__clPreview.editor.getState().apply('filter', (p) => void (p.clips[id].visual.filter = { presetId: 'warm', intensity: 1 })), PIC.id)
  await win.waitForSelector(`.clip[data-clip-id="${PIC.id}"] [data-badge="filter"]`)
  await undo()
  await win.waitForSelector(`.clip[data-clip-id="${PIC.id}"] [data-badge="filter"]`, { state: 'detached' })
  assert.equal(await win.locator(`.clip[data-clip-id="${PIC.id}"] [data-badge="animation"]`).count(), 1, 'animation badge')
  log('badges ok')

  // ---- 7. TL-034 clip marker; KB-029 ⌥M; KB-030 ⇧M / ⌥⇧M.
  await select([OV.id])
  await setPlayhead(S(2))
  await press('m')
  ov = await byName('ins.mp4')
  assert.equal(ov.markers.length, 1, 'M with a clip selected marks the clip')
  assert.equal(ov.markers[0].time, S(1), 'clip-local time')
  await ed((id) => window.__clPreview.editor.getState().apply('move', (p) => void (p.clips[id].start = 10_000_000)), OV.id)
  await win.waitForSelector(`.clip[data-clip-id="${OV.id}"] [data-testid="clip-marker"]`)
  await select([])
  await setPlayhead(0)
  await press('Shift+m')
  assert.equal((await st()).playhead, S(11), '⇧M jumps to the clip marker, which moved with the clip')
  await press('Alt+m')
  await setPlayhead(S(5))
  await press('Alt+m')
  const marks = await ed(() => window.__clPreview.editor.getState().project.markers.map((m) => [m.time, m.color]))
  assert.equal(marks.length, 2)
  assert.notEqual(marks[0][1], marks[1][1], '⌥M uses a new colour each time')
  await setPlayhead(S(12))
  await press('Alt+Shift+m')
  assert.equal((await st()).playhead, S(11), '⌥⇧M goes to the previous marker')
  log('markers ok')

  // ---- 8. KB-024 volume keys; KB-025 ⌘R.
  await select([A.id])
  const past0 = (await st()).past
  for (let i = 0; i < 10; i++) await press('Control+Alt+Period')
  const vol = await ed((id) => window.__clPreview.editor.getState().project.clips[id].audio.volume, A.id)
  assert.ok(Math.abs(20 * Math.log10(vol) - 1) < 1e-3, `+1.0 dB (${vol})`)
  assert.equal((await st()).past, past0 + 1, 'ten presses = one undo step')
  await undo()
  await press('Control+r')
  await win.waitForSelector('[data-testid="speed-section"]')
  assert.equal(await win.locator('[data-testid="prop-tab-speed"][aria-selected="true"]').count(), 1, 'Speed tab shown')
  await press('Alt+Shift+b')
  await win.waitForSelector('[data-testid="speed-section"][data-mode="curve"]')
  await win.click('[data-testid="prop-tab-all"]')
  log('volume + speed keys ok')

  // ---- 9. KB-005 shift step; KB-021 deselect; TL-050 track height.
  const mainLaneH = async () => (await win.locator('.lane').nth((await clips()).find((c) => c.id === A.id).track).boundingBox()).height
  const h0 = await mainLaneH()
  await menu('settings')
  await win.click('[data-testid="settings-tab-editing"]')
  await win.selectOption('[data-testid="pref-track-density"]', 'large')
  await win.click('[data-testid="settings-tab-playback"]')
  await win.selectOption('[data-testid="pref-shift-step-unit"]', 'frames')
  await win.fill('[data-testid="pref-shift-step"]', '10')
  await win.keyboard.press('Escape')
  await win.waitForSelector('[data-testid="settings-tab-editing"]', { state: 'detached' })
  assert.ok((await mainLaneH()) > h0 * 1.4, 'Large track height')
  await setPlayhead(0)
  await press('Shift+ArrowRight')
  const ph = (await st()).playhead
  assert.ok(Math.abs(ph - 10 * 1e6 / 30) <= 1, `⇧→ steps exactly 10 frames (${ph})`)
  await select([A.id])
  await press('Control+Shift+a')
  assert.deepEqual((await st()).selection, [], '⌘⇧A deselects')
  log('shift step, deselect, density ok')

  // ---- 10. TL-031 ⌥-wheel; TL-052 scroll to selection.
  await ed(() => window.__clPreview.editor.getState().setZoom(400))
  const sc = win.locator('.timeline__scroll')
  await P(() => (document.querySelector('.timeline__scroll').scrollLeft = 0))
  const lanes = await win.locator('.timeline__lanes').boundingBox()
  await win.mouse.move(lanes.x + 300, lanes.y + 20)
  await win.keyboard.down('Alt')
  await win.mouse.wheel(0, 400)
  await win.keyboard.up('Alt')
  await win.waitForTimeout(100)
  assert.ok((await sc.evaluate((el) => el.scrollLeft)) > 100, '⌥-wheel scrolls sideways')
  await P(() => (document.querySelector('.timeline__scroll').scrollLeft = 0))
  await select([OV.id])
  await win.waitForTimeout(150)
  assert.ok((await sc.evaluate((el) => el.scrollLeft)) > 1000, 'selecting an off-screen clip scrolls to it')
  await ed(() => window.__clPreview.editor.getState().setZoom(60))
  log('wheel + reveal ok')

  // ---- 11. KB-033 player zoom; KB-034 rulers + guide.
  const zoom = () => P(() => JSON.parse(localStorage.getItem('creatorland.preview.v1') || '{}').zoom)
  await press('Alt+Shift+Equal')
  assert.notEqual(await zoom(), 'fit', '⌥⇧+ zooms the player in')
  await press('Alt+Shift+z')
  assert.equal(await zoom(), 'fit', '⌥⇧Z fits')
  await press('Control+Alt+Shift+r')
  await win.waitForSelector('[data-testid="ruler-left"]')
  const rl = await win.locator('[data-testid="ruler-left"]').boundingBox()
  const cv = await win.locator('[data-testid="preview-canvas"]').boundingBox()
  await win.mouse.move(rl.x + rl.width / 2, cv.y + cv.height / 2)
  await win.mouse.down()
  await win.mouse.move(cv.x + cv.width / 2, cv.y + cv.height / 2, { steps: 6 })
  await win.mouse.up()
  const guides = await ed(() => window.__clPreview.editor.getState().project.settings.guides)
  assert.equal(guides.length, 1, 'guide added')
  assert.equal(guides[0].axis, 'x')
  assert.ok(Math.abs(guides[0].pos - 0.5) < 0.02, `guide at the middle (${guides[0].pos})`)
  await win.waitForSelector('[data-testid="preview-guide"]')
  await undo()
  assert.equal(await win.locator('[data-testid="preview-guide"]').count(), 0, 'undo removes the guide')
  await press('Control+Alt+Shift+r')
  log('player zoom, rulers, guides ok')

  // ---- 12. KB-038 F6.
  await blur()
  await win.keyboard.press('F6')
  const f1 = await P(() => document.activeElement.closest('section.panel[aria-label]')?.getAttribute('aria-label'))
  await win.keyboard.press('F6')
  const f2 = await P(() => document.activeElement.closest('section.panel[aria-label]')?.getAttribute('aria-label'))
  assert.ok(['Library', 'Preview', 'Properties', 'Timeline'].includes(f1) && f1 !== f2, `F6 cycles panels (${f1} → ${f2})`)
  await blur()
  log('F6 ok')

  // ---- 13. UI-016 delete track → Undo in the toast.
  const nTracks = (await st()).tracks
  const picTrack = (await byName('pic.png')).track
  await win.locator('.track-header').nth(picTrack).click({ button: 'right' })
  await win.click('[data-testid="track-menu-delete"]')
  assert.equal((await st()).tracks, nTracks - 1)
  await P(() => (document.querySelector('.toasts').style.pointerEvents = 'auto'))
  await win.click('[data-testid="toast-action"]', { force: true })
  assert.equal((await st()).tracks, nTracks, 'Undo in the toast restores the track')
  assert.ok(await byName('pic.png'), 'and its clip')
  log('undo toast ok')

  // ---- 14. PM-014 history.
  const before = await ed(() => JSON.stringify(window.__clPreview.editor.getState().project.markers))
  await setPlayhead(S(20))
  await press('m')
  await setPlayhead(S(21))
  await press('m')
  await setPlayhead(S(22))
  await press('m')
  await press('Control+Alt+z')
  await win.waitForSelector('[data-testid="history-dialog"]')
  await win.locator('[data-testid="history-undo"]').nth(2).click()
  assert.equal(await ed(() => JSON.stringify(window.__clPreview.editor.getState().project.markers)), before, '3rd entry undoes 3 steps')
  assert.equal(await win.locator('[data-testid="history-redo"]').count(), 3)
  await win.locator('[data-testid="history-redo"]').last().click()
  assert.equal(await ed(() => window.__clPreview.editor.getState().project.markers.length), JSON.parse(before).length + 1, 'redo one step from the list')
  await win.keyboard.press('Escape')
  log('history ok')

  // ---- 15. KB-002 reassign; KB-039 menu follows the map.
  const menuItem = (id) => app.evaluate(({ Menu }, id) => {
    const it = Menu.getApplicationMenu().getMenuItemById(id)
    return it ? { label: it.label, accelerator: it.accelerator || null, checked: it.checked } : null
  }, id)
  await win.waitForFunction(() => true)
  let snapItem = await menuItem('cmd-toggleSnapping')
  assert.ok(snapItem && snapItem.checked === true, 'Timeline › Snapping is checked')
  await press('n')
  for (let i = 0; i < 40 && (await menuItem('cmd-toggleSnapping')).checked; i++) await win.waitForTimeout(100)
  snapItem = await menuItem('cmd-toggleSnapping')
  assert.equal(snapItem.checked, false, 'checkmark follows the toggle')
  await press('n')
  await press('Control+Slash')
  await win.waitForSelector('[data-testid="settings-shortcuts"]')
  await win.click('[data-testid="shortcut-addMarker"]')
  await win.keyboard.press('n')
  await win.waitForSelector('[data-testid="shortcut-reassign"]')
  await win.click('[data-testid="shortcut-reassign"]')
  const map = await P(() => JSON.parse(localStorage.getItem('creatorland.shortcuts.v1')))
  assert.deepEqual([map.addMarker, map.toggleSnapping], [['N'], []], 'N moved from snapping to Add marker')
  await win.click('[data-testid="shortcut-toggleSnapping"]')
  await win.keyboard.press('Control+Shift+n')
  await win.click('[data-testid="shortcut-add-redo"]')
  await win.keyboard.press('Control+Shift+y')
  const map2 = await P(() => JSON.parse(localStorage.getItem('creatorland.shortcuts.v1')))
  assert.deepEqual(map2.redo, ['Mod+Shift+Z', 'Mod+Y', 'Mod+Shift+Y'], '+ adds an extra combo, keeps the others')
  await win.keyboard.press('Escape')
  for (let i = 0; i < 40 && (await menuItem('cmd-toggleSnapping')).accelerator !== 'CmdOrCtrl+Shift+N'; i++) await win.waitForTimeout(100)
  snapItem = await menuItem('cmd-toggleSnapping')
  assert.equal(snapItem.accelerator, 'CmdOrCtrl+Shift+N', 'menu accelerator follows the rebinding')
  const markItem = await menuItem('cmd-addMarker')
  assert.ok(markItem.accelerator === 'N' || /N$/.test(markItem.label), 'plain key shown for Add marker')
  assert.ok(await menuItem('cmd-gettingStarted'), 'Help menu')
  await P(() => localStorage.removeItem('creatorland.shortcuts.v1'))
  log('shortcut reassign + menu ok')

  // ---- 16. UI-007 transitions search; PF-016 fps meter; EX-015 snapshot.
  await win.click('.library__tab:has-text("Transitions")')
  const all = (await win.locator('.fx-card__name').allInnerTexts()).length
  await win.fill('.fx-search[placeholder="Search transitions"]', 'zoom')
  const names = await win.locator('.fx-card__name').allInnerTexts()
  assert.ok(names.length > 0 && names.length < all && names.filter((n) => /zoom/i.test(n)).length >= 3, `zoom transitions by name or category (${names.length}/${all})`)
  await win.fill('.fx-search[placeholder="Search transitions"]', 'zzzz')
  await win.waitForSelector('[data-testid="transitions-no-match"]')
  await win.click('.library__tab:has-text("Media")')
  await menu('toggleFpsMeter')
  await win.waitForSelector('[data-testid="fps-meter"]')
  await setPlayhead(0)
  await press('Space')
  await win.waitForTimeout(1500)
  const fps = Number(await win.locator('[data-testid="fps-meter"]').getAttribute('data-fps'))
  await press('Space')
  assert.ok(fps > 5, `fps meter reads while playing (${fps})`)
  await menu('toggleFpsMeter')
  const png = F('snap.png')
  await app.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
  }, png)
  await setPlayhead(S(0.5))
  await win.click('button[aria-label="Save this frame as PNG"]')
  for (let i = 0; i < 200 && !fs.existsSync(png); i++) await win.waitForTimeout(250)
  await win.waitForTimeout(500)
  assert.ok(fs.existsSync(png), 'snapshot written')
  const probe = execFileSync(require('@ffprobe-installer/ffprobe').path, ['-v', 'error', '-show_entries', 'stream=width,height,codec_name', '-of', 'json', png]).toString()
  const s0 = JSON.parse(probe).streams[0]
  const proj = await ed(() => window.__clPreview.editor.getState().project.settings)
  assert.deepEqual([s0.codec_name, s0.width, s0.height], ['png', proj.width, proj.height], 'PNG at project size')
  log('search, fps meter, snapshot ok')

  // ---- 17. UI-023 window bounds survive a relaunch.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 40, y: 30, width: 1234, height: 777 }))
  await win.waitForTimeout(700)
  assert.deepEqual(errors.filter((e) => !/ResizeObserver|Autoplay|favicon/.test(e)), [], 'no page errors')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].destroy())
  await app.close().catch(() => undefined)
  app = await launch()
  win = await app.firstWindow()
  await win.waitForSelector('button[data-testid="home-new-project"]', { timeout: 15000 })
  const b = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds())
  assert.deepEqual([b.width, b.height], [1234, 777], `window size restored (${JSON.stringify(b)})`)
  assert.equal(await win.locator('[data-testid="welcome-card"]').count(), 0, 'welcome card not shown again')
  await app.close()
  console.log('timeline3a e2e: ALL OK')
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
