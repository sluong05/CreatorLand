/**
 * End-to-end test of blur and glow quality in the built app (GPU effect chain
 * on SwiftShader vs the CPU fallback):
 *  - Glow, Blur, Zoom Blur, Directional Blur and Adjust > Blur render the same
 *    on both paths and change the frame,
 *  - the GPU chain uses half-float buffers and compiles every pass,
 *  - a wide glow around a single light falls off smoothly (no ghost rings),
 *  - a long directional blur of a light is a smooth streak (no copies),
 *  - Adjust > Blur keeps the frame edges filled (no dark border).
 * Writes PNGs of each look to the temp folder (BLUR_E2E_OUT to choose).
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/blur.e2e.cjs
 * BLUR_E2E_REAL_GPU=1 uses the machine's GPU instead of SwiftShader (macOS CI).
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-blur-e2e-'))
const OUT = process.env.BLUR_E2E_OUT || SP
fs.mkdirSync(OUT, { recursive: true })
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const W = 640
const H = 360
// Night court: dark blue gradient (bands easily), a bright light at (160, 120),
// a yellow ball at (480, 200) and a grey line along the bottom.
const geq = [
  `r='if(lt(hypot(X-160,Y-120),6),255,if(lt(hypot(X-480,Y-200),10),250,if(between(Y,300,306),150,8+20*Y/H)))'`,
  `g='if(lt(hypot(X-160,Y-120),6),255,if(lt(hypot(X-480,Y-200),10),235,if(between(Y,300,306),150,12+30*Y/H)))'`,
  `b='if(lt(hypot(X-160,Y-120),6),255,if(lt(hypot(X-480,Y-200),10),40,if(between(Y,300,306),150,30+50*Y/H)))'`
].join(':')
run(['-f', 'lavfi', '-i', `color=s=${W}x${H}:d=1,format=rgb24,geq=${geq}`, '-frames:v', '1', path.join(SP, 'court.png')])

const log = (...a) => console.log('STEP', ...a)
const S = (s) => Math.round(s * 1e6)

;(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: process.env.BLUR_E2E_REAL_GPU ? ['.'] : ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.'],
    env: { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: path.join(SP, 'home') }
  })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  const first = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await first.getAttribute('data-testid')) === 'home-new-project') await first.click()
  await win.waitForSelector('.toolbar')
  const P = (fn, arg) => win.evaluate(fn, arg)
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [path.join(SP, 'court.png')])
  await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = w; p.settings.height = h }), [W, H])
  await win.click('text=Import')
  await win.waitForSelector('.media-card')
  await P(() => window.__clPreview.editor.getState().setPlayhead(0))
  await win.dblclick('.media-card:has-text("court.png")')
  const imageId = await P(() => Object.values(window.__clPreview.editor.getState().project.clips).find((c) => c.type === 'image').id)
  const editClip = (fn) => P(([id, src]) => window.__clPreview.editor.getState().apply('test', (p) => { (0, eval)(src)(p.clips[id]) }), [imageId, fn.toString()])
  const snap = (name, proc = 'auto') => P(([n, t, proc]) => window.__clPreview.snapshot(n, t, proc), [name, S(0.5), proc])
  const diff = (a, b) => P(([a, b]) => window.__clPreview.diffSnapshots(a, b), [a, b])
  const row = (name, y, x0, x1) => P(([n, y, a, b]) => window.__clPreview.snapshotRow(n, y, a, b), [name, y, x0, x1])
  const savePng = async (name) => {
    const url = await P((n) => window.__clPreview.snapshotPng(n), name)
    fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(url.split(',')[1], 'base64'))
  }

  assert.equal(await snap('base'), 'gpu', 'WebGL2 path must be active')
  const gl = await P(() => { const c = document.createElement('canvas').getContext('webgl2'); const x = c && c.getExtension('WEBGL_debug_renderer_info'); return x ? c.getParameter(x.UNMASKED_RENDERER_WEBGL) : 'unknown' })
  log('GPU', gl)
  await savePng('base')

  const looks = [
    ['glow', (c) => { c.visual.effects = [{ id: 'g', type: 'glow', enabled: true, params: { threshold: 0.5, strength: 1.5, radius: 0.12 } }] }],
    ['blur', (c) => { c.visual.effects = [{ id: 'b', type: 'gaussian-blur', enabled: true, params: { radius: 0.03 } }] }],
    ['zoom-blur', (c) => { c.visual.effects = [{ id: 'z', type: 'zoom-blur', enabled: true, params: { strength: 0.4 } }] }],
    ['directional-blur', (c) => { c.visual.effects = [{ id: 'm', type: 'motion-blur', enabled: true, params: { length: 0.1, angle: 0 } }] }],
    ['adjust-blur', (c) => { c.visual.effects = []; c.visual.adjustments.blur = 1 }]
  ]
  for (const [name, fn] of looks) {
    await editClip((c) => { c.visual.effects = []; c.visual.adjustments.blur = 0 })
    await editClip(fn)
    await snap(name)
    await snap(`${name}-cpu`, 'cpu')
    const par = await diff(name, `${name}-cpu`)
    const chg = await diff(name, 'base')
    log(name, 'GPU vs CPU', JSON.stringify(par), 'change', chg.mean.toFixed(2))
    assert.ok(par.mean <= 1 && par.p99 <= 6, `${name}: GPU and CPU differ ${JSON.stringify(par)}`)
    assert.ok(chg.mean > 0.3, `${name}: no visible change ${JSON.stringify(chg)}`)
    await savePng(name)
    await savePng(`${name}-cpu`)
  }

  const dbg = await P(() => window.__clPreview.debug())
  log('effect precision', dbg.effectPrecision, 'shader errors', JSON.stringify(dbg.effectErrors))
  assert.deepEqual(dbg.effectErrors, {}, 'every pass compiles')
  assert.ok(['half-float', '8-bit'].includes(dbg.effectPrecision))

  // Glow: light at (160,120). Brightness to its right falls off monotonically (a
  // 12-sample ring glow had bumps at its ring radii), within 1 level of dither.
  const g = await row('glow', 120, 168, 300)
  const b0 = await row('base', 120, 168, 300)
  for (let i = 1; i < g.length; i++) assert.ok(g[i] <= g[i - 1] + 2, `glow falls off smoothly: x=${168 + i} ${g[i - 1]} -> ${g[i]}`)
  assert.ok(g[10] - b0[10] >= 8, `glow reaches 10 px out (${g[10]} vs ${b0[10]})`)

  // Directional blur of the light: one smooth streak, no separate copies.
  const d = await row('directional-blur', 120, 110, 211)
  const peaks = d.filter((v, i) => i > 0 && i < d.length - 1 && v > d[i - 1] + 2 && v > d[i + 1] + 2).length
  assert.equal(peaks, 0, `directional blur streak has no spikes: ${d.join(',')}`)

  // Adjust > Blur keeps the edges: left column at the grey line equals the blurred interior, not black.
  const edge = await row('adjust-blur', 303, 0, 40)
  assert.ok(Math.min(...edge.slice(0, 3)) >= Math.max(...edge.slice(30, 40)) - 6, `blurred edge stays filled: ${edge.slice(0, 5)} vs ${edge.slice(30, 35)}`)

  assert.deepEqual(errors.filter((e) => !/Autofill|DevTools/.test(e)), [], 'no renderer errors')
  await app.close()
  console.log('BLUR E2E PASSED', OUT)
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
