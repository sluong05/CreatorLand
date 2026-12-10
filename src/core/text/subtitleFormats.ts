/**
 * Subtitle formats beyond SRT: WebVTT, ASS/SSA, LRC lyrics and plain text,
 * for import (to `SubtitleCue[]`) and export (VTT, TXT). Pure, no I/O.
 */
import type { Micros } from '../model/time'
import { parseSrt, serializeSrt, type SubtitleCue } from './srt'

export type SubtitleImportFormat = 'srt' | 'vtt' | 'ass' | 'ssa' | 'lrc' | 'txt'
export type CaptionExportFormat = 'srt' | 'vtt' | 'txt'

export const SUBTITLE_IMPORT_EXTENSIONS: SubtitleImportFormat[] = ['srt', 'vtt', 'ass', 'ssa', 'lrc', 'txt']
export const CAPTION_EXPORT_FORMATS: { id: CaptionExportFormat; label: string }[] = [
  { id: 'srt', label: 'SubRip (.srt)' },
  { id: 'vtt', label: 'WebVTT (.vtt)' },
  { id: 'txt', label: 'Plain text (.txt)' }
]

function clean(input: string): string {
  return input.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
}

function stripHtmlTags(text: string): string {
  return text.replace(/<\/?[a-zA-Z][^>]*>/g, '').replace(/<\d{1,2}:\d{2}[:.\d]*>/g, '')
}

function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
}

/** `[hh:]mm:ss.mmm` (VTT) → µs, or null. */
function vttTime(s: string): Micros | null {
  const m = /^(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})$/.exec(s.trim())
  if (!m) return null
  const ms = Number(m[4].padEnd(3, '0'))
  return ((Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000 + ms) * 1000
}

export function parseVtt(input: string): SubtitleCue[] {
  const lines = clean(input).split('\n')
  const cues: SubtitleCue[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    // NOTE / STYLE / REGION blocks are skipped up to the next blank line.
    if (/^(NOTE|STYLE|REGION)\b/.test(line.trim())) {
      while (i < lines.length && lines[i].trim() !== '') i++
      continue
    }
    const arrow = line.indexOf('-->')
    if (arrow < 0) {
      i++
      continue
    }
    const start = vttTime(line.slice(0, arrow))
    const end = vttTime(line.slice(arrow + 3).trim().split(/\s+/)[0] ?? '')
    i++
    const body: string[] = []
    while (i < lines.length && lines[i].trim() !== '' && !lines[i].includes('-->')) body.push(lines[i++])
    const text = decodeEntities(stripHtmlTags(body.join('\n'))).trim()
    if (start !== null && end !== null && end > start && text) cues.push({ start, end, text })
  }
  return cues.sort((a, b) => a.start - b.start)
}

/** `h:mm:ss.cc` (ASS centiseconds) → µs, or null. */
function assTime(s: string): Micros | null {
  const m = /^(\d{1,2}):(\d{1,2}):(\d{1,2})[.](\d{1,3})$/.exec(s.trim())
  if (!m) return null
  const frac = Number(`0.${m[4]}`)
  return Math.round((Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + frac) * 1e6)
}

/** ASS / SSA: the Dialogue lines of [Events], following its Format line; override tags are stripped. */
export function parseAss(input: string): SubtitleCue[] {
  const lines = clean(input).split('\n')
  let format = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text']
  let inEvents = false
  const cues: SubtitleCue[] = []
  for (const raw of lines) {
    const line = raw.trim()
    if (/^\[.*\]$/.test(line)) {
      inEvents = line.toLowerCase() === '[events]'
      continue
    }
    if (!inEvents) continue
    const fm = /^Format\s*:(.*)$/i.exec(line)
    if (fm) {
      format = fm[1].split(',').map((f) => f.trim().toLowerCase())
      continue
    }
    const dm = /^Dialogue\s*:(.*)$/i.exec(line)
    if (!dm) continue
    // The text field is last and may itself contain commas.
    const parts = dm[1].split(',')
    const fields = parts.slice(0, format.length - 1).map((f) => f.trim())
    fields.push(parts.slice(format.length - 1).join(','))
    const get = (k: string) => fields[format.indexOf(k)] ?? ''
    const start = assTime(get('start'))
    const end = assTime(get('end'))
    const text = get('text')
      .replace(/\{[^}]*\}/g, '')
      .replace(/\\[Nn]/g, '\n')
      .replace(/\\h/g, ' ')
      .trim()
    if (start !== null && end !== null && end > start && text) cues.push({ start, end, text })
  }
  return cues.sort((a, b) => a.start - b.start)
}

/** LRC lyrics: `[mm:ss.xx] line` (several stamps per line allowed). Each line ends where the next starts. */
export function parseLrc(input: string, lastLineSeconds = 4): SubtitleCue[] {
  const stamps: { t: Micros; text: string }[] = []
  let offsetMs = 0
  for (const raw of clean(input).split('\n')) {
    const off = /^\[offset:\s*([+-]?\d+)\s*\]/i.exec(raw.trim())
    if (off) {
      offsetMs = Number(off[1])
      continue
    }
    const re = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g
    const times: Micros[] = []
    let m: RegExpExecArray | null
    let rest = raw
    while ((m = re.exec(raw))) {
      const frac = m[3] ? Number(`0.${m[3]}`) : 0
      times.push(Math.round((Number(m[1]) * 60 + Number(m[2]) + frac) * 1e6))
      rest = raw.slice(m.index + m[0].length)
    }
    if (!times.length) continue
    // Enhanced LRC word stamps <mm:ss.xx> are dropped.
    const text = rest.replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '').trim()
    for (const t of times) stamps.push({ t: Math.max(0, t - offsetMs * 1000), text })
  }
  stamps.sort((a, b) => a.t - b.t)
  const cues: SubtitleCue[] = []
  stamps.forEach((s, i) => {
    if (!s.text) return // an empty stamped line ends the previous lyric
    const next = stamps[i + 1]
    const end = next ? next.t : s.t + Math.round(lastLineSeconds * 1e6)
    if (end > s.t) cues.push({ start: s.t, end, text: s.text })
  })
  return cues
}

