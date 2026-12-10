/**
 * Blur primitives and the multi-pass effects built on them (Blur, Glow,
 * Zoom Blur, Directional Blur). Reusable by other features (e.g. motion blur
 * from movement): build passes with `gaussianBlurPasses`, `directionalBlurPasses`
 * or `zoomBlurPasses` and run them through the effect chain / `runPassesCpu`.
 *
 * Quality notes (why this is not a single N-tap shader):
 *  - Gaussian: true separable Gaussian weights on a downsampled pyramid. The
 *    level is picked so the remaining sigma is 2..4 texels, which keeps the
 *    per-pass tap count small (≤ 25) at any radius with no ghost copies.
 *    The blur the downsampling and the B-spline upsampling add is subtracted
 *    from the requested variance, so the result is the requested sigma.
 *  - Directional / zoom: three chained 8-tap passes (comb filters whose
 *    spacing shrinks 8× per pass) = up to 512 evenly spaced taps, so long
 *    streaks are smooth instead of 12 visible copies. Pass count adapts to
 *    the streak length in px.
 *  - Glow: soft-knee bright pass, then three Gaussians (0.2, 0.5, 1 × radius)
 *    added together, which gives the long, smooth falloff of a camera bloom.
 *  - Everything blurs premultiplied colour, so transparent edges don't fringe.
 *  - Intermediates are float (CPU) / half float (GPU); the final 8-bit write is
 *    dithered (effect chain + `applyLookCpu`) so gradients don't band.
 */
import type { BufRef, Pass, PassEnv, PassKernel, PassPlanner } from './passes'
import { mattePasses } from './matte'

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/** GLSL B-spline (smooth bicubic) sample of input k from 4 bilinear fetches. */
export function bsplineGlsl(k: number): string {
  return `vec4 B${k}(vec2 uv) {
  vec2 n = u_in${k};
  vec2 p = uv * n - 0.5; vec2 i = floor(p); vec2 f = p - i;
  vec2 f2 = f * f; vec2 f3 = f2 * f;
  vec2 w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  vec2 w2 = (1.0 + 3.0 * f + 3.0 * f2 - 3.0 * f3) / 6.0;
  vec2 w3 = f3 / 6.0;
  vec2 g0 = w0 + w1; vec2 g1 = w2 + w3;
  vec2 h0 = (i - 0.5 + w1 / g0) / n;
  vec2 h1 = (i + 1.5 + w3 / g1) / n;
  return g0.x * g0.y * S${k}(h0) + g1.x * g0.y * S${k}(vec2(h1.x, h0.y)) + g0.x * g1.y * S${k}(vec2(h0.x, h1.y)) + g1.x * g1.y * S${k}(h1);
}
`
}

/** CPU twin of `B<k>()`. */
export function bspline(e: PassEnv, k: number, u: number, v: number, o: Float32Array, s: Float32Array): void {
  const [nw, nh] = e.inSize[k]
  const S = e.S[k]
  const px = u * nw - 0.5
  const py = v * nh - 0.5
  const ix = Math.floor(px)
  const iy = Math.floor(py)
  const fx = px - ix
  const fy = py - iy
  const wts = (f: number) => {
    const f2 = f * f
    const f3 = f2 * f
    const w0 = (1 - 3 * f + 3 * f2 - f3) / 6
    const w1 = (4 - 6 * f2 + 3 * f3) / 6
    const w2 = (1 + 3 * f + 3 * f2 - 3 * f3) / 6
    const w3 = f3 / 6
    return [w0 + w1, w2 + w3, w1 / (w0 + w1), w3 / (w2 + w3)]
  }
  const [gx0, gx1, ax, bx] = wts(fx)
  const [gy0, gy1, ay, by] = wts(fy)
  const h0x = (ix - 0.5 + ax) / nw
  const h1x = (ix + 1.5 + bx) / nw
  const h0y = (iy - 0.5 + ay) / nh
  const h1y = (iy + 1.5 + by) / nh
  o[0] = o[1] = o[2] = o[3] = 0
  const add = (x: number, y: number, wt: number) => {
    S(x, y, s)
    o[0] += s[0] * wt
    o[1] += s[1] * wt
    o[2] += s[2] * wt
    o[3] += s[3] * wt
  }
  add(h0x, h0y, gx0 * gy0)
  add(h1x, h0y, gx1 * gy0)
  add(h0x, h1y, gx0 * gy1)
  add(h1x, h1y, gx1 * gy1)
}

