/**
 * End-to-end test of animated word-by-word captions in the built Electron app:
 * auto captions with word timestamps (fake recognizer, real worker / IPC /
 * FFmpeg decode), a caption style preset, the spoken word drawn in its colour
 * in the preview, editing the text keeping word timing, the caption animation
 * controls, and export parity (PNG still == preview render; MP4 shows the
 * highlight moving from word to word).
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/captions.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-captions-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
// 4 s of dark blue with sound at 0-1.5 s and 2-3.5 s (two "sentences").
run(['-f', 'lavfi', '-i', 'color=c=0x101830:s=640x360:r=30:d=4', '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=48000:duration=4',
  '-filter_complex', "[1]volume='if(lt(t,1.5)+between(t,2,3.5),0.8,0)':eval=frame[a]",
  '-map', '0:v', '-map', '[a]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', path.join(SP, 'talk.mp4')])
const log = (...a) => console.log('STEP', ...a)

/** Pixels of the "Pop" preset's green (#4ADE80) in an RGB(A) buffer, and their centroid. */
function green(buf, width, channels) {
  let n = 0
  let sx = 0
  let sy = 0
  for (let i = 0, p = 0; i < buf.length; i += channels, p++) {
    const r = buf[i]
    const g = buf[i + 1]
    const b = buf[i + 2]
    if (g > 170 && g - r > 70 && g - b > 40) {
      n++
      sx += p % width
      sy += Math.floor(p / width)
    }
  }
  return { n, x: n ? sx / n : -1, y: n ? sy / n : -1 }
}

