/**
 * Reduced motion for animated cards (PR-019). Normally a card animates while
 * hovered; with reduced motion on it stays still until it is clicked, and stops
 * again when the pointer leaves.
 */
import { useEffect, useState } from 'react'
import { useMotion } from '../features/settings/appPrefs'

export function useCardMotion(hovered: boolean): { animate: boolean; onPointerDown(): void } {
  const reduced = useMotion((s) => s.reduced)
  const [clicked, setClicked] = useState(false)
  useEffect(() => {
    if (!hovered) setClicked(false)
  }, [hovered])
  return { animate: hovered && (!reduced || clicked), onPointerDown: () => setClicked(true) }
}
