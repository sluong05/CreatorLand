/**
 * Minimal bzip2 decompressor (no dependencies) for model archives published
 * as .tar.bz2 (the sherpa-onnx releases on GitHub). It yields the output one
 * compressed block at a time (≤ 900 kB before run-length expansion), so a
 * large archive streams into the tar reader without holding the whole
 * expanded archive in memory. Integrity is checked by the archive's SHA-256
 * before decoding and by each block's CRC.
 */

const BLOCK_MAGIC_HI = 0x314159
const BLOCK_MAGIC_LO = 0x265359
const END_MAGIC_HI = 0x177245
const END_MAGIC_LO = 0x385090
const GROUP_SIZE = 50
const MAX_GROUPS = 6
const MAX_ALPHA = 258
const MAX_CODE_LEN = 20

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i << 24
    for (let k = 0; k < 8; k++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1
    t[i] = c >>> 0
  }
  return t
})()

class BitReader {
  private pos = 0
  private buf = 0
  private bits = 0
  constructor(private readonly data: Uint8Array) {}
  get bytePos(): number {
    return this.pos
  }
  read(n: number): number {
    // n ≤ 24
    while (this.bits < n) {
      if (this.pos >= this.data.length) throw new Error('The bzip2 data ends too early')
      this.buf = ((this.buf << 8) | this.data[this.pos++]) >>> 0
      this.bits += 8
    }
    this.bits -= n
    return (this.buf >>> this.bits) & ((1 << n) - 1)
  }
  bit(): number {
    return this.read(1)
  }
  /** Skip to the next byte boundary (between concatenated streams). */
  align(): void {
    this.bits -= this.bits % 8
  }
  atEnd(): boolean {
    return this.pos >= this.data.length && this.bits < 8
  }
}

interface Huffman {
  limit: Int32Array
  base: Int32Array
  perm: Int32Array
  minLen: number
  maxLen: number
}

function huffman(lengths: Uint8Array, alphaSize: number): Huffman {
  let minLen = 32
  let maxLen = 0
  for (let i = 0; i < alphaSize; i++) {
    minLen = Math.min(minLen, lengths[i])
    maxLen = Math.max(maxLen, lengths[i])
  }
  const perm = new Int32Array(MAX_ALPHA)
  let pp = 0
  for (let len = minLen; len <= maxLen; len++) for (let s = 0; s < alphaSize; s++) if (lengths[s] === len) perm[pp++] = s
  const count = new Int32Array(MAX_CODE_LEN + 2)
  for (let i = 0; i < alphaSize; i++) count[lengths[i]]++
  const limit = new Int32Array(MAX_CODE_LEN + 2)
  const base = new Int32Array(MAX_CODE_LEN + 2)
  let code = 0
  let idx = 0
  for (let len = minLen; len <= maxLen; len++) {
    base[len] = idx - code // symbol index = perm[code + base[len]]
    code += count[len]
    idx += count[len]
    limit[len] = code - 1
    code <<= 1
  }
  return { limit, base, perm, minLen, maxLen }
}

function decodeSymbol(br: BitReader, h: Huffman): number {
  let len = h.minLen
  let code = br.read(len)
  while (len <= h.maxLen) {
    if (code <= h.limit[len]) return h.perm[code + h.base[len]]
    code = (code << 1) | br.bit()
    len++
  }
  throw new Error('Damaged bzip2 data (bad Huffman code)')
}

