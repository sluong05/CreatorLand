/**
 * Built-in sticker library: original vector artwork (SVG, 512×512) drawn for
 * CreatorLand (including the tennis pack), plus a default loop animation per
 * sticker (`animations.ts`). Emoji stickers (Noto Color Emoji, Apache-2.0) are
 * listed in emoji.json; their SVG files live in the renderer's assets/emoji.
 * The renderer rasterizes the SVG once to a PNG in the cache and imports it as
 * an ordinary image, so stickers go through the same compositor, effects and
 * export path as photos.
 */
import type { AnimationPreset } from '../model/types'
import emojiManifest from './emoji.json'

export type StickerCategory = 'tennis' | 'emoji' | 'love' | 'celebrate' | 'arrows' | 'badges' | 'shapes' | 'nature' | 'doodles'

export interface StickerDef {
  id: string
  name: string
  category: StickerCategory
  svg: string
  /** Default loop animation applied when added to the timeline. */
  loop: AnimationPreset
}

export const STICKER_CATEGORIES: { id: StickerCategory; label: string }[] = [
  { id: 'tennis', label: 'Tennis' },
  { id: 'emoji', label: 'Faces' },
  { id: 'love', label: 'Love' },
  { id: 'celebrate', label: 'Celebrate' },
  { id: 'arrows', label: 'Arrows' },
  { id: 'badges', label: 'Labels' },
  { id: 'shapes', label: 'Shapes' },
  { id: 'nature', label: 'Nature' },
  { id: 'doodles', label: 'Doodles' }
]

// ---------------------------------------------------------------------------
// Drawing helpers (viewBox 0 0 200 200)
// ---------------------------------------------------------------------------

const wrap = (body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 200 200">${body}</svg>`

const f = (n: number) => Number(n.toFixed(2))

function starPath(cx: number, cy: number, outer: number, inner: number, points = 5, rot = -90): string {
  const pts: string[] = []
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 ? inner : outer
    const a = ((rot + (i * 180) / points) * Math.PI) / 180
    pts.push(`${f(cx + r * Math.cos(a))},${f(cy + r * Math.sin(a))}`)
  }
  return `M${pts.join('L')}Z`
}

const HEART = 'M100 172 C40 128 18 98 18 68 C18 42 38 24 62 24 C80 24 93 34 100 48 C107 34 120 24 138 24 C162 24 182 42 182 68 C182 98 160 128 100 172Z'

const outline = 'stroke="#1b1b1f" stroke-width="7" stroke-linejoin="round" stroke-linecap="round"'

function face(fill: string, features: string): string {
  return wrap(`<circle cx="100" cy="100" r="84" fill="${fill}" ${outline}/>${features}`)
}

const eyes = (y = 82, r = 9) => `<circle cx="72" cy="${y}" r="${r}" fill="#1b1b1f"/><circle cx="128" cy="${y}" r="${r}" fill="#1b1b1f"/>`

function badge(text: string, bg: string, fg = '#ffffff', w = 180, rx = 26, size = 38): string {
  const x = (200 - w) / 2
  return wrap(
    `<rect x="${x}" y="64" width="${w}" height="72" rx="${rx}" fill="${bg}" ${outline}/>` +
      `<text x="100" y="${100 + size * 0.36}" font-family="Helvetica, Arial, sans-serif" font-weight="800" font-size="${size}" text-anchor="middle" fill="${fg}">${text}</text>`
  )
}

function burst(fill: string, points = 12, inner = 62): string {
  return `<path d="${starPath(100, 100, 92, inner, points, -90)}" fill="${fill}" ${outline}/>`
}

function arrow(color: string, rot: number): string {
  return wrap(
    `<g transform="rotate(${rot} 100 100)"><path d="M28 82 H112 V44 L176 100 L112 156 V118 H28 Z" fill="${color}" ${outline}/></g>`
  )
}


// ---------------------------------------------------------------------------
// Tennis pack (original artwork)
// ---------------------------------------------------------------------------

const BALL = '#d7f53a'
const SEAM = 'fill="none" stroke="#ffffff" stroke-width="8" stroke-linecap="round"'

/** Tennis ball centred on (cx, cy) with radius r (in the 200-unit viewBox). */
function ball(cx = 100, cy = 100, r = 80): string {
  const k = r / 80
  return (
    `<g transform="translate(${cx} ${cy}) scale(${f(k)})">` +
    `<circle r="80" fill="${BALL}" ${outline}/>` +
    `<path d="M-58 -52 Q-18 0 -58 52" ${SEAM}/><path d="M58 -52 Q18 0 58 52" ${SEAM}/>` +
    `<path d="M-40 -58 Q-30 -66 -14 -70" fill="none" stroke="#ffffff" stroke-width="6" stroke-linecap="round" opacity=".55"/>` +
    `</g>`
  )
}

