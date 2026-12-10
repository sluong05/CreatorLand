/**
 * End-to-end test of the batch-1F colour tools in the built app:
 *  1. Vibrance / Whites / Blacks sliders (Adjust): GPU = CPU, keyframes animate.
 *  2. Auto adjust on an underexposed, blue-cast clip: mean luma ~0.45, neutral
 *     grey patch, one undo step, strength slider.
 *  3. Colour match to a reference clip: Lab means within 3 units.
 *  4. Saved adjustment presets (My presets): save, apply to another clip
 *     (identical pixels), rename, delete, persisted in userData.
 *  5. Separate LUT slot: imported .3dl + 1D .cube LUT next to a built-in
 *     filter, GPU = CPU, intensity, export equals preview.
 *  6. Saved in the .cland file.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/colortools.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-colortools-e2e-'))
const HOME = path.join(SP, 'home')
const USER_DATA = path.join(SP, 'userdata')
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const W = 640
const H = 360
// Scene: test pattern with a neutral 50 % grey patch top-left.
const tag = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709']
run(['-f', 'lavfi', '-i', `testsrc2=s=${W}x${H}:r=30:d=1`, '-vf', 'drawbox=x=16:y=16:w=96:h=64:color=0x808080:t=fill', '-frames:v', '1', path.join(SP, 'scene.png')])
// Same scene, underexposed with a blue cast.
run(['-i', path.join(SP, 'scene.png'), '-vf', 'colorchannelmixer=rr=0.35:gg=0.39:bb=0.42', '-frames:v', '1', path.join(SP, 'dark.png')])

const log = (...a) => console.log('STEP', ...a)
const S = (s) => Math.round(s * 1e6)
const OUT = process.env.CREATORLAND_SHOTS || SP

// sRGB -> Lab (D65), same formulas as core/effects/colorAnalysis.ts.
const lin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))
const fLab = (t) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116)
function lab(r, g, b) {
  const R = lin(r / 255)
  const G = lin(g / 255)
  const B = lin(b / 255)
  const x = (0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047
  const y = 0.2126729 * R + 0.7151522 * G + 0.072175 * B
  const z = (0.0193339 * R + 0.119192 * G + 0.9503041 * B) / 1.08883
  return [116 * fLab(y) - 16, 500 * (fLab(x) - fLab(y)), 200 * (fLab(y) - fLab(z))]
}
/** Stats of an RGBA buffer over a rect (default: whole frame). */
function stats(buf, w, rect = [0, 0, W, H]) {
  const [x0, y0, x1, y1] = rect
  let n = 0
  const m = [0, 0, 0]
  const L = [0, 0, 0]
  let Y = 0
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = (y * w + x) * 4
      const l = lab(buf[i], buf[i + 1], buf[i + 2])
      for (let c = 0; c < 3; c++) {
        m[c] += buf[i + c] / 255
        L[c] += l[c]
      }
      Y += (0.2126 * buf[i] + 0.7152 * buf[i + 1] + 0.0722 * buf[i + 2]) / 255
      n++
    }
  return { rgb: m.map((v) => v / n), lab: L.map((v) => v / n), luma: Y / n }
}

