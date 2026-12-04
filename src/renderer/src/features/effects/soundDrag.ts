/**
 * Sounds dragged from the Sounds tab onto the timeline. The payload names the
 * sound; the drop resolves it to a file (rendering/copying it if needed),
 * imports it into the project and places it where it was dropped.
 */
import type { MediaAsset } from '@core/model/types'
import { soundDef } from '@core/audio/synth'
import { api } from '../../platform/api'
import { editorStore } from '../../state/editor'
import { importPaths } from '../library/importMedia'

export const SOUND_DRAG_TYPE = 'application/x-creatorland-sound'

export type SoundRef = { kind: 'synth'; id: string } | { kind: 'sfx'; id: string } | { kind: 'file'; path: string }

export function encodeSoundRef(ref: SoundRef): string {
  return JSON.stringify(ref)
}

export function decodeSoundRef(s: string): SoundRef | null {
  try {
    const v = JSON.parse(s) as SoundRef
    if (v && (v.kind === 'synth' || v.kind === 'sfx') && typeof v.id === 'string') return v
    if (v && v.kind === 'file' && typeof v.path === 'string') return v
  } catch {
    // not ours
  }
  return null
}

/** File path to put on the timeline for a sound (bundled effects are copied into the user's library first). */
export async function soundFilePath(ref: SoundRef): Promise<string> {
  if (ref.kind === 'file') return ref.path
  const r = ref.kind === 'synth' ? await api.library.soundPath(ref.id) : await api.library.sfxPath(ref.id, 'project')
  if (!r.ok) throw new Error(r.error)
  return r.value
}

export function soundRefName(ref: SoundRef, fallback?: string): string {
  if (ref.kind === 'synth') return soundDef(ref.id)?.name ?? ref.id
  if (ref.kind === 'file') return ref.path.split(/[\\/]/).pop() ?? ref.path
  return fallback ?? ref.id
}

/** The project's media asset for a file, importing it first if needed. */
export async function mediaForPath(path: string): Promise<MediaAsset | null> {
  const find = () => Object.values(editorStore.getState().project.media).find((m) => m.path === path) ?? null
  if (!find()) await importPaths([path], { quiet: true })
  return find()
}
