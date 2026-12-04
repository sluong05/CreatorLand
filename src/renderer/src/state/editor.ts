/**
 * React binding for the core editor store. There is exactly one editor store
 * per window; import `editorStore` for imperative access (commands, event
 * handlers) and `useEditor(selector)` inside components.
 */
import { useStore } from 'zustand'
import { createEditorStore, type EditorState } from '@core/store/editorStore'

export const editorStore = createEditorStore()

export function useEditor<T>(selector: (s: EditorState) => T): T {
  return useStore(editorStore, selector)
}

// Expose for debugging in DevTools (dev builds only).
if (import.meta.env.DEV) (window as unknown as { __editor: typeof editorStore }).__editor = editorStore
