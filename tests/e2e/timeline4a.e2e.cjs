/**
 * Stream 4A, end to end in the real app:
 *  1. TR-014 + AU-006: a cross-dissolve between two cuts of one file that has
 *     white flash frames and 1 kHz clicks at the SAME source times. The flashes
 *     at source 5.8 s (before the incoming clip's in point) and 3.2 s (after the
 *     outgoing clip's out point) only exist in the handles. The export (fast
 *     path and frame-by-frame) must show each flash on the frame where its
 *     click is heard: picture and sound stay in sync through the transition.
 *     The paused preview shows the same flashes.
 *  2. UI-019: loop toggle (transport button, menu command, ⌘⇧L), persists in
 *     preview settings; with In/Out 2–4 s, after 5 s of playback the playhead
 *     is still between 2 and 4 s.
 *  3. KB-043: clip right-click › Crop › 1:1 crops the clip (undoable).
 *  4. TL-047: dragging library media with ⌥ over a main-track clip shows a
 *     Replace hint; dropping replaces the clip's footage (place, length and
 *     transition kept; one undo).
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/timeline4a.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-tl4a-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const log = (...a) => console.log('STEP', ...a)
const F = (n) => path.join(SP, n)
const S = (s) => Math.round(s * 1_000_000)
const W = 320
const H = 180
const FPS = 30
const tag = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709']
// Flash frames 30, 96, 174 (1.0, 3.2, 5.8 s) and 20 ms 1 kHz clicks at the same times.
const FLASH_SRC = [1.0, 3.2, 5.8]
const flashExpr = FLASH_SRC.map((t) => `eq(N,${Math.round(t * FPS)})`).join('+')
const clickExpr = FLASH_SRC.map((t) => `between(t,${t},${t + 0.02})`).join('+')
run([
  '-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=${FPS}:d=10,format=gray,geq=lum='if(${flashExpr},235,16)'`,
  '-f', 'lavfi', '-i', `aevalsrc='if(${clickExpr},0.8*sin(2*PI*1000*t),0)':s=48000:d=10`,
  '-vf', 'format=yuv420p', ...tag, '-c:v', 'libx264', '-crf', '10', '-g', '15', '-c:a', 'aac', '-b:a', '192k', '-shortest', F('av.mp4')
])
run(['-f', 'lavfi', '-i', 'color=c=red:s=200x200', '-frames:v', '1', F('pic.png')])

;(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.', `--user-data-dir=${F('userData')}`],
    env: { ...process.env, CREATORLAND_CACHE: F('cache'), CREATORLAND_HOME: F('home'), XDG_CONFIG_HOME: F('xdg') }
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
  const P = (fn, arg) => win.evaluate(fn, arg)
  const menu = (cmd) => app.evaluate(({ BrowserWindow }, cmd) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', cmd), cmd)
  const ed = (fn, arg) => P(fn, arg)
  const undo = () => ed(() => window.__clPreview.editor.getState().undo())
  const blur = () => P(() => document.activeElement && document.activeElement.blur && document.activeElement.blur())
  const setPlayhead = (t) => ed((t) => window.__clPreview.editor.getState().setPlayhead(t), t)
  await app.evaluate(({ dialog }, files) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files })
  }, [F('av.mp4'), F('pic.png')])
  await win.click('text=Import')
  await win.waitForFunction(() => {
    const m = Object.values(window.__clPreview.editor.getState().project.media)
    return m.length === 2 && m.every((x) => x.kind === 'image' || x.duration > 0)
  }, null, { timeout: 30000 })
  await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => {
    p.settings.width = w
    p.settings.height = h
    p.settings.aspectPreset = '16:9'
    p.settings.fps = 30
  }), [W, H])
  await win.dblclick('.media-card:has-text("av.mp4")')
  await win.dblclick('.media-card:has-text("av.mp4")')
  // A: source 0–3 s at 0–3 s; B: source 6–9 s at 3–6 s; cross-dissolve 1 s (window 2.5–3.5 s).
  const ids = await ed(() => {
    const ed = window.__clPreview.editor.getState()
    ed.apply('layout', (p) => {
      const cs = Object.values(p.clips).filter((c) => c.type === 'video').sort((x, y) => x.start - y.start)
      cs[0].start = 0
      cs[0].sourceIn = 0
      cs[0].duration = 3_000_000
      cs[1].start = 3_000_000
      cs[1].sourceIn = 6_000_000
      cs[1].duration = 3_000_000
      // Both on the main track (the second double-click put B on a new track above).
      cs[1].trackId = cs[0].trackId
      p.tracks = p.tracks.filter((t) => t.kind !== 'video' || Object.values(p.clips).some((c) => c.trackId === t.id))
      p.transitions = { tr1: { id: 'tr1', type: 'cross-dissolve', trackId: cs[0].trackId, fromClipId: cs[0].id, toClipId: cs[1].id, duration: 1_000_000 } }
    })
    return Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'video').sort((x, y) => x.start - y.start).map((c) => c.id)
  })
  assert.equal(ids.length, 2)
  const clipCount = await ed(() => Object.keys(window.__clPreview.editor.getState().project.clips).length)
  assert.equal(clipCount, 2, 'video clips carry their own sound (no separate audio clips)')

  // ---- 1. A/V sync through the transition, in the export.
  let lastJob = null
  const exportTo = async (name) => {
    const out = F(name)
    await app.evaluate(({ dialog }, p) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: p })
    }, out)
    const r = await P(async (name) => {
      const p = window.__clExport.project()
      const s = { ...window.__clExport.defaults(0, 6_000_000), fps: 30, encoderSpeed: 'fast', includeAudio: true }
      const outPath = await window.creatorland.export.chooseOutput(name.replace(/\.[^.]+$/, ''), s.format)
      return window.creatorland.export.start(p, { ...s, outputPath: outPath })
    }, name)
    assert.ok(r.ok, r.error)
    const t0 = Date.now()
    for (;;) {
      const job = await P((n) => window.creatorland.export.list().then((r) => r.history.find((j) => j.name === n) ?? null), name)
      if (job) {
        assert.equal(job.state, 'done', job.error)
        lastJob = job
        break
      }
      if (Date.now() - t0 > 240000) throw new Error('export timed out')
      await new Promise((r) => setTimeout(r, 250))
    }
    const files = fs.readdirSync(SP).filter((f) => f.startsWith(name.replace(/\.[^.]+$/, '')))
    return F(files.find((f) => /\.(mp4|mov)$/.test(f)) ?? name)
  }
  const analyse = (file) => {
    const gray = execFileSync(ff, ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 30 })
    const n = gray.length / (W * H)
    const means = []
    for (let f = 0; f < n; f++) {
      let s = 0
      for (let k = f * W * H; k < (f + 1) * W * H; k += 7) s += gray[k]
      means.push(s / Math.ceil((W * H) / 7))
    }
    const base = means.slice().sort((a, b) => a - b)[Math.floor(means.length / 2)]
    const flashes = []
    for (let f = 0; f < n; f++) if (means[f] - base > 25) flashes.push(f)
    const pcm = execFileSync(ff, ['-v', 'error', '-i', file, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1 << 30 })
    const a = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.length / 4)
    const onsets = []
    let last = -1e9
    for (let i = 0; i < a.length; i++) {
      if (Math.abs(a[i]) > 0.1 && i - last > 48000 * 0.2) onsets.push(i / 48000)
      if (Math.abs(a[i]) > 0.1) last = i
    }
    return { flashes, onsets, means, base }
  }
  const checkSync = (label, file) => {
    const { flashes, onsets, means, base } = analyse(file)
    log(`${label}: flash frames ${flashes.join(',')} (luma +${flashes.map((f) => (means[f] - base).toFixed(0)).join(',+')}); click onsets ${onsets.map((t) => t.toFixed(3)).join(', ')} s`)
    // Timeline times: 1.0 (plain cut), 2.8 (incoming clip's handle), 3.2 (outgoing clip's handle).
    const expect = [1.0, 2.8, 3.2]
    assert.equal(flashes.length, 3, `${label}: three flashes (two only exist in the handles): ${flashes}`)
    assert.equal(onsets.length, 3, `${label}: three clicks: ${onsets}`)
    const offsets = []
    for (let i = 0; i < 3; i++) {
      const vt = flashes[i] / FPS
      assert.ok(Math.abs(vt - expect[i]) <= 1.01 / FPS, `${label}: flash ${i} at ${vt.toFixed(3)} s, expected ${expect[i]} s`)
      assert.ok(Math.abs(onsets[i] - expect[i]) <= 0.03, `${label}: click ${i} at ${onsets[i].toFixed(3)} s, expected ${expect[i]} s`)
      offsets.push(onsets[i] - vt)
    }
    // Through the transition the A/V offset is the same as on the plain cut (within a frame).
    for (const o of offsets.slice(1)) assert.ok(Math.abs(o - offsets[0]) <= 1 / FPS + 0.002, `${label}: A/V offset in the transition ${(o * 1000).toFixed(0)} ms vs ${(offsets[0] * 1000).toFixed(0)} ms on the cut`)
    log(`${label}: A/V offsets ${offsets.map((o) => (o * 1000).toFixed(0) + ' ms').join(', ')}`)
  }
  // TL4A_SKIP_EXPORT=1 skips the slow export part while debugging the UI steps.
  if (!process.env.TL4A_SKIP_EXPORT) {
  checkSync('fast export', await exportTo('sync.mp4'))
  assert.ok(lastJob.notes.some((n) => /^Fast export/.test(n)), `fast export path used: ${JSON.stringify(lastJob.notes)}`)
  await P(() => localStorage.setItem('creatorland.export.directOff', '1'))
  checkSync('frame-by-frame export', await exportTo('sync-frames.mp4'))
  await P(() => localStorage.removeItem('creatorland.export.directOff'))
  // Paused preview: the handle flashes show at 2.8 and 3.2 s, not one frame before.
  const lumaAt = async (t) => {
    const rgba = Buffer.from((await P(([t]) => window.__clExport.renderFrame(t, 1), [t])).rgba, 'base64')
    let s = 0
    for (let k = 0; k < rgba.length; k += 4 * 7) s += rgba[k + 1]
    return s / (rgba.length / (4 * 7))
  }
  const fr = (f) => Math.round((f * 1e6) / FPS)
  const pre = { a: await lumaAt(fr(83)), b: await lumaAt(fr(84)), c: await lumaAt(fr(95)), d: await lumaAt(fr(96)) }
  log('preview luma frames 83/84/95/96:', Object.values(pre).map((v) => v.toFixed(1)).join(' '))
  assert.ok(pre.b - pre.a > 25 && pre.d - pre.c > 25, 'preview shows the handle flashes at the right frames')
  log('A/V sync through the transition ok')
  }

  // ---- 2. UI-019 loop playback.
  const loopOn = () => P(() => document.querySelector('[data-testid="transport-loop"]').dataset.on === '1')
  assert.equal(await loopOn(), false)
  await win.click('[data-testid="transport-loop"] button')
  assert.equal(await loopOn(), true, 'transport button turns loop on')
  assert.equal(await win.locator('[data-testid="transport-loop"] button[aria-pressed="true"]').count(), 1)
  assert.equal(await P(() => JSON.parse(localStorage.getItem('creatorland.preview.v1')).loop), true, 'loop persists in preview prefs')
  await setPlayhead(S(2))
  await menu('markIn')
  await setPlayhead(S(4))
  await menu('markOut')
  await win.waitForFunction(() => {
    const r = window.__clPreview.editor.getState().project.settings
    return JSON.stringify(r).includes('2000000') && JSON.stringify(r).includes('4000000')
  }, null, { timeout: 5000 }).catch(() => undefined)
  await setPlayhead(S(2))
  await ed(() => window.__clPreview.editor.getState().setPlaying(true))
  await new Promise((r) => setTimeout(r, 5000))
  const after = await ed(() => ({ t: window.__clPreview.editor.getState().playhead, playing: window.__clPreview.editor.getState().playing }))
  log('after 5 s of loop playback:', after)
  assert.equal(after.playing, true, 'still playing after the Out point')
  assert.ok(after.t >= S(2) && after.t < S(4), `playhead between In and Out: ${after.t}`)
  await ed(() => window.__clPreview.editor.getState().setPlaying(false))
  await menu('toggleLoop')
  assert.equal(await loopOn(), false, 'menu command turns loop off')
  await blur()
  await win.keyboard.press('Control+Shift+L')
  assert.equal(await loopOn(), true, '⌘⇧L turns loop on')
  await blur()
  await win.keyboard.press('Control+Shift+L')
  assert.equal(await loopOn(), false)
  // Loop off: Play stops at the end as before.
  await setPlayhead(S(5.5))
  await ed(() => window.__clPreview.editor.getState().setPlaying(true))
  await win.waitForFunction(() => !window.__clPreview.editor.getState().playing, null, { timeout: 5000 })
  await menu('clearRange')
  log('loop playback ok')

  // ---- 3. KB-043 Crop in the clip menu.
  await ed((id) => window.__clPreview.editor.getState().select([id]), ids[0])
  await win.click(`.clip[data-clip-id="${ids[0]}"]`, { button: 'right', position: { x: 30, y: 8 } })
  await win.waitForSelector('[data-testid="clip-menu-crop"]')
  await win.hover('[data-testid="clip-menu-crop"]')
  await win.click('[data-testid="clip-menu-crop-1-1"]')
  const crop = await ed((id) => window.__clPreview.editor.getState().project.clips[id].visual.crop, ids[0])
  log('crop after 1:1:', crop)
  assert.ok(crop.left > 0.1 && crop.right > 0.1, 'a 16:9 clip cropped to 1:1 loses its sides')
  await P(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  await blur()
  await win.keyboard.press('Escape')
  await undo()
  const crop0 = await ed((id) => window.__clPreview.editor.getState().project.clips[id].visual.crop, ids[0])
  assert.ok(crop0.left === 0 && crop0.right === 0, 'undo removes the crop')
  log('clip menu crop ok')

  // ---- 4. TL-047 ⌥-drop onto a main-track clip = Replace.
  const picId = await ed(() => Object.values(window.__clPreview.editor.getState().project.media).find((m) => m.name === 'pic.png').id)
  const pps = await ed(() => window.__clPreview.editor.getState().pxPerSecond)
  const lanes = await win.locator('.timeline__lanes').boundingBox()
  const clipBox = await win.locator(`.clip[data-clip-id="${ids[1]}"]`).boundingBox()
  const x = lanes.x + 4.5 * pps
  const y = clipBox.y + clipBox.height / 2
  const drag = (types, alt) =>
    P(({ x, y, id, types, alt }) => {
      const dt = new DataTransfer()
      dt.setData('application/x-creatorland-media', id)
      const el = document.elementFromPoint(x, y)
      for (const type of types) el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: x, clientY: y, altKey: alt }))
    }, { x, y, id: picId, types, alt })
  await drag(['dragenter', 'dragover'], true)
  await win.waitForSelector(`[data-testid="drop-replace"][data-clip-id="${ids[1]}"]`, { timeout: 3000 })
  assert.equal(await win.locator('[data-testid="drop-replace"]').innerText(), 'Replace')
  await drag(['dragover'], false)
  await win.waitForFunction(() => !document.querySelector('[data-testid="drop-replace"]'), null, { timeout: 3000 })
  await drag(['dragover', 'drop'], true)
  const b = await ed((id) => {
    const p = window.__clPreview.editor.getState().project
    const c = p.clips[id]
    return { type: c.type, media: p.media[c.mediaId].name, start: c.start, duration: c.duration, clips: Object.keys(p.clips).length, transitions: Object.keys(p.transitions).length }
  }, ids[1])
  log('after ⌥-drop:', b)
  assert.deepEqual(b, { type: 'image', media: 'pic.png', start: S(3), duration: S(3), clips: 2, transitions: 1 }, 'clip replaced in place, transition kept')
  await undo()
  assert.equal(await ed((id) => window.__clPreview.editor.getState().project.clips[id].type, ids[1]), 'video', 'one undo restores the footage')
  log('⌥-drop replace ok')

  const bad = errors.filter((e) => !/Autofill|ResizeObserver|DevTools/.test(e))
  assert.deepEqual(bad, [], 'no renderer errors')
  await app.close()
  fs.rmSync(SP, { recursive: true, force: true })
  console.log('PASS timeline4a e2e')
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
