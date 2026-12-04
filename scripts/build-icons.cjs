// Renders resources/icon.svg into the PNG sizes and macOS .icns the app ships with.
// Run with: npm run icons   (uses the project's own Electron, so no extra tools are needed;
// on Linux CI wrap it in xvfb-run).
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

app.commandLine.appendSwitch('force-device-scale-factor', '1')
app.disableHardwareAcceleration()

const root = path.join(__dirname, '..')
const svg = fs.readFileSync(path.join(root, 'resources/icon.svg'), 'utf8')
const outDir = path.join(root, 'resources/icons')
const SIZES = [16, 32, 64, 128, 256, 512, 1024]
// ICNS chunk types that carry PNG data, keyed by pixel size.
const ICNS = [
  ['icp4', 16],
  ['icp5', 32],
  ['icp6', 64],
  ['ic07', 128],
  ['ic08', 256],
  ['ic09', 512],
  ['ic10', 1024],
  ['ic11', 32],
  ['ic12', 64],
  ['ic13', 256],
  ['ic14', 512]
]

async function render(win, size) {
  const html = `<!doctype html><html><body style="margin:0;background:transparent;overflow:hidden">
    <img width="${size}" height="${size}" style="display:block" src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}"></body></html>`
  win.setContentSize(size, size)
  await win.loadURL('data:text/html;base64,' + Buffer.from(html).toString('base64'))
  await win.webContents.executeJavaScript('document.querySelector("img").decode().then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))')
  const img = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size })
  return img.resize({ width: size, height: size, quality: 'best' }).toPNG()
}

function icns(pngs) {
  const chunks = ICNS.map(([type, size]) => {
    const data = pngs.get(size)
    const head = Buffer.alloc(8)
    head.write(type, 0, 'ascii')
    head.writeUInt32BE(data.length + 8, 4)
    return Buffer.concat([head, data])
  })
  const body = Buffer.concat(chunks)
  const head = Buffer.alloc(8)
  head.write('icns', 0, 'ascii')
  head.writeUInt32BE(body.length + 8, 4)
  return Buffer.concat([head, body])
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, frame: false, transparent: true, useContentSize: true, width: 1024, height: 1024, webPreferences: { offscreen: true } })
  fs.mkdirSync(outDir, { recursive: true })
  const pngs = new Map()
  for (const size of SIZES) {
    const png = await render(win, size)
    pngs.set(size, png)
    fs.writeFileSync(path.join(outDir, `icon_${size}.png`), png)
  }
  fs.writeFileSync(path.join(root, 'resources/icon.png'), pngs.get(1024))
  fs.copyFileSync(path.join(root, 'resources/icon.svg'), path.join(root, 'src/renderer/src/assets/icon.svg'))
  fs.writeFileSync(path.join(root, 'resources/icon.icns'), icns(pngs))
  console.log('icons written to resources/')
  app.quit()
})
