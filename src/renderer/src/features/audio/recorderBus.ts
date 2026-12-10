/**
 * Start/stop requests for the voice-over recorder from outside the Audio tab
 * (timeline toolbar mic button, R shortcut). The recorder may not be mounted
 * yet when the request is made (the tab is switched first), so a request is
 * kept until a recorder picks it up.
 */
type Listener = () => void

let pending = false
const listeners = new Set<Listener>()

export function requestRecorderToggle(): void {
  if (listeners.size) for (const l of listeners) l()
  else pending = true
}

/** A mounted recorder subscribes; a request made before it mounted is delivered at once. */
export function onRecorderToggle(l: Listener): () => void {
  listeners.add(l)
  if (pending) {
    pending = false
    queueMicrotask(l)
  }
  return () => listeners.delete(l)
}
