/**
 * Built-in sticker library: original vector artwork (SVG, 512×512) drawn for
 * CreatorLand, plus a default loop animation per sticker (`animations.ts`).
 * The renderer rasterizes the SVG once to a PNG in the cache and imports it as
 * an ordinary image, so stickers go through the same compositor, effects and
 * export path as photos.
 */
import type { AnimationPreset } from '../model/types'

export type StickerCategory = 'emoji' | 'love' | 'celebrate' | 'arrows' | 'badges' | 'shapes' | 'nature' | 'doodles'

export interface StickerDef {
  id: string
  name: string
  category: StickerCategory
  svg: string
  /** Default loop animation applied when added to the timeline. */
  loop: AnimationPreset
}

export const STICKER_CATEGORIES: { id: StickerCategory; label: string }[] = [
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
// Catalog
// ---------------------------------------------------------------------------

export const STICKERS: StickerDef[] = [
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
