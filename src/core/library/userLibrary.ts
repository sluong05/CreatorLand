/**
 * The user's personal library data, shared by every project and kept by the
 * main process in one JSON file in the app data folder
 * (main/library/userLibraryStore.ts):
 *
 *  - favourites (stars) and recently used items per library kind (TP-010,
 *    TP-011, UI-009): ids of effects, filters, transitions, stickers, text
 *    templates, sounds and animations;
 *  - saved presets (TP-014) for effect stacks, animations and audio settings,
 *    captured and applied through the attribute groups of
 *    core/timeline/attributes.ts (the one definition of what each group holds);
 *  - the brand kit (TP-015): colours shown as swatches by every colour field,
 *    brand fonts pinned at the top of the font list, logo image files;
 *  - recent colours and the default style for new text (TP-025).
 *
 * Everything here is pure and validated: `sanitizeUserLibrary` turns any JSON
 * into a well-formed library (unknown or malformed entries are dropped).
 */
import {
  ATTRIBUTE_GROUPS,
  attributeGroup,
  clipHasGroup,
  extractGroup,
  pasteAttributes,
  type AttributeGroupData,
  type AttributeGroupId,
  type AttributeSnapshot
} from '../timeline/attributes'
import { TimelineError } from '../timeline/operations'
import type { Clip, EffectType, Id, Project, TextProps } from '../model/types'
import { effectDef } from '../effects/catalog'
import { createAudioProps } from '../model/factories'
import { validateProject } from '../model/validate'

/** Library tabs that support favourites and recents. */
export type LibraryKind = 'effect' | 'filter' | 'transition' | 'sticker' | 'textTemplate' | 'sound' | 'animation'
export const LIBRARY_KINDS: readonly LibraryKind[] = ['effect', 'filter', 'transition', 'sticker', 'textTemplate', 'sound', 'animation']

/** Kinds of saved presets and the attribute groups each one captures. */
export type PresetKind = 'effects' | 'animation' | 'audio'
export const PRESET_GROUPS: Record<PresetKind, readonly AttributeGroupId[]> = {
  effects: ['effects', 'filter'],
  animation: ['animation'],
  audio: ['audio']
}
export const PRESET_KIND_LABEL: Record<PresetKind, string> = { effects: 'Effects & filter', animation: 'Animation', audio: 'Audio' }

export interface UserPreset {
  id: string
  name: string
  kind: PresetKind
  createdAt: string
  /** Groups captured from the source clip (attribute-group data). */
  groups: Partial<Record<AttributeGroupId, AttributeGroupData>>
  /** Length of the source clip (keyframes are clip-local). */
  sourceDuration: number
}

export interface BrandLogo {
  id: string
  name: string
  /** Absolute path of the image file. */
  path: string
}

export interface BrandKit {
  /** "#rrggbb" colours. */
  colors: string[]
  /** Font family names. */
  fonts: string[]
  logos: BrandLogo[]
}

/** Text style fields that "Set as default" stores (everything but the words). */
export type DefaultTextStyle = Partial<Omit<TextProps, 'content' | 'words'>>

export interface UserLibrary {
  version: 1
  favorites: Partial<Record<LibraryKind, string[]>>
  /** Most recent first. */
  recents: Partial<Record<LibraryKind, string[]>>
  presets: UserPreset[]
  brand: BrandKit
  /** Colours picked recently in any colour field, most recent first. */
  recentColors: string[]
  /** Style of new "Default text" clips (null = the built-in default). */
  defaultTextStyle: DefaultTextStyle | null
}

export const MAX_RECENTS = 12
export const MAX_RECENT_COLORS = 10
export const MAX_FAVORITES = 500
export const MAX_PRESETS = 300
export const MAX_BRAND_COLORS = 40
export const MAX_BRAND_FONTS = 20
export const MAX_BRAND_LOGOS = 40
export const MAX_NAME = 80
const MAX_ID = 600

export function emptyUserLibrary(): UserLibrary {
  return { version: 1, favorites: {}, recents: {}, presets: [], brand: { colors: [], fonts: [], logos: [] }, recentColors: [], defaultTextStyle: null }
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown, max = MAX_ID): string | null => (typeof v === 'string' && v.length > 0 && v.length <= max && !v.includes('\0') ? v : null)

