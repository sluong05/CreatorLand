/** User content packs (stickers, sounds, LUTs): list, import a folder, remove. */
import { FolderPlus, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { create } from 'zustand'
import type { LibraryPackKind, PackInfo } from '@shared/ipc'
import { api } from '../../platform/api'
import { toast } from '../../state/ui'
import { IconButton } from '../../ui/IconButton'

const usePackStore = create<{ packs: Partial<Record<LibraryPackKind, PackInfo[]>>; set(kind: LibraryPackKind, p: PackInfo[]): void }>((set) => ({
  packs: {},
  set: (kind, p) => set((s) => ({ packs: { ...s.packs, [kind]: p } }))
}))

export async function refreshPacks(kind: LibraryPackKind): Promise<void> {
  try {
    usePackStore.getState().set(kind, await api.library.listPacks(kind))
  } catch {
    usePackStore.getState().set(kind, [])
  }
}

/** Display name of an imported LUT id (stable ids are looked up in the library list). */
export function userLutName(id: string): string {
  for (const p of usePackStore.getState().packs.luts ?? []) for (const f of p.files) if (f.id === id || `user:${p.name}/${f.name}` === id) return f.name.replace(/\.(cube|3dl)$/i, '')
  if (id.startsWith('user:#')) return 'Imported LUT'
  return id.split('/').pop()!.replace(/\.(cube|3dl)$/i, '')
}

export function usePacks(kind: LibraryPackKind): PackInfo[] {
  const packs = usePackStore((s) => s.packs[kind])
  useEffect(() => {
    if (!packs) void refreshPacks(kind)
  }, [kind, packs])
  return packs ?? []
}

export function PackManager({
  kind,
  title,
  empty,
  packs,
  render,
  onChanged
}: {
  kind: LibraryPackKind
  title: string
  empty: string
  packs: PackInfo[]
  render(p: PackInfo): React.ReactNode
  onChanged?(): void
}) {
  const [busy, setBusy] = useState(false)
  const importPack = useCallback(async () => {
    setBusy(true)
    try {
      const r = await api.library.importPack(kind)
      if (!r) return
      if (!r.ok) toast(r.error, 'error')
      else toast(`Imported "${r.value.name}" (${r.value.files.length} file${r.value.files.length === 1 ? '' : 's'})`, 'success')
      await refreshPacks(kind)
      onChanged?.()
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error')
    } finally {
      setBusy(false)
    }
  }, [kind, onChanged])
  const remove = async (name: string) => {
    if (!window.confirm(`Remove the pack "${name}" from your library? Clips already using it will show as missing.`)) return
    await api.library.removePack(kind, name)
    await refreshPacks(kind)
    onChanged?.()
  }
  return (
    <section className="fx-packs">
      <header className="fx-packs__head">
        <h3>{title}</h3>
        <button type="button" className="btn btn--small" onClick={importPack} disabled={busy} data-testid={`import-pack-${kind}`}>
          <FolderPlus size={14} /> Import pack
        </button>
      </header>
      {!packs.length && <p className="fx-hint">{empty}</p>}
      {packs.map((p) => (
        <div key={p.name} className="fx-pack" data-testid={`pack-${kind}-${p.name}`}>
          <div className="fx-pack__title">
            <span>{p.name}</span>
            <IconButton icon={<Trash2 size={13} />} label={`Remove ${p.name}`} onClick={() => void remove(p.name)} />
          </div>
          {render(p)}
        </div>
      ))}
    </section>
  )
}
