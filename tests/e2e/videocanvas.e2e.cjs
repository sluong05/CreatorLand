/**
 * Stream 1G (video / canvas) in the built app:
 *  1. Reverse a video clip from the Speed panel: a reversed preview copy is made in the
 *     background, live playback plays it smoothly (descending frames), export shows the
 *     source frames last-to-first; undo/redo.
 *  2. Speed up to 100× and the Duration field (typing 2 s on a 4 s clip = 2×), sound muted note.
 *  3. Aspect ratio: Original (first clip), 2.35:1 and a custom W × H typed in the Project panel.
 *  4. Per-clip canvas background (colour on one clip, blur on the next) in preview and export;
 *     Apply to all.
 *  5. Chroma-key eyedropper: click the backdrop in the player, the key colour is the clip's own
 *     (pre-adjustment) pixel and the backdrop disappears.
 *  6. On-canvas mask handles: drag the body, a corner, the rotate knob and the feather arrow;
 *     one undo step per drag; a keyframed position gets a key at the playhead.
 *  7. Hue / saturation / color / luminosity blend modes (GPU = CPU = W3C formula).
 *  8. New In / Out / Combo animations; preview equals the export render.
 *  9. Everything survives save (read back from the .cland).
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/videocanvas.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-videocanvas-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const log = (...a) => console.log('STEP', ...a)
const F = (n) => path.join(SP, n)
const S = (s) => Math.round(s * 1e6)
const W = 320
const H = 180
const TAG = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709']
// Frame-numbered clip: red = 2 × frame (30 fps, 4 s, 120 frames), with a tone.
run(['-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=30:d=4,format=rgb24,geq=r='2*N':g='0':b='0'`, '-f', 'lavfi', '-i', 'sine=d=4', '-shortest', '-c:v', 'libx264', '-crf', '4', '-g', '30', '-vf', 'format=yuv420p', ...TAG, '-c:a', 'aac', F('count.mp4')])
// Green-screen still: #00b140 backdrop with a red square in the middle.
run(['-f', 'lavfi', '-i', `color=c=0x00b140:s=${W}x${H}`, '-vf', `drawbox=x=120:y=50:w=80:h=80:color=0xff0000:t=fill`, '-frames:v', '1', F('green.png')])
run(['-f', 'lavfi', '-i', `color=c=0x0000ff:s=${W}x${H}`, '-frames:v', '1', F('blue.png')])
run(['-f', 'lavfi', '-i', `color=c=0xff0000:s=${W}x${H}`, '-frames:v', '1', F('red.png')])
const near = (a, b, tol) => Math.abs(a - b) <= tol

// W3C non-separable blend modes (what Canvas 2D implements), colours 0..1.
const lum = (c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]
const clipColor = (c) => {
  const l = lum(c)
  const n = Math.min(...c)
  const x = Math.max(...c)
  let o = c
  if (n < 0) o = o.map((v) => l + ((v - l) * l) / (l - n))
  if (x > 1) o = o.map((v) => l + ((v - l) * (1 - l)) / (x - l))
  return o
}
const setLum = (c, l) => clipColor(c.map((v) => v + (l - lum(c))))
const sat = (c) => Math.max(...c) - Math.min(...c)
const setSat = (c, s) => {
  const mx = Math.max(...c)
  const mn = Math.min(...c)
  if (mx === mn) return [0, 0, 0]
  return c.map((v) => (v === mx ? s : v === mn ? 0 : ((v - mn) * s) / (mx - mn)))
}
const BLEND = {
  hue: (cs, cb) => setLum(setSat(cs, sat(cb)), lum(cb)),
  saturation: (cs, cb) => setLum(setSat(cb, sat(cs)), lum(cb)),
  color: (cs, cb) => setLum(cs, lum(cb)),
  luminosity: (cs, cb) => setLum(cb, lum(cs))
}

;(async () => {
  const app = await _electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.'], env: { ...process.env, CREATORLAND_CACHE: F('cache'), CREATORLAND_HOME: F('home') } })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  const P = (fn, arg) => win.evaluate(fn, arg)
  const st = (fn, arg) => P(new Function('arg', `const s = window.__clPreview.editor.getState(); return (${fn})(s, arg)`), arg)
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [F('count.mp4'), F('green.png'), F('blue.png'), F('red.png')])
  await win.click('text=Import')
  await win.waitForFunction(() => {
    const m = Object.values(window.__clPreview.editor.getState().project.media)
    return m.length === 4 && m.every((x) => x.kind === 'image' || x.duration > 0)
  }, null, { timeout: 30000 })
  const setSize = (w, h) => P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = w; p.settings.height = h; p.settings.aspectPreset = 'custom'; p.settings.fps = 30 }), [w, h])
  await setSize(W, H)
  const clearClips = () => P(() => { const s = window.__clPreview.editor.getState(); s.clearSelection(); s.apply('clear', (p) => { for (const k of Object.keys(p.clips)) delete p.clips[k]; p.transitions = {} }) })
  const setPlayhead = (t) => P((t) => window.__clPreview.editor.getState().setPlayhead(t), t)
  const addAt = async (name, t) => {
    await setPlayhead(t)
    await win.dblclick(`.media-card:has-text("${name}")`)
    await win.waitForFunction(([n, t]) => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.start === t && window.__clPreview.editor.getState().project.media[c.mediaId].name === n), [name, t])
    return P(([n, t]) => Object.values(window.__clPreview.editor.getState().project.clips).find((c) => c.start === t && window.__clPreview.editor.getState().project.media[c.mediaId].name === n).id, [name, t])
  }
  const clip = (id) => P((id) => window.__clPreview.editor.getState().project.clips[id], id)
  const select = (id) => P((id) => window.__clPreview.editor.getState().select([id]), id)
  const px = (t, x, y, proc = 'auto') => P(([t, x, y, proc]) => window.__clPreview.pixelAt(t, x, y, proc), [t, x, y, proc])
  const undo = () => P(() => { document.activeElement?.blur?.(); window.__clPreview.editor.getState().undo() })
  const redo = () => P(() => window.__clPreview.editor.getState().redo())
  const depth = () => P(() => window.__clPreview.editor.getState().history.past.length)
  const typeIn = async (section, label, value) => {
    const input = win.locator(`[data-testid="${section}"] .num-field:has(.num-field__label:text-is("${label}")) input`).first()
    await input.fill(String(value))
    await input.press('Enter')
  }
  const srcRaw = execFileSync(ff, ['-v', 'error', '-i', F('count.mp4'), '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 30 })
  const SRC = (f) => srcRaw[(f * W * H + (H / 2) * W + W / 2) * 4]
  const exportFile = async (name, from, to, extra = {}) => {
    const out = F(name)
    await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, out)
    const r = await P(async ([from, to, extra]) => {
      const p = window.__clExport.project()
      const s = { ...window.__clExport.defaults(from, to), fps: 30, encoderSpeed: 'fast', includeAudio: false, ...extra }
      const outPath = await window.creatorland.export.chooseOutput('x', s.format)
      return window.creatorland.export.start(p, { ...s, outputPath: outPath })
    }, [from, to, extra])
    assert.ok(r.ok, r.error)
    const t0 = Date.now()
    for (;;) {
      const job = await P((n) => window.creatorland.export.list().then((r) => r.history.find((j) => j.name === n) ?? null), name)
      if (job) {
        assert.equal(job.state, 'done', job.error)
        break
      }
      if (Date.now() - t0 > 120000) throw new Error('export timed out')
      await new Promise((r) => setTimeout(r, 250))
    }
    return execFileSync(ff, ['-v', 'error', '-i', out, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 30 })
  }

  // ---------------------------------------------------------------- 1. Reverse
  const vid = await addAt('count.mp4', 0)
  await select(vid)
  await win.waitForSelector('[data-testid="speed-section"] [data-testid="reverse-toggle"]')
  await win.click('[data-testid="reverse-toggle"]')
  assert.equal((await clip(vid)).reverse, true, 'Reverse toggle reverses the video clip')
  await undo()
  assert.equal((await clip(vid)).reverse, false, 'undo')
  await redo()
  assert.equal((await clip(vid)).reverse, true, 'redo')
  // The shortcut (Alt+Shift+R, command reverseClip) toggles it too.
  await P(() => document.activeElement?.blur?.())
  await win.keyboard.press('Alt+Shift+R')
  await win.waitForFunction((id) => !window.__clPreview.editor.getState().project.clips[id].reverse, vid)
  await win.keyboard.press('Alt+Shift+R')
  await win.waitForFunction((id) => window.__clPreview.editor.getState().project.clips[id].reverse, vid)
  await win.waitForFunction(() => {
    const m = Object.values(window.__clPreview.editor.getState().project.media).find((x) => x.name === 'count.mp4')
    return !!m.reversedPath
  }, null, { timeout: 90000 })
  log('reversed preview copy ready:', await P(() => Object.values(window.__clPreview.editor.getState().project.media).find((x) => x.name === 'count.mp4').reversedPath))
  // Paused preview: exact frames, last first.
  const r0 = (await px(0, W / 2, H / 2))[0]
  const r1 = (await px(S(1), W / 2, H / 2))[0]
  log(`paused reversed preview red at 0 s: ${r0} (source last frame ${SRC(119)}), at 1 s: ${r1} (source frame 89 = ${SRC(89)})`)
  assert.ok(near(r0, SRC(119), 4) && near(r1, SRC(89), 4), 'paused reversed preview shows frames last-to-first')
  // Live playback: sample the player canvas; the reversed copy is playing and frames descend smoothly.
  await P(() => { const s = window.__clPreview.editor.getState(); s.clearSelection(); s.setPlayhead(0) })
  await win.waitForTimeout(500)
  const live = await P(async () => {
    const cv = document.querySelector('[data-testid="preview-canvas"]')
    const g = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    g.canvas.width = 8
    g.canvas.height = 8
    const s = window.__clPreview.editor.getState()
    s.setPlaying(true)
    const reds = []
    const t0 = performance.now()
    await new Promise((res) => {
      const tick = () => {
        g.drawImage(cv, cv.width / 2 - 4, cv.height / 2 - 4, 8, 8, 0, 0, 8, 8)
        reds.push(g.getImageData(4, 4, 1, 1).data[0])
        if (performance.now() - t0 < 2000) requestAnimationFrame(tick)
        else res()
      }
      requestAnimationFrame(tick)
    })
    window.__clPreview.editor.getState().setPlaying(false)
    const usingRev = [...document.querySelectorAll('video')].some((v) => v.src.includes('reversed'))
    return { reds, usingRev }
  })
  const distinct = new Set(live.reds.map((r) => Math.round(r / 2))).size
  let rises = 0
  for (let i = 1; i < live.reds.length; i++) if (live.reds[i] > live.reds[i - 1] + 6) rises++
  log(`live reversed playback: ${live.reds.length} samples, ${distinct} distinct frames in 2 s, ${rises} upward jumps, reversed copy element: ${live.usingRev}`)
  assert.ok(live.usingRev, 'live playback plays the reversed copy')
  // The player redraws every animation frame (few under xvfb/SwiftShader on a busy machine): nearly every
  // redraw must show a new frame (seek-driven reverse repeats frames while seeks are in flight).
  assert.ok(live.reds.length >= 5 && distinct >= Math.max(5, 0.7 * live.reds.length), `reversed playback shows a new frame on (nearly) every redraw (${distinct}/${live.reds.length})`)
  assert.ok(rises <= 2, 'frames go down while playing reversed')
  // Export (frame by frame: reverse is not an FFmpeg cut): source frames last to first.
  {
    const raw = await exportFile('reverse.mp4', 0, S(2))
    const R = (f) => raw[(f * W * H + (H / 2) * W + W / 2) * 4]
    const N = raw.length / (W * H * 4)
    assert.equal(N, 60)
    for (const f of [0, 1, 10, 30, 59]) assert.ok(near(R(f), SRC(119 - f), 3), `export frame ${f} = source frame ${119 - f} (${R(f)} vs ${SRC(119 - f)})`)
    log('reversed export: frames 0,1,10,30,59 = source 119,118,109,89,60')
  }

  // ---------------------------------------------------------------- 2. Speed to 100× + duration
  await select(vid)
  await win.waitForSelector('[data-testid="speed-section"]')
  await typeIn('speed-section', 'Duration', 2)
  await win.waitForFunction((id) => window.__clPreview.editor.getState().project.clips[id].duration === 2_000_000, vid)
  assert.ok(near((await clip(vid)).speed, 2, 1e-6), 'typing 2 s on a 4 s clip sets 2×')
  await typeIn('speed-section', 'Speed', 50)
  await win.waitForFunction((id) => Math.abs(window.__clPreview.editor.getState().project.clips[id].speed - 50) < 1e-9, vid)
  assert.equal((await clip(vid)).duration, 80_000, '50× on a 4 s clip = 0.08 s')
  await win.waitForSelector('[data-testid="speed-muted-note"]')
  await typeIn('speed-section', 'Speed', 250)
  await win.waitForFunction((id) => Math.abs(window.__clPreview.editor.getState().project.clips[id].speed - 100) < 1e-9, vid)
  assert.equal((await clip(vid)).duration, 40_000, 'speed field clamps to 100×')
  // 100×: the paused frame at 20 ms is source 2 s (frame 60).
  assert.ok(near((await px(20_000, W / 2, H / 2))[0], SRC(60), 4), '100× (reversed) preview shows source frame 60 at 20 ms')
  log('duration field and 50×/100× ok, sound muted note shown')
  await P(() => { document.activeElement?.blur?.(); const s = window.__clPreview.editor.getState(); for (let i = 0; i < 3; i++) s.undo() })
  assert.equal((await clip(vid)).duration, 4_000_000, 'undo back to 1×')

  // ---------------------------------------------------------------- 3. Aspect ratio + custom size
  await P(() => window.__clPreview.editor.getState().clearSelection())
  await setSize(1920, 1080)
  await win.selectOption('[data-testid="aspect-select"]', 'original')
  let set = await P(() => window.__clPreview.editor.getState().project.settings)
  assert.deepEqual([set.width, set.height, set.aspectPreset], [W, H, 'custom'], 'Original = first clip size')
  await win.selectOption('[data-testid="aspect-select"]', '2.35:1')
  set = await P(() => window.__clPreview.editor.getState().project.settings)
  assert.deepEqual([set.width, set.height, set.aspectPreset], [2538, 1080, '2.35:1'])
  await win.waitForSelector('[data-testid="canvas-size"]')
  await typeIn('canvas-size', 'W', 1201)
  await typeIn('canvas-size', 'H', 628)
  set = await P(() => window.__clPreview.editor.getState().project.settings)
  assert.deepEqual([set.width, set.height, set.aspectPreset], [1202, 628, 'custom'], 'custom W × H (made even)')
  await undo()
  set = await P(() => window.__clPreview.editor.getState().project.settings)
  assert.equal(set.height, 1080, 'undo one size step')
  log('aspect: Original, 2.35:1, custom 1202×628 ok')

  // ---------------------------------------------------------------- 4. Per-clip canvas background
  await clearClips()
  await setSize(180, 320) // 9:16: the 16:9 clips leave bars top and bottom
  const a = await addAt('count.mp4', 0)
  const b = await addAt('count.mp4', S(4))
  await select(a)
  await win.waitForSelector('[data-testid="canvas-bg-section"]')
  await win.click('[data-testid="canvas-bg-color"]')
  await win.waitForSelector('[data-testid="canvas-bg-picker"]')
  await win.locator('[data-testid="canvas-bg-picker"]').fill('#ff00ff')
  await win.waitForFunction((id) => window.__clPreview.editor.getState().project.clips[id].visual.canvasBackground?.color === '#ff00ff', a)
  await select(b)
  await win.click('[data-testid="canvas-bg-blur"]')
  await win.click('[data-testid="canvas-bg-blur-3"]')
  assert.deepEqual((await clip(b)).visual.canvasBackground, { type: 'blur', amount: 0.6 })
  const bar = async (t) => px(t, 90, 20)
  const pa = await bar(S(1))
  const pb = await bar(S(7))
  log('letterbox pixel: clip A', pa.join(','), 'clip B', pb.join(','))
  assert.ok(near(pa[0], 255, 2) && pa[1] < 3 && near(pa[2], 255, 2), 'clip A shows its own colour')
  assert.ok(pb[0] > 40 && pb[1] < 20 && pb[2] < 20, 'clip B shows its blurred picture (red, not black)')
  {
    const raw = await exportFile('canvasbg.mp4', 0, S(8))
    const at = (f, x, y) => Array.from(raw.subarray((f * 180 * 320 + y * 180 + x) * 4, (f * 180 * 320 + y * 180 + x) * 4 + 3))
    const ea = at(30, 90, 20)
    const eb = at(210, 90, 20)
    log('export letterbox: clip A', ea.join(','), 'clip B', eb.join(','))
    assert.ok(near(ea[0], 255, 8) && ea[1] < 12 && near(ea[2], 255, 8), 'export: clip A colour')
    assert.ok(near(eb[0], pb[0], 12) && eb[1] < 24, 'export: clip B blur matches the preview')
    // Blur is smooth: neighbouring letterbox pixels differ little.
    const row = [10, 30, 50, 70, 90, 110, 130, 150, 170].map((x) => at(210, x, 20)[0])
    for (let i = 1; i < row.length; i++) assert.ok(Math.abs(row[i] - row[i - 1]) < 30, `blurred letterbox is smooth: ${row.join(' ')}`)
  }
  await win.click('[data-testid="canvas-bg-apply-all"]')
  const proj = await P(() => window.__clPreview.editor.getState().project)
  assert.deepEqual(proj.settings.background, { type: 'blur', amount: 0.6 }, 'Apply to all sets the project background')
  assert.ok(!proj.clips[a].visual.canvasBackground && !proj.clips[b].visual.canvasBackground, 'and clears the per-clip overrides')
  await undo()
  assert.equal((await clip(a)).visual.canvasBackground.color, '#ff00ff', 'undo Apply to all')
  log('per-clip canvas background ok (preview + export + apply to all)')

  // ---------------------------------------------------------------- 5. Chroma-key eyedropper
  await clearClips()
  await setSize(W, H)
  const g = await addAt('green.png', 0)
  await select(g)
  await P((id) => window.__clPreview.editor.getState().apply('bright', (p) => { p.clips[id].visual.adjustments.brightness = 0.5; p.clips[id].visual.chromaKey.enabled = true; p.clips[id].visual.chromaKey.color = '#0000ff' }), g)
  await win.waitForSelector('[data-testid="chroma-pick"]')
  await win.click('[data-testid="chroma-pick"]')
  await win.waitForSelector('[data-testid="key-picker-layer"]')
  const box = await win.locator('[data-testid="canvas-overlay"]').boundingBox()
  const scr = (x, y) => ({ x: box.x + (x / W) * box.width, y: box.y + (y / H) * box.height })
  {
    const p = scr(30, 30)
    await win.mouse.click(p.x, p.y)
  }
  await win.waitForFunction((id) => window.__clPreview.editor.getState().project.clips[id].visual.chromaKey.color !== '#0000ff', g, { timeout: 15000 })
  const key = (await clip(g)).visual.chromaKey.color
  const rgb = [1, 3, 5].map((i) => parseInt(key.slice(i, i + 2), 16))
  log('picked key colour', key)
  assert.ok(near(rgb[0], 0x00, 3) && near(rgb[1], 0xb1, 3) && near(rgb[2], 0x40, 3), `picked the source backdrop colour, not the brightened one (${key})`)
  const keyed = await px(S(1), 30, 30)
  const kept = await px(S(1), 160, 90)
  assert.ok(keyed[1] < 30, `backdrop removed (${keyed.join(',')})`)
  assert.ok(kept[0] > 200, 'the subject stays')
  assert.equal(await P(() => !!document.querySelector('[data-testid="key-picker-layer"]')), false, 'picker closes after one pick')
  log('eyedropper picked #00b140 ±3 and keyed out the backdrop')

  // ---------------------------------------------------------------- 6. On-canvas mask handles
  await P((id) => window.__clPreview.editor.getState().apply('reset', (p) => { const v = p.clips[id].visual; v.adjustments.brightness = 0; v.chromaKey.enabled = false }), g)
  await setPlayhead(S(0.5))
  await select(g)
  await win.selectOption('[data-testid="mask-shape"]', 'rectangle')
  await win.waitForSelector('[data-testid="mask-gizmo"]')
  const mask = async () => (await clip(g)).visual.mask
  const m0 = await mask()
  const dragOn = async (sel, dx, dy) => {
    const bb = await win.locator(sel).first().boundingBox()
    const x = bb.x + bb.width / 2
    const y = bb.y + bb.height / 2
    await win.mouse.move(x, y)
    await win.mouse.down()
    await win.mouse.move(x + dx / 2, y + dy / 2, { steps: 3 })
    await win.mouse.move(x + dx, y + dy, { steps: 3 })
    await win.mouse.up()
  }
  const k = box.width / W // screen px per canvas px
  let d0 = await depth()
  await dragOn('[data-mask-handle="center"]', 32 * k, 0)
  let m1 = await mask()
  log('mask moved', m0.centerX, '->', m1.centerX)
  assert.ok(near(m1.centerX, m0.centerX + 32 / W, 0.01) && near(m1.centerY, m0.centerY, 0.01), 'body drag moves the mask')
  assert.equal(await depth(), d0 + 1, 'one undo step per drag')
  d0 = await depth()
  await dragOn('[data-mask-handle="1,1"]', 20 * k, 10 * k)
  const m2 = await mask()
  assert.ok(m2.width > m1.width && m2.height > m1.height, 'corner handle grows the mask')
  await dragOn('[data-mask-handle="rotate"]', 60 * k, 30 * k)
  assert.ok(Math.abs((await mask()).rotation) > 5, 'rotate knob rotates')
  await dragOn('[data-mask-handle="feather"]', 0, 12 * k)
  assert.ok((await mask()).feather > 0.02, 'feather arrow softens the edge')
  // Rendered: the moved mask edge is soft now and the clip shows inside it.
  {
    const mm = await mask()
    const inside = await px(S(0.5), Math.round(mm.centerX * W), Math.round(mm.centerY * H))
    assert.ok(Math.max(inside[0], inside[1]) > 150, `clip visible inside the mask (${inside})`)
  }
  await undo()
  assert.equal((await mask()).feather, 0, 'undo the feather drag')
  // Keyframed position: dragging writes a key at the playhead instead of the static value.
  await P((id) => window.__clPreview.editor.getState().apply('keys', (p) => { p.clips[id].keyframes['visual.mask.centerX'] = [{ id: 'k1', time: 0, value: 0.4, easing: 'linear' }, { id: 'k2', time: 1_000_000, value: 0.6, easing: 'linear' }] }), g)
  const staticX = (await mask()).centerX
  await dragOn('[data-mask-handle="center"]', -16 * k, 0)
  const kc = await clip(g)
  const keys = kc.keyframes['visual.mask.centerX']
  log('keyed mask x after drag:', JSON.stringify(keys.map((x) => [x.time, +x.value.toFixed(3)])))
  assert.equal(keys.length, 3, 'a key is added at the playhead')
  assert.ok(keys.some((x) => x.time === 500_000 && near(x.value, 0.5 - 16 / W, 0.01)), 'at the dragged position')
  assert.equal(kc.visual.mask.centerX, staticX, 'static value untouched')
  await win.keyboard.press('Escape')
  await win.waitForSelector('[data-testid="mask-gizmo"]', { state: 'detached' })
  log('mask handles: move, resize, rotate, feather, keyframe-aware, one undo per drag')

  // ---------------------------------------------------------------- 7. Blend modes
  await clearClips()
  await addAt('blue.png', 0)
  const top = await addAt('red.png', 0)
  assert.notEqual((await clip(top)).trackId, (await P(() => Object.values(window.__clPreview.editor.getState().project.clips).find((c) => window.__clPreview.editor.getState().project.media[c.mediaId].name === 'blue.png').trackId)), 'red on its own track above')
  for (const mode of ['hue', 'saturation', 'color', 'luminosity']) {
    await P(([id, mode]) => window.__clPreview.editor.getState().apply('blend', (p) => void (p.clips[id].visual.blendMode = mode)), [top, mode])
    const gpu = await px(S(1), 160, 90, 'auto')
    const cpu = await px(S(1), 160, 90, 'cpu')
    const want = BLEND[mode]([1, 0, 0], [0, 0, 1]).map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255))
    log(`blend ${mode}: gpu ${gpu.slice(0, 3)} cpu ${cpu.slice(0, 3)} W3C ${want}`)
    for (let i = 0; i < 3; i++) {
      assert.ok(near(gpu[i], cpu[i], 2), `${mode}: GPU = CPU`)
      assert.ok(near(gpu[i], want[i], 8), `${mode}: matches the W3C formula`)
    }
  }
  // The UI lists them.
  await select(top)
  const opts = await win.$$eval('select', (ss) => ss.flatMap((s) => [...s.options].map((o) => o.value)))
  for (const mode of ['hue', 'saturation', 'color', 'luminosity']) assert.ok(opts.includes(mode), `${mode} offered in the blend menu`)
  log('hue / saturation / color / luminosity blend modes ok')

  // ---------------------------------------------------------------- 8. Animations
  await clearClips()
  const img = await addAt('red.png', 0) // 5 s photo
  await select(img)
  await win.waitForSelector('[data-testid="anim-in"]')
  await win.selectOption('[data-testid="anim-in"]', 'turn')
  await win.selectOption('[data-testid="anim-out"]', 'blur')
  let ic = await clip(img)
  assert.equal(ic.visual.animationIn.preset, 'turn')
  assert.equal(ic.visual.animationOut.preset, 'blur')
  const inDur = ic.visual.animationIn.duration
  assert.ok((await px(0, 160, 90))[0] < 10, 'Turn in: invisible at the start')
  assert.ok((await px(inDur, 160, 90))[0] > 245, 'at rest after its length')
  assert.ok((await px(inDur, 4, 4))[0] > 245, 'fully in place (corners covered)')
  const preview = async (t) => (await px(t, 20, 20))
  const exportPx = async (t) => {
    const fr = await P(([t]) => window.__clExport.renderFrame(t, 1), [t])
    const b64 = Buffer.from(fr.rgba, 'base64')
    return Array.from(b64.subarray((20 * W + 20) * 4, (20 * W + 20) * 4 + 3))
  }
  for (const t of [S(0.2), S(4.8)]) {
    const a1 = await preview(t)
    const e1 = await exportPx(t)
    for (let i = 0; i < 3; i++) assert.ok(near(a1[i], e1[i], 2), `preview = export at ${t}`)
  }
  await win.selectOption('[data-testid="anim-combo"]', 'combo-zoom-wave')
  ic = await clip(img)
  assert.equal(ic.visual.animationLoop.preset, 'combo-zoom-wave')
  assert.ok(!ic.visual.animationIn && !ic.visual.animationOut, 'a combo replaces In / Out')
  // Corner pixel: at 2.5 s the picture is zoomed 1.2× so the corner is still red; at 0 it's exactly in place.
  assert.ok((await px(S(2.5), 1, 1))[0] > 240 && (await px(0, 1, 1))[0] > 240)
  await undo()
  assert.equal((await clip(img)).visual.animationIn.preset, 'turn', 'undo the combo restores In')
  log('In/Out/Combo animations ok, preview = export render')

  // ---------------------------------------------------------------- 9. Save and read back
  await P(([img]) => window.__clPreview.editor.getState().apply('combo', (p) => { p.clips[img].visual.blendMode = 'luminosity'; p.clips[img].visual.canvasBackground = { type: 'blur', amount: 0.35 } }), [img])
  await win.dblclick('.project-name')
  await win.fill('.project-name-input', 'Video Canvas')
  await win.press('.project-name-input', 'Enter')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', 'save'))
  await win.waitForFunction(() => !document.querySelector('.project-name__dirty'))
  // The project may already have an auto-saved file name: read the newest .cland.
  const dir = path.join(SP, 'home', 'Projects')
  const file = fs.readdirSync(dir).filter((f) => f.endsWith('.cland')).map((f) => path.join(dir, f)).sort((x, y) => fs.statSync(y).mtimeMs - fs.statSync(x).mtimeMs)[0]
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
  const sc = saved.clips[img]
  assert.equal(sc.visual.blendMode, 'luminosity')
  assert.deepEqual(sc.visual.canvasBackground, { type: 'blur', amount: 0.35 })
  assert.equal(sc.visual.animationIn.preset, 'turn')
  assert.ok(Object.values(saved.media).find((m) => m.name === 'count.mp4').reversedPath, 'reversed preview copy is remembered')
  log('saved .cland keeps blend mode, canvas background, animations, reversed copy')

  const relevant = errors.filter((e) => !/Autofill|DevTools/.test(e))
  assert.deepEqual(relevant, [], 'no renderer errors')
  console.log('VIDEOCANVAS E2E PASSED', SP)
  await app.close()
})().catch(async (e) => {
  console.error(e)
  process.exit(1)
})
