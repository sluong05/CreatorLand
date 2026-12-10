import { useUi } from '../state/ui'

export function Toasts() {
  const toasts = useUi((s) => s.toasts)
  const dismiss = useUi((s) => s.dismissToast)
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast--${t.kind}${t.action ? ' toast--action' : ''}`} onClick={() => dismiss(t.id)}>
          <span>{t.message}</span>
          {t.action && (
            <button
              type="button"
              className="toast__action"
              data-testid="toast-action"
              onClick={(e) => {
                e.stopPropagation()
                dismiss(t.id)
                t.action!.run()
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  )
}
