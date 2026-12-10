import { useEffect, useMemo, useState } from 'react'
import { FILTER_CATEGORIES, FILTER_PRESETS, USER_LUT_PREFIX, presetLut, type FilterCategory } from '@core/effects/filters'
import { parseLutFile, type Lut } from '@core/effects/lut'
import type { PackInfo } from '@shared/ipc'
import { api } from '../../platform/api'
import { useEditor } from '../../state/editor'
import { setFilterOnSelection, setFilterRecipe } from './apply'
import { filterThumb } from './thumbs'
import { useDerivedThumb, useLiveThumbSource, type ThumbSource } from './liveThumbs'
import { useHoverPreview } from './PreviewCard'
import { CategoryChips, Card, SearchBox, useCategory } from './LibraryGrid'
import { clearUserLuts, getLut } from './lutStore'
import { PackManager, usePacks } from './packs'
import { assetDragProps } from './assetDrag'

function lutId(pack: string, file: string) {
  return `${USER_LUT_PREFIX}${pack}/${file}`
}

/** A filter card: thumbnail from the user's clip, hover previews it in the player. */
function FilterCard({ id, name, lut, src, active, testId }: { id: string | null; name: string; lut: Lut | null | undefined; src: ThumbSource | null; active: boolean; testId: string }) {
  const { onHover } = useHoverPreview(`filter:${id ?? 'none'}`, (p, ids) => setFilterRecipe(p, ids, id), false)
  // lut undefined = still loading (user LUT): wait for it before drawing a thumbnail.
  const thumb = useDerivedThumb(`lut:${id ?? 'none'}:${lut === undefined ? 'pending' : 'ready'}`, lut === undefined ? null : src, (img) => filterThumb(img, lut ?? null))
  return <Card title={name} thumb={thumb} active={active} onClick={() => setFilterOnSelection(id, name)} onHover={onHover} testId={testId} drag={assetDragProps({ kind: 'filter', id, name })} />
}

function UserLutCard({ pack, file, active, src }: { pack: string; file: string; active: boolean; src: ThumbSource | null }) {
  const id = lutId(pack, file)
  const [lut, setLut] = useState<Lut | null | undefined>()
  useEffect(() => {
    let alive = true
    void api.library.readLut(id).then((r) => {
      if (!alive) return
      try {
        setLut(r.ok ? parseLutFile(r.value, id) : null)
      } catch {
        setLut(null) // invalid file: plain thumbnail
      }
    })
    // The renderer needs the LUT loaded too, for the hover preview.
    getLut(id)
    return () => {
      alive = false
    }
  }, [id])
  const name = file.replace(/\.(cube|3dl)$/i, '')
  return <FilterCard id={id} name={name} lut={lut} src={src} active={active} testId={`lut-${name}`} />
}

export function FiltersTab() {
  const [cat, setCat] = useCategory<FilterCategory>()
  const [q, setQ] = useState('')
  const packs = usePacks('luts')
  const src = useLiveThumbSource()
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
        <FilterCard id={null} name="None" lut={null} src={src} active={current === null} testId="filter-none" />
        {items.map((f) => (
          <FilterCard key={f.id} id={f.id} name={f.name} lut={presetLut(f.id, 17)} src={src} active={current === f.id} testId={`filter-${f.id}`} />
        ))}
      </div>
      <PackManager
        kind="luts"
        title="My LUTs (.cube, .3dl)"
        empty="Import .cube or .3dl LUTs from Resolve, Premiere, or any LUT pack. They are copied into your CreatorLand library."
        packs={packs}
        onChanged={() => clearUserLuts()}
        render={(p: PackInfo) => (
          <div className="fx-grid">
            {p.files.map((f) => (
              <UserLutCard key={f.path} pack={p.name} file={f.name} active={current === lutId(p.name, f.name)} src={src} />
            ))}
          </div>
        )}
      />
    </div>
  )
}
