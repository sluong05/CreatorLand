/** Which font families a project's text uses, and replacing one everywhere (TX-006 missing fonts). */
import type { Project } from '../model/types'

/** Every font family the project's text uses (clip fonts and style-run fonts), in first-use order. */
export function projectFontFamilies(p: Project): string[] {
  const out = new Set<string>()
  for (const c of Object.values(p.clips)) {
    if (c.type !== 'text') continue
    if (c.text.fontFamily) out.add(c.text.fontFamily)
    for (const r of c.text.runs ?? []) if (r.fontFamily) out.add(r.fontFamily)
  }
  return [...out]
}

/** Replace a font family everywhere in the project (clip fonts and style runs). Returns how many clips changed. */
export function replaceFontInProject(p: Project, from: string, to: string): number {
  let n = 0
  for (const c of Object.values(p.clips)) {
    if (c.type !== 'text') continue
    let hit = false
    if (c.text.fontFamily === from) {
      c.text.fontFamily = to
      hit = true
    }
    for (const r of c.text.runs ?? []) {
      if (r.fontFamily === from) {
        r.fontFamily = to
        hit = true
      }
    }
    if (hit) n++
  }
  return n
}
