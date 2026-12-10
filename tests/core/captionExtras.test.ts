import { describe, expect, it } from 'vitest'
import { addClip, addTrack, createProject, createTextClip, createAudioClip } from '@core/index'
import { addCaptionEmojis, emojiForText, hasEmoji, removeCaptionEmojis } from '@core/text/captionEmoji'
import { replaceSpeech, speechHash, staleSpeech } from '@core/text/speechLink'
import { setTextContent } from '@core/text/words'
import type { AudioClip, MediaAsset, TextClip } from '@core/model/types'
import { S, audioMedia } from './fixtures'

describe('caption emoji (TX-045)', () => {
  it('finds a fitting emoji, with stems', () => {
    expect(['🍕', '❤️']).toContain(emojiForText('I love pizza'))
    expect(emojiForText('we are winning the match')).toBe('🏆')
    expect(emojiForText('Puppies!')).toBe('🐶')
    expect(emojiForText('the of and')).toBeNull()
    expect(hasEmoji('hi 🍕')).toBe(true)
    expect(hasEmoji('plain')).toBe(false)
  })

  it('adds at most one emoji per cue, skips cues that have one, and removes only its own', () => {
    const p = createProject('e')
    const tr = addTrack(p, 'text')
    const a = addClip(p, createTextClip({ trackId: tr.id, start: 0 }, { content: 'I love pizza' }, S(2))) as TextClip
    const b = addClip(p, createTextClip({ trackId: tr.id, start: S(2) }, { content: 'nothing here' }, S(2))) as TextClip
    const c = addClip(p, createTextClip({ trackId: tr.id, start: S(4) }, { content: 'Coffee ☕ time' }, S(2))) as TextClip
    a.text.runs = [{ start: 2, end: 6, color: '#ff0' }]
    expect(addCaptionEmojis(p, { trackId: tr.id })).toBe(1)
    const after = (p.clips[a.id] as TextClip).text.content
    expect(after.startsWith('I love pizza ')).toBe(true)
    expect([...after.matchAll(/\p{Extended_Pictographic}/gu)].length).toBe(1)
    expect((p.clips[a.id] as TextClip).text.runs).toEqual([{ start: 2, end: 6, color: '#ff0' }])
    expect((p.clips[b.id] as TextClip).text.content).toBe('nothing here')
    expect((p.clips[c.id] as TextClip).text.content).toBe('Coffee ☕ time')
    // Second run adds nothing more.
    expect(addCaptionEmojis(p, { trackId: tr.id })).toBe(0)
    expect(removeCaptionEmojis(p, { trackId: tr.id })).toBe(1)
    expect((p.clips[a.id] as TextClip).text.content).toBe('I love pizza')
    expect((p.clips[c.id] as TextClip).text.content).toBe('Coffee ☕ time')
    addCaptionEmojis(p, { clipIds: [a.id] }, { position: 'start' })
    expect(/^\p{Extended_Pictographic}/u.test((p.clips[a.id] as TextClip).text.content)).toBe(true)
    expect(() => addCaptionEmojis(p, {})).toThrow()
  })
})

describe('speech linked to its text (TX-030)', () => {
  it('detects edits and swaps the speech in place', () => {
    const p = createProject('s')
    const tt = addTrack(p, 'text')
    const at = addTrack(p, 'audio')
    const text = addClip(p, createTextClip({ trackId: tt.id, start: S(1) }, { content: 'Hello there' }, S(3))) as TextClip
    const m1: MediaAsset = { ...audioMedia('med_s1', 1.5), hasAudio: true }
    const m2: MediaAsset = { ...audioMedia('med_s2', 4), hasAudio: true }
    p.media[m1.id] = m1
    p.media[m2.id] = m2
    const speech = addClip(p, { ...createAudioClip(m1, { trackId: at.id, start: S(1) }), ttsSource: { textClipId: text.id, voice: 'Daniel', contentHash: speechHash('Hello there') } }) as AudioClip
    const next = addClip(p, createAudioClip(m1, { trackId: at.id, start: S(3) })) as AudioClip
    expect(staleSpeech(p, text)).toEqual([])
    setTextContent(p.clips[text.id] as TextClip, 'Hello there, friend')
    expect(staleSpeech(p, p.clips[text.id] as TextClip).map((c) => c.id)).toEqual([speech.id])
    replaceSpeech(p, speech.id, m2.id, 'Hello there, friend')
    const s2 = p.clips[speech.id] as AudioClip
    expect(s2.mediaId).toBe(m2.id)
    expect(s2.start).toBe(S(1))
    expect(s2.duration).toBe(S(4))
    expect(s2.ttsSource?.voice).toBe('Daniel')
    expect(staleSpeech(p, p.clips[text.id] as TextClip)).toEqual([])
    // The longer speech would run into the next clip: it moved to a free track instead of being cut.
    expect(s2.trackId).not.toBe(next.trackId)
    expect(() => replaceSpeech(p, next.id, m2.id, 'x')).toThrow()
  })
})
