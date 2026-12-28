import { describe, expect, it } from 'vitest'
import { addClip, createClipForMedia, createProject, setClipSpeed, setTransition, sourceTimeAt, validateProject, type AudioClip, type Project, type TextClip, type VideoClip } from '@core/index'
import { separateAudio } from '@core/audio/operations'
import { cuesForClip, insertCaptionTrack, quickCaptionLayout, segmentsToCues, cueOptionsFor } from '@core/ai/captions'
import { cutTracksFor, normalizeSpans, removeContentWords, rippleRemoveSpans } from '@core/timeline/rippleCut'
import { autoSilenceThreshold, quietSourceSpans, sanitizeSilenceOptions, silenceCuts, spansLength } from '@core/audio/silence'
import { clipTimeForSource } from '@core/audio/speech'
import { findFillers, spansForWords, transcriptWords } from '@core/ai/transcript'
import { sceneCutTimes, sceneSplitTimes, splitClipAtTimes } from '@core/ai/scenes'
import { findInText, mergeCaptions, replaceInText, resplitCaptionTrack, splitCaptionAtWord, wordIndexAtCaret } from '@core/text/captionEdit'
import { CAPTION_STYLE_PRESETS, QUICK_CAPTION_STYLE, contentWords } from '@core/text/words'
import { S, audioTrack, baseProject, videoTrack } from './fixtures'

const FRAME = 20_000
/** Levels: -20 dB "speech" except quiet (-70 dB) in the given second ranges. */
function levels(seconds: number, quiet: [number, number][]): number[] {
  const n = Math.round((seconds * 1e6) / FRAME)
  return Array.from({ length: n }, (_, i) => {
    const t = (i * FRAME) / 1e6
    return quiet.some(([a, b]) => t >= a && t < b) ? -70 : -20
  })
}

function addVideo(p: Project, start = 0, seconds?: number): VideoClip {
  const c = addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start })) as VideoClip
  if (seconds) c.duration = S(seconds)
  return c
}

const clipsOn = (p: Project, trackId: string) => Object.values(p.clips).filter((c) => c.trackId === trackId).sort((a, b) => a.start - b.start)

/** Captions from a fake recognizer: one segment per [start, end, text] with evenly spread word times. */
function captionsFor(p: Project, clip: VideoClip, segs: [number, number, string][]) {
  const segments = segs.map(([start, end, text]) => {
    const ws = text.split(' ')
    return { text, start, end, words: ws.map((w, k) => ({ text: w, start: start + ((end - start) * k) / ws.length, end: start + ((end - start) * (k + 1)) / ws.length })) }
  })
  const cues = cuesForClip(segmentsToCues(segments, 10), clip)
  return insertCaptionTrack(p, cues, 'Captions')
}

