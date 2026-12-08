import { describe, expect, it } from 'vitest'
import { cuesForClip, insertCaptionTrack, segmentsToCues } from '../../src/core/ai/captions'
import { createProject, createTextClip } from '../../src/core/model/factories'
import { resolveFrame } from '../../src/core/composition/resolve'
import { planDirect } from '../../src/core/export/directPlan'
import { addClip, splitClip, trimClipStart } from '../../src/core/timeline/operations'
import { applySubtitleStyleToTrack, addSubtitleCue } from '../../src/core/text/subtitles'
import {
  CAPTION_STYLE_PRESETS,
  applyCaptionStyleToTrack,
  contentWords,
  estimateWords,
  retimeWords,
  setTextContent,
  setWordEnd,
  setWordStart,
  wordAnimState,
  wordLook,
  wordsForText,
  WORD_ANIM_SECONDS
} from '../../src/core/text/words'
import type { CaptionWord, TextClip } from '../../src/core/model/types'

const W = (text: string, start: number, end: number): CaptionWord => ({ text, start, end })

describe('word timing', () => {
  it('estimates words across a span in proportion to their length', () => {
    const w = estimateWords('a bbb', 0, 600)
    expect(w.map((x) => x.text)).toEqual(['a', 'bbb'])
    expect(w[0]).toMatchObject({ start: 0, end: 200 })
    expect(w[1]).toMatchObject({ start: 200, end: 600 })
    expect(estimateWords('', 0, 10)).toEqual([])
  })

  it('keeps unchanged words when the text is edited', () => {
    const old = [W('Game', 0, 1e5), W('set', 1e5, 3e5), W('match', 3e5, 6e5)]
    // A typo fix replaces one word: it takes the replaced word's time.
    expect(retimeWords(old, 'Game sett match', { start: 0, end: 6e5 })).toEqual([W('Game', 0, 1e5), W('sett', 1e5, 3e5), W('match', 3e5, 6e5)])
    // Case and punctuation changes keep every time.
    expect(retimeWords(old, 'GAME, set, match!', { start: 0, end: 6e5 }).map((w) => [w.start, w.end])).toEqual([
      [0, 1e5],
      [1e5, 3e5],
      [3e5, 6e5]
    ])
    // Deleting a word: the others keep their times.
    expect(retimeWords(old, 'Game match', { start: 0, end: 6e5 })).toEqual([W('Game', 0, 1e5), W('match', 3e5, 6e5)])
    // Inserting a word splits the time of the word before it.
    const ins = retimeWords(old, 'Game set and match', { start: 0, end: 6e5 })
    expect(ins.map((w) => w.text)).toEqual(['Game', 'set', 'and', 'match'])
    expect(ins[1]).toEqual(W('set', 1e5, 2e5))
    expect(ins[2]).toEqual(W('and', 2e5, 3e5))
    expect(ins[3]).toEqual(W('match', 3e5, 6e5))
    // Inserting at the very start takes from the first word.
    const first = retimeWords(old, 'Oh Game set match', { start: 0, end: 6e5 })
    expect(first[0]).toEqual(W('Oh', 0, 5e4))
    expect(first[1]).toEqual(W('Game', 5e4, 1e5))
    // Replacing two words with three shares their span.
    const rep = retimeWords(old, 'Game point to Federer', { start: 0, end: 6e5 })
    expect(rep.map((w) => w.text)).toEqual(['Game', 'point', 'to', 'Federer'])
    expect(rep[1].start).toBe(1e5)
    expect(rep[3].end).toBe(6e5)
    for (let i = 1; i < rep.length; i++) expect(rep[i].start).toBeGreaterThanOrEqual(rep[i - 1].end)
  })

  it('setTextContent re-aligns timing only on timed captions', () => {
    const plain = createTextClip({ trackId: 't', start: 0 }, { content: 'Hello' }, 1e6)
    setTextContent(plain, 'Hello there')
    expect(plain.text.words).toBeUndefined()
    const timed = createTextClip({ trackId: 't', start: 0 }, { content: 'Hello world', words: [W('Hello', 0, 4e5), W('world', 4e5, 9e5)] }, 1e6)
    setTextContent(timed, 'Hello big world')
    expect(timed.text.words?.map((w) => w.text)).toEqual(['Hello', 'big', 'world'])
    expect(timed.text.words?.[2]).toEqual(W('world', 4e5, 9e5))
    setTextContent(timed, '')
    expect(timed.text.words).toBeUndefined()
  })

  it('wordsForText falls back to estimates when words and content disagree', () => {
    const c = createTextClip({ trackId: 't', start: 0 }, { content: 'one two three' }, 3e6)
    expect(wordsForText(c.text, c.duration)).toHaveLength(3)
    c.text.words = [W('one', 0, 1e6), W('two', 1e6, 2e6)]
    expect(wordsForText(c.text, c.duration).map((w) => w.text)).toEqual(['one', 'two', 'three'])
  })

  it('editing one word time moves its neighbour and never overlaps', () => {
    const w = [W('a', 0, 1e5), W('b', 1e5, 2e5), W('c', 2e5, 3e5)]
    setWordStart(w, 1, 1.5e5)
    expect(w[0].end).toBe(1.5e5)
    expect(w[1].start).toBe(1.5e5)
    setWordStart(w, 1, -5) // clamped after the previous word's start
    expect(w[1].start).toBeGreaterThan(w[0].start)
    setWordEnd(w, 1, 2.5e5, 3e5)
    expect(w[2].start).toBe(2.5e5)
    setWordEnd(w, 2, 9e9, 3e5)
    expect(w[2].end).toBe(3e5)
  })
})

