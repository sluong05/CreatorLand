/**
 * "My presets" (CO-015): save the selected clip's Adjust values, colour grade,
 * imported LUT and filter as a named preset in the app data folder; apply
 * (one undo step), rename or delete saved presets. Presets work in every project.
 */
import { useCallback, useEffect, useState } from 'react'
import { Check, Pencil, Trash2, X } from 'lucide-react'
import { applyColorPreset, presetFromClip, type ColorPreset } from '@core/effects/colorPresets'
import { createId } from '@core/model/ids'
import type { VisualClip } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { api } from '../../platform/api'
import { IconButton } from '../../ui/IconButton'
import { clipLocal } from '../keyframes/keyframeState'

/** Apply a preset to a clip in one undo step. */
export function applyPresetToClip(clipId: string, preset: ColorPreset): boolean {
  const r = editorStore.getState().apply(`Apply preset “${preset.name}”`, (p) => {
    const c = p.clips[clipId]
    if (c && 'visual' in c) applyColorPreset(c as VisualClip, preset)
  })
  if (!r.ok) toast(r.error, 'error')
  return r.ok
}

export function ColorPresetsPanel({ clip }: { clip: VisualClip }) {
  const [presets, setPresets] = useState<ColorPreset[] | null>(null)
  const [name, setName] = useState('')
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null)
  const playhead = useEditor((s) => s.playhead)
  const reload = useCallback(() => {
    void api.colorPresets.list().then(setPresets)
  }, [])
  useEffect(reload, [reload])

  const save = async () => {
    const n = name.trim() || `Preset ${(presets?.length ?? 0) + 1}`
    const preset = presetFromClip(clip, n, createId('cpr'), clipLocal(clip, playhead).local)
    const r = await api.colorPresets.save(preset)
    if (!r.ok) return toast(r.error, 'error')
    setName('')
    toast(`Saved preset “${r.value.name}”`, 'success')
    reload()
  }
  const rename = async () => {
    if (!editing) return
    const r = await api.colorPresets.rename(editing.id, editing.name)
    if (!r.ok) return toast(r.error, 'error')
    setEditing(null)
    reload()
  }
  const remove = async (p: ColorPreset) => {
    if (!window.confirm(`Delete the preset “${p.name}”? Clips that used it keep their colours.`)) return
    await api.colorPresets.delete(p.id)
    reload()
  }

  return (
    <div className="color-presets" data-testid="color-presets">
      <div className="color-presets__save">
        <input
          type="text"
          value={name}
          maxLength={80}
          placeholder="Preset name"
          aria-label="Preset name"
          data-testid="color-preset-name"
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void save()
          }}
        />
        <button type="button" className="btn btn--primary" onClick={() => void save()} data-testid="color-preset-save" data-tooltip="Save this clip's Adjust, colour grade, LUT and filter">
          Save preset
        </button>
      </div>
      {presets && presets.length === 0 && <p className="fx-hint">No saved presets yet. Presets keep Adjust, HSL, curves, wheels, LUT and filter, for use in any project.</p>}
      <ul className="color-presets__list">
        {(presets ?? []).map((p) => (
          <li key={p.id} className="color-presets__item" data-testid={`color-preset-${p.name}`}>
            {editing?.id === p.id ? (
              <>
                <input
                  type="text"
                  autoFocus
                  value={editing.name}
                  maxLength={80}
                  aria-label="New preset name"
                  data-testid="color-preset-rename-input"
                  onChange={(e) => setEditing({ id: p.id, name: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void rename()
                    if (e.key === 'Escape') setEditing(null)
                  }}
                />
                <IconButton icon={<Check size={13} />} label="Save name" onClick={() => void rename()} />
                <IconButton icon={<X size={13} />} label="Cancel" onClick={() => setEditing(null)} />
              </>
            ) : (
              <>
                <button type="button" className="color-presets__apply" onClick={() => applyPresetToClip(clip.id, p)} data-tooltip="Apply to the selected clip" data-testid="color-preset-apply">
                  {p.name}
                </button>
                <IconButton icon={<Pencil size={13} />} label="Rename preset" onClick={() => setEditing({ id: p.id, name: p.name })} />
                <IconButton icon={<Trash2 size={13} />} label="Delete preset" onClick={() => void remove(p)} />
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
