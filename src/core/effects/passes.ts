/**
 * Multi-pass effects: a tiny render graph shared by the GPU effect chain
 * (renderer/.../render/effectChain.ts) and the CPU look (`applyLookCpu`).
 *
 * A single-pass effect (kernels.ts) maps one input to one output pixel by
 * pixel. Effects that need wide support (Gaussian blur, bloom, long
 * directional / zoom blur) are instead a list of passes over intermediate
 * buffers of any size (usually downsampled), each pass a `PassKernel` with a
 * GLSL body and its TypeScript twin, exactly like the single-pass kernels.
 *
 * Buffers:
 *  - `'in'`: the effect's input (straight RGBA, the layer size),
 *  - `0..n`: temporaries, sized by the first pass that writes them,
 *  - `'out'`: the effect's output (straight RGBA, the layer size).
 *
 * GPU temporaries are RGBA16F when the context can render to half floats
 * (EXT_color_buffer_float, standard on Apple GPUs), else RGBA8; the CPU uses
 * float32. Kernels keep intermediate values within 0..1 so both agree.
 *
 * Kernel conventions (both sides):
 *  - `uv` 0..1 over the OUTPUT buffer, origin top-left, texel centers at (i+0.5)/w.
 *  - `S0..S3(uv)` bilinear clamp-to-edge samples of inputs 0..3,
 *    `IN0..IN3` their sizes in px, `SZ` the output size in px.
 *  - `P0..P7` parameters (numbers; flags are 0/1).
 */

export type BufRef = 'in' | 'out' | number

export interface PassEnv {
  /** Output size px. */
  w: number
  h: number
  P: number[]
  /** Input sizes px, [w, h] per input. */
  inSize: [number, number][]
  /** Bilinear clamp-to-edge samplers of inputs 0..3. */
  S: ((u: number, v: number, o: Float32Array) => void)[]
}

export interface PassKernel {
  /** Program cache key (unique per kernel). */
  key: string
  /** Body of `vec4 fx(vec2 uv)` (see conventions above). */
  glsl: string
  cpu(e: PassEnv, x: number, y: number, o: Float32Array, tmp: Float32Array[]): void
}

export interface Pass {
  kernel: PassKernel
  /** 1..4 inputs. */
  inputs: BufRef[]
  out: BufRef
  /** Output size px (for `'out'` this is the layer size). */
  w: number
  h: number
  /** Up to 8 parameters. */
  P: number[]
}

/** Builds an effect's passes for an input of w×h px (P = the effect's catalog parameters). */
export type PassPlanner = (P: number[], w: number, h: number, t: number) => Pass[]

/** Header for pass shaders (the effect chain appends `vec4 fx(vec2 uv) { body }` and main()). */
export const PASS_GLSL_HEADER = `#version 300 es
precision highp float;
precision highp int;
in vec2 v_uv;
out vec4 outColor;
uniform sampler2D u_t0;
uniform sampler2D u_t1;
uniform sampler2D u_t2;
uniform sampler2D u_t3;
uniform vec2 u_in0;
uniform vec2 u_in1;
uniform vec2 u_in2;
uniform vec2 u_in3;
uniform vec2 u_reg0;
uniform vec2 u_reg1;
uniform vec2 u_reg2;
uniform vec2 u_reg3;
uniform vec2 u_size;
uniform vec4 u_p;
uniform vec4 u_q;
#define P0 u_p.x
#define P1 u_p.y
#define P2 u_p.z
#define P3 u_p.w
#define P4 u_q.x
#define P5 u_q.y
#define P6 u_q.z
#define P7 u_q.w
#define SZ u_size
#define IN0 u_in0
#define IN1 u_in1
#define IN2 u_in2
#define IN3 u_in3
vec2 _cl(vec2 uv, vec2 n) { return clamp(uv, 0.5 / n, 1.0 - 0.5 / n); }
vec4 S0(vec2 uv) { vec2 q = _cl(uv, u_in0); return texture(u_t0, vec2(q.x, 1.0 - q.y) * u_reg0); }
vec4 S1(vec2 uv) { vec2 q = _cl(uv, u_in1); return texture(u_t1, vec2(q.x, 1.0 - q.y) * u_reg1); }
vec4 S2(vec2 uv) { vec2 q = _cl(uv, u_in2); return texture(u_t2, vec2(q.x, 1.0 - q.y) * u_reg2); }
vec4 S3(vec2 uv) { vec2 q = _cl(uv, u_in3); return texture(u_t3, vec2(q.x, 1.0 - q.y) * u_reg3); }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
`

