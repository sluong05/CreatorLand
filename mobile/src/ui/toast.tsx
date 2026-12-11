import { useSyncExternalStore } from 'react'

let current: { text: string; id: number } | null = null
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setTimeout> | undefined

export function toast(text: string): void {
  current = { text, id: (current?.id ?? 0) + 1 }
  listeners.forEach((l) => l())
  clearTimeout(timer)
  timer = setTimeout(() => {
    current = null
    listeners.forEach((l) => l())
  }, 3500)
}

export function Toasts() {
  const t = useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => current
  )
  return t ? (
    <div className="m-toast" role="status" data-testid="m-toast">
      {t.text}
    </div>
  ) : null
}