/** Seconds a plain-text line stays up: about 3 words a second, 1.2 s minimum. */
export function readingTime(text: string): Micros {
  const words = text.split(/\s+/).filter(Boolean).length
  return Math.round(Math.max(1.2, words / 3) * 1e6)
}

/** Plain text: one cue per paragraph (blank-line separated) or, without blank lines, per line, timed back to back from 0. */
export function parseTxt(input: string): SubtitleCue[] {
  const text = clean(input).trim()
  if (!text) return []
  const blocks = /\n\s*\n/.test(text) ? text.split(/\n\s*\n/) : text.split('\n')
  const cues: SubtitleCue[] = []
  let t = 0
  for (const b of blocks) {
    const line = b.trim()
    if (!line) continue
    const d = readingTime(line)
    cues.push({ start: t, end: t + d, text: line })
    t += d
  }
  return cues
}

/** Parse by format; for unknown / ambiguous input the content decides (VTT header, ASS sections, LRC stamps). */
export function parseSubtitles(content: string, ext: string): SubtitleCue[] {
  const e = ext.toLowerCase().replace(/^\./, '')
  const c = clean(content)
  if (e === 'vtt' || /^WEBVTT/.test(c)) return parseVtt(c)
  if (e === 'ass' || e === 'ssa' || /^\[Script Info\]/im.test(c)) return parseAss(c)
  if (e === 'lrc') return parseLrc(c)
  if (e === 'srt') return parseSrt(c)
  if (e === 'txt') {
    // A .txt that is really SRT or LRC is read as such.
    const srt = parseSrt(c)
    if (srt.length) return srt
    const lrc = parseLrc(c)
    if (lrc.length) return lrc
    return parseTxt(c)
  }
  return parseSrt(c)
}

function pad(n: number, w: number): string {
  return String(n).padStart(w, '0')
}

export function formatVttTime(us: Micros): string {
  const totalMs = Math.max(0, Math.round(us / 1000))
  const s = Math.floor(totalMs / 1000)
  return `${pad(Math.floor(s / 3600), 2)}:${pad(Math.floor(s / 60) % 60, 2)}:${pad(s % 60, 2)}.${pad(totalMs % 1000, 3)}`
}

function usable(cues: readonly SubtitleCue[]): SubtitleCue[] {
  return [...cues].filter((c) => c.end > c.start && c.text.trim()).sort((a, b) => a.start - b.start)
}

export function serializeVtt(cues: readonly SubtitleCue[]): string {
  const body = usable(cues)
    .map((c) => `${formatVttTime(c.start)} --> ${formatVttTime(c.end)}\n${c.text.replace(/\r\n?/g, '\n').trim().replace(/-->/g, '->').replace(/\n{2,}/g, '\n')}\n`)
    .join('\n')
  return `WEBVTT\n\n${body}`
}

/** Plain transcript: one line per cue. */
export function serializeTxt(cues: readonly SubtitleCue[]): string {
  const lines = usable(cues).map((c) => c.text.replace(/\s*\n\s*/g, ' ').trim())
  return lines.length ? `${lines.join('\n')}\n` : ''
}

export function serializeCaptions(format: CaptionExportFormat, cues: readonly SubtitleCue[]): string {
  return format === 'vtt' ? serializeVtt(cues) : format === 'txt' ? serializeTxt(cues) : serializeSrt(cues)
}

/** Cues limited to [start, end) of the timeline and re-based so `start` is 0 (for range exports). */
export function cuesInRange(cues: readonly SubtitleCue[], range: { start: Micros; end: Micros }): SubtitleCue[] {
  const out: SubtitleCue[] = []
  for (const c of cues) {
    const s = Math.max(c.start, range.start)
    const e = Math.min(c.end, range.end)
    if (e > s) out.push({ start: s - range.start, end: e - range.start, text: c.text })
  }
  return out
}

/** Caption list time field: `m:ss.cc` (hours added when needed). */
export function formatCueTime(us: Micros): string {
  const totalCs = Math.max(0, Math.round(us / 10_000))
  const cs = totalCs % 100
  const s = Math.floor(totalCs / 100)
  const h = Math.floor(s / 3600)
  const mm = Math.floor(s / 60) % 60
  const base = `${pad(mm, 2)}:${pad(s % 60, 2)}.${pad(cs, 2)}`
  return h ? `${h}:${base}` : base
}

/**
 * Parse a typed time: `ss`, `ss.xx`, `m:ss.xx`, `h:mm:ss.xxx` (',' works as
 * the decimal mark too). Returns µs, or null when it isn't a time.
 */
export function parseCueTime(input: string): Micros | null {
  const s = input.trim().replace(',', '.')
  const m = /^(?:(?:(\d+):)?(\d{1,2}):)?(\d+(?:\.\d+)?)$/.exec(s)
  if (!m) return null
  const sec = Number(m[3])
  if (m[2] !== undefined && sec >= 60) return null
  const total = Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + sec
  return Number.isFinite(total) ? Math.round(total * 1e6) : null
}