/** Bilinear clamp-to-edge sampler over a float RGBA buffer (texel centers at i+0.5); mirrors S0..S3. */
export function makeSampler(src: Float32Array, w: number, h: number) {
  return (u: number, v: number, o: Float32Array) => {
    let fx = u * w - 0.5
    let fy = v * h - 0.5
    if (!(fx > 0)) fx = 0
    else if (fx > w - 1) fx = w - 1
    if (!(fy > 0)) fy = 0
    else if (fy > h - 1) fy = h - 1
    const x0 = Math.floor(fx)
    const y0 = Math.floor(fy)
    const x1 = x0 + 1 < w ? x0 + 1 : x0
    const y1 = y0 + 1 < h ? y0 + 1 : y0
    const tx = fx - x0
    const ty = fy - y0
    const i00 = (y0 * w + x0) * 4
    const i10 = (y0 * w + x1) * 4
    const i01 = (y1 * w + x0) * 4
    const i11 = (y1 * w + x1) * 4
    for (let c = 0; c < 4; c++) {
      const a = src[i00 + c] + (src[i10 + c] - src[i00 + c]) * tx
      const b = src[i01 + c] + (src[i11 + c] - src[i01 + c]) * tx
      o[c] = a + (b - a) * ty
    }
  }
}

/**
 * Run an effect's passes on the CPU. `input` is straight RGBA float (w×h);
 * returns the `'out'` buffer (a new array, clamped to 0..1).
 */
export function runPassesCpu(passes: Pass[], input: Float32Array, w: number, h: number): Float32Array {
  const bufs = new Map<BufRef, { d: Float32Array; w: number; h: number }>()
  bufs.set('in', { d: input, w, h })
  const o = new Float32Array(4)
  const tmp = [new Float32Array(4), new Float32Array(4), new Float32Array(4), new Float32Array(4)]
  let out: Float32Array | null = null
  for (const p of passes) {
    const ins = p.inputs.map((r) => {
      const b = bufs.get(r)
      if (!b) throw new Error(`pass ${p.kernel.key}: buffer ${String(r)} read before written`)
      return b
    })
    const env: PassEnv = {
      w: p.w,
      h: p.h,
      P: p.P,
      inSize: ins.map((b) => [b.w, b.h]),
      S: ins.map((b) => makeSampler(b.d, b.w, b.h))
    }
    const dst = new Float32Array(p.w * p.h * 4)
    const final = p.out === 'out'
    for (let y = 0; y < p.h; y++) {
      for (let x = 0; x < p.w; x++) {
        p.kernel.cpu(env, x, y, o, tmp)
        const i = (y * p.w + x) * 4
        if (final) {
          dst[i] = o[0] < 0 ? 0 : o[0] > 1 ? 1 : o[0]
          dst[i + 1] = o[1] < 0 ? 0 : o[1] > 1 ? 1 : o[1]
          dst[i + 2] = o[2] < 0 ? 0 : o[2] > 1 ? 1 : o[2]
          dst[i + 3] = o[3] < 0 ? 0 : o[3] > 1 ? 1 : o[3]
        } else {
          dst[i] = o[0]
          dst[i + 1] = o[1]
          dst[i + 2] = o[2]
          dst[i + 3] = o[3]
        }
      }
    }
    bufs.set(p.out, { d: dst, w: p.w, h: p.h })
    if (final) out = dst
  }
  if (!out) throw new Error('passes never wrote the output')
  return out
}