describe('ripple remove spans', () => {
  it('normalizes spans', () => {
    expect(normalizeSpans([[S(3), S(4)], [S(1), S(2)], [S(1.5), S(2.5)], [5, 5]])).toEqual([[S(1), S(2.5)], [S(3), S(4)]])
  })

  it('cuts a clip and its separated audio, ripples later clips and keeps source times', () => {
    const p = baseProject()
    const v = addVideo(p, 0)
    const after = addVideo(p, S(10))
    const aid = separateAudio(p, v.id)
    const tracks = cutTracksFor(p, v.id)
    expect(tracks).toContain(videoTrack(p))
    expect(tracks).toContain(p.clips[aid].trackId)
    const r = rippleRemoveSpans(p, [[S(2), S(3)], [S(6), S(8)]], tracks)
    expect(r.removed).toBe(S(3))
    const vids = clipsOn(p, videoTrack(p)) as VideoClip[]
    expect(vids.map((c) => [c.start, c.duration, c.sourceIn])).toEqual([
      [0, S(2), 0],
      [S(2), S(3), S(3)],
      [S(5), S(2), S(8)],
      [S(7), S(10), 0]
    ])
    expect(vids[3].id).toBe(after.id)
    // Audio follows, each piece linked to the video piece above it.
    const auds = clipsOn(p, p.clips[aid].trackId) as AudioClip[]
    expect(auds.map((c) => [c.start, c.duration, c.sourceIn])).toEqual([
      [0, S(2), 0],
      [S(2), S(3), S(3)],
      [S(5), S(2), S(8)]
    ])
    auds.forEach((a, i) => expect(a.linkedClipId).toBe(vids[i].id))
    expect(validateProject(p)).toEqual([])
  })

  it('maps through speed: a span on a 2x clip removes twice the source', () => {
    const p = baseProject()
    const v = addVideo(p, 0)
    setClipSpeed(p, v.id, 2) // 5 s on the timeline
    rippleRemoveSpans(p, [[S(1), S(2)]], [videoTrack(p)])
    const vids = clipsOn(p, videoTrack(p)) as VideoClip[]
    expect(vids.map((c) => [c.start, c.duration, c.sourceIn])).toEqual([
      [0, S(1), 0],
      [S(1), S(3), S(4)]
    ])
    expect(sourceTimeAt(vids[1], S(1))).toBe(S(4))
  })

  it('removes caption words inside a span and keeps the rest in sync', () => {
    const p = baseProject()
    const v = addVideo(p, 0)
    const { trackId } = captionsFor(p, v, [[0, 3, 'one two three'], [4, 6, 'four five']])
    // Cut "two" (1..2 s).
    rippleRemoveSpans(p, [[S(1), S(2)]], cutTracksFor(p, v.id))
    const caps = clipsOn(p, trackId) as TextClip[]
    expect(caps[0].text.content).toBe('one three')
    expect(caps[0].duration).toBe(S(2))
    expect(caps[0].text.words!.map((w) => [w.text, w.start, w.end])).toEqual([
      ['one', 0, S(1)],
      ['three', S(1), S(2)]
    ])
    expect(caps[1].start).toBe(S(3))
    expect(caps[1].text.content).toBe('four five')
    // A span covering a whole caption deletes it.
    rippleRemoveSpans(p, [[S(2.5), S(5.5)]], cutTracksFor(p, v.id))
    expect((clipsOn(p, trackId) as TextClip[]).map((c) => c.text.content)).toEqual(['one three'])
    expect(validateProject(p)).toEqual([])
  })

  it('keeps line breaks when words are removed', () => {
    expect(removeContentWords('a b\nc d', new Set([1]))).toBe('a\nc d')
    expect(removeContentWords('a b c', new Set([0]))).toBe('b c')
    expect(removeContentWords('a b c', new Set([2]))).toBe('a b')
  })

  it('refuses locked tracks and empty cuts, and drops transitions that no longer touch', () => {
    const p = baseProject()
    const a = addVideo(p, 0, 5)
    const b = addVideo(p, S(5), 5)
    setTransition(p, a.id, b.id, 'cross-dissolve', S(0.5))
    expect(() => rippleRemoveSpans(p, [], [videoTrack(p)])).toThrow('Nothing to cut')
    rippleRemoveSpans(p, [[S(1), S(2)]], [videoTrack(p)])
    // The cut is inside clip a: a's right piece now ends where b starts and the transition moved to it.
    expect(Object.keys(p.transitions)).toHaveLength(1)
    expect(validateProject(p)).toEqual([])
    p.tracks.find((t) => t.id === videoTrack(p))!.locked = true
    expect(() => rippleRemoveSpans(p, [[S(1), S(2)]], [videoTrack(p)])).toThrow(/locked/)
  })
})

