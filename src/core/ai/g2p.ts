/**
 * English text → phonemes for the optional Kokoro neural voice (AI-015).
 *
 * Dictionary based, with no eSpeak (GPL) fallback: words are looked up in
 * misaki's American English lexicons (Apache-2.0, "gold" then "silver"),
 * with misaki's conventions for -s / -ed / -ing endings, numbers spelled out,
 * acronyms read letter by letter, and unknown words split into known pieces
 * (or spelled) instead of guessed by a rule engine. Output uses misaki's
 * phoneme alphabet (the one Kokoro was trained on), words separated by spaces.
 */

/** misaki lexicon: word → phonemes, or per part-of-speech variants (we use DEFAULT). */
export type LexiconData = Record<string, string | Record<string, string | null> | null>

export class Lexicon {
  constructor(private readonly tables: LexiconData[]) {}

  private raw(w: string): string | null {
    for (const t of this.tables) {
      const v = t[w]
      if (typeof v === 'string') return v
      if (v && typeof v === 'object') {
        const d = v.DEFAULT ?? Object.values(v).find((x) => typeof x === 'string')
        if (typeof d === 'string') return d
      }
    }
    return null
  }

  /** Phonemes of a word as written, lower-case or capitalized; null if unknown. */
  get(word: string): string | null {
    if (!word) return null
    return this.raw(word) ?? this.raw(word.toLowerCase()) ?? this.raw(word[0].toUpperCase() + word.slice(1).toLowerCase())
  }
}

const LETTERS: Record<string, string> = {
  a: 'ˈA', b: 'bˈi', c: 'sˈi', d: 'dˈi', e: 'ˈi', f: 'ˈɛf', g: 'ʤˈi', h: 'ˈAʧ', i: 'ˈI', j: 'ʤˈA', k: 'kˈA', l: 'ˈɛl', m: 'ˈɛm',
  n: 'ˈɛn', o: 'ˈO', p: 'pˈi', q: 'kjˈu', r: 'ˈɑɹ', s: 'ˈɛs', t: 'tˈi', u: 'jˈu', v: 'vˈi', w: 'dˈʌbᵊljˌu', x: 'ˈɛks', y: 'wˈI', z: 'zˈi'
}

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
const SCALES: [number, string][] = [
  [1e12, 'trillion'],
  [1e9, 'billion'],
  [1e6, 'million'],
  [1e3, 'thousand']
]