/** Racket pointing up, head centred on (cx, cy), rotated by `rot` degrees. */
function racket(cx: number, cy: number, rot: number, frame = '#ff3b5c', scale = 1): string {
  const strings: string[] = []
  for (let x = -36; x <= 36; x += 12) strings.push(`M${x} ${-Math.round(Math.sqrt(Math.max(0, 1 - (x / 44) ** 2)) * 54)} V${Math.round(Math.sqrt(Math.max(0, 1 - (x / 44) ** 2)) * 54)}`)
  for (let y = -48; y <= 48; y += 12) strings.push(`M${-Math.round(Math.sqrt(Math.max(0, 1 - (y / 58) ** 2)) * 40)} ${y} H${Math.round(Math.sqrt(Math.max(0, 1 - (y / 58) ** 2)) * 40)}`)
  return (
    `<g transform="translate(${cx} ${cy}) rotate(${rot}) scale(${scale})">` +
    `<path d="M-8 56 L-10 92 M8 56 L10 92" stroke="#1b1b1f" stroke-width="14" stroke-linecap="round"/>` +
    `<path d="M-8 56 L-10 92 M8 56 L10 92" stroke="${frame}" stroke-width="6" stroke-linecap="round"/>` +
    `<rect x="-11" y="88" width="22" height="58" rx="8" fill="#2b2b33" ${outline}/>` +
    `<path d="M-11 104 L11 112 M-11 120 L11 128" stroke="#55555f" stroke-width="4"/>` +
    `<ellipse rx="48" ry="62" fill="rgba(255,255,255,.18)" stroke="#1b1b1f" stroke-width="20"/>` +
    `<path d="${strings.join(' ')}" stroke="#ffffff" stroke-width="2.4" opacity=".9"/>` +
    `<ellipse rx="48" ry="62" fill="none" stroke="${frame}" stroke-width="10"/>` +
    `</g>`
  )
}

function banner(text: string, bg: string, fg = '#ffffff', size = 30, w = 184): string {
  const x = (200 - w) / 2
  return wrap(
    `<path d="M${x - 2} 74 L${x + 14} 100 L${x - 2} 126 H${x + w + 2} L${x + w - 14} 100 L${x + w + 2} 74 Z" fill="#1b1b1f" opacity=".25" transform="translate(4 6)"/>` +
      `<path d="M${x - 2} 74 L${x + 14} 100 L${x - 2} 126 H${x + w + 2} L${x + w - 14} 100 L${x + w + 2} 74 Z" fill="${bg}" ${outline}/>` +
      `<text x="100" y="${100 + size * 0.36}" font-family="Helvetica, Arial, sans-serif" font-style="italic" font-weight="900" font-size="${size}" text-anchor="middle" fill="${fg}">${text}</text>`
  )
}