;(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.'],
    env: { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: path.join(SP, 'home'), CREATORLAND_MODELS: path.join(SP, 'models'), CREATORLAND_AI_FAKE_ENGINES: '1' }
  })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [path.join(SP, 'talk.mp4')])
  await win.click('text=Import')
  await win.waitForSelector('.media-card')
  await win.dblclick('.media-card:has-text("talk.mp4")')
  const P = (fn, arg) => win.evaluate(fn, arg)
  const captions = () => P(() => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'text').sort((a, b) => a.start - b.start))
  const W = await P(() => window.__clPreview.editor.getState().project.settings.width)
  log('project ready, canvas width', W)

  // ---- Auto captions with word timing in the "Pop" style.
  await win.click('.library__tab:has-text("AI")')
  await win.click('[data-testid="ai-model-whisper-base"] button:has-text("Download")')
  await win.waitForSelector('[data-testid="ai-model-whisper-base"][data-installed="true"]', { timeout: 20000 })
  await win.selectOption('[data-testid="ai-caption-style"]', 'pop-green')
  await win.click('[data-testid="ai-generate-captions"]')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'text'), null, { timeout: 30000 })
  let caps = await captions()
  assert.equal(caps.length, 2, 'two captions')
  const c1 = caps[0]
  assert.equal(c1.text.content, 'Test caption 1.')
  assert.equal(c1.text.wordStyle.animation, 'pop')
  assert.deepEqual(c1.text.words.map((w) => w.text), ['Test', 'caption', '1.'])
  // The recognizer said the three words over 0-1.5 s in equal thirds (fake engine): exact times survive.
  const third = c1.duration / 3
  c1.text.words.forEach((w, i) => assert.ok(Math.abs(w.start - i * third) < 0.06e6, `word ${i} starts at ${w.start}`))
  log('captions with word timing', JSON.stringify(c1.text.words))

  // ---- Preview: the spoken word is green, and the green moves right word by word.
  const frame = async (t) => {
    const r = await P(([t]) => window.__clExport.renderFrame(t, 1), [t])
    return { ...r, buf: Buffer.from(r.rgba, 'base64') }
  }
  const mid = (i) => Math.round(c1.start + c1.text.words[i].start + 0.3e6)
  const g0 = green((await frame(mid(0))).buf, W, 4)
  const g1 = green((await frame(mid(1))).buf, W, 4)
  const gGap = green((await frame(1.8e6)).buf, W, 4)
  log('preview green', g0, g1, gGap)
  assert.ok(g0.n > 50 && g1.n > 50, 'spoken word drawn in the highlight colour')
  assert.ok(g1.x > g0.x + 20, 'the highlight moves to the next word')
  assert.equal(gGap.n, 0, 'no caption between sentences')
  // Pop: right after a word starts it is smaller than once settled.
  const early = green((await frame(Math.round(c1.start + c1.text.words[1].start + 0.03e6))).buf, W, 4)
  assert.ok(early.n < g1.n, `word pops in (early ${early.n} < settled ${g1.n})`)

  // ---- Properties: caption animation section; editing text keeps word timing.
  await P((id) => window.__clPreview.editor.getState().select([id]), c1.id)
  await win.waitForSelector('[data-testid="caption-anim"][data-animation="pop"]')
  assert.equal(await win.locator('[data-testid="caption-word"]').count(), 3)
  const before = c1.text.words
  await win.fill('[data-testid="text-content"]', 'Test big caption 1.')
  await win.waitForFunction((id) => window.__clPreview.editor.getState().project.clips[id].text.words.length === 4, c1.id)
  caps = await captions()
  const words = caps[0].text.words
  assert.deepEqual(words.map((w) => w.text), ['Test', 'big', 'caption', '1.'])
  assert.deepEqual([words[2].start, words[2].end], [before[1].start, before[1].end], 'unchanged word keeps its time')
  assert.deepEqual([words[3].start, words[3].end], [before[2].start, before[2].end])
  assert.equal(words[0].start, before[0].start)
  assert.equal(words[1].end, before[0].end, 'inserted word shares the previous word\'s time')
  assert.equal(await win.locator('[data-testid="caption-word"]').count(), 4)
  await win.locator('[data-testid="caption-anim"]').scrollIntoViewIfNeeded()
  await win.screenshot({ path: path.join(SP, '01-caption-properties.png') })
  log('text edit keeps word timing')

  // ---- Changing the animation on a captions track restyles every caption; undo restores.
  await win.selectOption('[data-testid="caption-anim-type"]', 'box')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'text').every((c) => c.text.wordStyle.animation === 'box'))
  await P(() => document.activeElement && document.activeElement.blur()) // focused fields keep their own undo
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', 'undo'))
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'text').every((c) => c.text.wordStyle.animation === 'pop'))
  // Preset chips apply look + animation to the track.
  await win.click('[data-testid="caption-style-karaoke"]')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'text').every((c) => c.text.wordStyle.animation === 'karaoke'))
  await win.click('[data-testid="caption-style-pop-green"]')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'text').every((c) => c.text.wordStyle.animation === 'pop'))
  log('caption animation controls ok')

  // ---- Export parity: a PNG still mid-pop equals the preview render exactly.
  caps = await captions()
  const tPop = Math.round(caps[0].start + caps[0].text.words[2].start + 0.06e6)
  const still = path.join(SP, 'still.png')
  await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, still)
  const waitJob = async (prefix) => {
    for (let i = 0; ; i++) {
      const h = await P(async (n) => (await window.creatorland.export.list()).history.find((j) => j.name.startsWith(n)), prefix)
      if (h) {
        assert.equal(h.state, 'done', h.error)
        return
      }
      if (i > 600) throw new Error(`${prefix} export timed out`)
      await win.waitForTimeout(250)
    }
  }
  let r = await P(async ([t]) => {
    const p = window.__clExport.project()
    const s = { ...window.__clExport.defaults(0, t + 33334), format: 'png', frameMode: 'single', range: { start: t, end: t + 33334 } }
    const outPath = await window.creatorland.export.chooseOutput('still', 'png')
    return window.creatorland.export.start(p, { ...s, outputPath: outPath })
  }, [tPop])
  assert.ok(r.ok, r.error)
  await waitJob('still')
  const raw = execFileSync(ff, ['-v', 'error', '-i', still, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 28 })
  const ref = (await frame(tPop)).buf
  let sum = 0
  let md = 0
  for (let i = 0; i < raw.length; i++) if ((i & 3) !== 3) {
    const d = Math.abs(raw[i] - ref[i])
    md = Math.max(md, d)
    sum += d
  }
  const mean = sum / (raw.length * 0.75)
  log('still parity mean', mean.toFixed(4), 'max', md)
  assert.ok(mean < 0.5, `exported still equals preview mid-pop (mean ${mean.toFixed(3)}, max ${md})`)

  // ---- MP4 export: the highlight moves from word to word like the preview.
  const mp4 = path.join(SP, 'captions.mp4')
  await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, mp4)
  r = await P(async () => {
    const p = window.__clExport.project()
    const outPath = await window.creatorland.export.chooseOutput('captions', 'mp4')
    return window.creatorland.export.start(p, { ...window.__clExport.defaults(0, 4000000), outputPath: outPath })
  })
  assert.ok(r.ok, r.error)
  await waitJob('captions')
  const at = (sec) => green(execFileSync(ff, ['-v', 'error', '-ss', String(sec), '-i', mp4, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 26 }), W, 3)
  const ws = caps[0].text.words.map((w) => (caps[0].start + (w.start + w.end) / 2) / 1e6)
  const e = ws.map(at)
  const gapE = at(1.8)
  log('export green per word', JSON.stringify(e), 'gap', JSON.stringify(gapE))
  e.forEach((g, i) => assert.ok(g.n > 30, `word ${i} highlighted in export`))
  // Long captions wrap, so the next word may be on the next line: the highlight just has to move.
  for (let i = 1; i < e.length; i++) assert.ok(Math.hypot(e[i].x - e[i - 1].x, e[i].y - e[i - 1].y) > 20, `export highlight moves to the next word (${i})`)
  assert.ok(gapE.n < 5, 'nothing highlighted between sentences in export')
  execFileSync(ff, ['-v', 'error', '-y', '-ss', String(ws[2]), '-i', mp4, '-frames:v', '1', path.join(SP, '02-export-frame.png')])
  log('mp4 export matches')

  // Contact sheet of every preset (one frame mid-way through the third word, half size).
  const presets = await P(() => [...document.querySelectorAll('[data-testid^="caption-style-"]')].map((b) => b.getAttribute('data-testid')))
  await P((id) => window.__clPreview.editor.getState().select([id]), caps[0].id)
  for (const id of presets) {
    await win.click(`[data-testid="${id}"]`)
    await win.waitForTimeout(100)
    const f = await P(([t]) => window.__clExport.renderFrame(t, 0.5), [Math.round(caps[0].start + caps[0].text.words[2].start + 0.25e6)])
    fs.writeFileSync(path.join(SP, `preset-${id.replace('caption-style-', '')}.rgba`), Buffer.from(f.rgba, 'base64'))
    fs.writeFileSync(path.join(SP, 'preset-size.txt'), `${f.width}x${f.height}`)
  }
  log('preset frames', presets.length)

  const relevant = errors.filter((x) => !/Autofill|DevTools/.test(x))
  assert.deepEqual(relevant, [], 'no renderer errors')
  console.log('CAPTIONS E2E PASSED', SP)
  await app.close()
})().catch(async (e) => {
  console.error(e)
  process.exit(1)
})
