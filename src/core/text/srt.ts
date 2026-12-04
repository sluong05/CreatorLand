/**
 * SubRip (.srt) subtitle parsing and writing. Pure functions, no I/O.
 *
 * Parsing is tolerant of what real-world files contain: a UTF-8 BOM, CRLF or
 * CR line endings, missing or wrong cue numbers, '.' instead of ',' before
 * milliseconds, 1-digit hours, extra blank lines, position hints after the
 * end time, and simple formatting tags (<i>, <b>, <font ...>), which are
 * stripped because styling comes from the subtitle track's text style.
 */
import type { Micros } from '../model/time'

export interface SubtitleCue {
  start: Micros
  end: Micros
  text: string
}

const TIME = /(\d{1,3}):(\d{1,2}):(\d{1,2})[,.](\d{1,3})/
const ARROW_LINE = new RegExp(`${TIME.source}\\s*-->\\s*${TIME.source}`)

function toMicros(h: string, m: string, s: string, ms: string): Micros {
  const msNorm = Number(ms.padEnd(3, '0'))
  return ((Number(h) * 3600 + Number(m) * 60 + Number(s)) * 1000 + msNorm) * 1000
}

function stripTags(text: string): string {
  return text
    .replace(/<\/?[a-zA-Z][^>]*>/g, '')
    .replace(/\{\\[^}]*\}/g, '') // ASS-style override tags sometimes found in SRTs
}

export function parseSrt(input: string): SubtitleCue[] {
  const text = input.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  const lines = text.split('\n')
  const cues: SubtitleCue[] = []
  let i = 0
  while (i < lines.length) {
    const m = ARROW_LINE.exec(lines[i])
    if (!m) {
      i++
      continue
    }
    const start = toMicros(m[1], m[2], m[3], m[4])
    const end = toMicros(m[5], m[6], m[7], m[8])
    i++
    const body: string[] = []
    while (i < lines.length && lines[i].trim() !== '') {
      // A following cue with no blank line in between: stop at its timing line
      // (and drop the numeric index we may have swallowed just before it).
      if (ARROW_LINE.test(lines[i])) {
        if (body.length && /^\d+$/.test(body[body.length - 1].trim())) body.pop()
        break
      }
      body.push(lines[i])
      i++
    }
    const content = stripTags(body.join('\n')).trim()
    if (end > start && content) cues.push({ start, end, text: content })
  }
  return cues.sort((a, b) => a.start - b.start)
}

function pad(n: number, w: number): string {
  return String(n).padStart(w, '0')
}

/** Format µs as an SRT timestamp `HH:MM:SS,mmm` (rounded to the millisecond). */
export function formatSrtTime(us: Micros): string {
  const totalMs = Math.max(0, Math.round(us / 1000))
  const ms = totalMs % 1000
  const totalS = Math.floor(totalMs / 1000)
  return `${pad(Math.floor(totalS / 3600), 2)}:${pad(Math.floor(totalS / 60) % 60, 2)}:${pad(totalS % 60, 2)},${pad(ms, 3)}`
}

export function serializeSrt(cues: readonly SubtitleCue[]): string {
  return (
    [...cues]
      .filter((c) => c.end > c.start && c.text.trim())
      .sort((a, b) => a.start - b.start)
      .map((c, i) => `${i + 1}\n${formatSrtTime(c.start)} --> ${formatSrtTime(c.end)}\n${c.text.replace(/\r\n?/g, '\n').trim()}\n`)
      .join('\n')
  )
}
