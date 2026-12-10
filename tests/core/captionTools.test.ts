import { describe, expect, it } from 'vitest'
import { addClip, addTrack, createProject, importSubtitleCues, type TextClip } from '@core/index'
import { clipsOnTrack } from '@core/model/queries'
import { cuesInRange, parseAss, parseLrc, parseSubtitles, parseTxt, parseVtt, serializeCaptions, serializeTxt, serializeVtt } from '@core/text/subtitleFormats'
import { captionPositionsLinked, clearCaptionsInRange, clearKeywords, highlightKeywords, pickKeywords, propagateCaptionMove, setCaptionTrackPosition, setCueTiming, toggleKeyword } from '@core/text/captionTools'
import { insertCaptionTrack } from '@core/ai/captions'
import { setTextContent } from '@core/text/words'
import { createTextClip } from '@core/model/factories'
import { S } from './fixtures'

const cues3 = [
  { start: S(0), end: S(2), text: 'hello there world' },
  { start: S(2), end: S(4), text: 'game set match' },
  { start: S(5), end: S(7), text: 'the score is 40 love' }
]

describe('subtitle formats (TX-050 / TX-052)', () => {
  it('parses WebVTT with header, notes, settings and tags', () => {
    const vtt = 'WEBVTT\n\nNOTE a comment\nmore\n\n1\n00:00:01.000 --> 00:00:02.500 align:start\n<v Bob>Hello &amp; <b>bye</b>\n\n00:03.000 --> 00:04.000\nSecond\nline\n'
    expect(parseVtt(vtt)).toEqual([
      { start: S(1), end: S(2.5), text: 'Hello & bye' },
      { start: S(3), end: S(4), text: 'Second\nline' }
    ])
  })

  it('parses ASS dialogue lines with commas and override tags', () => {
    const ass = '[Script Info]\nTitle: x\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.50,0:00:03.00,Default,,0,0,0,,{\\b1}Hi,{\\i1} there\\Nfriend\nComment: 0,0:00:04.00,0:00:05.00,Default,,0,0,0,,ignored\n'
    expect(parseAss(ass)).toEqual([{ start: S(1.5), end: S(3), text: 'Hi, there\nfriend' }])
  })

  it('parses LRC: each line ends where the next starts', () => {
    const lrc = '[ar:Someone]\n[00:01.00]First line\n[00:03.50][00:10.00]Chorus\n[00:05.00]\n'
    const cues = parseLrc(lrc)
    expect(cues).toEqual([
      { start: S(1), end: S(3.5), text: 'First line' },
      { start: S(3.5), end: S(5), text: 'Chorus' },
      { start: S(10), end: S(14), text: 'Chorus' }
    ])
  })

  it('parses plain text into back-to-back cues and detects formats by content', () => {
    const cues = parseTxt('one two three\n\nfour five six seven eight nine')
    expect(cues).toHaveLength(2)
    expect(cues[1].start).toBe(cues[0].end)
    expect(cues[1].end - cues[1].start).toBe(S(2))
    expect(parseSubtitles('1\n00:00:01,000 --> 00:00:02,000\nhi\n', 'txt')).toEqual([{ start: S(1), end: S(2), text: 'hi' }])
    expect(parseSubtitles('WEBVTT\n\n00:01.000 --> 00:02.000\nhi\n', 'srt')).toHaveLength(1)
  })

  it('serializes VTT and TXT', () => {
    expect(serializeVtt(cues3.slice(0, 1))).toBe('WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nhello there world\n')
    expect(serializeTxt([{ start: 0, end: 1, text: 'a\nb' }, { start: 1, end: 1, text: 'empty' }])).toBe('a b\n')
    expect(serializeCaptions('srt', cues3.slice(0, 1))).toContain('00:00:00,000 --> 00:00:02,000')
    // Round trip.
    expect(parseVtt(serializeVtt(cues3))).toEqual(cues3)
  })

  it('limits cues to an export range and re-bases them', () => {
    expect(cuesInRange(cues3, { start: S(1), end: S(5.5) })).toEqual([
      { start: 0, end: S(1), text: 'hello there world' },
      { start: S(1), end: S(3), text: 'game set match' },
      { start: S(4), end: S(4.5), text: 'the score is 40 love' }
    ])
  })
})

