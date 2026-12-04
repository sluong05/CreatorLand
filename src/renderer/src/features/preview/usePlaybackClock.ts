/**
 * Advances the playhead in real time while `playing`. The preview module
 * (phase 4) replaces this with an audio-clock-driven transport so video and
 * audio stay in sync; this version uses performance.now().
 */
import { useEffect } from 'react'
import { projectDuration } from '@core/model/queries'
import { editorStore, useEditor } from '../../state/editor'

export function usePlaybackClock(): void {
  const playing = useEditor((s) => s.playing)
  useEffect(() => {
    if (!playing) return
    let raf = 0
    let last = performance.now()
    const tick = (now: number) => {
      const st = editorStore.getState()
      const end = projectDuration(st.project)
      const next = st.playhead + Math.round((now - last) * 1000)
      last = now
      if (next >= end) {
        st.setPlayhead(end)
        st.setPlaying(false)
        return
      }
      st.setPlayhead(next)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing])
}
