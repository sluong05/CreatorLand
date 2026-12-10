import { useMemo, useState } from 'react'
import { EFFECTS, EFFECT_CATEGORIES, type EffectCategory, type EffectDef } from '@core/effects/catalog'
import { addEffectRecipe, addEffectToSelection } from './apply'
import { effectThumb } from './thumbs'
import { CategoryChips, Card, SearchBox, useCategory } from './LibraryGrid'
import { useDerivedThumb, useLiveThumbSource, imageToUrl, type ThumbSource } from './liveThumbs'
import { AnimatedThumb, useHoverPreview } from './PreviewCard'
import { assetDragProps } from './assetDrag'

function EffectCard({ def, src }: { def: EffectDef; src: ThumbSource | null }) {
  const { hovered, onHover } = useHoverPreview(`fx:${def.type}`, (p, ids) => addEffectRecipe(p, ids, def.type), !!def.animated)
  const thumb = useDerivedThumb(`fx:${def.type}`, src, (img) => (def.transform ? imageToUrl(img.data, img.width, img.height) : effectThumb(img, def.type)))
  return (
    <Card
      title={def.name}
      thumb={thumb}
      thumbNode={hovered && def.animated && src ? <AnimatedThumb src={src} type={def.type} transform={!!def.transform} /> : undefined}
      badge={def.animated ? 'Animated' : undefined}
      onClick={() => addEffectToSelection(def.type)}
      onHover={onHover}
      testId={`effect-${def.type}`}
      drag={assetDragProps({ kind: 'effect', type: def.type })}
    >
      <span className="fx-card__motion">{def.name}</span>
    </Card>
  )
}

export function EffectsTab() {
  const [cat, setCat] = useCategory<EffectCategory>()
  const [q, setQ] = useState('')
  const src = useLiveThumbSource()
  const items = useMemo(
    () => EFFECTS.filter((e) => (cat === 'all' || e.category === cat) && (!q || e.name.toLowerCase().includes(q.toLowerCase()))),
    [cat, q]
  )
  return (
    <div className="fx-tab">
      <SearchBox value={q} onChange={setQ} placeholder="Search effects" />
      <CategoryChips items={EFFECT_CATEGORIES} value={cat} onChange={setCat} />
      <p className="fx-hint">Hover an effect to preview it on your clip in the player, click to add it. It goes on the selected clip, or the clip under the playhead. Or drag it onto a clip.</p>
      <div className="fx-grid">
        {items.map((e) => (
          <EffectCard key={e.type} def={e} src={src} />
        ))}
      </div>
    </div>
  )
}
