/** Export UI state: dialog visibility, live jobs (from main), history, capabilities. */
import { create } from 'zustand'
import type { ExportCapabilities, ExportJob } from '@shared/export'
import { api } from '../../platform/api'

interface ExportUiState {
  open: boolean
  tab: 'settings' | 'queue'
  jobs: ExportJob[]
  history: ExportJob[]
  caps: ExportCapabilities | null
  /** A preset the dialog should switch to (File › Export for Reels / TikTok). */
  presetRequest: string | null
  show(tab?: 'settings' | 'queue', presetId?: string): void
  /** Read and clear `presetRequest`. */
  takePresetRequest(): string | null
  hide(): void
  setTab(tab: 'settings' | 'queue'): void
  refresh(): Promise<void>
}

const FINAL = new Set(['done', 'failed', 'cancelled'])

export const useExport = create<ExportUiState>()((set, get) => ({
  open: false,
  tab: 'settings',
  jobs: [],
  history: [],
  caps: null,
  presetRequest: null,
  show(tab = 'settings', presetId) {
    set({ open: true, tab, ...(presetId ? { presetRequest: presetId } : {}) })
    void get().refresh()
    if (!get().caps) void api.export.capabilities().then((caps) => set({ caps }))
  },
  takePresetRequest() {
    const id = get().presetRequest
    if (id) set({ presetRequest: null })
    return id
  },
  hide() {
    set({ open: false })
  },
  setTab(tab) {
    set({ tab })
  },
  async refresh() {
    const { jobs, history } = await api.export.list()
    set({ jobs, history })
  }
}))

let subscribed = false
/** Subscribe once to job updates from main. */
export function subscribeExportUpdates(onFinished?: (job: ExportJob) => void): void {
  if (subscribed) return
  subscribed = true
  void useExport.getState().refresh()
  api.export.onUpdate((job) => {
    const st = useExport.getState()
    if (FINAL.has(job.state)) {
      useExport.setState({ jobs: st.jobs.filter((j) => j.id !== job.id), history: [job, ...st.history.filter((h) => h.id !== job.id)] })
      onFinished?.(job)
    } else {
      const exists = st.jobs.some((j) => j.id === job.id)
      useExport.setState({ jobs: exists ? st.jobs.map((j) => (j.id === job.id ? job : j)) : [...st.jobs, job] })
    }
  })
}