describe('remove silences', () => {
  it('finds the quiet stretches with an automatic threshold', () => {
    const lv = levels(10, [[2, 3.5], [6, 8]])
    const thr = autoSilenceThreshold(lv)!
    expect(thr).toBeGreaterThan(-70)
    expect(thr).toBeLessThan(-20)
    expect(quietSourceSpans(lv, thr)).toEqual([S(2), S(3.5), S(6), S(8)])
    expect(autoSilenceThreshold(new Array(100).fill(-30))).toBeNull()
  })

  it('cuts pauses longer than the minimum, keeping padding next to speech', () => {
    const p = baseProject()
    const v = addVideo(p, 0)
    // Three 1.5 s pauses and one too short to cut.
    const lv = levels(10, [[1, 2.5], [4, 5.5], [7, 8.5], [9, 9.3]])
    const cuts = silenceCuts(v, lv, { thresholdDb: null, minSilenceUs: S(0.5), paddingUs: S(0.1) })
    expect(cuts).toEqual([[S(1.1), S(2.4)], [S(4.1), S(5.4)], [S(7.1), S(8.4)]])
    expect(spansLength(cuts)).toBe(S(3.9))
    rippleRemoveSpans(p, cuts, cutTracksFor(p, v.id))
    const vids = clipsOn(p, videoTrack(p))
    expect(vids).toHaveLength(4)
    expect(vids.reduce((t, c) => t + c.duration, 0)).toBe(S(10 - 3.9))
    expect(validateProject(p)).toEqual([])
  })

  it('cuts a pause at the clip edge to the edge, and follows a trimmed / sped-up clip', () => {
    const p = baseProject()
    const v = addVideo(p, S(1))
    v.sourceIn = S(2)
    v.duration = S(6) // plays source 2..8
    const lv = levels(10, [[0, 3], [7, 10]])
    expect(silenceCuts(v, lv, { thresholdDb: -40, minSilenceUs: S(0.5), paddingUs: S(0.2) })).toEqual([
      [S(1), S(1.8)],
      [S(6.2), S(7)]
    ])
    setClipSpeed(p, v.id, 2) // plays source 2..8 in 3 s
    expect(silenceCuts(v, lv, { thresholdDb: -40, minSilenceUs: S(0.25), paddingUs: S(0.1) })).toEqual([
      [S(1), S(1.4)],
      [S(3.6), S(4)]
    ])
  })

  it('maps reversed clips and validates options', () => {
    const p = baseProject()
    const v = addVideo(p, 0)
    v.reverse = true
    // Source 0..2 quiet = timeline 8..10 on a reversed 10 s clip.
    expect(silenceCuts(v, levels(10, [[0, 2]]), { thresholdDb: -40, minSilenceUs: S(0.5), paddingUs: S(0.1) })).toEqual([[S(8.1), S(10)]])
    expect(clipTimeForSource(v, S(1))).toBe(S(9))
    expect(sanitizeSilenceOptions({ thresholdDb: 5, minSilenceUs: -1, paddingUs: Number.NaN })).toEqual({ thresholdDb: -10, minSilenceUs: 100_000, paddingUs: 120_000 })
  })
})

describe('transcript editing and fillers', () => {
  it('lists the words over a clip and deletes the chosen ones from the video (one span per run)', () => {
    const p = baseProject()
    const v = addVideo(p, 0)
    const aid = separateAudio(p, v.id)
    captionsFor(p, v, [[0, 2, 'hello there'], [3, 6, 'this is a test']])
    const words = transcriptWords(p, v.start, v.start + v.duration)
    expect(words.map((w) => w.text)).toEqual(['hello', 'there', 'this', 'is', 'a', 'test'])
    // Delete "is a" (4.5..5.25 s... evenly spread: is 3.75-4.5, a 4.5-5.25).
    const chosen = new Set([words[3].key, words[4].key])
    const spans = spansForWords(words, chosen)
    expect(spans).toEqual([[S(3.75), S(5.25)]])
    rippleRemoveSpans(p, spans, cutTracksFor(p, v.id))
    expect(transcriptWords(p).map((w) => w.text)).toEqual(['hello', 'there', 'this', 'test'])
    const vids = clipsOn(p, videoTrack(p))
    expect(vids.reduce((t, c) => t + c.duration, 0)).toBe(S(10 - 1.5))
    expect(clipsOn(p, p.clips[aid].trackId).reduce((t, c) => t + c.duration, 0)).toBe(S(10 - 1.5))
    // The word after the cut plays the same source moment as before.
    const test = transcriptWords(p).find((w) => w.text === 'test')!
    expect(test.start).toBe(S(3.75))
    expect(sourceTimeAt(vids[1] as VideoClip, test.start)).toBe(S(5.25))
    expect(validateProject(p)).toEqual([])
  })

  it('finds hesitation fillers and repeated words', () => {
    const ws = 'So um I I think, uh, the the plan is like you know fine'.split(' ').map((text, i) => ({ key: String(i), text }))
    const f = findFillers(ws)
    expect(f.map((m) => [ws[Number(m.key)].text, m.kind])).toEqual([
      ['um', 'filler'],
      ['I', 'repeat'],
      ['uh,', 'filler'],
      ['the', 'repeat']
    ])
    const soft = findFillers(ws, { soft: true }).map((m) => ws[Number(m.key)].text)
    expect(soft).toEqual(expect.arrayContaining(['like', 'you', 'know']))
    // Two-word repeats.
    const r = findFillers('I was I was going'.split(' ').map((text, i) => ({ key: String(i), text })))
    expect(r.map((m) => m.key)).toEqual(['0', '1'])
  })

  it('removes a filler at 2.0-2.3 s exactly', () => {
    const p = baseProject()
    const v = addVideo(p, 0)
    const segments = [{ text: 'well um okay', start: 1, end: 3, words: [{ text: 'well', start: 1, end: 2 }, { text: 'um', start: 2, end: 2.3 }, { text: 'okay', start: 2.3, end: 3 }] }]
    insertCaptionTrack(p, cuesForClip(segmentsToCues(segments, 10), v), 'Captions')
    const words = transcriptWords(p)
    const spans = spansForWords(words, new Set(findFillers(words).map((m) => m.key)))
    expect(spans).toEqual([[S(2), S(2.3)]])
    rippleRemoveSpans(p, spans, cutTracksFor(p, v.id))
    expect(transcriptWords(p).map((w) => [w.text, w.start])).toEqual([
      ['well', S(1)],
      ['okay', S(2)]
    ])
    expect(clipsOn(p, videoTrack(p)).reduce((t, c) => t + c.duration, 0)).toBe(S(9.7))
  })
})

