import { describe, expect, it } from 'vitest'
import { readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

/** macOS file systems are case-insensitive: `colorTools.ts` and `ColorTools.tsx` collide there (the Mac build failed on that). */
describe('source file names', () => {
  it('no two modules differ only by letter case', () => {
    const root = join(__dirname, '..', '..')
    const seen = new Map<string, string>()
    const dupes: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name.startsWith('.')) continue
        const p = join(dir, name)
        if (statSync(p).isDirectory()) walk(p)
        else if (/\.(tsx?|jsx?|cjs|mjs)$/.test(name)) {
          const key = relative(root, p).replace(/\.(tsx?|jsx?|cjs|mjs)$/, '').toLowerCase()
          const prev = seen.get(key)
          if (prev) dupes.push(`${prev} ~ ${relative(root, p)}`)
          else seen.set(key, relative(root, p))
        }
      }
    }
    for (const d of ['src', 'tests']) walk(join(root, d))
    expect(dupes).toEqual([])
  })
})
