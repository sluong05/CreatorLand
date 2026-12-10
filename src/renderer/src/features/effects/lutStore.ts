/**
 * Resolves FilterRef preset ids to LUTs for the compositor.
 * Built-in looks are baked synchronously (and cached) from core; imported
 * `.cube` / `.3dl` LUTs (`user:<pack>/<file>`) are read once through IPC and cached.
 * Live preview draws without a LUT until it loads (then invalidates); export
 * awaits `ensureLuts()` in FrameRenderer.prepare so every frame is exact.
 */
import { isUserLut, presetLut } from '@core/effects/filters'
import { parseLutFile, type Lut } from '@core/effects/lut'
import type { Project } from '@core/model/types'
import { api } from '../../platform/api'

const user = new Map<string, Lut | null>()
const pending = new Map<string, Promise<Lut | null>>()
const failures = new Map<string, string>()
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
      .then((r) => {
        if (!r.ok) throw new Error(r.error)
        const lut = parseLutFile(r.value, id)
        failures.delete(id)
        return lut
      })
      .catch((e) => {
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

/** Load every imported LUT the project uses (export calls this before rendering). */
export async function ensureLuts(project: Project): Promise<void> {
  const ids = new Set<string>()
  for (const c of Object.values(project.clips)) {
    if (c.type === 'audio') continue
    for (const ref of [c.visual.filter, c.visual.lut]) if (ref && isUserLut(ref.presetId)) ids.add(ref.presetId)
  }
  await Promise.all([...ids].filter((id) => !user.has(id)).map(load))
}

/** Forget cached user LUTs (after a pack is removed or re-imported). */
export function clearUserLuts(): void {
  user.clear()
  failures.clear()
  // Redraw: clips using a removed or renamed LUT reload it (and show "LUT unavailable").
  for (const l of listeners) l()
}