describe('scene detection', () => {
  it('picks cut points above the threshold, one per short window', () => {
    const scores = [
      { t: S(1), score: 0.7 },
      { t: S(1.05), score: 0.9 },
      { t: S(2), score: 0.1 },
      { t: S(3), score: 0.5 }
    ]
    expect(sceneCutTimes(scores, 0.3)).toEqual([S(1.05), S(3)])
    expect(sceneCutTimes(scores, 0.8)).toEqual([S(1.05)])
  })

  it('splits a clip (and its separated audio) at the cuts, through trim and speed', () => {
    const p = baseProject()
    const v = addVideo(p, S(2))
    v.sourceIn = S(1)
    v.duration = S(8)
    const aid = separateAudio(p, v.id)
    setClipSpeed(p, v.id, 2) // source 1..9 in 4 s
    expect(sceneSplitTimes(v, [S(0.5), S(3), S(5), S(9.5)])).toEqual([S(3), S(4)])
    const ids = splitClipAtTimes(p, v.id, sceneSplitTimes(v, [S(3), S(5)]))
    expect(ids).toHaveLength(3)
    expect(ids.map((id) => (p.clips[id] as VideoClip).sourceIn)).toEqual([S(1), S(3), S(5)])
    const auds = clipsOn(p, p.clips[aid].trackId) as AudioClip[]
    expect(auds).toHaveLength(3) // the separated audio is split at the same timeline times
    expect(auds.map((a) => a.linkedClipId)).toEqual(ids)
    expect(validateProject(p)).toEqual([])
  })

  it('keeps separated audio linked piece by piece', () => {
    const p = baseProject()
    const v = addVideo(p, 0)
    const aid = separateAudio(p, v.id)
    const ids = splitClipAtTimes(p, v.id, [S(3), S(6)])
    const auds = clipsOn(p, p.clips[aid].trackId) as AudioClip[]
    expect(auds.map((a) => a.linkedClipId)).toEqual(ids)
    expect(audioTrack(p)).toBeTruthy()
  })
})

