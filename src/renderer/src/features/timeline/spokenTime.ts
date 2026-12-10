import { formatTimecode } from '@core/model/time'

/** Spoken form of a timecode: "1 minute 5 seconds, frame 12". */
export function spokenTime(t: number, fps: number): string {
  const tc = formatTimecode(t, fps).split(':').map(Number)
  const [h, m, s, f] = tc.length === 4 ? tc : [0, ...tc]
  const parts: string[] = []
  if (h) parts.push(`${h} hour${h === 1 ? '' : 's'}`)
  if (m) parts.push(`${m} minute${m === 1 ? '' : 's'}`)
  parts.push(`${s} second${s === 1 ? '' : 's'}`)
  return `${parts.join(' ')}, frame ${f}`
}
