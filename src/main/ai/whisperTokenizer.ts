/**
 * Whisper's byte-level BPE vocabulary as shipped by sherpa-onnx
 * (`<name>-tokens.txt`: one "base64(bytes) id" per line). Token ids are the
 * tiktoken merge ranks, so encoding a prompt is plain rank-ordered BPE.
 */

export class WhisperTokenizer {
  /** id → token bytes. */
  readonly bytes: Uint8Array[] = []
  private readonly rank = new Map<string, number>()

  constructor(tokensTxt: string) {
    for (const line of tokensTxt.split('\n')) {
      const sp = line.lastIndexOf(' ')
      if (sp <= 0) continue
      const id = Number(line.slice(sp + 1))
      if (!Number.isInteger(id) || id < 0) continue
      const b = Uint8Array.from(Buffer.from(line.slice(0, sp), 'base64'))
      this.bytes[id] = b
      this.rank.set(Buffer.from(b).toString('latin1'), id)
    }
    if (this.bytes.length < 256) throw new Error('The speech model token list is damaged')
  }

  get size(): number {
    return this.bytes.length
  }

  /** Text of a token sequence (ids outside the text vocabulary are skipped). */
  decode(ids: readonly number[]): string {
    const parts: Uint8Array[] = []
    for (const id of ids) if (this.bytes[id]) parts.push(this.bytes[id])
    return Buffer.concat(parts).toString('utf8')
  }

  /** Byte-level BPE encode (GPT-2 pre-tokenizer, then merges in rank order). */
  encode(text: string): number[] {
    const out: number[] = []
    const pieces = text.match(/'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+/gu) ?? []
    for (const piece of pieces) {
      let parts = [...Buffer.from(piece, 'utf8')].map((b) => String.fromCharCode(b))
      for (;;) {
        let best = -1
        let bestRank = Infinity
        for (let i = 0; i < parts.length - 1; i++) {
          const r = this.rank.get(parts[i] + parts[i + 1])
          if (r !== undefined && r < bestRank) {
            bestRank = r
            best = i
          }
        }
        if (best < 0) break
        parts = [...parts.slice(0, best), parts[best] + parts[best + 1], ...parts.slice(best + 2)]
      }
      for (const p of parts) {
        const id = this.rank.get(p)
        if (id === undefined) throw new Error('Text cannot be encoded for the speech model')
        out.push(id)
      }
    }
    return out
  }
}