const center = (e: PassEnv, x: number, y: number) => [(x + 0.5) / e.w, (y + 0.5) / e.h] as const

function unpremul(o: Float32Array) {
  if (o[3] > 1e-5) {
    o[0] /= o[3]
    o[1] /= o[3]
    o[2] /= o[3]
  } else o[0] = o[1] = o[2] = 0
}

// ---------------------------------------------------------------------------
// Pass kernels
// ---------------------------------------------------------------------------

/**
 * 2× downsample. P0 = 1: exact 2×2 box of point samples, premultiplying each
 * (first level from a straight-alpha input). P0 = 0: [1 3 3 1]/8 filter from
 * four bilinear taps (later levels, already premultiplied).
 */
export const K_DOWN: PassKernel = {
  key: 'blur:down',
  glsl: `vec2 t = 1.0 / IN0; float d = P0 > 0.5 ? 0.5 : 0.75;
    vec4 a = S0(uv + vec2(-d, -d) * t); vec4 b = S0(uv + vec2(d, -d) * t);
    vec4 c = S0(uv + vec2(-d, d) * t); vec4 e = S0(uv + vec2(d, d) * t);
    if (P0 > 0.5) { a.rgb *= a.a; b.rgb *= b.a; c.rgb *= c.a; e.rgb *= e.a; }
    return (a + b + c + e) * 0.25;`,
  cpu(e, x, y, o, tmp) {
    const [u, v] = center(e, x, y)
    const [iw, ih] = e.inSize[0]
    const d = e.P[0] > 0.5 ? 0.5 : 0.75
    const tx = d / iw
    const ty = d / ih
    const s = tmp[0]
    o[0] = o[1] = o[2] = o[3] = 0
    const prem = e.P[0] > 0.5
    const tap = (dx: number, dy: number) => {
      e.S[0](u + dx, v + dy, s)
      const k = prem ? s[3] : 1
      o[0] += s[0] * k
      o[1] += s[1] * k
      o[2] += s[2] * k
      o[3] += s[3]
    }
    tap(-tx, -ty)
    tap(tx, -ty)
    tap(-tx, ty)
    tap(tx, ty)
    for (let c = 0; c < 4; c++) o[c] *= 0.25
  }
}

/** 1-D Gaussian. P0,P1 direction (input texels), P2 sigma (texels), P3 radius (texels, ≤ 32), P4 premultiply input, P5 un-premultiply output. */
export const K_GAUSS: PassKernel = {
  key: 'blur:gauss',
  glsl: `vec2 d = vec2(P0, P1) / IN0; float s2 = 2.0 * max(P2 * P2, 1e-6);
    int R = int(P3);
    vec4 acc = vec4(0.0); float ws = 0.0;
    for (int i = -R; i <= R; i++) {
      float fi = float(i); float wt = exp(-fi * fi / s2);
      vec4 c = S0(uv + d * fi);
      if (P4 > 0.5) c.rgb *= c.a;
      acc += c * wt; ws += wt;
    }
    acc /= ws;
    if (P5 > 0.5) acc.rgb = acc.a > 1e-5 ? acc.rgb / acc.a : vec3(0.0);
    return acc;`,
  cpu(e, x, y, o, tmp) {
    const [u, v] = center(e, x, y)
    const [iw, ih] = e.inSize[0]
    const dx = e.P[0] / iw
    const dy = e.P[1] / ih
    const s2 = 2 * Math.max(e.P[2] * e.P[2], 1e-6)
    const R = Math.trunc(e.P[3])
    const prem = e.P[4] > 0.5
    const s = tmp[0]
    let r = 0
    let g = 0
    let b = 0
    let a = 0
    let ws = 0
    for (let i = -R; i <= R; i++) {
      const wt = Math.exp((-i * i) / s2)
      e.S[0](u + dx * i, v + dy * i, s)
      const k = prem ? s[3] : 1
      r += s[0] * k * wt
      g += s[1] * k * wt
      b += s[2] * k * wt
      a += s[3] * wt
      ws += wt
    }
    o[0] = r / ws
    o[1] = g / ws
    o[2] = b / ws
    o[3] = a / ws
    if (e.P[5] > 0.5) unpremul(o)
  }
}

