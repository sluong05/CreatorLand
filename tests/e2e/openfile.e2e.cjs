/**
 * E2E: opening .cland files the way macOS hands them over (packaging, phase 9).
 *  - a file passed on the command line at launch opens straight into the editor;
 *  - an `open-file` event (Finder double-click / Dock drop) while running opens it;
 *  - files outside ~/Movies/CreatorLand/Projects are allowed once the OS hands them over;
 *  - non-project paths are ignored.
 * Usage: npm run build && xvfb-run -a node tests/e2e/openfile.e2e.cjs
 */
const { _electron } = require('playwright-core')
const fs = require('fs')
const os = require('os')
const assert = require('assert')
const path = require('path')
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'creatorland-openfile-'))
const HOME = path.join(SP, 'home')
const ELSEWHERE = path.join(SP, 'Desktop')
fs.mkdirSync(ELSEWHERE, { recursive: true })
const env = { ...process.env, CREATORLAND_CACHE: path.join(SP, 'cache'), CREATORLAND_HOME: HOME }
const log = (...a) => console.log('STEP', ...a)
const send = (app, cmd) => app.evaluate(({ BrowserWindow }, cmd) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', cmd), cmd)
const openFile = (app, p) => app.evaluate(({ app }, p) => app.emit('open-file', { preventDefault() {} }, p), p)

async function launch(extra = []) {
  const app = await _electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', '.', ...extra], env })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  return { app, win, errors }
}

;(async () => {
  // Make two project files with the app itself, then move them out of the Projects folder.
  let { app, win, errors } = await launch()
  await win.waitForSelector('.home')
  for (const name of ['Alpha Cut', 'Beta Cut']) {
    await win.click('[data-testid="home-new-project"]')
    await win.waitForSelector('.toolbar')
    await win.dblclick('.project-name')
    await win.fill('.project-name-input', name)
    await win.press('.project-name-input', 'Enter')
    await send(app, 'save')
    await win.waitForFunction(() => !document.querySelector('.project-name__dirty'))
    await send(app, 'home')
    await win.waitForSelector('.home')
  }
  await app.close()
  const projects = path.join(HOME, 'Projects')
  for (const f of ['Alpha Cut.cland', 'Beta Cut.cland']) fs.renameSync(path.join(projects, f), path.join(ELSEWHERE, f))
  const alpha = path.join(ELSEWHERE, 'Alpha Cut.cland')
  const beta = path.join(ELSEWHERE, 'Beta Cut.cland')
  log('fixtures ok')

  // 1. Launch with a project path (what `open -a CreatorLand file.cland` / argv does).
  ;({ app, win, errors } = await launch([alpha]))
  await win.waitForSelector('.toolbar', { timeout: 20_000 })
  await win.waitForFunction(() => document.querySelector('.project-name')?.textContent?.includes('Alpha Cut'))
  log('launch with file ok')

  // 2. open-file while running (Finder double-click / Dock drop).
  await openFile(app, beta)
  await win.waitForFunction(() => document.querySelector('.project-name')?.textContent?.includes('Beta Cut'), null, { timeout: 15_000 })
  log('open-file while running ok')

  // 3. Non-project paths are ignored (nothing queued, still on Beta).
  await openFile(app, path.join(ELSEWHERE, 'notes.txt'))
  await win.waitForTimeout(500)
  assert.ok((await win.locator('.project-name').textContent()).includes('Beta Cut'))
  const left = await win.evaluate(() => window.creatorland.app.takeOpenFiles())
  assert.deepEqual(left, [])
  log('non-project ignored ok')

  assert.deepEqual(errors, [])
  await app.close()
  console.log('OPENFILE E2E PASSED')
  process.exit(0)
})().catch((e) => {
  console.error('OPENFILE E2E FAILED', e)
  process.exit(1)
})
