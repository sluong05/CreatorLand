import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app/App'
import { exportWorkerJobId, runExportWorker } from './features/export/exportWorker'
import { loadBundledFonts } from './features/text/bundledFonts'
import { renderCacheWorkerJobId, runRenderCacheWorker } from './features/renderCache/renderCacheWorker'
import './styles/global.css'
import './styles/projectTools.css'

// Bundled caption fonts: registered in every window (editor and export worker).
void loadBundledFonts()

const exportJob = exportWorkerJobId()
const renderCacheJob = renderCacheWorkerJobId()
if (exportJob) {
  // Hidden export worker window: no UI, just the render pipeline.
  void runExportWorker(exportJob)
} else if (renderCacheJob) {
  // Hidden render-cache worker window (PF-006): renders heavy timeline segments for the preview.
  void runRenderCacheWorker(renderCacheJob)
} else {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
}