/** Decode one block; returns the expanded bytes. */
function decodeBlock(br: BitReader, blockMax: number, tt: Uint32Array): Uint8Array {
  const crc = ((br.read(16) << 16) | br.read(16)) >>> 0
  if (br.bit()) throw new Error('Randomised bzip2 blocks are not supported')
  const origPtr = br.read(24)
  // Symbols in use.
  const used16 = br.read(16)
  const seqToUnseq = new Uint8Array(256)
  let nInUse = 0
  for (let i = 0; i < 16; i++) {
    if (!(used16 & (0x8000 >> i))) continue
    const bits = br.read(16)
    for (let j = 0; j < 16; j++) if (bits & (0x8000 >> j)) seqToUnseq[nInUse++] = i * 16 + j
  }
  if (nInUse === 0) throw new Error('Damaged bzip2 data (no symbols)')
  const alphaSize = nInUse + 2
  const nGroups = br.read(3)
  if (nGroups < 2 || nGroups > MAX_GROUPS) throw new Error('Damaged bzip2 data (groups)')
  const nSelectors = br.read(15)
  if (nSelectors < 1) throw new Error('Damaged bzip2 data (selectors)')
  const mtfGroups = [0, 1, 2, 3, 4, 5].slice(0, nGroups)
  const selectors = new Uint8Array(nSelectors)
  for (let i = 0; i < nSelectors; i++) {
    let j = 0
    while (br.bit()) {
      j++
      if (j >= nGroups) throw new Error('Damaged bzip2 data (selector)')
    }
    const v = mtfGroups[j]
    for (let k = j; k > 0; k--) mtfGroups[k] = mtfGroups[k - 1]
    mtfGroups[0] = v
    selectors[i] = v
  }
  const tables: Huffman[] = []
  for (let t = 0; t < nGroups; t++) {
    const lengths = new Uint8Array(MAX_ALPHA)
    let curr = br.read(5)
    for (let i = 0; i < alphaSize; i++) {
      for (;;) {
        if (curr < 1 || curr > MAX_CODE_LEN) throw new Error('Damaged bzip2 data (code length)')
        if (!br.bit()) break
        curr += br.bit() ? -1 : 1
      }
      lengths[i] = curr
    }
    tables.push(huffman(lengths, alphaSize))
  }
  // Huffman → MTF/RLE2 → bytes, into tt (low 8 bits).
  const eob = nInUse + 1
  const mtf = new Uint8Array(256)
  for (let i = 0; i < 256; i++) mtf[i] = i
  const unzftab = new Int32Array(256)
  let nblock = 0
  let groupPos = 0
  let groupNo = -1
  let table = tables[0]
  let runLen = 0
  let runWeight = 1
  for (;;) {
    if (groupPos === 0) {
      groupNo++
      if (groupNo >= nSelectors) throw new Error('Damaged bzip2 data (too many groups)')
      groupPos = GROUP_SIZE
      table = tables[selectors[groupNo]]
    }
    groupPos--
    const sym = decodeSymbol(br, table)
    if (sym <= 1) {
      runLen += (sym + 1) * runWeight
      runWeight <<= 1
      if (runLen > blockMax) throw new Error('Damaged bzip2 data (run too long)')
      continue
    }
    if (runLen > 0) {
      const uc = seqToUnseq[mtf[0]]
      if (nblock + runLen > blockMax) throw new Error('Damaged bzip2 data (block too long)')
      unzftab[uc] += runLen
      for (let k = 0; k < runLen; k++) tt[nblock++] = uc
      runLen = 0
      runWeight = 1
    }
    if (sym === eob) break
    const idx = sym - 1
    const v = mtf[idx]
    mtf.copyWithin(1, 0, idx)
    mtf[0] = v
    const uc = seqToUnseq[v]
    if (nblock >= blockMax) throw new Error('Damaged bzip2 data (block too long)')
    unzftab[uc]++
    tt[nblock++] = uc
  }
  if (origPtr >= nblock) throw new Error('Damaged bzip2 data (origin)')
  // Inverse Burrows–Wheeler transform.
  const cftab = new Int32Array(257)
  for (let i = 0; i < 256; i++) cftab[i + 1] = cftab[i] + unzftab[i]
  for (let i = 0; i < nblock; i++) {
    const uc = tt[i] & 0xff
    tt[cftab[uc]] |= i << 8
    cftab[uc]++
  }
  // Undo the initial run-length encoding while walking the BWT chain.
  let out = new Uint8Array(nblock + (nblock >> 2) + 1024)
  let o = 0
  let tPos = tt[origPtr] >>> 8
  let last = -1
  let same = 0
  let crcv = 0xffffffff
  for (let i = 0; i < nblock; i++) {
    tPos = tt[tPos]
    const ch = tPos & 0xff
    tPos >>>= 8
    if (same === 4) {
      // ch is a repeat count for the previous byte.
      if (o + ch > out.length) {
        const bigger = new Uint8Array(Math.max(out.length * 2, o + ch + 1024))
        bigger.set(out.subarray(0, o))
        out = bigger
      }
      for (let k = 0; k < ch; k++) {
        out[o++] = last
        crcv = ((crcv << 8) ^ CRC_TABLE[((crcv >>> 24) ^ last) & 0xff]) >>> 0
      }
      same = 0
      last = -1
      continue
    }
    if (ch === last) same++
    else {
      same = 1
      last = ch
    }
    if (o >= out.length) {
      const bigger = new Uint8Array(out.length * 2)
      bigger.set(out.subarray(0, o))
      out = bigger
    }
    out[o++] = ch
    crcv = ((crcv << 8) ^ CRC_TABLE[((crcv >>> 24) ^ ch) & 0xff]) >>> 0
  }
  for (let i = 0; i < nblock; i++) tt[i] = 0
  if ((~crcv >>> 0) !== crc) throw new Error('Damaged bzip2 data (block checksum)')
  return out.subarray(0, o)
}

/**
 * Decompress bzip2 data (one or more concatenated streams), yielding the
 * output block by block.
 */
export function* bunzip2Blocks(data: Uint8Array): Generator<Uint8Array> {
  const br = new BitReader(data)
  let tt: Uint32Array | null = null
  let ttSize = 0
  let streams = 0
  while (!br.atEnd()) {
    if (streams > 0) {
      br.align()
      if (br.atEnd()) break
    }
    if (br.read(8) !== 0x42 || br.read(8) !== 0x5a || br.read(8) !== 0x68) {
      if (streams > 0) break // trailing garbage after a complete stream
      throw new Error('Not a bzip2 file')
    }
    const level = br.read(8) - 0x30
    if (level < 1 || level > 9) throw new Error('Not a bzip2 file (level)')
    const blockMax = level * 100000
    if (!tt || ttSize < blockMax) {
      tt = new Uint32Array(blockMax)
      ttSize = blockMax
    }
    streams++
    for (;;) {
      const hi = br.read(24)
      const lo = br.read(24)
      if (hi === BLOCK_MAGIC_HI && lo === BLOCK_MAGIC_LO) {
        yield decodeBlock(br, blockMax, tt)
      } else if (hi === END_MAGIC_HI && lo === END_MAGIC_LO) {
        br.read(16)
        br.read(16) // combined CRC (blocks were checked one by one)
        break
      } else throw new Error('Damaged bzip2 data (block header)')
    }
  }
}

/** Whole-buffer convenience (tests, small files). */
export function bunzip2(data: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = []
  let n = 0
  for (const b of bunzip2Blocks(data)) {
    parts.push(b.slice())
    n += b.length
  }
  const out = new Uint8Array(n)
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}