/** Smooth (B-spline) upsample of a premultiplied buffer to the output size. P0 = un-premultiply. */
export const K_UP: PassKernel = {
  key: 'blur:up',
  glsl: `vec4 c = B0(uv);
    if (P0 > 0.5) c.rgb = c.a > 1e-5 ? c.rgb / c.a : vec3(0.0);
    return c;`,
  cpu(e, x, y, o, tmp) {
    const [u, v] = center(e, x, y)
    bspline(e, 0, u, v, o, tmp[0])
    if (e.P[0] > 0.5) unpremul(o)
  }
}

/**
 * Bloom bright pass + 2× downsample: 2×2 point taps, each kept above the
 * threshold with a soft knee (by its brightest channel, so hues are kept),
 * normalized by 1 - threshold and premultiplied. P0 threshold, P1 knee.
 */
export const K_BRIGHT: PassKernel = {
  key: 'bloom:bright',
  glsl: `vec2 t = 0.5 / IN0; float th = P0; float kn = max(P1, 1e-4);
    vec4 acc = vec4(0.0);
    for (int i = 0; i < 4; i++) {
      vec2 o = vec2(i == 0 || i == 2 ? -1.0 : 1.0, i < 2 ? -1.0 : 1.0) * t;
      vec4 c = S0(uv + o);
      float br = max(c.r, max(c.g, c.b));
      float sk = clamp(br - th + kn, 0.0, 2.0 * kn); sk = sk * sk / (4.0 * kn);
      float k = max(sk, br - th) / max(br, 1e-4) / (1.0 - th);
      acc += vec4(c.rgb * k * c.a, c.a);
    }
    return acc * 0.25;`,
  cpu(e, x, y, o, tmp) {
    const [u, v] = center(e, x, y)
    const [iw, ih] = e.inSize[0]
    const tx = 0.5 / iw
    const ty = 0.5 / ih
    const th = e.P[0]
    const kn = Math.max(e.P[1], 1e-4)
    const s = tmp[0]
    o[0] = o[1] = o[2] = o[3] = 0
    for (let i = 0; i < 4; i++) {
      e.S[0](u + (i === 0 || i === 2 ? -tx : tx), v + (i < 2 ? -ty : ty), s)
      const br = Math.max(s[0], s[1], s[2])
      let sk = Math.min(Math.max(br - th + kn, 0), 2 * kn)
      sk = (sk * sk) / (4 * kn)
      const k = Math.max(sk, br - th) / Math.max(br, 1e-4) / (1 - th)
      o[0] += s[0] * k * s[3]
      o[1] += s[1] * k * s[3]
      o[2] += s[2] * k * s[3]
      o[3] += s[3]
    }
    for (let c = 0; c < 4; c++) o[c] *= 0.25
  }
}

/**
 * Glow composite: original (S0, straight) + bloom levels (S1..S3,
 * premultiplied, B-spline upsampled) weighted by P0..P2, through a soft
 * 1 - e^(-gain·x) curve (faint halos lifted, big bright areas don't clip
 * harshly), times strength P3.
 */
const BLOOM_GAIN = 3

