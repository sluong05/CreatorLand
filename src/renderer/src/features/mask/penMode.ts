/** Which clip's pen mask is being drawn / edited on the preview canvas (null = none). */
import { create } from 'zustand'

export const usePenMode = create<{ clipId: string | null; selected: number | null; set(id: string | null): void; select(i: number | null): void }>()((set) => ({
  clipId: null,
  selected: null,
  set: (clipId) => set({ clipId, selected: null }),
  select: (selected) => set({ selected })
}))
