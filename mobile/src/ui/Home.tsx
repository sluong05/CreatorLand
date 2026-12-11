import { useState } from 'react'
import { Plus, Trash2, Film } from 'lucide-react'
import { formatDuration } from '@core/model/time'
import { deleteProject, listProjects } from '../projects'
import { Toasts } from './toast'

export function Home({ onNew, onOpen }: { onNew: () => void; onOpen: (id: string) => void }) {
  const [projects, setProjects] = useState(listProjects)
  return (
    <div className="m-home">
      <header className="m-home__head">
        <div className="m-brand">
          Creator<span className="m-brand__accent">Land</span>
        </div>
      </header>
      <button type="button" className="m-new" onClick={onNew} data-testid="m-new-project">
        <Plus size={28} />
        <span>New project</span>
      </button>
      <h2 className="m-home__title">Projects</h2>
      {!projects.length && <p className="m-empty">Your edits will show up here.</p>}
      <ul className="m-projects">
        {projects.map((p) => (
          <li key={p.id} className="m-project">
            <button type="button" className="m-project__open" onClick={() => onOpen(p.id)} data-testid="m-project">
              <span className="m-project__icon">
                <Film size={20} />
              </span>
              <span className="m-project__text">
                <span className="m-project__name">{p.name}</span>
                <span className="m-project__meta">
                  {formatDuration(p.duration)} · {new Date(p.updatedAt).toLocaleDateString()}
                </span>
              </span>
            </button>
            <button
              type="button"
              className="m-icon-btn"
              aria-label={`Delete ${p.name}`}
              onClick={() => {
                if (!window.confirm(`Delete “${p.name}”? Your original photos and videos are not affected.`)) return
                deleteProject(p.id)
                setProjects(listProjects())
              }}
            >
              <Trash2 size={18} />
            </button>
          </li>
        ))}
      </ul>
      <Toasts />
    </div>
  )
}