/** "#rrggbb" (lower case) or null. Accepts "#rgb" and missing "#". */
export function normalizeHex(v: unknown): string | null {
  if (typeof v !== 'string') return null
  let s = v.trim().toLowerCase()
  if (!s.startsWith('#')) s = `#${s}`
  if (/^#[0-9a-f]{3}$/.test(s)) s = `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`
  return /^#[0-9a-f]{6}$/.test(s) ? s : null
}

function idList(v: unknown, max: number): string[] {
  if (!Array.isArray(v)) return []
  const out: string[] = []
  for (const x of v) {
    const s = str(x)
    if (s && !out.includes(s)) out.push(s)
    if (out.length >= max) break
  }
  return out
}

function kindMap(v: unknown, max: number): Partial<Record<LibraryKind, string[]>> {
  const out: Partial<Record<LibraryKind, string[]>> = {}
  if (!isObj(v)) return out
  for (const k of LIBRARY_KINDS) {
    const list = idList(v[k], max)
    if (list.length) out[k] = list
  }
  return out
}

const GROUP_FIELDS = new Map(ATTRIBUTE_GROUPS.map((g) => [g.id, new Set(g.fields)]))

/** Keep only the group's own fields and well-formed keyframes. */
function parseGroupData(id: AttributeGroupId, v: unknown): AttributeGroupData | null {
  if (!isObj(v) || !isObj(v.values)) return null
  const fields = GROUP_FIELDS.get(id)!
  const values: Record<string, unknown> = {}
  for (const [k, val] of Object.entries(v.values)) if (fields.has(k) && val !== undefined) values[k] = val
  const absent = Array.isArray(v.absent) ? v.absent.filter((f): f is string => typeof f === 'string' && fields.has(f)) : []
  // Shape checks for the groups presets use (the rest is checked on apply by validateProject).
  if (id === 'effects') {
    const fx = values['visual.effects']
    if (fx !== undefined && !(Array.isArray(fx) && fx.every((e) => isObj(e) && typeof e.id === 'string' && typeof e.type === 'string' && !!effectDef(e.type as EffectType) && isObj(e.params) && Object.values(e.params).every((n) => typeof n === 'number' && Number.isFinite(n))))) return null
  }
  if (id === 'audio' && values.audio !== undefined) {
    if (!(isObj(values.audio) && typeof values.audio.volume === 'number' && Number.isFinite(values.audio.volume))) return null
    // Fields added after the preset was saved get their defaults.
    values.audio = { ...createAudioProps(), ...values.audio }
  }
  if (id === 'animation') {
    for (const f of ['visual.animationIn', 'visual.animationOut', 'visual.animationLoop']) {
      const a = values[f]
      if (a != null && !(isObj(a) && typeof a.preset === 'string' && typeof a.duration === 'number' && Number.isFinite(a.duration))) return null
    }
  }
  const keyframes: AttributeGroupData['keyframes'] = {}
  const g = attributeGroup(id)
  if (isObj(v.keyframes)) {
    for (const [path, keys] of Object.entries(v.keyframes)) {
      if (!g.keyframePrefixes.some((pre) => path === pre || path.startsWith(`${pre}.`))) continue
      if (!Array.isArray(keys)) continue
      const ok = keys.filter((k) => isObj(k) && typeof k.time === 'number' && Number.isFinite(k.time) && typeof k.value === 'number' && Number.isFinite(k.value))
      if (ok.length) keyframes[path] = ok as unknown as AttributeGroupData['keyframes'][string]
    }
  }
  return { values, absent, keyframes }
}

export function parseUserPreset(v: unknown): UserPreset | null {
  if (!isObj(v)) return null
  const id = str(v.id, 100)
  const name = typeof v.name === 'string' ? v.name.trim().slice(0, MAX_NAME) : ''
  const kind = (Object.keys(PRESET_GROUPS) as PresetKind[]).find((k) => k === v.kind)
  if (!id || !name || !kind || !isObj(v.groups)) return null
  const groups: UserPreset['groups'] = {}
  for (const g of PRESET_GROUPS[kind]) {
    if (!(g in v.groups)) continue
    const d = parseGroupData(g, v.groups[g])
    if (!d) return null
    groups[g] = d
  }
  if (!Object.keys(groups).length) return null
  const createdAt = typeof v.createdAt === 'string' && v.createdAt.length < 40 ? v.createdAt : new Date(0).toISOString()
  const dur = typeof v.sourceDuration === 'number' && Number.isFinite(v.sourceDuration) && v.sourceDuration > 0 ? Math.round(v.sourceDuration) : 1
  return { id, name, kind, createdAt, groups, sourceDuration: dur }
}

const TEXT_STYLE_KEYS: readonly (keyof DefaultTextStyle)[] = ['fontFamily', 'fontSize', 'fontWeight', 'italic', 'underline', 'color', 'align', 'letterSpacing', 'lineHeight', 'stroke', 'background', 'shadow']

/** Keep known text style keys with values of the right type. */
export function sanitizeTextStyle(v: unknown): DefaultTextStyle | null {
  if (!isObj(v)) return null
  const out: Record<string, unknown> = {}
  for (const k of TEXT_STYLE_KEYS) {
    const val = v[k]
    if (val === undefined) continue
    switch (k) {
      case 'fontFamily':
        if (str(val, 200)) out[k] = val
        break
      case 'fontSize':
        if (typeof val === 'number' && val > 0 && val <= 2) out[k] = val
        break
      case 'fontWeight':
        if (typeof val === 'number' && val >= 100 && val <= 1000) out[k] = val
        break
      case 'letterSpacing':
      case 'lineHeight':
        if (typeof val === 'number' && Number.isFinite(val) && Math.abs(val) <= 10) out[k] = val
        break
      case 'italic':
      case 'underline':
        if (typeof val === 'boolean') out[k] = val
        break
      case 'color': {
        const c = normalizeHex(val)
        if (c) out[k] = c
        break
      }
      case 'align':
        if (val === 'left' || val === 'center' || val === 'right') out[k] = val
        break
      default:
        // stroke / background / shadow: objects with an enabled flag and a colour.
        if (isObj(val) && typeof val.enabled === 'boolean' && normalizeHex(val.color)) out[k] = { ...val, color: normalizeHex(val.color) }
    }
  }
  return Object.keys(out).length ? (out as DefaultTextStyle) : null
}

/** Any JSON -> a valid library. */
export function sanitizeUserLibrary(raw: unknown): UserLibrary {
  const lib = emptyUserLibrary()
  if (!isObj(raw)) return lib
  lib.favorites = kindMap(raw.favorites, MAX_FAVORITES)
  lib.recents = kindMap(raw.recents, MAX_RECENTS)
  if (Array.isArray(raw.presets)) {
    const seen = new Set<string>()
    for (const p of raw.presets) {
      const ok = parseUserPreset(p)
      if (ok && !seen.has(ok.id)) {
        seen.add(ok.id)
        lib.presets.push(ok)
      }
      if (lib.presets.length >= MAX_PRESETS) break
    }
  }
  if (isObj(raw.brand)) {
    const b = raw.brand
    lib.brand.colors = Array.isArray(b.colors) ? [...new Set(b.colors.map(normalizeHex).filter((c): c is string => !!c))].slice(0, MAX_BRAND_COLORS) : []
    lib.brand.fonts = idList(Array.isArray(b.fonts) ? b.fonts.map((f) => (typeof f === 'string' ? f.trim() : f)) : [], MAX_BRAND_FONTS).filter((f) => f.length <= 200)
    if (Array.isArray(b.logos)) {
      for (const l of b.logos) {
        if (!isObj(l)) continue
        const id = str(l.id, 100)
        const path = str(l.path, 4096)
        const name = typeof l.name === 'string' && l.name.trim() ? l.name.trim().slice(0, MAX_NAME) : path?.split(/[\\/]/).pop() ?? ''
        if (id && path && !lib.brand.logos.some((x) => x.id === id || x.path === path)) lib.brand.logos.push({ id, name, path })
        if (lib.brand.logos.length >= MAX_BRAND_LOGOS) break
      }
    }
  }
  lib.recentColors = Array.isArray(raw.recentColors) ? [...new Set(raw.recentColors.map(normalizeHex).filter((c): c is string => !!c))].slice(0, MAX_RECENT_COLORS) : []
  lib.defaultTextStyle = sanitizeTextStyle(raw.defaultTextStyle)
  return lib
}

// ---------------------------------------------------------------------------
// Favourites and recents (return new objects; the caller stores them)
// ---------------------------------------------------------------------------

export function isFavorite(lib: UserLibrary, kind: LibraryKind, id: string): boolean {
  return !!lib.favorites[kind]?.includes(id)
}

export function toggleFavorite(lib: UserLibrary, kind: LibraryKind, id: string, on = !isFavorite(lib, kind, id)): UserLibrary {
  if (!str(id)) return lib
  const cur = lib.favorites[kind] ?? []
  const next = on ? (cur.includes(id) ? cur : [...cur, id].slice(-MAX_FAVORITES)) : cur.filter((x) => x !== id)
  return { ...lib, favorites: { ...lib.favorites, [kind]: next } }
}

/** Put `id` first in the kind's recents (capped at MAX_RECENTS). */
export function pushRecent(lib: UserLibrary, kind: LibraryKind, id: string): UserLibrary {
  if (!str(id)) return lib
  const cur = lib.recents[kind] ?? []
  if (cur[0] === id) return lib
  return { ...lib, recents: { ...lib.recents, [kind]: [id, ...cur.filter((x) => x !== id)].slice(0, MAX_RECENTS) } }
}

/**
 * Filter a list of library items by a chip choice: 'favorites' keeps starred
 * items (list order), 'recent' keeps recently used ones (most recent first).
 */
export function filterByChip<T>(items: readonly T[], keyOf: (t: T) => string, chip: 'favorites' | 'recent', lib: UserLibrary, kind: LibraryKind): T[] {
  if (chip === 'favorites') {
    const fav = new Set(lib.favorites[kind] ?? [])
    return items.filter((t) => fav.has(keyOf(t)))
  }
  const order = lib.recents[kind] ?? []
  const byKey = new Map(items.map((t) => [keyOf(t), t]))
  return order.map((k) => byKey.get(k)).filter((t): t is T => t !== undefined)
}

export function pushRecentColor(lib: UserLibrary, color: string): UserLibrary {
  const c = normalizeHex(color)
  if (!c || lib.recentColors[0] === c) return lib
  return { ...lib, recentColors: [c, ...lib.recentColors.filter((x) => x !== c)].slice(0, MAX_RECENT_COLORS) }
}

// ---------------------------------------------------------------------------
// Brand kit
// ---------------------------------------------------------------------------

export function addBrandColor(lib: UserLibrary, color: string): UserLibrary {
  const c = normalizeHex(color)
  if (!c) throw new Error('Enter a colour like #FFCC00')
  if (lib.brand.colors.includes(c)) return lib
  if (lib.brand.colors.length >= MAX_BRAND_COLORS) throw new Error(`The brand kit holds up to ${MAX_BRAND_COLORS} colours`)
  return { ...lib, brand: { ...lib.brand, colors: [...lib.brand.colors, c] } }
}

export function removeBrandColor(lib: UserLibrary, color: string): UserLibrary {
  const c = normalizeHex(color)
  return { ...lib, brand: { ...lib.brand, colors: lib.brand.colors.filter((x) => x !== c) } }
}

export function addBrandFont(lib: UserLibrary, family: string): UserLibrary {
  const f = family.trim()
  if (!f || f.length > 200) throw new Error('Choose a font')
  if (lib.brand.fonts.includes(f)) return lib
  if (lib.brand.fonts.length >= MAX_BRAND_FONTS) throw new Error(`The brand kit holds up to ${MAX_BRAND_FONTS} fonts`)
  return { ...lib, brand: { ...lib.brand, fonts: [...lib.brand.fonts, f] } }
}

export function removeBrandFont(lib: UserLibrary, family: string): UserLibrary {
  return { ...lib, brand: { ...lib.brand, fonts: lib.brand.fonts.filter((x) => x !== family) } }
}

export function addBrandLogo(lib: UserLibrary, logo: BrandLogo): UserLibrary {
  if (!str(logo.id, 100) || !str(logo.path, 4096)) throw new Error('Invalid logo')
  if (lib.brand.logos.some((l) => l.path === logo.path)) return lib
  if (lib.brand.logos.length >= MAX_BRAND_LOGOS) throw new Error(`The brand kit holds up to ${MAX_BRAND_LOGOS} logos`)
  return { ...lib, brand: { ...lib.brand, logos: [...lib.brand.logos, { ...logo, name: logo.name.slice(0, MAX_NAME) || 'Logo' }] } }
}

export function removeBrandLogo(lib: UserLibrary, id: string): UserLibrary {
  return { ...lib, brand: { ...lib.brand, logos: lib.brand.logos.filter((l) => l.id !== id) } }
}

/** Font list with the brand fonts first (those installed), then the rest without duplicates. */
export function fontsWithBrandFirst(all: readonly string[], brand: readonly string[]): { brand: string[]; rest: string[] } {
  const b = brand.filter((f) => all.includes(f))
  const set = new Set(b)
  return { brand: b, rest: all.filter((f) => !set.has(f)) }
}

// ---------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------

/** Preset kinds a clip can be saved as / receive. */
export function presetKindsFor(c: Clip): PresetKind[] {
  return (Object.keys(PRESET_GROUPS) as PresetKind[]).filter((k) => PRESET_GROUPS[k].some((g) => clipHasGroup(c, g)))
}

/** Capture a preset of `kind` from a clip (throws when the clip has none of its groups). */
export function capturePreset(c: Clip, kind: PresetKind, name: string, id: string, now = new Date().toISOString()): UserPreset {
  const groups: UserPreset['groups'] = {}
  for (const g of PRESET_GROUPS[kind]) {
    const d = extractGroup(c, g)
    if (d) groups[g] = d
  }
  if (!Object.keys(groups).length) throw new TimelineError(`${c.type} clips have no ${PRESET_KIND_LABEL[kind].toLowerCase()} settings`)
  const n = name.trim().slice(0, MAX_NAME) || PRESET_KIND_LABEL[kind]
  return { id, name: n, kind, createdAt: now, groups, sourceDuration: c.duration }
}

/** Apply a preset to clips (one recipe = one undo step). Returns the changed clip ids. */
export function applyPreset(p: Project, clipIds: readonly Id[], preset: UserPreset): Id[] {
  const snap: AttributeSnapshot = { sourceClipId: '', sourceType: 'video', sourceName: preset.name, sourceDuration: preset.sourceDuration, groups: preset.groups }
  const groups = Object.keys(preset.groups) as AttributeGroupId[]
  const before = validateProject(p).length
  const changed = pasteAttributes(p, clipIds, snap, groups).changed
  // A preset file edited by hand must not leave a broken project behind (the edit is rolled back).
  if (validateProject(p).length > before) throw new TimelineError(`The preset “${preset.name}” has invalid values`)
  return changed
}

export function addPreset(lib: UserLibrary, preset: UserPreset): UserLibrary {
  const ok = parseUserPreset(preset)
  if (!ok) throw new Error('That preset is not valid')
  const rest = lib.presets.filter((x) => x.id !== ok.id)
  if (rest.length >= MAX_PRESETS) throw new Error(`You can keep up to ${MAX_PRESETS} presets`)
  return { ...lib, presets: [...rest, ok] }
}

export function renamePreset(lib: UserLibrary, id: string, name: string): UserLibrary {
  const n = name.trim().slice(0, MAX_NAME)
  if (!n) throw new Error('Enter a name')
  return { ...lib, presets: lib.presets.map((x) => (x.id === id ? { ...x, name: n } : x)) }
}

export function removePreset(lib: UserLibrary, id: string): UserLibrary {
  return { ...lib, presets: lib.presets.filter((x) => x.id !== id) }
}

export function presetsOfKind(lib: UserLibrary, kind: PresetKind): UserPreset[] {
  return lib.presets.filter((x) => x.kind === kind)
}

// ---------------------------------------------------------------------------
// Default text style
// ---------------------------------------------------------------------------

/** The style part of a text clip, for "Set as default". */
export function textStyleOf(t: TextProps): DefaultTextStyle {
  const { content: _c, words: _w, ...style } = t as TextProps & { words?: unknown }
  return sanitizeTextStyle(JSON.parse(JSON.stringify(style))) ?? {}
}

export function setDefaultTextStyle(lib: UserLibrary, style: DefaultTextStyle | null): UserLibrary {
  return { ...lib, defaultTextStyle: style ? sanitizeTextStyle(style) : null }
}
