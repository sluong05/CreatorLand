import { useEffect, useMemo, useState } from 'react'
import { FILTER_CATEGORIES, FILTER_PRESETS, USER_LUT_PREFIX, presetLut, type FilterCategory } from '@core/effects/filters'
import { parseCube } from '@core/effects/lut'
import type { PackInfo } from '@shared/ipc'
import { api } from '../../platform/api'
import { useEditor } from '../../state/editor'
import { setFilterOnSelection } from './apply'
import { filterThumb, sampleThumb } from './thumbs'
import { CategoryChips, Card, SearchBox, useCategory } from './LibraryGrid'
import { clearUserLuts } from './lutStore'
import { PackManager, usePacks } from './packs'

function lutId(pack: string, file: string) {
  return `${USER_LUT_PREFIX}${pack}/${file}`
}

function UserLutCard({ pack, file, active }: { pack: string; file: string; active: boolean }) {
  const id = lutId(pack, file)
  const [thumb, setThumb] = useState<string | undefined>()
  useEffect(() => {
    let alive = true
    void api.library.readLut(id).then((r) => {
      if (!alive || !r.ok) return
      try {
        setThumb(filterThumb(id, parseCube(r.value)))
      } catch {
        /* invalid file: no thumbnail */
      }
    })
    return () => {
      alive = false
    }
  }, [id])
  const name = file.replace(/\.cube$/i, '')
  return <Card title={name} thumb={thumb} active={active} onClick={() => setFilterOnSelection(id, name)} testId={`lut-${name}`} />
}

export function FiltersTab() {
  const [cat, setCat] = useCategory<FilterCategory>()
  const [q, setQ] = useState('')
  const packs = usePacks('luts')
  const current = useEditor((s) => {
    const id = s.selection.clipIds[0]
    const c = id ? s.project.clips[id] : undefined
    return c && c.type !== 'audio' ? (c.visual.filter?.presetId ?? null) : undefined
  })
  const items = useMemo(
    () => FILTER_PRESETS.filter((f) => (cat === 'all' || f.category === cat) && (!q || f.name.toLowerCase().includes(q.toLowerCase()))),
    [cat, q]
  )
  return (
    <div className="fx-tab">
      <SearchBox value={q} onChange={setQ} placeholder="Search filters" />
      <CategoryChips items={FILTER_CATEGORIES} value={cat} onChange={setCat} />
      <div className="fx-grid">
        <Card title="None" thumb={sampleThumb()} active={current === null} onClick={() => setFilterOnSelection(null, 'None')} testId="filter-none" />
        {items.map((f) => (
          <Card key={f.id} title={f.name} thumb={filterThumb(f.id, presetLut(f.id, 17))} active={current === f.id} onClick={() => setFilterOnSelection(f.id, f.name)} testId={`filter-${f.id}`} />
        ))}
      </div>
      <PackManager
        kind="luts"
        title="My LUTs (.cube)"
        empty="Import .cube LUTs from Resolve, Premiere, or any LUT pack. They are copied into your CreatorLand library."
        packs={packs}
        onChanged={() => clearUserLuts()}
        render={(p: PackInfo) => (
          <div className="fx-grid">
            {p.files.map((f) => (
              <UserLutCard key={f.path} pack={p.name} file={f.name} active={current === lutId(p.name, f.name)} />
            ))}
          </div>
        )}
      />
    </div>
  )
}