/** Glow composite (see above). */
export const K_BLOOM_MIX: PassKernel = {
  key: 'bloom:mix',
  glsl: `vec4 c = S0(uv);
    vec3 b = B1(uv).rgb * P0 + B2(uv).rgb * P1 + B3(uv).rgb * P2;
    b = (1.0 - exp(-b * ${BLOOM_GAIN.toFixed(4)})) * P3;
    vec3 pm = c.rgb * c.a + b;
    float a = clamp(max(c.a, max(b.r, max(b.g, b.b))), 0.0, 1.0);
    return vec4(a > 1e-5 ? pm / a : vec3(0.0), a);`,
  cpu(e, x, y, o, tmp) {
    const [u, v] = center(e, x, y)
    e.S[0](u, v, o)
    let br = 0
    let bg = 0
    let bb = 0
    for (let k = 1; k <= 3; k++) {
      bspline(e, k, u, v, tmp[1], tmp[0])
      const wt = e.P[k - 1]
      br += tmp[1][0] * wt
      bg += tmp[1][1] * wt
      bb += tmp[1][2] * wt
    }
    br = (1 - Math.exp(-br * BLOOM_GAIN)) * e.P[3]
    bg = (1 - Math.exp(-bg * BLOOM_GAIN)) * e.P[3]
    bb = (1 - Math.exp(-bb * BLOOM_GAIN)) * e.P[3]
    const pr = o[0] * o[3] + br
    const pg = o[1] * o[3] + bg
    const pb = o[2] * o[3] + bb
    const a = Math.min(1, Math.max(0, Math.max(o[3], br, bg, bb)))
    if (a > 1e-5) {
      o[0] = pr / a
      o[1] = pg / a
      o[2] = pb / a
    } else o[0] = o[1] = o[2] = 0
    o[3] = a
  }
}

/** 8-tap comb along a line, centered. P0,P1 tap spacing (uv), P2 premultiply input, P3 un-premultiply output. */
export const K_DIR: PassKernel = {
  key: 'blur:dir',
  glsl: `vec4 acc = vec4(0.0);
    for (int i = 0; i < 8; i++) {
      vec4 c = S0(uv + vec2(P0, P1) * (float(i) - 3.5));
      if (P2 > 0.5) c.rgb *= c.a;
      acc += c;
    }
    acc *= 0.125;
    if (P3 > 0.5) acc.rgb = acc.a > 1e-5 ? acc.rgb / acc.a : vec3(0.0);
    return acc;`,
  cpu(e, x, y, o, tmp) {
    const [u, v] = center(e, x, y)
    const s = tmp[0]
    const prem = e.P[2] > 0.5
    o[0] = o[1] = o[2] = o[3] = 0
    for (let i = 0; i < 8; i++) {
      const k = i - 3.5
      e.S[0](u + e.P[0] * k, v + e.P[1] * k, s)
      const m = prem ? s[3] : 1
      o[0] += s[0] * m
      o[1] += s[1] * m
      o[2] += s[2] * m
      o[3] += s[3]
    }
    for (let c = 0; c < 4; c++) o[c] *= 0.125
    if (e.P[3] > 0.5) unpremul(o)
  }
}

/** 8-tap radial comb: scales exp(-P0 * i) about (P1, P2). P3 premultiply input, P4 un-premultiply output. */
export const K_ZOOM: PassKernel = {
  key: 'blur:zoom',
  glsl: `vec4 acc = vec4(0.0); vec2 cc = vec2(P1, P2);
    for (int i = 0; i < 8; i++) {
      vec4 c = S0((uv - cc) * exp(-P0 * float(i)) + cc);
      if (P3 > 0.5) c.rgb *= c.a;
      acc += c;
    }
    acc *= 0.125;
    if (P4 > 0.5) acc.rgb = acc.a > 1e-5 ? acc.rgb / acc.a : vec3(0.0);
    return acc;`,
  cpu(e, x, y, o, tmp) {
    const [u, v] = center(e, x, y)
    const s = tmp[0]
    const prem = e.P[3] > 0.5
    const cx = e.P[1]
    const cy = e.P[2]
    o[0] = o[1] = o[2] = o[3] = 0
    for (let i = 0; i < 8; i++) {
      const k = Math.exp(-e.P[0] * i)
      e.S[0]((u - cx) * k + cx, (v - cy) * k + cy, s)
      const m = prem ? s[3] : 1
      o[0] += s[0] * m
      o[1] += s[1] * m
      o[2] += s[2] * m
      o[3] += s[3]
    }
    for (let c = 0; c < 4; c++) o[c] *= 0.125
    if (e.P[4] > 0.5) unpremul(o)
  }
}