const TENNIS: StickerDef[] = [
  { id: 'tennis-ball', name: 'Tennis Ball', category: 'tennis', loop: 'bounce', svg: wrap(ball()) },
  { id: 'tennis-racket', name: 'Racket', category: 'tennis', loop: 'swing', svg: wrap(racket(100, 76, 20, '#ff3b5c', 0.82)) },
  {
    id: 'tennis-rackets-crossed',
    name: 'Crossed Rackets',
    category: 'tennis',
    loop: 'pulse',
    svg: wrap(racket(70, 74, -28, '#2b7bff', 0.72) + racket(130, 74, 28, '#ff3b5c', 0.72) + ball(100, 150, 26))
  },
  {
    id: 'tennis-ball-speed',
    name: 'Fast Ball',
    category: 'tennis',
    loop: 'float',
    svg: wrap(`<path d="M14 70 H86 M4 100 H76 M18 130 H86" stroke="#ffffff" stroke-width="10" stroke-linecap="round"/>` + ball(132, 100, 56))
  },
  {
    id: 'tennis-ball-bounce',
    name: 'Ball Bounce',
    category: 'tennis',
    loop: 'bounce',
    svg: wrap(`<ellipse cx="100" cy="176" rx="56" ry="10" fill="#c4622d" ${outline}/><path d="M40 168 L28 150 M160 168 L172 150 M100 160 V140" stroke="#ffffff" stroke-width="7" stroke-linecap="round"/>` + ball(100, 82, 54))
  },
  {
    id: 'tennis-scoreboard',
    name: 'Scoreboard',
    category: 'tennis',
    loop: 'none',
    svg: wrap(
      `<rect x="10" y="54" width="180" height="92" rx="10" fill="#14213d" ${outline}/>` +
        `<path d="M14 100 H186" stroke="#2f4470" stroke-width="3"/><rect x="120" y="58" width="66" height="84" fill="#203159"/>` +
        `<circle cx="26" cy="77" r="6" fill="${BALL}"/>` +
        `<rect x="38" y="70" width="70" height="14" rx="3" fill="#ffffff" opacity=".9"/><rect x="38" y="115" width="58" height="14" rx="3" fill="#ffffff" opacity=".9"/>` +
        `<g font-family="Helvetica, Arial, sans-serif" font-weight="800" font-size="24" fill="#ffffff" text-anchor="middle"><text x="134" y="86">6</text><text x="134" y="131">4</text><text x="156" y="86">3</text><text x="156" y="131">2</text></g>` +
        `<rect x="166" y="64" width="18" height="30" rx="3" fill="${BALL}"/><rect x="166" y="108" width="18" height="30" rx="3" fill="#ffffff"/>` +
        `<g font-family="Helvetica, Arial, sans-serif" font-weight="900" font-size="15" fill="#14213d" text-anchor="middle"><text x="175" y="85">40</text><text x="175" y="129">15</text></g>`
    )
  },
  {
    id: 'tennis-ace',
    name: 'ACE!',
    category: 'tennis',
    loop: 'pulse',
    svg: wrap(burst(BALL, 14, 68) + `<text x="100" y="118" font-family="Helvetica, Arial, sans-serif" font-style="italic" font-weight="900" font-size="54" text-anchor="middle" fill="#1b1b1f">ACE!</text>`)
  },
  { id: 'tennis-winner', name: 'WINNER', category: 'tennis', loop: 'pulse', svg: banner('WINNER', '#16a34a', '#ffffff', 32) },
  { id: 'tennis-match-point', name: 'MATCH POINT', category: 'tennis', loop: 'flicker', svg: banner('MATCH POINT', '#ff2d3a', '#ffffff', 20) },
  { id: 'tennis-break-point', name: 'BREAK POINT', category: 'tennis', loop: 'pulse', svg: banner('BREAK POINT', '#ff8a00', '#1b1b1f', 20) },
  { id: 'tennis-set-point', name: 'SET POINT', category: 'tennis', loop: 'pulse', svg: banner('SET POINT', '#2b7bff', '#ffffff', 25) },
  { id: 'tennis-game-set-match', name: 'GAME SET MATCH', category: 'tennis', loop: 'none', svg: banner('GAME · SET · MATCH', '#14213d', BALL, 16, 188) },
  { id: 'tennis-deuce', name: 'DEUCE', category: 'tennis', loop: 'swing', svg: badge('DEUCE', '#c86bff', '#ffffff', 160, 36, 40) },
  {
    id: 'tennis-love',
    name: 'LOVE',
    category: 'tennis',
    loop: 'heartbeat',
    svg: wrap(`<g transform="translate(18 14) scale(.82)"><path d="${HEART}" fill="#ff3b5c" ${outline}/></g><text x="100" y="108" font-family="Helvetica, Arial, sans-serif" font-weight="900" font-size="38" text-anchor="middle" fill="#ffffff">LOVE</text>`)
  },
  {
    id: 'tennis-out',
    name: 'OUT!',
    category: 'tennis',
    loop: 'wiggle',
    svg: wrap(`<g transform="rotate(-12 100 100)"><rect x="26" y="58" width="148" height="84" rx="14" fill="none" stroke="#ff2d3a" stroke-width="12"/><text x="100" y="124" font-family="Helvetica, Arial, sans-serif" font-weight="900" font-size="58" text-anchor="middle" fill="#ff2d3a">OUT!</text></g>`)
  },
  {
    id: 'tennis-in',
    name: 'IN',
    category: 'tennis',
    loop: 'bounce',
    svg: wrap(`<circle cx="100" cy="100" r="80" fill="#16a34a" ${outline}/><text x="100" y="126" font-family="Helvetica, Arial, sans-serif" font-weight="900" font-size="76" text-anchor="middle" fill="#ffffff">IN</text><path d="M136 46 L150 60 L176 30" fill="none" stroke="#ffffff" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>`)
  },
  {
    id: 'tennis-court',
    name: 'Court',
    category: 'tennis',
    loop: 'none',
    svg: wrap(
      `<rect x="34" y="8" width="132" height="184" rx="6" fill="#3a7bd5" ${outline}/>` +
        `<g fill="none" stroke="#ffffff" stroke-width="3"><rect x="46" y="20" width="108" height="160"/><path d="M58 20 V180 M142 20 V180 M58 62 H142 M58 138 H142 M100 62 V138"/></g>` +
        `<path d="M38 100 H162" stroke="#ffffff" stroke-width="5" stroke-dasharray="4 3"/><circle cx="34" cy="100" r="5" fill="#1b1b1f"/><circle cx="166" cy="100" r="5" fill="#1b1b1f"/>`
    )
  },
  {
    id: 'tennis-net',
    name: 'Net',
    category: 'tennis',
    loop: 'none',
    svg: wrap(
      `<rect x="10" y="64" width="180" height="74" fill="none"/>` +
        `<path d="${Array.from({ length: 16 }, (_, i) => `M${18 + i * 11} 72 V136`).join(' ')} ${Array.from({ length: 6 }, (_, i) => `M16 ${80 + i * 11} H184`).join(' ')}" stroke="#ffffff" stroke-width="2" opacity=".85"/>` +
        `<rect x="12" y="62" width="176" height="12" rx="3" fill="#ffffff" ${outline}/><rect x="6" y="56" width="10" height="92" rx="3" fill="#2b2b33" ${outline}/><rect x="184" y="56" width="10" height="92" rx="3" fill="#2b2b33" ${outline}/>`
    )
  },
  {
    id: 'tennis-trophy',
    name: 'Champion Trophy',
    category: 'tennis',
    loop: 'float',
    svg: wrap(`<path d="M56 24 H144 V70 Q144 118 100 122 Q56 118 56 70 Z" fill="#ffcf33" ${outline}/><path d="M56 40 H30 Q30 84 60 90 M144 40 H170 Q170 84 140 90" fill="none" ${outline}/><path d="M88 122 H112 V146 H88 Z" fill="#ffcf33" ${outline}/><rect x="58" y="146" width="84" height="24" rx="6" fill="#8a5a2b" ${outline}/>` + ball(100, 66, 26))
  },
  {
    id: 'tennis-serve-speed',
    name: 'Serve Speed',
    category: 'tennis',
    loop: 'none',
    svg: wrap(
      `<path d="M24 138 A76 76 0 0 1 176 138" fill="none" stroke="#1b1b1f" stroke-width="26" stroke-linecap="round"/>` +
        `<path d="M24 138 A76 76 0 0 1 176 138" fill="none" stroke="#2f3442" stroke-width="16" stroke-linecap="round"/>` +
        `<path d="M24 138 A76 76 0 0 1 154 84" fill="none" stroke="${BALL}" stroke-width="16" stroke-linecap="round"/>` +
        `<path d="M100 138 L150 86" stroke="#ff2d3a" stroke-width="8" stroke-linecap="round"/><circle cx="100" cy="138" r="10" fill="#1b1b1f"/>` +
        `<text x="100" y="178" font-family="Helvetica, Arial, sans-serif" font-weight="900" font-size="30" text-anchor="middle" fill="#ffffff" stroke="#1b1b1f" stroke-width="1.5">200 km/h</text>`
    )
  },
  {
    id: 'tennis-shot-arrow',
    name: 'Shot Path',
    category: 'tennis',
    loop: 'none',
    svg: wrap(`<path d="M24 168 Q70 20 150 60" fill="none" stroke="#ffffff" stroke-width="8" stroke-linecap="round" stroke-dasharray="2 16"/><path d="M134 34 L176 64 L130 82 Z" fill="#ffffff" ${outline}/>` + ball(24, 168, 18))
  },
  {
    id: 'tennis-what-a-shot',
    name: 'WHAT A SHOT',
    category: 'tennis',
    loop: 'wiggle',
    svg: wrap(burst('#ffffff', 16, 70) + `<text x="100" y="94" font-family="Helvetica, Arial, sans-serif" font-style="italic" font-weight="900" font-size="30" text-anchor="middle" fill="#ff2d3a">WHAT A</text><text x="100" y="128" font-family="Helvetica, Arial, sans-serif" font-style="italic" font-weight="900" font-size="34" text-anchor="middle" fill="#1b1b1f">SHOT!</text>`)
  }
]

