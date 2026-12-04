import { useMemo, useState } from 'react'
import { EFFECTS, EFFECT_CATEGORIES, type EffectCategory } from '@core/effects/catalog'
import { addEffectToSelection } from './apply'
import { effectThumb } from './thumbs'
import { CategoryChips, Card, SearchBox, useCategory } from './LibraryGrid'

export function EffectsTab() {
  const [cat, setCat] = useCategory<EffectCategory>()
  const [q, setQ] = useState('')
  const items = useMemo(
    () => EFFECTS.filter((e) => (cat === 'all' || e.category === cat) && (!q || e.name.toLowerCase().includes(q.toLowerCase()))),
    [cat, q]
  )
  return (
    <div className="fx-tab">
      <SearchBox value={q} onChange={setQ} placeholder="Search effects" />
      <CategoryChips items={EFFECT_CATEGORIES} value={cat} onChange={setCat} />
      <p className="fx-hint">Select a clip, then click an effect to add it. Adjust or remove it in the properties panel.</p>
      <div className="fx-grid">
        {items.map((e) => (
          <Card
            key={e.type}
            title={e.name}
            thumb={e.transform ? undefined : effectThumb(e.type)}
            badge={e.animated ? 'Animated' : undefined}
            onClick={() => addEffectToSelection(e.type)}
            testId={`effect-${e.type}`}
          >
            <span className="fx-card__motion">{e.name}</span>
          </Card>
        ))}
      </div>
    </div>
  )
}
