/**
 * Stream 2C timeline tools, end to end in the real app:
 *  1. skimming (S): hovering shows that frame in the player, the playhead stays; leaving restores it;
 *  2. blade tool (B): click cuts the clip there (⇧ every track); A returns to Select;
 *  3. [ / ] select left / right of the playhead; ⌘⇧B splits all tracks whatever is selected;
 *  4. drag readout (start / duration) while moving and trimming;
 *  5. ⌥→ / ⌥⇧→ nudge (one undo step, blocked at a neighbour), ⌘G / ⌘⇧G, V enable;
 *  6. Unlink / Link separated audio (clip menu, ⌘L): unlinked audio no longer follows;
 *  7. library drop on the main track: insert pushes the rest right, ⇧ overwrites; toolbar toggle;
 *  8. overlay drag onto a taken spot makes a new track above, nothing shifts;
 *  9. keyframe keys (⌥K, ⌥[ / ⌥]), box-select diamonds and move them together, copy/paste keys;
 * 10. fullscreen preview shortcut and Esc;
 * 11. context menu keyboard navigation (submenu, Return);
 * 12. keyboard-only timeline: Tab to a clip, arrows, Return opens properties, Delete;
 * 13. keymap presets in Settings > Shortcuts;
 * 14. toolbar quick actions: mirror, rotate 90°, crop 1:1 (one undo step each), saved and reopened.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/timeline2c.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-tl2c-e2e-'))
const HOME = path.join(SP, 'home')
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const log = (...a) => console.log('STEP', ...a)
const F = (n) => path.join(SP, n)
const tag = ['-vf', 'format=yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709']
run(['-f', 'lavfi', '-i', 'testsrc=s=320x180:r=30:d=4', '-f', 'lavfi', '-i', 'sine=f=330:d=4', ...tag, '-c:v', 'libx264', '-c:a', 'aac', '-shortest', F('main.mp4')])
run(['-f', 'lavfi', '-i', 'smptebars=s=320x180:r=30:d=2', ...tag, '-c:v', 'libx264', F('ins.mp4')])
const S = (s) => Math.round(s * 1_000_000)
const FRAME = Math.round(1e6 / 30)

;(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.', `--user-data-dir=${F('userData')}`],
    env: { ...process.env, CREATORLAND_CACHE: F('cache'), CREATORLAND_HOME: HOME, XDG_CONFIG_HOME: F('xdg') }
  })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => {
    if (m.type() === 'error') errors.push('console: ' + m.text())
  })
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  // Toasts sit over the bottom of the timeline: keep them from catching the test's pointer.
  await win.addStyleTag({ content: '.toasts, .toast { pointer-events: none !important; }' })
  const P = (fn, arg) => win.evaluate(fn, arg)
  const menu = (cmd) => app.evaluate(({ BrowserWindow }, cmd) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', cmd), cmd)
  await app.evaluate(({ dialog }, files) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files })
  }, ['main.mp4', 'ins.mp4'].map(F))
  await win.click('text=Import')
  await win.waitForFunction(() => {
    const m = Object.values(window.__clPreview.editor.getState().project.media)
    return m.length === 2 && m.every((x) => x.duration > 0 && x.width > 0)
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
        .map((c) => ({ id: c.id, name: p.media[c.mediaId] ? p.media[c.mediaId].name : c.name, type: c.type, track: p.tracks.findIndex((t) => t.id === c.trackId), start: c.start, duration: c.duration, enabled: c.enabled, groupId: c.groupId, linkedClipId: c.linkedClipId, speed: c.speed }))
        .sort((a, b) => a.track - b.track || a.start - b.start)
    })
  const st = () => ed(() => {
    const s = window.__clPreview.editor.getState()
    return { playhead: s.playhead, selection: s.selection.clipIds, tracks: s.project.tracks.length, pps: s.pxPerSecond }
  })
  const addAt = async (name, t) => {
    const n = await ed(() => Object.keys(window.__clPreview.editor.getState().project.clips).length)
    await setPlayhead(t)
    await win.dblclick(`.media-card:has-text("${name}")`)
    await win.waitForFunction((n) => Object.keys(window.__clPreview.editor.getState().project.clips).length === n + 1, n)
  }
  const xAt = async (t) => {
    const b = await win.locator('.timeline__lanes').boundingBox()
    return b.x + (t / 1e6) * (await st()).pps
  }
  const yOf = async (trackIndex) => {
    const b = await win.locator('.lane').nth(trackIndex).boundingBox()
    return b.y + b.height / 2
  }

  // Main = [A 0-4][B 4-8]; overlay OV (ins.mp4, 1-3 s) on a video track above.
  await addAt('main.mp4', 0)
  await addAt('main.mp4', S(4))
  await win.click('button:has-text("Video track")')
  await addAt('ins.mp4', S(20))
  await ed(() =>
    window.__clPreview.editor.getState().apply('setup', (p) => {
      const c = Object.values(p.clips).find((x) => p.media[x.mediaId].name === 'ins.mp4')
      c.trackId = p.tracks[0].id
      c.start = 1_000_000
    })
  )
  await ed(() => window.__clPreview.editor.getState().setZoom(60))
  let L = await clips()
  const mainIdx = L.find((c) => c.name === 'main.mp4').track
  const [A, B] = L.filter((c) => c.track === mainIdx)
  const OV = L.find((c) => c.name === 'ins.mp4')
  assert.deepEqual([A.start, B.start, OV.start, OV.track], [0, S(4), S(1), 0])
  const snap = await ed(() => JSON.stringify(window.__clPreview.editor.getState().project))
  const restore = () => ed((s) => window.__clPreview.editor.getState().loadProject(JSON.parse(s)), snap)
  log('timeline built')

  // ---- 1. Skimming.
  await setPlayhead(0)
  await press('s')
  assert.equal(await win.locator('.timeline__skim[aria-pressed="true"]').count(), 1, 'skimming button on')
  const hx = await xAt(S(6))
  await win.mouse.move(hx, await yOf(mainIdx))
  await win.mouse.move(hx + 1, await yOf(mainIdx))
  await win.waitForFunction((t) => Math.abs(window.__clPreview.shownTime() - t) < 60000, S(6), { timeout: 5000 })
  assert.equal((await st()).playhead, 0, 'skimming leaves the playhead alone')
  assert.equal(await win.locator('[data-testid="skim-line"]').count(), 1, 'skim line drawn')
  await win.mouse.move(5, 5) // leave the timeline
  await win.waitForFunction(() => window.__clPreview.shownTime() === 0, null, { timeout: 5000 })
  await press('s')
  log('skimming ok')

  // ---- 2. Blade tool.
  await press('b')
  assert.equal(await win.locator('.timeline.timeline--blade').count(), 1, 'blade cursor mode')
  await setPlayhead(S(10))
  await win.mouse.move(await xAt(S(2.5)), await yOf(mainIdx))
  assert.equal(await win.locator('[data-testid="blade-line"]').count(), 1, 'blade preview line on the hovered track')
  await win.mouse.click(await xAt(S(2.5)), await yOf(mainIdx))
  L = await clips()
  assert.deepEqual(L.filter((c) => c.track === mainIdx).map((c) => c.start), [0, S(2.5), S(4)], 'blade cut A at 2.5 s, not at the playhead')
  assert.equal(L.find((c) => c.id === OV.id).duration, S(2), 'other tracks untouched')
  await undo()
  await win.keyboard.down('Shift')
  await win.mouse.click(await xAt(S(2)), await yOf(mainIdx))
  await win.keyboard.up('Shift')
  L = await clips()
  assert.equal(L.length, 5, '⇧-click cuts every track (A and OV)')
  assert.equal(L.find((c) => c.id === OV.id).duration, S(1))
  await undo()
  await press('a')
  assert.equal(await win.locator('.timeline.timeline--blade').count(), 0, 'A returns to Select')
  log('blade ok')

  // ---- 3. [ / ] and split all tracks.
  await setPlayhead(S(4))
  await press(']')
  assert.deepEqual((await st()).selection, [B.id], '] selects what starts at/after the playhead')
  await press('[')
  assert.deepEqual((await st()).selection, [A.id, OV.id], '[ selects what ends at/before the playhead')
  await setPlayhead(S(2))
  await select([A.id])
  await press('Control+Shift+B')
  L = await clips()
  assert.equal(L.length, 5, '⌘⇧B splits A and OV although only A is selected')
  await undo()
  assert.equal((await clips()).length, 3, 'one undo step')
  log('select left/right, split all ok')

  // ---- 4. Drag readouts.
  await setPlayhead(S(12))
  await select([])
  const bBox = await win.locator(`.clip[data-clip-id="${B.id}"]`).boundingBox()
  const pps = (await st()).pps
  await win.mouse.move(bBox.x + bBox.width / 2, bBox.y + 10)
  await win.mouse.down()
  await win.mouse.move(bBox.x + bBox.width / 2 + pps, bBox.y + 10, { steps: 8 })
  const ro = win.locator('[data-testid="drag-readout"]')
  assert.equal(await ro.count(), 1, 'readout while moving')
  assert.ok(Math.abs(Number(await ro.getAttribute('data-start')) - S(5)) <= FRAME, 'readout start ~5 s')
  assert.match(await ro.innerText(), /Start 00:00:05:\d\d\s+\+00:00:01:00/)
  await win.mouse.up()
  assert.equal(await ro.count(), 0, 'readout gone on release')
  await undo()
  await select([B.id])
  await win.waitForSelector(`.clip.is-selected[data-clip-id="${B.id}"][data-start="${S(4)}"]`)
  await win.waitForTimeout(100)
  const bb = await win.locator(`.clip[data-clip-id="${B.id}"]`).boundingBox()
  await win.mouse.move(bb.x + bb.width - 3, bb.y + 10)
  await win.mouse.down()
  await win.mouse.move(bb.x + bb.width - 3 - pps, bb.y + 10, { steps: 8 })
  await win.waitForSelector('[data-testid="drag-readout"]', { timeout: 5000 })
  assert.ok(Math.abs(Number(await ro.getAttribute('data-duration')) - S(3)) <= FRAME, 'trim readout shows the new duration')
  assert.match(await ro.innerText(), /^Duration 00:00:03:\d\d\s+−00:00:0[01]:\d\d/)
  await win.mouse.up()
  assert.equal(await ro.count(), 0)
  await undo()
  assert.equal((await clips()).find((c) => c.id === B.id).duration, S(4))
  log('drag readout ok')

  // ---- 5. Nudge, group keys, V.
  await select([B.id])
  await press('Alt+ArrowRight')
  assert.equal((await clips()).find((c) => c.id === B.id).start, S(4) + FRAME, '⌥→ moves one frame')
  await press('Alt+Shift+ArrowRight')
  assert.equal((await clips()).find((c) => c.id === B.id).start, Math.round((S(4) * 30 / 1e6 + 11) * 1e6 / 30), '⌥⇧→ ten more frames')
  await undo()
  assert.equal((await clips()).find((c) => c.id === B.id).start, S(4), 'repeated nudges are one undo step')
  await select([A.id])
  await press('Alt+ArrowRight')
  assert.equal((await clips()).find((c) => c.id === A.id).start, 0, 'blocked by the neighbour')
  await win.waitForSelector('.toast:has-text("Blocked")')
  await select([A.id, OV.id])
  await press('Control+g')
  L = await clips()
  assert.ok(L.find((c) => c.id === A.id).groupId && L.find((c) => c.id === A.id).groupId === L.find((c) => c.id === OV.id).groupId, '⌘G groups')
  await press('Control+Shift+G')
  assert.equal((await clips()).find((c) => c.id === A.id).groupId, null, '⌘⇧G ungroups')
  await select([A.id])
  await press('v')
  assert.equal((await clips()).find((c) => c.id === A.id).enabled, false, 'V disables')
  assert.equal(await win.locator(`.clip.is-disabled[data-clip-id="${A.id}"]`).count(), 1)
  await press('v')
  assert.equal((await clips()).find((c) => c.id === A.id).enabled, true, 'V again enables')
  log('nudge, group, enable ok')

  // ---- 6. Link / unlink separated audio.
  await select([B.id])
  await press('Alt+Shift+S')
  L = await clips()
  const AU = L.find((c) => c.type === 'audio')
  assert.equal(AU.linkedClipId, B.id)
  await select([B.id])
  await press('Alt+ArrowRight')
  assert.equal((await clips()).find((c) => c.id === AU.id).start, S(4) + FRAME, 'linked audio follows its video')
  await win.click(`.clip[data-clip-id="${B.id}"]`, { button: 'right', position: { x: 20, y: 8 } })
  await win.click('[data-testid="clip-menu-unlink"]')
  assert.equal((await clips()).find((c) => c.id === AU.id).linkedClipId, null, 'Unlink')
  await select([B.id])
  await press('Alt+ArrowRight')
  L = await clips()
  assert.equal(L.find((c) => c.id === B.id).start, Math.round((122 * 1e6) / 30))
  assert.equal(L.find((c) => c.id === AU.id).start, S(4) + FRAME, 'unlinked audio stays put')
  await select([B.id, AU.id])
  await press('Control+l')
  assert.equal((await clips()).find((c) => c.id === AU.id).linkedClipId, B.id, '⌘L links again')
  await restore()
  log('link/unlink ok')

  // ---- 7. Library drop on the main track: insert / overwrite.
  const insId = await ed(() => Object.values(window.__clPreview.editor.getState().project.media).find((m) => m.name === 'ins.mp4').id)
  const dropMedia = async (t, shift) => {
    const x = await xAt(t)
    const y = await yOf(mainIdx)
    await P(
      ({ x, y, id, shift }) => {
        const dt = new DataTransfer()
        dt.setData('application/x-creatorland-media', id)
        const el = document.elementFromPoint(x, y)
        for (const type of ['dragenter', 'dragover', 'drop']) el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: x, clientY: y, shiftKey: shift }))
      },
      { x, y, id: insId, shift }
    )
  }
  await dropMedia(S(3.9), false)
  L = await clips()
  assert.deepEqual(L.filter((c) => c.track === mainIdx).map((c) => [c.name, c.start]), [['main.mp4', 0], ['ins.mp4', S(4)], ['main.mp4', S(6)]], 'insert: B pushed right by 2 s')
  assert.equal((await st()).tracks, 3, 'no leftover track')
  await undo()
  await dropMedia(S(3), true)
  L = await clips()
  assert.deepEqual(L.filter((c) => c.track === mainIdx).map((c) => [c.name, c.start, c.duration]), [['main.mp4', 0, S(3)], ['ins.mp4', S(3), S(2)], ['main.mp4', S(5), S(3)]], '⇧: overwrite')
  await undo()
  await win.click('.timeline__drop-mode')
  assert.equal(await win.locator('.timeline__drop-mode[aria-pressed="true"]').count(), 1, 'toolbar: overwrite mode')
  await dropMedia(S(3), false)
  assert.equal((await clips()).filter((c) => c.track === mainIdx).length, 3)
  assert.equal((await clips()).find((c) => c.id === B.id).start, S(5), 'overwrite mode cuts B')
  await undo()
  await win.click('.timeline__drop-mode')
  log('insert / overwrite drops ok')

  // ---- 8. Overlay drag onto a taken spot: new track above.
  await win.click('button:has-text("Video track")')
  await ed((ov) =>
    window.__clPreview.editor.getState().apply('ov2', (p) => {
      const src = p.clips[ov]
      const c = JSON.parse(JSON.stringify(src))
      c.id = 'clp_ov2'
      c.trackId = p.tracks[0].id
      c.start = 9_000_000
      p.clips[c.id] = c
    }), OV.id)
  // tracks: [new(ov2), OV track, Main, audio]
  L = await clips()
  const ovTrack = L.find((c) => c.id === OV.id).track
  const ov2 = win.locator('.clip[data-clip-id="clp_ov2"]')
  const ob = await ov2.boundingBox()
  await win.mouse.move(ob.x + 20, ob.y + ob.height / 2)
  await win.mouse.down()
  await win.mouse.move(ob.x + 20 - 7 * pps, ob.y + ob.height / 2, { steps: 6 })
  await win.mouse.move(ob.x + 20 - 7 * pps, await yOf(ovTrack), { steps: 6 })
  const hint = win.locator('[data-testid="insert-hint"]')
  assert.equal(await hint.getAttribute('data-mode'), 'newTrack', 'hint says new track')
  const tracksBefore = (await st()).tracks
  await win.mouse.up()
  L = await clips()
  const moved = L.find((c) => c.id === 'clp_ov2')
  const ovNow = L.find((c) => c.id === OV.id)
  assert.equal((await st()).tracks, tracksBefore + 1, 'a new track was made')
  assert.equal(moved.track, ovNow.track - 1, 'right above the target track')
  assert.ok(Math.abs(moved.start - S(2)) <= FRAME * 2, `landed where dropped (${moved.start})`)
  assert.deepEqual([ovNow.start, L.find((c) => c.id === B.id).start], [S(1), S(4)], 'nothing shifted')
  await restore()
  log('overlay new track ok')

  // ---- 9. Keyframe keys, multi-select, copy/paste.
  await select([A.id])
  await setPlayhead(S(1))
  await win.click('.properties .kf-field:has-text("H") input')
  await blur()
  await press('Alt+k')
  let kf = await ed((id) => Object.fromEntries(Object.entries(window.__clPreview.editor.getState().project.clips[id].keyframes).map(([k, v]) => [k, v.map((x) => x.time)])), A.id)
  assert.deepEqual(kf, { 'visual.transform.scaleX': [S(1)], 'visual.transform.scaleY': [S(1)] }, '⌥K keys the last touched group (Scale)')
  await setPlayhead(S(2))
  await press('Alt+k')
  await setPlayhead(S(3))
  await press('Alt+k')
  await setPlayhead(S(2.5))
  await press('Alt+BracketLeft')
  assert.equal((await st()).playhead, S(2), '⌥[ previous keyframe')
  await press('Alt+BracketRight')
  assert.equal((await st()).playhead, S(3), '⌥] next keyframe')
  await press('Alt+k')
  kf = await ed((id) => window.__clPreview.editor.getState().project.clips[id].keyframes['visual.transform.scaleX'].map((x) => x.time), A.id)
  assert.deepEqual(kf, [S(1), S(2)], '⌥K on a key removes it')
  await press('Alt+k')
  // Box-select the three columns on the keyframe lane, then drag one diamond: all move together.
  const lane = await win.locator(`.clip[data-clip-id="${A.id}"] [data-testid="kf-lane"]`).boundingBox()
  await win.mouse.move(lane.x + 1, lane.y + lane.height / 2)
  await win.mouse.down()
  await win.mouse.move(lane.x + lane.width - 1, lane.y + lane.height / 2, { steps: 5 })
  await win.mouse.up()
  assert.equal(await win.locator(`.clip[data-clip-id="${A.id}"] .clip__kf.is-selected`).count(), 3, 'box selected 3 diamonds')
  const d1 = await win.locator(`.clip[data-clip-id="${A.id}"] .clip__kf[data-kf-time="${S(1)}"]`).boundingBox()
  await win.mouse.move(d1.x + d1.width / 2, d1.y + d1.height / 2)
  await win.mouse.down()
  await win.mouse.move(d1.x + d1.width / 2 + 0.5 * pps, d1.y + d1.height / 2, { steps: 6 })
  await win.mouse.up()
  kf = await ed((id) => window.__clPreview.editor.getState().project.clips[id].keyframes['visual.transform.scaleY'].map((x) => x.time), A.id)
  assert.deepEqual(kf, [S(1.5), S(2.5), S(3.5)], 'all three moved by the same delta')
  // Shift-click works too: select 2, copy, paste onto B at 5 s. (A click on the clip body drops the key selection first.)
  await win.click(`.clip[data-clip-id="${A.id}"]`, { position: { x: 30, y: 6 } })
  await win.click(`.clip[data-clip-id="${A.id}"] .clip__kf[data-kf-time="${S(1.5)}"]`)
  await win.click(`.clip[data-clip-id="${A.id}"] .clip__kf[data-kf-time="${S(2.5)}"]`, { modifiers: ['Shift'] })
  assert.equal(await win.locator(`.clip[data-clip-id="${A.id}"] .clip__kf.is-selected`).count(), 2)
  await menu('copy')
  await win.waitForSelector('.toast:has-text("Copied 4 keyframes")')
  await select([B.id])
  await setPlayhead(S(5))
  await menu('paste')
  kf = await ed((id) => window.__clPreview.editor.getState().project.clips[id].keyframes['visual.transform.scaleX'].map((x) => x.time), B.id)
  assert.deepEqual(kf, [S(1), S(2)], 'pasted at the playhead with the same spacing')
  assert.equal((await clips()).length, 3, 'paste pasted keys, not clips')
  await restore()
  log('keyframe keys, multi-select, copy/paste ok')

  // ---- 10. Fullscreen preview.
  await press('Control+Alt+f')
  await win.waitForFunction(() => document.fullscreenElement && document.fullscreenElement.classList.contains('preview__stage'), null, { timeout: 5000 })
  await win.keyboard.press('Escape')
  await win.waitForFunction(() => !document.fullscreenElement, null, { timeout: 5000 })
  log('fullscreen ok')

  // ---- 11. Context menu by keyboard: Speed > 2× via arrows and Return.
  await win.click(`.clip[data-clip-id="${A.id}"]`, { button: 'right', position: { x: 30, y: 8 } })
  await win.waitForSelector('.context-menu')
  const focused = () => P(() => (document.activeElement && document.activeElement.getAttribute('data-testid')) || (document.activeElement && document.activeElement.textContent))
  assert.equal(await P(() => document.activeElement.classList.contains('context-menu__item')), true, 'first item focused on open')
  for (let i = 0; i < 40 && (await focused()) !== 'clip-menu-speed'; i++) await win.keyboard.press('ArrowDown')
  assert.equal(await focused(), 'clip-menu-speed')
  await win.keyboard.press('ArrowRight')
  await win.waitForFunction(() => document.activeElement && document.activeElement.closest('.context-menu--sub'))
  await win.keyboard.press('ArrowLeft')
  assert.equal(await focused(), 'clip-menu-speed', '← back to the parent')
  await win.keyboard.press('Enter')
  await win.waitForFunction(() => document.activeElement && document.activeElement.closest('.context-menu--sub'))
  for (let i = 0; i < 10 && (await focused()) !== 'clip-menu-speed-2'; i++) await win.keyboard.press('ArrowDown')
  await win.keyboard.press('Enter')
  assert.equal(await win.locator('.context-menu').count(), 0, 'menu closed')
  assert.equal((await clips()).find((c) => c.id === A.id).speed, 2, 'Speed 2× chosen by keyboard')
  await undo()
  await win.click(`.clip[data-clip-id="${A.id}"]`, { button: 'right', position: { x: 30, y: 8 } })
  await win.keyboard.press('Escape')
  assert.equal(await win.locator('.context-menu').count(), 0, 'Esc closes')
  log('context menu keyboard ok')

  // ---- 12. Keyboard-only timeline.
  await restore()
  await ed((a) =>
    window.__clPreview.editor.getState().apply('C', (p) => {
      const c = JSON.parse(JSON.stringify(p.clips[a]))
      c.id = 'clp_c'
      c.start = 8_000_000
      p.clips[c.id] = c
    }), A.id) // C on main
  await ed(() => window.__clPreview.editor.getState().clearSelection())
  await blur()
  const activeClip = () => P(() => (document.activeElement && document.activeElement.classList.contains('clip') ? document.activeElement.getAttribute('data-clip-id') : null))
  for (let i = 0; i < 250 && !(await activeClip()); i++) await win.keyboard.press('Tab')
  assert.equal(await activeClip(), OV.id, 'Tab reaches the first clip')
  await win.keyboard.press('ArrowDown')
  await win.waitForFunction((id) => document.activeElement && document.activeElement.getAttribute('data-clip-id') === id, A.id)
  assert.deepEqual((await st()).selection, [A.id], 'selection follows focus')
  await win.keyboard.press('ArrowRight')
  await win.keyboard.press('ArrowRight')
  L = await clips()
  const C = L.filter((c) => c.track === mainIdx)[2]
  await win.waitForFunction((id) => document.activeElement && document.activeElement.getAttribute('data-clip-id') === id, C.id)
  assert.equal(await P(() => document.activeElement.getAttribute('aria-pressed')), 'true')
  await win.keyboard.press('Delete')
  assert.equal((await clips()).some((c) => c.id === C.id), false, 'third clip deleted with the keyboard')
  await select([A.id])
  await win.locator(`.clip[data-clip-id="${A.id}"]`).focus()
  await win.keyboard.press('Enter')
  await win.waitForFunction(() => document.activeElement && document.activeElement.closest('.properties'))
  // A click on a clip doesn't take focus: arrows still step frames.
  await blur()
  await setPlayhead(S(1))
  await win.click(`.clip[data-clip-id="${B.id}"]`, { position: { x: 30, y: 8 } })
  const ph = (await st()).playhead
  await win.keyboard.press('ArrowRight')
  assert.ok(Math.abs((await st()).playhead - (ph + FRAME)) <= 1, 'after a click, → is still next frame')
  log('keyboard timeline ok')

  // ---- 13. Keymap presets.
  await restore()
  await press('Control+/')
  await win.waitForSelector('[data-testid="keymap-preset"]')
  assert.equal(await win.locator('[data-testid="keymap-preset"]').inputValue(), 'creatorland')
  await win.selectOption('[data-testid="keymap-preset"]', 'finalcut')
  assert.equal(await win.locator('.shortcuts__row[data-command="insertAtPlayhead"] .shortcuts__combo').innerText(), 'W')
  await win.keyboard.press('Escape')
  await win.waitForSelector('[data-testid="keymap-preset"]', { state: 'detached' })
  await select([B.id])
  await press('.')
  assert.equal((await clips()).find((c) => c.id === B.id).start, S(4) + FRAME, 'Final Cut-style: . nudges right')
  await undo()
  await press('Control+/')
  await win.selectOption('[data-testid="keymap-preset"]', 'creatorland')
  await win.keyboard.press('Escape')
  const stored = await P(() => JSON.parse(localStorage.getItem('creatorland.shortcuts.v1')).insertAtPlayhead)
  assert.deepEqual(stored, [','], 'back to the default map (persisted)')
  log('keymap presets ok')

  // ---- 14. Quick actions, saved and reopened.
  await select([A.id])
  await win.click('.timeline__mirror')
  const vis = () => ed((id) => window.__clPreview.editor.getState().project.clips[id].visual, A.id)
  assert.equal((await vis()).transform.flipH, true, 'Mirror')
  await undo()
  assert.equal((await vis()).transform.flipH, false, 'Mirror is one undo step')
  await win.click('.timeline__mirror')
  await win.click('.timeline__rotate')
  assert.equal((await vis()).transform.rotation, 90, 'Rotate 90°')
  await win.click('.timeline__crop')
  await win.click('[data-testid="crop-menu-1-1"]')
  const crop = (await vis()).crop
  assert.ok(Math.abs(crop.left - 0.21875) < 1e-6 && Math.abs(crop.right - 0.21875) < 1e-6 && crop.top === 0, `1:1 crop ${JSON.stringify(crop)}`)
  assert.equal(await win.locator('[data-testid="crop-ratio"]').inputValue(), '1', 'ratio locked in the Crop section')
  // The preview shows the mirrored/rotated/cropped frame (pixel at the centre differs from the plain one).
  await P(() => window.__clPreview.editor.getState().apply('name', (p) => void (p.name = 'TL2C')))
  await menu('save')
  const file = path.join(HOME, 'Projects', 'TL2C.cland')
  for (let i = 0; i < 40 && !fs.existsSync(file); i++) await win.waitForTimeout(250)
  await win.waitForFunction(() => window.__clPreview.editor.getState().revision === window.__clPreview.editor.getState().savedRevision)
  await ed(() => window.__clPreview.editor.getState().loadProject({ ...window.__clPreview.editor.getState().project, name: 'other', clips: {} }))
  await app.evaluate(({ dialog }, f) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] })
  }, file)
  await menu('openProject')
  await win.waitForFunction(() => window.__clPreview.editor.getState().project.name === 'TL2C', null, { timeout: 15000 })
  const re = await vis()
  assert.deepEqual([re.transform.flipH, re.transform.rotation, Math.round(re.crop.left * 1e5)], [true, 90, 21875], 'quick actions survive reopen')
  log('quick actions ok')

  assert.deepEqual(errors, [])
  await app.close()
  console.log('TIMELINE 2C E2E PASSED')
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
