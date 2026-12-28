/**
 * E2E reliability run: build a LONG 4K project from start to finish in the
 * real app, survive a hard crash halfway through building it, save, quit,
 * reopen, and export the whole thing at 3840×2160, then check the file.
 *
 *  1. New project, 4K UHD (3840×2160, 30 fps); import three 4K sources and a
 *     music track through the Import dialog.
 *  2. Build the timeline cut by cut (double-click in the Media panel, then trim),
 *     with titles and cross-dissolves.
 *  3. Halfway: wait for the crash-recovery snapshot, SIGKILL the app, relaunch,
 *     Recover from the dashboard, and check nothing was lost. Keep building.
 *     Then crash only the editor's renderer process: the window reloads by
 *     itself and offers the same recovery.
 *  4. Save, quit normally, relaunch, open the project from the dashboard and
 *     check it is identical. No recovery leftovers.
 *  5. Export the full timeline at 4K (H.264 + AAC) through the export API and
 *     verify: 3840×2160, frame count = duration × 30, audio as long as the
 *     video, and every cut shows the right source (each source has its own
 *     colour band). The editor window answers while the export runs, and no
 *     renderer crashes.
 *
 * Length: CL_LONG_SECONDS (default 180 s of timeline = 5400 4K frames).
 * Usage: npm run build && xvfb-run -a node tests/e2e/long4k.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')

const SECONDS = Number(process.env.CL_LONG_SECONDS || 180)
const CUT = 5 // seconds per cut
const CUTS = Math.round(SECONDS / CUT)
const W = 3840
const H = 2160
const FPS = 30
const SRC_SECONDS = 20

const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-long4k-'))
const HOME = path.join(SP, 'home')
const PROJECTS = path.join(HOME, 'Projects')
const MEDIA = path.join(SP, 'footage')
const OUT = path.join(SP, 'out')
fs.mkdirSync(MEDIA)
fs.mkdirSync(OUT)
const ff = require('ffmpeg-static')
const fp = require('@ffprobe-installer/ffprobe').path
const log = (...a) => console.log('STEP', ...a, `(${((Date.now() - T0) / 1000).toFixed(0)}s)`)
const T0 = Date.now()

// Three 4K sources: a busy moving pattern with a solid colour band across the top 240 px
// that says which source a frame came from.
const SOURCES = [
  { file: 'courtA_4k.mp4', band: [230, 30, 30] },
  { file: 'courtB_4k.mp4', band: [30, 200, 40] },
  { file: 'courtC_4k.mp4', band: [40, 60, 230] }
]
const hex = (c) => c.map((v) => v.toString(16).padStart(2, '0')).join('')
for (const s of SOURCES) {
  execFileSync(ff, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=size=${W}x${H}:rate=${FPS}:duration=${SRC_SECONDS}`,
    '-vf', `drawbox=x=0:y=0:w=iw:h=240:color=0x${hex(s.band)}:t=fill`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-pix_fmt', 'yuv420p', '-g', '30', path.join(MEDIA, s.file)])
}
execFileSync(ff, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${SECONDS + 5}`, '-c:a', 'aac', '-b:a', '128k', path.join(MEDIA, 'music.m4a')])
const MEDIA_FILES = [...SOURCES.map((s) => path.join(MEDIA, s.file)), path.join(MEDIA, 'music.m4a')]

const env = { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: HOME }
const ARGS = ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.']
const send = (app, cmd) => app.evaluate(({ BrowserWindow }, cmd) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', cmd), cmd)
const mockOpen = (app, files) => app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, files)
const projectFiles = () => (fs.existsSync(PROJECTS) ? fs.readdirSync(PROJECTS).filter((f) => f.endsWith('.cland')) : [])

async function launch() {
  const app = await _electron.launch({ executablePath: require('electron'), args: ARGS, env })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error' && !/ERR_|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()) })
  win.on('crash', () => errors.push('renderer crashed'))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 960))
  await win.waitForSelector('.home')
  return { app, win, errors }
}

const ed = (win, fn, arg) => win.evaluate(fn, arg)
/** Shape of the timeline that must survive crashes and reopening (runs in the editor window). */
function timelineShape() {
  const p = window.__clPreview.editor.getState().project
  const clips = Object.values(p.clips).sort((a, b) => a.trackId.localeCompare(b.trackId) || a.start - b.start)
  return {
    w: p.settings.width,
    h: p.settings.height,
    fps: p.settings.fps,
    clips: clips.map((c) => [c.type, c.start, c.duration, c.sourceIn ?? null, c.mediaId ? p.media[c.mediaId].name : c.type === 'text' ? c.text?.content ?? c.name : null]),
    transitions: Object.values(p.transitions).length
  }
}
const fingerprint = (win) => win.evaluate(timelineShape)
/** Run JS in the editor window through the main process (works after Playwright lost the page to a renderer crash). */
const evalIn = (app, js) => app.evaluate(({ BrowserWindow }, js) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(js), js)

