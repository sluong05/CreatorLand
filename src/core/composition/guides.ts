/**
 * KB-034 player guides: lines dragged out of the player rulers, stored in the
 * project (`settings.guides`, normalized 0..1 so they survive a canvas size
 * change). Layers snap to them while moving on the canvas.
 * The mutators MUTATE the project (run inside editorStore.apply).
 */
import { createId } from '../model/ids'
import type { CanvasGuide, Id, Project, ProjectSettings } from '../model/types'

/** Most guides a project keeps. */
export const MAX_GUIDES = 50

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

export function addGuide(p: Project, axis: 'x' | 'y', pos: number): CanvasGuide {
  if (!Number.isFinite(pos)) throw new Error('Guide position must be a number')
  const list = (p.settings.guides ??= [])
  if (list.length >= MAX_GUIDES) throw new Error(`A project can have up to ${MAX_GUIDES} guides`)
  const g: CanvasGuide = { id: createId('gde'), axis, pos: clamp01(pos) }
  list.push(g)
  return g
}

export function moveGuide(p: Project, id: Id, pos: number): void {
  const g = p.settings.guides?.find((x) => x.id === id)
  if (!g || !Number.isFinite(pos)) return
  g.pos = clamp01(pos)
}

export function removeGuide(p: Project, id: Id): void {
  if (!p.settings.guides) return
  p.settings.guides = p.settings.guides.filter((g) => g.id !== id)
  if (!p.settings.guides.length) delete p.settings.guides
}

export function clearGuides(p: Project): void {
  delete p.settings.guides
}

/** Guide positions in canvas px, for snapping (core/composition/canvasEdit.ts snapMove). */
export function guideSnapTargets(s: Pick<ProjectSettings, 'guides' | 'width' | 'height'>): { xs: number[]; ys: number[] } {
  const xs: number[] = []
  const ys: number[] = []
  for (const g of s.guides ?? []) (g.axis === 'x' ? xs : ys).push(g.pos * (g.axis === 'x' ? s.width : s.height))
  return { xs, ys }
}

/** Keep only well-formed guides (project load). */
export function sanitizeGuides(raw: unknown): CanvasGuide[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out = raw
    .filter((g): g is CanvasGuide => !!g && typeof g === 'object' && typeof g.id === 'string' && (g.axis === 'x' || g.axis === 'y') && Number.isFinite(g.pos))
    .slice(0, MAX_GUIDES)
    .map((g) => ({ id: g.id, axis: g.axis, pos: clamp01(g.pos) }))
  return out.length ? out : undefined
}
