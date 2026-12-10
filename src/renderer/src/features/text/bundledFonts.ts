/**
 * Fonts that ship with the app (Google Fonts under OFL-1.1 / Apache-2.0, built by
 * scripts/fonts/build_fonts.py into assets/fonts). They are registered with
 * `document.fonts` as FontFaces, so the preview, thumbnails and the export worker
 * (same renderer bundle) all draw text with the same files, whether or not the
 * font is installed on the Mac. assets/fonts/LICENSES.txt ships next to them.
 */
import manifest from '../../assets/fonts/manifest.json'
import licensesUrl from '../../assets/fonts/LICENSES.txt?url'

export interface BundledFace {
  file: string
  weight: number
  style: 'normal' | 'italic'
  range: string
}

export interface BundledFamily {
  family: string
  /** Picker group, e.g. "Bold & condensed". */
  group: string
  license: string
  weights: number[]
  italic: boolean
  faces: BundledFace[]
}

export const BUNDLED_FONTS = manifest as BundledFamily[]
export const BUNDLED_FONT_FAMILIES = BUNDLED_FONTS.map((f) => f.family)
export const BUNDLED_FONT_LICENSES_URL = licensesUrl

const fileUrls = import.meta.glob('../../assets/fonts/*.woff2', { query: '?url', import: 'default', eager: true }) as Record<string, string>
const urlByFile = new Map(Object.entries(fileUrls).map(([k, v]) => [k.slice(k.lastIndexOf('/') + 1), v]))

export function isBundledFont(family: string): boolean {
  return BUNDLED_FONT_FAMILIES.includes(family)
}

let loading: Promise<number> | null = null
const listeners = new Set<() => void>()

/** Called once every bundled face has loaded (or failed), e.g. to redraw the preview. */
export function onBundledFontsLoaded(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/**
 * Register and load every bundled face (≈3 MB of local WOFF2, loaded once per
 * window). Resolves with the number of faces that loaded; never rejects.
 */
export function loadBundledFonts(): Promise<number> {
  if (loading) return loading
  loading = (async () => {
    if (typeof document === 'undefined' || typeof FontFace === 'undefined') return 0
    const faces: FontFace[] = []
    for (const fam of BUNDLED_FONTS) {
      for (const f of fam.faces) {
        const url = urlByFile.get(f.file)
        if (!url) continue
        const face = new FontFace(fam.family, `url("${url}") format("woff2")`, { weight: String(f.weight), style: f.style, unicodeRange: f.range, display: 'block' })
        document.fonts.add(face)
        faces.push(face)
      }
    }
    const results = await Promise.allSettled(faces.map((f) => f.load()))
    const ok = results.filter((r) => r.status === 'fulfilled').length
    if (ok < faces.length) console.warn(`[fonts] ${faces.length - ok} of ${faces.length} bundled font files failed to load`)
    for (const fn of listeners) fn()
    return ok
  })()
  return loading
}
