/**
 * The clip's imported LUT slot (CO-010): an imported .cube (3D or 1D) or
 * .3dl LUT with its own intensity, applied before the filter, so a clip can
 * carry a LUT and a built-in filter at once.
 */
import { useState } from 'react'
import { FolderPlus } from 'lucide-react'
import { setLutSlot } from '@core/effects/operations'
import { USER_LUT_PREFIX } from '@core/effects/filters'
import type { VisualClip } from '@core/model/types'
import { api } from '../../platform/api'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { NumberField } from '../../ui/NumberField'
import { clearUserLuts, lutError } from '../effects/lutStore'
import { refreshPacks, usePacks } from '../effects/packs'

const lutName = (id: string) => id.slice(USER_LUT_PREFIX.length).split('/').pop()!.replace(/\.(cube|3dl)$/i, '')

function setSlot(clipId: string, label: string, presetId: string | null, intensity: number, mergeKey?: string): void {
  const r = editorStore.getState().apply(label, (p) => setLutSlot(p, clipId, presetId, intensity), mergeKey ? { mergeKey } : undefined)
  if (!r.ok) toast(r.error, 'error')
}

export function LutSlot({ clip }: { clip: VisualClip }) {
  const packs = usePacks('luts')
  const [busy, setBusy] = useState(false)
  const cur = clip.visual.lut ?? null
  const options = packs.flatMap((p) => p.files.map((f) => ({ id: `${USER_LUT_PREFIX}${p.name}/${f.name}`, label: `${f.name.replace(/\.(cube|3dl)$/i, '')} (${p.name})` })))
  const missing = cur && !options.some((o) => o.id === cur.presetId)
  const err = cur ? lutError(cur.presetId) : null
  const importLuts = async () => {
    setBusy(true)
    try {
      const r = await api.library.importPack('luts')
      if (!r) return
      if (!r.ok) return toast(r.error, 'error')
      clearUserLuts()
      await refreshPacks('luts')
      const f = r.value.files[0]
      if (f) setSlot(clip.id, 'Set LUT', `${USER_LUT_PREFIX}${r.value.name}/${f.name}`, cur?.intensity ?? 1)
      toast(`Imported "${r.value.name}" (${r.value.files.length} LUT${r.value.files.length === 1 ? '' : 's'})`, 'success')
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="lut-slot" data-testid="lut-slot">
      <div className="lut-slot__row">
        <span className="lut-slot__label">LUT</span>
        <select
          value={cur?.presetId ?? ''}
          aria-label="LUT"
          data-testid="lut-slot-select"
          onChange={(e) => setSlot(clip.id, e.target.value ? 'Set LUT' : 'Remove LUT', e.target.value || null, cur?.intensity ?? 1)}
        >
          <option value="">None</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
          {missing && <option value={cur.presetId}>{lutName(cur.presetId)} (missing)</option>}
        </select>
        <button type="button" className="btn btn--small" disabled={busy} onClick={() => void importLuts()} data-testid="lut-slot-import" data-tooltip="Import .cube or .3dl LUT files into your library">
          <FolderPlus size={13} /> Import
        </button>
      </div>
      {cur && (
        <div className="lut-slot__intensity" data-testid="lut-slot-intensity">
          <NumberField label="Intensity" value={cur.intensity} displayScale={100} suffix="%" min={0} max={1} onChange={(v, k) => setSlot(clip.id, 'LUT intensity', cur.presetId, v, k)} />
        </div>
      )}
      {err && <p className="fx-hint">LUT unavailable: {err}</p>}
    </div>
  )
}
