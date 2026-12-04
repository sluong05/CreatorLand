/**
 * End-to-end test: files dropped from Finder onto the editor, click-to-seek on
 * the timeline, and the fullscreen preview button, in the real Electron app.
 * Usage: npm run build && node tests/e2e/dropseek.e2e.cjs  (Linux CI: under xvfb-run)
 *
 * A Finder drop is simulated with real file-backed File objects (from a file
 * input filled by Playwright), so webUtils.getPathForFile resolves real paths
 * exactly as it does for an OS drag.
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-drop-'))
const ff = require('ffmpeg-static')
execFileSync(ff, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30:duration=4', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-shortest', '-pix_fmt', 'yuv420p', path.join(SP, 'clip.mp4')])
execFileSync(ff, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=orange:size=400x300', '-frames:v', '1', path.join(SP, 'photo.png')])
execFileSync(ff, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=3', path.join(SP, 'tone.wav')])
const F = (n) => path.join(SP, n)
const log = (...a) => console.log('STEP', ...a)
const US = 1_000_000

;(async () => {
  const app = await _electron.launch({
    env: { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: path.join(SP, 'home') },
    executablePath: require('electron'),
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '.']
  })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => {
    if (m.type() === 'error') errors.push('console: ' + m.text())
  })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 960))
  await win.waitForSelector('[data-testid="home-new-project"]')
  await win.click('[data-testid="home-new-project"]')
  await win.waitForSelector('.timeline')
  await win.waitForFunction(() => !!window.__clPreview)

  const state = () =>
    win.evaluate(() => {
      const s = window.__clPreview.editor.getState()
      const p = s.project
      return {
        media: Object.values(p.media).map((m) => m.name).sort(),
        tracks: p.tracks.map((t) => ({ id: t.id, kind: t.kind })),
        clips: Object.values(p.clips)
          .map((c) => ({ id: c.id, name: c.name, type: c.type, start: c.start, duration: c.duration, track: p.tracks.findIndex((t) => t.id === c.trackId) }))
          .sort((a, b) => a.start - b.start || a.track - b.track),
        playhead: s.playhead,
        selected: s.selection.clipIds,
        fps: p.settings.fps
      }
    })
  const setPlayhead = (t) => win.evaluate((t) => window.__clPreview.editor.getState().setPlayhead(t), t)
  /** Simulate a Finder drop of real files at (x, y). */
  const dropFiles = async (paths, x, y) => {
    await win.evaluate(() => {
      const i = document.createElement('input')
      i.type = 'file'
      i.multiple = true
      i.id = 'e2e-drop-files'
      i.style.display = 'none'
      document.body.appendChild(i)
    })
    await win.setInputFiles('#e2e-drop-files', paths)
    await win.evaluate(
      ({ x, y }) => {
        const input = document.getElementById('e2e-drop-files')
        const dt = new DataTransfer()
        for (const f of input.files) dt.items.add(f)
        input.remove()
        const el = document.elementFromPoint(x, y)
        for (const type of ['dragenter', 'dragover', 'drop']) el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: x, clientY: y }))
      },
      { x, y }
    )
  }
  const waitClips = (n) => win.waitForFunction((n) => Object.keys(window.__clPreview.editor.getState().project.clips).length === n, n, { timeout: 20000 })
  const waitMedia = (n) => win.waitForFunction((n) => Object.keys(window.__clPreview.editor.getState().project.media).length === n, n, { timeout: 20000 })
  const center = async (sel) => {
    const b = await win.locator(sel).boundingBox()
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
  }

  // ---------- 1. Drop a video onto the preview: imported AND on the timeline at the playhead ----------
  let pv = await center('[data-testid="preview-canvas"]')
  await dropFiles([F('clip.mp4')], pv.x, pv.y)
  await waitClips(1)
  let s = await state()
  assert.deepEqual(s.media, ['clip.mp4'], 'imported into the library')
  assert.equal(s.clips[0].type, 'video')
  assert.equal(s.clips[0].start, 0, 'placed at the playhead (0)')
  assert.deepEqual(s.selected, [s.clips[0].id], 'new clip selected')
  assert.equal(s.tracks.filter((t) => t.kind === 'video').length, 1, 'went on the existing main video track')
  log('drop video on preview ok')

  // ---------- 2. Drop a photo at 2s: the main track is busy there, so a new track on top ----------
  await setPlayhead(2 * US)
  await dropFiles([F('photo.png')], pv.x, pv.y)
  await waitClips(2)
  s = await state()
  const photo = s.clips.find((c) => c.type === 'image')
  assert.ok(photo, 'photo clip added')
  assert.equal(photo.start, 2 * US, 'photo at the playhead')
  assert.equal(photo.track, 0, 'photo on the top track (visible over the video)')
  assert.equal(s.tracks.filter((t) => t.kind === 'video').length, 2, 'a new video track was added')
  log('drop photo on preview -> new top track ok')

  // ---------- 3. Drop on the media library: import only ----------
  const lib = await center('.library-media')
  await dropFiles([F('tone.wav')], lib.x, lib.y)
  await waitMedia(3)
  await win.waitForTimeout(300)
  s = await state()
  assert.equal(s.clips.length, 2, 'library drop does not add clips')
  log('library drop = import only ok')

  // ---------- 4. Audio dropped onto the properties panel area goes to an audio track ----------
  await setPlayhead(0)
  const props = await center('.properties, [aria-label="Properties"]')
  await dropFiles([F('tone.wav')], props.x, props.y)
  await waitClips(3)
  s = await state()
  assert.equal(s.media.length, 3, 'already-imported file is not imported twice')
  const tone = s.clips.find((c) => c.type === 'audio')
  assert.ok(tone && s.tracks[tone.track].kind === 'audio', 'audio on an audio track')
  assert.equal(tone.start, 0)
  log('audio drop ok')

  // ---------- 5. Two files dropped on the timeline: placed back to back at the drop point/track ----------
  await win.evaluate(() => window.__clPreview.editor.getState().setZoom(40))
  const mainLane = win.locator('.lane').nth(1) // tracks: [Video 2 (photo), Video 1 (clip), Audio]
  const lb = await mainLane.boundingBox()
  const scrollBox = await win.locator('.timeline__scroll').boundingBox()
  const laneX0 = (await win.locator('.timeline__lanes').boundingBox()).x
  const dropX = laneX0 + 6 * 40 // 6s at 40 px/s
  await dropFiles([F('clip.mp4'), F('photo.png')], dropX, lb.y + lb.height / 2)
  await waitClips(5)
  s = await state()
  assert.equal(s.media.length, 3, 'no duplicate media for re-dropped files')
  const placed = s.clips.filter((c) => c.start >= 5 * US)
  assert.equal(placed.length, 2, 'both dropped files placed')
  const frame = Math.round(US / s.fps)
  assert.ok(Math.abs(placed[0].start - 6 * US) <= frame, `first at the drop time (${placed[0].start})`)
  assert.equal(placed[1].start, placed[0].start + placed[0].duration, 'second right after the first')
  assert.ok(placed.every((c) => c.track === 1), 'on the track they were dropped on')
  assert.equal(s.selected.length, 2, 'both selected')
  assert.ok(scrollBox, 'timeline visible')
  log('multi-file timeline drop ok')

  // ---------- 6. Click-to-seek: empty lane space ----------
  const snap = (us) => Math.round((Math.round((us * s.fps) / US) * US) / s.fps)
  const audioLane = await win.locator('.lane').nth(2).boundingBox()
  await win.mouse.click(laneX0 + 4.5 * 40, audioLane.y + audioLane.height / 2) // after the 3s tone: empty
  s = await state()
  assert.ok(Math.abs(s.playhead - 4.5 * US) <= frame, `seek on empty lane (${s.playhead})`)
  assert.equal(s.playhead, snap(s.playhead), 'frame-snapped')
  assert.equal(s.selected.length, 0, 'empty click still deselects')
  assert.match(await win.locator('.transport__current').textContent(), /00:00:04/, 'transport shows the new time')
  log('seek on empty lane ok')

  // ---------- 7. Click-to-seek on a clip: selects it AND seeks; the preview follows ----------
  const before = await win.locator('[data-testid="preview-canvas"]').evaluate((c) => c.toDataURL())
  const vid = await win.locator('.lane').nth(1).locator('.clip--video').first().boundingBox()
  await win.mouse.click(vid.x + 0.5 * 40, vid.y + vid.height / 2) // ~0.5s into the first clip
  s = await state()
  const firstVideo = s.clips.find((c) => c.type === 'video' && c.start === 0)
  assert.deepEqual(s.selected, [firstVideo.id], 'clicked clip selected')
  assert.ok(Math.abs(s.playhead - 0.5 * US) <= 2 * frame, `seek on clip (${s.playhead})`)
  await win.waitForFunction((b) => document.querySelector('[data-testid="preview-canvas"]').toDataURL() !== b, before, { timeout: 10000 })
  log('seek on clip + preview update ok')

  // ---------- 8. Dragging a clip moves it and does NOT seek ----------
  const ph = s.playhead
  const start0 = s.clips.find((c) => c.id === placed[1].id).start
  const pb = await win.locator(`[data-clip-id="${placed[1].id}"]`).boundingBox()
  await win.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2)
  await win.mouse.down()
  await win.mouse.move(pb.x + pb.width / 2 + 80, pb.y + pb.height / 2, { steps: 6 })
  await win.mouse.up()
  s = await state()
  assert.ok(s.clips.find((c) => c.id === placed[1].id).start > start0 + US, 'clip moved right')
  assert.equal(s.playhead, ph, 'drag did not move the playhead')
  log('drag still moves without seeking ok')

  // ---------- 9. Box-select on empty space still works (and does not seek) ----------
  await win.mouse.move(laneX0 + 30 * 40, audioLane.y + audioLane.height / 2)
  await win.mouse.down()
  await win.mouse.move(laneX0 + 5 * 40, lb.y + 4, { steps: 8 })
  assert.equal(await win.locator('.marquee').count(), 1, 'marquee shown')
  await win.mouse.up()
  s = await state()
  assert.equal(s.selected.length, 2, 'marquee selected the two clips after 5s on the main track')
  assert.equal(s.playhead, ph, 'box select did not seek')
  log('box select ok')

  // ---------- 10. Ruler click seeks (frame-snapped) ----------
  const ruler = await win.locator('.timeline__ruler').boundingBox()
  await win.mouse.click(laneX0 + 2.25 * 40, ruler.y + ruler.height / 2)
  s = await state()
  assert.ok(Math.abs(s.playhead - 2.25 * US) <= frame && s.playhead === snap(s.playhead), `ruler seek (${s.playhead})`)
  log('ruler seek ok')

  // ---------- 11. Fullscreen preview button ----------
  await win.click('button[aria-label="Fullscreen preview"]')
  await win.waitForFunction(() => document.fullscreenElement?.classList.contains('preview__stage'), null, { timeout: 5000 })
  // The canvas grows to the fullscreen stage.
  await win.waitForFunction(() => document.querySelector('[data-testid="preview-canvas"]').getBoundingClientRect().height > 600, null, { timeout: 5000 })
  // (Esc exits on a real keyboard; Playwright's synthetic keys don't reach the browser's fullscreen handler.)
  await win.evaluate(() => document.exitFullscreen())
  await win.waitForFunction(() => !document.fullscreenElement, null, { timeout: 5000 })
  log('fullscreen preview ok')

  const bad = errors.filter((e) => !/Autofill|DevTools/.test(e))
  assert.deepEqual(bad, [], 'no renderer errors')
  await win.screenshot({ path: path.join(SP, 'dropseek.png') })
  await app.close()
  console.log('DROPSEEK E2E OK', SP)
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