// ---------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------

export const STICKERS: StickerDef[] = [
  ...TENNIS,
  // Faces
  { id: 'face-smile', name: 'Smile', category: 'emoji', loop: 'bounce', svg: face('#ffd23f', eyes() + `<path d="M58 116 Q100 158 142 116" fill="none" ${outline}/>`) },
  {
    id: 'face-laugh',
    name: 'Laugh',
    category: 'emoji',
    loop: 'wiggle',
    svg: face('#ffd23f', `<path d="M58 84 L80 74 M142 84 L120 74" ${outline}/><path d="M52 108 H148 Q140 160 100 160 Q60 160 52 108Z" fill="#7a1f2b" ${outline}/><path d="M70 140 Q100 128 130 140 Q118 156 100 156 Q82 156 70 140Z" fill="#ff6b81"/>`)
  },
  {
    id: 'face-love',
    name: 'Heart Eyes',
    category: 'emoji',
    loop: 'heartbeat',
    svg: face('#ffd23f', `<g transform="translate(46 58) scale(0.28)"><path d="${HEART}" fill="#ff3b5c"/></g><g transform="translate(102 58) scale(0.28)"><path d="${HEART}" fill="#ff3b5c"/></g><path d="M62 120 Q100 156 138 120" fill="none" ${outline}/>`)
  },
  { id: 'face-wow', name: 'Wow', category: 'emoji', loop: 'pulse', svg: face('#ffd23f', eyes(78, 11) + `<ellipse cx="100" cy="132" rx="18" ry="24" fill="#7a1f2b" ${outline}/>`) },
  {
    id: 'face-cool',
    name: 'Cool',
    category: 'emoji',
    loop: 'swing',
    svg: face('#ffd23f', `<path d="M34 76 H166 L160 92 Q150 112 124 108 Q108 104 104 88 H96 Q92 104 76 108 Q50 112 40 92 Z" fill="#1b1b1f"/><path d="M68 128 Q100 146 132 124" fill="none" ${outline}/>`)
  },
  {
    id: 'face-cry',
    name: 'Tears',
    category: 'emoji',
    loop: 'wiggle',
    svg: face('#ffd23f', `<path d="M58 86 Q72 76 86 86 M114 86 Q128 76 142 86" fill="none" ${outline}/><path d="M64 96 Q56 130 66 150 Q76 130 64 96Z" fill="#4fb3ff"/><path d="M136 96 Q128 130 138 150 Q148 130 136 96Z" fill="#4fb3ff"/><path d="M74 140 Q100 118 126 140" fill="none" ${outline}/>`)
  },
  { id: 'face-wink', name: 'Wink', category: 'emoji', loop: 'bounce', svg: face('#ffd23f', `<circle cx="72" cy="82" r="9" fill="#1b1b1f"/><path d="M116 84 Q128 74 140 84" fill="none" ${outline}/><path d="M64 118 Q100 150 136 118" fill="none" ${outline}/>`) },
  { id: 'face-angry', name: 'Angry', category: 'emoji', loop: 'wiggle', svg: face('#ff7a45', `<path d="M54 68 L86 82 M146 68 L114 82" ${outline}/>` + eyes(92, 8) + `<path d="M70 144 Q100 120 130 144" fill="none" ${outline}/>`) },
  { id: 'face-think', name: 'Thinking', category: 'emoji', loop: 'float', svg: face('#ffd23f', `<path d="M58 70 L84 64" ${outline}/>` + eyes(86, 8) + `<path d="M80 132 H124" ${outline}/><circle cx="150" cy="40" r="8" fill="#fff" ${outline}/><circle cx="170" cy="18" r="12" fill="#fff" ${outline}/>`) },
  // Love
  { id: 'heart', name: 'Heart', category: 'love', loop: 'heartbeat', svg: wrap(`<path d="${HEART}" fill="#ff3b5c" ${outline}/><path d="M50 62 Q54 46 70 42" fill="none" stroke="#fff" stroke-width="8" stroke-linecap="round" opacity=".7"/>`) },
  { id: 'heart-pink', name: 'Pink Heart', category: 'love', loop: 'pulse', svg: wrap(`<path d="${HEART}" fill="#ff8fc7" ${outline}/>`) },
  {
    id: 'hearts-trio',
    name: 'Floating Hearts',
    category: 'love',
    loop: 'float',
    svg: wrap(`<g transform="translate(10 70) scale(.55)"><path d="${HEART}" fill="#ff3b5c" ${outline}/></g><g transform="translate(86 20) scale(.5)"><path d="${HEART}" fill="#ff8fc7" ${outline}/></g><g transform="translate(110 100) scale(.42)"><path d="${HEART}" fill="#c86bff" ${outline}/></g>`)
  },
  {
    id: 'love-letter',
    name: 'Love Letter',
    category: 'love',
    loop: 'swing',
    svg: wrap(`<rect x="26" y="52" width="148" height="104" rx="10" fill="#fff4e6" ${outline}/><path d="M26 58 L100 116 L174 58" fill="none" ${outline}/><g transform="translate(78 92) scale(.22)"><path d="${HEART}" fill="#ff3b5c"/></g>`)
  },
  // Celebrate
  { id: 'star', name: 'Star', category: 'celebrate', loop: 'spin', svg: wrap(`<path d="${starPath(100, 104, 88, 38)}" fill="#ffcf33" ${outline}/>`) },
  {
    id: 'sparkles',
    name: 'Sparkles',
    category: 'celebrate',
    loop: 'flicker',
    svg: wrap(`<path d="${starPath(84, 96, 70, 14, 4, 0)}" fill="#fff36b" ${outline}/><path d="${starPath(152, 50, 32, 7, 4, 0)}" fill="#fff36b" ${outline}/><path d="${starPath(150, 150, 22, 5, 4, 0)}" fill="#fff36b" ${outline}/>`)
  },
  {
    id: 'party',
    name: 'Party Popper',
    category: 'celebrate',
    loop: 'wiggle',
    svg: wrap(`<path d="M30 176 L74 74 L130 130 Z" fill="#ffb02e" ${outline}/><path d="M52 126 L96 152" stroke="#ff3b5c" stroke-width="9"/><circle cx="120" cy="50" r="9" fill="#4fb3ff"/><circle cx="160" cy="84" r="8" fill="#ff3b5c"/><rect x="140" y="30" width="14" height="14" fill="#7ed957" transform="rotate(30 147 37)"/><path d="M104 74 Q120 60 112 40 M134 104 Q152 96 170 110" fill="none" stroke="#c86bff" stroke-width="7" stroke-linecap="round"/>`)
  },
  {
    id: 'trophy',
    name: 'Trophy',
    category: 'celebrate',
    loop: 'bounce',
    svg: wrap(`<path d="M60 30 H140 V78 Q140 122 100 126 Q60 122 60 78 Z" fill="#ffcf33" ${outline}/><path d="M60 46 H34 Q34 88 64 94 M140 46 H166 Q166 88 136 94" fill="none" ${outline}/><path d="M88 126 H112 V150 H88 Z" fill="#ffcf33" ${outline}/><rect x="62" y="150" width="76" height="22" rx="6" fill="#8a5a2b" ${outline}/>`)
  },
  {
    id: 'crown',
    name: 'Crown',
    category: 'celebrate',
    loop: 'float',
    svg: wrap(`<path d="M30 150 L22 62 L66 100 L100 42 L134 100 L178 62 L170 150 Z" fill="#ffcf33" ${outline}/><circle cx="100" cy="122" r="11" fill="#ff3b5c" ${outline}/><circle cx="58" cy="128" r="7" fill="#4fb3ff"/><circle cx="142" cy="128" r="7" fill="#4fb3ff"/>`)
  },
  { id: 'fire', name: 'Fire', category: 'celebrate', loop: 'flicker', svg: wrap(`<path d="M100 186 Q34 180 40 116 Q44 80 74 54 Q72 84 90 92 Q86 50 120 16 Q124 60 150 84 Q172 108 162 144 Q150 184 100 186Z" fill="#ff6a2b" ${outline}/><path d="M100 176 Q70 172 74 140 Q78 118 96 104 Q100 128 116 132 Q132 140 128 156 Q122 176 100 176Z" fill="#ffd23f"/>`) },
  { id: 'hundred', name: '100', category: 'celebrate', loop: 'pulse', svg: wrap(`<text x="100" y="128" font-family="Helvetica, Arial, sans-serif" font-style="italic" font-weight="900" font-size="88" text-anchor="middle" fill="#ff2d3a" stroke="#1b1b1f" stroke-width="4">100</text><path d="M30 146 H160 M40 162 H150" stroke="#ff2d3a" stroke-width="9" stroke-linecap="round"/>`) },
  { id: 'burst-wow', name: 'WOW Burst', category: 'celebrate', loop: 'pulse', svg: wrap(burst('#ffe14d') + `<text x="100" y="116" font-family="Helvetica, Arial, sans-serif" font-weight="900" font-size="44" text-anchor="middle" fill="#ff2d3a">WOW</text>`) },
  // Arrows
  { id: 'arrow-right', name: 'Arrow Right', category: 'arrows', loop: 'float', svg: arrow('#ff3b5c', 0) },
  { id: 'arrow-left', name: 'Arrow Left', category: 'arrows', loop: 'float', svg: arrow('#ff3b5c', 180) },
  { id: 'arrow-down', name: 'Arrow Down', category: 'arrows', loop: 'bounce', svg: arrow('#ffcf33', 90) },
  { id: 'arrow-up', name: 'Arrow Up', category: 'arrows', loop: 'bounce', svg: arrow('#7ed957', -90) },
  {
    id: 'arrow-curve',
    name: 'Curved Arrow',
    category: 'arrows',
    loop: 'wiggle',
    svg: wrap(`<path d="M34 156 Q40 60 140 56" fill="none" stroke="#1b1b1f" stroke-width="20" stroke-linecap="round"/><path d="M34 156 Q40 60 140 56" fill="none" stroke="#4fb3ff" stroke-width="10" stroke-linecap="round"/><path d="M126 28 L172 56 L126 86 Z" fill="#4fb3ff" ${outline}/>`)
  },
  {
    id: 'pointer-hand',
    name: 'Pointing Hand',
    category: 'arrows',
    loop: 'float',
    svg: wrap(`<path d="M24 92 H118 Q132 92 132 104 Q132 116 118 116 H112 Q126 118 124 130 Q122 142 108 142 Q120 146 116 158 Q112 168 98 168 H72 Q44 168 36 150 L24 128 Z" fill="#ffd2a8" ${outline}/><path d="M118 92 H172 Q184 92 184 104 Q184 116 172 116 H118" fill="#ffd2a8" ${outline}/>`)
  },
  { id: 'circle-mark', name: 'Circle It', category: 'arrows', loop: 'pulse', svg: wrap(`<path d="M150 46 Q104 22 56 44 Q18 64 24 108 Q30 156 96 166 Q160 170 178 120 Q188 80 140 54 Q120 46 92 50" fill="none" stroke="#ff2d3a" stroke-width="9" stroke-linecap="round"/>`) },
  // Labels
  { id: 'badge-new', name: 'NEW', category: 'badges', loop: 'pulse', svg: badge('NEW', '#ff2d3a', '#fff', 150) },
  { id: 'badge-sale', name: 'SALE', category: 'badges', loop: 'swing', svg: wrap(burst('#ffcf33', 16, 74) + `<text x="100" y="114" font-family="Helvetica, Arial, sans-serif" font-weight="900" font-size="40" text-anchor="middle" fill="#1b1b1f">SALE</text>`) },
  { id: 'badge-subscribe', name: 'Subscribe', category: 'badges', loop: 'pulse', svg: badge('SUBSCRIBE', '#e8202a', '#fff', 190, 14, 28) },
  { id: 'badge-follow', name: 'Follow', category: 'badges', loop: 'bounce', svg: badge('+ FOLLOW', '#2b7bff', '#fff', 184, 36, 32) },
  { id: 'badge-live', name: 'LIVE', category: 'badges', loop: 'flicker', svg: wrap(`<rect x="34" y="68" width="132" height="64" rx="12" fill="#ff2d3a" ${outline}/><circle cx="62" cy="100" r="11" fill="#fff"/><text x="116" y="114" font-family="Helvetica, Arial, sans-serif" font-weight="900" font-size="38" text-anchor="middle" fill="#fff">LIVE</text>`) },
  { id: 'badge-omg', name: 'OMG', category: 'badges', loop: 'wiggle', svg: wrap(`<path d="M22 60 Q22 30 54 30 H146 Q178 30 178 60 V118 Q178 148 146 148 H86 L52 178 L58 148 H54 Q22 148 22 118 Z" fill="#c86bff" ${outline}/><text x="100" y="108" font-family="Helvetica, Arial, sans-serif" font-weight="900" font-size="48" text-anchor="middle" fill="#fff">OMG</text>`) },
  { id: 'badge-lol', name: 'LOL', category: 'badges', loop: 'bounce', svg: wrap(`<path d="M22 60 Q22 30 54 30 H146 Q178 30 178 60 V118 Q178 148 146 148 H86 L52 178 L58 148 H54 Q22 148 22 118 Z" fill="#ffcf33" ${outline}/><text x="100" y="108" font-family="Helvetica, Arial, sans-serif" font-weight="900" font-size="50" text-anchor="middle" fill="#1b1b1f">LOL</text>`) },
  {
    id: 'like-thumb',
    name: 'Thumbs Up',
    category: 'badges',
    loop: 'bounce',
    svg: wrap(`<circle cx="100" cy="100" r="86" fill="#2b7bff" ${outline}/><path d="M60 94 H78 V150 H60 Z M84 150 V96 L106 52 Q120 52 118 72 L114 90 H144 Q156 92 152 106 L142 142 Q138 150 128 150 Z" fill="#fff"/>`)
  },
  {
    id: 'bell',
    name: 'Bell',
    category: 'badges',
    loop: 'swing',
    svg: wrap(`<path d="M100 24 Q144 26 146 80 V118 L164 144 H36 L54 118 V80 Q56 26 100 24 Z" fill="#ffcf33" ${outline}/><circle cx="100" cy="160" r="14" fill="#ffcf33" ${outline}/>`)
  },
  // Shapes
  { id: 'shape-circle', name: 'Circle', category: 'shapes', loop: 'pulse', svg: wrap(`<circle cx="100" cy="100" r="84" fill="#4fb3ff" ${outline}/>`) },
  { id: 'shape-ring', name: 'Ring', category: 'shapes', loop: 'pulse', svg: wrap(`<circle cx="100" cy="100" r="78" fill="none" stroke="#ffffff" stroke-width="14"/>`) },
  { id: 'shape-square', name: 'Rounded Square', category: 'shapes', loop: 'spin', svg: wrap(`<rect x="24" y="24" width="152" height="152" rx="28" fill="#7ed957" ${outline}/>`) },
  { id: 'shape-triangle', name: 'Triangle', category: 'shapes', loop: 'swing', svg: wrap(`<path d="M100 18 L184 170 H16 Z" fill="#ff8fc7" ${outline}/>`) },
  { id: 'shape-star', name: 'Star Outline', category: 'shapes', loop: 'spin', svg: wrap(`<path d="${starPath(100, 106, 86, 36)}" fill="none" stroke="#ffffff" stroke-width="10" stroke-linejoin="round"/>`) },
  { id: 'shape-burst', name: 'Burst', category: 'shapes', loop: 'spin', svg: wrap(burst('#ff6a2b', 14, 66)) },
  { id: 'shape-blob', name: 'Blob', category: 'shapes', loop: 'wiggle', svg: wrap(`<path d="M104 18 Q160 22 176 74 Q192 128 146 164 Q100 196 54 166 Q12 138 22 86 Q32 22 104 18Z" fill="#c86bff" ${outline}/>`) },
  { id: 'shape-speech', name: 'Speech Bubble', category: 'shapes', loop: 'float', svg: wrap(`<path d="M22 60 Q22 30 54 30 H146 Q178 30 178 60 V118 Q178 148 146 148 H86 L52 178 L58 148 H54 Q22 148 22 118 Z" fill="#ffffff" ${outline}/>`) },
  { id: 'shape-thought', name: 'Thought Bubble', category: 'shapes', loop: 'float', svg: wrap(`<path d="M50 120 Q20 116 24 88 Q28 60 58 62 Q62 30 98 32 Q130 30 140 56 Q176 54 178 88 Q180 120 146 124 Q140 148 108 144 Q80 150 70 132 Q58 134 50 120Z" fill="#ffffff" ${outline}/><circle cx="52" cy="150" r="12" fill="#fff" ${outline}/><circle cx="34" cy="176" r="7" fill="#fff" ${outline}/>`) },
  // Nature
  {
    id: 'sun',
    name: 'Sun',
    category: 'nature',
    loop: 'spin',
    svg: wrap(`<path d="${starPath(100, 100, 94, 64, 12, -90)}" fill="#ffb02e" ${outline}/><circle cx="100" cy="100" r="50" fill="#ffd23f" ${outline}/>`)
  },
  { id: 'cloud', name: 'Cloud', category: 'nature', loop: 'float', svg: wrap(`<path d="M50 150 Q14 150 16 118 Q18 88 50 88 Q54 52 92 50 Q126 48 138 78 Q180 72 184 112 Q186 150 150 150 Z" fill="#ffffff" ${outline}/>`) },
  { id: 'lightning', name: 'Lightning', category: 'nature', loop: 'flicker', svg: wrap(`<path d="M118 12 L46 112 H96 L78 188 L158 78 H106 Z" fill="#ffe14d" ${outline}/>`) },
  {
    id: 'rainbow',
    name: 'Rainbow',
    category: 'nature',
    loop: 'float',
    svg: wrap(
      ['#ff3b5c', '#ffb02e', '#ffe14d', '#7ed957', '#4fb3ff', '#c86bff']
        .map((c, i) => `<path d="M${22 + i * 10} 150 A${78 - i * 10} ${78 - i * 10} 0 0 1 ${178 - i * 10} 150" fill="none" stroke="${c}" stroke-width="11"/>`)
        .join('')
    )
  },
  {
    id: 'flower',
    name: 'Flower',
    category: 'nature',
    loop: 'swing',
    svg: wrap(
      [0, 60, 120, 180, 240, 300].map((a) => `<ellipse cx="100" cy="56" rx="26" ry="40" fill="#ff8fc7" ${outline} transform="rotate(${a} 100 100)"/>`).join('') +
        `<circle cx="100" cy="100" r="26" fill="#ffd23f" ${outline}/>`
    )
  },
  { id: 'snowflake', name: 'Snowflake', category: 'nature', loop: 'spin', svg: wrap([0, 60, 120].map((a) => `<g transform="rotate(${a} 100 100)"><path d="M100 18 V182 M100 46 L82 30 M100 46 L118 30 M100 154 L82 170 M100 154 L118 170" stroke="#bfe6ff" stroke-width="10" stroke-linecap="round"/></g>`).join('')) },
  { id: 'music-note', name: 'Music Note', category: 'nature', loop: 'bounce', svg: wrap(`<path d="M78 40 L160 22 V132" fill="none" stroke="#1b1b1f" stroke-width="12" stroke-linejoin="round"/><path d="M78 40 V150" stroke="#1b1b1f" stroke-width="12"/><ellipse cx="58" cy="152" rx="26" ry="20" fill="#c86bff" ${outline}/><ellipse cx="140" cy="134" rx="26" ry="20" fill="#c86bff" ${outline}/>`) },
  // Doodles
  { id: 'doodle-underline', name: 'Underline', category: 'doodles', loop: 'none', svg: wrap(`<path d="M16 120 Q60 100 100 116 T184 108" fill="none" stroke="#ffe14d" stroke-width="12" stroke-linecap="round"/>`) },
  { id: 'doodle-zigzag', name: 'Zigzag', category: 'doodles', loop: 'wiggle', svg: wrap(`<path d="M16 110 L40 84 L64 116 L88 84 L112 116 L136 84 L160 116 L184 90" fill="none" stroke="#ff8fc7" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>`) },
  { id: 'doodle-swirl', name: 'Swirl', category: 'doodles', loop: 'spin', svg: wrap(`<path d="M100 100 m0 -8 a8 8 0 1 1 -8 8 a16 16 0 1 1 16 16 a28 28 0 1 1 -28 -28 a40 40 0 1 1 40 40 a54 54 0 1 1 -54 -54" fill="none" stroke="#4fb3ff" stroke-width="8" stroke-linecap="round"/>`) },
  { id: 'doodle-check', name: 'Check', category: 'doodles', loop: 'bounce', svg: wrap(`<path d="M30 104 L80 152 L172 46" fill="none" stroke="#1b1b1f" stroke-width="26" stroke-linecap="round" stroke-linejoin="round"/><path d="M30 104 L80 152 L172 46" fill="none" stroke="#7ed957" stroke-width="14" stroke-linecap="round" stroke-linejoin="round"/>`) },
  { id: 'doodle-cross', name: 'Cross', category: 'doodles', loop: 'wiggle', svg: wrap(`<path d="M44 44 L156 156 M156 44 L44 156" stroke="#1b1b1f" stroke-width="30" stroke-linecap="round"/><path d="M44 44 L156 156 M156 44 L44 156" stroke="#ff2d3a" stroke-width="18" stroke-linecap="round"/>`) },
  { id: 'doodle-question', name: 'Question', category: 'doodles', loop: 'swing', svg: wrap(`<text x="100" y="164" font-family="Helvetica, Arial, sans-serif" font-weight="900" font-size="170" text-anchor="middle" fill="#ffcf33" stroke="#1b1b1f" stroke-width="6">?</text>`) },
  { id: 'doodle-exclaim', name: 'Exclamation', category: 'doodles', loop: 'bounce', svg: wrap(`<text x="100" y="168" font-family="Helvetica, Arial, sans-serif" font-weight="900" font-size="170" text-anchor="middle" fill="#ff2d3a" stroke="#1b1b1f" stroke-width="6">!</text>`) },
  {
    id: 'doodle-motion',
    name: 'Speed Lines',
    category: 'doodles',
    loop: 'float',
    svg: wrap(`<path d="M24 60 H130 M50 100 H176 M24 140 H120" stroke="#ffffff" stroke-width="10" stroke-linecap="round"/>`)
  }
]

