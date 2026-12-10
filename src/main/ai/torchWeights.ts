/**
 * Read the tensors of a PyTorch checkpoint (`torch.save`, zip format) without
 * Python or PyTorch: an uncompressed zip holding `data.pkl` (a pickle that
 * describes the state dict) and one raw little-endian file per storage.
 *
 * The unpickler is data-only: it never imports or calls anything. GLOBAL
 * references are kept as names, and only two calls are understood
 * (`collections.OrderedDict()` and `torch._utils._rebuild_tensor_v2`); any
 * other call becomes an opaque value. Only float32 and float16 storages are
 * read (float16 is widened to float32).
 */

export interface TorchTensor {
  shape: number[]
  data: Float32Array
}

interface ZipEntry {
  name: string
  method: number
  size: number
  offset: number
}

function zipEntries(buf: Uint8Array): Map<string, ZipEntry> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  let eocd = -1
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--)
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  if (eocd < 0) throw new Error('Not a PyTorch checkpoint (no zip directory)')
  const count = dv.getUint16(eocd + 10, true)
  let p = dv.getUint32(eocd + 16, true)
  const out = new Map<string, ZipEntry>()
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('Damaged checkpoint (zip directory)')
    const method = dv.getUint16(p + 10, true)
    const size = dv.getUint32(p + 20, true)
    const nameLen = dv.getUint16(p + 28, true)
    const extraLen = dv.getUint16(p + 30, true)
    const commentLen = dv.getUint16(p + 32, true)
    const local = dv.getUint32(p + 42, true)
    const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nameLen))
    if (dv.getUint32(local, true) !== 0x04034b50) throw new Error('Damaged checkpoint (zip entry)')
    const offset = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true)
    out.set(name, { name, method, size, offset })
    p += 46 + nameLen + extraLen + commentLen
  }
  return out
}

const MARK = Symbol('mark')
type Global = { global: string }
type Persistent = { storage: string; dtype: string }
type Rebuilt = { tensor: true; storage: Persistent; offset: number; size: number[]; stride: number[] }

function isGlobal(v: unknown, name: string): boolean {
  return !!v && typeof v === 'object' && (v as Global).global === name
}

/** Data-only unpickler for protocol-2 checkpoint pickles. */
export function unpickle(data: Uint8Array): unknown {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const stack: unknown[] = []
  const memo: unknown[] = []
  let p = 0
  const td = new TextDecoder()
  const popMark = (): unknown[] => {
    const i = stack.lastIndexOf(MARK)
    if (i < 0) throw new Error('Damaged checkpoint (pickle mark)')
    const items = stack.slice(i + 1)
    stack.length = i
    return items
  }
  const setItems = (target: unknown, kv: unknown[]) => {
    if (target instanceof Map) for (let i = 0; i + 1 < kv.length; i += 2) target.set(kv[i], kv[i + 1])
  }
  for (;;) {
    if (p >= data.byteLength) throw new Error('Damaged checkpoint (pickle ended early)')
    const op = data[p++]
    switch (op) {
      case 0x80: // PROTO
        p++
        break
      case 0x95: // FRAME
        p += 8
        break
      case 0x2e: // STOP
        return stack.pop()
      case 0x7d: // EMPTY_DICT
        stack.push(new Map())
        break
      case 0x5d: // EMPTY_LIST
        stack.push([])
        break
      case 0x29: // EMPTY_TUPLE
        stack.push([])
        break
      case 0x28: // MARK
        stack.push(MARK)
        break
      case 0x4e: // NONE
        stack.push(null)
        break
      case 0x88: // NEWTRUE
        stack.push(true)
        break
      case 0x89: // NEWFALSE
        stack.push(false)
        break
      case 0x4b: // BININT1
        stack.push(data[p++])
        break
      case 0x4d: // BININT2
        stack.push(dv.getUint16(p, true))
        p += 2
        break
      case 0x4a: // BININT
        stack.push(dv.getInt32(p, true))
        p += 4
        break
      case 0x8a: {
        // LONG1
        const n = data[p++]
        let v = 0n
        for (let i = n - 1; i >= 0; i--) v = (v << 8n) | BigInt(data[p + i])
        if (n > 0 && data[p + n - 1] & 0x80) v -= 1n << BigInt(8 * n)
        p += n
        stack.push(Number(v))
        break
      }
      case 0x47: // BINFLOAT (big-endian)
        stack.push(dv.getFloat64(p, false))
        p += 8
        break
      case 0x58: {
        // BINUNICODE
        const n = dv.getUint32(p, true)
        stack.push(td.decode(data.subarray(p + 4, p + 4 + n)))
        p += 4 + n
        break
      }
      case 0x8c: {
        // SHORT_BINUNICODE
        const n = data[p++]
        stack.push(td.decode(data.subarray(p, p + n)))
        p += n
        break
      }
      case 0x55: {
        // SHORT_BINSTRING
        const n = data[p++]
        stack.push(td.decode(data.subarray(p, p + n)))
        p += n
        break
      }
      case 0x63: {
        // GLOBAL "module\nname\n"
        let e = data.indexOf(0x0a, p)
        const mod = td.decode(data.subarray(p, e))
        p = e + 1
        e = data.indexOf(0x0a, p)
        const name = td.decode(data.subarray(p, e))
        p = e + 1
        stack.push({ global: `${mod} ${name}` } satisfies Global)
        break
      }
      case 0x71: // BINPUT
        memo[data[p++]] = stack[stack.length - 1]
        break
      case 0x72: // LONG_BINPUT
        memo[dv.getUint32(p, true)] = stack[stack.length - 1]
        p += 4
        break
      case 0x94: // MEMOIZE
        memo.push(stack[stack.length - 1])
        break
      case 0x68: // BINGET
        stack.push(memo[data[p++]])
        break
      case 0x6a: // LONG_BINGET
        stack.push(memo[dv.getUint32(p, true)])
        p += 4
        break
      case 0x74: // TUPLE
        stack.push(popMark())
        break
      case 0x85: // TUPLE1
        stack.push([stack.pop()])
        break
      case 0x86: {
        // TUPLE2
        const b = stack.pop()
        const a = stack.pop()
        stack.push([a, b])
        break
      }
      case 0x87: {
        // TUPLE3
        const c = stack.pop()
        const b = stack.pop()
        const a = stack.pop()
        stack.push([a, b, c])
        break
      }
      case 0x61: {
        // APPEND
        const v = stack.pop()
        const list = stack[stack.length - 1]
        if (Array.isArray(list)) list.push(v)
        break
      }
      case 0x65: {
        // APPENDS
        const items = popMark()
        const list = stack[stack.length - 1]
        if (Array.isArray(list)) list.push(...items)
        break
      }
      case 0x73: {
        // SETITEM
        const v = stack.pop()
        const k = stack.pop()
        setItems(stack[stack.length - 1], [k, v])
        break
      }
      case 0x75: {
        // SETITEMS
        const kv = popMark()
        setItems(stack[stack.length - 1], kv)
        break
      }
      case 0x62: // BUILD: object state (e.g. the state dict's _metadata); not needed
        stack.pop()
        break
      case 0x51: {
        // BINPERSID: ('storage', <storage type global>, key, location, numel)
        const pid = stack.pop() as unknown[]
        const type = (pid?.[1] as Global | undefined)?.global ?? ''
        stack.push({ storage: String(pid?.[2]), dtype: type.split(' ').pop() ?? '' } satisfies Persistent)
        break
      }
      case 0x52: {
        // REDUCE
        const args = stack.pop() as unknown[]
        const fn = stack.pop()
        if (isGlobal(fn, 'collections OrderedDict')) stack.push(new Map())
        else if (isGlobal(fn, 'torch._utils _rebuild_tensor_v2'))
          stack.push({ tensor: true, storage: args[0] as Persistent, offset: args[1] as number, size: args[2] as number[], stride: args[3] as number[] } satisfies Rebuilt)
        else stack.push({ reduce: fn, args })
        break
      }
      default:
        throw new Error(`Unsupported checkpoint format (pickle opcode 0x${op.toString(16)})`)
    }
  }
}

