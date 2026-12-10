/** Installed font families for the font picker (loaded once from the main process). */
import { useEffect, useState } from 'react'
import { api } from '../../platform/api'

/** Shown when the scan is unavailable (browser dev mode) or finds nothing. */
export const FALLBACK_FONTS = [
  'Helvetica Neue',
  'Helvetica',
  'Arial',
  'Arial Black',
  'Avenir Next',
  'Futura',
  'Georgia',
  'Gill Sans',
  'Impact',
  'Menlo',
  'Optima',
  'Palatino',
  'SF Pro Display',
  'Times New Roman',
  'Trebuchet MS',
  'Verdana'
]

let pending: Promise<string[]> | null = null

export function loadFonts(): Promise<string[]> {
  pending ??= api.text
    .listFonts()
    .then((list) => (list.length ? list : FALLBACK_FONTS))
    .catch(() => FALLBACK_FONTS)
  return pending
}

const listeners = new Set<() => void>()

/** Re-scan (after importing fonts); mounted pickers update. */
export function reloadFonts(): Promise<string[]> {
  pending = null
  const p = loadFonts()
  void p.then(() => listeners.forEach((l) => l()))
  return p
}

export function useFonts(): string[] {
  const [fonts, setFonts] = useState<string[]>([])
  useEffect(() => {
    let alive = true
    const load = () => void loadFonts().then((f) => alive && setFonts(f))
    load()
    listeners.add(load)
    return () => {
      alive = false
      listeners.delete(load)
    }
  }, [])
  return fonts
}
