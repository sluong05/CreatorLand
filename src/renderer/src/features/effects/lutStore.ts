/**
 * Resolves FilterRef preset ids to LUTs for the compositor.
 * Built-in looks are baked synchronously (and cached) from core; imported
 * `.cube` / `.3dl` LUTs (`user:#<uuid>` stable ids, or legacy `user:<pack>/<file>`)
 * are read once through IPC and cached, with a content hash for render-cache keys.
 * Live preview draws without a LUT until it loads (then invalidates); export
 * awaits `ensureLuts()` in FrameRenderer.prepare so every frame is exact.
 */
import { isUserLut, presetLut } from '@core/effects/filters'
import { parseLutFile, type Lut } from '@core/effects/lut'
import type { Clip, Project } from '@core/model/types'
import { sha256Hex } from '@core/render/renderCache'
import { api } from '../../platform/api'

const user = new Map<string, Lut | null>()
const pending = new Map<string, Promise<Lut | null>>()
const failures = new Map<string, string>()
/** Content hash of each loaded user LUT (CO-011: render-cache keys follow the file, not its name). */
const hashes = new Map<string, string>()
const listeners = new Set<() => void>()

export function onLutLoaded(cb: () => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

function load(id: string): Promise<Lut | null> {
  let p = pending.get(id)
  if (!p) {
    p = api.library
      .readLut(id)
      .then(async (r) => {
        if (!r.ok) throw new Error(r.error)
        const lut = parseLutFile(r.value, id)
        failures.delete(id)
        hashes.set(id, await sha256Hex(r.value))
        return lut
      })
      .catch((e) => {
        hashes.delete(id)
        failures.set(id, e instanceof Error ? e.message : String(e))
        return null
      })
      .then((lut) => {
        user.set(id, lut)
        pending.delete(id)
        for (const l of listeners) l()
        return lut
      })
    pending.set(id, p)
  }
  return p
}

/** LUT for a preset id, or null (unknown, failed, or still loading). */
export function getLut(presetId: string): Lut | null {
  if (!isUserLut(presetId)) return presetLut(presetId)
  if (user.has(presetId)) return user.get(presetId) ?? null
  void load(presetId)
  return null
}

/** Why an imported LUT is unavailable (e.g. file removed from the library). */
export function lutError(presetId: string): string | null {
  return failures.get(presetId) ?? null
}

/** Imported LUT ids used anywhere in the project, including inside compound clips. */
export function projectUserLuts(project: Pick<Project, 'clips' | 'sequences'>): string[] {
  const ids = new Set<string>()
  const scan = (clips: Record<string, Clip>) => {
    for (const c of Object.values(clips)) {
      if (c.type === 'audio') continue
      for (const ref of [c.visual.filter, c.visual.lut]) if (ref && isUserLut(ref.presetId)) ids.add(ref.presetId)
    }
  }
  scan(project.clips)
  for (const s of Object.values(project.sequences ?? {})) scan(s.clips)
  return [...ids].sort()
}

/** Load every imported LUT the project uses, compound clips included (export calls this before rendering). */
export async function ensureLuts(project: Project): Promise<void> {
  await Promise.all(projectUserLuts(project).filter((id) => !user.has(id)).map(load))
}

/**
 * Identity of the imported LUT files the project uses: id -> content hash
 * (or 'missing'). Part of render-cache keys, so replacing a LUT file under
 * the same name never reuses stale cached frames. Call after `ensureLuts`.
 */
export function lutIdentity(project: Project): Record<string, string> {
  const out: Record<string, string> = {}
  for (const id of projectUserLuts(project)) out[id] = hashes.get(id) ?? (user.has(id) ? 'missing' : 'pending')
  return out
}


/** Forget cached user LUTs (after a pack is removed or re-imported). */
export function clearUserLuts(): void {
  user.clear()
  failures.clear()
  hashes.clear()
  // Redraw: clips using a removed or renamed LUT reload it (and show "LUT unavailable").
  for (const l of listeners) l()
}
