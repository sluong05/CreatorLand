/**
 * TX-006: fonts the user imported into Library/Fonts are loaded into this
 * window with FontFace (the preview window and the export worker both call
 * `registerUserFonts`, so text renders the same in both), and projects are
 * checked for font families that are not available on this Mac.
 */
import type { Project } from '@core/model/types'
import { api } from '../../platform/api'
import { loadFonts, reloadFonts } from './fonts'
import { projectFontFamilies } from '@core/text/fontUsage'

const loaded = new Set<string>()
/** Content hashes of the loaded imported font files, by lower-case family (render-cache keys, CO-011). */
const fontHashes = new Map<string, Set<string>>()
let pending: Promise<string[]> | null = null

/** Load every imported font file not loaded yet. Returns the imported family names. */
export function registerUserFonts(force = false): Promise<string[]> {
  if (force) pending = null
  pending ??= (async () => {
    if (typeof FontFace === 'undefined' || !document.fonts) return []
    let list: { family: string; file: string }[] = []
    try {
      list = await api.text.listUserFonts()
    } catch {
      return []
    }
    for (const f of list) {
      const key = `${f.family}\u0000${f.file}`
      if (loaded.has(key)) continue
      try {
        const r = await api.text.readUserFont(f.file)
        if (!r.ok) continue
        const bytes = new Uint8Array(r.value)
        const face = new FontFace(f.family, bytes.buffer as ArrayBuffer)
        await face.load()
        document.fonts.add(face)
        loaded.add(key)
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
        const hex = Array.from(digest.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('')
        const fam = f.family.toLowerCase()
        if (!fontHashes.has(fam)) fontHashes.set(fam, new Set())
        fontHashes.get(fam)!.add(hex)
      } catch {
        /* unreadable font: skipped (reported as missing when used) */
      }
    }
    return [...new Set(list.map((f) => f.family))]
  })()
  return pending
}

/**
 * Imported font files the project's text uses: family -> sorted content hashes
 * (families that are not imported fonts are left out). Part of render-cache keys.
 */
export function userFontIdentity(p: Project): Record<string, string[]> {
  const fams = new Set<string>()
  const scan = (clips: Project['clips']) => {
    for (const c of Object.values(clips)) {
      if (c.type !== 'text') continue
      if (c.text.fontFamily) fams.add(c.text.fontFamily.toLowerCase())
      for (const r of c.text.runs ?? []) if (r.fontFamily) fams.add(r.fontFamily.toLowerCase())
    }
  }
  scan(p.clips)
  for (const s of Object.values(p.sequences ?? {})) scan(s.clips)
  const out: Record<string, string[]> = {}
  for (const f of [...fams].sort()) {
    const h = fontHashes.get(f)
    if (h) out[f] = [...h].sort()
  }
  return out
}

/** Pick and import font files, load them and refresh the font lists. Returns the new families (null = cancelled). */
export async function importFonts(): Promise<{ ok: true; families: string[] } | { ok: false; error: string } | null> {
  const r = await api.text.importFont()
  if (!r.ok) return r
  if (!r.value) return null
  await registerUserFonts(true)
  await reloadFonts()
  return { ok: true, families: [...new Set(r.value.map((f) => f.family))] }
}

/** Generic CSS families and the fallbacks fontString() always appends: never "missing". */
const GENERIC = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', '-apple-system'])

/**
 * Families used by the project that are neither installed nor imported. A
 * font Chromium can resolve (document.fonts.check) counts as available too,
 * which covers families the scan names differently.
 */
export async function missingProjectFonts(p: Project): Promise<string[]> {
  const used = projectFontFamilies(p)
  if (!used.length) return []
  await registerUserFonts()
  const available = new Set((await loadFonts()).map((f) => f.toLowerCase()))
  return used.filter((f) => !GENERIC.has(f.toLowerCase()) && !available.has(f.toLowerCase()))
}

