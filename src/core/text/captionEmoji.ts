/**
 * TX-045: add a fitting emoji to captions automatically. Offline: an original
 * keyword table (word -> emoji) with light stemming. At most one emoji per
 * caption, appended at the end (or the start), never to a caption that already
 * has one. Removing takes off only the emoji this tool added (`autoEmoji`).
 */
import { clipsOnTrack } from '../model/queries'
import type { Id, Project, TextClip } from '../model/types'
import { TimelineError } from '../timeline/operations'
import { setTextContent } from './words'

/** keyword -> emoji. Keys are lower-case stems (see `stems`). Original list. */
const TABLE: Record<string, string> = {
  love: '❤️', heart: '❤️', like: '👍', happy: '😊', smile: '😊', laugh: '😂', funny: '😂', lol: '😂', joke: '😂',
  sad: '😢', cry: '😢', angry: '😠', mad: '😠', wow: '😮', surprise: '😮', shock: '😱', scary: '😱', fear: '😱', cool: '😎',
  love_it: '😍', beautiful: '😍', gorgeous: '😍', cute: '🥰', kiss: '😘', think: '🤔', idea: '💡', question: '❓', why: '🤔',
  fire: '🔥', hot: '🔥', lit: '🔥', amazing: '🤩', awesome: '🤩', great: '👏', clap: '👏', congrat: '🎉', party: '🎉', celebrat: '🎉',
  birthday: '🎂', cake: '🎂', gift: '🎁', present: '🎁', win: '🏆', winner: '🏆', champion: '🏆', trophy: '🏆', medal: '🥇', first: '🥇',
  goal: '🥅', score: '💯', perfect: '💯', hundred: '💯', strong: '💪', power: '💪', gym: '🏋️', workout: '🏋️', run: '🏃', fast: '⚡',
  speed: '⚡', energy: '⚡', tennis: '🎾', ace: '🎾', racket: '🎾', serve: '🎾', soccer: '⚽', football: '🏈', basketball: '🏀', baseball: '⚾',
  golf: '⛳', swim: '🏊', bike: '🚴', ski: '⛷️', game: '🎮', play: '🎮', music: '🎵', song: '🎵', sing: '🎤', dance: '💃',
  guitar: '🎸', drum: '🥁', movie: '🎬', film: '🎬', video: '🎥', camera: '📷', photo: '📸', picture: '📸', book: '📚', read: '📖',
  write: '✍️', school: '🏫', learn: '🧠', brain: '🧠', smart: '🧠', study: '📚', work: '💼', job: '💼', office: '🏢', meet: '🤝',
  team: '🤝', friend: '🤗', family: '👪', baby: '👶', kid: '🧒', dog: '🐶', puppy: '🐶', cat: '🐱', kitten: '🐱', bird: '🐦',
  fish: '🐟', horse: '🐴', bear: '🐻', lion: '🦁', pizza: '🍕', burger: '🍔', fries: '🍟', taco: '🌮', sushi: '🍣', noodle: '🍜',
  pasta: '🍝', bread: '🍞', coffee: '☕', tea: '🍵', beer: '🍺', wine: '🍷', drink: '🥤', water: '💧', eat: '🍽️', food: '🍽️',
  dinner: '🍽️', lunch: '🥪', breakfast: '🥞', apple: '🍎', banana: '🍌', ice_cream: '🍦', chocolate: '🍫', candy: '🍬', cookie: '🍪', sweet: '🍭',
  money: '💰', cash: '💵', rich: '🤑', pay: '💳', buy: '🛒', shop: '🛍️', sale: '🏷️', price: '🏷️', free: '🆓', new: '✨',
  sparkle: '✨', magic: '🪄', star: '⭐', sun: '☀️', sunny: '☀️', summer: '🌞', rain: '🌧️', snow: '❄️', cold: '🥶', winter: '❄️',
  storm: '⛈️', wind: '💨', tree: '🌳', flower: '🌸', spring: '🌷', leaf: '🍂', autumn: '🍂', fall: '🍂', ocean: '🌊', sea: '🌊',
  beach: '🏖️', wave: '🌊', mountain: '⛰️', hike: '🥾', camp: '🏕️', travel: '✈️', trip: '✈️', fly: '✈️', plane: '✈️', car: '🚗',
  drive: '🚗', road: '🛣️', train: '🚆', bus: '🚌', boat: '⛵', home: '🏠', house: '🏠', city: '🏙️', world: '🌍', earth: '🌍',
  moon: '🌙', night: '🌙', sleep: '😴', tired: '😴', morning: '🌅', time: '⏰', clock: '⏰', late: '⏰', today: '📅', week: '📅',
  phone: '📱', call: '📞', message: '💬', talk: '💬', chat: '💬', email: '📧', computer: '💻', code: '💻', tech: '💻', internet: '🌐',
  rocket: '🚀', launch: '🚀', grow: '📈', growth: '📈', up: '📈', down: '📉', chart: '📊', data: '📊', plan: '🗺️', target: '🎯',
  focus: '🎯', check: '✅', done: '✅', yes: '✅', no: '❌', wrong: '❌', stop: '🛑', warn: '⚠️', danger: '⚠️', secret: '🤫',
  quiet: '🤫', listen: '👂', look: '👀', see: '👀', watch: '👀', eye: '👀', hand: '✋', hello: '👋', hi: '👋', bye: '👋',
  thank: '🙏', please: '🙏', pray: '🙏', hope: '🤞', luck: '🍀', lucky: '🍀', gold: '🥇', crown: '👑', king: '👑', queen: '👑',
  boss: '😎', hero: '🦸', ghost: '👻', halloween: '🎃', christmas: '🎄', santa: '🎅', snowman: '⛄', rainbow: '🌈', light: '💡', bomb: '💣',
  boom: '💥', crash: '💥', explod: '💥', gun: '🎯', sick: '🤒', doctor: '🩺', health: '🍏', heal: '❤️‍🩹', sport: '🏅', race: '🏁',
  finish: '🏁', start: '🏁', subscribe: '🔔', bell: '🔔', news: '📰', art: '🎨', paint: '🎨', draw: '✏️', design: '🎨', build: '🛠️',
  fix: '🛠️', tool: '🧰', key: '🔑', lock: '🔒', diamond: '💎', gem: '💎', ring: '💍', wedding: '💒', marry: '💍', vote: '🗳️'
}

