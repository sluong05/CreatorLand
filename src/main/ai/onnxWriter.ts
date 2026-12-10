/**
 * Minimal ONNX model writer (protobuf wire format, no dependencies) for small
 * graphs the app builds itself from published weights, e.g. Real-ESRGAN's
 * compact network (upscaler.ts). Only what those graphs need: float32 and
 * int64 initializers, int / ints / float / string attributes, tensor inputs
 * and outputs with fixed or named (dynamic) dimensions.
 */

class Writer {
  private chunks: Uint8Array[] = []
  private size = 0

  bytes(b: Uint8Array): void {
    this.chunks.push(b)
    this.size += b.byteLength
  }

  varint(v: number | bigint): void {
    let n = BigInt.asUintN(64, BigInt(v))
    const out: number[] = []
    do {
      let byte = Number(n & 0x7fn)
      n >>= 7n
      if (n > 0n) byte |= 0x80
      out.push(byte)
    } while (n > 0n)
    this.bytes(Uint8Array.from(out))
  }

  tag(field: number, wire: number): void {
    this.varint((field << 3) | wire)
  }

  int(field: number, v: number | bigint): void {
    this.tag(field, 0)
    this.varint(v)
  }

  len(field: number, b: Uint8Array): void {
    this.tag(field, 2)
    this.varint(b.byteLength)
    this.bytes(b)
  }

  str(field: number, s: string): void {
    this.len(field, new TextEncoder().encode(s))
  }

  float(field: number, v: number): void {
    this.tag(field, 5)
    const b = new Uint8Array(4)
    new DataView(b.buffer).setFloat32(0, v, true)
    this.bytes(b)
  }

  msg(field: number, build: (w: Writer) => void): void {
    const w = new Writer()
    build(w)
    this.len(field, w.finish())
  }

  finish(): Uint8Array {
    const out = new Uint8Array(this.size)
    let o = 0
    for (const c of this.chunks) {
      out.set(c, o)
      o += c.byteLength
    }
    return out
  }
}

export type OnnxAttr = number | number[] | string | { float: number }

export interface OnnxNode {
  op: string
  inputs: string[]
  outputs: string[]
  attrs?: Record<string, OnnxAttr>
}

export interface OnnxInitializer {
  name: string
  dims: number[]
  /** float32 values, or int64 values given as numbers. */
  data: Float32Array | { int64: number[] }
}

export interface OnnxValue {
  name: string
  /** Numbers are fixed sizes, strings are named dynamic dimensions. */
  dims: (number | string)[]
}

export interface OnnxGraph {
  name: string
  nodes: OnnxNode[]
  initializers: OnnxInitializer[]
  inputs: OnnxValue[]
  outputs: OnnxValue[]
  opset?: number
}

const FLOAT = 1
const INT64 = 7
// AttributeProto.AttributeType
const A_FLOAT = 1
const A_INT = 2
const A_STRING = 3
const A_INTS = 7

function valueInfo(w: Writer, field: number, v: OnnxValue): void {
  w.msg(field, (vi) => {
    vi.str(1, v.name)
    vi.msg(2, (type) =>
      type.msg(1, (tensor) => {
        tensor.int(1, FLOAT)
        tensor.msg(2, (shape) => {
          for (const d of v.dims) shape.msg(1, (dim) => (typeof d === 'number' ? dim.int(1, d) : dim.str(2, d)))
        })
      })
    )
  })
}

/** Serialize a graph to an ONNX ModelProto (bytes onnxruntime can load directly). */
export function writeOnnx(g: OnnxGraph): Uint8Array {
  const m = new Writer()
  m.int(1, 8) // ir_version 8
  m.str(2, 'CreatorLand')
  m.msg(7, (graph) => {
    g.nodes.forEach((n, i) =>
      graph.msg(1, (node) => {
        for (const x of n.inputs) node.str(1, x)
        for (const x of n.outputs) node.str(2, x)
        node.str(3, `${n.op}_${i}`)
        node.str(4, n.op)
        for (const [name, v] of Object.entries(n.attrs ?? {}))
          node.msg(5, (a) => {
            a.str(1, name)
            if (typeof v === 'number') {
              a.int(3, v)
              a.int(20, A_INT)
            } else if (Array.isArray(v)) {
              for (const x of v) a.int(8, x)
              a.int(20, A_INTS)
            } else if (typeof v === 'string') {
              a.str(4, v)
              a.int(20, A_STRING)
            } else {
              a.float(2, v.float)
              a.int(20, A_FLOAT)
            }
          })
      })
    )
    graph.str(2, g.name)
    for (const t of g.initializers)
      graph.msg(5, (tp) => {
        for (const d of t.dims) tp.int(1, d)
        if (t.data instanceof Float32Array) {
          tp.int(2, FLOAT)
          tp.str(8, t.name)
          const raw = new Uint8Array(t.data.byteLength)
          const dv = new DataView(raw.buffer)
          t.data.forEach((v, i) => dv.setFloat32(i * 4, v, true))
          tp.len(9, raw)
        } else {
          tp.int(2, INT64)
          tp.str(8, t.name)
          const raw = new Uint8Array(t.data.int64.length * 8)
          const dv = new DataView(raw.buffer)
          t.data.int64.forEach((v, i) => dv.setBigInt64(i * 8, BigInt(v), true))
          tp.len(9, raw)
        }
      })
    for (const v of g.inputs) valueInfo(graph, 11, v)
    for (const v of g.outputs) valueInfo(graph, 12, v)
  })
  m.msg(8, (op) => {
    op.str(1, '')
    op.int(2, g.opset ?? 17)
  })
  return m.finish()
}
