/**
 * The bundled sound-effects library (resources/sfx, sounds added with
 * scripts/sfx/add_sounds.py). resources/sfx/LICENSES.md records the source of
 * each file; SfxSource.license says under what terms it ships.
 */

export interface SfxSound {
  id: string
  name: string
  /** Category id (see SfxCatalog.categories). */
  cat: string
  /** Seconds. */
  dur: number
  /** Path relative to the sfx folder, e.g. "whoosh/wz-whoosh-fast-hard.ogg". */
  file: string
  /** Key into SfxCatalog.sources. */
  src: string
  tags: string[]
  desc?: string
  /** Original author, for sources credited per sound (e.g. Freesound CC0). */
  by?: string
  /** Page of the original sound. */
  url?: string
}

export interface SfxSource {
  title: string
  author: string
  url: string
  mirror?: string
  license: string
  licenseUrl: string
}

export interface SfxCatalog {
  version: number
  license: string
  categories: { id: string; label: string }[]
  sources: Record<string, SfxSource>
  sounds: SfxSound[]
}

/** Lower-cased text a sound is searched by. */
export function sfxSearchText(s: SfxSound, extra = ''): string {
  return `${s.name} ${s.tags.join(' ')} ${s.desc ?? ''} ${extra}`.toLowerCase()
}

/** Every word of the query must appear somewhere in the sound's text. */
export function matchesQuery(text: string, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return words.every((w) => text.includes(w))
}