/** Every pass kernel (the effect chain compiles them on first use). */
/**
 * Clarity (CO-004) composite: original S0 (straight) + P0 × 2 × (luma − blurred
 * luma S1), weighted toward midtones (1 − (2y − 1)²) so blacks and whites don't
 * clip. Equal offset on R, G, B keeps the hue.
 */
export const K_CLARITY: PassKernel = {
  key: 'clarity:mix',
  glsl: `vec4 c = S0(uv); vec4 b = S1(uv);
    float y = luma(clamp(c.rgb, 0.0, 1.0));
    float m = 2.0 * y - 1.0;
    float d = (y - luma(b.rgb)) * P0 * 2.0 * (1.0 - m * m);
    return vec4(c.rgb + d, c.a);`,
  cpu(e, x, y, o, tmp) {
    const [u, v] = center(e, x, y)
    e.S[0](u, v, o)
    e.S[1](u, v, tmp[0])
    const cl = (q: number) => (q < 0 ? 0 : q > 1 ? 1 : q)
    const l = 0.2126 * cl(o[0]) + 0.7152 * cl(o[1]) + 0.0722 * cl(o[2])
    const lb = 0.2126 * tmp[0][0] + 0.7152 * tmp[0][1] + 0.0722 * tmp[0][2]
    const m = 2 * l - 1
    const d = (l - lb) * e.P[0] * 2 * (1 - m * m)
    o[0] += d
    o[1] += d
    o[2] += d
  }
}

/** Blur radius of Clarity as a fraction of the layer height. */
export const CLARITY_SIGMA = 0.02

export const PASS_KERNELS = [K_DOWN, K_GAUSS, K_UP, K_BRIGHT, K_BLOOM_MIX, K_DIR, K_ZOOM, K_CLARITY]

// ---------------------------------------------------------------------------
// Pass builders (reusable)
// ---------------------------------------------------------------------------

export interface PassBuild {
  passes: Pass[]
  /** Next free temp buffer id. */
  temp: number
}

const half = (n: number) => Math.max(1, Math.ceil(n / 2))
const MAX_R = 32

/** Pyramid level for a Gaussian of `sigma` px: remaining sigma at that level is 2..4 texels. */
export function gaussLevel(sigma: number): number {
  return sigma < 4 ? 0 : Math.min(10, Math.floor(Math.log2(sigma / 2)))
}

function gaussPair(src: BufRef, dst: BufRef, w: number, h: number, sigma: number, temp: number, premulIn: boolean, unpremulOut: boolean): Pass[] {
  const R = Math.min(MAX_R, Math.ceil(3 * sigma))
  return [
    { kernel: K_GAUSS, inputs: [src], out: temp, w, h, P: [1, 0, sigma, R, premulIn ? 1 : 0, 0] },
    { kernel: K_GAUSS, inputs: [temp], out: dst, w, h, P: [0, 1, sigma, R, 0, unpremulOut ? 1 : 0] }
  ]
}

/**
 * Gaussian blur of a straight-alpha buffer (w×h) with standard deviation
 * `sigma` px into `output` (straight alpha, w×h). Edges clamp.
 */