/** Candidate keys for a word: itself and simple stems (plural, -ing, -ed, -ly, -y). */
function stems(word: string): string[] {
  const w = word.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '').replace(/'s$/, '')
  if (!w) return []
  const out = [w]
  const add = (s: string) => s.length >= 2 && !out.includes(s) && out.push(s)
  if (w.endsWith('ies')) add(w.slice(0, -3) + 'y')
  if (w.endsWith('es')) add(w.slice(0, -2))
  if (w.endsWith('s')) add(w.slice(0, -1))
  if (w.endsWith('ing')) {
    add(w.slice(0, -3))
    add(w.slice(0, -3) + 'e')
    if (/(.)\1ing$/.test(w)) add(w.slice(0, -4))
  }
  if (w.endsWith('ed')) {
    add(w.slice(0, -2))
    add(w.slice(0, -1))
    if (/(.)\1ed$/.test(w)) add(w.slice(0, -3))
  }
  if (w.endsWith('ly')) add(w.slice(0, -2))
  if (w.endsWith('ion')) add(w.slice(0, -3))
  return out
}

/** True when the text already contains an emoji (pictographic character). */
export function hasEmoji(text: string): boolean {
  return /\p{Extended_Pictographic}/u.test(text)
}

/** The emoji for a caption: the first word (in reading order) that has one; null when none fits. */
export function emojiForText(text: string): string | null {
  const words = text.split(/\s+/).filter(Boolean)
  // Two-word keys first ("ice cream"), then single words.
  for (let i = 0; i + 1 < words.length; i++) {
    const key = `${stems(words[i])[0] ?? ''}_${stems(words[i + 1])[0] ?? ''}`
    if (TABLE[key]) return TABLE[key]
  }
  for (const w of words) for (const s of stems(w)) if (TABLE[s]) return TABLE[s]
  return null
}

export interface CaptionEmojiOptions {
  /** Where the emoji goes. Default 'end'. */
  position?: 'start' | 'end'
}

/** Add one fitting emoji to each caption of the track (or of the given clips). Returns how many got one. */
export function addCaptionEmojis(p: Project, target: { trackId?: Id; clipIds?: readonly Id[] }, opts: CaptionEmojiOptions = {}): number {
  const clips = captionTargets(p, target)
  let n = 0
  for (const c of clips) {
    if (c.autoEmoji || hasEmoji(c.text.content)) continue
    const e = emojiForText(c.text.content)
    if (!e) continue
    const content = opts.position === 'start' ? `${e} ${c.text.content}` : `${c.text.content.replace(/\s+$/, '')} ${e}`
    setTextContent(c, content)
    c.autoEmoji = { emoji: e, position: opts.position ?? 'end' }
    n++
  }
  return n
}

/** Remove the emoji this tool added (captions edited around it keep the rest of their text). */
export function removeCaptionEmojis(p: Project, target: { trackId?: Id; clipIds?: readonly Id[] }): number {
  let n = 0
  for (const c of captionTargets(p, target)) {
    const a = c.autoEmoji
    if (!a) continue
    const t = c.text.content
    let next = t
    if (a.position === 'start' && t.startsWith(a.emoji)) next = t.slice(a.emoji.length).replace(/^ /, '')
    else if (a.position === 'end' && t.endsWith(a.emoji)) next = t.slice(0, -a.emoji.length).replace(/ $/, '')
    if (next !== t) {
      setTextContent(c, next)
      n++
    }
    delete c.autoEmoji
  }
  return n
}

function captionTargets(p: Project, target: { trackId?: Id; clipIds?: readonly Id[] }): TextClip[] {
  if (target.clipIds?.length) return target.clipIds.map((id) => p.clips[id]).filter((c): c is TextClip => c?.type === 'text')
  if (target.trackId) return clipsOnTrack(p, target.trackId).filter((c): c is TextClip => c.type === 'text')
  throw new TimelineError('Select captions or a caption track')
}
