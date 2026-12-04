/**
 * 3D color lookup tables: the common representation of every filter look
 * (built-in presets are baked into LUTs, imported `.cube` files are parsed
 * into LUTs), so the GPU (3D texture) and CPU (trilinear) paths agree.
 *
 * Layout matches .cube: red varies fastest, then green, then blue.
 * `data[(b * N * N + g * N + r) * 3 + c]`, values 0..1.
 */
export interface Lut {
  size: number
  data: Float32Array
  /** Display title (from the .cube TITLE line or the file name). */
  title?: string
}

export class LutParseError extends Error {}

const MAX_SIZE = 65

/** Parse an Adobe/Resolve `.cube` file (3D LUTs; 1D-only files are rejected). */
export function parseCube(text: string): Lut {
  let size = 0
  let title: string | undefined
  let dmin = [0, 0, 0]
  let dmax = [1, 1, 1]
  let data: Float32Array | null = null
  let n = 0
  const lines = text.split(/\r?\n/)
  for (const raw of lines) {
    const line = raw.replace(/#.*$/, '').trim()
    if (!line) continue
    const first = line.charCodeAt(0)
    const isNum = (first >= 48 && first <= 57) || first === 45 || first === 46 || first === 43
    if (!isNum) {
      const [kw, ...rest] = line.split(/\s+/)
      const key = kw.toUpperCase()
      if (key === 'TITLE') title = line.slice(5).trim().replace(/^"|"$/g, '')
      else if (key === 'LUT_3D_SIZE') {
        size = parseInt(rest[0], 10)
        if (!Number.isFinite(size) || size < 2 || size > MAX_SIZE) throw new LutParseError(`Unsupported LUT size ${rest[0]}`)
        data = new Float32Array(size * size * size * 3)
      } else if (key === 'LUT_1D_SIZE') throw new LutParseError('1D LUTs are not supported; export a 3D LUT (.cube with LUT_3D_SIZE)')
      else if (key === 'DOMAIN_MIN') dmin = rest.slice(0, 3).map(Number)
      else if (key === 'DOMAIN_MAX') dmax = rest.slice(0, 3).map(Number)
      // Other keywords (LUT_3D_INPUT_RANGE, comments by vendors) are ignored.
      continue
    }
    if (!data) throw new LutParseError('Missing LUT_3D_SIZE before data')
    const parts = line.split(/\s+/)
    if (parts.length < 3) throw new LutParseError(`Bad data line: ${line}`)
    if (n >= size * size * size) throw new LutParseError('Too many data lines')
    for (let c = 0; c < 3; c++) {
      const v = Number(parts[c])
      if (!Number.isFinite(v)) throw new LutParseError(`Bad number: ${parts[c]}`)
      const span = dmax[c] - dmin[c] || 1
      data[n * 3 + c] = (v - dmin[c]) / span
    }
    n++
  }
  if (!data) throw new LutParseError('Not a 3D .cube LUT (no LUT_3D_SIZE)')
  if (n !== size * size * size) throw new LutParseError(`Expected ${size ** 3} entries, found ${n}`)
  return { size, data, title }
}

/** Serialize to `.cube` text (used to export built-in looks and in tests). */
export function serializeCube(lut: Lut): string {
  const out = [`TITLE "${(lut.title ?? 'CreatorLand LUT').replace(/"/g, '')}"`, `LUT_3D_SIZE ${lut.size}`]
  const d = lut.data
  for (let i = 0; i < d.length; i += 3) out.push(`${d[i].toFixed(6)} ${d[i + 1].toFixed(6)} ${d[i + 2].toFixed(6)}`)
  return out.join('\n') + '\n'
}

/** Bake a color function into an N³ LUT. */
export function buildLut(fn: (r: number, g: number, b: number) => [number, number, number], size = 25, title?: string): Lut {
  const data = new Float32Array(size * size * size * 3)
  let i = 0
  const k = 1 / (size - 1)
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++) {
        const o = fn(r * k, g * k, b * k)
        data[i++] = clamp01(o[0])
        data[i++] = clamp01(o[1])
        data[i++] = clamp01(o[2])
      }
  return { size, data, title }
}

export function identityLut(size = 17): Lut {
  return buildLut((r, g, b) => [r, g, b], size, 'Identity')
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

/**
 * Trilinear lookup (the same interpolation a GPU 3D texture with LINEAR
 * filtering performs). Writes into `out` to avoid allocations in pixel loops.
 */
export function sampleLut(lut: Lut, r: number, g: number, b: number, out: number[] | Float32Array): void {
  const N = lut.size
  const d = lut.data
  const fr = clamp01(r) * (N - 1)
  const fg = clamp01(g) * (N - 1)
  const fb = clamp01(b) * (N - 1)
  const r0 = Math.min(N - 2, Math.floor(fr))
  const g0 = Math.min(N - 2, Math.floor(fg))
  const b0 = Math.min(N - 2, Math.floor(fb))
  const tr = fr - r0
  const tg = fg - g0
  const tb = fb - b0
  const NN = N * N
  for (let c = 0; c < 3; c++) {
    const at = (ri: number, gi: number, bi: number) => d[(bi * NN + gi * N + ri) * 3 + c]
    const c00 = at(r0, g0, b0) * (1 - tr) + at(r0 + 1, g0, b0) * tr
    const c10 = at(r0, g0 + 1, b0) * (1 - tr) + at(r0 + 1, g0 + 1, b0) * tr
    const c01 = at(r0, g0, b0 + 1) * (1 - tr) + at(r0 + 1, g0, b0 + 1) * tr
    const c11 = at(r0, g0 + 1, b0 + 1) * (1 - tr) + at(r0 + 1, g0 + 1, b0 + 1) * tr
    const c0 = c00 * (1 - tg) + c10 * tg
    const c1 = c01 * (1 - tg) + c11 * tg
    out[c] = c0 * (1 - tb) + c1 * tb
  }
}