export function stickerDef(id: string): StickerDef | undefined {
  return STICKERS.find((s) => s.id === id)
}

// ---------------------------------------------------------------------------
// Emoji stickers (Noto Color Emoji artwork, Apache-2.0)
// ---------------------------------------------------------------------------

export type EmojiCategory = 'faces' | 'hearts' | 'hands' | 'people' | 'sports' | 'symbols' | 'objects' | 'animals' | 'food'

export interface EmojiDef {
  /** Lower-case hex code points joined by '-', e.g. "1f3be" (also the SVG file name). */
  id: string
  char: string
  name: string
  cat: EmojiCategory
}

export const EMOJI = emojiManifest as EmojiDef[]

export const EMOJI_CATEGORIES: { id: EmojiCategory; label: string }[] = [
  { id: 'faces', label: 'Faces' },
  { id: 'hearts', label: 'Hearts' },
  { id: 'hands', label: 'Hands' },
  { id: 'people', label: 'People' },
  { id: 'sports', label: 'Sports & party' },
  { id: 'symbols', label: 'Symbols' },
  { id: 'objects', label: 'Objects' },
  { id: 'animals', label: 'Animals & nature' },
  { id: 'food', label: 'Food & drink' }
]

/** Default loop animation for an emoji sticker, by category. */
export const EMOJI_LOOP: Record<EmojiCategory, AnimationPreset> = {
  faces: 'bounce',
  hearts: 'heartbeat',
  hands: 'wiggle',
  people: 'bounce',
  sports: 'float',
  symbols: 'pulse',
  objects: 'swing',
  animals: 'float',
  food: 'float'
}

/** Sticker ids of emoji are "emoji-<code points>". */
export function emojiDef(stickerId: string): EmojiDef | undefined {
  if (!stickerId.startsWith('emoji-')) return undefined
  const id = stickerId.slice(6)
  return EMOJI.find((e) => e.id === id)
}

/** Any built-in sticker id (drawn or emoji): the ids main accepts for the raster cache. */
export function isBuiltinSticker(id: string): boolean {
  return !!stickerDef(id) || !!emojiDef(id)
}
