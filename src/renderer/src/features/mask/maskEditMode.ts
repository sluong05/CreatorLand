/** Which clip's shape mask is being adjusted with on-canvas handles (null = none; MK-010). */
import { create } from 'zustand'

export const useMaskEdit = create<{ clipId: string | null; set(id: string | null): void }>()((set) => ({
  clipId: null,
  set: (clipId) => set({ clipId })
}))
