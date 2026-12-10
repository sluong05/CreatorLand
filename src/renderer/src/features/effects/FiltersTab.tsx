import { useEffect, useState } from 'react'
import { FILTER_CATEGORIES, FILTER_PRESETS, USER_LUT_PREFIX, presetLut, type FilterCategory } from '@core/effects/filters'
import { parseLutFile, type Lut } from '@core/effects/lut'
import type { PackInfo } from '@shared/ipc'
import { api } from '../../platform/api'
import { useEditor } from '../../state/editor'
import { setFilterOnSelection, setFilterRecipe } from './apply'
import { filterThumb } from './thumbs'
import { useDerivedThumb, useLiveThumbSource, type ThumbSource } from './liveThumbs'
import { useHoverPreview } from './PreviewCard'
import { CategoryChips, Card, ChipEmpty, SearchBox, useCategory, useChipItems } from './LibraryGrid'
import { openContextMenu } from '../../ui/ContextMenu'
import { addAsAdjustmentLayer, applyToMainTrack, libraryMenu, previewUntilInteraction } from './libraryMenu'
import { setFilter } from '@core/effects/operations'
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
  const menu = (e: React.MouseEvent) =>
    openContextMenu(
      e,
      id === null
        ? [{ label: 'Remove filter from selected clips', onSelect: () => setFilterOnSelection(null, name) }]
        : libraryMenu({
            kind: 'filter',
            id,
            name,
            apply: { run: () => setFilterOnSelection(id, name) },
            addToTimeline: { label: 'Add as adjustment layer at playhead', run: () => addAsAdjustmentLayer(`Filter: ${name}`, (p, cid) => setFilter(p, cid, id, 0.8), { kind: 'filter', id }) },
            applyToAll: { run: () => applyToMainTrack(`Filter: ${name}`, (p, ids) => setFilterRecipe(p, ids, id), { kind: 'filter', id }) },
            preview: { run: () => previewUntilInteraction(`filter:${id}`, (p, ids) => setFilterRecipe(p, ids, id), false) }
          })
    )
  return <Card title={name} thumb={thumb} active={active} onClick={() => setFilterOnSelection(id, name)} onHover={onHover} testId={testId} drag={assetDragProps({ kind: 'filter', id, name })} fav={id ? { kind: 'filter', id } : undefined} onContextMenu={menu} />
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
  const items = useChipItems(FILTER_PRESETS, cat, 'filter', (f) => f.id, (f) => cat === 'all' || f.category === cat, (f) => !q || f.name.toLowerCase().includes(q.toLowerCase()))
  return (
    <div className="fx-tab">
      <SearchBox value={q} onChange={setQ} placeholder="Search filters" />
      <CategoryChips items={FILTER_CATEGORIES} value={cat} onChange={setCat} library="filter" />
      <ChipEmpty chip={cat} count={items.length} />
      <div className="fx-grid">
        {cat !== 'favorites' && cat !== 'recent' && <FilterCard id={null} name="None" lut={null} src={src} active={current === null} testId="filter-none" />}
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
