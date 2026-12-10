/**
 * Speech-driven editing in the built app (Smart cut tab + subtitle tools):
 *  - Remove pauses: find the silences of a talking clip, preview the list,
 *    cut them in one undo step (video + separated audio), the command route,
 *    and the export has the new length with no long silence left.
 *  - Transcript: transcribe with the (fake, deterministic) recognizer, click a
 *    word to seek, shift-select words and press Delete: the video, its audio
 *    and the captions lose exactly that span; undo restores it.
 *  - Fillers: an "um" typed into a caption is found and removed in one step.
 *  - Caption tools: find & replace, Enter splits a caption at the cursor,
 *    merge with next, re-split to short captions, select all + delete.
 *  - Split by scene: a file of 4 concatenated shots splits into 4 clips at
 *    the shot changes (±1 frame).
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/speech.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync, spawnSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-speech-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
const log = (...a) => console.log('STEP', ...a)
const F = (n) => path.join(SP, n)
const tag = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709']
// 9 s talk: sound 0-2, 3.5-6, 7.5-9 s (two 1.5 s pauses).
run(['-f', 'lavfi', '-i', 'color=c=0x203040:s=320x180:r=30:d=9', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=9',
  '-filter_complex', "[1]volume='if(between(t,2,3.5)+between(t,6,7.5),0,0.6)':eval=frame[a]",
  '-map', '0:v', '-map', '[a]', '-vf', 'format=yuv420p', ...tag, '-c:v', 'libx264', '-c:a', 'aac', '-shortest', F('talk.mp4')])
// 4 shots of 1 s: red, test pattern, blue, gradient.
run(['-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=30:d=1', '-f', 'lavfi', '-i', 'testsrc=s=320x180:r=30:d=1', '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:r=30:d=1', '-f', 'lavfi', '-i', 'mandelbrot=s=320x180:r=30',
  '-filter_complex', '[3]trim=duration=1[m];[0][1][2][m]concat=n=4:v=1:a=0,format=yuv420p[v]', '-map', '[v]', ...tag, '-c:v', 'libx264', F('shots.mp4')])

/** Duration (s) and silences longer than 0.5 s of a media file. */
function inspect(file) {
  const r = spawnSync(ff, ['-hide_banner', '-nostats', '-i', file, '-af', 'silencedetect=n=-40dB:d=0.5', '-f', 'null', '-'], { encoding: 'utf8' })
  const d = /Duration: (\d+):(\d+):([\d.]+)/.exec(r.stderr)
  return { seconds: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : NaN, silences: (r.stderr.match(/silence_start/g) || []).length }
}