function halfToFloat(h: number): number {
  const s = h & 0x8000 ? -1 : 1
  const e = (h >> 10) & 0x1f
  const f = h & 0x3ff
  if (e === 0) return s * 2 ** -14 * (f / 1024)
  if (e === 31) return f ? NaN : s * Infinity
  return s * 2 ** (e - 15) * (1 + f / 1024)
}

/**
 * Tensors of a checkpoint by state-dict key. A checkpoint that wraps its
 * weights (`{params: {...}}`, `{params_ema: ...}`, `{state_dict: ...}`) is
 * unwrapped (`prefer` picks the wrapper key first).
 */
export function readTorchCheckpoint(buf: Uint8Array, prefer: string[] = ['params_ema', 'params', 'state_dict']): Map<string, TorchTensor> {
  const entries = zipEntries(buf)
  const pkl = [...entries.values()].find((e) => e.name.endsWith('/data.pkl') || e.name === 'data.pkl')
  if (!pkl) throw new Error('Not a PyTorch checkpoint (no data.pkl)')
  const root = pkl.name.slice(0, pkl.name.length - 'data.pkl'.length)
  const file = (e: ZipEntry) => {
    if (e.method !== 0) throw new Error('Compressed checkpoints are not supported')
    return buf.subarray(e.offset, e.offset + e.size)
  }
  let dict = unpickle(file(pkl))
  if (dict instanceof Map) for (const k of prefer) if (dict.get(k) instanceof Map) {
    dict = dict.get(k)
    break
  }
  if (!(dict instanceof Map)) throw new Error('Unexpected checkpoint layout')
  const out = new Map<string, TorchTensor>()
  for (const [key, v] of dict) {
    const t = v as Rebuilt
    if (typeof key !== 'string' || !t?.tensor) continue
    const numel = t.size.reduce((a, b) => a * b, 1)
    // Contiguous (row-major) tensors only.
    let expect = 1
    for (let i = t.size.length - 1; i >= 0; i--) {
      if (t.size[i] > 1 && t.stride[i] !== expect) throw new Error(`${key} is not stored contiguously`)
      expect *= t.size[i]
    }
    const entry = entries.get(`${root}data/${t.storage.storage}`)
    if (!entry) throw new Error(`Checkpoint is missing the data of ${key}`)
    const raw = file(entry)
    const rdv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength)
    const data = new Float32Array(numel)
    if (t.storage.dtype === 'FloatStorage') {
      if ((t.offset + numel) * 4 > raw.byteLength) throw new Error(`Checkpoint data of ${key} is too short`)
      for (let i = 0; i < numel; i++) data[i] = rdv.getFloat32((t.offset + i) * 4, true)
    } else if (t.storage.dtype === 'HalfStorage') {
      if ((t.offset + numel) * 2 > raw.byteLength) throw new Error(`Checkpoint data of ${key} is too short`)
      for (let i = 0; i < numel; i++) data[i] = halfToFloat(rdv.getUint16((t.offset + i) * 2, true))
    } else throw new Error(`Unsupported tensor type ${t.storage.dtype} in ${key}`)
    out.set(key, { shape: t.size.slice(), data })
  }
  return out
}
