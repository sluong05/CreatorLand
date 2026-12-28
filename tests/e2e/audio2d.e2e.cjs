/**
 * End-to-end test of the batch 2D audio features: beat marks on clips and
 * manual beats (add with B, remove by click), snapping a dragged clip to a
 * beat, fitting music to the video on bar lines, the non-destructive voice
 * changer, live audio effects (keyed low-pass, reverb), audio scrubbing,
 * track height, the waveform following ducking, the export loudness target,
 * M4A / FLAC audio export, extracting audio from a library video, and the
 * timeline record button with latency compensation. Results are measured on
 * the offline mix (the export mixer) and on exported files decoded with FFmpeg.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/audio2d.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync, spawnSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-audio2d-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
// 120 BPM "music": a kick on every beat (0.5 s), a louder one on each bar, over a quiet pad.
run(['-f', 'lavfi', '-i', "aevalsrc='(0.25+0.45*eq(mod(floor(t/0.5),4),0))*sin(2*PI*70*t)*exp(-mod(t,0.5)*25)+0.04*sin(2*PI*330*t)':s=48000:d=40", '-ac', '2', path.join(SP, 'music.wav')])
run(['-f', 'lavfi', '-i', 'sine=frequency=1000:sample_rate=48000:duration=6', path.join(SP, 'tone.wav')])
run(['-f', 'lavfi', '-i', "aevalsrc='0.2*sin(2*PI*4000*t)+0.2*sin(2*PI*500*t)':s=48000:d=4", '-ac', '2', path.join(SP, 'mix4k.wav')])
run(['-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30:duration=10', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=10', '-vf', 'format=yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-b:a', '192k', '-shortest', path.join(SP, 'clip.mp4')])
const log = (...a) => console.log('STEP', ...a)
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: got ${a}, expected ${b} ±${tol}`)
const S = (s) => Math.round(s * 1e6)

/** Goertzel level (dB of a full-scale sine) of `hz` in mono samples. */
function toneDb(d, rate, hz) {
  const n = d.length
  const w = (2 * Math.PI * hz) / rate
  const coeff = 2 * Math.cos(w)
  let s1 = 0
  let s2 = 0
  for (let i = 0; i < n; i++) {
    const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1))
    const s0 = d[i] * win + coeff * s1 - s2
    s2 = s1
    s1 = s0
  }
  const amp = (2 * Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - coeff * s1 * s2))) / (n * 0.5)
  return 20 * Math.log10(Math.max(amp, 1e-10))
}
const decode = (file) => {
  const pcm = execFileSync(ff, ['-v', 'error', '-i', file, '-f', 'f32le', '-ac', '2', '-ar', '48000', 'pipe:1'], { maxBuffer: 1 << 28 })
  return new Float32Array(pcm.buffer, pcm.byteOffset, pcm.length / 4)
}
const left = (f, a, b) => {
  const out = new Float32Array(Math.round((b - a) * 48000))
  for (let i = 0; i < out.length; i++) out[i] = f[(Math.round(a * 48000) + i) * 2]
  return out
}
const loudness = (file) => {
  const r = spawnSync(ff, ['-hide_banner', '-nostdin', '-i', file, '-af', 'loudnorm=print_format=json', '-f', 'null', '-'])
  const t = r.stderr.toString()
  const j = JSON.parse(t.slice(t.lastIndexOf('{'), t.lastIndexOf('}') + 1))
  return { lufs: Number(j.input_i), tp: Number(j.input_tp) }
}
const streamInfo = (file) => spawnSync(ff, ['-hide_banner', '-i', file]).stderr.toString()

