/**
 * UI-016 / UI-025: destructive edits (delete clips, ripple delete, delete a
 * track, remove media, delete a folder) are undoable, so instead of a modal
 * confirmation they show a toast with an Undo button. The button undoes that
 * edit only while it is still the latest one (otherwise ⌘Z is the way back).
 */
import { editorStore } from '../state/editor'
import { toast } from '../state/ui'

/** Show `message` with an Undo button for the edit that was just applied. */
export function toastWithUndo(message: string): void {
  const st = editorStore.getState()
  const revision = st.revision
  const label = st.history.past[st.history.past.length - 1]?.label
  if (!label) return toast(message)
  toast(message, 'info', {
    label: 'Undo',
    run: () => {
      const now = editorStore.getState()
      if (now.revision !== revision) return toast('Other edits came after it: use Undo in the Edit menu to step back', 'info')
      const undone = now.undo()
      if (undone) toast(`Undo ${undone}`)
    }
  })
}

/** Wrap a result: on success show the Undo toast. Returns the result. */
export function withUndoToast<R extends { ok: boolean }>(r: R, message: string): R {
  if (r.ok) toastWithUndo(message)
  return r
}