describe('caption tools', () => {
  function track(p: Project) {
    const v = addVideo(p, 0)
    return captionsFor(p, v, [[0, 3, 'hello there world'], [3.8, 5.5, 'Nadel wins'], [6.5, 8, 'Nadel again']])
  }

  it('finds and replaces across captions in one step, keeping word timing', () => {
    const p = baseProject()
    const { trackId } = track(p)
    expect(findInText(p, [trackId], 'nadel').map((m) => m.count)).toEqual([1, 1])
    expect(findInText(p, [trackId], 'nadel', { caseSensitive: true })).toEqual([])
    expect(findInText(p, null, 'the', { wholeWord: true })).toEqual([])
    const before = (clipsOn(p, trackId)[1] as TextClip).text.words!
    expect(replaceInText(p, [trackId], 'Nadel', 'Nadal')).toBe(2)
    const c = clipsOn(p, trackId)[1] as TextClip
    expect(c.text.content).toBe('Nadal wins')
    expect(c.text.words).toEqual([{ ...before[0], text: 'Nadal' }, before[1]])
    expect(() => replaceInText(p, [trackId], 'zzz', 'y')).toThrow(/not found/)
  })

  it('splits a caption at a word and merges captions back', () => {
    const p = baseProject()
    const { trackId } = track(p)
    const first = clipsOn(p, trackId)[0] as TextClip
    expect(wordIndexAtCaret('hello there world', 12)).toBe(2)
    expect(wordIndexAtCaret('hello there world', 8)).toBe(1)
    const [l, r] = splitCaptionAtWord(p, first.id, 2)
    const L = p.clips[l] as TextClip
    const R = p.clips[r] as TextClip
    expect([L.text.content, R.text.content]).toEqual(['hello there', 'world'])
    expect(R.start).toBe(S(2)) // the start of "world"
    expect(() => splitCaptionAtWord(p, l, 0)).toThrow()
    const merged = mergeCaptions(p, [l, r])
    const M = p.clips[merged] as TextClip
    expect(M.text.content).toBe('hello there world')
    expect(M.duration).toBe(S(3))
    expect(M.text.words!.map((w) => w.text)).toEqual(['hello', 'there', 'world'])
    // Not neighbours: refuse.
    const caps = clipsOn(p, trackId)
    expect(() => mergeCaptions(p, [caps[0].id, caps[2].id])).toThrow(/next to each other/)
    expect(validateProject(p)).toEqual([])
  })

  it('re-splits a caption track to short captions keeping word times', () => {
    const p = baseProject()
    const { trackId } = track(p)
    const before = transcriptWords(p).map((w) => [w.text, w.start, w.end])
    const ids = resplitCaptionTrack(p, trackId, cueOptionsFor('short'))
    const caps = ids.map((id) => p.clips[id] as TextClip)
    expect(caps.every((c) => contentWords(c.text.content).length <= 3)).toBe(true)
    expect(transcriptWords(p).map((w) => [w.text, w.start, w.end])).toEqual(before)
    expect(validateProject(p)).toEqual([])
  })

  it('caps generated captions at the word limit', () => {
    const cues = segmentsToCues([{ text: 'one two three four five six seven', start: 0, end: 3 }], 3, cueOptionsFor('short'))
    expect(cues.every((c) => contentWords(c.text).length <= 3)).toBe(true)
    expect(cues.map((c) => c.text).join(' ')).toBe('one two three four five six seven')
  })

  it('short captions show 2-3 words, never a stranded one inside a phrase', () => {
    const say = (text: string, at = 0) => text.split(' ').map((t, i) => ({ text: t, start: at + i * 0.4, end: at + (i + 1) * 0.4 }))
    const cut = (words: ReturnType<typeof say>) => segmentsToCues([{ text: words.map((w) => w.text).join(' '), start: 0, end: 20, words }], 20, cueOptionsFor('short'))
    const cues = cut(say('this is how you serve a ball'))
    expect(cues.map((c) => c.text)).toEqual(['this is how', 'you serve', 'a ball'])
    expect(cues[1].end).toBeCloseTo(cues[2].start) // the moved word took its time along
    expect(cues[2].start).toBeCloseTo(2)
    // A word alone after a pause or a sentence end stays alone.
    expect(cut([...say('hit it hard'), ...say('wow', 5)]).map((c) => c.text)).toEqual(['hit it hard', 'wow'])
    expect(cut(say('hit it hard. Wow')).map((c) => c.text)).toEqual(['hit it hard.', 'Wow'])
  })

  it('one-press captions use the Classic look around the bottom third of a vertical video', () => {
    const p = createProject('t')
    p.settings.width = 1080
    p.settings.height = 1920
    const style = CAPTION_STYLE_PRESETS.find((x) => x.id === QUICK_CAPTION_STYLE)!
    const { clipIds } = insertCaptionTrack(p, [{ start: 0, end: 1e6, text: 'hit it hard' }], 'Captions', style, quickCaptionLayout(p.settings))
    const c = p.clips[clipIds[0]] as TextClip
    expect(c.visual.transform.y).toBe(0.7)
    expect(c.text).toMatchObject({ fontFamily: 'Montserrat', color: '#FFFFFF', uppercase: false, stroke: { enabled: true, color: '#000000' }, background: { enabled: false }, wordStyle: { animation: 'none' } })
    expect(quickCaptionLayout({ width: 1920, height: 1080 }).y).toBeGreaterThan(0.8)
    expect(validateProject(p)).toEqual([])
  })
})
