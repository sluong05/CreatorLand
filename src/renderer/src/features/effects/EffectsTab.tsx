import { useState } from 'react'
import { EFFECTS, EFFECT_CATEGORIES, type EffectCategory, type EffectDef } from '@core/effects/catalog'
import { addEffectRecipe, addEffectToSelection } from './apply'
import { effectThumb } from './thumbs'
import { CategoryChips, Card, ChipEmpty, SearchBox, useCategory, useChipItems } from './LibraryGrid'
import { openContextMenu } from '../../ui/ContextMenu'
import { addAsAdjustmentLayer, applyToMainTrack, libraryMenu, previewUntilInteraction } from './libraryMenu'
import { addEffect } from '@core/effects/operations'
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
      fav={{ kind: 'effect', id: def.type }}
      onContextMenu={(e) =>
        openContextMenu(
          e,
          libraryMenu({
            kind: 'effect',
            id: def.type,
            name: def.name,
            apply: { run: () => addEffectToSelection(def.type) },
            addToTimeline: { label: 'Add as adjustment layer at playhead', run: () => addAsAdjustmentLayer(`Add ${def.name}`, (p, id) => void addEffect(p, id, def.type), { kind: 'effect', id: def.type }) },
            applyToAll: { run: () => applyToMainTrack(`Add ${def.name} to all`, (p, ids) => addEffectRecipe(p, ids, def.type), { kind: 'effect', id: def.type }) },
            preview: { run: () => previewUntilInteraction(`fx:${def.type}`, (p, ids) => addEffectRecipe(p, ids, def.type), !!def.animated) }
          })
        )
      }
    >
      <span className="fx-card__motion">{def.name}</span>
    </Card>
  )
}

export function EffectsTab() {
  const [cat, setCat] = useCategory<EffectCategory>()
  const [q, setQ] = useState('')
  const src = useLiveThumbSource()
  const items = useChipItems(EFFECTS, cat, 'effect', (e) => e.type, (e) => cat === 'all' || e.category === cat, (e) => !q || e.name.toLowerCase().includes(q.toLowerCase()))
  return (
    <div className="fx-tab">
      <SearchBox value={q} onChange={setQ} placeholder="Search effects" />
      <CategoryChips items={EFFECT_CATEGORIES} value={cat} onChange={setCat} library="effect" />
      <p className="fx-hint">Hover an effect to preview it on your clip in the player, click to add it. It goes on the selected clip, or the clip under the playhead. Or drag it onto a clip.</p>
      <ChipEmpty chip={cat} count={items.length} />
      <div className="fx-grid">
        {items.map((e) => (
          <EffectCard key={e.type} def={e} src={src} />
        ))}
      </div>
    </div>
  )
}
