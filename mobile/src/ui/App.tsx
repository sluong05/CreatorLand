import { useState } from 'react'
import { createProject } from '@core/model/factories'
import { editorStore } from '@renderer/state/editor'
import { Home } from './Home'
import { Editor } from './Editor'
import { loadProject } from '../projects'
import { pickAndImport } from '../importMedia'
import { toast } from './toast'

export function App() {
  const [view, setView] = useState<'home' | 'editor'>('home')

  const newProject = () => {
    const stamp = new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    // The first clip decides the canvas (phone footage → 9:16) and frame rate; the main track stays packed like CapCut.
    editorStore.getState().loadProject(createProject(`Project ${stamp}`, { matchFirstClip: 'format', mainMagnet: true }))
    setView('editor')
    // Straight to the picker (inside the tap, so the browser/iOS allows it).
    void pickAndImport().then((r) => r.errors.forEach((e) => toast(e)))
  }

  const open = async (id: string) => {
    const p = await loadProject(id).catch(() => null)
    if (!p) return toast('This project could not be opened')
    editorStore.getState().loadProject(p)
    setView('editor')
  }

  return view === 'home' ? <Home onNew={newProject} onOpen={(id) => void open(id)} /> : <Editor onClose={() => setView('home')} />
}
