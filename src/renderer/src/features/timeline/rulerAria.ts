/**
 * Screen-reader support for the timeline ruler (PR-018): the ruler is a
 * focusable slider whose value is the playhead (timecode as the value text),
 * and a polite live region reads the timecode once the playhead settles after
 * a jump (frame steps, edit points, markers). Attributes are written directly
 * from a store subscription so playback doesn't re-render the timeline.
 */
import { useEffect, type RefObject } from 'react'
import { projectDuration } from '@core/model/queries'
import { formatTimecode } from '@core/model/time'
import { editorStore } from '../../state/editor'
import { spokenTime } from './spokenTime'

export function useRulerAria(ruler: RefObject<HTMLElement | null>, live: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    let lastSet = 0
    const write = (announce: boolean) => {
      const st = editorStore.getState()
      const el = ruler.current
      const fps = st.project.settings.fps
      if (el) {
        el.setAttribute('aria-valuemin', '0')
        el.setAttribute('aria-valuemax', String(Math.round(projectDuration(st.project) / 1000) / 1000))
        el.setAttribute('aria-valuenow', String(Math.round(st.playhead / 1000) / 1000))
        el.setAttribute('aria-valuetext', `${formatTimecode(st.playhead, fps)} (${spokenTime(st.playhead, fps)})`)
      }
      if (announce && live.current) live.current.textContent = `Playhead ${formatTimecode(st.playhead, fps)}`
    }
    write(false)
    const unsub = editorStore.subscribe((s, prev) => {
      if (s.playhead === prev.playhead && s.project === prev.project && s.playing === prev.playing) return
      // During playback only refresh the slider value about once a second; announce nothing.
      if (s.playing) {
        const now = performance.now()
        if (now - lastSet > 1000) {
          lastSet = now
          write(false)
        }
        return
      }
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => write(s.playhead !== prev.playhead || !s.playing), 350)
    })
    return () => {
      unsub()
      if (timer) clearTimeout(timer)
    }
  }, [ruler, live])
}