describe('timeline edits keep words on their sound', () => {
  function caption(): { p: ReturnType<typeof createProject>; id: string } {
    const p = createProject()
    const track = p.tracks.find((t) => t.kind === 'text') ?? (() => {
      const r = insertCaptionTrack(p, [{ start: 1e6, end: 3e6, text: 'one two three four', words: [W('one', 1e6, 1.5e6), W('two', 1.5e6, 2e6), W('three', 2e6, 2.5e6), W('four', 2.5e6, 3e6)] }])
      return p.tracks.find((t) => t.id === r.trackId)!
    })()
    const id = Object.values(p.clips).find((c) => c.trackId === track.id)!.id
    return { p, id }
  }

  it('makes words clip-local when the caption is created', () => {
    const { p, id } = caption()
    const c = p.clips[id] as TextClip
    expect(c.start).toBe(1e6)
    expect(c.text.words).toEqual([W('one', 0, 5e5), W('two', 5e5, 1e6), W('three', 1e6, 1.5e6), W('four', 1.5e6, 2e6)])
  })

  it('trimming the start keeps each word at the same timeline time', () => {
    const { p, id } = caption()
    trimClipStart(p, id, 1.2e6)
    const c = p.clips[id] as TextClip
    expect(c.start + c.text.words![1].start).toBe(1.5e6)
  })

  it('splitting a caption gives each half its words', () => {
    const { p, id } = caption()
    const [l, r] = splitClip(p, id, 2e6)!
    const L = p.clips[l] as TextClip
    const R = p.clips[r] as TextClip
    expect(L.text.content).toBe('one two')
    expect(R.text.content).toBe('three four')
    expect(R.text.words).toEqual([W('three', 0, 5e5), W('four', 5e5, 1e6)])
  })

  it('styling all subtitles keeps each cue its own words; new cues start without timing', () => {
    const p = createProject()
    insertCaptionTrack(p, [
      { start: 0, end: 1e6, text: 'first cue', words: [W('first', 0, 4e5), W('cue', 4e5, 1e6)] },
      { start: 2e6, end: 3e6, text: 'second', words: [W('second', 2e6, 3e6)] }
    ])
    const clips = Object.values(p.clips) as TextClip[]
    applySubtitleStyleToTrack(p, clips[0].id)
    expect(clips[1].text.words).toEqual([W('second', 0, 1e6)])
    const added = addSubtitleCue(p, 5e6, { trackId: clips[0].trackId, text: 'new' })
    expect(added.text.words).toBeUndefined()
  })
})