describe('caption track tools', () => {
  it('replaces existing captions in the span when regenerating (TX-035)', () => {
    const p = createProject('C')
    insertCaptionTrack(p, cues3, 'Captions')
    expect(p.tracks.filter((t) => t.subtitles)).toHaveLength(1)
    const removed = clearCaptionsInRange(p, { start: 0, end: S(10) })
    expect(removed).toBe(3)
    insertCaptionTrack(p, cues3, 'Captions')
    expect(p.tracks.filter((t) => t.subtitles)).toHaveLength(1)
    // A partial span keeps the track and the captions outside it.
    expect(clearCaptionsInRange(p, { start: S(4.5), end: S(10) })).toBe(1)
    expect(p.tracks.filter((t) => t.subtitles)).toHaveLength(1)
  })

  it('edits cue timing clamped by neighbours (TX-038)', () => {
    const p = createProject('C')
    const r = importSubtitleCues(p, cues3)
    const [a, b, c] = r.clipIds
    expect(setCueTiming(p, a, { end: S(3.5) })).toEqual({ start: 0, end: S(2) })
    expect(setCueTiming(p, a, { end: S(1.5) })).toEqual({ start: 0, end: S(1.5) })
    expect(setCueTiming(p, c, { start: S(4.5) })).toEqual({ start: S(4.5), end: S(7) })
    expect(setCueTiming(p, c, { start: S(1) })).toEqual({ start: S(4), end: S(7) })
    expect(() => setCueTiming(p, b, { start: Number.NaN })).toThrow()
    expect(p.clips[a].duration).toBe(S(1.5))
  })

  it('keeps word timing on the timeline when a cue start moves', () => {
    const p = createProject('C')
    const { clipIds } = insertCaptionTrack(p, [{ start: S(1), end: S(3), text: 'one two', words: [{ text: 'one', start: S(1), end: S(2) }, { text: 'two', start: S(2), end: S(3) }] }])
    setCueTiming(p, clipIds[0], { start: S(1.5) })
    const c = p.clips[clipIds[0]] as TextClip
    expect(c.text.words![1].start).toBe(S(0.5))
  })

  it('links caption positions on subtitle tracks (TX-055)', () => {
    const p = createProject('C')
    const r = importSubtitleCues(p, cues3)
    const track = p.tracks.find((t) => t.id === r.trackId)
    expect(captionPositionsLinked(track)).toBe(true)
    const [a, b, c] = r.clipIds
    p.clips[a].type === 'text' && (p.clips[a].visual.transform.y -= 0.2)
    expect(propagateCaptionMove(p, a, 0, -0.2)).toBe(2)
    expect((p.clips[b] as TextClip).visual.transform.y).toBeCloseTo((p.clips[a] as TextClip).visual.transform.y)
    track!.linkCaptionPositions = false
    expect(propagateCaptionMove(p, a, 0.1, 0)).toBe(0)
    expect(setCaptionTrackPosition(p, r.trackId, { x: 0.5, y: 0.7 })).toBe(3)
    expect((p.clips[c] as TextClip).visual.transform.y).toBe(0.7)
    const plain = addTrack(p, 'text', 0)
    expect(captionPositionsLinked(plain)).toBe(false)
  })

  it('picks keywords: user keywords, numbers, long rare words (TX-044)', () => {
    const words = 'the score is 40 love for Nadal today'.split(' ')
    expect(pickKeywords(words, { perCaption: 2 }).map((i) => words[i])).toEqual(['40', 'Nadal'])
    expect(pickKeywords(words, { perCaption: 1, keywords: ['love'] }).map((i) => words[i])).toEqual(['love'])
    expect(pickKeywords(['a', 'the', 'is'], {})).toEqual([])
  })

  it('marks keywords on a track, survives edits, and can be cleared or toggled', () => {
    const p = createProject('C')
    const { trackId, clipIds } = insertCaptionTrack(p, cues3)
    const n = highlightKeywords(p, trackId, { perCaption: 1, color: '#ff0000' })
    expect(n).toBe(3)
    const c2 = p.clips[clipIds[1]] as TextClip
    expect(c2.text.emphasisColor).toBe('#ff0000')
    const marked = c2.text.words!.filter((w) => w.emphasis).map((w) => w.text)
    expect(marked).toHaveLength(1)
    setTextContent(c2, `${c2.text.content} again`)
    expect(c2.text.words!.filter((w) => w.emphasis).map((w) => w.text)).toEqual(marked)
    expect(toggleKeyword(p, c2.id, 0)).toBe(c2.text.words![0].emphasis === true)
    expect(clearKeywords(p, trackId)).toBeGreaterThanOrEqual(3)
    expect(Object.values(p.clips).some((c) => c.type === 'text' && c.text.words?.some((w) => w.emphasis))).toBe(false)
  })

  it('emphasis on plain text clips works without word animation', () => {
    const p = createProject('C')
    const t = addTrack(p, 'text', 0)
    const clip = addClip(p, createTextClip({ trackId: t.id, start: 0 }, { content: 'game set match' }, S(3))) as TextClip
    toggleKeyword(p, clip.id, 2)
    expect(clip.text.words?.map((w) => !!w.emphasis)).toEqual([false, false, true])
    expect(clipsOnTrack(p, t.id)).toHaveLength(1)
  })
})

describe('caption list time fields', () => {
  it('parses and formats cue times', async () => {
    const { parseCueTime, formatCueTime } = await import('@core/text/subtitleFormats')
    expect(parseCueTime('00:03.50')).toBe(S(3.5))
    expect(parseCueTime('3.5')).toBe(S(3.5))
    expect(parseCueTime('1:02:03,25')).toBe(S(3723.25))
    expect(parseCueTime('0:75')).toBeNull()
    expect(parseCueTime('abc')).toBeNull()
    expect(formatCueTime(S(3.5))).toBe('00:03.50')
    expect(formatCueTime(S(3723.25))).toBe('1:02:03.25')
  })
})
