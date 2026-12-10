/**
 * Batch 2 text & captions (stream 2a): one-click text styles and saved styles,
 * font search / favourites, gradient fill, extra outlines, glow, bubbles,
 * per-letter animations, keyframed letter spacing, editing a title on the
 * canvas, wrap-width handles, template search, subtitle import (VTT / LRC),
 * cue timing fields, linked caption positions + safe area, keyword highlight,
 * caption export (VTT) and the export dialog's captions sidecar.
 *
 * Pixels are checked with the export renderer (window.__clExport.renderFrame,
 * the code path the exporter uses) and with a real MP4 export.
 * Usage: npm run build && XDG_CONFIG_HOME=$(mktemp -d) xvfb-run -a node tests/e2e/2a-text.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-2a-text-e2e-'))
const USER_DATA = path.join(SP, 'userData')
const F = (n) => path.join(SP, n)
fs.writeFileSync(F('cues.vtt'), 'WEBVTT\n\nNOTE test file\n\n00:00:00.500 --> 00:00:02.500\nFirst serve\n\n00:02.500 --> 00:00:04.000 align:start\n<b>What a rally</b>\n\n00:00:04.200 --> 00:00:06.000\nGame set and match 40\n')
fs.writeFileSync(F('song.lrc'), '[ti:Test]\n[00:01.00]Line one\n[00:02.50]Line two\n[00:04.00]Line three\n')
const log = (...a) => console.log('STEP', ...a)
const W = 640
const H = 360

;(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '.', `--user-data-dir=${USER_DATA}`],
    env: { ...process.env, CREATORLAND_CACHE: F('cache'), CREATORLAND_HOME: F('home') }
  })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => {
    if (m.type() === 'error') errors.push('console: ' + m.text())
  })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 30000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  const P = (fn, arg) => win.evaluate(fn, arg)
  await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = w; p.settings.height = h; p.settings.aspectPreset = 'custom' }), [W, H])
  const project = () => P(() => window.__clPreview.editor.getState().project)
  const clip = (id) => P((id) => window.__clPreview.editor.getState().project.clips[id], id)
  const selected = () => P(() => window.__clPreview.editor.getState().selection.clipIds[0])
  const undo = () => P(() => window.__clPreview.editor.getState().undo())
  const historyLen = () => P(() => window.__clPreview.editor.getState().history.past.length)
  const setPlayhead = (t) => P((t) => window.__clPreview.editor.getState().setPlayhead(t), t)
  const shot = (n) => win.screenshot({ path: F(n) })
  /** Count pixels per predicate in the export renderer's frame at `t` (µs), split into left / right halves. */
  const frameCounts = (t, kinds, rows = [0, 1]) =>
    P(
      async ([t, kinds, rows]) => {
        const f = await window.__clExport.renderFrame(t, 0.5)
        const bin = atob(f.rgba)
        const out = {}
        for (const k of Object.keys(kinds)) out[k] = { left: 0, right: 0, total: 0, minX: 1e9, maxX: -1 }
        const tests = Object.fromEntries(Object.entries(kinds).map(([k, src]) => [k, new Function('r', 'g', 'b', `return ${src}`)]))
        for (let i = 0, px = 0; i < bin.length; i += 4, px++) {
          const r = bin.charCodeAt(i)
          const g = bin.charCodeAt(i + 1)
          const b = bin.charCodeAt(i + 2)
          const x = px % f.width
          const y = Math.floor(px / f.width) / f.height
          if (y < rows[0] || y >= rows[1]) continue
          for (const k in tests) {
            if (!tests[k](r, g, b)) continue
            const o = out[k]
            o.total++
            if (x < f.width / 2) o.left++
            else o.right++
            if (x < o.minX) o.minX = x
            if (x > o.maxX) o.maxX = x
          }
        }
        return out
      },
      [t, kinds, rows]
    )

  /** Save the export renderer's frame as a PNG (for looking at failures). */
  const dumpFrame = async (name, t) => {
    const url = await P(async (t) => {
      const f = await window.__clExport.renderFrame(t, 0.5)
      const bin = atob(f.rgba)
      const d = new Uint8ClampedArray(bin.length)
      for (let i = 0; i < bin.length; i++) d[i] = bin.charCodeAt(i)
      const cv = document.createElement('canvas')
      cv.width = f.width
      cv.height = f.height
      cv.getContext('2d').putImageData(new ImageData(d, f.width, f.height), 0, 0)
      return cv.toDataURL('image/png')
    }, t)
    fs.writeFileSync(F(name), Buffer.from(url.split(',')[1], 'base64'))
  }

  // ---- A title -----------------------------------------------------------------
  await win.click('.library__tab:has-text("Text")')
  await win.click('.preset-card:has-text("Title")')
  await win.fill('[data-testid="text-content"]', 'GAME SET')
  const titleId = await selected()
  const before = await clip(titleId)
  log('title added', before.text.color)

  // ---- TX-019 one-click style: look changes, content/position don't; one undo step.
  let h0 = await historyLen()
  await win.click('[data-testid="text-style-yellow-punch"]')
  let c = await clip(titleId)
  assert.equal(c.text.color, '#FFD43B', 'preset colour applied')
  assert.ok(c.text.stroke.enabled, 'preset outline applied')
  assert.equal(c.text.content, 'GAME SET', 'content kept')
  assert.deepEqual(c.visual.transform, before.visual.transform, 'position kept')
  assert.equal((await historyLen()) - h0, 1, 'one undo step')
  await undo()
  assert.equal((await clip(titleId)).text.color, before.text.color, 'undo restores the colour')
  log('style preset ok')

  // ---- TX-013 gradient fill: red on the left, blue on the right (export renderer + preview).
  await win.check('[data-testid="text-gradient"]')
  await win.locator('[data-testid="text-gradient-0"]').fill('#ff0000')
  await win.locator('[data-testid="text-gradient-1"]').fill('#0000ff')
  const RED = 'r > 170 && g < 80 && b < 80'
  const BLUE = 'b > 170 && r < 80 && g < 80'
  let k = await frameCounts(500000, { red: RED, blue: BLUE })
  log('gradient counts', JSON.stringify(k))
  assert.ok(k.red.left > 20 && k.red.left > k.red.right * 3, 'red on the left')
  assert.ok(k.blue.right > 20 && k.blue.right > k.blue.left * 3, 'blue on the right')
  await shot('a-gradient.png')
  await win.uncheck('[data-testid="text-gradient"]')

  // ---- TX-015 two outlines, TX-018 glow.
  await win.check('[data-testid="text-outline"]')
  await win.click('[data-testid="text-add-stroke"]')
  await win.locator('[data-testid="text-extra-stroke"] input[type="color"]').fill('#00ff00')
  k = await frameCounts(500000, { green: 'g > 180 && r < 90 && b < 90', black: 'r < 30 && g < 30 && b < 30' })
  assert.ok(k.green.total > 50, `outer green ring drawn (${k.green.total})`)
  c = await clip(titleId)
  assert.equal(c.text.extraStrokes.length, 1)
  await win.check('[data-testid="text-glow"]')
  await win.locator('[data-testid="text-glow-color"]').fill('#ff00ff')
  await dumpFrame('c-glow.png', 500000)
  log('glow', JSON.stringify((await clip(titleId)).text.glow))
  k = await frameCounts(500000, { magenta: 'r > 60 && b > 60 && g < 40 && Math.abs(r - b) < 60' })
  assert.ok(k.magenta.total > 100, `glow pixels around the text (${k.magenta.total})`)
  log('outlines + glow ok')

  // ---- TX-021 bubble grows with the text.
  await win.uncheck('[data-testid="text-glow"]')
  await win.selectOption('[data-testid="text-bubble"]', 'speech')
  const WHITE = 'r > 235 && g > 235 && b > 235'
  const w1 = (await frameCounts(500000, { white: WHITE })).white
  await win.fill('[data-testid="text-content"]', 'GAME SET AND MATCH')
  const w2 = (await frameCounts(500000, { white: WHITE })).white
  log('bubble width', w1.maxX - w1.minX, w2.maxX - w2.minX)
  assert.ok(w1.total > 500, 'bubble fill drawn')
  assert.ok(w2.maxX - w2.minX > w1.maxX - w1.minX + 20, 'bubble grows with the text')
  await shot('b-bubble.png')

  // ---- TP-012 save a style; apply it to another text (look changes, content does not).
  await win.fill('[data-testid="text-style-name"]', 'Comic mine')
  await win.click('[data-testid="text-style-save"]')
  await win.waitForSelector('[data-testid="my-text-style"]:has-text("Comic mine")')
  const stored = JSON.parse(fs.readFileSync(path.join(USER_DATA, 'text-styles.json'), 'utf8'))
  assert.equal(stored.styles.length, 1)
  assert.equal(stored.styles[0].style.bubble.kind, 'speech')
  assert.ok(!('content' in stored.styles[0].style), 'content not saved in a style')
  await setPlayhead(2_500_000)
  await win.click('[data-testid="text-preset-default"]')
  const otherId = await selected()
  assert.notEqual(otherId, titleId)
  await win.click('[data-testid="my-text-style"]:has-text("Comic mine")')
  c = await clip(otherId)
  assert.equal(c.text.bubble?.kind, 'speech', 'saved style applied')
  assert.equal(c.text.content, 'Default text', 'content kept')
  log('saved style ok')

  // ---- TX-005 font search + favourite (kept in local storage).
  await win.click('[data-testid="font-family"]')
  await win.waitForFunction(() => Number(document.querySelector('.font-picker__list')?.getAttribute('data-count') ?? 0) > 1, null, { timeout: 15000 })
  const allCount = Number(await win.locator('.font-picker__list').getAttribute('data-count'))
  const firstFont = await win.locator('[data-testid="font-option"]').nth(3).getAttribute('data-font')
  await win.fill('[data-testid="font-search"]', firstFont.slice(0, 4))
  const filtered = Number(await win.locator('.font-picker__list').getAttribute('data-count'))
  assert.ok(filtered >= 1 && filtered < allCount, `search narrows the list (${filtered}/${allCount})`)
  await win.locator(`[data-testid="font-option"][data-font="${firstFont}"] [data-testid="font-favorite"]`).first().click()
  await win.fill('[data-testid="font-search"]', '')
  await win.waitForSelector('.font-picker__header:has-text("Favourites")')
  const prefs = await P(() => JSON.parse(localStorage.getItem('creatorland.fontPrefs.v1')))
  assert.deepEqual(prefs.favorites, [firstFont], 'favourite stored')
  await win.locator(`[data-testid="font-option"][data-font="${firstFont}"]`).first().click()
  assert.equal((await clip(otherId)).text.fontFamily, firstFont, 'font picked')
  assert.equal((await P(() => JSON.parse(localStorage.getItem('creatorland.fontPrefs.v1')))).recent[0], firstFont, 'recent font stored')
  log('font picker ok')

  // ---- TX-026 per-letter animation: letters arrive over time (export renderer frames).
  // The second text sits in the top third (dark letters on its white bubble), away from the title.
  await P((id) => window.__clPreview.editor.getState().apply('move', (p) => { p.clips[id].visual.transform.y = 0.2; p.clips[id].text.fontSize = 0.14 }), otherId)
  await win.selectOption('[data-testid="anim-in"]', 'chars-wave')
  c = await clip(otherId)
  assert.equal(c.visual.animationIn.preset, 'chars-wave')
  const TOP = [0, 0.4]
  const DARK = 'r < 40 && g < 40 && b < 40'
  const WHITE_TOP = 'r > 235 && g > 235 && b > 235'
  const ink = async (t) => {
    const k = await frameCounts(t, { dark: DARK, white: WHITE_TOP }, TOP)
    return { dark: k.dark.total, white: k.white }
  }
  const e0 = await ink(c.start + 20000)
  const e1 = await ink(c.start + 1500000)
  log('chars-wave dark px', e0.dark, e1.dark)
  assert.ok(e1.dark > e0.dark + 60, 'letters wave in one after another')

  // ---- TX-027 keyframed letter spacing: the text gets wider over time.
  await setPlayhead(c.start)
  await win.click('.properties [data-kf-paths="text.letterSpacing"]')
  await setPlayhead(c.start + 2000000)
  const letters = win.locator('.properties .num-field:has-text("Letters") input').first()
  await letters.fill('60')
  await letters.press('Enter')
  c = await clip(otherId)
  assert.equal(c.keyframes['text.letterSpacing']?.length, 2, 'two letter-spacing keys')
  const wA = (await ink(c.start + 1000000)).white
  const wB = (await ink(c.start + 2000000)).white
  log('letter spacing bubble width', wA.maxX - wA.minX, wB.maxX - wB.minX)
  assert.ok(wB.maxX - wB.minX > wA.maxX - wA.minX + 5, 'letter spacing animates')
  log('text keyframes ok')

  // ---- TX-003 edit on the canvas: double-click the title, type, one undo step.
  await setPlayhead(500000)
  await P((id) => window.__clPreview.editor.getState().select([id]), titleId)
  const box = await win.locator(`.canvas-overlay__box[data-clip-id="${titleId}"]`).boundingBox()
  h0 = await historyLen()
  await win.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2)
  await win.waitForSelector('[data-testid="canvas-text-editor"]')
  await win.locator('[data-testid="canvas-text-editor"]').fill('ACE')
  await win.keyboard.press('End')
  await win.keyboard.type('!')
  assert.equal((await clip(titleId)).text.content, 'ACE!', 'typed on the canvas')
  await win.keyboard.press('Escape')
  await win.waitForSelector('[data-testid="canvas-text-editor"]', { state: 'detached' })
  assert.equal((await historyLen()) - h0, 1, 'canvas typing is one undo step')
  await undo()
  assert.equal((await clip(titleId)).text.content, 'GAME SET AND MATCH', 'undo restores the text')
  log('inline edit ok')

  // ---- TX-011 side handle changes the wrap width, not the scale.
  await P((id) => window.__clPreview.editor.getState().select([id]), titleId)
  const scaleBefore = (await clip(titleId)).visual.transform.scaleX
  const re = await win.locator('[data-handle="1,0"]').boundingBox()
  const lc = await win.locator('[data-handle="-1,0"]').boundingBox()
  await win.mouse.move(re.x + re.width / 2, re.y + re.height / 2)
  await win.mouse.down()
  await win.mouse.move((lc.x + re.x) / 2 + (re.x - lc.x) * 0.2, re.y + re.height / 2, { steps: 6 })
  await win.mouse.up()
  c = await clip(titleId)
  assert.ok(c.text.wrapWidth > 0, `wrap width set (${c.text.wrapWidth})`)
  assert.equal(c.visual.transform.scaleX, scaleBefore, 'glyph scale unchanged')
  const lay = await P(async (id) => {
    const f = await window.__clExport.renderFrame(500000, 0.5)
    return f.width
  }, titleId)
  assert.ok(lay > 0)
  log('wrap handle ok', c.text.wrapWidth.toFixed(3))

  // ---- TP-003 template search and categories.
  await win.fill('[data-testid="template-search"]', 'score')
  assert.ok(await win.locator('[data-testid="template-builtin-tennis-scoreboard"]').count(), 'search finds the scoreboard')
  const scoreNames = await win.locator('.template-card .template-card__name').allTextContents()
  assert.ok(scoreNames.length >= 1 && scoreNames.every((n) => /score/i.test(n)), `only matches shown: ${scoreNames}`)
  await win.fill('[data-testid="template-search"]', '')
  const allCards = await win.locator('.template-card').count()
  await win.click('[data-testid="template-cat-lower-third"]')
  const lowerNames = await win.locator('.template-card .template-card__name').allTextContents()
  assert.ok(lowerNames.includes('Lower third') && lowerNames.length < allCards && !lowerNames.some((n) => /score|subtitle/i.test(n)), `lower thirds only: ${lowerNames}`)
  await win.click('[data-testid="template-cat-all"]')
  log('template browser ok')

  // ---- TX-050 import VTT and LRC.
  const openFile = (p) => app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }) }, p)
  await openFile(F('song.lrc'))
  await win.click('button[aria-label="Import SRT"]')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.name?.startsWith('Line')).length === 3)
  await openFile(F('cues.vtt'))
  await win.click('button[aria-label="Import SRT"]')
  await win.waitForFunction(() => window.__clPreview.editor.getState().project.tracks.filter((t) => t.subtitles).length === 2)
  const subTrack = await P(() => window.__clPreview.editor.getState().project.tracks.find((t) => t.subtitles && t.name === 'cues'))
  await win.selectOption('select[aria-label="Subtitle track"]', subTrack.id)
  const cueIds = await P((tid) => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.trackId === tid).sort((a, b) => a.start - b.start).map((c) => c.id), subTrack.id)
  assert.equal(cueIds.length, 3, 'three VTT cues')
  assert.equal((await clip(cueIds[1])).text.content, 'What a rally', 'tags stripped')
  log('vtt + lrc import ok')

  // ---- TX-038 cue timing fields (clamped by the next cue).
  const end0 = win.locator('[data-testid="cue-end"]').first()
  await end0.fill('00:03.50')
  await end0.press('Enter')
  c = await clip(cueIds[0])
  assert.equal(c.start + c.duration, 2500000, 'end clamped to the next cue')
  await end0.fill('00:02.00')
  await end0.press('Enter')
  c = await clip(cueIds[0])
  assert.equal(c.start + c.duration, 2000000, 'end set from the list')
  const start2 = win.locator('[data-testid="cue-start"]').nth(2)
  await start2.fill('4.5')
  await start2.press('Enter')
  assert.equal((await clip(cueIds[2])).start, 4500000, 'start set from the list')
  log('cue timing ok')

  // ---- TX-055 moving one caption moves them all (one undo step); safe-area fit.
  await setPlayhead(1000000)
  await P((id) => window.__clPreview.editor.getState().select([id]), cueIds[0])
  const ys = async () => (await Promise.all(cueIds.map(clip))).map((x) => x.visual.transform.y)
  const y0 = await ys()
  const cb = await win.locator(`.canvas-overlay__box[data-clip-id="${cueIds[0]}"]`).boundingBox()
  h0 = await historyLen()
  await win.mouse.move(cb.x + cb.width / 2, cb.y + cb.height / 2)
  await win.mouse.down()
  await win.mouse.move(cb.x + cb.width / 2 + 3, cb.y + cb.height / 2 - 80, { steps: 6 })
  await win.mouse.up()
  const y1 = await ys()
  assert.ok(y1[0] < y0[0] - 0.05, 'dragged caption moved up')
  assert.ok(Math.abs(y1[1] - y1[0]) < 1e-9 && Math.abs(y1[2] - y1[0]) < 1e-9, `all captions moved together ${y1}`)
  assert.equal((await historyLen()) - h0, 1, 'one undo step')
  await undo()
  assert.deepEqual(await ys(), y0, 'undo puts every caption back')
  await win.selectOption('[data-testid="caption-safe-area"]', 'vertical-short')
  await win.waitForSelector('[data-testid="platform-safe-area"]')
  await win.click('[data-testid="caption-fit-safe"]')
  assert.ok((await ys()).every((y) => Math.abs(y - 0.76) < 1e-9), 'captions fitted into the safe area')
  await win.selectOption('[data-testid="caption-safe-area"]', 'none')
  log('linked positions + safe area ok')

  // ---- TX-044 keyword highlight: "rally" stays in the highlight colour.
  await win.fill('[data-testid="keyword-list"]', 'rally')
  await win.locator('[data-testid="keyword-color"]').fill('#00ff00')
  await win.click('[data-testid="keyword-highlight"]')
  c = await clip(cueIds[1])
  assert.ok(c.text.words.find((w) => w.text === 'rally').emphasis, 'rally marked')
  k = await frameCounts(3000000, { green: 'g > 180 && r < 90 && b < 90' })
  assert.ok(k.green.total > 30, `keyword drawn in the highlight colour (${k.green.total})`)
  log('keywords ok')

  // ---- TP-013 caption style save (look + word animation).
  await P((id) => window.__clPreview.editor.getState().select([id]), cueIds[1])
  await win.click('[data-testid="caption-style-pop-green"]')
  await win.fill('[data-testid="text-style-name"]', 'My green pop')
  await win.click('[data-testid="caption-style-save"]')
  await win.waitForSelector('[data-testid="my-text-style"]:has-text("My green pop")')
  const styles = JSON.parse(fs.readFileSync(path.join(USER_DATA, 'text-styles.json'), 'utf8')).styles
  const cap = styles.find((s) => s.name === 'My green pop')
  assert.equal(cap.kind, 'caption')
  assert.equal(cap.wordStyle.animation, 'pop')
  log('caption style saved')

  // ---- TX-052 export captions as VTT from the subtitle list.
  const saveTo = (p) => app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, p)
  await win.selectOption('[data-testid="caption-export-format"]', 'vtt')
  await saveTo(F('out.vtt'))
  await win.click('button[aria-label="Export SRT"]')
  const waitFile = async (f) => {
    for (let i = 0; i < 100 && !(fs.existsSync(f) && fs.statSync(f).size > 0); i++) await win.waitForTimeout(100)
    await win.waitForTimeout(100)
  }
  await waitFile(F('out.vtt'))
  const vtt = fs.readFileSync(F('out.vtt'), 'utf8')
  assert.ok(vtt.startsWith('WEBVTT\n\n00:00:00.500 --> 00:00:02.000\nFirst serve'), JSON.stringify(vtt.slice(0, 120)))

  // ---- Export dialog: MP4 + captions sidecar (.srt next to the video), whole timeline.
  await P(() => window.__clPreview.editor.getState().clearSelection())
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', 'export'))
  await win.waitForSelector('[data-testid="export-dialog"]')
  await win.check('[data-testid="export-captions"]')
  await saveTo(F('final.mp4'))
  await win.click('[data-testid="export-start"]')
  await waitFile(F('final.srt'))
  const srt = fs.readFileSync(F('final.srt'), 'utf8')
  assert.ok(/00:00:00,500 --> 00:00:02,000\nFirst serve/.test(srt), JSON.stringify(srt.slice(0, 300)))
  const t0 = Date.now()
  let job
  while (!(job = await P(async () => (await window.creatorland.export.list()).history.find((j) => j.name === 'final.mp4')))) {
    if (Date.now() - t0 > 240000) throw new Error('export timed out')
    await win.waitForTimeout(500)
  }
  assert.equal(job.state, 'done', job.error)
  assert.ok(fs.statSync(F('final.mp4')).size > 1000, 'video written')
  log('export with captions ok')

  const real = errors.filter((e) => !/Autofill|DevTools|net::ERR/.test(e))
  assert.deepEqual(real, [], 'no renderer errors')
  console.log('ALL PASSED')
  await app.close()
})().catch(async (e) => {
  console.error('FAIL', e)
  process.exit(1)
})