;(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.', `--user-data-dir=${USER_DATA}`],
    env: { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: HOME }
  })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error' && !/ERR_|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1100))
  const first = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await first.getAttribute('data-testid')) === 'home-new-project') await first.click()
  await win.waitForSelector('.toolbar')
  const P = (fn, arg) => win.evaluate(fn, arg)
  await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = w; p.settings.height = h }), [W, H])
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, ['scene.png', 'dark.png'].map((f) => path.join(SP, f)))
  await win.click('text=Import')
  await win.waitForSelector('.media-card >> nth=1')
  const setPlayhead = (t) => P((t) => window.__clPreview.editor.getState().setPlayhead(t), t)
  const clips = () => P(() => Object.values(window.__clPreview.editor.getState().project.clips))
  const clip = (id) => P((id) => window.__clPreview.editor.getState().project.clips[id], id)
  const select = (id) => P((id) => window.__clPreview.editor.getState().select([id]), id)
  const editClip = (id, fn) => P(([id, src]) => window.__clPreview.editor.getState().apply('test', (p) => { (0, eval)(src)(p.clips[id]) }), [id, fn.toString()])
  const snap = (name, t, proc) => P(([n, t, proc]) => window.__clPreview.snapshot(n, t, proc), [name, t, proc])
  const diff = (a, b) => P(([a, b]) => window.__clPreview.diffSnapshots(a, b), [a, b])
  const frame = async (t) => Buffer.from((await P(([t]) => window.__clExport.renderFrame(t, 1), [t])).rgba, 'base64')
  const undo = () => P(() => window.__clPreview.editor.getState().undo())
  const redo = () => P(() => window.__clPreview.editor.getState().redo())
  const blur = () => P(() => document.activeElement && document.activeElement.blur())
  const check = async (label, t, base, { minChange = 0.8, maxMean = 1.5, maxP99 = 16 } = {}) => {
    const kind = await snap('gpu', t, 'auto')
    assert.equal(await snap('cpu', t, 'cpu'), 'cpu', 'CPU fallback used for the comparison')
    const par = await diff('gpu', 'cpu')
    const chg = await diff('gpu', base)
    assert.equal(kind, 'gpu', 'WebGL2 path must be active (SwiftShader) so both paths are compared')
    assert.ok(par.mean <= maxMean && par.p99 <= maxP99, `${label}: GPU vs CPU differ ${JSON.stringify(par)}`)
    assert.ok(chg.mean >= minChange, `${label}: no visible change vs ${base} ${JSON.stringify(chg)}`)
    log(`${label}: GPU=CPU (mean ${par.mean.toFixed(2)}, p99 ${par.p99}), change vs ${base} mean ${chg.mean.toFixed(1)}`)
    return { par, chg }
  }
  const typeField = async (scope, label, value) => {
    const input = win.locator(`${scope} .num-field:has(.num-field__label:text-is("${label}")) input`).first()
    await input.fill(String(value))
    await input.press('Enter')
    await blur()
  }
  const waitFor = async (what, fn, ms = 30000) => {
    for (let i = 0; i < ms / 100; i++) {
      if (await fn()) return
      await win.waitForTimeout(100)
    }
    throw new Error(`timed out: ${what}`)
  }

  // Timeline: scene.png at 0, dark.png right after it.
  await setPlayhead(0)
  await win.dblclick('.media-card:has-text("scene.png")')
  const sceneId = (await clips()).find((c) => c.type === 'image').id
  const sceneClip = await clip(sceneId)
  await setPlayhead(sceneClip.start + sceneClip.duration)
  await win.dblclick('.media-card:has-text("dark.png")')
  const darkId = (await clips()).find((c) => c.type === 'image' && c.id !== sceneId).id
  const dark = await clip(darkId)
  const tS = S(0.5)
  const tD = dark.start + S(0.5)
  assert.ok(dark.start >= sceneClip.start + sceneClip.duration, 'dark clip after the scene')

  // ---- 1. Vibrance / whites / blacks.
  await snap('base', tS, 'auto')
  await select(sceneId)
  await win.waitForSelector('[data-testid="adjust-section"]')
  await win.locator('[data-testid="adjust-section"]').scrollIntoViewIfNeeded()
  await typeField('[data-testid="adjust-section"]', 'Vibrance', 80)
  assert.equal((await clip(sceneId)).visual.adjustments.vibrance, 0.8, 'vibrance written')
  await check('vibrance +80', tS, 'base', { minChange: 0.2 }) // testsrc2 is mostly saturated: vibrance moves only its muted parts
  await typeField('[data-testid="adjust-section"]', 'Vibrance', 0)
  await typeField('[data-testid="adjust-section"]', 'Blacks', -60)
  assert.equal((await clip(sceneId)).visual.adjustments.blacks, -0.6)
  await check('blacks -60', tS, 'base', { minChange: 0.3 })
  await typeField('[data-testid="adjust-section"]', 'Whites', 70)
  await check('blacks -60 + whites +70', tS, 'base', { minChange: 0.5 })
  // Keyframed vibrance animates.
  await editClip(sceneId, (c) => {
    c.visual.adjustments.whites = 0
    c.visual.adjustments.blacks = 0
    c.keyframes['visual.adjustments.vibrance'] = [
      { id: 'v1', time: 0, value: -1, easing: 'linear' },
      { id: 'v2', time: 1000000, value: 1, easing: 'linear' }
    ]
  })
  await snap('vib-early', S(0.05), 'auto')
  await snap('vib-late', S(0.95), 'auto')
  assert.ok((await diff('vib-early', 'vib-late')).mean > 0.5, 'keyframed vibrance animates')
  await check('keyframed vibrance at 0.95 s', S(0.95), 'base', { minChange: 0.2 })
  await win.click('[data-testid="adjust-section"] button[aria-label="Reset adjustments"]')
  const rs = await clip(sceneId)
  assert.ok(!rs.keyframes['visual.adjustments.vibrance'] && rs.visual.adjustments.vibrance === 0, 'reset clears vibrance')
  log('vibrance / whites / blacks')

  // ---- 2. Auto adjust on the dark, blue-cast clip.
  await setPlayhead(tD)
  await select(darkId)
  await win.waitForSelector('[data-testid="auto-adjust-run"]')
  const before = stats(await frame(tD), W)
  log('analysis sees', JSON.stringify(await P(([id, t]) => window.__clColor.sampleMean(id, t, 'source'), [darkId, S(0.5)])), 'frame', JSON.stringify(before.rgb))
  await win.click('[data-testid="auto-adjust-run"]')
  await waitFor('auto adjust', async () => (await clip(darkId)).visual.adjustments.exposure !== 0)
  await waitFor('auto adjust done', async () => !(await win.locator('[data-testid="auto-adjust-run"]').isDisabled()))
  const auto = (await clip(darkId)).visual.adjustments
  log('auto values', JSON.stringify(auto))
  const after = stats(await frame(tD), W)
  log(`auto: mean luma ${before.luma.toFixed(3)} -> ${after.luma.toFixed(3)}; R/B ${after.rgb.map((v) => v.toFixed(3))}`)
  assert.ok(Math.abs(after.luma - 0.45) <= 0.05, `mean luma ${after.luma}`)
  const grey = stats(await frame(tD), W, [24, 22, 104, 74])
  // testsrc2 itself is not gray-world balanced (R 0.47 / B 0.50), so R/B balance is checked on the neutral patch.
  assert.ok(Math.abs(grey.rgb[0] - grey.rgb[2]) / Math.max(grey.rgb[0], grey.rgb[2]) < 0.05, `grey patch R/B ${grey.rgb}`)
  const chroma = Math.hypot(grey.lab[1], grey.lab[2])
  log(`auto: grey patch Lab ${grey.lab.map((v) => v.toFixed(1))} (distance from neutral ${chroma.toFixed(2)})`)
  assert.ok(chroma < 5, `grey patch within ΔE 5 of neutral (${chroma})`)
  await check('auto adjust', tD, 'base', { minChange: 0 })
  // Strength 50 % halves the values; strength changes merge into the Auto adjust undo step.
  await win.waitForSelector('[data-testid="auto-adjust-strength"]')
  await typeField('[data-testid="auto-adjust-strength"]', 'Strength', 50)
  const half = (await clip(darkId)).visual.adjustments
  assert.ok(Math.abs(half.exposure - Math.round(auto.exposure * 50) / 100) < 0.011, `strength halves exposure ${half.exposure} vs ${auto.exposure}`)
  await typeField('[data-testid="auto-adjust-strength"]', 'Strength', 100)
  assert.equal((await clip(darkId)).visual.adjustments.exposure, auto.exposure)
  await undo()
  assert.equal((await clip(darkId)).visual.adjustments.exposure, 0, 'auto adjust + strength changes undo as one step')
  await redo()
  assert.equal((await clip(darkId)).visual.adjustments.exposure, auto.exposure, 'redo restores it')
  await undo()
  // The command (shortcut editor / menus) does the same.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', 'autoAdjust'))
  await waitFor('auto adjust command', async () => (await clip(darkId)).visual.adjustments.exposure === auto.exposure)
  await waitFor('auto adjust command done', async () => !(await win.locator('[data-testid="auto-adjust-run"]').isDisabled()))
  log('auto adjust')

  // ---- 3. Colour match: dark clip -> warm, contrasty reference (the scene clip).
  await editClip(darkId, (c) => { for (const k of Object.keys(c.visual.adjustments)) c.visual.adjustments[k] = 0 })
  await editClip(sceneId, (c) => {
    c.visual.adjustments.temperature = 0.5
    c.visual.adjustments.contrast = 0.2
    c.visual.adjustments.saturation = 0.25
  })
  await setPlayhead(tD)
  await select(darkId)
  await win.locator('[data-testid="color-section"]').scrollIntoViewIfNeeded()
  await win.click('[data-testid="color-tab-match"]')
  await win.selectOption('[data-testid="color-match-ref"]', sceneId)
  const refStats = stats(await frame(tS), W)
  const srcStats = stats(await frame(tD), W)
  await win.click('[data-testid="color-match-run"]')
  await waitFor('colour match', async () => (await clip(darkId)).visual.adjustments.exposure !== 0)
  await waitFor('colour match done', async () => !(await win.locator('[data-testid="color-match-run"]').isDisabled()))
  const matched = stats(await frame(tD), W)
  const dl = matched.lab.map((v, c) => Math.abs(v - refStats.lab[c]))
  log(`match: ref Lab ${refStats.lab.map((v) => v.toFixed(1))}, before ${srcStats.lab.map((v) => v.toFixed(1))}, after ${matched.lab.map((v) => v.toFixed(1))}`)
  assert.ok(dl.every((d) => d < 3), `Lab means within 3 of the reference ${dl}`)
  await check('colour match', tD, 'base', { minChange: 0 })
  await win.screenshot({ path: path.join(OUT, 'colortools-match.png') })
  await undo()
  assert.equal((await clip(darkId)).visual.adjustments.exposure, 0, 'one undo removes the match')
  await redo()
  log('colour match')

  // __PART2__

  assert.deepEqual(errors, [], 'no renderer errors')
  console.log('PASS colortools e2e')
  await app.close()
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