export function gaussianBlurPasses(input: BufRef, output: BufRef, w: number, h: number, sigma: number, temp = 0): PassBuild {
  if (!(sigma > 0.05)) {
    return { passes: [{ kernel: K_GAUSS, inputs: [input], out: output, w, h, P: [1, 0, 1, 0, 1, 1] }], temp }
  }
  const k = gaussLevel(sigma)
  if (k === 0) return { passes: gaussPair(input, output, w, h, sigma, temp, true, true), temp: temp + 1 }
  const passes: Pass[] = []
  let src: BufRef = input
  let lw = w
  let lh = h
  // Variance (px²) added by the pyramid: 2×2 box first, [1 3 3 1]/8 after, B-spline up.
  let varDs = 0
  for (let j = 1; j <= k; j++) {
    const nw = half(lw)
    const nh = half(lh)
    passes.push({ kernel: K_DOWN, inputs: [src], out: temp, w: nw, h: nh, P: [j === 1 ? 1 : 0] })
    varDs += j === 1 ? 0.25 : 0.75 * 4 ** (j - 1)
    src = temp++
    lw = nw
    lh = nh
  }
  const scale = 2 ** k
  varDs += (scale * scale) / 3
  const s = Math.sqrt(Math.max(sigma * sigma - varDs, 0.25 * scale * scale)) / scale
  const blurred = temp + 1
  passes.push(...gaussPair(src, blurred, lw, lh, s, temp, false, false))
  passes.push({ kernel: K_UP, inputs: [blurred], out: output, w, h, P: [1] })
  return { passes, temp: temp + 2 }
}

/** Pass count for a comb blur covering `px` pixels (8 taps each, spacing shrinks 8× per pass). */
export function combPasses(px: number): number {
  if (!(px >= 0.5)) return 0
  return Math.min(3, Math.max(1, Math.ceil(Math.log(px) / Math.log(8))))
}

/**
 * Box blur along (dx, dy) (uv units, total length, centered on each pixel)
 * of a straight-alpha w×h buffer. Reusable for motion blur from movement.
 */
export function directionalBlurPasses(input: BufRef, output: BufRef, w: number, h: number, dx: number, dy: number, temp = 0): PassBuild {
  const n = combPasses(Math.hypot(dx * w, dy * h))
  if (n === 0) return { passes: [{ kernel: K_DIR, inputs: [input], out: output, w, h, P: [0, 0, 1, 1] }], temp }
  const passes: Pass[] = []
  let src: BufRef = input
  for (let k = 0; k < n; k++) {
    const last = k === n - 1
    const step = 8 ** (k + 1)
    const dst: BufRef = last ? output : temp + (k % 2)
    passes.push({ kernel: K_DIR, inputs: [src], out: dst, w, h, P: [dx / step, dy / step, k === 0 ? 1 : 0, last ? 1 : 0] })
    src = dst
  }
  return { passes, temp: temp + 2 }
}

/**
 * Zoom blur: average of the image scaled by e^-x about (cx, cy) for x in
 * [0, λ] (λ = -ln(1 - strength)), i.e. streaks toward the center.
 */
export function zoomBlurPasses(input: BufRef, output: BufRef, w: number, h: number, strength: number, cx = 0.5, cy = 0.5, temp = 0): PassBuild {
  const s = Math.min(Math.max(strength, 0), 0.95)
  const lambda = -Math.log(1 - s)
  const reach = Math.max(Math.hypot(cx * w, cy * h), Math.hypot((1 - cx) * w, cy * h), Math.hypot(cx * w, (1 - cy) * h), Math.hypot((1 - cx) * w, (1 - cy) * h))
  const n = combPasses(s * reach)
  if (n === 0) return { passes: [{ kernel: K_ZOOM, inputs: [input], out: output, w, h, P: [0, cx, cy, 1, 1] }], temp }
  const passes: Pass[] = []
  let src: BufRef = input
  for (let k = 0; k < n; k++) {
    const last = k === n - 1
    const dst: BufRef = last ? output : temp + (k % 2)
    passes.push({ kernel: K_ZOOM, inputs: [src], out: dst, w, h, P: [lambda / 8 ** (k + 1), cx, cy, k === 0 ? 1 : 0, last ? 1 : 0] })
    src = dst
  }
  return { passes, temp: temp + 2 }
}

/**
 * Bloom spreads (× radius) and their weights. Like a camera/engine bloom the
 * levels are summed rather than averaged: an 8-bit light can't be brighter
 * than 1, so a normalized wide Gaussian would make the glow of small lights
 * (ball, lamps, logos) vanish. The widest level gets the most weight.
 */