/** Append cut `i` at the end of the main track: double-click the source in the Media panel, then trim it. */
async function addCut(win, i) {
  const src = SOURCES[i % SOURCES.length]
  const end = await ed(win, () => {
    const s = window.__clPreview.editor.getState()
    const main = s.project.tracks.find((t) => t.kind === 'video')
    return Object.values(s.project.clips).filter((c) => c.trackId === main.id).reduce((m, c) => Math.max(m, c.start + c.duration), 0)
  })
  await ed(win, (t) => window.__clPreview.editor.getState().setPlayhead(t), end)
  await win.dblclick(`.media-card:has-text("${src.file}")`)
  const sourceIn = ((i * 3) % (SRC_SECONDS - CUT - 1)) * 1e6
  const r = await ed(win, ([end, sourceIn, dur, file]) => {
    const s = window.__clPreview.editor.getState()
    const main = s.project.tracks.find((t) => t.kind === 'video')
    const c = Object.values(s.project.clips).find((c) => c.type === 'video' && c.start === end && s.project.media[c.mediaId].name === file)
    if (!c) return 'clip not added'
    // The app puts a double-clicked clip on the first free track (maybe above a title); keep the cuts on the main track.
    const res = s.apply('trim cut', (p) => {
      p.clips[c.id].sourceIn = sourceIn
      p.clips[c.id].duration = dur
      p.clips[c.id].trackId = main.id
    })
    return res.ok ? c.id : res.error
  }, [end, sourceIn, CUT * 1e6, src.file])
  assert.ok(r.startsWith('clp') || r.length > 6, `cut ${i}: ${r}`)
  return r
}

async function addTitle(win, at, text) {
  await ed(win, (t) => window.__clPreview.editor.getState().setPlayhead(t), at)
  const before = await ed(win, () => Object.keys(window.__clPreview.editor.getState().project.clips))
  await win.click('.library__tab:has-text("Text")')
  await win.click('.preset-card:has-text("Title")')
  await ed(win, ([before, at, text]) => {
    const s = window.__clPreview.editor.getState()
    const id = Object.keys(s.project.clips).find((k) => !before.includes(k))
    s.apply('title', (p) => {
      const c = p.clips[id]
      c.start = at
      c.duration = 3e6
      if (c.text) c.text.content = text
    })
  }, [before, at, text])
  await win.click('.library__tab:has-text("Media")')
}

async function addDissolve(win, cutIndex) {
  const ok = await ed(win, (k) => {
    const s = window.__clPreview.editor.getState()
    const main = s.project.tracks.find((t) => t.kind === 'video')
    const clips = Object.values(s.project.clips).filter((c) => c.trackId === main.id).sort((a, b) => a.start - b.start)
    const [a, b] = [clips[k - 1], clips[k]]
    if (!a || !b || a.start + a.duration !== b.start) return false
    return s.apply('dissolve', (p) => {
      const id = `trn_long${k}`
      p.transitions[id] = { id, type: 'cross-dissolve', trackId: main.id, fromClipId: a.id, toClipId: b.id, duration: 500000 }
    }).ok
  }, cutIndex)
  assert.ok(ok, `dissolve at cut ${cutIndex}`)
}

