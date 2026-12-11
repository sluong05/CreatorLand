/**
 * iPhone app (mobile/) in a phone-sized Chromium: new project → import two
 * clips → trim → split → undo → play → export, checking the MP4 with ffprobe.
 * Runs the web backend (no iOS), i.e. the same UI, store, renderer and export
 * code the iOS app runs, with files from a file input instead of Photos.
 *
 *   npm run build:mobile && node tests/mobile/mobile.e2e.cjs
 */
const { chromium } = require('playwright-core')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const http = require('node:http')

const root = path.resolve(__dirname, '../..')
const dist = path.join(root, 'mobile/dist')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clm-'))
// The repo's own FFmpeg/ffprobe (as the Mac app's tests use), else the system ones.
const ffmpeg = process.env.FFMPEG || require('ffmpeg-static') || 'ffmpeg'
const ffprobe = process.env.FFPROBE || require('@ffprobe-installer/ffprobe').path || 'ffprobe'

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`)
  console.log(`  ok - ${msg}`)
}

function makeFixtures() {
  const a = path.join(tmp, 'a.webm')
  const b = path.join(tmp, 'b.webm')
  const enc = ['-c:v', 'libvpx-vp9', '-b:v', '1M', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus', '-shortest']
  execFileSync(ffmpeg, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=540x960:rate=30:duration=6', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6', ...enc, a])
  execFileSync(ffmpeg, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:size=540x960:rate=30:duration=4', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=4', ...enc, b])
  return [a, b]
}

function serve() {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json' }
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html'
    const p = path.join(dist, rel)
    if (!p.startsWith(dist) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, { 'Content-Type': types[path.extname(p)] ?? 'application/octet-stream' })
    fs.createReadStream(p).pipe(res)
  })
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)))
}

const clipInfo = (page) =>
  page.$$eval('[data-testid="m-clip"]', (els) => els.map((e) => ({ start: +e.dataset.start, duration: +e.dataset.duration })).sort((a, b) => a.start - b.start))

async function main() {
  if (!fs.existsSync(path.join(dist, 'index.html'))) throw new Error('Run npm run build:mobile first')
  const files = makeFixtures()
  const server = await serve()
  const url = `http://127.0.0.1:${server.address().port}/index.html`
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist']
  })
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => console.log('pageerror:', e.message))
  try {
    await page.goto(url)
    console.log('home → new project → import')
    const chooser = page.waitForEvent('filechooser')
    await page.click('[data-testid="m-new-project"]')
    await (await chooser).setFiles(files)
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="m-clip"]').length === 2, null, { timeout: 30000 })
    let clips = await clipInfo(page)
    assert(Math.abs(clips[0].duration - 6e6) < 0.1e6 && Math.abs(clips[1].start - clips[0].duration) < 1, `two clips back to back (${JSON.stringify(clips)})`)
    const [cw, ch] = await page.evaluate(() => window.__clmPreview.size())
    assert(Math.abs(cw / ch - 9 / 16) < 0.02, `canvas follows the first clip's 9:16 frame (${cw}×${ch})`)
    // Not the placeholder colour the preview shows until a frame is decoded (#1c2a3a).
    const decoded = () => window.__clmPreview.pixelAt(0.5, 0.5).slice(0, 3).join() !== '28,42,58'
    await page.waitForFunction(decoded, null, { timeout: 15000 })
    assert(true, 'preview draws the video frame')
    if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, 'editor.png') })

    console.log('trim the first clip by dragging its end handle')
    await page.locator('[data-testid="m-clip"]').first().click()
    const pps = Number(await page.getAttribute('[data-testid="m-timeline"]', 'data-pps'))
    // Bring the clip's end on screen (the playhead sits mid-screen).
    await page.$eval('[data-testid="m-timeline"]', (el, x) => (el.scrollLeft = x), Math.round(4 * pps))
    await page.waitForTimeout(100)
    const h = await page.locator('[data-testid="m-trim-end"]').boundingBox()
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2)
    await page.mouse.down()
    for (let i = 1; i <= 10; i++) await page.mouse.move(h.x + h.width / 2 - (pps * 1.5 * i) / 10, h.y + h.height / 2)
    await page.mouse.up()
    clips = await clipInfo(page)
    assert(Math.abs(clips[0].duration - 4.5e6) < 0.1e6, `first clip trimmed to ~4.5 s (${clips[0].duration})`)
    assert(Math.abs(clips[1].start - clips[0].duration) < 1, 'second clip moved up (main track stays packed)')
    await page.waitForFunction(decoded, null, { timeout: 15000 })
    if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, 'trim.png') })

    console.log('scrub to 2 s and split')
    await page.$eval('[data-testid="m-timeline"]', (el, x) => (el.scrollLeft = x), Math.round(2 * pps))
    await page.waitForFunction(() => document.querySelector('[data-testid="m-time"]').textContent.startsWith('0:02'))
    await page.click('[data-testid="m-split"]')
    clips = await clipInfo(page)
    assert(clips.length === 3 && Math.abs(clips[1].start - 2e6) < 0.05e6, `split at the playhead (${clips.map((c) => c.start).join(', ')})`)
    await page.click('[data-testid="m-undo"]')
    assert((await clipInfo(page)).length === 2, 'undo removes the split')

    console.log('play for a moment')
    await page.click('[data-testid="m-play"]')
    await page.waitForTimeout(1200)
    await page.click('[data-testid="m-play"]')
    const t = await page.textContent('[data-testid="m-time"]')
    assert(!t.startsWith('0:02 '), `playback moved the playhead (${t})`)

    console.log('export 720p 30 fps')
    await page.click('[data-testid="m-export"]')
    await page.click('[data-testid="m-res-720"]')
    await page.click('[data-testid="m-export-start"]')
    await page.waitForFunction(() => window.__clmExport, null, { timeout: 240000 })
    const r = await page.evaluate(() => window.__clmExport)
    if (r.error) throw new Error(`export failed: ${r.error}`)
    console.log('  export:', JSON.stringify(r))
    const b64 = await page.evaluate(async (u) => {
      const buf = new Uint8Array(await (await fetch(u)).arrayBuffer())
      let s = ''
      for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000))
      return btoa(s)
    }, r.url)
    const out = path.join(tmp, 'out.mp4')
    fs.writeFileSync(out, Buffer.from(b64, 'base64'))
    const probe = JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', out]).toString())
    const v = probe.streams.find((s) => s.codec_type === 'video')
    const a = probe.streams.find((s) => s.codec_type === 'audio')
    const dur = Number(probe.format.duration)
    assert(v && v.width === 720 && v.height === 1280, `video stream 720×1280 (${v?.codec_name} ${v?.width}×${v?.height})`)
    assert(a, `audio stream present (${a?.codec_name})`)
    assert(Math.abs(dur - 8.5) < 0.15, `duration matches the edited timeline (${dur} s)`)
    // Middle of the second (red) clip is red.
    const px = execFileSync(ffmpeg, ['-loglevel', 'error', '-ss', '7', '-i', out, '-frames:v', '1', '-vf', 'crop=2:2:360:640', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
    assert(px[0] > 180 && px[1] < 70 && px[2] < 70, `frame at 7 s is the red clip (${[...px.subarray(0, 3)]})`)

    console.log('back home: project saved')
    await page.click('[data-testid="m-export-sheet"] .m-secondary')
    await page.click('[data-testid="m-back"]')
    await page.waitForSelector('[data-testid="m-project"]')
    assert((await page.$$('[data-testid="m-project"]')).length === 1, 'project listed on the home screen')
    if (process.env.SHOT) await page.screenshot({ path: path.join(process.env.SHOT, 'home.png') })
    console.log('mobile e2e passed')
  } finally {
    await browser.close()
    server.close()
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