/** An integer in words ("one hundred twenty three"). */
export function numberWords(n: number): string {
  if (!Number.isFinite(n)) return ''
  if (n < 0) return `minus ${numberWords(-n)}`
  n = Math.floor(n)
  if (n < 20) return ONES[n]
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : '')
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred` + (n % 100 ? ` ${numberWords(n % 100)}` : '')
  for (const [v, name] of SCALES) if (n >= v) return `${numberWords(Math.floor(n / v))} ${name}` + (n % v ? ` ${numberWords(n % v)}` : '')
  return String(n)
}

const ORDINAL_FIX: Record<string, string> = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' }

function ordinalWords(n: number): string {
  const w = numberWords(n).split(' ')
  const last = w.pop()!
  const fixed = ORDINAL_FIX[last] ?? (last.endsWith('y') ? `${last.slice(0, -1)}ieth` : `${last}th`)
  return [...w, fixed].join(' ')
}

/** Spell out numbers, years, ordinals, decimals, percentages and simple currency so the lexicon can read them. */
export function normalizeText(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/\$(\d+(?:,\d{3})*)(?:\.(\d{2}))?/g, (_, d: string, c?: string) => {
      const n = parseInt(d.replace(/,/g, ''), 10)
      return `${numberWords(n)} ${n === 1 ? 'dollar' : 'dollars'}` + (c && +c ? ` ${numberWords(+c)} ${+c === 1 ? 'cent' : 'cents'}` : '')
    })
    .replace(/(\d+)(st|nd|rd|th)\b/gi, (_, d: string) => ordinalWords(parseInt(d, 10)))
    .replace(/(\d+(?:,\d{3})*)\.(\d+)/g, (_, a: string, b: string) => `${numberWords(parseInt(a.replace(/,/g, ''), 10))} point ${b.split('').map((x) => ONES[+x]).join(' ')}`)
    .replace(/(\d+(?:,\d{3})+|\d+)/g, (d: string) => {
      const n = parseInt(d.replace(/,/g, ''), 10)
      // Years read in pairs ("nineteen ninety"), other numbers in full.
      if (!d.includes(',') && d.length === 4 && n >= 1100 && n < 2000 && n % 100 !== 0) return `${numberWords(Math.floor(n / 100))} ${numberWords(n % 100)}`
      return numberWords(n)
    })
    .replace(/%/g, ' percent')
    .replace(/&/g, ' and ')
}

const VOICELESS = new Set(['p', 't', 'k', 'f', 'θ'])
const SIBILANT = new Set(['s', 'z', 'ʃ', 'ʒ', 'ʧ', 'ʤ'])

function lastSound(ph: string): string {
  const s = ph.replace(/[ˈˌː]/g, '')
  return s[s.length - 1] ?? ''
}

/** -s / -es / -'s on a known stem (misaki's rule). */
function plural(stem: string): string {
  const l = lastSound(stem)
  return stem + (SIBILANT.has(l) ? 'ᵻz' : VOICELESS.has(l) ? 's' : 'z')
}

function past(stem: string): string {
  const l = lastSound(stem)
  return stem + (l === 't' || l === 'd' ? 'ᵻd' : VOICELESS.has(l) || l === 'ʃ' || l === 'ʧ' || l === 's' ? 't' : 'd')
}

/** Phonemes of one word (letters, apostrophes, hyphens), never null. */
export function wordPhonemes(word: string, lex: Lexicon, depth = 0): string {
  const hit = lex.get(word)
  if (hit) return hit
  const w = word.toLowerCase()
  if (word.includes('-')) return word.split('-').filter(Boolean).map((p) => wordPhonemes(p, lex, depth)).join(' ')
  // Acronyms: read letter by letter.
  if (/^[A-Z]{2,5}s?$/.test(word)) {
    const s = word.endsWith('s') && word.length > 2 && word.slice(0, -1) === word.slice(0, -1).toUpperCase() && /[A-Z]s$/.test(word) ? word.slice(0, -1) : word
    const spelled = [...s.toLowerCase()].map((c) => LETTERS[c]).join('')
    return s !== word ? plural(spelled) : spelled
  }
  const tryStem = (stem: string) => (stem.length >= 2 ? lex.get(stem) : null)
  if (w.endsWith("'s")) {
    const s = tryStem(word.slice(0, -2))
    if (s) return plural(s)
  }
  if (w.endsWith('s') && !w.endsWith('ss')) {
    const s = tryStem(word.slice(0, -1)) ?? (w.endsWith('es') ? tryStem(word.slice(0, -2)) : null) ?? (w.endsWith('ies') ? tryStem(`${word.slice(0, -3)}y`) : null)
    if (s) return plural(s)
  }
  if (w.endsWith('ed')) {
    const s = tryStem(word.slice(0, -2)) ?? tryStem(word.slice(0, -1)) ?? (w.length > 4 && w[w.length - 3] === w[w.length - 4] ? tryStem(word.slice(0, -3)) : null)
    if (s) return past(s)
  }
  if (w.endsWith('ing')) {
    const s = tryStem(word.slice(0, -3)) ?? tryStem(`${word.slice(0, -3)}e`) ?? (w.length > 5 && w[w.length - 4] === w[w.length - 5] ? tryStem(word.slice(0, -4)) : null)
    if (s) return `${s}ɪŋ`
  }
  if (w.endsWith('ly')) {
    const s = tryStem(word.slice(0, -2))
    if (s) return `${s}li`
  }
  // Unknown: the longest known start (3+ letters) and the rest, else spell it.
  if (depth < 4 && w.length > 3) {
    for (let k = w.length - 1; k >= 3; k--) {
      const head = lex.get(w.slice(0, k))
      if (head && /[a-z]/.test(w.slice(k))) return head + wordPhonemes(w.slice(k), lex, depth + 1)
    }
  }
  return [...w].map((c) => LETTERS[c] ?? '').join('')
}

const PUNCT = new Set([',', '.', '!', '?', ';', ':', '—', '…', '“', '”', '(', ')'])

/** A sentence-ish piece of text → misaki phoneme string ("həlˈO, wˈɜɹld!"). */
export function phonemize(text: string, lex: Lexicon): string {
  const norm = normalizeText(text)
  const tokens = norm.match(/[A-Za-z][A-Za-z'’-]*|[.,!?;:—…“”()]|--|\S/g) ?? []
  const out: string[] = []
  for (let i = 0; i < tokens.length; i++) {
    let t = tokens[i]
    if (t === '--') t = '—'
    if (PUNCT.has(t)) {
      if (t === '“' || t === '(') out.push(t)
      else if (out.length) out[out.length - 1] += t
      continue
    }
    if (!/[A-Za-z]/.test(t)) continue
    t = t.replace(/'+$/, '')
    const next = tokens.slice(i + 1).find((x) => /[A-Za-z]/.test(x)) ?? ''
    let ph: string
    // misaki's special cases for the articles.
    if (t.toLowerCase() === 'the') ph = /^[aeiouAEIOU]/.test(next) ? 'ði' : 'ðə'
    else if (t === 'a') ph = 'ɐ'
    else if (t.toLowerCase() === 'an') ph = 'ən'
    else ph = wordPhonemes(t, lex)
    if (out.length && (out[out.length - 1] === '“' || out[out.length - 1] === '(')) out[out.length - 1] += ph
    else out.push(ph)
  }
  return out.join(' ').trim()
}

/** Split text into pieces of at most `maxChars` characters at sentence (then clause, then word) boundaries. */
export function splitForSpeech(text: string, maxChars = 220): string[] {
  const sentences = text.replace(/\s+/g, ' ').trim().match(/[^.!?…]+[.!?…]*["”')]*\s*/g) ?? []
  const out: string[] = []
  let cur = ''
  const push = (s: string) => {
    if (s.trim()) out.push(s.trim())
  }
  for (const s of sentences) {
    if ((cur + s).length <= maxChars) {
      cur += s
      continue
    }
    push(cur)
    cur = ''
    if (s.length <= maxChars) {
      cur = s
      continue
    }
    // A long sentence: break at commas / semicolons, then at spaces.
    let piece = ''
    for (const part of s.split(/(?<=[,;:])\s+|\s+/)) {
      if ((piece + ' ' + part).trim().length > maxChars) {
        push(piece)
        piece = part
      } else piece = `${piece} ${part}`.trim()
    }
    cur = piece
  }
  push(cur)
  return out
}