;(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', `--user-data-dir=${F('userData')}`, '.'],
    env: { ...process.env, CREATORLAND_CACHE: F('cache'), CREATORLAND_HOME: F('home'), CREATORLAND_MODELS: F('models'), CREATORLAND_AI_FAKE_ENGINES: '1' }
  })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  const P = (fn, arg) => win.evaluate(fn, arg)
  await P(() => localStorage.removeItem('creatorland.smartcut.v1'))
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [F('talk.mp4'), F('shots.mp4')])
  await win.click('text=Import')
  await win.waitForFunction(() => {
    const m = Object.values(window.__clPreview.editor.getState().project.media)
    return m.length === 2 && m.every((x) => x.duration > 0)
  }, null, { timeout: 30000 })
  await win.dblclick('.media-card:has-text("talk.mp4")')
  await win.waitForFunction(() => Object.keys(window.__clPreview.editor.getState().project.clips).length === 1)
  const all = () => P(() => Object.values(window.__clPreview.editor.getState().project.clips).sort((a, b) => a.start - b.start || a.trackId.localeCompare(b.trackId)))
  const ofType = async (t) => (await all()).filter((c) => c.type === t)
  const total = (cs) => cs.reduce((s, c) => s + c.duration, 0)
  const undo = async () => {
    await P(() => document.activeElement && document.activeElement.blur && document.activeElement.blur())
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', 'undo'))
  }
  const select = (ids) => P((ids) => window.__clPreview.editor.getState().select(ids), ids)
  const talkId = (await ofType('video'))[0].id
  // Separate the audio so the cut has to keep two tracks in step.
  await P((id) => window.__clPreview.editor.getState().apply('sep', (p) => {
    const v = p.clips[id]
    const a = { ...JSON.parse(JSON.stringify(v)), id: 'clp_sepaudio', type: 'audio', trackId: p.tracks.find((t) => t.kind === 'audio').id, linkedClipId: v.id }
    delete a.visual; delete a.audioDetached; delete a.freezeFrame
    p.clips[a.id] = a
    v.audioDetached = true
  }), talkId)
  await select([talkId])

  // ---- Remove pauses.
  await win.click('.library__tab:has-text("Smart cut")')
  await win.click('[data-testid="silence-analyze"]')
  await win.waitForSelector('[data-testid="silence-summary"]', { timeout: 30000 })
  const count = Number(await win.getAttribute('[data-testid="silence-summary"]', 'data-count'))
  const planned = Number(await win.getAttribute('[data-testid="silence-summary"]', 'data-total'))
  log('pauses', count, planned)
  assert.equal(count, 2, 'two pauses found')
  assert.ok(Math.abs(planned - (3e6 - 4 * 120_000)) < 80_000, `about 3 s minus padding planned (${planned})`)
  assert.equal(await win.locator('[data-testid="silence-list"] li').count(), 2)
  await win.screenshot({ path: F('01-silences.png') })
  await win.click('[data-testid="silence-apply"]')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'video').length === 3)
  let vids = await ofType('video')
  let auds = await ofType('audio')
  assert.ok(Math.abs(total(vids) - (9e6 - planned)) < 2000, 'video lost the pauses')
  assert.equal(auds.length, 3, 'separated audio cut too')
  assert.deepEqual(auds.map((a) => [a.start, a.duration, a.sourceIn]), vids.map((v) => [v.start, v.duration, v.sourceIn]), 'audio pieces line up with the video pieces')
  auds.forEach((a, i) => assert.equal(a.linkedClipId, vids[i].id, 'each audio piece stays linked'))
  for (let i = 1; i < vids.length; i++) assert.equal(vids[i].start, vids[i - 1].start + vids[i - 1].duration, 'no gaps left')

  // Export: shorter by the pauses, and no silence over 0.5 s left in the sound.
  const waitJob = async (prefix) => {
    for (let i = 0; ; i++) {
      const h = await P(async (n) => (await window.creatorland.export.list()).history.find((j) => j.name.startsWith(n)), prefix)
      if (h) return assert.equal(h.state, 'done', h.error)
      if (i > 1200) throw new Error(`${prefix} export timed out`)
      await win.waitForTimeout(250)
    }
  }
  const out = F('nopauses.mp4')
  await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, out)
  const end = total(vids)
  let r = await P(async (end) => {
    const p = window.__clExport.project()
    const outPath = await window.creatorland.export.chooseOutput('nopauses', 'mp4')
    return window.creatorland.export.start(p, { ...window.__clExport.defaults(0, end), outputPath: outPath })
  }, end)
  assert.ok(r.ok, r.error)
  await waitJob('nopauses')
  const info = inspect(out)
  log('export', JSON.stringify(info), 'expected', end / 1e6)
  assert.ok(Math.abs(info.seconds - end / 1e6) < 0.1, 'export has the cut length')
  assert.equal(info.silences, 0, 'no long pause left in the exported sound')

  // One undo restores the clip; the command (menu) route does the same cut.
  await undo()
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'video').length === 1)
  assert.equal((await ofType('video'))[0].duration, 9e6)
  await select([talkId])
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', 'removeSilences'))
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'video').length === 3)
  await undo()
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'video').length === 1)
  log('remove silences ok')

  // ---- Transcript: transcribe with the fake recognizer.
  await win.click('.library__tab:has-text("AI")')
  await win.click('[data-testid="ai-model-whisper-base"] button:has-text("Download")')
  await win.waitForSelector('[data-testid="ai-model-whisper-base"][data-installed="true"]', { timeout: 20000 })
  await win.click('.library__tab:has-text("Smart cut")')
  await select([talkId])
  await win.click('[data-testid="transcript-transcribe"]')
  await win.waitForFunction(() => document.querySelectorAll('[data-testid="transcript-word"]').length === 9, null, { timeout: 30000 }).catch(async (e) => {
    await win.screenshot({ path: F('fail-transcript.png') })
    log('words', await P(() => [...document.querySelectorAll('[data-testid="transcript-word"]')].map((x) => x.textContent).join(' ')), JSON.stringify((await ofType('text')).map((c) => c.text.content)), await P(() => document.body.innerText.slice(0, 3000)))
    throw e
  })
  const words = await P(() => [...document.querySelectorAll('[data-testid="transcript-word"]')].map((e) => ({ text: e.textContent, key: e.dataset.key, start: Number(e.dataset.start) })))
  assert.deepEqual(words.map((w) => w.text), ['Test', 'caption', '1.', 'Test', 'caption', '2.', 'Test', 'caption', '3.'])
  // Click seeks.
  await win.click(`[data-key="${words[4].key}"]`)
  assert.equal(await P(() => window.__clPreview.editor.getState().playhead), words[4].start, 'clicking a word seeks to it')
  // Shift-click extends; Delete cuts "caption 2." (two thirds of 3.5-6 s).
  await win.click(`[data-key="${words[5].key}"]`, { modifiers: ['Shift'] })
  assert.equal(await win.locator('.sc-word.is-chosen').count(), 2)
  await win.screenshot({ path: F('02-transcript.png') })
  await win.keyboard.press('Delete')
  await win.waitForFunction(() => document.querySelectorAll('[data-testid="transcript-word"]').length === 7)
  vids = await ofType('video')
  auds = await ofType('audio')
  const cut = 9e6 - total(vids)
  log('transcript cut', cut)
  assert.ok(Math.abs(cut - (6e6 - 3.5e6) * 2 / 3) < 70_000, `the two words' span was cut (${cut})`)
  assert.equal(total(auds), total(vids), 'audio cut the same')
  let caps = await ofType('text')
  assert.deepEqual(caps.map((c) => c.text.content), ['Test caption 1.', 'Test', 'Test caption 3.'], 'captions lost the deleted words')
  // The third caption still lines up with the moment it is said (sound resumes at 7.5 s source).
  const c3 = caps[2]
  const v3 = vids.find((v) => v.start <= c3.start && c3.start < v.start + v.duration)
  assert.ok(Math.abs(v3.sourceIn + (c3.start - v3.start) - 7.5e6) < 70_000, 'caption 3 stays in sync with its words')
  await undo()
  await win.waitForFunction(() => document.querySelectorAll('[data-testid="transcript-word"]').length === 9)
  assert.equal(total(await ofType('video')), 9e6, 'undo restores the video')
  log('transcript delete ok')

  // ---- Fillers: put an "um" into caption 1 through the subtitle list, then remove it.
  await win.click('.library__tab:has-text("Text")')
  const cue = win.locator('[data-testid="cue-text"]').first()
  await cue.fill('Test um caption 1.')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'text' && c.text.content === 'Test um caption 1.'))
  await P(() => document.activeElement.blur())
  const um = (await ofType('text'))[0]
  const umWord = um.text.words[1]
  await win.click('.library__tab:has-text("Smart cut")')
  await select([talkId])
  await win.click('[data-testid="transcript-find-fillers"]')
  await win.waitForSelector('[data-testid="transcript-filler-count"][data-count="1"]')
  await win.click('[data-testid="transcript-remove-fillers"]')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'text' && c.text.content === 'Test caption 1.'))
  const removed = 9e6 - total(await ofType('video'))
  assert.equal(removed, umWord.end - umWord.start, 'exactly the filler span was cut')
  await undo()
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'text' && c.text.content === 'Test um caption 1.'))
  assert.equal(total(await ofType('video')), 9e6)
  log('filler removal ok')

  // ---- Caption tools.
  await win.click('.library__tab:has-text("Text")')
  await win.fill('[data-testid="caption-find-input"]', 'caption')
  await win.waitForSelector('[data-testid="caption-find-count"][data-count="3"]')
  await win.fill('[data-testid="caption-replace-input"]', 'line')
  await win.click('[data-testid="caption-replace-all"]')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'text').every((c) => !c.text.content.includes('caption')))
  caps = await ofType('text')
  assert.deepEqual(caps.map((c) => c.text.content), ['Test um line 1.', 'Test line 2.', 'Test line 3.'])
  assert.equal(caps[1].text.words[1].text, 'line')
  await undo()
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.text?.content.includes('caption')).length === 3)
  // Enter at the cursor (before "caption" of caption 2) splits it.
  const cue2 = win.locator('[data-testid="cue-text"]').nth(1)
  await cue2.focus()
  await P(() => { const t = document.querySelectorAll('[data-testid="cue-text"]')[1]; t.setSelectionRange(5, 5) })
  await win.keyboard.press('Enter')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'text').length === 4)
  caps = await ofType('text')
  assert.deepEqual(caps.map((c) => c.text.content), ['Test um caption 1.', 'Test', 'caption 2.', 'Test caption 3.'])
  assert.equal(caps[2].start, caps[1].start + caps[1].duration)
  // Merge back with the merge button on "Test".
  await P(() => document.activeElement.blur())
  await win.locator('[data-testid="cue-merge-next"]').nth(1).click()
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'text').length === 3)
  caps = await ofType('text')
  assert.equal(caps[1].text.content, 'Test caption 2.')
  assert.equal(caps[1].text.words.length, 3)
  // Re-split to short captions (at most 3 words; word times kept).
  const beforeWords = caps.flatMap((c) => c.text.words.map((w) => [w.text, c.start + w.start]))
  await win.selectOption('[data-testid="caption-resplit-length"]', 'short')
  await win.fill('[data-testid="caption-resplit"] input', '8')
  await win.click('[data-testid="caption-resplit-run"]')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'text').length > 3)
  caps = await ofType('text')
  assert.ok(caps.every((c) => c.text.content.split(' ').length <= 3), 'short captions')
  assert.deepEqual(caps.flatMap((c) => c.text.words.map((w) => [w.text, c.start + w.start])), beforeWords, 'every word keeps its time')
  // Select all + delete selected.
  await win.click('[data-testid="caption-select-all"]')
  assert.equal((await P(() => window.__clPreview.editor.getState().selection.clipIds)).length, caps.length)
  await win.click('[data-testid="caption-delete-selected"]')
  await win.waitForFunction(() => !Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'text'))
  await undo()
  await win.waitForFunction((n) => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'text').length === n, caps.length)
  log('caption tools ok')

  // ---- Split by scene.
  await win.click('.library__tab:has-text("Media")')
  await win.dblclick('.media-card:has-text("shots.mp4")')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'video').length === 2)
  const shots = (await ofType('video')).find((c) => c.id !== talkId)
  await select([shots.id])
  await win.click('.library__tab:has-text("Smart cut")')
  await win.click('[data-testid="scene-detect"]')
  await win.waitForSelector('[data-testid="scene-summary"]', { timeout: 30000 })
  assert.equal(await win.getAttribute('[data-testid="scene-summary"]', 'data-count'), '3')
  await win.click('[data-testid="scene-apply"]')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'video').length === 5)
  const pieces = (await ofType('video')).filter((c) => c.mediaId === shots.mediaId)
  log('scene pieces', JSON.stringify(pieces.map((c) => [c.start, c.sourceIn, c.duration])))
  pieces.forEach((c, i) => assert.ok(Math.abs(c.sourceIn - i * 1e6) <= 34_000, `shot ${i} starts at its first frame`))
  assert.equal(total(pieces), shots.duration, 'nothing lost')
  await undo()
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).filter((c) => c.type === 'video').length === 2)
  log('split by scene ok')

  const relevant = errors.filter((x) => !/Autofill|DevTools/.test(x))
  assert.deepEqual(relevant, [], 'no renderer errors')
  console.log('SPEECH E2E PASSED', SP)
  await app.close()
})().catch(async (e) => {
  console.error(e)
  process.exit(1)
})
