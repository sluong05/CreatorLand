import { describe, expect, it } from 'vitest'
import { Lexicon, normalizeText, numberWords, phonemize, splitForSpeech, wordPhonemes } from '@core/ai/g2p'

const lex = new Lexicon([
  { hello: 'həlˈO', world: 'wˈɜɹld', caption: 'kˈæpʃən', edit: 'ˈɛdɪt', make: 'mˈAk', stop: 'stˈɑp', box: 'bˈɑks', want: 'wˈɑnt', play: 'plˈA', creator: 'kɹiˈAɾəɹ', land: 'lˈænd', read: { DEFAULT: 'ɹˈid', VBD: 'ɹˈɛd' }, apple: 'ˈæpᵊl', one: 'wˈʌn', two: 'tˈu', twenty: 'twˈɛnti', three: 'θɹˈi', first: 'fˈɜɹst', hundred: 'hˈʌndɹəd', nineteen: 'nˌIntˈin', ninety: 'nˈIndi', eight: 'ˈAt', dollars: 'dˈɑləɹz', percent: 'pəɹsˈɛnt', point: 'pˈYnt', five: 'fˈIv' },
  { quick: 'kwˈɪk' }
])

describe('dictionary text to phonemes for Kokoro (no eSpeak)', () => {
  it('numbers, years, ordinals, money and percentages are spelled out', () => {
    expect(numberWords(0)).toBe('zero')
    expect(numberWords(123)).toBe('one hundred twenty three')
    expect(numberWords(2_005_000)).toBe('two million five thousand')
    expect(normalizeText('In 1998 we had 3 boxes')).toBe('In nineteen ninety eight we had three boxes')
    expect(normalizeText('the 21st time')).toBe('the twenty first time')
    expect(normalizeText('$5.25 and 50%')).toBe('five dollars twenty five cents and fifty percent')
    expect(normalizeText('pi is 3.14')).toBe('pi is three point one four')
  })

  it('looks words up (any case), with -s / -ed / -ing / -ly endings on known stems', () => {
    expect(wordPhonemes('Hello', lex)).toBe('həlˈO')
    expect(wordPhonemes('read', lex)).toBe('ɹˈid')
    expect(wordPhonemes('captions', lex)).toBe('kˈæpʃənz')
    expect(wordPhonemes('stops', lex)).toBe('stˈɑps')
    expect(wordPhonemes('boxes', lex)).toBe('bˈɑksᵻz')
    expect(wordPhonemes('wanted', lex)).toBe('wˈɑntᵻd')
    expect(wordPhonemes('played', lex)).toBe('plˈAd')
    expect(wordPhonemes('stopped', lex)).toBe('stˈɑpt')
    expect(wordPhonemes('making', lex)).toBe('mˈAkɪŋ')
    expect(wordPhonemes('editing', lex)).toBe('ˈɛdɪtɪŋ')
    expect(wordPhonemes('quickly', lex)).toBe('kwˈɪkli')
  })

  it('unknown words: acronyms spelled, compounds split into known pieces, else letters', () => {
    expect(wordPhonemes('AI', lex)).toBe('ˈAˈI')
    expect(wordPhonemes('CreatorLand', lex)).toBe('kɹiˈAɾəɹlˈænd')
    expect(wordPhonemes('zq', lex)).toBe('zˈikjˈu')
    expect(wordPhonemes('apple-box', lex)).toBe('ˈæpᵊl bˈɑks')
  })

  it('sentences: punctuation kept for prosody, articles by context', () => {
    expect(phonemize('Hello, world!', lex)).toBe('həlˈO, wˈɜɹld!')
    expect(phonemize('the apple', lex)).toBe('ði ˈæpᵊl')
    expect(phonemize('The world.', lex)).toBe('ðə wˈɜɹld.')
    expect(phonemize('a caption', lex)).toBe('ɐ kˈæpʃən')
    expect(phonemize('', lex)).toBe('')
  })

  it('long text is split at sentence, then clause boundaries', () => {
    const t = 'One. Two two two. ' + 'word, '.repeat(80) + 'end.'
    const parts = splitForSpeech(t, 60)
    expect(parts.every((p) => p.length <= 60)).toBe(true)
    expect(parts.join(' ').replace(/\s+/g, ' ')).toBe(t.trim().replace(/\s+/g, ' '))
    expect(splitForSpeech('Short one.')).toEqual(['Short one.'])
  })
})
