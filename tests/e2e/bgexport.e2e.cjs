/**
 * Export in the background while editing (EX-018) in the built app.
 *
 *  - Pressing Export in the dialog goes straight back to the editor; the
 *    toolbar chip shows the running export's progress and opens the queue.
 *  - While the export runs, the editor stays usable: the player keeps drawing
 *    (frame rate logged next to the idle one), playback moves, scrubbing shows
 *    the right frame, edits and undo work.
 *  - The file is made from the project as it was when Export was pressed: the
 *    edits made meanwhile stay in the editor and out of the file.
 *  - A notification is recorded when the export ends.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/bgexport.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const path = require('path')
const assert = require('assert')
const { execFileSync } = require('child_process')
const ff = require('ffmpeg-static')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-bgexport-e2e-'))
const F = (n) => path.join(SP, n)
const log = (...a) => console.log('STEP', ...a)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const W = 1280
const H = 720
// Grey frames with the frame number in the red channel of the left half (2 per frame), blue right half.
execFileSync(ff, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=gray:s=${W}x${H}:r=30:d=20,format=rgb24,geq=r='if(lt(X\\,${W / 2})\\,mod(N*2\\,256)\\,0)':g='40':b='if(lt(X\\,${W / 2})\\,0\\,200)'`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '12', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', F('clip.mp4')])
const OUT = F('out.mp4')

;(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.'],
    env: { ...process.env, CREATORLAND_CACHE: F('cache'), CREATORLAND_HOME: F('home') }
  })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  const first = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await first.getAttribute('data-testid')) === 'home-new-project') await first.click()
  await win.waitForSelector('.toolbar')
  const P = (fn, arg) => win.evaluate(fn, arg)
  const send = (cmd) => app.evaluate(({ BrowserWindow }, cmd) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', cmd), cmd)
  try {
    // Frame-by-frame export (the slow path), so the export lasts long enough to edit during it.
    await P(() => localStorage.setItem('creatorland.export.directOff', '1'))
    await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [F('clip.mp4')])
    await win.click('text=Import')
    await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.media).some((m) => m.duration > 0), null, { timeout: 30000 })
    await P(([w, h]) => window.__clPreview.editor.getState().apply('size', (p) => { p.settings.width = w; p.settings.height = h; p.settings.fps = 30 }), [W, H])
    await win.dblclick('.media-card:has-text("clip.mp4")')
    await win.waitForFunction(() => Object.keys(window.__clPreview.editor.getState().project.clips).length === 1)
    const clipId = await P(() => Object.keys(window.__clPreview.editor.getState().project.clips)[0])
    await P(() => window.__clPreview.editor.getState().setPlayhead(0))
    await sleep(1000)

    /** Animation frames the editor window draws in `ms` (it is the main thread's health). */
    const rafRate = () => P(async () => {
      let n = 0
      const t0 = performance.now()
      await new Promise((done) => {
        const f = () => (performance.now() - t0 < 1000 ? (n++, requestAnimationFrame(f)) : done())
        requestAnimationFrame(f)
      })
      return n
    })
    const idleRate = await rafRate()

    // ---- 1. Export through the dialog: it goes back to the editor at once.
    await send('export')
    await win.waitForSelector('[data-testid="export-dialog"]')
    await win.fill('[data-testid="export-name"]', 'out')
    await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, OUT)
    await win.click('[data-testid="export-start"]')
    await win.waitForSelector('[data-testid="export-dialog"]', { state: 'detached', timeout: 30000 })
    await win.waitForSelector('[data-testid="export-chip"]', { timeout: 15000 })
    const running = () => P(async () => (await window.creatorland.export.list()).jobs.find((j) => j.name === 'out.mp4') ?? null)
    for (let i = 0; i < 300; i++) {
      const j = await running()
      if (j && j.framesDone >= 3) break
      await sleep(100)
    }
    assert.ok(await running(), 'the export is still running while we edit')
    log('dialog closed, chip:', (await win.textContent('[data-testid="export-chip"]')).trim())

    // ---- 2. The editor stays usable during the export.
    const busyRate = await rafRate()
    log(`editor redraws per second: idle ${idleRate}, during export ${busyRate}`)
    assert.ok(busyRate >= Math.min(10, idleRate * 0.4), `editor keeps drawing during the export (${busyRate}/s vs ${idleRate}/s idle)`)
    // Scrub to 6 s: the player shows frame 180 (red = 180*2 mod 256 = 104).
    await P(() => window.__clPreview.editor.getState().setPlayhead(6_000_000))
    let red = -1
    for (let i = 0; i < 100; i++) {
      await sleep(100)
      const shown = await P(() => window.__clPreview.shownTime())
      if (shown !== 6_000_000) continue
      const cv = await P(() => {
        const el = document.querySelector('[data-testid="preview-canvas"]')
        const g = el.getContext('2d')
        return Array.from(g.getImageData(Math.round(el.width * 0.25), Math.round(el.height / 2), 1, 1).data)
      })
      red = cv[0]
      if (Math.abs(red - 104) <= 6) break
    }
    assert.ok(Math.abs(red - 104) <= 6, `scrubbing during the export shows the right frame (red ${red})`)
    // Edit: trim the clip to 3 s and make it transparent; then undo once and redo.
    const depth0 = await P(() => window.__clPreview.editor.getState().history.past.length)
    await P((id) => window.__clPreview.editor.getState().apply('Trim', (p) => { p.clips[id].duration = 3_000_000 }), clipId)
    await P((id) => window.__clPreview.editor.getState().apply('Opacity', (p) => { p.clips[id].visual.opacity = 0 }), clipId)
    await P(() => window.__clPreview.editor.getState().undo())
    await P(() => window.__clPreview.editor.getState().redo())
    const after = await P((id) => { const s = window.__clPreview.editor.getState(); return { depth: s.history.past.length, dur: s.project.clips[id].duration, op: s.project.clips[id].visual.opacity } }, clipId)
    assert.deepEqual(after, { depth: depth0 + 2, dur: 3_000_000, op: 0 }, 'edits and undo/redo work during the export')
    assert.ok(await running(), 'the edits were made while the export ran')
    // Playback moves.
    await win.click('[data-testid="preview-canvas"]').catch(() => undefined)
    await send('playPause')
    await sleep(1500)
    await send('playPause')
    await sleep(200)
    const playedTo = await P(() => window.__clPreview.editor.getState().playhead / 1e6)
    assert.ok(playedTo > 0.5, `playback runs during the export (reached ${playedTo} s)`)
    log('played, scrubbed and edited during the export')

    // ---- 3. The file is the project as it was when Export was pressed.
    let job = null
    for (let i = 0; i < 1200 && !job; i++) {
      job = await P(async () => (await window.creatorland.export.list()).history.find((j) => j.name === 'out.mp4') ?? null)
      if (!job) await sleep(250)
    }
    assert.ok(job, 'export finished')
    assert.equal(job.state, 'done', job.error)
    const dur = Number(execFileSync(require('@ffprobe-installer/ffprobe').path, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', OUT]).toString())
    assert.ok(Math.abs(dur - 20) < 0.1, `full 20 s exported, not the 3 s trim made meanwhile (${dur})`)
    const px = execFileSync(ff, ['-v', 'error', '-ss', '10', '-i', OUT, '-frames:v', '1', '-vf', `crop=2:2:${W / 4}:${H / 2}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'])
    assert.ok(Math.abs(px[0] - ((300 * 2) % 256)) <= 8 && px[1] > 20, `the exported frame at 10 s is the clip, fully opaque (${[...px]})`)
    const notices = await app.evaluate(() => globalThis.__clExportNotices || [])
    assert.ok(notices.some((n) => n.state === 'done' && /out\.mp4/.test(n.body + n.title)), `finished notification: ${JSON.stringify(notices)}`)
    await win.waitForSelector('[data-testid="export-chip"]', { state: 'detached', timeout: 10000 })
    log('export of the snapshot ok', `${((job.finishedAt - job.startedAt) / 1000).toFixed(1)} s`)
    assert.deepEqual(errors, [])
    console.log('bgexport e2e: OK')
  } finally {
    await P(() => localStorage.removeItem('creatorland.export.directOff')).catch(() => undefined)
    await app.close()
  }
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
