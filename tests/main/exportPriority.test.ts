import { spawn } from 'node:child_process'
import os from 'node:os'
import { describe, expect, it } from 'vitest'
import { EXPORT_PRIORITY, lowerPriority } from '../../src/main/export/priority'

describe('background export priority', () => {
  it('runs export processes below normal priority', async () => {
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 5000)'])
    try {
      expect(lowerPriority(child.pid)).toBe(true)
      expect(os.getPriority(child.pid!)).toBe(EXPORT_PRIORITY)
      expect(EXPORT_PRIORITY).toBeGreaterThan(0)
    } finally {
      child.kill()
    }
  })

  it('ignores processes that are gone or unknown', () => {
    expect(lowerPriority(undefined)).toBe(false)
    expect(lowerPriority(0)).toBe(false)
    expect(lowerPriority(2 ** 22 + 12345)).toBe(false)
  })
})
