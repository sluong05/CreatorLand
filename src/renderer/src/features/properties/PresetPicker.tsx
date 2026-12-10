/**
 * "My presets" for effect stacks, animations and audio settings (TP-014): a
 * small popover on the section header. Save captures the section's attribute
 * groups from the clip (core/library/userLibrary capturePreset); applying a
 * preset pastes them onto the selected clips in one undo step. Presets live in
 * the user's library in the app data folder and work in every project.
 */
import { useEffect, useRef, useState } from 'react'
import { Bookmark, Trash2 } from 'lucide-react'
import { addPreset, applyPreset, capturePreset, presetsOfKind, removePreset, PRESET_KIND_LABEL, type PresetKind, type UserPreset } from '@core/library/userLibrary'
import { createId } from '@core/model/ids'
import type { Id } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { useUserLibrary } from '../../state/userLibrary'

/** Apply a saved preset to clips (one undo step). */
export function applyUserPreset(clipIds: readonly Id[], preset: UserPreset): boolean {
  const r = editorStore.getState().apply(`Apply preset “${preset.name}”`, (p) => void applyPreset(p, clipIds, preset))
  if (!r.ok) toast(r.error, 'error')
  return r.ok
}

/** Save a clip's settings of `kind` as a preset. */
export function saveUserPreset(clipId: Id, kind: PresetKind, name: string): UserPreset | null {
  const c = editorStore.getState().project.clips[clipId]
  if (!c) return null
  let preset: UserPreset
  try {
    preset = capturePreset(c, kind, name, createId('upr'))
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), 'error')
    return null
  }
  if (!useUserLibrary.getState().update((l) => addPreset(l, preset))) return null
  toast(`Saved preset “${preset.name}”`, 'success')
  return preset
}

export function PresetPicker({ clipId, kind }: { clipId: Id; kind: PresetKind }) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const [name, setName] = useState('')
  const wrap = useRef<HTMLSpanElement>(null)
  const lib = useUserLibrary((s) => s.lib)
  const presets = presetsOfKind(lib, kind)
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', away, true)
    return () => window.removeEventListener('pointerdown', away, true)
  }, [open])
  const targets = () => {
    const sel = editorStore.getState().selection.clipIds
    return sel.includes(clipId) ? sel : [clipId]
  }
  const save = () => {
    if (saveUserPreset(clipId, kind, name || `${PRESET_KIND_LABEL[kind]} ${presets.length + 1}`)) setName('')
  }
  return (
    <span className="preset-picker" ref={wrap}>
      <button type="button" className="btn btn--small" aria-expanded={open} data-testid={`presets-${kind}`} data-tooltip={`Save or apply your own ${PRESET_KIND_LABEL[kind].toLowerCase()} presets`} onClick={() => {
          const r = wrap.current?.getBoundingClientRect()
          if (r) setPos({ top: Math.min(r.bottom + 4, window.innerHeight - 290), left: Math.max(8, Math.min(r.right - 220, window.innerWidth - 228)) })
          setOpen((o) => !o)
        }}>
        <Bookmark size={11} /> Presets
      </button>
      {open && (
        <span className="preset-picker__pop" role="dialog" style={pos ? { position: 'fixed', top: pos.top, left: pos.left, right: 'auto' } : undefined} aria-label={`${PRESET_KIND_LABEL[kind]} presets`} data-testid={`presets-pop-${kind}`}>
          <span className="preset-picker__save">
            <input
              type="text"
              value={name}
              maxLength={80}
              placeholder="Preset name"
              aria-label="Preset name"
              data-testid={`preset-name-${kind}`}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') save()
                if (e.key === 'Escape') setOpen(false)
              }}
            />
            <button type="button" className="btn btn--primary btn--small" data-testid={`preset-save-${kind}`} onClick={save}>
              Save
            </button>
          </span>
          {!presets.length && <span className="fx-hint">No saved presets yet. Save this clip's settings to reuse them on any clip, in any project.</span>}
          {presets.map((p) => (
            <span key={p.id} className="preset-picker__row">
              <button
                type="button"
                className="preset-picker__apply"
                data-testid={`preset-apply-${p.id}`}
                onClick={() => {
                  if (applyUserPreset(targets(), p)) setOpen(false)
                }}
              >
                {p.name}
              </button>
              <button type="button" className="icon-btn" aria-label={`Delete preset ${p.name}`} onClick={() => useUserLibrary.getState().update((l) => removePreset(l, p.id))}>
                <Trash2 size={11} />
              </button>
            </span>
          ))}
        </span>
      )}
    </span>
  )
}
