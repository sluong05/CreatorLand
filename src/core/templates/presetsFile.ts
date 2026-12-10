/**
 * Presets file (TP-023): text templates, text/caption styles, colour presets
 * and export presets in one JSON file (`.clpresets`) to share or move to
 * another Mac. Building and reading are pure; every item is re-validated with
 * its own parser on import (anything malformed is skipped and counted).
 */
import { parseColorPreset, type ColorPreset } from '../effects/colorPresets'
import { parseTemplate, type GraphicTemplate } from '../text/templates'
import type { SavedTextStyle } from '../text/textLook'
import { sanitizeUserPresets, type ExportPreset } from '../../shared/exportPresets'

export const PRESETS_FORMAT = 'creatorland-presets'

export interface PresetsFile {
  format: typeof PRESETS_FORMAT
  version: 1
  exportedAt: string
  textTemplates: GraphicTemplate[]
  textStyles: SavedTextStyle[]
  colorPresets: ColorPreset[]
  exportPresets: ExportPreset[]
}

export type PresetsSection = 'textTemplates' | 'textStyles' | 'colorPresets' | 'exportPresets'

export function buildPresetsFile(parts: Partial<Pick<PresetsFile, PresetsSection>>): string {
  const file: PresetsFile = {
    format: PRESETS_FORMAT,
    version: 1,
    exportedAt: new Date().toISOString(),
    textTemplates: (parts.textTemplates ?? []).filter((t) => !t.builtIn).map(({ order: _o, ...t }) => t),
    textStyles: parts.textStyles ?? [],
    colorPresets: parts.colorPresets ?? [],
    exportPresets: parts.exportPresets ?? []
  }
  return JSON.stringify(file, null, 1)
}

function parseStyle(raw: unknown): SavedTextStyle | null {
  if (!raw || typeof raw !== 'object') return null
  const s = raw as Record<string, unknown>
  if (typeof s.id !== 'string' || typeof s.name !== 'string' || !s.name.trim() || (s.kind !== 'text' && s.kind !== 'caption') || !s.style || typeof s.style !== 'object') return null
  // The main-process store validates the style itself on save.
  return { id: s.id, name: s.name.slice(0, 80), kind: s.kind, style: s.style as SavedTextStyle['style'], ...(s.wordStyle && typeof s.wordStyle === 'object' ? { wordStyle: s.wordStyle as SavedTextStyle['wordStyle'] } : {}), createdAt: typeof s.createdAt === 'number' ? s.createdAt : Date.now() }
}

/** Read a presets file. Throws when it isn't one; bad items are skipped and counted in `skipped`. */
export function parsePresetsFile(text: string): Pick<PresetsFile, PresetsSection> & { skipped: number } {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error('That file is not a CreatorLand presets file')
  }
  const r = raw as Record<string, unknown>
  if (!r || typeof r !== 'object' || r.format !== PRESETS_FORMAT) throw new Error('That file is not a CreatorLand presets file')
  if (typeof r.version === 'number' && r.version > 1) throw new Error('That presets file is from a newer CreatorLand')
  const arr = (v: unknown) => (Array.isArray(v) ? v.slice(0, 1000) : [])
  let skipped = 0
  const keep = <T>(list: unknown[], parse: (x: unknown) => T | null): T[] =>
    list.flatMap((x) => {
      const v = parse(x)
      if (!v) skipped++
      return v ? [v] : []
    })
  const exportRaw = arr(r.exportPresets)
  const exportPresets = sanitizeUserPresets(exportRaw)
  skipped += exportRaw.length - exportPresets.length
  return {
    textTemplates: keep(arr(r.textTemplates), parseTemplate),
    textStyles: keep(arr(r.textStyles), parseStyle),
    colorPresets: keep(arr(r.colorPresets), parseColorPreset),
    exportPresets,
    skipped
  }
}

/** A fresh id when `id` is taken. */
export function freshId(id: string, taken: ReadonlySet<string>, make: () => string): string {
  return taken.has(id) ? make() : id
}
