/**
 * Snapshot-based undo history. Snapshots are immutable project objects produced
 * by immer, so consecutive snapshots share all unchanged structure and memory
 * cost is proportional to what each edit touched.
 */
export interface HistoryEntry<T> {
  state: T
  label: string
}

export interface HistoryState<T> {
  past: HistoryEntry<T>[]
  future: HistoryEntry<T>[]
  /** mergeKey of the most recent commit; consecutive commits with the same key collapse into one undo step. */
  lastMergeKey: string | null
}

export const MAX_HISTORY = 300

export function emptyHistory<T>(): HistoryState<T> {
  return { past: [], future: [], lastMergeKey: null }
}

/**
 * Record that `prev` is being replaced by a new state. Returns the new history.
 * If `mergeKey` matches the previous commit, the earlier snapshot is kept (so a
 * whole drag gesture undoes in one step).
 */
export function pushHistory<T>(h: HistoryState<T>, prev: T, label: string, mergeKey?: string): HistoryState<T> {
  if (mergeKey && h.lastMergeKey === mergeKey && h.past.length > 0) {
    return { past: h.past, future: [], lastMergeKey: mergeKey }
  }
  const past = [...h.past, { state: prev, label }]
  if (past.length > MAX_HISTORY) past.splice(0, past.length - MAX_HISTORY)
  return { past, future: [], lastMergeKey: mergeKey ?? null }
}

export function undoHistory<T>(h: HistoryState<T>, present: T): { history: HistoryState<T>; state: T; label: string } | null {
  const entry = h.past[h.past.length - 1]
  if (!entry) return null
  return {
    state: entry.state,
    label: entry.label,
    history: { past: h.past.slice(0, -1), future: [{ state: present, label: entry.label }, ...h.future], lastMergeKey: null }
  }
}

export function redoHistory<T>(h: HistoryState<T>, present: T): { history: HistoryState<T>; state: T; label: string } | null {
  const entry = h.future[0]
  if (!entry) return null
  return {
    state: entry.state,
    label: entry.label,
    history: { past: [...h.past, { state: present, label: entry.label }], future: h.future.slice(1), lastMergeKey: null }
  }
}