function probe(file) {
  return JSON.parse(execFileSync(fp, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', '-count_packets', file]).toString())
}
/** Mean RGB of the band area (top 200 px, away from titles) of the frame at `t` s, decoded at 1/8 size. */
function bandColour(file, t) {
  const w = W / 8
  const raw = execFileSync(ff, ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `scale=${w}:${H / 8}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
  const sum = [0, 0, 0]
  let n = 0
  for (let y = 4; y < 24; y++)
    for (let x = 8; x < w - 8; x++) {
      const i = (y * w + x) * 3
      for (let c = 0; c < 3; c++) sum[c] += raw[i + c]
      n++
    }
  return sum.map((v) => Math.round(v / n))
}
const closest = (rgb) => SOURCES.map((s, i) => [i, s.band.reduce((d, v, c) => d + Math.abs(v - rgb[c]), 0)]).sort((a, b) => a[1] - b[1])[0]

;(async () => {
  log(`building a ${SECONDS}s 4K timeline (${CUTS} cuts)`)
  let { app, win, errors } = await launch()

  // ---- 1. New 4K project, import.
  await win.click('[data-testid="home-new-project"]')
  await win.waitForSelector('.toolbar')
  await ed(win, ([w, h, fps]) => window.__clPreview.editor.getState().apply('4K', (p) => { p.settings.width = w; p.settings.height = h; p.settings.fps = fps; p.settings.aspectPreset = '16:9'; p.settings.matchFirstClip = undefined }), [W, H, FPS])
  await mockOpen(app, MEDIA_FILES)
  await win.click('text=Import')
  for (const f of MEDIA_FILES) await win.waitForSelector(`.media-card:has-text("${path.basename(f)}")`, { timeout: 60000 })
  await win.dblclick('.project-name')
  await win.fill('.project-name-input', 'Long 4K Match')
  await win.press('.project-name-input', 'Enter')
  log('4K project + imports ready')

  // ---- 2. First half of the cuts, a title every 30 s, a dissolve every 6 cuts.
  const half = Math.floor(CUTS / 2)
  for (let i = 0; i < half; i++) {
    await addCut(win, i)
    if (i > 0 && i % 6 === 0) await addDissolve(win, i)
  }
  for (let t = 0; t < half * CUT; t += 30) await addTitle(win, (t + 1) * 1e6, `Set ${t / 30 + 1}`)
  const beforeCrash = await fingerprint(win)
  assert.equal(beforeCrash.w, W)
  log('first half built', beforeCrash.clips.length, 'clips')

  // ---- 3. Hard crash with unsaved work, recover it.
  // The snapshot is written within 5 s of the last edit (crash recovery interval).
  const autosaveDir = path.join(SP, 'State', 'Autosave')
  const snap = () => (fs.existsSync(autosaveDir) ? fs.readdirSync(autosaveDir).filter((f) => /^prj.*\.json$/.test(f) && !f.endsWith('.prev.json')) : [])
  const tSnap = Date.now()
  for (;;) {
    const s = snap()
    if (s.length) {
      const j = JSON.parse(fs.readFileSync(path.join(autosaveDir, s[0]), 'utf8'))
      if (Object.keys(j.project.clips).length === beforeCrash.clips.length) break
    }
    assert.ok(Date.now() - tSnap < 15000, 'recovery snapshot with every clip written within 15 s')
    await win.waitForTimeout(250)
  }
  app.process().kill('SIGKILL')
  log('killed the app with unsaved work')
  ;({ app, win, errors } = await launch())
  await win.waitForSelector('.home__recovery', { timeout: 15000 })
  assert.ok((await win.locator('.home__recovery').textContent()).includes('Long 4K Match'))
  await win.click('.home__recovery button:has-text("Recover")')
  await win.waitForSelector('.clip--video')
  assert.deepEqual(await fingerprint(win), beforeCrash, 'recovered project is exactly what was on screen before the crash')
  log('recovered after crash')

  // ---- Second half (adding to the recovered project).
  for (let i = half; i < CUTS; i++) {
    await addCut(win, i)
    if (i % 6 === 0) await addDissolve(win, i)
  }
  for (let t = Math.ceil((half * CUT) / 30) * 30; t < SECONDS; t += 30) await addTitle(win, (t + 1) * 1e6, `Set ${t / 30 + 1}`)
  await ed(win, () => window.__clPreview.editor.getState().setPlayhead(0))
  await win.dblclick('.media-card:has-text("music.m4a")')
  await ed(win, (dur) => {
    const s = window.__clPreview.editor.getState()
    const c = Object.values(s.project.clips).find((c) => c.type === 'audio')
    s.apply('fit music', (p) => { p.clips[c.id].start = 0; p.clips[c.id].duration = dur })
  }, SECONDS * 1e6)
  const built = await fingerprint(win)
  const timelineEnd = await ed(win, () => Object.values(window.__clPreview.editor.getState().project.clips).reduce((m, c) => Math.max(m, c.start + c.duration), 0))
  assert.equal(timelineEnd, SECONDS * 1e6, 'timeline length')
  assert.equal(built.clips.filter((c) => c[0] === 'video').length, CUTS)
  log('timeline built', built.clips.length, 'clips,', built.transitions, 'dissolves')

  // ---- The editor's renderer process dies (e.g. out of memory): the window reloads
  // by itself and the dashboard offers the work from the last snapshot.
  const tSnap2 = Date.now()
  for (;;) {
    const s = snap()
    if (s.length && Object.keys(JSON.parse(fs.readFileSync(path.join(autosaveDir, s[0]), 'utf8')).project.clips).length === built.clips.length) break
    assert.ok(Date.now() - tSnap2 < 15000, 'snapshot of the finished timeline written within 15 s')
    await win.waitForTimeout(250)
  }
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer())
  // Playwright's page dies with the renderer; wait until the window shows the dashboard again.
  const tCrash = Date.now()
  for (;;) {
    const reloaded = await app.evaluate(({ BrowserWindow }) => {
      const wc = BrowserWindow.getAllWindows()[0].webContents
      return !wc.isCrashed() && !wc.isLoading() && wc.executeJavaScript('!!document.querySelector(".home__recovery")')
    }).catch(() => false)
    if (reloaded) break
    assert.ok(Date.now() - tCrash < 20000, 'window reloaded after the renderer crash')
    await new Promise((r) => setTimeout(r, 250))
  }
  // Playwright can't drive a page that crashed once, so the rest of this session goes through the main process.
  await evalIn(app, 'document.querySelector(".home__recovery button.btn--primary").click()')
  for (let i = 0; !(await evalIn(app, '!!document.querySelector(".clip--video")')); i++) {
    assert.ok(i < 80, 'recovered project opened')
    await new Promise((r) => setTimeout(r, 250))
  }
  assert.deepEqual(await evalIn(app, `(${timelineShape})()`), built, 'recovered after the renderer crash')
  errors.splice(0, errors.length, ...errors.filter((e) => e !== 'renderer crashed'))
  log('renderer crash: window reloaded and work recovered')

  // ---- 4. Save, quit normally, reopen from the dashboard.
  await send(app, 'save')
  for (let i = 0; await evalIn(app, '!!document.querySelector(".project-name__dirty")'); i++) {
    assert.ok(i < 120, 'saved')
    await new Promise((r) => setTimeout(r, 250))
  }
  assert.deepEqual(projectFiles(), ['Long 4K Match.cland'])
  await app.close()
  assert.deepEqual(snap(), [], 'no recovery snapshot left after saving and quitting')
  ;({ app, win, errors } = await launch())
  assert.equal(await win.locator('.home__recovery').count(), 0, 'no recovery offered after a clean quit')
  await win.dblclick('.project-card:has-text("Long 4K Match")')
  await win.waitForSelector('.clip--video')
  assert.deepEqual(await fingerprint(win), built, 'reopened project is identical')
  log('saved, quit, reopened')

  // ---- 5. Export the whole timeline at 4K.
  const outFile = path.join(OUT, 'Long 4K Match.mp4')
  await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, outFile)
  const started = await ed(win, async (end) => {
    const p = window.__clExport.project()
    const s = { ...window.__clExport.defaults(0, end) }
    const outPath = await window.creatorland.export.chooseOutput('Long 4K Match', s.format)
    return window.creatorland.export.start(p, { ...s, width: 3840, height: 2160, fps: 30, outputPath: outPath })
  }, SECONDS * 1e6)
  assert.ok(started?.ok !== false, `export started: ${JSON.stringify(started)}`)
  const tExport = Date.now()
  let worstLag = 0
  let job
  for (;;) {
    const t = Date.now()
    const st = await ed(win, async () => {
      const { jobs, history } = await window.creatorland.export.list()
      return { active: jobs[0], done: history.find((j) => j.name === 'Long 4K Match.mp4') }
    })
    worstLag = Math.max(worstLag, Date.now() - t)
    if (st.done) { job = st.done; break }
    if (Date.now() - tExport > 40 * 60_000) throw new Error(`export timed out: ${JSON.stringify(st.active)}`)
    await win.waitForTimeout(2000)
  }
  const exportSecs = (Date.now() - tExport) / 1000
  assert.equal(job.state, 'done', `export: ${job.error}`)
  log(`export done in ${exportSecs.toFixed(0)}s (${((SECONDS * FPS) / exportSecs).toFixed(1)} fps)`, job.summary || '', `editor answered within ${worstLag} ms while exporting`)
  assert.ok(worstLag < 5000, `editor window stayed responsive during the export (worst ${worstLag} ms)`)

  const pr = probe(outFile)
  const v = pr.streams.find((s) => s.codec_type === 'video')
  const a = pr.streams.find((s) => s.codec_type === 'audio')
  assert.equal(v.width, W)
  assert.equal(v.height, H)
  assert.equal(v.r_frame_rate, '30/1')
  assert.equal(Number(v.nb_read_packets), SECONDS * FPS, `${SECONDS} s at 30 fps = ${SECONDS * FPS} frames`)
  assert.ok(a, 'audio stream')
  assert.ok(Math.abs(Number(a.duration) - SECONDS) < 0.1, `audio as long as the video (${a.duration})`)
  assert.ok(Math.abs(Number(pr.format.duration) - SECONDS) < 0.1, `file duration ${pr.format.duration}`)

  // Every cut shows its source: sample the middle of each cut (away from dissolves).
  const wrong = []
  for (let i = 0; i < CUTS; i++) {
    const rgb = bandColour(outFile, i * CUT + CUT / 2)
    const [src, dist] = closest(rgb)
    if (src !== i % SOURCES.length || dist > 60) wrong.push(`cut ${i}: ${rgb} (source ${src}, distance ${dist})`)
  }
  assert.deepEqual(wrong, [], 'every cut in the export shows the right source: ' + wrong.join('; '))
  log('export verified', `${(fs.statSync(outFile).size / 1e6).toFixed(0)} MB`)

  const metrics = await app.evaluate(({ app }) => app.getAppMetrics().map((m) => ({ type: m.type, mb: Math.round(m.memory.workingSetSize / 1024) })))
  log('memory (MB):', metrics.map((m) => `${m.type} ${m.mb}`).join(', '))
  assert.deepEqual(errors, [], 'no renderer errors or crashes')
  await app.close()
  if (!process.env.CL_KEEP) fs.rmSync(OUT, { recursive: true, force: true })
  fs.rmSync(MEDIA, { recursive: true, force: true })
  log('ALL PASSED')
})().catch((e) => { console.error('FAIL', e.stack || e.message); process.exit(1) })
