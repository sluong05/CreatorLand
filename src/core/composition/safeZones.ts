/**
 * Player safe-zone overlays (UI-020). Besides the classic title/action safe
 * areas, three generic layouts show where short-form vertical video apps
 * typically draw their own interface over a full-screen 9:16 video: a column
 * of action buttons on the right, a caption / account block at the bottom and
 * a header strip at the top. The rectangles are approximations drawn for
 * this app (no platform artwork) in normalized canvas units (0..1).
 */
export type SafeZoneId = 'standard' | 'vertical-side' | 'vertical-captions' | 'vertical-header'

export interface SafeZoneRect {
  x: number
  y: number
  w: number
  h: number
  label: string
}

export interface SafeZoneDef {
  id: SafeZoneId
  label: string
  /** Areas covered by app interface (shaded). Empty for 'standard', which draws title/action frames. */
  covered: SafeZoneRect[]
}

export const SAFE_ZONES: readonly SafeZoneDef[] = [
  { id: 'standard', label: 'Title / action safe', covered: [] },
  {
    id: 'vertical-side',
    label: 'Vertical app: side buttons',
    covered: [
      { x: 0, y: 0, w: 1, h: 0.08, label: 'Header' },
      { x: 0.86, y: 0.42, w: 0.14, h: 0.44, label: 'Buttons' },
      { x: 0, y: 0.8, w: 0.84, h: 0.13, label: 'Caption' },
      { x: 0, y: 0.93, w: 1, h: 0.07, label: 'Navigation' }
    ]
  },
  {
    id: 'vertical-captions',
    label: 'Vertical app: large caption',
    covered: [
      { x: 0, y: 0, w: 1, h: 0.1, label: 'Header' },
      { x: 0.87, y: 0.5, w: 0.13, h: 0.38, label: 'Buttons' },
      { x: 0, y: 0.73, w: 0.85, h: 0.2, label: 'Caption' },
      { x: 0, y: 0.93, w: 1, h: 0.07, label: 'Navigation' }
    ]
  },
  {
    id: 'vertical-header',
    label: 'Vertical app: channel bar',
    covered: [
      { x: 0, y: 0, w: 1, h: 0.12, label: 'Header' },
      { x: 0.85, y: 0.45, w: 0.15, h: 0.4, label: 'Buttons' },
      { x: 0, y: 0.82, w: 0.83, h: 0.12, label: 'Channel' },
      { x: 0, y: 0.94, w: 1, h: 0.06, label: 'Progress' }
    ]
  }
]

export function safeZone(id: string | undefined): SafeZoneDef {
  return SAFE_ZONES.find((z) => z.id === id) ?? SAFE_ZONES[0]
}

/** The visible area left for content: the largest rectangle not covered by interface (centre column). */
export function contentSafeRect(z: SafeZoneDef): { x: number; y: number; w: number; h: number } {
  if (!z.covered.length) return { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }
  const top = Math.max(0, ...z.covered.filter((r) => r.y === 0 && r.w >= 1).map((r) => r.h))
  const bottom = Math.min(1, ...z.covered.filter((r) => r.y > 0.5).map((r) => r.y))
  const right = Math.min(1, ...z.covered.filter((r) => r.x > 0.5).map((r) => r.x))
  return { x: 0.04, y: top, w: Math.max(0, right - 0.04), h: Math.max(0, bottom - top) }
}
