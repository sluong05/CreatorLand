/**
 * End-to-end test of the audio tools in the built Electron app. Edits are made
 * through the real UI (properties panel, mixer, recorder); results are checked
 * on the OFFLINE MIX (the export path, `mixAudioOffline`), which uses the same
 * graph as live playback, and on live meters while playing.
 *
 * Usage: npm run build && xvfb-run -a node tests/e2e/audio.e2e.cjs
 *
 * The microphone is Chromium's fake capture device (a periodic beep).
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-audio-e2e-'))
const ff = require('ffmpeg-static')
const run = (args) => execFileSync(ff, ['-v', 'error', '-y', ...args])
// lavfi sine amplitude is 1/8, so a full tone has RMS 0.125/√2 per channel (mono is upmixed at full level).
const TONE = 0.125 / Math.SQRT2
const sine = (f, d) => `sine=frequency=${f}:sample_rate=48000:duration=${d}`
run(['-f', 'lavfi', '-i', sine(1000, 6), path.join(SP, 'tone.wav')])
run(['-f', 'lavfi', '-i', sine(440, 2), path.join(SP, 'voice.wav')])
run(['-f', 'lavfi', '-i', sine(1000, 4), '-af', 'volume=0.25', path.join(SP, 'quiet.wav')])
run(['-f', 'lavfi', '-i', sine(1000, 4), '-af', 'volume=0.01', path.join(SP, 'whisper.wav')])
run(['-f', 'lavfi', '-i', 'anoisesrc=color=white:amplitude=0.1:sample_rate=48000:duration=4', path.join(SP, 'noise.wav')])
// "Talk": room noise with two spoken parts (1–2.5 s, 4–5 s) in the speech band.
run(['-f', 'lavfi', '-i', "aevalsrc='0.01*(random(0)*2-1)+(between(t,1,2.5)+between(t,4,5))*0.25*sin(2*PI*300*t)*(0.4+0.6*abs(sin(4*PI*t)))':s=48000:d=6", path.join(SP, 'talk.wav')])
run(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono:d=1', '-f', 'lavfi', '-i', sine(1000, 1), '-filter_complex', '[0][1]concat=n=2:v=0:a=1', path.join(SP, 'late.wav')])
run(['-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30:duration=4', '-f', 'lavfi', '-i', sine(1000, 4), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-shortest', path.join(SP, 'cam.mp4')])
const log = (...a) => console.log('STEP', ...a)
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: got ${a}, expected ${b} ±${tol}`)
const db = (x) => 20 * Math.log10(x)
const S = (s) => Math.round(s * 1e6)

;(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required', '.'],
    env: { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: path.join(SP, 'home') }
  })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  const home = await win.waitForSelector('button[data-testid="home-new-project"], .toolbar', { timeout: 15000 })
  if ((await home.getAttribute('data-testid')) === 'home-new-project') await home.click()
  await win.waitForSelector('.toolbar')
  const names = ['tone.wav', 'voice.wav', 'quiet.wav', 'whisper.wav', 'noise.wav', 'late.wav', 'cam.mp4', 'talk.wav']
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, names.map((f) => path.join(SP, f)))
  await win.click('text=Import')
  await win.waitForSelector(`.media-card >> nth=${names.length - 1}`)
  log('imported', names.length, 'files')

  const P = (fn, arg) => win.evaluate(fn, arg)
  const state = () => P(() => { const s = window.__clPreview.editor.getState(); return JSON.parse(JSON.stringify({ project: s.project, playhead: s.playhead })) })
  const mix = async (a, b) => (await P(([a, b]) => window.__clPreview.mixRms(a, b), [S(a), S(b)]))[0]
  /** Clear the timeline, then add `name` at time t via the library (double-click) and select it. */
  const reset = () => P(() => window.__clPreview.editor.getState().apply('reset', (p) => {
    for (const id of Object.keys(p.clips)) delete p.clips[id]
    p.tracks = p.tracks.filter((t) => t.kind !== 'audio' || t.name === 'Audio 1')
    for (const t of p.tracks) Object.assign(t, { muted: false, solo: false, volume: 1, voiceover: false })
    p.settings.masterVolume = 1
  }))
  const add = async (name, t = 0) => {
    await P(([t]) => window.__clPreview.editor.getState().setPlayhead(t), [S(t)])
    await win.dblclick(`.media-card:has-text("${name}")`)
    const s = await state()
    const clip = Object.values(s.project.clips).find((c) => c.start === S(t) && s.project.media[c.mediaId].name === name)
    assert.ok(clip, `clip for ${name} added`)
    await P(([id]) => window.__clPreview.editor.getState().select([id]), [clip.id])
    await win.waitForSelector('[data-testid="audio-props"]')
    return clip.id
  }
  /** Set a React-controlled range input. */
  const setRange = (selector, value) => P(([sel, v]) => {
    const el = document.querySelector(sel)
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, String(v))
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, [selector, value])
  const setNumber = async (label, value) => {
    const input = win.locator('[data-testid="audio-props"] .num-field', { hasText: label }).locator('input')
    await input.fill(String(value))
    await input.press('Enter')
  }

  // ---- 1. Separate audio from a video clip: same sound, now on an audio track; Restore puts it back.
  const camId = await add('cam.mp4')
  const camBefore = await mix(1, 2)
  near(camBefore, TONE, 0.01, 'video clip audio level')
  await win.click('[data-testid="separate-audio"]')
  let s = await state()
  const sep = Object.values(s.project.clips).find((c) => c.type === 'audio' && c.linkedClipId === camId)
  assert.ok(sep, 'separated audio clip exists')
  assert.equal(s.project.clips[camId].audioDetached, true)
  assert.equal(s.project.tracks.find((t) => t.id === sep.trackId).kind, 'audio')
  near(await mix(1, 2), camBefore, 0.002, 'mix unchanged after separating')
  await P(([id]) => window.__clPreview.editor.getState().select([id]), [camId])
  await win.click('text=Restore audio')
  s = await state()
  assert.equal(Object.values(s.project.clips).filter((c) => c.type === 'audio').length, 0, 'restore removes the separated clip')
  near(await mix(1, 2), camBefore, 0.002, 'mix unchanged after restoring')
  log('separate / restore audio ok')

  // ---- 2. Volume (dB field), fades, volume keyframes.
  await reset()
  let toneId = await add('tone.wav')
  near(await mix(1, 2), TONE, 0.004, 'tone at unity')
  await setNumber('Volume', -6)
  near(db(await mix(1, 2) / TONE), -6, 0.3, 'volume -6 dB')
  await setNumber('Volume', 0)
  await setNumber('Fade in', 1)
  await setNumber('Fade out', 1)
  // Linear 1 s fade: RMS over the first 0.5 s = TONE × sqrt(mean(t²)) = TONE × 0.2887.
  near(await mix(0, 0.5), TONE * 0.2887, 0.003, 'fade-in shape')
  near(await mix(5.5, 6), TONE * 0.2887, 0.003, 'fade-out shape')
  await setNumber('Fade in', 0)
  await setNumber('Fade out', 0)
  // Keyframes: 0 dB at 1 s, silence at 3 s; at 2 s the gain is halfway (0.5).
  await P(() => window.__clPreview.editor.getState().setPlayhead(1e6))
  await win.click('[aria-label="Add Volume keyframe"]')
  await P(() => window.__clPreview.editor.getState().setPlayhead(3e6))
  await setNumber('Volume', -60)
  s = await state()
  assert.equal(s.project.clips[toneId].keyframes['audio.volume'].length, 2, 'two volume keyframes')
  near(await mix(1.98, 2.02), TONE * 0.5, 0.004, 'volume keyframes interpolate in the mix')
  near(await mix(3.5, 4), 0, 0.001, 'silent after the last keyframe')
  log('volume, fades, keyframes ok')

  // ---- 2b. 50x boost (+34 dB) for very quiet sounds, and the output soft limiter.
  await reset()
  await add('whisper.wav')
  near(db(await mix(1, 2) / TONE), -40, 0.3, 'whisper is -40 dB')
  await setNumber('Volume', 40) // clamps to the 50x maximum
  s = await state()
  const wid = Object.keys(s.project.clips)[0]
  near(s.project.clips[wid].audio.volume, 50, 1e-9, 'volume clamps to 50x')
  assert.match(await win.textContent('[data-testid="clip-gain"]'), /50×/, 'gain readout shows 50×')
  near(await mix(1, 2), TONE * 0.5, 0.003, '50x boost applied in the mix (0.01 × 50 = 0.5)')
  await reset()
  toneId = await add('tone.wav')
  await setNumber('Volume', 34)
  const hot = await mix(1, 2)
  // Unlimited this would be 6.25 × the 1/8 tone (RMS ≈ 4.4); the limiter keeps it under full scale.
  assert.ok(hot > 0.7 && hot < 0.99, `boosted full-level tone is limited below full scale (rms ${hot})`)
  await setNumber('Volume', 0)
  near(await mix(1, 2), TONE, 0.004, 'unity tone passes the limiter unchanged')
  log('50x boost + limiter ok')

  // ---- 3. EQ: cut the 1 kHz band by 12 dB.
  await P(([id]) => window.__clPreview.editor.getState().apply('clear kf', (p) => { p.clips[id].keyframes = {} }), [toneId])
  await setRange('[aria-label="EQ 1k Hz"]', -12)
  near(db(await mix(1, 2) / TONE), -12, 0.6, 'EQ -12 dB at 1 kHz')
  await win.selectOption('[aria-label="EQ preset"]', 'voice')
  // Export mixes in chunks: with EQ (stateful filters) the chunked mix must equal one long mix.
  const chunkDiff = await P(() => window.__clPreview.mixChunkDiff(0, 2000000, 4000000))
  console.log("chunk diff", chunkDiff)
  assert.ok(chunkDiff < 1e-3, `chunked offline mix is seamless with EQ (max diff ${chunkDiff})`)
  await win.screenshot({ path: path.join(SP, 'audio-properties.png') })
  await win.selectOption('[aria-label="EQ preset"]', 'flat')
  near(await mix(1, 2), TONE, 0.004, 'flat EQ restores level')
  log('equalizer ok')

  // ---- 4. Mixer: track and master volume, mute/solo; live meters while playing.
  await win.click('[aria-label="Audio mixer"]')
  await win.waitForSelector('[data-testid="mixer"]')
  await setRange('[data-testid="master-volume"]', -6)
  near(db(await mix(1, 2) / TONE), -6, 0.3, 'master -6 dB')
  s = await state()
  const trackName = s.project.tracks.find((t) => t.id === s.project.clips[toneId].trackId).name
  await setRange(`[aria-label="${trackName} volume"]`, -6)
  near(db(await mix(1, 2) / TONE), -12, 0.3, 'track -6 dB + master -6 dB')
  // Live playback: master + track meters show signal.
  await P(() => window.__clPreview.editor.getState().setPlayhead(0))
  await win.keyboard.press('Space')
  let live = null
  for (let i = 0; i < 20 && !(live && live.master && live.master.peak[0] > 0.01); i++) {
    await win.waitForTimeout(150)
    live = await P(([tid]) => ({ master: window.__clPreview.levels(), track: window.__clPreview.trackLevel(tid), dbg: window.__clPreview.debug() }), [s.project.clips[toneId].trackId])
  }
  // A fader move while playing must not reschedule audio (sources stay alive).
  const before = (await P(() => window.__clPreview.debug())).activeSources
  await setRange('[data-testid="master-volume"]', 0)
  const after = (await P(() => window.__clPreview.debug())).activeSources
  await win.keyboard.press('Space')
  console.log('live levels', JSON.stringify(live))
  if (live.dbg.clock === 'audio') {
    assert.ok(live.master.peak[0] > 0.01, 'master meter shows signal while playing')
    assert.ok(live.track && live.track.peak > 0.01, 'track meter shows signal while playing')
    assert.ok(before > 0 && after >= before, `fader move keeps scheduled sources (${before} → ${after})`)
  } else console.log('WARN: no audio output device; live meter checks skipped')
  await win.click(`[data-track-id="${s.project.clips[toneId].trackId}"] >> text=M`)
  near(await mix(1, 2), 0, 1e-4, 'mixer mute')
  await win.click(`[data-track-id="${s.project.clips[toneId].trackId}"] >> text=M`)
  await setRange(`[aria-label="${trackName} volume"]`, 0)
  near(await mix(1, 2), TONE, 0.004, 'faders back at 0 dB')
  log('mixer ok')

  // ---- 5. Auto-ducking: voice on a voice-over track lowers the music by 12 dB (+ voice itself).
  const voiceId = await add('voice.wav', 2)
  s = await state()
  const vTrack = s.project.clips[voiceId].trackId
  await win.click('[aria-label="Audio mixer"]') // clicking the library closed it
  await win.click(`[data-track-id="${vTrack}"] >> text=V`)
  await win.screenshot({ path: path.join(SP, 'audio-mixer.png') })
  await win.click('[aria-label="Close mixer"]')
  await P(([id]) => window.__clPreview.editor.getState().select([id]), [toneId])
  near(await mix(2.5, 3.5), Math.SQRT2 * TONE, 0.004, 'music + voice before ducking')
  await win.check('[data-testid="duck-toggle"]')
  const ducked = Math.sqrt((TONE * 10 ** (-12 / 20)) ** 2 + TONE ** 2)
  near(await mix(2.5, 3.5), ducked, 0.004, 'music ducked under the voice')
  near(await mix(0.5, 1.5), TONE, 0.004, 'music at full level away from the voice')
  await P(([id]) => window.__clPreview.editor.getState().apply('rm voice', (p) => { delete p.clips[id] }), [voiceId])
  log('auto-ducking ok')

  // ---- 6. Reverse: silence-then-tone file played backwards puts the tone first.
  await reset()
  await add('late.wav')
  assert.ok(await mix(0.1, 0.9) < 0.001, 'forward: first second silent')
  await win.check('text=Reverse')
  near(await mix(0.1, 0.9), TONE, 0.004, 'reversed: tone first')
  log('reverse ok')

  // ---- 7. Loudness normalization (EBU R128 via FFmpeg) to -14 LUFS.
  await reset()
  await add('quiet.wav')
  const q0 = await mix(1, 2)
  await win.check('[data-testid="normalize-toggle"]')
  await win.waitForSelector('[data-testid="normalize-status"]:has-text("Measured")', { timeout: 20000 })
  const status = await win.textContent('[data-testid="normalize-status"]')
  const [, lufs, gain] = status.match(/Measured (-?[\d.]+) LUFS, gain ([+-][\d.]+) dB/)
  near(Number(gain), -14 - Number(lufs), 0.15, 'gain brings the clip to -14 LUFS')
  near(db(await mix(1, 2) / q0), Number(gain), 0.2, 'mix applies the normalization gain')
  console.log('normalize:', status)
  log('normalize ok')

  // ---- 8. Noise reduction (FFT denoiser, processed copy cached once).
  await reset()
  await add('noise.wav')
  const n0 = await mix(1, 3)
  await win.check('[data-testid="denoise-toggle"]')
  await setRange('[aria-label="Noise reduction strength"]', 1)
  const n1 = await mix(1, 3)
  console.log('denoise:', db(n1 / n0).toFixed(1), 'dB')
  assert.ok(db(n1 / n0) < -10, `noise reduced by more than 10 dB (${db(n1 / n0).toFixed(1)} dB)`)
  log('noise reduction ok')

  // ---- 8b. One-click voice cleanup: denoise + enhance + loudness + speech-driven ducking.
  await reset()
  const musicId = await add('tone.wav')
  const talkId = await add('talk.wav')
  await win.click('[data-testid="cleanup-voice"]')
  await win.waitForSelector('[data-testid="speech-status"]:has-text("Speech found")', { timeout: 20000 }).catch(async (e) => {
    console.log('speech status:', await win.textContent('[data-testid="speech-status"]'), await win.evaluate(() => document.querySelector('.toasts, .toast-stack, [class*=toast]')?.textContent), errors)
    throw e
  })
  await win.waitForSelector('[data-testid="normalize-status"]:has-text("Measured")', { timeout: 20000 })
  console.log('cleanup:', await win.textContent('[data-testid="speech-status"]'), '|', await win.textContent('[data-testid="normalize-status"]'))
  await win.screenshot({ path: path.join(SP, 'audio-cleanup.png') })
  s = await state()
  const talk = s.project.clips[talkId].audio
  assert.ok(talk.speech && talk.denoise.enabled && talk.voiceEnhance.enabled && talk.normalizeLufs === -14, `cleanup settings: ${JSON.stringify(talk)}`)
  assert.equal(s.project.clips[musicId].audio.duckUnderVoice, true, 'music set to duck')
  const sp = s.project.media[s.project.clips[talkId].mediaId].speech.regions.map((x) => x / 1e6)
  assert.equal(sp.length, 4, `two speech parts: ${sp}`)
  near(sp[0], 0.9, 0.1, 'first speech start')
  near(sp[3], 5.15, 0.1, 'second speech end')
  const voiceLevel = await mix(1.2, 2.3)
  // Silence the speech (still heard as speech, so it still ducks) to measure the music alone.
  await P(([id]) => window.__clPreview.editor.getState().apply('quiet talk', (p) => { p.clips[id].audio.volume = 0 }), [talkId])
  near(await mix(1.2, 2.3), TONE * 10 ** (-12 / 20), 0.003, 'music dips while someone talks')
  near(await mix(3.2, 3.6), TONE, 0.003, 'music back up in the pause between sentences')
  near(await mix(5.8, 6), TONE, 0.003, 'music back up after the speech')
  // Live playback ducks the same way (track meter of the music track).
  const musicTrack = s.project.clips[musicId].trackId
  const liveRms = async (t) => {
    await P(([t]) => window.__clPreview.editor.getState().setPlayhead(t), [S(t)])
    await win.keyboard.press('Space')
    await win.waitForTimeout(250)
    const vals = []
    for (let i = 0; i < 3; i++) {
      await win.waitForTimeout(60)
      vals.push(await P(([tid]) => ({ l: window.__clPreview.trackLevel(tid), d: window.__clPreview.debug() }), [musicTrack]))
    }
    await win.keyboard.press('Space')
    return vals
  }
  const liveSpeech = await liveRms(1.3)
  const livePause = await liveRms(3.15)
  console.log('live speech', JSON.stringify(liveSpeech.map((v) => v.l)), 'pause', JSON.stringify(livePause.map((v) => v.l)))
  if (liveSpeech[0].d.clock === 'audio') {
    const peak = (vals) => Math.max(...vals.map((v) => (v.l ? v.l.peak : 0)))
    const r = db(peak(liveSpeech) / peak(livePause))
    console.log('live duck depth', r.toFixed(1), 'dB')
    assert.ok(r < -8 && r > -16, `live playback ducks the music by ~12 dB (${r.toFixed(1)} dB)`)
  } else console.log('WARN: no audio output device; live ducking check skipped')
  assert.ok(voiceLevel > 0.01, 'cleaned voice is heard')
  log('one-click cleanup ok')

  // ---- 9. Voice-over recording with the (fake) microphone.
  await reset()
  await P(() => window.__clPreview.editor.getState().setPlayhead(1e6))
  await win.click('.library__tab:has-text("Audio")')
  await win.uncheck('text=3-second count-in')
  await win.uncheck('text=Play the project while recording')
  await win.click('[data-testid="record-start"]')
  await win.waitForSelector('[data-testid="record-stop"]')
  await win.waitForTimeout(1000)
  await win.screenshot({ path: path.join(SP, 'audio-recording.png') })
  await win.waitForTimeout(1000)
  await win.click('[data-testid="record-stop"]')
  await win.waitForFunction(() => Object.values(window.__clPreview.editor.getState().project.clips).some((c) => c.type === 'audio'), null, { timeout: 20000 })
  s = await state()
  const recClip = Object.values(s.project.clips).find((c) => c.type === 'audio')
  const recTrack = s.project.tracks.find((t) => t.id === recClip.trackId)
  const recMedia = s.project.media[recClip.mediaId]
  assert.equal(recTrack.voiceover, true, 'recording lands on a voice-over track')
  // Starts at the playhead, moved earlier by the measured input latency (AU-033).
  assert.ok(recClip.start <= 1e6 && recClip.start >= 1e6 - 500_000, `recording starts at the playhead minus the input latency (${recClip.start})`)
  near(recClip.duration / 1e6, 2, 0.6, 'recording length')
  assert.ok(recMedia.path.startsWith(path.join(SP, 'home', 'Recordings')) && recMedia.path.endsWith('.wav'), `saved in Recordings: ${recMedia.path}`)
  assert.ok(fs.existsSync(recMedia.path))
  const recLevel = await mix(recClip.start / 1e6, (recClip.start + recClip.duration) / 1e6)
  console.log('recording', recMedia.name, (recClip.duration / 1e6).toFixed(2), 's, rms', recLevel.toFixed(4))
  assert.ok(recLevel > 0.001, 'recording contains the microphone signal')
  log('voice-over recording ok')

  await win.screenshot({ path: path.join(SP, 'audio.png') })
  assert.deepEqual(errors, [], 'no renderer errors')
  log('ALL PASSED', SP)
  await app.close()
})().catch((e) => { console.error('FAIL', e.message); process.exit(1) })