;(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '.'],
    env: { ...process.env, XDG_CONFIG_HOME: path.join(SP, 'config'), CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: path.join(SP, 'home') }
  })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  if (process.env.AUDIO2D_DEBUG) {
    app.on('window', (p) => { p.on('console', (m) => console.log('[worker]', m.type(), m.text())); p.on('pageerror', (e) => console.log('[worker] pageerror', e.message)) })
    app.process().stderr.on('data', (d) => process.stdout.write('[main] ' + d))
  }
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  const names = ['music.wav', 'tone.wav', 'mix4k.wav', 'clip.mp4']
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, names.map((f) => path.join(SP, f)))
  await win.click('text=Import')
  await win.waitForSelector(`.media-card >> nth=${names.length - 1}`)
  log('imported', names.length, 'files')

  const P = (fn, arg) => win.evaluate(fn, arg)
  const state = () => P(() => { const s = window.__clPreview.editor.getState(); return JSON.parse(JSON.stringify({ project: s.project, playhead: s.playhead, selection: s.selection })) })
  const apply = (label, fnSrc, arg) => P(([label, src, arg]) => {
    // eslint-disable-next-line no-new-func
    const fn = new Function('p', 'arg', src)
    const r = window.__clPreview.editor.getState().apply(label, (p) => fn(p, arg))
    if (!r.ok) throw new Error(r.error)
    return r.value ?? null
  }, [label, fnSrc, arg])
  const reset = () => apply('reset', 'for (const id of Object.keys(p.clips)) delete p.clips[id]; for (const id of Object.keys(p.transitions)) delete p.transitions[id]')
  const blur = () => P(() => document.activeElement && document.activeElement.blur && document.activeElement.blur())
  const setPlayhead = (t) => P((t) => window.__clPreview.editor.getState().setPlayhead(t), t)
  const add = async (name, t = 0) => {
    await setPlayhead(S(t))
    await win.dblclick(`.media-card:has-text("${name}")`)
    const s = await state()
    const clip = Object.values(s.project.clips).find((c) => c.start === S(t) && s.project.media[c.mediaId].name === name)
    assert.ok(clip, `clip for ${name} added`)
    await P((id) => window.__clPreview.editor.getState().select([id]), clip.id)
    return clip.id
  }
  const mixRms = (a, b) => P(([a, b]) => window.__clPreview.mixRms(a, b), [S(a), S(b)])
  const mixTone = (a, b, hz) => P(([a, b, hz]) => window.__clAudio2.mixToneDb(a, b, hz), [S(a), S(b), hz])
  const exportAudio = async (name, a, b, extra = {}) => {
    const out = path.join(SP, 'out')
    fs.mkdirSync(out, { recursive: true })
    const format = extra.format ?? 'wav'
    const file = path.join(out, `${name}.${format}`)
    await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, file)
    const started = await P(async ([a, b, name, extra]) => {
      const s = { ...window.__clExport.defaults(a, b), format: 'wav', audioCodec: 'pcm', ...extra }
      const outputPath = await window.creatorland.export.chooseOutput(name, s.format)
      return window.creatorland.export.start(window.__clExport.project(), { ...s, outputPath })
    }, [S(a), S(b), name, extra])
    assert.ok(started.ok, `export started: ${started.error}`)
    for (const t0 = Date.now(); ; ) {
      const done = await P(async (n) => (await window.creatorland.export.list()).history.find((j) => j.name === n), `${name}.${format}`)
      if (done) { assert.equal(done.state, 'done', `export: ${done.error}`); return { file, job: done } }
      if (Date.now() - t0 > 150000) throw new Error('export timed out: ' + JSON.stringify(await P(async () => (await window.creatorland.export.list()).jobs.map((j) => [j.name, j.state, j.progress, j.error, j.notes]))))
      await win.waitForTimeout(250)
    }
  }
  await P(() => window.__clPreview.editor.getState().setZoom(100))
  const ONLY = process.env.AUDIO2D_FROM ? Number(process.env.AUDIO2D_FROM) : 0

  let s
  if (ONLY < 5) {
  // ---- 1. Beat marks on the music clip (AU-036 / TL-045), aligned after trimming the start.
  const musicId = await add('music.wav')
  // Beats are found automatically once music is on the timeline (Settings › Find beats in music).
  await win.waitForFunction((id) => { const p = window.__clPreview.editor.getState().project; return !!p.media[p.clips[id].mediaId].beats }, musicId, { timeout: 60000 })
  s = await state()
  const media = s.project.media[s.project.clips[musicId].mediaId]
  assert.ok(media.beats.beats.length > 40, `beats detected (${media.beats.beats.length}, ${media.beats.bpm} BPM)`)
  near(media.beats.bpm, 120, 3, 'tempo')
  await win.waitForSelector(`.clip[data-clip-id="${musicId}"] [data-testid="clip-beats"] .clip-beat`)
  const marksOk = async () => {
    const st = await state()
    const c = st.project.clips[musicId]
    const box = await win.locator(`.clip[data-clip-id="${musicId}"]`).boundingBox()
    const marks = await win.$$eval(`.clip[data-clip-id="${musicId}"] .clip-beat`, (els) => els.map((e) => ({ t: Number(e.dataset.beatT), src: Number(e.dataset.beatSrc), x: e.getBoundingClientRect().left + e.getBoundingClientRect().width / 2 })))
    assert.ok(marks.length > 5, 'beat marks drawn')
    for (const m of marks.slice(0, 8)) {
      assert.equal(m.t, c.start + (m.src - c.sourceIn), 'mark time follows trim')
      near(m.x, box.x + ((m.t - c.start) / 1e6) * 100, 3, 'mark x position (clip border included)')
    }
    return marks
  }
  await marksOk()
  await apply('Trim start', 'const c = p.clips[arg]; c.start += 730000; c.sourceIn += 730000; c.duration -= 730000', musicId)
  const marks = await marksOk()
  assert.ok(marks.some((m) => m.x > 0), 'marks after trim')
  log('beat marks drawn and follow the trim')

  // ---- 2. Manual beats (AU-037): B adds at the playhead (also while playing), click removes, undo works.
  s = await state()
  const beatsT = marks.map((m) => m.t)
  const manualT = beatsT[6] + 250_000 // halfway between two detected beats
  await setPlayhead(manualT)
  await blur()
  await win.keyboard.press('Shift+B')
  s = await state()
  assert.deepEqual(s.project.media[media.id].beatEdits.added.length, 1, 'beat added with B')
  await win.waitForSelector(`.clip[data-clip-id="${musicId}"] .clip-beat--manual`)
  const manual = await win.$eval(`.clip[data-clip-id="${musicId}"] .clip-beat--manual`, (e) => Number(e.dataset.beatT))
  near(manual, manualT, 1000, 'manual beat at the playhead')
  await P(() => window.__clPreview.editor.getState().undo())
  s = await state()
  assert.equal(s.project.media[media.id].beatEdits?.added.length ?? 0, 0, 'undo removes the beat')
  await P(() => window.__clPreview.editor.getState().redo())
  // While playing: B adds a beat close to the playhead.
  await setPlayhead(S(10))
  await blur()
  await win.keyboard.press('Space')
  await win.waitForTimeout(600)
  await win.keyboard.press('Shift+B')
  const playheadAtTap = (await state()).playhead
  await win.keyboard.press('Space')
  s = await state()
  assert.equal(s.project.media[media.id].beatEdits.added.length, 2, 'beat added while playing')
  const tapSrc = s.project.media[media.id].beatEdits.added.find((x) => x > S(9))
  const mc = s.project.clips[musicId]
  near(mc.start + tapSrc - mc.sourceIn, playheadAtTap, 120_000, 'beat tapped while playing lands at the playhead')
  // Remove a detected beat by clicking its mark on the selected clip.
  await P((id) => window.__clPreview.editor.getState().select([id]), musicId)
  const target = await win.$(`.clip[data-clip-id="${musicId}"] .clip-beat:not(.clip-beat--manual) >> nth=3`)
  const targetT = Number(await target.getAttribute('data-beat-t'))
  const tb = await target.boundingBox()
  await win.mouse.click(tb.x + tb.width / 2, tb.y + tb.height / 2)
  s = await state()
  assert.equal(s.project.media[media.id].beatEdits.removed.length, 1, 'click removes a detected beat')
  assert.ok(!(await win.$(`.clip[data-clip-id="${musicId}"] .clip-beat[data-beat-t="${targetT}"]`)), 'its mark is gone')
  log('manual beats: B adds (also while playing), click removes, undo/redo')

  // ---- 3. Snap to beats while dragging (AU-039): a video clip dropped near the manual beat starts exactly on it.
  const vidAt = Math.ceil(manualT / 1e6) + 2
  const vidId = await add('clip.mp4', vidAt)
  await setPlayhead(0) // keep the playhead snap point out of the way
  await P(() => window.__clPreview.editor.getState().setSnapping(true))
  await win.locator(`.clip[data-clip-id="${vidId}"]`).scrollIntoViewIfNeeded()
  const vb = await win.locator(`.clip[data-clip-id="${vidId}"]`).boundingBox()
  const dx = ((manualT - S(vidAt)) / 1e6) * 100 + 4 // 4 px past the beat, inside the snap distance
  await win.mouse.move(vb.x + 40, vb.y + vb.height / 2)
  await win.mouse.down()
  await win.mouse.move(vb.x + 40 + dx / 2, vb.y + vb.height / 2, { steps: 4 })
  await win.mouse.move(vb.x + 40 + dx, vb.y + vb.height / 2, { steps: 4 })
  await win.mouse.up()
  s = await state()
  assert.equal(s.project.clips[vidId].start, manualT, `clip snapped onto the beat (${s.project.clips[vidId].start} vs ${manualT})`)
  log('dragged clip snaps exactly onto a beat')

  // ---- 4. Fit music to the video (AU-052): ends with the video, cuts on downbeats, crossfaded, no click.
  await apply('Video at 0', 'const c = p.clips[arg]; c.start = 0', vidId)
  await apply('Music at 0', 'const c = p.clips[arg]; c.start = 0; c.sourceIn = 0; c.duration = 40000000; delete p.media[c.mediaId].beatEdits', musicId)
  await apply('Video 25 s', 'const v = p.clips[arg]; const m = p.media[v.mediaId]; v.duration = Math.min(v.duration, m.duration)', vidId)
  s = await state()
  const vEnd = s.project.clips[vidId].start + s.project.clips[vidId].duration
  await P((id) => window.__clPreview.editor.getState().select([id]), musicId)
  await win.click('[data-testid="fit-music"]')
  s = await state()
  const parts = Object.values(s.project.clips).filter((c) => c.trackId === s.project.clips[musicId].trackId).sort((a, b) => a.start - b.start)
  assert.ok(parts.length >= 2, `music split into parts (${parts.length})`)
  assert.equal(parts[parts.length - 1].start + parts[parts.length - 1].duration, vEnd, 'music ends with the video')
  const downs = media.beats.downbeats.map((i) => media.beats.beats[i])
  for (const pc of parts.slice(1)) assert.ok(downs.some((d) => Math.abs(d - pc.sourceIn) < 1000), `part starts on a downbeat (${pc.sourceIn})`)
  assert.ok(downs.some((d) => Math.abs(d - (parts[0].sourceIn + parts[0].duration)) < 1000), 'first part ends on a downbeat')
  assert.equal(Object.values(s.project.transitions).filter((t) => t.trackId === parts[0].trackId).length, parts.length - 1, 'crossfade at every cut')
  // No click at the cut: RMS of 20 ms around the cut is no louder than around an untouched downbeat.
  const cut = parts[1].start
  const atCut = (await mixRms(cut / 1e6 - 0.01, cut / 1e6 + 0.01))[0]
  // Reference: a downbeat in the middle of the longest part (timeline time).
  const longest = [...parts].sort((x, y) => y.duration - x.duration)[0]
  const refSrc = downs.find((d) => d > longest.sourceIn + S(1) && d < longest.sourceIn + longest.duration - S(1))
  assert.ok(refSrc != null, 'an untouched downbeat')
  const refT = longest.start + (refSrc - longest.sourceIn)
  const ref = (await mixRms(refT / 1e6 - 0.01, refT / 1e6 + 0.01))[0]
  assert.ok(atCut < ref * 1.6 + 0.01, `no RMS spike at the cut (${atCut.toFixed(3)} vs ${ref.toFixed(3)})`)
  await P(() => window.__clPreview.editor.getState().undo())
  s = await state()
  assert.equal(Object.values(s.project.clips).filter((c) => c.trackId === parts[0].trackId).length, 1, 'one undo step restores the clip')
  log(`fit to video: ${parts.length} parts on downbeats, ends at ${vEnd / 1e6}s, no click`)

  }

  // ---- 5. Voice changer (AU-023 / AU-024): live, switchable, None restores without undo; export matches.
  await reset()
  const toneId = await add('tone.wav')
  await win.waitForSelector('[data-testid="voice-effect-select"]')
  const before = await mixTone(1, 2, 1000)
  await win.selectOption('[data-testid="voice-effect-select"]', 'chipmunk')
  s = await state()
  assert.equal(s.project.clips[toneId].audio.voiceEffect.preset, 'chipmunk')
  const up = 1000 * Math.pow(2, 7 / 12)
  const chip = await mixTone(1, 2, up)
  const chipOrig = await mixTone(1, 2, 1000)
  assert.ok(chip[0] > chipOrig[0] + 20, `chipmunk moves the tone up 7 semitones (${chip[0].toFixed(1)} dB at ${up.toFixed(0)} Hz vs ${chipOrig[0].toFixed(1)} at 1 kHz)`)
  await win.selectOption('[data-testid="voice-effect-select"]', 'lower')
  const low = await mixTone(1, 2, 1000 * Math.pow(2, -4 / 12))
  assert.ok(low[0] > -30, `switching presets re-renders (lower: ${low[0].toFixed(1)} dB)`)
  // Intensity 50 %: original and effect both heard.
  await apply('Voice intensity', 'p.clips[arg].audio.voiceEffect = { ...p.clips[arg].audio.voiceEffect, preset: "chipmunk", intensity: 0.5 }', toneId)
  const half = await mixTone(1, 2, 1000)
  assert.ok(half[0] > chipOrig[0] + 10 && half[0] < before[0] - 3, `intensity 50 % mixes the dry voice back in (${half[0].toFixed(1)} dB)`)
  const ex = decode((await exportAudio('voice', 0, 3)).file)
  const exHalf = toneDb(left(ex, 1, 2), 48000, 1000)
  near(exHalf, half[0], 1, 'export matches the preview mix (1 kHz)')
  near(toneDb(left(ex, 1, 2), 48000, up), (await mixTone(1, 2, up))[0], 1, 'export matches the preview mix (shifted)')
  await win.selectOption('[data-testid="voice-effect-select"]', '')
  s = await state()
  assert.equal(s.project.clips[toneId].audio.voiceEffect, null, 'None removes the effect')
  near((await mixTone(1, 2, 1000))[0], before[0], 0.2, 'original voice back without undo')
  log('voice changer: presets switch live, intensity mixes, None restores, export == preview')

  // ---- 6. Audio effects (AU-061): low-pass keyed 20 kHz -> 400 Hz over 1 s cuts 4 kHz by > 20 dB, same in export; reverb tail.
  await reset()
  const fxId = await add('mix4k.wav')
  await win.selectOption('[data-testid="fx-filter-type"]', 'lowpass')
  await apply('Cutoff keys', 'const c = p.clips[arg]; c.keyframes["audio.fx.filter.cutoff"] = [{ time: 0, value: 20000, easing: "linear" }, { time: 1000000, value: 400, easing: "linear" }]', fxId)
  const open4k = await mixTone(0.02, 0.2, 4000)
  const shut4k = await mixTone(1.3, 1.9, 4000)
  const keep500 = await mixTone(1.3, 1.9, 500)
  assert.ok(open4k[0] - shut4k[0] > 20, `4 kHz down > 20 dB at the end of the sweep (${open4k[0].toFixed(1)} -> ${shut4k[0].toFixed(1)})`)
  assert.ok(keep500[0] > -22, `500 Hz passes (${keep500[0].toFixed(1)} dB)`)
  const fxEx = decode((await exportAudio('lowpass', 0, 2.5)).file)
  near(toneDb(left(fxEx, 1.3, 1.9), 48000, 4000), shut4k[0], 1.5, 'export low-pass matches the preview mix')
  near(toneDb(left(fxEx, 0.02, 0.2), 48000, 4000), open4k[0], 1, 'export before the sweep matches')
  await win.check('[data-testid="fx-reverb"]')
  s = await state()
  assert.ok(s.project.clips[fxId].audio.fx.reverb, 'reverb on')
  const tail = (await mixRms(4.05, 4.4))[0]
  assert.ok(tail > 0.002, `reverb tail rings after the clip (${tail.toFixed(4)})`)
  const chunkDiff = await P(([a, b, c]) => window.__clPreview.mixChunkDiff(a, b, c), [S(3), S(4.1), S(4.6)])
  assert.ok(chunkDiff < 1e-4, `reverb tail is seamless across export chunks (${chunkDiff})`)
  log('audio fx: keyed low-pass -20 dB at 4 kHz in mix and export, reverb tail')

  // ---- 7. Track height (AU-043): drag the audio track bottom edge to 104 px, waveform grows with it, undo.
  s = await state()
  const fxTrack = s.project.clips[fxId].trackId
  const waveH = () => win.$eval(`.clip[data-clip-id="${fxId}"] canvas.clip__wave`, (c) => c.clientHeight)
  const h0 = await waveH()
  const handle = await win.locator(`.track-header[data-track-id="${fxTrack}"] [data-testid="track-resize"]`).boundingBox()
  await win.mouse.move(handle.x + 40, handle.y + handle.height / 2)
  await win.mouse.down()
  await win.mouse.move(handle.x + 40, handle.y + handle.height / 2 + 26, { steps: 3 })
  await win.mouse.move(handle.x + 40, handle.y + handle.height / 2 + 52, { steps: 3 })
  await win.mouse.up()
  s = await state()
  assert.equal(s.project.tracks.find((t) => t.id === fxTrack).height, 104, 'track height 104')
  const lane = await win.locator(`.lane[data-track-id="${fxTrack}"]`).boundingBox()
  near(lane.height, 104, 1, 'lane is taller')
  const h1 = await waveH()
  near(h1, h0 + 52, 3, `waveform grows with the track (${h0} -> ${h1})`)
  await P(() => window.__clPreview.editor.getState().undo())
  s = await state()
  assert.equal(s.project.tracks.find((t) => t.id === fxTrack).height, undefined, 'one undo restores the height')
  await P(() => window.__clPreview.editor.getState().redo())
  log('track resize: 52 -> 104 px, waveform +52 px, undo/redo')

  // ---- 8. Waveform follows ducking (AU-042).
  await reset()
  const bedId = await add('tone.wav')
  await apply('Duck', 'const c = p.clips[arg]; c.audio.duckUnderVoice = true', bedId)
  await apply('Voice track', `
    const t = { id: 'trk_vo', kind: 'audio', name: 'VO', locked: false, hidden: false, muted: false, solo: false, volume: 1, voiceover: true }
    p.tracks.push(t)
    const src = p.clips[arg]
    p.clips.clp_vo = { ...JSON.parse(JSON.stringify(src)), id: 'clp_vo', trackId: 'trk_vo', start: 2000000, duration: 2000000, audio: { ...JSON.parse(JSON.stringify(src.audio)), duckUnderVoice: false } }
  `, bedId)
  await win.waitForTimeout(300)
  const column = (x) => win.$eval(`.clip[data-clip-id="${bedId}"] canvas.clip__wave`, (c, x) => {
    const ctx = c.getContext('2d')
    const d = ctx.getImageData(Math.round(x * (c.width / c.clientWidth)), 0, 1, c.height).data
    let n = 0
    for (let i = 3; i < d.length; i += 4) if (d[i] > 40) n++
    return n
  }, x)
  const loudCol = await column(100) // 1 s
  const duckCol = await column(300) // 3 s, under the voice-over
  assert.ok(duckCol < loudCol * 0.8, `waveform drawn lower while ducked (${duckCol} vs ${loudCol} px)`)
  log('waveform follows ducking')

  // ---- 9. Master loudness target (AU-057) and audio-only formats (EX-010).
  await reset()
  await add('music.wav')
  const loudFile = (await exportAudio('loud14', 0, 12, { loudnessTarget: -14 })).file
  const L = loudness(loudFile)
  near(L.lufs, -14, 0.5, 'export integrated loudness')
  assert.ok(L.tp <= -1, `true peak <= -1 dBTP (${L.tp})`)
  const m4a = (await exportAudio('song', 0, 4, { format: 'm4a', audioCodec: 'aac', audioBitrateKbps: 192 })).file
  assert.match(streamInfo(m4a), /Audio: aac/, 'M4A is AAC')
  const kbps = Number((streamInfo(m4a).match(/(\d+) kb\/s/g) || []).pop()?.match(/\d+/)?.[0])
  near(kbps, 192, 40, 'M4A bitrate')
  const flac = (await exportAudio('song', 0, 4, { format: 'flac', audioCodec: 'flac' })).file
  const wav = (await exportAudio('song-ref', 0, 4)).file
  assert.match(streamInfo(flac), /Audio: flac/, 'FLAC codec')
  const a1 = decode(flac)
  const a2 = decode(wav)
  assert.equal(a1.length, a2.length, 'FLAC length = WAV length')
  let maxd = 0
  for (let i = 0; i < a1.length; i++) maxd = Math.max(maxd, Math.abs(a1[i] - a2[i]))
  assert.equal(maxd, 0, 'FLAC is bit-identical to the WAV after decoding')
  log('loudness -14 LUFS / TP <= -1; M4A AAC; FLAC == WAV')

  // ---- 10. Extract audio from a library video (AU-013 / MI-025).
  await reset()
  await setPlayhead(0)
  await win.click('.media-card:has-text("clip.mp4")', { button: 'right' })
  await win.click('[data-testid="media-menu-extract-audio"]')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.media).some((m) => m.kind === 'audio' && /\(audio /.test(m.name)), null, { timeout: 60000 })
  s = await state()
  const extracted = Object.values(s.project.media).find((m) => m.kind === 'audio' && /\(audio /.test(m.name))
  const vidMedia = Object.values(s.project.media).find((m) => m.name === 'clip.mp4')
  near(extracted.duration, vidMedia.duration, 50_000, 'extracted audio as long as the video')
  await win.click('.media-card:has-text("clip.mp4")', { button: 'right' })
  await win.click('[data-testid="media-menu-audio-only"]')
  s = await state()
  const only = Object.values(s.project.clips).find((c) => c.type === 'audio' && c.mediaId === vidMedia.id)
  assert.ok(only, 'audio-only clip of the video on an audio track')
  assert.equal(s.project.tracks.find((t) => t.id === only.trackId).kind, 'audio')
  const onlyTone = await mixTone(1, 3, 440)
  await reset()
  await add('clip.mp4')
  near((await mixTone(1, 3, 440))[0], onlyTone[0], 0.5, 'the audio-only clip sounds like the video')
  log('extract audio to library + audio only on the timeline')

  // ---- 11. Audio scrubbing (AU-044): dragging the ruler over the sound plays grains in the meters; off = silence.
  await reset()
  const scrubClip = await add('tone.wav')
  // Let the tone decode so grains can play at once.
  await mixRms(0, 1)
  // Earlier steps scrolled the timeline: back to the start, then drag over the ruler above the tone clip.
  await P(() => { document.querySelector('.timeline__scroll').scrollLeft = 0 })
  await win.waitForTimeout(200)
  const ruler = await win.locator('.timeline__ruler').boundingBox()
  const tc = await win.locator(`.clip[data-clip-id="${scrubClip}"]`).boundingBox()
  const x0 = Math.max(ruler.x + 4, tc.x + 10)
  const step = Math.max(2, Math.min(12, (Math.min(tc.x + tc.width, ruler.x + ruler.width) - x0 - 10) / 25))
  const scrubPeak = async () => {
    let peak = 0
    await win.mouse.move(x0, ruler.y + ruler.height / 2)
    await win.mouse.down()
    for (let i = 0; i < 25; i++) {
      await win.mouse.move(x0 + i * step, ruler.y + ruler.height / 2)
      await win.waitForTimeout(40)
      const lv = await P(() => window.__clAudio2.levels())
      if (lv) peak = Math.max(peak, lv.peak[0], lv.peak[1])
    }
    await win.mouse.up()
    return peak
  }
  await P(() => window.__clAudio2.setScrub(true))
  // The first grains start the live decode of the tone; measure once it is ready.
  let on = await scrubPeak()
  for (let i = 0; i < 3 && on <= 0.01; i++) on = await scrubPeak()
  assert.ok(on > 0.01, `scrubbing a tone shows in the meters (peak ${on.toFixed(3)})`)
  await win.click('.timeline__scrub')
  assert.equal(await P(() => window.__clAudio2.scrubOn()), false, 'toolbar toggle turns scrubbing off')
  await win.waitForTimeout(500)
  const off = await scrubPeak()
  assert.ok(off < 0.001, `no sound while scrubbing is off (peak ${off})`)
  log(`scrubbing: peak ${on.toFixed(3)} on, ${off} off`)

  // ---- 12. Record button in the timeline toolbar + latency compensation (AU-033).
  await reset()
  await P(() => window.__clAudio2.setRecordOffset(100))
  await setPlayhead(S(3))
  await win.click('.timeline__record')
  await win.waitForSelector('[data-testid="voiceover-recorder"]')
  await win.waitForSelector('[data-testid="record-stop"]', { timeout: 15000 })
  await win.waitForTimeout(1500)
  await win.click('.timeline__record')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'audio'), null, { timeout: 30000 })
  s = await state()
  const rec = Object.values(s.project.clips).find((c) => c.type === 'audio')
  assert.ok(s.project.tracks.find((t) => t.id === rec.trackId).voiceover, 'on a voice-over track')
  assert.ok(rec.start <= S(3) - 100_000 && rec.start >= S(3) - 650_000, `recording moved earlier by the latency + 100 ms (start ${rec.start})`)
  log(`record button: clip at ${rec.start / 1e6}s for a take started at 3s`)

  const real = errors.filter((e) => !/Autofocus|DevTools|favicon|ResizeObserver|ERR_FILE_NOT_FOUND|Failed to load resource|Could not open the microphone/.test(e))
  assert.deepEqual(real, [], 'no page errors')
  console.log('AUDIO 2D E2E PASSED')
  await app.close()
  process.exit(0)
})().catch(async (e) => {
  console.error('AUDIO 2D E2E FAILED:', e)
  process.exit(1)
})
