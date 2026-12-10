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

/**
 * Parse an Adobe/Resolve `.cube` file. 3D tables (LUT_3D_SIZE) load as is;
 * 1D tables (LUT_1D_SIZE, per-channel curves) are expanded into an
 * equivalent 3D LUT so every LUT renders through the same 3D path.
 */
export function parseCube(text: string): Lut {
  let size = 0
  let size1 = 0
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
        if (data) throw new LutParseError('Both 1D and 3D tables in one file are not supported')
        size = parseInt(rest[0], 10)
        if (!Number.isFinite(size) || size < 2 || size > MAX_SIZE) throw new LutParseError(`Unsupported LUT size ${rest[0]}`)
        data = new Float32Array(size * size * size * 3)
      } else if (key === 'LUT_1D_SIZE') {
        if (data) throw new LutParseError('Both 1D and 3D tables in one file are not supported')
        size1 = parseInt(rest[0], 10)
        if (!Number.isFinite(size1) || size1 < 2 || size1 > 65536) throw new LutParseError(`Unsupported 1D LUT size ${rest[0]}`)
        data = new Float32Array(size1 * 3)
      } else if (key === 'DOMAIN_MIN' || key === 'LUT_1D_INPUT_RANGE' || key === 'LUT_3D_INPUT_RANGE') {
        if (key === 'DOMAIN_MIN') dmin = rest.slice(0, 3).map(Number)
        else if (rest.length >= 2) {
          dmin = [Number(rest[0]), Number(rest[0]), Number(rest[0])]
          dmax = [Number(rest[1]), Number(rest[1]), Number(rest[1])]
        }
      } else if (key === 'DOMAIN_MAX') dmax = rest.slice(0, 3).map(Number)
      // Other keywords (vendor comments) are ignored.
      continue
    }
    if (!data) throw new LutParseError('Missing LUT_3D_SIZE or LUT_1D_SIZE before data')
    const parts = line.split(/\s+/)
    if (parts.length < 3) throw new LutParseError(`Bad data line: ${line}`)
    const total = size1 ? size1 : size * size * size
    if (n >= total) throw new LutParseError('Too many data lines')
    for (let c = 0; c < 3; c++) {
      const v = Number(parts[c])
      if (!Number.isFinite(v)) throw new LutParseError(`Bad number: ${parts[c]}`)
      if (size1) data[n * 3 + c] = v
      else {
        const span = dmax[c] - dmin[c] || 1
        data[n * 3 + c] = (v - dmin[c]) / span
      }
    }
    n++
  }
  if (!data) throw new LutParseError('Not a .cube LUT (no LUT_3D_SIZE or LUT_1D_SIZE)')
  if (size1) {
    if (n !== size1) throw new LutParseError(`Expected ${size1} entries, found ${n}`)
    return expand1d(data, size1, dmin, dmax, title)
  }
  if (n !== size * size * size) throw new LutParseError(`Expected ${size ** 3} entries, found ${n}`)
  return { size, data, title }
}

/**
 * A 1D LUT (per-channel output for `n` evenly spaced inputs over the
 * domain) as a 33³ 3D LUT. Outputs are relative to the domain like 3D data.
 */
function expand1d(curve: Float32Array, n: number, dmin: number[], dmax: number[], title?: string): Lut {
  const at = (c: number, x: number) => {
    // x is 0..1 of the image range; map into the table's domain.
    const span = dmax[c] - dmin[c] || 1
    const u = Math.min(1, Math.max(0, (x - dmin[c]) / span)) * (n - 1)
    const i = Math.min(n - 2, Math.floor(u))
    const t = u - i
    const v = curve[i * 3 + c] * (1 - t) + curve[(i + 1) * 3 + c] * t
    return (v - dmin[c]) / span
  }
  return buildLut((r, g, b) => [at(0, r), at(1, g), at(2, b)], 33, title)
}

/**
 * Parse an Autodesk / Lustre `.3dl` file: an optional input shaper line
 * (N increasing integers, N = the cube size) or a "Mesh <inBits> <outBits>"
 * header, then N³ lines of integer R G B with BLUE varying fastest. The
 * output depth comes from the header or from the largest value (10, 12 or 16 bit).
 */
export function parse3dl(text: string, title?: string): Lut {
  const rows: number[][] = []
  let size = 0
  let outMax = 0
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim()
    if (!line) continue
    const parts = line.split(/\s+/)
    const kw = parts[0].toLowerCase()
    if (kw === 'mesh' || kw === '3dmesh') {
      const inBits = parseInt(parts[1], 10)
      const outBits = parseInt(parts[2], 10)
      if (inBits >= 1 && inBits <= 7) size = 2 ** inBits + 1
      if (outBits >= 8 && outBits <= 16) outMax = 2 ** outBits - 1
      continue
    }
    if (!/^[-+\d.]/.test(parts[0])) continue // other keywords (LUT8, gamma 1.0, ...)
    const nums = parts.map(Number)
    if (nums.some((v) => !Number.isFinite(v))) throw new LutParseError(`Bad .3dl line: ${line}`)
    if (!size && rows.length === 0 && nums.length > 3) {
      // Input shaper: one integer per grid point.
      size = nums.length
      continue
    }
    if (nums.length !== 3) throw new LutParseError(`Bad .3dl line: ${line}`)
    rows.push(nums)
  }
  if (!size) {
    // A 3-point shaper line looks like a data row: the extra row gives it away.
    const isCube = (k: number) => Math.round(Math.cbrt(k)) ** 3 === k
    if (!isCube(rows.length) && rows.length > 1 && isCube(rows.length - 1) && rows[0][0] === 0 && rows[0][1] < rows[0][2]) rows.shift()
    size = Math.round(Math.cbrt(rows.length))
  }
  if (size < 2 || size > MAX_SIZE) throw new LutParseError(`Unsupported .3dl size ${size}`)
  if (rows.length !== size ** 3) throw new LutParseError(`Expected ${size ** 3} entries, found ${rows.length}`)
  if (!outMax) {
    let mx = 0
    for (const r of rows) mx = Math.max(mx, r[0], r[1], r[2])
    outMax = mx <= 1.0001 ? 1 : mx <= 1023 ? 1023 : mx <= 4095 ? 4095 : 65535
  }
  const data = new Float32Array(size ** 3 * 3)
  let i = 0
  // .3dl: red slowest, blue fastest. Lut: red fastest.
  for (let r = 0; r < size; r++)
    for (let g = 0; g < size; g++)
      for (let b = 0; b < size; b++) {
        const row = rows[i++]
        const o = (b * size * size + g * size + r) * 3
        data[o] = clamp01(row[0] / outMax)
        data[o + 1] = clamp01(row[1] / outMax)
        data[o + 2] = clamp01(row[2] / outMax)
      }
  return { size, data, title }
}

/** Parse a LUT file by its name / id extension (.3dl, otherwise .cube). */
export function parseLutFile(text: string, nameOrId: string): Lut {
  if (/\.3dl$/i.test(nameOrId)) return parse3dl(text, nameOrId.replace(/^.*[\\/]/, '').replace(/\.3dl$/i, ''))
  // A stable LUT id (`user:#<uuid>`, CO-011) has no extension: a file without a .cube size line is a .3dl.
  if (!/\.cube$/i.test(nameOrId) && !/^\s*LUT_(1D|3D)_SIZE\b/im.test(text)) return parse3dl(text, 'Imported LUT')
  return parseCube(text)
}

/** File extensions accepted as LUTs. */
export const LUT_EXTENSIONS = ['cube', '3dl'] as const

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
