/**
 * Ripple insert. Builds Main = [main.mp4 0-4 s][main.mp4 4-8 s], a sound at
 * 1 s and a 2 s clip on a video track above, then:
 *  - drags that clip with the mouse onto Main at 0:00 (a taken spot): an
 *    insert marker shows while dragging, and dropping puts the clip first and
 *    pushes everything after it right by 2 s on every track (sound included);
 *  - one Undo puts everything back;
 *  - Insert at playhead (",") with the playhead at 1 s splits the first Main
 *    clip there and inserts between the halves.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/insert.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-insert-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const log = (...a) => console.log('STEP', ...a)
const F = (n) => path.join(SP, n)
run(['-f', 'lavfi', '-i', 'testsrc=s=320x180:r=30:d=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', F('main.mp4')])
run(['-f', 'lavfi', '-i', 'smptebars=s=320x180:r=30:d=2', '-vf', 'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', F('ins.mp4')])
run(['-f', 'lavfi', '-i', 'sine=f=440:d=1', F('sfx.wav')])
const S = (s) => Math.round(s * 1_000_000)

;(async () => {
  const app = await _electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.'], env: { ...process.env, CREATORLAND_CACHE: F('cache'), CREATORLAND_HOME: F('home') } })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  const P = (fn, arg) => win.evaluate(fn, arg)
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, ['main.mp4', 'ins.mp4', 'sfx.wav'].map(F))
  await win.click('text=Import')
  await win.waitForFunction(() => {
    const m = Object.values(window.__clPreview.editor.getState().project.media)
    return m.length === 3 && m.every((x) => x.duration > 0)
  }, null, { timeout: 30000 })
  const setPlayhead = (t) => P((t) => { const s = window.__clPreview.editor.getState(); s.clearSelection(); s.setPlayhead(t) }, t)
  const addAt = async (name, t) => {
    const n = await P(() => Object.keys(window.__clPreview.editor.getState().project.clips).length)
    await setPlayhead(t)
    await win.dblclick(`.media-card:has-text("${name}")`)
    await win.waitForFunction((n) => Object.keys(window.__clPreview.editor.getState().project.clips).length === n + 1, n)
  }
  await addAt('main.mp4', 0)
  await addAt('main.mp4', S(4))
  await addAt('sfx.wav', S(1))
  await addAt('ins.mp4', S(10))
  await win.click('button:has-text("Video track")')
  // Put the 2 s clip on the new top track (like Steven's "Video 3").
  await P(() => window.__clPreview.editor.getState().apply('setup', (p) => {
    const c = Object.values(p.clips).find((x) => p.media[x.mediaId].name === 'ins.mp4')
    c.trackId = p.tracks[0].id
  }))
  await P(() => window.__clPreview.editor.getState().setZoom(60))
  await setPlayhead(0)

  const layout = () => P(() => {
    const p = window.__clPreview.editor.getState().project
    const name = (c) => p.media[c.mediaId].name
    return Object.values(p.clips)
      .map((c) => ({ id: c.id, name: name(c), track: p.tracks.findIndex((t) => t.id === c.trackId), start: c.start, duration: c.duration }))
      .sort((a, b) => a.track - b.track || a.start - b.start)
  })
  const before = await layout()
  log('before:', JSON.stringify(before.map((c) => [c.name, c.track, c.start])))
  const mainIdx = before.find((c) => c.name === 'main.mp4').track
  const ins = before.find((c) => c.name === 'ins.mp4')
  assert.equal(ins.track, 0)

  // ---- Drag the clip down onto Main at 0:00.
  const box = await win.locator(`.clip[data-clip-id="${ins.id}"]`).boundingBox()
  const mainLane = await win.locator('.lane').nth(mainIdx).boundingBox()
  const pps = await P(() => window.__clPreview.editor.getState().pxPerSecond)
  const grabX = box.x + 20
  await win.mouse.move(grabX, box.y + box.height / 2)
  await win.mouse.down()
  await win.mouse.move(grabX - 10 * pps + 3, mainLane.y + mainLane.height / 2, { steps: 12 })
  await win.mouse.move(grabX - 10 * pps + 1, mainLane.y + mainLane.height / 2, { steps: 2 })
  const hint = win.locator('[data-testid="insert-hint"]')
  assert.equal(await hint.count(), 1, 'insert marker shown over the taken spot on Main')
  assert.equal(Number(await hint.getAttribute('data-at')), 0, 'insert marker at 0:00')
  await win.screenshot({ path: process.env.INSERT_SCREENSHOT ?? F('insert-drag.png') })
  await win.mouse.up()
  assert.equal(await hint.count(), 0, 'marker gone after the drop')
  const after = await layout()
  log('after drag insert:', JSON.stringify(after.map((c) => [c.name, c.track, c.start])))
  const byId = Object.fromEntries(after.map((c) => [c.id, c]))
  assert.equal(byId[ins.id].start, 0)
  for (const c of before) {
    if (c.id === ins.id) continue
    assert.equal(byId[c.id].start, c.start + S(2), `${c.name} on track ${c.track} moved right by 2 s`)
  }
  assert.equal(after.filter((c) => c.track === mainIdx).map((c) => c.name).join(','), 'ins.mp4,main.mp4,main.mp4', 'clip is first on Main')
  if (process.env.INSERT_SCREENSHOT_AFTER) await win.screenshot({ path: process.env.INSERT_SCREENSHOT_AFTER })
  log('drag insert ok')

  // ---- One undo restores everything.
  // (Native menu accelerators don't fire under Playwright: undo through the store, like Edit > Undo does.)
  assert.ok(await P(() => window.__clPreview.editor.getState().undo()), 'undo available')
  assert.deepEqual((await layout()).map((c) => [c.id, c.track, c.start]), before.map((c) => [c.id, c.track, c.start]), 'undo restores the layout in one step')
  log('undo ok')

  // ---- Insert at playhead (",") at 1 s splits the first Main clip.
  await setPlayhead(S(1))
  await P((id) => window.__clPreview.editor.getState().select([id]), ins.id)
  await win.locator('.timeline__lanes').hover({ position: { x: 5, y: 5 } })
  await win.keyboard.press(',')
  await win.waitForFunction((id) => window.__clPreview.editor.getState().project.clips[id].start === 1_000_000, ins.id)
  const split = await layout()
  log('after insert at playhead:', JSON.stringify(split.map((c) => [c.name, c.track, c.start, c.duration])))
  assert.deepEqual(split.filter((c) => c.track === mainIdx).map((c) => [c.name, c.start, c.duration]), [
    ['main.mp4', 0, S(1)],
    ['ins.mp4', S(1), S(2)],
    ['main.mp4', S(3), S(3)],
    ['main.mp4', S(6), S(4)]
  ])
  assert.equal(split.find((c) => c.name === 'sfx.wav').start, S(3), 'sound pushed right too')
  log('insert at playhead ok')

  assert.deepEqual(errors, [])
  await app.close()
  console.log('INSERT E2E PASSED')
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
