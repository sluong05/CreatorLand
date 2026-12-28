/**
 * End-to-end test of beat sync: music added to the timeline gets its beats
 * found automatically (no button), then "Snap cuts to the beat" (clip menu and
 * the Beats section) moves every cut of an edit onto a beat with rolling edits:
 * clips stay in order and back to back, each keeps showing the same moments,
 * the edit ends where it did, a transition stays on its cut, the export
 * renderer shows the cut exactly on the beat, and it is one undo step.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/beatsync.e2e.cjs
 * Set BEATSYNC_SHOTS=<dir> to save screenshots.
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-beatsync-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
// 120 BPM "music": a kick on every beat (0.5 s), a louder one on each bar, over a quiet pad.
run(['-f', 'lavfi', '-i', "aevalsrc='(0.25+0.45*eq(mod(floor(t/0.5),4),0))*sin(2*PI*70*t)*exp(-mod(t,0.5)*25)+0.04*sin(2*PI*330*t)':s=48000:d=30", '-ac', '2', path.join(SP, 'music.wav')])
// Solid-colour shots so the export renderer can tell them apart.
for (const [name, color] of [['red', 'red'], ['green', 'lime'], ['blue', 'blue'], ['yellow', 'yellow']])
  run(['-f', 'lavfi', '-i', `color=c=${color}:size=320x180:rate=30:duration=8`, '-vf', 'format=yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', path.join(SP, `${name}.mp4`)])
const log = (...a) => console.log('STEP', ...a)
const S = (s) => Math.round(s * 1e6)
const SHOTS = process.env.BEATSYNC_SHOTS

;(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.'],
    env: { ...process.env, XDG_CONFIG_HOME: path.join(SP, 'config'), CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: path.join(SP, 'home') }
  })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  const names = ['music.wav', 'red.mp4', 'green.mp4', 'blue.mp4', 'yellow.mp4']
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, names.map((f) => path.join(SP, f)))
  await win.click('text=Import')
  await win.waitForSelector(`.media-card >> nth=${names.length - 1}`)
  log('imported', names.length, 'files')

  const P = (fn, arg) => win.evaluate(fn, arg)
  const state = () => P(() => { const s = window.__clPreview.editor.getState(); return JSON.parse(JSON.stringify({ project: s.project, selection: s.selection })) })
  const apply = (label, fnSrc, arg) => P(([label, src, arg]) => {
    // eslint-disable-next-line no-new-func
    const fn = new Function('p', 'arg', src)
    const r = window.__clPreview.editor.getState().apply(label, (p) => fn(p, arg))
    if (!r.ok) throw new Error(r.error)
    return r.value ?? null
  }, [label, fnSrc, arg])
  const setPlayhead = (t) => P((t) => window.__clPreview.editor.getState().setPlayhead(t), t)
  const add = async (name, t = 0) => {
    await setPlayhead(S(t))
    await win.dblclick(`.media-card:has-text("${name}")`)
    const s = await state()
    const clip = Object.values(s.project.clips).find((c) => c.start === S(t) && s.project.media[c.mediaId].name === name)
    assert.ok(clip, `clip for ${name} added`)
    return clip.id
  }
  const shot = async (name) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await win.screenshot({ path: path.join(SHOTS, name) }) } }

  // ---- 1. Music on the timeline: beats are found by themselves.
  const musicId = await add('music.wav')
  await win.waitForFunction((id) => { const p = window.__clPreview.editor.getState().project; return !!p.media[p.clips[id].mediaId].beats }, musicId, { timeout: 60000 })
  let s = await state()
  const media = s.project.media[s.project.clips[musicId].mediaId]
  assert.ok(Math.abs(media.beats.bpm - 120) < 3, `tempo ${media.beats.bpm}`)
  const beats = media.beats.beats // music at 0, sourceIn 0: timeline time = source time
  log(`auto beats: ${beats.length} beats at ${media.beats.bpm} BPM without pressing Detect`)

  // ---- 2. An edit with cuts off the beat: 1.15 s red, 2.0 s green, 1.0 s blue, 1.6 s yellow, each from 2 s into its file.
  const lens = [1.15, 2.0, 1.0, 1.6]
  const ids = []
  for (const [i, n] of ['red.mp4', 'green.mp4', 'blue.mp4', 'yellow.mp4'].entries()) ids.push(await add(n, 10 + i * 3))
  await apply('Lay out edit', `
    const v = p.tracks.find((t) => t.kind === 'video')
    let t = 0
    arg.ids.forEach((id, i) => { const c = p.clips[id]; c.trackId = v.id; c.start = t; c.duration = arg.lens[i]; c.sourceIn = 2000000; t += arg.lens[i] })
  `, { ids, lens: lens.map(S) })
  await apply('Dissolve', `
    const id = 'trn_e2e'
    p.transitions[id] = { id, type: 'cross-dissolve', trackId: p.clips[arg[0]].trackId, fromClipId: arg[0], toClipId: arg[1], duration: 400000 }
  `, ids.slice(1, 3))
  s = await state()
  const before = ids.map((id) => s.project.clips[id])
  const endBefore = before[3].start + before[3].duration
  const nearestBeat = (t) => beats.reduce((b, x) => (Math.abs(x - t) < Math.abs(b - t) ? x : b), beats[0])
  const offBeat = before.slice(0, 3).map((c) => Math.abs(c.start + c.duration - nearestBeat(c.start + c.duration)))
  assert.ok(offBeat.every((d) => d > S(0.04)), `cuts start off the beat (${offBeat})`)
  await shot('beatsync-before.png')

  // ---- 3. Clip menu › Snap cuts to the beat.
  await win.click(`[data-clip-id="${ids[1]}"]`, { button: 'right', position: { x: 12, y: 8 } })
  await win.click('[data-testid="clip-menu-snap-beats"]')
  await win.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => /moved onto the beat/.test(t.textContent || '')), null, { timeout: 15000 })
  s = await state()
  const after = ids.map((id) => s.project.clips[id])
  for (let i = 0; i < 3; i++) {
    const cut = after[i].start + after[i].duration
    assert.ok(beats.some((b) => b === cut), `cut ${i + 1} on a beat (${cut} vs nearest ${nearestBeat(cut)})`)
    assert.equal(after[i + 1].start, cut, 'clips stay back to back')
    assert.ok(Math.abs(cut - (before[i].start + before[i].duration)) <= S(0.26), 'cut moved at most half a beat')
    // Rolling edit: the clip after the cut keeps its timing against the source (in-point moved with the cut).
    assert.equal(after[i + 1].sourceIn - after[i + 1].start, before[i + 1].sourceIn - before[i + 1].start, `clip ${i + 2} keeps its sync`)
  }
  assert.equal(after[0].start, 0, 'edit still starts at 0')
  assert.equal(after[3].start + after[3].duration, endBefore, 'edit ends where it did')
  assert.ok(s.project.transitions.trn_e2e, 'transition kept on its cut')
  log('clip menu: cuts at', after.slice(0, 3).map((c) => (c.start + c.duration) / 1e6))

  // The export renderer shows the cut exactly on the beat: blue just before the cut into yellow, yellow just after.
  const cut3 = after[2].start + after[2].duration
  const W = s.project.settings.width
  const H = s.project.settings.height
  const px = (t) => P(([t, x, y]) => window.__clPreview.pixelAt(t, x, y), [t, Math.round(W / 2), Math.round(H / 2)])
  const fps = s.project.settings.fps
  const pre = await px(cut3 - Math.round(1e6 / fps))
  const post = await px(cut3 + 1000)
  assert.ok(pre[2] > 180 && pre[0] < 80, `blue before the cut: ${pre}`)
  assert.ok(post[0] > 180 && post[1] > 180 && post[2] < 80, `yellow from the cut: ${post}`)
  await shot('beatsync-after.png')

  // ---- 4. One undo step restores the edit; redo puts it back.
  await P(() => window.__clPreview.editor.getState().undo())
  s = await state()
  ids.forEach((id, i) => assert.equal(s.project.clips[id].duration, before[i].duration, 'undo restores clip lengths'))
  await P(() => window.__clPreview.editor.getState().redo())
  s = await state()
  assert.equal(s.project.clips[ids[0]].start + s.project.clips[ids[0]].duration, after[0].start + after[0].duration, 'redo')

  // ---- 5. Beats section, Half density: the cuts (now on whole seconds) are on every other beat already, so nothing moves.
  await P((id) => window.__clPreview.editor.getState().select([id]), musicId)
  await win.waitForSelector('[data-testid="beat-snap-cuts"]')
  await win.selectOption('[data-testid="beat-density"]', 'half')
  await win.click('[data-testid="beat-snap-cuts"]')
  await win.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => /All 3 cuts are already on the beat/.test(t.textContent || '')), null, { timeout: 15000 })
  s = await state()
  const first = media.beats.downbeats[0]
  const half = beats.filter((_, i) => i >= first && (i - first) % 2 === 0)
  let onHalf = 0
  for (let i = 0; i < 3; i++) if (half.includes(s.project.clips[ids[i]].start + s.project.clips[ids[i]].duration)) onHalf++
  assert.equal(onHalf, 3, 'cuts on the half-time grid')
  ids.forEach((id, i) => assert.equal(s.project.clips[id].duration, after[i].duration, 'nothing moved'))
  log(`beats section, half density: ${onHalf}/3 cuts on every other beat`)
  await setPlayhead(S(2.5))
  await win.waitForTimeout(500)
  await shot('beatsync-section.png')

  const real = errors.filter((e) => !/Autofocus|DevTools|favicon|ResizeObserver|ERR_FILE_NOT_FOUND|Failed to load resource/.test(e))
  assert.deepEqual(real, [], 'no page errors')
  console.log('BEAT SYNC E2E PASSED')
  await app.close()
  process.exit(0)
})().catch(async (e) => {
  console.error('BEAT SYNC E2E FAILED:', e)
  process.exit(1)
})
