import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app/App'
import { exportWorkerJobId, runExportWorker } from './features/export/exportWorker'
import './styles/global.css'
import './styles/projectTools.css'

const exportJob = exportWorkerJobId()
if (exportJob) {
  // Hidden export worker window: no UI, just the render pipeline.
  void runExportWorker(exportJob)
} else {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
}
