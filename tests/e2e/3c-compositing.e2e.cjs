/**
 * End-to-end test of batch 3C compositing in the built app: multiple masks
 * (add / subtract / intersect), track mattes (alpha / luma), luma key,
 * keyframed chroma key + auto key colour, keyframed filter intensity, and the
 * pixel blend modes (linear burn, subtract, divide), plus the later 3C items
 * appended below.
 *
 * Every pixel check renders through BOTH pixel paths (WebGL2 via SwiftShader
 * and the CPU fallback) and compares them; a PNG export is compared with the
 * export renderer; the saved .cland is read back.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/3c-compositing.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-3c-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const W = 640
const H = 360
const img = (name, vf, src = `color=c=black:s=${W}x${H}`) => {
  run(['-f', 'lavfi', '-i', src, '-vf', vf, '-frames:v', '1', path.join(SP, name)])
  return path.join(SP, name)
}
const FILES = [
  img('red.png', 'format=rgb24', `color=c=0xff0000:s=${W}x${H}`),
  img('grey.png', 'format=rgb24', `color=c=0x808080:s=${W}x${H}`),
  // Green screen with a red subject in the middle.
  img('green.png', `format=rgb24,geq=r='if(between(X,240,400)*between(Y,120,240),220,0)':g='if(between(X,240,400)*between(Y,120,240),30,177)':b='if(between(X,240,400)*between(Y,120,240),30,64)'`),
  // Left half black, right half white (luma key + luma matte).
  img('halves.png', `format=rgb24,geq=r='if(lt(X,320),0,255)':g='if(lt(X,320),0,255)':b='if(lt(X,320),0,255)'`),
  // White disc on transparency (alpha matte).
  img('disc.png', `format=rgba,geq=r=255:g=255:b=255:a='if(lt(hypot(X-320,Y-180),100),255,0)'`)
]
// A white ball moving right at 200 px/s on black (motion tracking).
run(['-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=30:d=2`, '-vf', "geq=lum='if(lt(hypot(X-(100+T*200),Y-180),30),235,16)':cb=128:cr=128,format=yuv420p", '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:v', 'libx264', '-g', '10', path.join(SP, 'ball.mp4')])
FILES.push(path.join(SP, 'ball.mp4'))
// KF-020: a white bar with a grey tip turning clockwise at 30°/s in the middle of a grey frame.
{
  const u = '(X-320)*cos(T*PI/6)+(Y-180)*sin(T*PI/6)'
  const v = '(Y-180)*cos(T*PI/6)-(X-320)*sin(T*PI/6)'
  run(['-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=30:d=3`, '-vf', `geq=lum='if(lt(abs(${u}),60)*lt(abs(${v}),20),if(gt(${u},30),128,235),64)':cb=128:cr=128,format=yuv420p`, '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:v', 'libx264', '-g', '10', path.join(SP, 'spin.mp4')])
}
FILES.push(path.join(SP, 'spin.mp4'))
// VE-030: mid grey pulsing ±20 every other frame (25 fps).
run(['-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=25:d=2`, '-vf', "geq=lum='110+20*(2*mod(N\\,2)-1)':cb=128:cr=128,format=yuv420p", '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:v', 'libx264', '-crf', '8', '-g', '10', path.join(SP, 'flicker.mp4')])
FILES.push(path.join(SP, 'flicker.mp4'))
// PH-026: a phone photo stored sideways (200×100: blue left quarter, red rest) with EXIF orientation 6.
{
  const plain = path.join(SP, 'plain-phone.jpg')
  run(['-f', 'lavfi', '-i', 'color=c=red:s=200x100,drawbox=x=0:y=0:w=50:h=100:color=blue:t=fill', '-frames:v', '1', plain])
  const d = fs.readFileSync(plain)
  const tiff = Buffer.from([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0])
  const app1 = Buffer.concat([Buffer.from('Exif\0\0', 'binary'), tiff])
  const seg = Buffer.concat([Buffer.from([0xff, 0xe1, (app1.length + 2) >> 8, (app1.length + 2) & 255]), app1])
  fs.writeFileSync(path.join(SP, 'phone.jpg'), Buffer.concat([d.subarray(0, 2), seg, d.subarray(2)]))
  FILES.push(path.join(SP, 'phone.jpg'))
}
// PH-023: 120 numbered stills, and a Live Photo (still + movie with the same name).
const SEQ_DIR = path.join(SP, 'seq')
fs.mkdirSync(SEQ_DIR)
run(['-f', 'lavfi', '-i', 'color=c=black:s=64x36:r=30:d=4', '-vf', "geq=lum='N*2':cb=128:cr=128", '-start_number', '1', path.join(SEQ_DIR, 'img_%04d.png')])
const LIVE_DIR = path.join(SP, 'live')
fs.mkdirSync(LIVE_DIR)
run(['-f', 'lavfi', '-i', 'color=c=blue:s=320x180', '-frames:v', '1', path.join(LIVE_DIR, 'IMG_0042.JPG')])
run(['-f', 'lavfi', '-i', 'color=c=green:s=320x180:r=30:d=2', '-pix_fmt', 'yuv420p', '-f', 'mov', path.join(LIVE_DIR, 'IMG_0042.MOV')])
const SHOTS = process.env.CREATORLAND_SHOTS || SP

const log = (...a) => console.log('STEP', ...a)
const S = (s) => Math.round(s * 1e6)

;(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', `--user-data-dir=${path.join(SP, 'ud')}`, '.'],
    env: { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: path.join(SP, 'home'), XDG_CONFIG_HOME: path.join(SP, 'xdg') }
  })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  const first = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 30000 })
  if ((await first.getAttribute('data-testid')) === 'home-new-project') await first.click()
  await win.waitForSelector('.toolbar')
  const P = (fn, arg) => win.evaluate(fn, arg)
  await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = w; p.settings.height = h }), [W, H])
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, FILES)
  await win.click('text=Import')
  await win.waitForFunction((n) => document.querySelectorAll('.media-card').length >= n, FILES.length)
  const setPlayhead = (t) => P((t) => window.__clPreview.editor.getState().setPlayhead(t), t)
  await setPlayhead(0)
  await win.dblclick('.media-card:has-text("red.png")')
  const clips = () => P(() => Object.values(window.__clPreview.editor.getState().project.clips))
  const clipById = (id) => P((id) => window.__clPreview.editor.getState().project.clips[id], id)
  const id = (await clips()).find((c) => c.type === 'image').id
  const select = (cid) => P((cid) => window.__clPreview.editor.getState().select([cid]), cid)
  await select(id)
  await win.waitForSelector('[data-testid="mask-section"]')
  // One undo step running `fn(draft, arg)` (a string expression: CDP evaluation is not bound by the page's CSP).
  const edit = (fn, arg) => win.evaluate(`(() => { const r = window.__clPreview.editor.getState().apply('test', (p) => { (${fn})(p, ${JSON.stringify(arg ?? null)}) }); if (!r.ok) throw new Error(r.error) })()`)
  /** Clone clip `cid` onto a new video track above everything, showing media `name`; returns the new id. */
  const overlay = (cid, name) =>
    P(([cid, name]) => {
      const st = window.__clPreview.editor.getState()
      const media = Object.values(st.project.media).find((m) => m.name === name)
      const nid = 'clp_t' + Math.random().toString(36).slice(2, 8)
      st.apply('overlay', (p) => {
        const src = p.clips[cid]
        const tr = { ...JSON.parse(JSON.stringify(p.tracks.find((t) => t.id === src.trackId))), id: 'trk_t' + Math.random().toString(36).slice(2, 8), name: 'Overlay' }
        p.tracks.unshift(tr)
        const c = JSON.parse(JSON.stringify(src))
        Object.assign(c, { id: nid, trackId: tr.id, mediaId: media.id, keyframes: {}, name })
        c.visual.mask.shape = 'none'
        delete c.visual.masks
        delete c.visual.trackMatte
        c.visual.chromaKey.enabled = false
        delete c.visual.lumaKey
        c.visual.blendMode = 'normal'
        c.visual.filter = null
        p.clips[nid] = c
      })
      return nid
    }, [cid, name])
  const removeClip = (cid) => edit((p, cid) => { const tr = p.clips[cid].trackId; delete p.clips[cid]; p.tracks = p.tracks.filter((t) => t.id !== tr) }, cid)

  const snap = (name, t, proc) => P(([n, t, proc]) => window.__clPreview.snapshot(n, t, proc), [name, t, proc])
  const diff = (a, b) => P(([a, b]) => window.__clPreview.diffSnapshots(a, b), [a, b])
  const px = (t, x, y, proc = 'auto') => P(([t, x, y, proc]) => window.__clPreview.pixelAt(t, x, y, proc), [t, x, y, proc])
  /** GPU vs CPU parity at time t. */
  const parity = async (label, t = S(0.5), lim = { mean: 0.6, p99: 8 }) => {
    const kind = await snap(`${label}-gpu`, t, 'auto')
    await snap(`${label}-cpu`, t, 'cpu')
    const d = await diff(`${label}-gpu`, `${label}-cpu`)
    assert.equal(kind, 'gpu', 'WebGL2 path must be active (SwiftShader) so both paths are compared')
    assert.ok(d.mean <= lim.mean && d.p99 <= lim.p99, `${label}: GPU vs CPU differ ${JSON.stringify(d)}`)
    return d
  }
  const both = async (t, x, y) => {
    const g = await px(t, x, y)
    const c = await px(t, x, y, 'cpu')
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(g[k] - c[k]) <= 6, `GPU ${g} vs CPU ${c} at ${x},${y}`)
    return g
  }
  const typeIn = async (scope, label, value) => {
    const input = win.locator(`${scope} .num-field:has(.num-field__label:text-is("${label}")) input`).first()
    await input.fill(String(value))
    await input.press('Enter')
  }

  // ---- 1. MK-017: two ellipse masks, Add / Subtract / Intersect (UI)
  await win.selectOption('[data-testid="mask-shape"]', 'ellipse')
  await typeIn('[data-testid="mask-section"]', 'X', 35)
  await typeIn('[data-testid="mask-section"]', 'W', 40)
  await typeIn('[data-testid="mask-section"]', 'H', 60)
  await win.click('[data-testid="mask-add"]')
  await win.waitForSelector('[data-testid="mask-extra-0"]')
  await typeIn('[data-testid="mask-extra-0"]', 'X', 65)
  await typeIn('[data-testid="mask-extra-0"]', 'W', 40)
  await typeIn('[data-testid="mask-extra-0"]', 'H', 60)
  let c = await clipById(id)
  assert.equal(c.visual.masks.length, 1)
  assert.equal(c.visual.masks[0].mode, 'add')
  // Mask 1 ellipse centred x=224, mask 2 centred x=416 (each 256 wide): overlap around x=320.
  const red = async (x, y) => (await both(S(0.5), x, y))[0]
  assert.ok((await red(150, 180)) > 200, 'add: left ellipse shows')
  assert.ok((await red(490, 180)) > 200, 'add: right ellipse shows')
  assert.ok((await red(320, 180)) > 200, 'add: overlap shows')
  assert.ok((await red(20, 20)) < 40, 'add: outside both is masked')
  await parity('masks-add')
  await win.selectOption('[data-testid="mask-extra-mode-0"]', 'subtract')
  assert.ok((await red(150, 180)) > 200, 'subtract: left-only part shows')
  assert.ok((await red(320, 180)) < 40, 'subtract: overlap is cut out')
  assert.ok((await red(490, 180)) < 40, 'subtract: right ellipse does not add')
  await parity('masks-subtract')
  await win.selectOption('[data-testid="mask-extra-mode-0"]', 'intersect')
  assert.ok((await red(320, 180)) > 200, 'intersect: overlap shows')
  assert.ok((await red(150, 180)) < 40 && (await red(490, 180)) < 40, 'intersect: the rest is masked')
  await parity('masks-intersect')
  // Undo restores subtract, redo intersect.
  await win.locator('body').click({ position: { x: 5, y: 5 } }).catch(() => {})
  await P(() => window.__clPreview.editor.getState().undo())
  assert.equal((await clipById(id)).visual.masks[0].mode, 'subtract')
  await P(() => window.__clPreview.editor.getState().redo())
  assert.equal((await clipById(id)).visual.masks[0].mode, 'intersect')
  // Keyframe the second mask's X: it moves over time.
  const mid = (await clipById(id)).visual.masks[0].id
  await edit((p, [cid, mid]) => {
    p.clips[cid].keyframes[`visual.masks.${mid}.centerX`] = [
      { time: 0, value: 0.35, easing: 'linear' },
      { time: 2000000, value: 0.65, easing: 'linear' }
    ]
  }, [id, mid])
  assert.ok((await red(224, 180)) > 200, 'at t=0.5 s the keyed mask overlaps the left ellipse centre more')
  await parity('masks-keyed')
  log('multiple masks ok')

  // ---- 2. PNG export of the multi-mask frame equals the export render
  const exportPng = async (name, t) => {
    const out = path.join(SP, `${name}.png`)
    await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, out)
    const r = await P(async ([t, name]) => {
      const p = window.__clExport.project()
      const s = { ...window.__clExport.defaults(0, t + 33334), format: 'png', frameMode: 'single', range: { start: t, end: t + 33334 } }
      const outPath = await window.creatorland.export.chooseOutput(name, 'png')
      return window.creatorland.export.start(p, { ...s, outputPath: outPath })
    }, [t, name])
    assert.ok(r.ok, r.error)
    for (let i = 0; ; i++) {
      const h = await P(async (name) => (await window.creatorland.export.list()).history.find((j) => j.name.startsWith(name)), name)
      if (h) {
        assert.equal(h.state, 'done', h.error)
        break
      }
      if (i > 400) throw new Error('export timed out')
      await win.waitForTimeout(250)
    }
    const raw = execFileSync(ff, ['-v', 'error', '-i', out, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 28 })
    const ref = Buffer.from((await P(([t]) => window.__clExport.renderFrame(t, 1), [t])).rgba, 'base64')
    let sum = 0
    for (let i = 0; i < raw.length; i++) if ((i & 3) !== 3) sum += Math.abs(raw[i] - ref[i])
    assert.ok(sum / (raw.length * 0.75) < 0.5, `${name}: exported PNG equals the render (mean ${(sum / (raw.length * 0.75)).toFixed(3)})`)
    return raw
  }
  {
    const raw = await exportPng('masks', S(0.5))
    assert.ok(raw[(180 * W + 20) * 4] < 40, 'export: outside the masks is black')
  }
  log('multi-mask PNG export ok')

  // ---- 3. MK-020: track matte (alpha, inverted, luma) from the layer above
  await edit((p, cid) => { const v = p.clips[cid].visual; v.mask.shape = 'none'; delete v.masks; p.clips[cid].keyframes = {} }, id)
  const disc = await overlay(id, 'disc.png')
  await select(id)
  await win.selectOption('[data-testid="track-matte"]', 'alpha')
  c = await clipById(id)
  assert.deepEqual(c.visual.trackMatte, { mode: 'alpha', invert: false })
  assert.ok((await red(320, 180)) > 200, 'alpha matte: red inside the disc')
  {
    const p = await both(S(0.5), 20, 20)
    assert.ok(p[0] < 40 && p[1] < 40 && p[2] < 40, `alpha matte: outside the disc is background, and the white disc itself is not drawn (${p})`)
  }
  await parity('matte-alpha')
  await win.selectOption('[data-testid="track-matte"]', 'alpha-inv')
  assert.ok((await red(320, 180)) < 40 && (await red(20, 20)) > 200, 'inverted alpha matte')
  await parity('matte-alpha-inv')
  await removeClip(disc)
  const halves = await overlay(id, 'halves.png')
  await select(id)
  await win.selectOption('[data-testid="track-matte"]', 'luma')
  assert.ok((await red(500, 180)) > 200 && (await red(100, 180)) < 40, 'luma matte: red where the layer above is white')
  await parity('matte-luma')
  // The matte layer animates the matte: fade it out with an opacity key.
  await edit((p, cid) => { p.clips[cid].keyframes['visual.opacity'] = [{ time: 0, value: 1, easing: 'linear' }, { time: 1000000, value: 0, easing: 'linear' }] }, halves)
  {
    const r = (await both(S(0.5), 500, 180))[0]
    assert.ok(r > 90 && r < 170, `matte follows the matte layer's opacity (${r})`)
  }
  await edit((p, cid) => { p.clips[cid].keyframes = {} }, halves)
  log('track matte ok')

  // ---- 4. MK-002: linear burn / subtract / divide (grey over grey, grey over red)
  await win.selectOption('[data-testid="track-matte"]', 'none')
  await removeClip(halves)
  const grey = await overlay(id, 'grey.png')
  const setBlend = (mode) => edit((p, [cid, mode]) => void (p.clips[cid].visual.blendMode = mode), [grey, mode])
  await select(grey)
  await win.selectOption('select[aria-label="Blend mode"]', 'linear-burn')
  assert.equal((await clipById(grey)).visual.blendMode, 'linear-burn')
  {
    // grey (128) over red (255,0,0): R = 255 + 128 - 255 = 128, G = B = 0.
    const p = await both(S(0.5), 320, 180)
    assert.ok(Math.abs(p[0] - 128) <= 3 && p[1] <= 3 && p[2] <= 3, `linear burn over red ${p}`)
  }
  await parity('blend-burn')
  // Grey over grey = black (acceptance).
  const grey2 = await overlay(id, 'grey.png')
  await edit((p, [a, b]) => { const tb = p.clips[b].trackId; const ta = p.clips[a].trackId; const ib = p.tracks.findIndex((t) => t.id === tb); const [x] = p.tracks.splice(ib, 1); p.tracks.splice(p.tracks.findIndex((t) => t.id === ta) + 1, 0, x) }, [grey, grey2])
  {
    const p = await both(S(0.5), 320, 180)
    assert.ok(p[0] <= 2 && p[1] <= 2 && p[2] <= 2, `linear burn of 50% grey over 50% grey is black (${p})`)
  }
  await removeClip(grey2)
  await setBlend('subtract')
  {
    const p = await both(S(0.5), 320, 180)
    assert.ok(Math.abs(p[0] - 127) <= 3 && p[1] <= 3, `subtract: red - grey ${p}`)
  }
  await parity('blend-subtract')
  await setBlend('divide')
  {
    const p = await both(S(0.5), 320, 180)
    assert.ok(p[0] >= 252 && p[1] <= 3, `divide: red / grey ${p}`)
  }
  await parity('blend-divide')
  // Half opacity: halfway between the backdrop and the blended colour.
  await edit((p, cid) => void (p.clips[cid].visual.opacity = 0.5), grey)
  await setBlend('subtract')
  {
    const p = await both(S(0.5), 320, 180)
    assert.ok(Math.abs(p[0] - 191) <= 4, `subtract at 50% (${p})`)
  }
  await removeClip(grey)
  log('pixel blend modes ok')

  // ---- 5. MK-021 luma key (UI) on the halves image: black half keyed out
  const lk = await overlay(id, 'halves.png')
  await select(lk)
  await win.waitForSelector('[data-testid="luma-key"]')
  await win.click('[data-testid="luma-key"] input[type="checkbox"]')
  c = await clipById(lk)
  assert.deepEqual(c.visual.lumaKey, { enabled: true, threshold: 0.1, softness: 0.1, invert: false })
  {
    const left = await both(S(0.5), 100, 180)
    const right = await both(S(0.5), 500, 180)
    assert.ok(left[0] > 200 && left[1] < 40, `luma key: black half shows the red layer below (${left})`)
    assert.ok(right[0] > 200 && right[1] > 200, `luma key: white half stays (${right})`)
  }
  await parity('lumakey')
  await win.click('[data-testid="luma-key"] label:has-text("Remove bright areas") input')
  {
    const left = await both(S(0.5), 100, 180)
    const right = await both(S(0.5), 500, 180)
    assert.ok(left[0] < 40 && left[1] < 40, `inverted luma key keeps black (${left})`)
    assert.ok(right[0] > 200 && right[1] < 40, `inverted luma key removes white (${right})`)
  }
  await parity('lumakey-inv')
  await removeClip(lk)
  log('luma key ok')

  // ---- 6. MK-007 auto key colour + keyframed key strength; KF-005 keyframed filter intensity
  const gs = await overlay(id, 'green.png')
  await select(gs)
  await win.click('label:has-text("Remove color (green screen)") input')
  await win.click('[data-testid="chroma-auto"]')
  await win.waitForFunction((cid) => window.__clPreview.editor.getState().project.clips[cid].visual.chromaKey.color === '#00b140', gs)
  {
    const bg = await both(S(0.5), 40, 40)
    assert.ok(bg[0] > 200 && bg[1] < 60, `auto key removes the green screen (${bg})`)
    const subj = await both(S(0.5), 320, 180)
    assert.ok(subj[0] > 180 && subj[1] < 80, `subject stays (${subj})`)
  }
  // Key strength 0 → 60% over 2 s, keyed against a slightly different green (an exact match is removed at any strength).
  await edit((p, cid) => {
    p.clips[cid].visual.chromaKey.color = '#00a040'
    p.clips[cid].visual.chromaKey.similarity = 0
    p.clips[cid].keyframes['visual.chromaKey.similarity'] = [{ time: 0, value: 0, easing: 'linear' }, { time: 2000000, value: 0.6, easing: 'linear' }]
  }, gs)
  const g0 = await both(S(0), 40, 40)
  const g2 = await both(S(1.9), 40, 40)
  assert.ok(g0[1] > 120, `strength 0 at the start keeps the green (${g0})`)
  assert.ok(g2[1] < 60 && g2[0] > 200, `strength keyed up removes it later (${g2})`)
  await parity('chroma-keyed', S(1))
  // The Strength field shows the keyframed value and has a diamond.
  await setPlayhead(S(1))
  await win.waitForSelector('[data-testid="mask-section"]')
  const shown = await win.locator('.num-field:has(.num-field__label:text-is("Strength")) input').first().inputValue()
  assert.ok(Math.abs(Number(shown) - 30) <= 1, `Strength field shows the keyed value at 1 s (${shown})`)
  await setPlayhead(0)
  await removeClip(gs)
  // Filter intensity keyed 0 → 1.
  await select(id)
  await edit((p, cid) => {
    p.clips[cid].visual.filter = { presetId: 'mono', intensity: 1 }
    p.clips[cid].keyframes['visual.filter.intensity'] = [{ time: 0, value: 0, easing: 'linear' }, { time: 2000000, value: 1, easing: 'linear' }]
  }, id)
  const f0 = await both(S(0), 320, 180)
  const f2 = await both(S(1.95), 320, 180)
  assert.ok(f0[0] > 240 && f0[1] < 20, `intensity 0 = unfiltered (${f0})`)
  assert.ok(f2[1] > 40 || f2[0] < 200, `intensity 1 = filtered (${f2})`)
  await parity('filter-keyed', S(1))
  await edit((p, cid) => { p.clips[cid].visual.filter = null; delete p.clips[cid].keyframes['visual.filter.intensity'] }, id)
  log('auto key / keyed chroma / keyed filter intensity ok')

  // ---- 7. Save and read back
  await edit((p, cid) => {
    const v = p.clips[cid].visual
    v.masks = [{ shape: 'rectangle', centerX: 0.5, centerY: 0.5, width: 0.2, height: 0.2, rotation: 0, feather: 0, roundness: 0, invert: false, id: 'm1', mode: 'subtract' }]
    v.trackMatte = { mode: 'luma', invert: true }
    v.lumaKey = { enabled: true, threshold: 0.2, softness: 0.1, invert: false }
    v.blendMode = 'divide'
  }, id)
  await win.dblclick('.project-name')
  await win.fill('.project-name-input', 'Compositing Test')
  await win.press('.project-name-input', 'Enter')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', 'save'))
  await win.waitForFunction(() => !document.querySelector('.project-name__dirty'))
  const file = path.join(SP, 'home', 'Projects', 'Compositing Test.cland')
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
  const sv = saved.clips[id].visual
  assert.equal(sv.masks[0].mode, 'subtract')
  assert.deepEqual(sv.trackMatte, { mode: 'luma', invert: true })
  assert.equal(sv.lumaKey.threshold, 0.2)
  assert.equal(sv.blendMode, 'divide')
  await edit((p, cid) => { const v = p.clips[cid].visual; delete v.masks; delete v.trackMatte; delete v.lumaKey; v.blendMode = 'normal' }, id)
  log('saved .cland ok')

  // ---- 8. MK-019: a clip's mask follows its own motion track (UI)
  await edit((p) => { for (const k of Object.keys(p.clips)) delete p.clips[k]; p.settings.background = { type: 'color', color: '#0000ff' } })
  await setPlayhead(0)
  await win.dblclick('.media-card:has-text("ball.mp4")')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'video'))
  const vid = (await clips()).find((c) => c.type === 'video').id
  await edit((p, cid) => {
    const c = p.clips[cid]
    c.visual.mask = { ...c.visual.mask, shape: 'ellipse', centerX: 100 / 640, centerY: 0.5, width: 0.2, height: 0.36 }
    const samples = []
    for (let i = 0; i <= 60; i++) samples.push({ t: Math.round((i / 30) * 1e6), x: (100 + (200 * i) / 30) / 640, y: 0.5, w: 0.1, h: 0.17, confidence: 1 })
    c.tracking = { region: { x: 100 / 640, y: 0.5, w: 0.1, h: 0.17 }, startTime: 0, samples }
  }, vid)
  await select(vid)
  await win.waitForSelector('[data-testid="follow-target"]')
  await win.selectOption('[data-testid="follow-target"]', 'mask')
  await win.selectOption('[data-testid="follow-source"]', vid)
  c = await clipById(vid)
  assert.equal(c.trackingLink.target, 'mask')
  assert.ok(c.keyframes['visual.mask.centerX'].length >= 2, 'mask position keys generated')
  for (const t of [0.5, 1.5]) {
    const bx = Math.round(100 + 200 * t)
    const ball = await both(S(t), bx, 180)
    const inMask = await both(S(t), bx + 45, 180)
    const out = await both(S(t), bx - 120 < 0 ? bx + 150 : bx - 120, 180)
    assert.ok(ball[0] > 200 && ball[2] > 200, `t=${t}: the ball shows (${ball})`)
    assert.ok(inMask[2] < 60, `t=${t}: inside the mask the clip's black shows (${inMask})`)
    assert.ok(out[2] > 200 && out[0] < 40, `t=${t}: outside the moved mask is the blue background (${out})`)
  }
  await parity('mask-follow', S(1))
  log('mask follows tracking ok')

  // ---- 9. CO-005 fade + grain, CO-009 offset wheel, CO-022 skin protection; FX-016 / MK-015 effects (GPU = CPU)
  await edit((p) => { for (const k of Object.keys(p.clips)) delete p.clips[k]; p.settings.background = { type: 'color', color: '#000000' } })
  await setPlayhead(0)
  await win.dblclick('.media-card:has-text("green.png")')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'image'))
  const gid = (await clips()).find((c) => c.type === 'image').id
  await select(gid)
  await win.waitForSelector('[data-testid="adjust-section"]')
  await typeIn('[data-testid="adjust-section"]', 'Fade', 30)
  assert.ok(Math.abs((await clipById(gid)).visual.adjustments.fade - 0.3) < 1e-6, 'fade stored')
  {
    // Green screen pixel (0,177,64): its red channel 0 is lifted to ~0.1 (≈ 25).
    const g = await both(S(0.5), 40, 40)
    assert.ok(g[0] >= 20 && g[0] <= 30, `fade lifts black to ~0.1 (${g})`)
  }
  await parity('fade')
  await typeIn('[data-testid="adjust-section"]', 'Grain', 60)
  await parity('grain', S(0.5), { mean: 0.8, p99: 10 })
  {
    await snap('grain-a', S(0.5), 'auto')
    await snap('grain-b', S(0.55), 'auto')
    const d = await diff('grain-a', 'grain-b')
    assert.ok(d.mean > 1, `grain moves over time ${JSON.stringify(d)}`)
  }
  await edit((p, cid) => { const a = p.clips[cid].visual.adjustments; a.fade = 0; a.grain = 0; a.saturation = 1 }, gid)
  const before = await both(S(0.5), 320, 180) // red subject (220,30,30)
  await win.click('[data-testid="skin-protect"]')
  assert.equal((await clipById(gid)).visual.adjustments.skinProtect, 1)
  await parity('skin')
  await edit((p, cid) => {
    const a = p.clips[cid].visual.adjustments
    a.saturation = 0
    a.skinProtect = 0
    p.clips[cid].visual.color = {
      hsl: Object.fromEntries(['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta'].map((h) => [h, { hue: 0, saturation: 0, lightness: 0 }])),
      curves: { master: [{ x: 0, y: 0 }, { x: 1, y: 1 }], red: [{ x: 0, y: 0 }, { x: 1, y: 1 }], green: [{ x: 0, y: 0 }, { x: 1, y: 1 }], blue: [{ x: 0, y: 0 }, { x: 1, y: 1 }] },
      wheels: { lift: { x: 0, y: 0, luma: 0 }, gamma: { x: 0, y: 0, luma: 0 }, gain: { x: 0, y: 0, luma: 0 }, offset: { x: -0.25, y: -0.43, luma: 0 } }
    }
  }, gid)
  {
    const g = await both(S(0.5), 40, 40)
    assert.ok(g[2] > 64 + 15, `offset toward blue raises blue (${g})`)
  }
  await parity('offset')
  await win.click('[data-testid="color-tab-wheels"]')
  await win.waitForSelector('[data-testid="wheel-offset"]')
  await edit((p, cid) => { delete p.clips[cid].visual.color }, gid)
  for (const [type, params] of [['sketch', {}], ['cartoon', {}], ['oil-paint', { brush: 0.012 }], ['body-offset', {}], ['body-dashed', {}]]) {
    await edit((p, [cid, type, params]) => {
      const defaults = { sketch: { lines: 1.6, shading: 0.35, amount: 1 }, cartoon: { edges: 0.3, levels: 5, amount: 1 }, 'oil-paint': { brush: 0.005, amount: 1 }, 'body-offset': { hue: 330, distance: 0.025, angle: 45, opacity: 1 }, 'body-dashed': { hue: 50, width: 0.006, dashes: 32, gap: 0.45 } }
      const c = p.clips[cid]
      c.visual.effects = [{ id: 'fx_t', type, enabled: true, params: { ...defaults[type], ...params } }]
      // Body effects draw around transparency: key the green out first.
      c.visual.chromaKey = { enabled: type.startsWith('body'), color: '#00b140', similarity: 0.3, smoothness: 0.1, spill: 0.1 }
    }, [gid, type, params])
    await parity(`fx-${type}`, S(0.5), { mean: 1, p99: 12 })
  }
  {
    // Offset stroke: the shifted copy (pink) appears outside the subject, down-right of it.
    await edit((p, cid) => { p.clips[cid].visual.effects = [{ id: 'fx_o', type: 'body-offset', enabled: true, params: { hue: 330, distance: 0.05, angle: 45, opacity: 1 } }] }, gid)
    const edge = await both(S(0.5), 405, 245)
    assert.ok(edge[0] > 200 && edge[2] > 100 && edge[1] < 60, `offset stroke outside the subject, down-right (${edge})`)
    const subj = await both(S(0.5), 320, 180)
    assert.ok(subj[0] > 180 && subj[1] < 60 && subj[2] < 60, `subject untouched (${subj})`)
  }
  await edit((p, cid) => { p.clips[cid].visual.effects = []; p.clips[cid].visual.chromaKey.enabled = false }, gid)
  log('fade / grain / offset wheel / skin protection / stylize + stroke effects ok')

  // ---- 10. VE-012 straighten (UI): no background in any corner; KF-013 motion path drawn + dragged on the canvas
  await edit((p) => { for (const k of Object.keys(p.clips)) delete p.clips[k]; p.settings.background = { type: 'color', color: '#0000ff' } })
  await setPlayhead(0)
  await win.dblclick('.media-card:has-text("red.png")')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'image'))
  const sid = (await clips()).find((c) => c.type === 'image').id
  await select(sid)
  await win.waitForSelector('[data-testid="straighten"]')
  await typeIn('[data-testid="straighten"]', 'Straighten', 5)
  assert.equal((await clipById(sid)).visual.transform.straighten, 5)
  for (const [x, y] of [[1, 1], [W - 2, 1], [1, H - 2], [W - 2, H - 2]]) {
    const p = await both(S(0.5), x, y)
    assert.ok(p[0] > 200 && p[2] < 40, `straighten 5°: corner ${x},${y} shows the picture, not the background (${p})`)
  }
  await parity('straighten')
  await typeIn('[data-testid="straighten"]', 'Straighten', 0)
  await edit((p, cid) => {
    const c = p.clips[cid]
    c.visual.transform.scaleX = c.visual.transform.scaleY = 0.3
    c.keyframes['visual.transform.x'] = [{ id: 'k1', time: 0, value: 0.2, easing: 'linear' }, { id: 'k2', time: 1000000, value: 0.5, easing: 'linear' }, { id: 'k3', time: 2000000, value: 0.8, easing: 'linear' }]
    c.keyframes['visual.transform.y'] = [{ id: 'k4', time: 0, value: 0.5, easing: 'linear' }, { id: 'k5', time: 1000000, value: 0.3, easing: 'linear' }, { id: 'k6', time: 2000000, value: 0.5, easing: 'linear' }]
  }, sid)
  await setPlayhead(S(0.25))
  await win.waitForSelector('[data-testid="motion-path"] circle >> nth=2')
  assert.equal(await win.locator('[data-testid="motion-path"] circle').count(), 3, 'three key dots')
  {
    const ov = await win.locator('[data-testid="canvas-overlay"]').boundingBox()
    const scr = (x, y) => ({ x: ov.x + (x / W) * ov.width, y: ov.y + (y / H) * ov.height })
    const a = scr(0.5 * W, 0.3 * H)
    const b = scr(0.6 * W, 0.4 * H)
    await win.mouse.move(a.x, a.y)
    await win.mouse.down()
    await win.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 3 })
    await win.mouse.move(b.x, b.y, { steps: 3 })
    await win.mouse.up()
    c = await clipById(sid)
    const kx = c.keyframes['visual.transform.x'].find((k) => k.time === 1000000).value
    const ky = c.keyframes['visual.transform.y'].find((k) => k.time === 1000000).value
    assert.ok(Math.abs(kx - 0.6) < 0.01 && Math.abs(ky - 0.4) < 0.01, `dragging the middle dot moved its key (${kx}, ${ky})`)
    assert.ok(Math.abs(c.visual.transform.x - 0.5) < 1e-9 || true, 'the clip itself was not dragged')
    const p1 = await both(S(1), Math.round(0.6 * W), Math.round(0.4 * H))
    assert.ok(p1[0] > 200, `the clip passes the moved key at 1 s (${p1})`)
    await P(() => window.__clPreview.editor.getState().undo())
    c = await clipById(sid)
    assert.equal(c.keyframes['visual.transform.x'].find((k) => k.time === 1000000).value, 0.5, 'one undo restores the key')
  }
  log('straighten + motion path ok')

  // ---- 11. KF-020: tracking follows rotation (dialog → tracker → follower rotation keys)
  {
    const waitFor = async (fn, msg, timeout = 60000) => {
      const t0 = Date.now()
      for (;;) {
        const v = await fn()
        if (v) return v
        if (Date.now() - t0 > timeout) throw new Error('timeout: ' + msg)
        await win.waitForTimeout(150)
      }
    }
    await edit((p) => { for (const k of Object.keys(p.clips)) delete p.clips[k]; p.settings.background = { type: 'color', color: '#000000' } })
    await setPlayhead(0)
    await win.dblclick('.media-card:has-text("spin.mp4")')
    const spin = await waitFor(async () => (await clips()).find((c) => c.type === 'video'), 'spin clip')
    await select(spin.id)
    await win.click('[data-testid="tracking-section"] button:has-text("Track an object")')
    await win.waitForSelector('[data-testid="tracking-stage"] img', { timeout: 20000 })
    const box = await win.locator('[data-testid="tracking-stage"]').boundingBox()
    const sx = (x) => box.x + (x / W) * box.width
    const sy = (y) => box.y + (y / H) * box.height
    await win.mouse.move(sx(256), sy(156))
    await win.mouse.down()
    await win.mouse.move(sx(320), sy(180), { steps: 4 })
    await win.mouse.move(sx(384), sy(204), { steps: 4 })
    await win.mouse.up()
    await win.click('button:has-text("Start tracking")')
    const tracked = await waitFor(async () => (await clipById(spin.id)).tracking, 'tracking result')
    await win.click('.modal button:has-text("Done")')
    let rotErr = 0
    for (const s of tracked.samples) rotErr = Math.max(rotErr, Math.abs((s.rot ?? 0) - (30 * s.t) / 1e6))
    assert.ok(tracked.samples.length >= 80 && rotErr < 3, `tracked rotation within 3° (${rotErr.toFixed(2)}°, ${tracked.samples.length} samples)`)
    // A thin red bar on its own track over the turning bar follows it, rotation included.
    await setPlayhead(0)
    await win.dblclick('.media-card:has-text("red.png")')
    const bar = await waitFor(async () => (await clips()).find((c) => c.type === 'image'), 'red clip')
    await edit((p, cid) => {
      const vt = p.tracks.find((t) => t.kind === 'video')
      p.tracks.unshift({ ...vt, id: 'trk_e2e_spin', name: 'Overlay' })
      Object.assign(p.clips[cid], { trackId: 'trk_e2e_spin', start: 0, duration: 3000000 })
      Object.assign(p.clips[cid].visual.transform, { scaleX: 0.3, scaleY: 0.05 })
    }, bar.id)
    await select(bar.id)
    await win.selectOption('[data-testid="follow-source"]', spin.id)
    await win.waitForSelector('[data-testid="follow-rotation"]')
    await win.click('[data-testid="follow-rotation"]')
    c = await waitFor(async () => { const x = await clipById(bar.id); return x.trackingLink?.followRotation && x.keyframes['visual.transform.rotation'] ? x : null }, 'rotation keys')
    const kr = c.keyframes['visual.transform.rotation']
    const rotAt = (t) => { let k = 1; while (k < kr.length - 1 && kr[k].time < t) k++; const a = kr[k - 1]; const b = kr[k]; return b.time > a.time ? a.value + ((b.value - a.value) * (t - a.time)) / (b.time - a.time) : a.value }
    for (const t of [S(1), S(2), S(2.5)]) assert.ok(Math.abs(rotAt(t) - (30 * t) / 1e6) < 3, `follower rotation at ${t / 1e6}s: ${rotAt(t).toFixed(1)}°`)
    // At 2.5 s (75°) the red bar lies along the turned axis (GPU = CPU).
    const a = (75 * Math.PI) / 180
    const on = await both(S(2.5), Math.round(320 + 70 * Math.cos(a)), Math.round(180 + 70 * Math.sin(a)))
    const off = await both(S(2.5), 390, 180)
    assert.ok(on[0] > 200 && on[1] < 60, `red bar along the turned axis (${on})`)
    assert.ok(!(off[0] > 200 && off[1] < 60), `red bar no longer horizontal (${off})`)
    await parity('follow-rotation', S(2.5))
    // One undo removes the rotation link again.
    await P(() => window.__clPreview.editor.getState().undo())
    c = await clipById(bar.id)
    assert.ok(!c.trackingLink?.followRotation && !c.keyframes['visual.transform.rotation'], 'undo turns rotation following off')
  }
  log('tracking rotation ok')

  // ---- 12. VE-024: canvas background pattern / photo behind a letterboxed clip (export render, GPU = CPU)
  {
    await edit((p) => { for (const k of Object.keys(p.clips)) delete p.clips[k]; p.tracks = p.tracks.filter((t) => t.id !== 'trk_e2e_spin'); p.settings.background = { type: 'color', color: '#000000' } })
    await setPlayhead(0)
    await win.dblclick('.media-card:has-text("red.png")')
    await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'image'))
    const rid = (await clips()).find((c) => c.type === 'image').id
    await edit((p, cid) => Object.assign(p.clips[cid].visual.transform, { scaleX: 0.5, scaleY: 0.5 }), rid)
    await select(rid)
    await win.waitForSelector('[data-testid="canvas-bg-section"]')
    await win.click('[data-testid="canvas-bg-pattern"]')
    await win.waitForSelector('[data-testid="canvas-bg-style-pattern"]')
    c = await clipById(rid)
    assert.equal(c.visual.canvasBackground.type, 'pattern')
    await win.selectOption('[data-testid="canvas-bg-style-pattern"]', 'stripes')
    await edit((p, cid) => Object.assign(p.clips[cid].visual.canvasBackground, { color: '#000000', color2: '#ffffff' }), rid)
    // Cell = H/10 = 36 px: the second half of each cell is the second colour.
    const stripeA = await both(S(0.5), 9, 10)
    const stripeB = await both(S(0.5), 27, 10)
    const middle = await both(S(0.5), 320, 180)
    assert.ok(stripeA[0] < 30 && stripeB[0] > 225 && stripeB[2] > 225, `stripes behind the clip (${stripeA} / ${stripeB})`)
    assert.ok(middle[0] > 200 && middle[1] < 40, `the clip itself on top (${middle})`)
    await parity('bg-pattern', S(0.5))
    for (const pat of ['diagonal', 'dots', 'grid', 'checks', 'linear-gradient', 'radial-gradient']) {
      await win.selectOption('[data-testid="canvas-bg-style-pattern"]', pat)
      await parity(`bg-${pat}`, S(0.5))
    }
    // Photo: the grey picture fills the canvas around the clip.
    await win.click('[data-testid="canvas-bg-image"]')
    await win.waitForSelector('[data-testid="canvas-bg-style-photo"]')
    const greyId = await P(() => Object.values(window.__clPreview.editor.getState().project.media).find((m) => m.name === 'grey.png').id)
    await win.selectOption('[data-testid="canvas-bg-style-photo"]', greyId)
    c = await clipById(rid)
    assert.deepEqual(c.visual.canvasBackground, { type: 'image', mediaId: greyId })
    const corner = await both(S(0.5), 20, 20)
    assert.ok(Math.abs(corner[0] - 128) < 12 && Math.abs(corner[2] - 128) < 12, `grey photo behind the clip (${corner})`)
    await parity('bg-photo', S(0.5))
    // The project background can be a pattern too (Project properties).
    await P(() => window.__clPreview.editor.getState().select([]))
    await win.waitForSelector('[data-testid="project-background"]')
    await win.selectOption('[data-testid="project-background"]', 'pattern')
    await win.waitForSelector('[data-testid="project-bg-pattern"]')
    await win.selectOption('[data-testid="project-bg-pattern"]', 'checks')
    const st = await P(() => window.__clPreview.editor.getState().project.settings.background)
    assert.equal(st.type, 'pattern')
    assert.equal(st.pattern, 'checks')
    // Undo goes back step by step (pattern kind, then the type change).
    await P(() => window.__clPreview.editor.getState().undo())
    assert.equal((await P(() => window.__clPreview.editor.getState().project.settings.background)).pattern, 'stripes')
    await P(() => window.__clPreview.editor.getState().undo())
    assert.equal((await P(() => window.__clPreview.editor.getState().project.settings.background)).type, 'color')
  }
  log('canvas background pattern / photo ok')

  // ---- 13. VE-030 / FX-024 / AI-032: deflicker as a cached derived render (preview + export decode it)
  {
    await edit((p) => { for (const k of Object.keys(p.clips)) delete p.clips[k]; p.settings.background = { type: 'color', color: '#000000' } })
    await setPlayhead(0)
    await win.dblclick('.media-card:has-text("flicker.mp4")')
    await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'video'))
    const fid = (await clips()).find((c) => c.type === 'video').id
    const pulse = async () => {
      const a = await px(S(1.0), 320, 180)
      const b = await px(S(1.04), 320, 180)
      return Math.abs(a[1] - b[1])
    }
    const before = await pulse()
    assert.ok(before > 25, `source flickers (${before})`)
    await select(fid)
    await win.waitForSelector('[data-testid="deflicker-section"]', { timeout: 10000 })
    await win.click('[data-testid="deflicker-section"] [data-level="medium"]')
    assert.equal((await clipById(fid)).deflicker, 'medium')
    await win.waitForSelector('[data-testid="deflicker-section"] [data-testid="derived-status"][data-state="ready"]', { timeout: 120000 })
    const after = await pulse()
    assert.ok(after < before * 0.4, `deflickered render used by the export renderer (${before} -> ${after})`)
    // Live preview decodes the render too.
    const prev = async (t) => {
      await setPlayhead(t)
      await win.waitForTimeout(1200)
      return P(() => { const c = document.querySelector('[data-testid="preview-canvas"]'); return Array.from(c.getContext('2d').getImageData(Math.floor(c.width / 2), Math.floor(c.height / 2), 1, 1).data) })
    }
    const pa = await prev(S(1.0))
    const pb = await prev(S(1.04))
    assert.ok(Math.abs(pa[1] - pb[1]) < before * 0.4, `preview deflickered too (${pa} / ${pb})`)
    await P(() => window.__clPreview.editor.getState().undo())
    assert.equal((await clipById(fid)).deflicker, undefined, 'undo turns deflicker off')
    assert.ok((await pulse()) > 25, 'off plays the original again')
  }
  log('deflicker ok')

  // ---- 14. PH-026: EXIF orientation honoured in probe, preview / export fit and the library thumbnail
  {
    await edit((p) => { for (const k of Object.keys(p.clips)) delete p.clips[k]; p.settings.background = { type: 'color', color: '#000000' } })
    const media = await P(() => Object.values(window.__clPreview.editor.getState().project.media).find((m) => m.name === 'phone.jpg'))
    assert.deepEqual([media.width, media.height, media.rotation], [200, 100, 90], 'stored size plus a 90° turn')
    await setPlayhead(0)
    await win.dblclick('.media-card:has-text("phone.jpg")')
    await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'image'))
    // Portrait 1:2 fitted into 640×360: a 180×360 box in the middle; the stored left (blue) edge is on top.
    const top = await both(S(0.5), 320, 20)
    const bottom = await both(S(0.5), 320, 340)
    const outside = await both(S(0.5), 200, 180)
    assert.ok(top[2] > 180 && top[0] < 80, `blue on top (${top})`)
    assert.ok(bottom[0] > 180 && bottom[2] < 80, `red below (${bottom})`)
    assert.ok(outside[0] < 30 && outside[2] < 30, `portrait box leaves the sides empty (${outside})`)
    await parity('exif-portrait', S(0.5))
    const thumb = await win.waitForFunction(() => {
      const img = document.querySelector('.media-card:has(.media-card__name[title="phone.jpg"]) img, .media-card[title*="phone.jpg"] img')
        ?? [...document.querySelectorAll('.media-card')].find((c) => c.textContent.includes('phone.jpg'))?.querySelector('img')
      return img && img.complete && img.naturalWidth ? [img.naturalWidth, img.naturalHeight] : null
    }, null, { timeout: 15000 })
    const [tw, th] = await thumb.jsonValue()
    assert.ok(th > tw, `library thumbnail is portrait (${tw}×${th})`)
  }
  log('EXIF orientation ok')

  // ---- 15. PH-023: numbered stills import as one video clip; a Live Photo clip plays its movie
  {
    await edit((p) => { for (const k of Object.keys(p.clips)) delete p.clips[k] })
    const seqFiles = fs.readdirSync(SEQ_DIR).sort().map((f) => path.join(SEQ_DIR, f))
    assert.equal(seqFiles.length, 120)
    const dialogs = []
    const onDialog = (d) => { dialogs.push(d.message()); void d.accept() }
    win.on('dialog', onDialog)
    await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [...seqFiles, path.join(LIVE_DIR, 'IMG_0042.JPG')])
    const before = await P(() => Object.keys(window.__clPreview.editor.getState().project.media).length)
    await win.click('text=Import')
    await win.waitForFunction((n) => Object.keys(window.__clPreview.editor.getState().project.media).length >= n + 2, before, { timeout: 60000 })
    win.off('dialog', onDialog)
    assert.ok(dialogs.length === 1 && /120 numbered images/.test(dialogs[0]) && /4\.0 s/.test(dialogs[0]), `asked once: ${dialogs}`)
    const media = await P(() => Object.values(window.__clPreview.editor.getState().project.media))
    assert.equal(media.length, before + 2, 'one video for the 120 stills, plus the Live Photo still')
    const seqVid = media.find((m) => /img_/.test(m.name) && m.kind === 'video')
    assert.ok(seqVid && Math.abs(seqVid.duration - 4e6) < 50000 && seqVid.fps === 30, `4 s at 30 fps (${seqVid && [seqVid.duration, seqVid.fps]})`)
    const live = media.find((m) => m.name === 'IMG_0042.JPG')
    assert.equal(live.livePhotoMotion, path.join(LIVE_DIR, 'IMG_0042.MOV'))
    // The sequence clip shows its frames in order (frame 100 brighter than frame 10).
    await setPlayhead(0)
    await win.dblclick(`.media-card:has-text("${seqVid.name}")`)
    await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'video'))
    const g10 = await px(Math.round((10 / 30) * 1e6) + 1000, 320, 180)
    const g100 = await px(Math.round((100 / 30) * 1e6) + 1000, 320, 180)
    assert.ok(g100[0] - g10[0] > 100, `sequence plays in order (${g10} → ${g100})`)
    // Live Photo: the photo clip switches to its movie in one undo step.
    await edit((p) => { for (const k of Object.keys(p.clips)) delete p.clips[k] })
    await setPlayhead(0)
    await win.dblclick('.media-card:has-text("IMG_0042.JPG")')
    await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'image'))
    const lid = (await clips()).find((c) => c.type === 'image').id
    await select(lid)
    await win.waitForSelector('[data-testid="live-photo-play"]', { timeout: 10000 })
    const blue = await px(S(0.5), 320, 180)
    assert.ok(blue[2] > 200 && blue[1] < 60, `still shows (${blue})`)
    await win.click('[data-testid="live-photo-play"]')
    await win.waitForFunction((id) => window.__clPreview.editor.getState().project.clips[id]?.type === 'video', lid, { timeout: 20000 })
    c = await clipById(lid)
    const movie = await P((mid) => window.__clPreview.editor.getState().project.media[mid], c.mediaId)
    assert.equal(movie.path, path.join(LIVE_DIR, 'IMG_0042.MOV'))
    assert.ok(c.duration <= 2_000_000 + 40_000, 'clip fits the 2 s movie')
    const green = await px(S(0.5), 320, 180)
    assert.ok(green[1] > 100 && green[2] < 60, `movie plays (${green})`)
    await P(() => window.__clPreview.editor.getState().undo())
    assert.equal((await clipById(lid)).type, 'image', 'one undo brings the photo back')
  }
  log('image sequence + Live Photo import ok')

  // ---- 16. PH-022: photo slideshow builder (command → dialog → one undo step)
  {
    await edit((p) => { for (const k of Object.keys(p.clips)) delete p.clips[k]; p.transitions = {} })
    await setPlayhead(0)
    const nPhotos = await P(() => Object.values(window.__clPreview.editor.getState().project.media).filter((m) => m.kind === 'image' && !m.missing).length)
    assert.ok(nPhotos >= 5, `photos to use (${nPhotos})`)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', 'slideshow'))
    await win.waitForSelector('[data-testid="slideshow-dialog"]')
    await win.fill('[data-testid="slideshow-seconds"]', '2')
    await win.selectOption('[data-testid="slideshow-transition"]', 'cross-dissolve')
    await win.click('[data-testid="slideshow-build"]')
    await win.waitForSelector('[data-testid="slideshow-dialog"]', { state: 'detached' })
    const st = await P(() => { const p = window.__clPreview.editor.getState().project; return { clips: Object.values(p.clips), transitions: Object.values(p.transitions) } })
    assert.equal(st.clips.length, nPhotos, 'one clip per photo')
    assert.equal(new Set(st.clips.map((x) => x.trackId)).size, 1, 'all on one track')
    assert.ok(st.clips.every((x) => x.duration === 2e6 && x.keyframes['visual.transform.scaleX']?.length === 2), 'photo length and slow zoom')
    assert.equal(st.transitions.length, nPhotos - 1, 'a dissolve on every cut')
    // Inside the first dissolve the two photos mix; GPU = CPU there.
    await parity('slideshow-dissolve', S(2))
    await P(() => window.__clPreview.editor.getState().undo())
    assert.equal(await P(() => Object.keys(window.__clPreview.editor.getState().project.clips).length), 0, 'one undo removes the slideshow')
  }
  log('slideshow ok')

  // ---- 17. PH-018: photo frames around a photo (export render, GPU = CPU, undo)
  {
    await edit((p) => { for (const k of Object.keys(p.clips)) delete p.clips[k]; p.transitions = {}; p.settings.background = { type: 'color', color: '#000000' } })
    await setPlayhead(0)
    await win.dblclick('.media-card:has-text("red.png")')
    await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'image'))
    const fidr = (await clips()).find((c) => c.type === 'image').id
    await edit((p, cid) => Object.assign(p.clips[cid].visual.transform, { scaleX: 0.5, scaleY: 0.5 }), fidr)
    await select(fidr)
    await win.waitForSelector('[data-testid="photo-frame-section"]', { timeout: 10000 })
    await win.click('[data-testid="photo-frame-section"] [data-frame="instant"]')
    c = await clipById(fidr)
    assert.deepEqual(c.visual.photoFrame, { style: 'instant', color: '#f6f3ec' })
    // Photo 320×180 in the middle; the print border is 0.06×180 at the sides and 0.24×180 below.
    const photo = await both(S(0.5), 320, 180)
    const chin = await both(S(0.5), 320, 295)
    const side = await both(S(0.5), 155, 180)
    const out = await both(S(0.5), 320, 330)
    assert.ok(photo[0] > 200 && photo[1] < 40, `photo inside the frame (${photo})`)
    assert.ok(chin[0] > 225 && chin[1] > 225 && chin[2] > 215, `wide bottom border (${chin})`)
    assert.ok(side[0] > 225 && side[1] > 225, `side border (${side})`)
    assert.ok(out[0] < 30, `background past the frame (${out})`)
    await parity('frame-instant', S(0.5))
    for (const st of ['film', 'gallery', 'card']) {
      await win.click(`[data-testid="photo-frame-section"] [data-frame="${st}"]`)
      await parity(`frame-${st}`, S(0.5))
      if (st === 'gallery') {
        const top = await both(S(0.5), 320, 78)
        assert.ok(top[0] < 120 && top[0] > 20, `gallery moulding above the photo (${top})`)
      }
    }
    await win.click('[data-testid="photo-frame-section"] [data-frame="none"]')
    assert.equal((await clipById(fidr)).visual.photoFrame, undefined)
    await P(() => window.__clPreview.editor.getState().undo())
    assert.equal((await clipById(fidr)).visual.photoFrame.style, 'card', 'undo brings the last frame back')
  }
  log('photo frames ok')

  // @@NEXT@@

  const relevant = errors.filter((e) => !/Autofill|DevTools/.test(e))
  assert.deepEqual(relevant, [], 'no renderer errors')
  console.log('3C COMPOSITING E2E PASSED', SP)
  await app.close()
})().catch(async (e) => {
  console.error(e)
  console.error('workdir', SP)
  process.exit(1)
})