describe('auto captions with word timestamps', () => {
  it('groups recognized words into cues and keeps their times', () => {
    const cues = segmentsToCues(
      [
        {
          text: ' Great serve. What a rally!',
          start: 0,
          end: 3,
          words: [
            { text: ' Great', start: 0, end: 0.4 },
            { text: ' serve', start: 0.4, end: 0.9 },
            { text: '.', start: 0.9, end: 0.9 },
            { text: ' What', start: 1.6, end: 1.9 },
            { text: ' a', start: 1.9, end: 2 },
            { text: ' rally!', start: 2, end: 2.6 }
          ]
        }
      ],
      10
    )
    expect(cues.map((c) => c.text)).toEqual(['Great serve.', 'What a rally!'])
    expect(cues[0].words?.map((w) => [w.text, w.start, w.end])).toEqual([
      ['Great', 0, 0.4],
      ['serve.', 0.4, 0.9]
    ])
    expect(cues[1].start).toBe(1.6)
  })

  it('maps words onto the clip timeline (speed and reverse)', () => {
    const cues = [{ start: 1, end: 2, text: 'a b', words: [{ text: 'a', start: 1, end: 1.5 }, { text: 'b', start: 1.5, end: 2 }] }]
    const fast = cuesForClip(cues, { start: 10e6, duration: 5e6, speed: 2, reverse: false })
    expect(fast[0].words).toEqual([W('a', 10.5e6, 10.75e6), W('b', 10.75e6, 11e6)])
    const rev = cuesForClip(cues, { start: 0, duration: 4e6, speed: 1, reverse: true })
    expect(rev[0].text).toBe('b a')
    expect(rev[0].words).toEqual([W('b', 2e6, 2.5e6), W('a', 2.5e6, 3e6)])
  })

  it('applies a caption style preset and estimates timing when the model gave none', () => {
    const p = createProject()
    const preset = CAPTION_STYLE_PRESETS.find((x) => x.id === 'pop-green')!
    const r = insertCaptionTrack(p, [{ start: 0, end: 2e6, text: 'no word times here' }], 'Captions', preset)
    const c = p.clips[r.clipIds[0]] as TextClip
    expect(c.text.wordStyle?.animation).toBe('pop')
    expect(c.text.uppercase).toBe(true)
    expect(c.text.words).toHaveLength(4)
    expect(c.text.words![3].end).toBe(2e6)
  })
})

