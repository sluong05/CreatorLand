/** Stream 3b-prefs: proxy size / folder (PF-003) and the main-process settings store (PR-005, PR-010, PR-014). */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { binaryPaths } from '../../src/main/services/ffmpeg'
import { MediaJobQueue, jobArgs } from '../../src/main/media/jobs'
import { probeMedia } from '../../src/main/media/probe'
import { isAllowed } from '../../src/main/media/pathPolicy'
import { file, load, proxyDir, resetSettingsCacheForTests, sanitizeStored, save, state } from '../../src/main/settingsStore'
import { proxyHeight } from '../../src/shared/appSettings'

const dir = mkdtempSync(join(tmpdir(), 'cl-prefs3b-'))
process.env.CREATORLAND_CACHE = join(dir, 'cache')
const video = join(dir, 'wide.mp4')

beforeAll(() => {
  execFileSync(binaryPaths().ffmpeg!, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=1920x1080:rate=25:duration=1', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', video])
}, 60_000)

describe('proxy size (PF-003)', () => {
  it('scales to the chosen short side and never upscales', () => {
    expect(jobArgs('proxy', 'video').join(' ')).toMatch(/min\(540,ih\)/)
    expect(jobArgs('proxy', 'video', { proxyHeight: 720 }).join(' ')).toMatch(/min\(720,ih\)/)
    expect(jobArgs('proxy', 'video', { proxyHeight: 1080 }).join(' ')).toMatch(/min\(1080,ih\)/)
    expect(jobArgs('proxy', 'video', { proxyHeight: 333 }).join(' ')).toMatch(/min\(540,ih\)/)
    expect(proxyHeight('720')).toBe(540)
  })

  it('a 720p proxy of 1080p video is 1280 px wide, kept apart from the 540p one', async () => {
    resetSettingsCacheForTests()
    const q = new MediaJobQueue(() => undefined)
    const a = await q.waitFor((await q.start('proxy', video, { proxyHeight: 720 })).id)
    expect(a.state).toBe('done')
    const p = await probeMedia(a.outputPath)
    expect(p.width).toBe(1280)
    expect(p.height).toBe(720)
    expect(a.outputPath).toMatch(/-720p\.mp4$/)
    const b = await q.waitFor((await q.start('proxy', video)).id)
    expect(b.outputPath).not.toBe(a.outputPath)
    expect((await probeMedia(b.outputPath)).height).toBe(540)
  }, 120_000)

  it('writes proxies to the chosen folder, readable by the renderer; falls back to the cache when it is gone', async () => {
    const custom = join(dir, 'MyProxies')
    mkdirSync(custom)
    resetSettingsCacheForTests()
    save({ proxyFolder: custom })
    expect(proxyDir()).toBe(custom)
    const q = new MediaJobQueue(() => undefined)
    const j = await q.waitFor((await q.start('proxy', video, { proxyHeight: 1080 })).id)
    expect(j.state).toBe('done')
    expect(j.outputPath.startsWith(custom)).toBe(true)
    expect(isAllowed(j.outputPath)).toBe(true)
    expect(state()).toMatchObject({ proxyFolder: custom, proxyFolderCustom: true, proxyFolderUnavailable: false })
    save({ proxyFolder: join(dir, 'ejected-drive') })
    expect(proxyDir()).toBe(join(process.env.CREATORLAND_CACHE!, 'proxies'))
    expect(state()).toMatchObject({ proxyFolderCustom: true, proxyFolderUnavailable: true })
    save({ proxyFolder: null })
  }, 120_000)
})

describe('main settings store (PR-005 / PR-010 / PR-014)', () => {
  it('validates stored values', () => {
    expect(sanitizeStored(null)).toEqual({ hardwareDecoding: true, proxyFolder: null, theme: 'dark' })
    expect(sanitizeStored({ hardwareDecoding: false, proxyFolder: 'relative/x', theme: 'neon' })).toEqual({ hardwareDecoding: false, proxyFolder: null, theme: 'dark' })
    expect(sanitizeStored({ hardwareDecoding: 'no', proxyFolder: '/Volumes/X', theme: 'system' })).toEqual({ hardwareDecoding: true, proxyFolder: '/Volumes/X', theme: 'system' })
  })

  it('persists to disk and survives a restart; corrupt files fall back to defaults', () => {
    resetSettingsCacheForTests()
    save({ hardwareDecoding: false, theme: 'light' })
    expect(JSON.parse(readFileSync(file(), 'utf8'))).toMatchObject({ hardwareDecoding: false, theme: 'light' })
    resetSettingsCacheForTests()
    expect(load()).toMatchObject({ hardwareDecoding: false, theme: 'light' })
    writeFileSync(file(), '{oops')
    resetSettingsCacheForTests()
    expect(load()).toEqual({ hardwareDecoding: true, proxyFolder: null, theme: 'dark' })
    expect(existsSync(file())).toBe(true)
  })
})
