/**
 * PM-014 undo history: jump several steps at once. Entries are listed newest
 * first; clicking applied entry k (0 = most recent) undoes k + 1 steps, and
 * clicking redo entry k redoes k + 1 steps. Each step is an ordinary undo /
 * redo, so redo still works after a jump.
 */
import type { EditorState } from '@core/store/editorStore'

export function undoSteps(st: Pick<EditorState, 'undo'>, n: number): number {
  let done = 0
  while (done < n && st.undo() !== null) done++
  return done
}

export function redoSteps(st: Pick<EditorState, 'redo'>, n: number): number {
  let done = 0
  while (done < n && st.redo() !== null) done++
  return done
}