export const BLOOM_SPREAD = [0.2, 0.5, 1] as const
export const BLOOM_WEIGHTS = [0.6, 0.8, 1] as const
const BLOOM_KNEE = 0.15

/**
 * Glow / bloom: threshold (0..1), strength, radius px. Output = input + the
 * thresholded light blurred by three Gaussians; glow may spill past opaque
 * pixels onto transparent ones (stickers, titles).
 */
export function bloomPasses(input: BufRef, output: BufRef, w: number, h: number, threshold: number, strength: number, radiusPx: number, temp = 0): PassBuild {
  const th = Math.min(Math.max(threshold, 0), 0.99)
  const passes: Pass[] = []
  let lw = half(w)
  let lh = half(h)
  const levels: { buf: number; w: number; h: number; varDs: number }[] = []
  passes.push({ kernel: K_BRIGHT, inputs: [input], out: temp, w: lw, h: lh, P: [th, BLOOM_KNEE] })
  levels.push({ buf: temp++, w: lw, h: lh, varDs: 0.25 })
  const sigmas = BLOOM_SPREAD.map((f) => Math.max(0.5, radiusPx * f))
  const want = sigmas.map((s) => Math.max(1, gaussLevel(s)))
  const maxLevel = Math.max(...want)
  for (let j = 2; j <= maxLevel; j++) {
    const prev = levels[levels.length - 1]
    lw = half(prev.w)
    lh = half(prev.h)
    passes.push({ kernel: K_DOWN, inputs: [prev.buf], out: temp, w: lw, h: lh, P: [0] })
    levels.push({ buf: temp++, w: lw, h: lh, varDs: prev.varDs + 0.75 * 4 ** (j - 1) })
  }
  const blurred: number[] = []
  sigmas.forEach((sigma, i) => {
    const L = levels[want[i] - 1]
    const scale = 2 ** want[i]
    const s = Math.sqrt(Math.max(sigma * sigma - L.varDs - (scale * scale) / 3, 0.25 * scale * scale)) / scale
    const out = temp + 1
    passes.push(...gaussPair(L.buf, out, L.w, L.h, s, temp, false, false))
    blurred.push(out)
    temp += 2
  })
  const k = Math.max(0, strength)
  passes.push({
    kernel: K_BLOOM_MIX,
    inputs: [input, ...blurred],
    out: output,
    w,
    h,
    P: [...BLOOM_WEIGHTS, k]
  })
  return { passes, temp }
}

// ---------------------------------------------------------------------------
// Effects (catalog parameters → passes)
// ---------------------------------------------------------------------------

export const MULTIPASS: Record<string, PassPlanner> = {
  /** P0 = sigma as a fraction of the layer height. */
  'gaussian-blur': (P, w, h) => gaussianBlurPasses('in', 'out', w, h, P[0] * h).passes,
  /** P0 threshold, P1 strength, P2 radius (fraction of layer height). */
  glow: (P, w, h) => bloomPasses('in', 'out', w, h, P[0], P[1], P[2] * h).passes,
  /** Adjust > Clarity (internal look step). P0 amount -1..1. */
  clarity: (P, w, h) => {
    const b = gaussianBlurPasses('in', 0, w, h, Math.max(1, CLARITY_SIGMA * h), 1)
    return [...b.passes, { kernel: K_CLARITY, inputs: ['in', 0], out: 'out', w, h, P: [P[0]] }]
  },
  /** P0 strength (0..0.5). */
  'zoom-blur': (P, w, h) => zoomBlurPasses('in', 'out', w, h, P[0]).passes,
  /** P0 length (fraction of width), P1 angle (deg). */
  'motion-blur': (P, w, h) => {
    const a = (P[1] * Math.PI) / 180
    const ar = w / h
    return directionalBlurPasses('in', 'out', w, h, Math.cos(a) * P[0], Math.sin(a) * ar * P[0]).passes
  },
  /** Cutout edge refinement (matte.ts): P0 choke, P1 feather sigma (fractions of the layer height). */
  'matte-refine': (P, w, h) => mattePasses(P, w, h, gaussianBlurPasses)
}