describe('animated caption state', () => {
  function animated(animation: 'highlight' | 'pop' | 'karaoke' | 'reveal' | 'single' = 'pop'): TextClip {
    const c = createTextClip({ trackId: 't', start: 0 }, { content: 'a b c', words: [W('a', 0, 1e6), W('b', 1e6, 2e6), W('c', 2.5e6, 3e6)] }, 3e6)
    c.text.wordStyle = { animation, color: '#ff0000', boxColor: '#00ff00', scale: 1.3 }
    return c
  }

  it('finds the spoken word; it stays lit through a pause', () => {
    const c = animated()
    expect(wordAnimState(c.text, 0, c.duration)?.index).toBe(0)
    expect(wordAnimState(c.text, 1.5e6, c.duration)?.index).toBe(1)
    expect(wordAnimState(c.text, 2.2e6, c.duration)?.index).toBe(1) // gap before "c"
    expect(wordAnimState(c.text, 2.6e6, c.duration)?.index).toBe(2)
    c.text.wordStyle!.animation = 'none'
    expect(wordAnimState(c.text, 0, c.duration)).toBeUndefined()
  })

  it('pop: the spoken word grows then settles; others are plain', () => {
    const style = animated().text.wordStyle!
    expect(wordLook(style, 1, { index: 1, since: 0, frac: 0 }).scale).toBeCloseTo(1, 5)
    const settled = wordLook(style, 1, { index: 1, since: WORD_ANIM_SECONDS, frac: 0 })
    expect(settled.scale).toBeCloseTo(1.3, 5)
    expect(settled.color).toBe('#ff0000')
    expect(wordLook(style, 0, { index: 1, since: 0.05, frac: 0 })).toMatchObject({ scale: 1, color: null, visible: true })
  })

  it('reveal hides words not yet said; single shows only the spoken word; karaoke fills', () => {
    const s = { index: 1, since: WORD_ANIM_SECONDS, frac: 0.5 }
    const reveal = animated('reveal').text.wordStyle!
    expect(wordLook(reveal, 2, s).visible).toBe(false)
    expect(wordLook(reveal, 0, s).visible).toBe(true)
    const single = animated('single').text.wordStyle!
    expect(wordLook(single, 0, s).visible).toBe(false)
    expect(wordLook(single, 1, s).visible).toBe(true)
    const kara = animated('karaoke').text.wordStyle!
    expect(wordLook(kara, 0, s)).toMatchObject({ color: '#ff0000', colorFrac: 1 })
    expect(wordLook(kara, 1, s)).toMatchObject({ color: '#ff0000', colorFrac: 0.5 })
    expect(wordLook(kara, 2, s).color).toBeNull()
  })

  it('the resolver hands the state to the drawer, and the export planner sees each change', () => {
    const p = createProject()
    const r = insertCaptionTrack(p, [{ start: 0, end: 3e6, text: 'one two three', words: [W('one', 0, 1e6), W('two', 1e6, 2e6), W('three', 2e6, 3e6)] }], 'Captions', CAPTION_STYLE_PRESETS[0])
    const layerAt = (t: number) => resolveFrame(p, t).layers.find((l) => l.clipId === r.clipIds[0])!
    expect(layerAt(0.5e6).wordAnim?.index).toBe(0)
    expect(layerAt(1.5e6).wordAnim?.index).toBe(1)
    // Fast export draws each distinct caption state once: highlight = one state per word.
    const fps = 30
    const at = (i: number) => Math.round((i * 1e6) / fps)
    const plan = planDirect(90, (i) => resolveFrame(p, at(i)), at)
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    expect(plan.plan.overlays.map((g) => [g.startFrame, g.frames])).toEqual([
      [0, 30],
      [30, 30],
      [60, 30]
    ])
    // Pop: a few distinct frames while a word pops in, then it holds.
    for (const c of Object.values(p.clips)) if (c.type === 'text') c.text.wordStyle = { ...c.text.wordStyle!, animation: 'pop' }
    const pop = planDirect(90, (i) => resolveFrame(p, at(i)), at)
    expect(pop.ok).toBe(true)
    if (!pop.ok) return
    const groups = pop.plan.overlays
    expect(groups.length).toBeGreaterThan(3)
    expect(groups.length).toBeLessThanOrEqual(3 * Math.ceil(WORD_ANIM_SECONDS * fps + 1))
    expect(groups[groups.length - 1].frames).toBeGreaterThan(20)
  })

  it('applies a preset to every caption on a track', () => {
    const p = createProject()
    insertCaptionTrack(p, [
      { start: 0, end: 1e6, text: 'a' },
      { start: 2e6, end: 3e6, text: 'b c' }
    ])
    const trackId = p.tracks[0].id
    const n = applyCaptionStyleToTrack(p, trackId, { wordStyle: { animation: 'box', color: '#fff', boxColor: '#f0f', scale: 1.1 } })
    expect(n).toBe(2)
    const clips = (Object.values(p.clips) as TextClip[]).filter((c) => c.trackId === trackId)
    expect(clips.every((c) => c.text.wordStyle?.animation === 'box')).toBe(true)
    expect(clips.map((c) => contentWords(c.text.content).length)).toEqual(clips.map((c) => c.text.words?.length))
  })
})

void addClip
