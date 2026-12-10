/**
 * Just enough ONNX (protobuf) reading and patching for the sherpa-onnx
 * Whisper models, without a protobuf dependency:
 *  - read the model's metadata (token ids, layer counts),
 *  - list the outputs of nodes of one op type (the decoder's Softmax nodes),
 *  - expose internal tensors as extra graph outputs (the cross-attention
 *    weights, which give word timestamps; the published export does not
 *    output them).
 * The patched model is built in memory; files on disk are never changed, so
 * their checksums stay valid.
 */

interface Field {
  field: number
  wire: number
  /** Varint value (wire 0). */
  value?: number
  /** Where the field's key begins. */
  keyStart: number
  /** Byte range of the payload (wire 2), or of the fixed-size value. */
  start: number
  end: number
}

function readVarint(b: Uint8Array, p: number): [number, number] {
  let r = 0
  let m = 1
  let c: number
  do {
    if (p >= b.length) throw new Error('Damaged ONNX model (varint)')
    c = b[p++]
    r += (c & 127) * m
    m *= 128
  } while (c & 128)
  return [r, p]
}

function* fields(b: Uint8Array, start = 0, end = b.length): Generator<Field> {
  let p = start
  while (p < end) {
    const fieldStart = p
    let key: number
    ;[key, p] = readVarint(b, p)
    const field = Math.floor(key / 8)
    const wire = key & 7
    if (wire === 0) {
      let v: number
      ;[v, p] = readVarint(b, p)
      yield { field, wire, value: v, keyStart: fieldStart, start: fieldStart, end: p }
    } else if (wire === 2) {
      let len: number
      ;[len, p] = readVarint(b, p)
      if (p + len > end) throw new Error('Damaged ONNX model (length)')
      yield { field, wire, keyStart: fieldStart, start: p, end: p + len }
      p += len
    } else if (wire === 1) {
      yield { field, wire, keyStart: fieldStart, start: p, end: p + 8 }
      p += 8
    } else if (wire === 5) {
      yield { field, wire, keyStart: fieldStart, start: p, end: p + 4 }
      p += 4
    } else throw new Error(`Damaged ONNX model (wire type ${wire})`)
  }
}

const decoder = new TextDecoder()
const text = (b: Uint8Array, f: Field) => decoder.decode(b.subarray(f.start, f.end))

function varint(n: number): number[] {
  const out: number[] = []
  while (n >= 128) {
    out.push((n % 128) | 128)
    n = Math.floor(n / 128)
  }
  out.push(n)
  return out
}

function lengthDelimited(field: number, payload: Uint8Array): Uint8Array {
  const head = [...varint(field * 8 + 2), ...varint(payload.length)]
  const out = new Uint8Array(head.length + payload.length)
  out.set(head)
  out.set(payload, head.length)
  return out
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

// ModelProto.graph = 7, ModelProto.metadata_props = 14; GraphProto.node = 1, GraphProto.output = 12;
// NodeProto.output = 2, NodeProto.op_type = 4; StringStringEntryProto key = 1, value = 2.
const MODEL_GRAPH = 7
const MODEL_METADATA = 14
const GRAPH_NODE = 1
const GRAPH_OUTPUT = 12

/** The model's metadata_props as a map. */
export function onnxMetadata(model: Uint8Array): Record<string, string> {
  const out: Record<string, string> = {}
  for (const f of fields(model)) {
    if (f.field !== MODEL_METADATA || f.wire !== 2) continue
    let k = ''
    let v = ''
    for (const e of fields(model, f.start, f.end)) {
      if (e.field === 1) k = text(model, e)
      else if (e.field === 2) v = text(model, e)
    }
    if (k) out[k] = v
  }
  return out
}

/** First output name of every node with this op type, in graph order. */
export function onnxNodeOutputs(model: Uint8Array, opType: string): string[] {
  const out: string[] = []
  for (const f of fields(model)) {
    if (f.field !== MODEL_GRAPH || f.wire !== 2) continue
    for (const n of fields(model, f.start, f.end)) {
      if (n.field !== GRAPH_NODE || n.wire !== 2) continue
      let op = ''
      let first: string | null = null
      for (const a of fields(model, n.start, n.end)) {
        if (a.field === 4 && a.wire === 2) op = text(model, a)
        else if (a.field === 2 && a.wire === 2 && first === null) first = text(model, a)
      }
      if (op === opType && first) out.push(first)
    }
  }
  return out
}

/** A ValueInfoProto naming a float tensor (shape left to the runtime). */
function floatValueInfo(name: string): Uint8Array {
  const nameBytes = lengthDelimited(1, new TextEncoder().encode(name))
  // TypeProto { tensor_type (1): TypeProto.Tensor { elem_type (1) = FLOAT (1) } }
  const tensor = new Uint8Array([0x08, 0x01])
  const type = lengthDelimited(2, lengthDelimited(1, tensor))
  return concat([nameBytes, type])
}

/** A copy of the model whose graph also outputs the named (float) tensors. */
export function withExtraOutputs(model: Uint8Array, names: readonly string[]): Uint8Array {
  if (!names.length) return model
  const extra = concat(names.map((n) => lengthDelimited(GRAPH_OUTPUT, floatValueInfo(n))))
  const parts: Uint8Array[] = []
  let found = false
  for (const f of fields(model)) {
    if (f.field === MODEL_GRAPH && f.wire === 2 && !found) {
      found = true
      parts.push(lengthDelimited(MODEL_GRAPH, concat([model.subarray(f.start, f.end), extra])))
    } else {
      // Copy the field verbatim (key + payload).
      parts.push(model.subarray(f.keyStart, f.end))
    }
  }
  if (!found) throw new Error('Damaged ONNX model (no graph)')
  return concat(parts)
}
