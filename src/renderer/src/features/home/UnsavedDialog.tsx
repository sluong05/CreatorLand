/** "Save changes?" prompt, used only when auto-save is turned off. */
import { answerUnsaved, useSession } from '../../state/session'

export function UnsavedDialog() {
  const prompt = useSession((s) => s.unsavedPrompt)
  if (!prompt) return null
  return (
    <div className="modal-backdrop">
      <div className="modal unsaved-dialog" role="alertdialog" aria-label="Unsaved changes">
        <div className="unsaved-dialog__body">
          <strong>Save changes to “{prompt.name}”?</strong>
          <p>Your changes will be lost if you don’t save them.</p>
        </div>
        <footer className="modal__footer">
          <button type="button" className="btn" onClick={() => answerUnsaved('discard')}>
            Don’t Save
          </button>
          <span style={{ flex: 1 }} />
          <button type="button" className="btn" onClick={() => answerUnsaved('cancel')}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" autoFocus onClick={() => answerUnsaved('save')}>
            Save
          </button>
        </footer>
      </div>
    </div>
  )
}
