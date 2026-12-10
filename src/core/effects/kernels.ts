/**
 * Pixel kernels for every built-in effect, each written TWICE side by side:
 *
 *  - `glsl`: body of `vec4 fx(vec2 uv)` for the WebGL2 renderer
 *    (renderer/.../render/effectChain.ts wraps it in a shader with the shared
 *    header below),
 *  - `cpu`: the same math in TypeScript, used by the CPU renderer (no WebGL)
 *    and by unit tests.
 *
 * Keep the two in lockstep: the e2e suite renders every effect through both
 * paths and compares the pixels.
 *
 * Conventions (both sides):
 *  - `uv` is 0..1 over the layer, origin top-left, pixel centers at (i+0.5)/w.
 *  - Colors are straight (non-premultiplied) RGBA 0..1.
 *  - `S(uv)` samples the input bilinearly with clamp-to-edge.
 *  - `P0..P3` are the effect's parameters in catalog order (clamped to range).
 *  - `T` = clip-local time in seconds, `SZ` = output size in px, `AR` = w/h.
 *  - `hash3(x, y, z)` is an integer PCG hash → 0..1, identical on GPU and CPU.
 *
 * Blur-type effects (Blur, Glow, Zoom Blur, Directional Blur) need wide
 * support and are multi-pass: see blur.ts / passes.ts.
 */
import type { EffectType } from '../model/types'

export interface KernelEnv {
  w: number
  h: number
  /** w / h */
  ar: number
  t: number
  P: number[]
  /** Bilinear clamp-to-edge sample of the input; writes RGBA into `o`. */
  S(u: number, v: number, o: Float32Array): void
}

export interface Kernel {
  glsl: string
  /** Compute output RGBA for pixel (x, y) into `o`. `tmp` is scratch. */
  cpu(e: KernelEnv, x: number, y: number, o: Float32Array, tmp: Float32Array[]): void
}

// ---------------------------------------------------------------------------
// Shared helpers (JS mirrors of the GLSL header in effectChain.ts)
// ---------------------------------------------------------------------------

export const GLSL_HEADER = `#version 300 es
precision highp float;
precision highp int;
in vec2 v_uv;
out vec4 outColor;
uniform sampler2D u_tex;
uniform vec2 u_size;
uniform float u_time;
uniform vec4 u_p;
#define P0 u_p.x
#define P1 u_p.y
#define P2 u_p.z
#define P3 u_p.w
#define T u_time
#define SZ u_size
#define AR (u_size.x / u_size.y)
#define PI 3.14159265358979
vec4 S(vec2 uv) { return texture(u_tex, clamp(uv, 0.0, 1.0)); }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
uint pcg(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
float hash3(float x, float y, float z) {
  return float(pcg(uint(x) + pcg(uint(y) + pcg(uint(z))))) / 4294967295.0;
}
vec3 hueRgb(float deg) {
  return clamp(abs(mod(deg / 60.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
}
float fmod(float a, float b) { return a - b * floor(a / b); }
`

export function pcg(v: number): number {
  const s = (Math.imul(v >>> 0, 747796405) + 2891336453) >>> 0
  const w = Math.imul((s >>> ((s >>> 28) + 4)) ^ s, 277803737) >>> 0
  return ((w >>> 22) ^ w) >>> 0
}
export function hash3(x: number, y: number, z: number): number {
  return pcg(((x >>> 0) + pcg(((y >>> 0) + pcg(z >>> 0)) >>> 0)) >>> 0) / 4294967295
}
export const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b
export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const fract = (v: number) => v - Math.floor(v)
export const fmod = (a: number, b: number) => a - b * Math.floor(a / b)
export function hueRgb(deg: number, o: number[] | Float32Array = [0, 0, 0]): number[] | Float32Array {
  const h = deg / 60
  o[0] = clamp01(Math.abs(fmod(h + 0, 6) - 3) - 1)
  o[1] = clamp01(Math.abs(fmod(h + 4, 6) - 3) - 1)
  o[2] = clamp01(Math.abs(fmod(h + 2, 6) - 3) - 1)
  return o
}
const mix = (a: number, b: number, t: number) => a + (b - a) * t

const center = (e: KernelEnv, x: number, y: number) => [(x + 0.5) / e.w, (y + 0.5) / e.h] as const

/** Put the layer pixel `o` (straight RGBA) over a halo of `col` with strength `amount` (only shows where the layer is transparent). */
function overOutline(o: Float32Array, col: readonly number[], amount: number): void {
  const oa = amount * (1 - o[3])
  const al = o[3] + oa
  if (al > 0) for (let i = 0; i < 3; i++) o[i] = (o[i] * o[3] + col[i] * oa) / al
  o[3] = al
}

/** Per-pixel color op helper: sample at the pixel, transform rgb. */
function colorOp(fn: (r: number, g: number, b: number, e: KernelEnv, x: number, y: number, o: Float32Array) => void) {
  return (e: KernelEnv, x: number, y: number, o: Float32Array) => {
    const [u, v] = center(e, x, y)
    e.S(u, v, o)
    fn(o[0], o[1], o[2], e, x, y, o)
  }
}

// ---------------------------------------------------------------------------
// Kernels
// ---------------------------------------------------------------------------

export const KERNELS: Partial<Record<EffectType, Kernel>> = {
  grayscale: {
    glsl: `vec4 c = S(uv); return vec4(mix(c.rgb, vec3(luma(c.rgb)), P0), c.a);`,
    cpu: colorOp((r, g, b, e, _x, _y, o) => {
      const y = luma(r, g, b)
      o[0] = mix(r, y, e.P[0])
      o[1] = mix(g, y, e.P[0])
      o[2] = mix(b, y, e.P[0])
    })
  },
  sepia: {
    glsl: `vec4 c = S(uv);
      vec3 s = vec3(dot(c.rgb, vec3(0.393, 0.769, 0.189)), dot(c.rgb, vec3(0.349, 0.686, 0.168)), dot(c.rgb, vec3(0.272, 0.534, 0.131)));
      return vec4(mix(c.rgb, min(s, vec3(1.0)), P0), c.a);`,
    cpu: colorOp((r, g, b, e, _x, _y, o) => {
      o[0] = mix(r, Math.min(1, 0.393 * r + 0.769 * g + 0.189 * b), e.P[0])
      o[1] = mix(g, Math.min(1, 0.349 * r + 0.686 * g + 0.168 * b), e.P[0])
      o[2] = mix(b, Math.min(1, 0.272 * r + 0.534 * g + 0.131 * b), e.P[0])
    })
  },
  invert: {
    glsl: `vec4 c = S(uv); return vec4(mix(c.rgb, 1.0 - c.rgb, P0), c.a);`,
    cpu: colorOp((r, g, b, e, _x, _y, o) => {
      o[0] = mix(r, 1 - r, e.P[0])
      o[1] = mix(g, 1 - g, e.P[0])
      o[2] = mix(b, 1 - b, e.P[0])
    })
  },
  posterize: {
    glsl: `vec4 c = S(uv); float L = max(2.0, floor(P0 + 0.5)) - 1.0; return vec4(floor(c.rgb * L + 0.5) / L, c.a);`,
    cpu: colorOp((r, g, b, e, _x, _y, o) => {
      const L = Math.max(2, Math.floor(e.P[0] + 0.5)) - 1
      o[0] = Math.floor(r * L + 0.5) / L
      o[1] = Math.floor(g * L + 0.5) / L
      o[2] = Math.floor(b * L + 0.5) / L
    })
  },
  threshold: {
    glsl: `vec4 c = S(uv); float s = max(P1, 0.001); float v = smoothstep(P0 - s, P0 + s, luma(c.rgb)); return vec4(vec3(v), c.a);`,
    cpu: colorOp((r, g, b, e, _x, _y, o) => {
      const s = Math.max(e.P[1], 0.001)
      o[0] = o[1] = o[2] = smoothstep(e.P[0] - s, e.P[0] + s, luma(r, g, b))
    })
  },
  duotone: {
    glsl: `vec4 c = S(uv); float y = luma(c.rgb);
      vec3 dark = hueRgb(P0) * 0.22; vec3 light = mix(hueRgb(P1), vec3(1.0), 0.45);
      return vec4(mix(c.rgb, mix(dark, light, y), P2), c.a);`,
    cpu: (() => {
      const a = new Float32Array(3)
      const b2 = new Float32Array(3)
      return colorOp((r, g, b, e, _x, _y, o) => {
        const y = luma(r, g, b)
        hueRgb(e.P[0], a)
        hueRgb(e.P[1], b2)
        const src = [r, g, b]
        for (let i = 0; i < 3; i++) o[i] = mix(src[i], mix(a[i] * 0.22, mix(b2[i], 1, 0.45), y), e.P[2])
      })
    })()
  },
  solarize: {
    glsl: `vec4 c = S(uv); return vec4(mix(c.rgb, 1.0 - c.rgb, step(vec3(P0), c.rgb)), c.a);`,
    cpu: colorOp((r, g, b, e, _x, _y, o) => {
      o[0] = r >= e.P[0] ? 1 - r : r
      o[1] = g >= e.P[0] ? 1 - g : g
      o[2] = b >= e.P[0] ? 1 - b : b
    })
  },
  'hue-cycle': {
    glsl: `vec4 c = S(uv); float a = radians(P1 + P0 * 360.0 * T);
      float cs = cos(a), sn = sin(a);
      mat3 m = mat3(
        0.299 + 0.701 * cs + 0.168 * sn, 0.299 - 0.299 * cs - 0.328 * sn, 0.299 - 0.3 * cs + 1.25 * sn,
        0.587 - 0.587 * cs + 0.330 * sn, 0.587 + 0.413 * cs + 0.035 * sn, 0.587 - 0.588 * cs - 1.05 * sn,
        0.114 - 0.114 * cs - 0.497 * sn, 0.114 - 0.114 * cs + 0.292 * sn, 0.114 + 0.886 * cs - 0.203 * sn);
      return vec4(clamp(m * c.rgb, 0.0, 1.0), c.a);`,
    cpu: colorOp((r, g, b, e, _x, _y, o) => {
      const a = ((e.P[1] + e.P[0] * 360 * e.t) * Math.PI) / 180
      const cs = Math.cos(a)
      const sn = Math.sin(a)
      // Column-major in GLSL: out.r = m[0][0]*r + m[1][0]*g + m[2][0]*b
      o[0] = clamp01((0.299 + 0.701 * cs + 0.168 * sn) * r + (0.587 - 0.587 * cs + 0.33 * sn) * g + (0.114 - 0.114 * cs - 0.497 * sn) * b)
      o[1] = clamp01((0.299 - 0.299 * cs - 0.328 * sn) * r + (0.587 + 0.413 * cs + 0.035 * sn) * g + (0.114 - 0.114 * cs + 0.292 * sn) * b)
      o[2] = clamp01((0.299 - 0.3 * cs + 1.25 * sn) * r + (0.587 - 0.588 * cs - 1.05 * sn) * g + (0.114 + 0.886 * cs - 0.203 * sn) * b)
    })
  },
  'film-grain': {
    glsl: `vec4 c = S(uv); float cell = max(1.0, P1 * SZ.y / 720.0);
      vec2 q = floor(floor(uv * SZ) / cell);
      float n = hash3(q.x, q.y, floor(T * 24.0)) - 0.5;
      return vec4(clamp(c.rgb + n * P0 * 0.5, 0.0, 1.0), c.a);`,
    cpu: (e, x, y, o) => {
      const [u, v] = center(e, x, y)
      e.S(u, v, o)
      const cell = Math.max(1, (e.P[1] * e.h) / 720)
      const n = hash3(Math.floor(x / cell), Math.floor(y / cell), Math.floor(e.t * 24)) - 0.5
      for (let i = 0; i < 3; i++) o[i] = clamp01(o[i] + n * e.P[0] * 0.5)
    }
  },
  scanlines: {
    glsl: `vec4 c = S(uv); float s = 0.5 + 0.5 * cos(uv.y * P0 * 2.0 * PI); return vec4(c.rgb * (1.0 - P1 * s), c.a);`,
    cpu: (e, x, y, o) => {
      const [u, v] = center(e, x, y)
      e.S(u, v, o)
      const s = 0.5 + 0.5 * Math.cos(v * e.P[0] * 2 * Math.PI)
      for (let i = 0; i < 3; i++) o[i] *= 1 - e.P[1] * s
    }
  },
  vhs: {
    glsl: `float a = P0; float fr = floor(T * 30.0);
      float line = floor(uv.y * 240.0);
      float off = (hash3(line, fr, 11.0) - 0.5) * 0.004 * a + sin(uv.y * 30.0 + T * 3.0) * 0.002 * a;
      float band = fmod(T * 0.15, 1.0);
      float inBand = 1.0 - smoothstep(0.0, 0.03, abs(uv.y - band));
      off += inBand * 0.01 * a;
      float sh = 0.006 * a;
      vec4 cg = S(uv + vec2(off, 0.0));
      vec3 c = vec3(S(uv + vec2(off + sh, 0.0)).r, cg.g, S(uv + vec2(off - sh, 0.0)).b);
      c = mix(vec3(luma(c)), c, 1.0 - 0.2 * a);
      vec2 p = floor(uv * SZ);
      c += (hash3(p.x, p.y, fr) - 0.5) * (0.12 + inBand * 0.3) * a;
      c *= 1.0 - 0.15 * a * (0.5 + 0.5 * cos(uv.y * 240.0 * 2.0 * PI));
      return vec4(clamp(c, 0.0, 1.0), cg.a);`,
    cpu: (e, x, y, o, tmp) => {
      const [u, v] = center(e, x, y)
      const a = e.P[0]
      const fr = Math.floor(e.t * 30)
      const line = Math.floor(v * 240)
      let off = (hash3(line, fr, 11) - 0.5) * 0.004 * a + Math.sin(v * 30 + e.t * 3) * 0.002 * a
      const band = fmod(e.t * 0.15, 1)
      const inBand = 1 - smoothstep(0, 0.03, Math.abs(v - band))
      off += inBand * 0.01 * a
      const sh = 0.006 * a
      e.S(u + off, v, o)
      e.S(u + off + sh, v, tmp[0])
      e.S(u + off - sh, v, tmp[1])
      let r = tmp[0][0]
      let g = o[1]
      let b = tmp[1][2]
      const y0 = luma(r, g, b)
      const k = 1 - 0.2 * a
      r = mix(y0, r, k)
      g = mix(y0, g, k)
      b = mix(y0, b, k)
      const n = (hash3(x, y, fr) - 0.5) * (0.12 + inBand * 0.3) * a
      const sc = 1 - 0.15 * a * (0.5 + 0.5 * Math.cos(v * 240 * 2 * Math.PI))
      o[0] = clamp01((r + n) * sc)
      o[1] = clamp01((g + n) * sc)
      o[2] = clamp01((b + n) * sc)
    }
  },
  'old-film': {
    glsl: `float a = P0; float fr = floor(T * 18.0);
      vec4 c0 = S(uv); vec3 c = c0.rgb;
      vec3 s = vec3(dot(c, vec3(0.393, 0.769, 0.189)), dot(c, vec3(0.349, 0.686, 0.168)), dot(c, vec3(0.272, 0.534, 0.131)));
      c = mix(c, min(s, vec3(1.0)), a);
      c *= 1.0 + (hash3(fr, 7.0, 3.0) - 0.5) * 0.18 * a;
      vec2 p = floor(uv * SZ);
      c += (hash3(p.x, p.y, fr) - 0.5) * 0.15 * a;
      if (hash3(fr, 5.0, 1.0) < 0.6) {
        float d = abs(uv.x - hash3(fr, 3.0, 2.0)) * SZ.x;
        c *= 1.0 - 0.5 * a * max(0.0, 1.0 - d * 720.0 / SZ.y);
      }
      vec2 cellp = floor(uv * vec2(48.0 * AR, 48.0));
      if (hash3(cellp.x, cellp.y, fr + 1000.0) > 0.996) {
        vec2 cc = (cellp + 0.5) / vec2(48.0 * AR, 48.0);
        float dd = length((uv - cc) * vec2(AR, 1.0)) * 48.0;
        c *= 1.0 - 0.7 * a * (1.0 - smoothstep(0.15, 0.35, dd));
      }
      float r = length((uv - 0.5) * 1.4142);
      c *= 1.0 - 0.3 * a * smoothstep(0.5, 1.1, r);
      return vec4(clamp(c, 0.0, 1.0), c0.a);`,
    cpu: (e, x, y, o) => {
      const [u, v] = center(e, x, y)
      const a = e.P[0]
      const fr = Math.floor(e.t * 18)
      e.S(u, v, o)
      let r = o[0]
      let g = o[1]
      let b = o[2]
      const sr = Math.min(1, 0.393 * r + 0.769 * g + 0.189 * b)
      const sg = Math.min(1, 0.349 * r + 0.686 * g + 0.168 * b)
      const sb = Math.min(1, 0.272 * r + 0.534 * g + 0.131 * b)
      r = mix(r, sr, a)
      g = mix(g, sg, a)
      b = mix(b, sb, a)
      const fl = 1 + (hash3(fr, 7, 3) - 0.5) * 0.18 * a
      const n = (hash3(x, y, fr) - 0.5) * 0.15 * a
      r = r * fl + n
      g = g * fl + n
      b = b * fl + n
      if (hash3(fr, 5, 1) < 0.6) {
        const d = Math.abs(u - hash3(fr, 3, 2)) * e.w
        const k = 1 - 0.5 * a * Math.max(0, 1 - (d * 720) / e.h)
        r *= k
        g *= k
        b *= k
      }
      const cx = Math.floor(u * 48 * e.ar)
      const cy = Math.floor(v * 48)
      if (hash3(cx, cy, fr + 1000) > 0.996) {
        const ccx = (cx + 0.5) / (48 * e.ar)
        const ccy = (cy + 0.5) / 48
        const dd = Math.hypot((u - ccx) * e.ar, v - ccy) * 48
        const k = 1 - 0.7 * a * (1 - smoothstep(0.15, 0.35, dd))
        r *= k
        g *= k
        b *= k
      }
      const rr = Math.hypot(u - 0.5, v - 0.5) * 1.4142
      const vg = 1 - 0.3 * a * smoothstep(0.5, 1.1, rr)
      o[0] = clamp01(r * vg)
      o[1] = clamp01(g * vg)
      o[2] = clamp01(b * vg)
    }
  },
  'tv-static': {
    glsl: `vec4 c = S(uv); vec2 p = floor(uv * vec2(360.0 * AR, 360.0)); float n = hash3(p.x, p.y, floor(T * 30.0));
      return vec4(mix(c.rgb, vec3(n), P0), c.a);`,
    cpu: (e, x, y, o) => {
      const [u, v] = center(e, x, y)
      e.S(u, v, o)
      const n = hash3(Math.floor(u * 360 * e.ar), Math.floor(v * 360), Math.floor(e.t * 30))
      for (let i = 0; i < 3; i++) o[i] = mix(o[i], n, e.P[0])
    }
  },
  halftone: {
    glsl: `float cs = max(P0, 0.001);
      vec2 p = (uv - 0.5) * vec2(AR, 1.0);
      const float k = 0.70710678;
      vec2 q = vec2(k * p.x - k * p.y, k * p.x + k * p.y) / cs;
      vec2 cq = floor(q) + 0.5;
      vec2 cp = vec2(k * cq.x + k * cq.y, -k * cq.x + k * cq.y) * cs;
      vec4 c = S(cp / vec2(AR, 1.0) + 0.5);
      float y = luma(c.rgb);
      float rad = sqrt(1.0 - y) * 0.72;
      float d = length(q - cq);
      float ink = 1.0 - smoothstep(rad - 0.06, rad + 0.06, d);
      return vec4(mix(vec3(0.97), c.rgb * 0.85, ink), S(uv).a);`,
    cpu: (e, x, y, o, tmp) => {
      const [u, v] = center(e, x, y)
      const cs = Math.max(e.P[0], 0.001)
      const px = (u - 0.5) * e.ar
      const py = v - 0.5
      const k = 0.70710678
      const qx = (k * px - k * py) / cs
      const qy = (k * px + k * py) / cs
      const cqx = Math.floor(qx) + 0.5
      const cqy = Math.floor(qy) + 0.5
      const cpx = (k * cqx + k * cqy) * cs
      const cpy = (-k * cqx + k * cqy) * cs
      e.S(cpx / e.ar + 0.5, cpy + 0.5, tmp[0])
      const c = tmp[0]
      const yy = luma(c[0], c[1], c[2])
      const rad = Math.sqrt(1 - yy) * 0.72
      const d = Math.hypot(qx - cqx, qy - cqy)
      const ink = 1 - smoothstep(rad - 0.06, rad + 0.06, d)
      e.S(u, v, o)
      for (let i = 0; i < 3; i++) o[i] = mix(0.97, c[i] * 0.85, ink)
    }
  },
  vignette: {
    glsl: `vec4 c = S(uv); float r = length((uv - 0.5) * 1.4142);
      return vec4(c.rgb * (1.0 - P0 * smoothstep(1.0 - P1, 1.15, r)), c.a);`,
    cpu: (e, x, y, o) => {
      const [u, v] = center(e, x, y)
      e.S(u, v, o)
      const r = Math.hypot(u - 0.5, v - 0.5) * 1.4142
      const f = 1 - e.P[0] * smoothstep(1 - e.P[1], 1.15, r)
      for (let i = 0; i < 3; i++) o[i] *= f
    }
  },
  'light-leak': {
    glsl: `vec4 c = S(uv); float ph = 2.0 * PI * P1 * T;
      vec2 c1 = vec2(0.15 + 0.7 * (0.5 + 0.5 * sin(ph)), 0.2 + 0.3 * cos(ph * 0.7));
      vec2 c2 = vec2(1.0 - c1.x * 0.8, 0.8 - 0.3 * sin(ph * 1.3));
      float d1 = length((uv - c1) * vec2(AR, 1.0));
      float d2 = length((uv - c2) * vec2(AR, 1.0));
      vec3 l = mix(hueRgb(P2), vec3(1.0), 0.3) * exp(-d1 * d1 * 4.0) + mix(hueRgb(P2 + 30.0), vec3(1.0), 0.2) * exp(-d2 * d2 * 6.0) * 0.8;
      l = clamp(l * P0, 0.0, 1.0);
      return vec4(1.0 - (1.0 - c.rgb) * (1.0 - l), c.a);`,
    cpu: (() => {
      const h1 = new Float32Array(3)
      const h2 = new Float32Array(3)
      return (e: KernelEnv, x: number, y: number, o: Float32Array) => {
        const [u, v] = center(e, x, y)
        e.S(u, v, o)
        const ph = 2 * Math.PI * e.P[1] * e.t
        const c1x = 0.15 + 0.7 * (0.5 + 0.5 * Math.sin(ph))
        const c1y = 0.2 + 0.3 * Math.cos(ph * 0.7)
        const c2x = 1 - c1x * 0.8
        const c2y = 0.8 - 0.3 * Math.sin(ph * 1.3)
        const d1 = Math.hypot((u - c1x) * e.ar, v - c1y)
        const d2 = Math.hypot((u - c2x) * e.ar, v - c2y)
        hueRgb(e.P[2], h1)
        hueRgb(e.P[2] + 30, h2)
        const w1 = Math.exp(-d1 * d1 * 4)
        const w2 = Math.exp(-d2 * d2 * 6) * 0.8
        for (let i = 0; i < 3; i++) {
          const l = clamp01((mix(h1[i], 1, 0.3) * w1 + mix(h2[i], 1, 0.2) * w2) * e.P[0])
          o[i] = 1 - (1 - o[i]) * (1 - l)
        }
      }
    })()
  },
  strobe: {
    glsl: `vec4 c = S(uv); float f = P1 * pow(1.0 - fract(T * P0), 6.0); return vec4(c.rgb + (1.0 - c.rgb) * f, c.a);`,
    cpu: (e, x, y, o) => {
      const [u, v] = center(e, x, y)
      e.S(u, v, o)
      const f = e.P[1] * Math.pow(1 - fract(e.t * e.P[0]), 6)
      for (let i = 0; i < 3; i++) o[i] = o[i] + (1 - o[i]) * f
    }
  },
  pixelate: {
    glsl: `vec2 b = vec2(max(P0, 0.0005), max(P0, 0.0005) * AR); return S((floor(uv / b) + 0.5) * b);`,
    cpu: (e, x, y, o) => {
      const [u, v] = center(e, x, y)
      const bx = Math.max(e.P[0], 0.0005)
      const by = bx * e.ar
      e.S((Math.floor(u / bx) + 0.5) * bx, (Math.floor(v / by) + 0.5) * by, o)
    }
  },
  mirror: {
    glsl: `float m = floor(P0 + 0.5); vec2 q = uv;
      if (m == 0.0 || m == 3.0) q.x = q.x > 0.5 ? 1.0 - q.x : q.x;
      if (m == 1.0) q.x = q.x < 0.5 ? 1.0 - q.x : q.x;
      if (m == 2.0 || m == 3.0) q.y = q.y > 0.5 ? 1.0 - q.y : q.y;
      return S(q);`,
    cpu: (e, x, y, o) => {
      let [u, v] = center(e, x, y)
      const m = Math.floor(e.P[0] + 0.5)
      if (m === 0 || m === 3) u = u > 0.5 ? 1 - u : u
      if (m === 1) u = u < 0.5 ? 1 - u : u
      if (m === 2 || m === 3) v = v > 0.5 ? 1 - v : v
      e.S(u, v, o)
    }
  },
  kaleidoscope: {
    glsl: `vec2 p = (uv - 0.5) * vec2(AR, 1.0);
      float n = max(2.0, floor(P0 + 0.5)); float seg = 2.0 * PI / n;
      float a = fmod(atan(p.y, p.x) + radians(P1 * T), seg);
      if (a > seg * 0.5) a = seg - a;
      float r = length(p);
      vec2 q = vec2(cos(a), sin(a)) * r / vec2(AR, 1.0) + 0.5;
      q = 1.0 - abs(1.0 - vec2(fmod(q.x, 2.0), fmod(q.y, 2.0)));
      return S(q);`,
    cpu: (e, x, y, o) => {
      const [u, v] = center(e, x, y)
      const px = (u - 0.5) * e.ar
      const py = v - 0.5
      const n = Math.max(2, Math.floor(e.P[0] + 0.5))
      const seg = (2 * Math.PI) / n
      let a = fmod(Math.atan2(py, px) + (e.P[1] * e.t * Math.PI) / 180, seg)
      if (a > seg * 0.5) a = seg - a
      const r = Math.hypot(px, py)
      let qx = (Math.cos(a) * r) / e.ar + 0.5
      let qy = Math.sin(a) * r + 0.5
      qx = 1 - Math.abs(1 - fmod(qx, 2))
      qy = 1 - Math.abs(1 - fmod(qy, 2))
      e.S(qx, qy, o)
    }
  },
  swirl: {
    glsl: `vec2 p = (uv - 0.5) * vec2(AR, 1.0); float R = 0.5 * P1 * min(AR, 1.0) * 2.0; float r = length(p);
      if (r < R) { float k = (R - r) / R; float a = P0 * k * k; float cs = cos(a), sn = sin(a); p = vec2(p.x * cs - p.y * sn, p.x * sn + p.y * cs); }
      return S(p / vec2(AR, 1.0) + 0.5);`,
    cpu: (e, x, y, o) => {
      const [u, v] = center(e, x, y)
      let px = (u - 0.5) * e.ar
      let py = v - 0.5
      const R = 0.5 * e.P[1] * Math.min(e.ar, 1) * 2
      const r = Math.hypot(px, py)
      if (r < R) {
        const k = (R - r) / R
        const a = e.P[0] * k * k
        const cs = Math.cos(a)
        const sn = Math.sin(a)
        const nx = px * cs - py * sn
        py = px * sn + py * cs
        px = nx
      }
      e.S(px / e.ar + 0.5, py + 0.5, o)
    }
  },
  bulge: {
    glsl: `vec2 p = (uv - 0.5) * vec2(AR, 1.0); float R = P1 * min(AR, 1.0); float r = length(p);
      if (r < R) { float pr = r / R; p *= 1.0 - P0 * (1.0 - pr * pr) * 0.6; }
      return S(p / vec2(AR, 1.0) + 0.5);`,
    cpu: (e, x, y, o) => {
      const [u, v] = center(e, x, y)
      let px = (u - 0.5) * e.ar
      let py = v - 0.5
      const R = e.P[1] * Math.min(e.ar, 1)
      const r = Math.hypot(px, py)
      if (r < R) {
        const pr = r / R
        const k = 1 - e.P[0] * (1 - pr * pr) * 0.6
        px *= k
        py *= k
      }
      e.S(px / e.ar + 0.5, py + 0.5, o)
    }
  },
  wave: {
    glsl: `float ph = 2.0 * PI * P2 * T;
      vec2 q = vec2(uv.x + P0 * sin(uv.y * P1 * 2.0 * PI + ph), uv.y + P0 * 0.5 * cos(uv.x * P1 * 1.4 * PI + ph * 0.8));
      return S(q);`,
    cpu: (e, x, y, o) => {
      const [u, v] = center(e, x, y)
      const ph = 2 * Math.PI * e.P[2] * e.t
      e.S(u + e.P[0] * Math.sin(v * e.P[1] * 2 * Math.PI + ph), v + e.P[0] * 0.5 * Math.cos(u * e.P[1] * 1.4 * Math.PI + ph * 0.8), o)
    }
  },
  'rgb-split': {
    glsl: `float a = radians(P1); vec2 off = vec2(cos(a), sin(a) * AR) * P0;
      vec4 r = S(uv + off), g = S(uv), b = S(uv - off);
      return vec4(r.r, g.g, b.b, max(g.a, max(r.a, b.a)));`,
    cpu: (e, x, y, o, tmp) => {
      const [u, v] = center(e, x, y)
      const a = (e.P[1] * Math.PI) / 180
      const ox = Math.cos(a) * e.P[0]
      const oy = Math.sin(a) * e.ar * e.P[0]
      e.S(u + ox, v + oy, tmp[0])
      e.S(u, v, o)
      e.S(u - ox, v - oy, tmp[1])
      o[0] = tmp[0][0]
      o[2] = tmp[1][2]
      o[3] = Math.max(o[3], tmp[0][3], tmp[1][3])
    }
  },
  glitch: {
    glsl: `float a = P0; float fr = floor(T * P1);
      vec2 q = uv;
      float row = floor(uv.y * 24.0);
      if (hash3(row, fr, 1.0) < a * 0.35) q.x += (hash3(row, fr, 2.0) - 0.5) * 0.2 * a;
      float sh = (hash3(fr, 9.0, 4.0) - 0.5) * 0.03 * a;
      vec4 g = S(q);
      vec3 c = vec3(S(q + vec2(sh, 0.0)).r, g.g, S(q - vec2(sh, 0.0)).b);
      vec2 blk = floor(uv * vec2(8.0, 12.0));
      float hb = hash3(blk.x, blk.y, fr + 500.0);
      if (hb < a * 0.06) c = c.gbr;
      else if (hb < a * 0.09) c = 1.0 - c;
      return vec4(c, g.a);`,
    cpu: (e, x, y, o, tmp) => {
      const [u, v] = center(e, x, y)
      const a = e.P[0]
      const fr = Math.floor(e.t * e.P[1])
      let qx = u
      const row = Math.floor(v * 24)
      if (hash3(row, fr, 1) < a * 0.35) qx += (hash3(row, fr, 2) - 0.5) * 0.2 * a
      const sh = (hash3(fr, 9, 4) - 0.5) * 0.03 * a
      e.S(qx, v, o)
      e.S(qx + sh, v, tmp[0])
      e.S(qx - sh, v, tmp[1])
      let r = tmp[0][0]
      let g = o[1]
      let b = tmp[1][2]
      const hb = hash3(Math.floor(u * 8), Math.floor(v * 12), fr + 500)
      if (hb < a * 0.06) {
        const r0 = r
        r = g
        g = b
        b = r0
      } else if (hb < a * 0.09) {
        r = 1 - r
        g = 1 - g
        b = 1 - b
      }
      o[0] = r
      o[1] = g
      o[2] = b
    }
  },
  'edge-detect': {
    glsl: `vec2 tx = max(1.0, SZ.y / 720.0) / SZ;
      float tl = luma(S(uv + vec2(-tx.x, -tx.y)).rgb), tc = luma(S(uv + vec2(0.0, -tx.y)).rgb), tr = luma(S(uv + vec2(tx.x, -tx.y)).rgb);
      float ml = luma(S(uv + vec2(-tx.x, 0.0)).rgb), mr = luma(S(uv + vec2(tx.x, 0.0)).rgb);
      float bl = luma(S(uv + vec2(-tx.x, tx.y)).rgb), bc = luma(S(uv + vec2(0.0, tx.y)).rgb), br = luma(S(uv + vec2(tx.x, tx.y)).rgb);
      float gx = -tl - 2.0 * ml - bl + tr + 2.0 * mr + br;
      float gy = -tl - 2.0 * tc - tr + bl + 2.0 * bc + br;
      float g = clamp(length(vec2(gx, gy)) * P0, 0.0, 1.0);
      vec4 c = S(uv);
      vec3 o = floor(P1 + 0.5) < 0.5 ? vec3(1.0 - g) : clamp(c.rgb * g * 2.5 + g * 0.15, 0.0, 1.0);
      return vec4(o, c.a);`,
    cpu: (e, x, y, o, tmp) => {
      const [u, v] = center(e, x, y)
      const k = Math.max(1, e.h / 720)
      const tx = k / e.w
      const ty = k / e.h
      const s = tmp[0]
      const L = (dx: number, dy: number) => {
        e.S(u + dx, v + dy, s)
        return luma(s[0], s[1], s[2])
      }
      const tl = L(-tx, -ty)
      const tc = L(0, -ty)
      const tr = L(tx, -ty)
      const ml = L(-tx, 0)
      const mr = L(tx, 0)
      const bl = L(-tx, ty)
      const bc = L(0, ty)
      const br = L(tx, ty)
      const gx = -tl - 2 * ml - bl + tr + 2 * mr + br
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br
      const g = clamp01(Math.hypot(gx, gy) * e.P[0])
      e.S(u, v, o)
      if (Math.floor(e.P[1] + 0.5) < 0.5) o[0] = o[1] = o[2] = 1 - g
      else for (let i = 0; i < 3; i++) o[i] = clamp01(o[i] * g * 2.5 + g * 0.15)
    }
  },
  emboss: {
    glsl: `vec2 tx = max(1.0, SZ.y / 720.0) / SZ; vec4 c = S(uv);
      float e = luma(S(uv - tx).rgb) - luma(S(uv + tx).rgb);
      return vec4(vec3(clamp(0.5 + e * P0 * 2.0, 0.0, 1.0)), c.a);`,
    cpu: (e, x, y, o, tmp) => {
      const [u, v] = center(e, x, y)
      const k = Math.max(1, e.h / 720)
      e.S(u - k / e.w, v - k / e.h, tmp[0])
      e.S(u + k / e.w, v + k / e.h, tmp[1])
      const d = luma(tmp[0][0], tmp[0][1], tmp[0][2]) - luma(tmp[1][0], tmp[1][1], tmp[1][2])
      e.S(u, v, o)
      o[0] = o[1] = o[2] = clamp01(0.5 + d * e.P[0] * 2)
    }
  },
  // ---- body (work on layers with transparency: cutouts, stickers, text)
  'body-outline': {
    glsl: `vec4 c = S(uv); vec2 r = vec2(P1 / AR, P1); float m = 0.0;
      for (int i = 0; i < 16; i++) {
        float a = float(i) * PI / 8.0; vec2 d = vec2(cos(a), sin(a));
        m = max(m, S(uv + d * r).a); m = max(m, S(uv + d * r * 0.5).a);
      }
      float g = 0.0;
      for (int i = 0; i < 12; i++) { float a = float(i) * PI / 6.0 + PI / 12.0; g += S(uv + vec2(cos(a), sin(a)) * r * 2.5).a; }
      float e = max(m, g / 12.0 * P2);
      vec3 col = mix(hueRgb(P0), vec3(1.0), 0.25);
      float oa = e * (1.0 - c.a);
      float al = c.a + oa;
      return vec4(al > 0.0 ? (c.rgb * c.a + col * oa) / al : c.rgb, al);`,
    cpu: (e, x, y, o, tmp) => {
      const [u, v] = center(e, x, y)
      const rx = e.P[1] / e.ar
      const ry = e.P[1]
      let m = 0
      for (let i = 0; i < 16; i++) {
        const a = (i * Math.PI) / 8
        const dx = Math.cos(a)
        const dy = Math.sin(a)
        e.S(u + dx * rx, v + dy * ry, tmp[0])
        m = Math.max(m, tmp[0][3])
        e.S(u + dx * rx * 0.5, v + dy * ry * 0.5, tmp[0])
        m = Math.max(m, tmp[0][3])
      }
      let g = 0
      for (let i = 0; i < 12; i++) {
        const a = (i * Math.PI) / 6 + Math.PI / 12
        e.S(u + Math.cos(a) * rx * 2.5, v + Math.sin(a) * ry * 2.5, tmp[0])
        g += tmp[0][3]
      }
      const edge = Math.max(m, (g / 12) * e.P[2])
      const col = hueRgb(e.P[0], tmp[1])
      e.S(u, v, o)
      overOutline(o, [mix(col[0], 1, 0.25), mix(col[1], 1, 0.25), mix(col[2], 1, 0.25)], edge)
    }
  },
  'body-aura': {
    glsl: `vec4 c = S(uv); vec2 r = vec2(P1 / AR, P1); float g = 0.0;
      for (int k = 1; k <= 3; k++) {
        float rad = float(k) / 3.0; float w = 1.0 - rad * 0.5;
        for (int i = 0; i < 12; i++) { float a = float(i) * PI / 6.0 + float(k) * 0.5; g += S(uv + vec2(cos(a), sin(a)) * r * rad).a * w; }
      }
      g /= 24.0;
      float pulse = 0.85 + 0.15 * sin(2.0 * PI * T * P3);
      float oa = clamp(g * P2 * pulse, 0.0, 1.0) * (1.0 - c.a);
      vec3 col = hueRgb(P0);
      float al = c.a + oa;
      return vec4(al > 0.0 ? (c.rgb * c.a + col * oa) / al : c.rgb, al);`,
    cpu: (e, x, y, o, tmp) => {
      const [u, v] = center(e, x, y)
      const rx = e.P[1] / e.ar
      const ry = e.P[1]
      let g = 0
      for (let k = 1; k <= 3; k++) {
        const rad = k / 3
        const w = 1 - rad * 0.5
        for (let i = 0; i < 12; i++) {
          const a = (i * Math.PI) / 6 + k * 0.5
          e.S(u + Math.cos(a) * rx * rad, v + Math.sin(a) * ry * rad, tmp[0])
          g += tmp[0][3] * w
        }
      }
      g /= 24
      const pulse = 0.85 + 0.15 * Math.sin(2 * Math.PI * e.t * e.P[3])
      const col = hueRgb(e.P[0], tmp[1])
      e.S(u, v, o)
      overOutline(o, [col[0], col[1], col[2]], clamp01(g * e.P[2] * pulse))
    }
  },
  silhouette: {
    glsl: `vec4 c = S(uv); return vec4(mix(c.rgb, hueRgb(P0) * P1, P2), c.a);`,
    cpu: colorOp((r, g, b, e, _x, _y, o) => {
      const col = hueRgb(e.P[0])
      o[0] = mix(r, col[0] * e.P[1], e.P[2])
      o[1] = mix(g, col[1] * e.P[1], e.P[2])
      o[2] = mix(b, col[2] * e.P[1], e.P[2])
    })
  },
  // ---- frames (FX-013)
  // Cinematic bars: letterbox to aspect ratio P0 (w:h), P1 how far the bars are in,
  // P2 seconds to slide in from the clip start (0 = already in), P3 bar brightness.
  'cinema-bars': {
    glsl: `vec4 c = S(uv);
      float b = max(0.0, 0.5 - 0.5 * AR / max(P0, 0.1));
      float k = P1 * (P2 > 0.0 ? smoothstep(0.0, 1.0, T / P2) : 1.0);
      float e = b * k;
      if (uv.y < e || uv.y > 1.0 - e) return vec4(vec3(P3), 1.0);
      return c;`,
    cpu: (e, x, y, o) => {
      const [u, v] = center(e, x, y)
      e.S(u, v, o)
      const b = Math.max(0, 0.5 - (0.5 * e.ar) / Math.max(e.P[0], 0.1))
      const k = e.P[1] * (e.P[2] > 0 ? smoothstep(0, 1, e.t / e.P[2]) : 1)
      const ed = b * k
      if (v < ed || v > 1 - ed) {
        o[0] = o[1] = o[2] = e.P[3]
        o[3] = 1
      }
    }
  },
  // Film strip: dark side borders with sprocket holes, slight edge burn. P0 border width (of height), P1 amount.
  'film-frame': {
    glsl: `vec4 c = S(uv);
      vec2 q = vec2(uv.x * AR, uv.y);
      float bw = P0;
      float dx = min(q.x, AR - q.x);
      vec3 col = c.rgb * (1.0 - 0.35 * P1 * (1.0 - smoothstep(bw, bw * 2.5, dx)));
      float inb = 1.0 - step(bw, dx);
      float hy = fmod(uv.y * 12.0, 1.0);
      float hx = abs(dx - bw * 0.5) / (bw * 0.28);
      float hole = step(hx, 1.0) * step(abs(hy - 0.5), 0.22);
      vec3 border = mix(vec3(0.06, 0.05, 0.04), vec3(0.92, 0.9, 0.85), hole);
      col = mix(col, border, inb * P1);
      return vec4(col, mix(c.a, 1.0, inb * P1));`,
    cpu: (e, x, y, o) => {
      const [u, v] = center(e, x, y)
      e.S(u, v, o)
      const qx = u * e.ar
      const bw = e.P[0]
      const dx = Math.min(qx, e.ar - qx)
      const burn = 1 - 0.35 * e.P[1] * (1 - smoothstep(bw, bw * 2.5, dx))
      const inb = dx < bw ? 1 : 0
      const hy = fmod(v * 12, 1)
      const hx = Math.abs(dx - bw * 0.5) / (bw * 0.28)
      const hole = (hx <= 1 ? 1 : 0) * (Math.abs(hy - 0.5) <= 0.22 ? 1 : 0)
      const k = inb * e.P[1]
      const bc = [mix(0.06, 0.92, hole), mix(0.05, 0.9, hole), mix(0.04, 0.85, hole)]
      for (let i = 0; i < 3; i++) o[i] = mix(o[i] * burn, bc[i], k)
      o[3] = mix(o[3], 1, k)
    }
  },
  // Rounded frame: the picture inside a soft rounded window over a flat colour.
  // P0 margin (of height), P1 corner radius (of height), P2 softness, P3 background brightness.
  'round-frame': {
    glsl: `vec4 c = S(uv);
      vec2 q = (uv - 0.5) * vec2(AR, 1.0);
      vec2 hs = vec2(AR, 1.0) * 0.5 - P0;
      float r = min(P1, min(hs.x, hs.y));
      vec2 d = abs(q) - hs + r;
      float sd = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r;
      float m = 1.0 - smoothstep(-P2 * 0.5 - 0.0005, P2 * 0.5 + 0.0005, sd);
      return vec4(mix(vec3(P3), c.rgb, m), mix(1.0, c.a, m));`,
    cpu: (e, x, y, o) => {
      const [u, v] = center(e, x, y)
      e.S(u, v, o)
      const qx = (u - 0.5) * e.ar
      const qy = v - 0.5
      const hx = e.ar * 0.5 - e.P[0]
      const hy = 0.5 - e.P[0]
      const r = Math.min(e.P[1], Math.min(hx, hy))
      const dx = Math.abs(qx) - hx + r
      const dy = Math.abs(qy) - hy + r
      const sd = Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r
      const m = 1 - smoothstep(-e.P[2] * 0.5 - 0.0005, e.P[2] * 0.5 + 0.0005, sd)
      for (let i = 0; i < 3; i++) o[i] = mix(e.P[3], o[i], m)
      o[3] = mix(1, o[3], m)
    }
  },
  // Split screen (FX-012): P0 rows × P1 columns of the whole picture, P2 gap (of height, black).
  'split-screen': {
    glsl: `float rows = max(1.0, floor(P0 + 0.5)); float cols = max(1.0, floor(P1 + 0.5));
      vec2 g = vec2(cols, rows);
      vec2 cell = uv * g;
      vec2 f = cell - floor(cell);
      vec2 gp = vec2(P2 * cols / AR, P2 * rows) * 0.5;
      if (P2 > 0.0 && (f.x < gp.x || f.x > 1.0 - gp.x || f.y < gp.y || f.y > 1.0 - gp.y)) return vec4(0.0, 0.0, 0.0, 1.0);
      return S(f);`,
    cpu: (e, x, y, o) => {
      const [u, v] = center(e, x, y)
      const rows = Math.max(1, Math.floor(e.P[0] + 0.5))
      const cols = Math.max(1, Math.floor(e.P[1] + 0.5))
      const fx = fract(u * cols)
      const fy = fract(v * rows)
      const gx = ((e.P[2] * cols) / e.ar) * 0.5
      const gy = e.P[2] * rows * 0.5
      if (e.P[2] > 0 && (fx < gx || fx > 1 - gx || fy < gy || fy > 1 - gy)) {
        o[0] = o[1] = o[2] = 0
        o[3] = 1
        return
      }
      e.S(fx, fy, o)
    }
  },
  // ---- light (FX-008)
  // Lens flare from a light at (P0, P1) (fractions of the layer), P2 intensity, P3 hue of the ghosts.
  'lens-flare': {
    glsl: `vec4 c = S(uv);
      vec2 q = vec2(uv.x * AR, uv.y);
      vec2 s = vec2(P0 * AR, P1);
      vec2 ctr = vec2(0.5 * AR, 0.5);
      vec2 d = q - s;
      float dd = length(d);
      float glow = exp(-dd * dd * 60.0) + 0.25 * exp(-dd * 5.0);
      float streak = exp(-abs(d.y) * 160.0) * exp(-abs(d.x) * 2.5) * 0.7;
      vec3 light = vec3(1.0, 0.92, 0.8) * (glow + streak);
      vec3 hc = hueRgb(P3);
      for (int i = 0; i < 4; i++) {
        float k = 0.55 + float(i) * 0.45;
        vec2 gp = s + (ctr - s) * k * 1.4;
        float r = 0.03 + 0.025 * float(i);
        float gd = length(q - gp);
        float gr = (gd - r) * 90.0;
        float disc = (1.0 - smoothstep(r * 0.7, r, gd)) * 0.18 + exp(-gr * gr) * 0.12;
        light += mix(hc, vec3(1.0), 0.35 + 0.15 * float(i)) * disc;
      }
      light = clamp(light * P2, 0.0, 1.0);
      return vec4(c.rgb + (1.0 - c.rgb) * light, c.a);`,
    cpu: (e, x, y, o, tmp) => {
      const [u, v] = center(e, x, y)
      e.S(u, v, o)
      const qx = u * e.ar
      const sx = e.P[0] * e.ar
      const sy = e.P[1]
      const cx = 0.5 * e.ar
      const dx = qx - sx
      const dy = v - sy
      const dd = Math.hypot(dx, dy)
      const glow = Math.exp(-dd * dd * 60) + 0.25 * Math.exp(-dd * 5)
      const streak = Math.exp(-Math.abs(dy) * 160) * Math.exp(-Math.abs(dx) * 2.5) * 0.7
      let lr = 1 * (glow + streak)
      let lg = 0.92 * (glow + streak)
      let lb = 0.8 * (glow + streak)
      const hc = hueRgb(e.P[3], tmp[0])
      for (let i = 0; i < 4; i++) {
        const k = 0.55 + i * 0.45
        const gx = sx + (cx - sx) * k * 1.4
        const gy = sy + (0.5 - sy) * k * 1.4
        const r = 0.03 + 0.025 * i
        const gd = Math.hypot(qx - gx, v - gy)
        const gr = (gd - r) * 90
        const disc = (1 - smoothstep(r * 0.7, r, gd)) * 0.18 + Math.exp(-gr * gr) * 0.12
        const w = 0.35 + 0.15 * i
        lr += mix(hc[0], 1, w) * disc
        lg += mix(hc[1], 1, w) * disc
        lb += mix(hc[2], 1, w) * disc
      }
      lr = clamp01(lr * e.P[2])
      lg = clamp01(lg * e.P[2])
      lb = clamp01(lb * e.P[2])
      o[0] += (1 - o[0]) * lr
      o[1] += (1 - o[1]) * lg
      o[2] += (1 - o[2]) * lb
    }
  },
  // Bokeh: big soft out-of-focus light discs drifting upward. P0 amount, P1 size, P2 hue, P3 drift speed.
  bokeh: {
    glsl: `vec4 c = S(uv);
      vec3 add = vec3(0.0);
      for (int L = 0; L < 2; L++) {
        float fl = float(L);
        float n = 3.0 + fl * 2.0;
        vec2 q = vec2(uv.x * AR, uv.y + T * P3 * (0.05 + 0.03 * fl)) * n;
        vec2 base = floor(q);
        for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
          vec2 cid = base + vec2(float(i), float(j));
          vec2 h = vec2(fmod(cid.x, 4096.0), fmod(cid.y, 4096.0));
          float r0 = hash3(h.x, h.y, 41.0 + fl);
          if (r0 > 0.75) continue;
          vec2 pc = cid + vec2(hash3(h.x, h.y, 43.0 + fl), hash3(h.x, h.y, 47.0 + fl));
          float rad = P1 * n * (0.6 + 0.8 * r0) / (1.0 + fl);
          float d = length(q - pc);
          float a = (1.0 - smoothstep(rad * 0.75, rad, d)) * (0.55 + 0.45 * smoothstep(rad * 0.4, rad * 0.95, d));
          vec3 col = mix(hueRgb(P2 + (hash3(h.x, h.y, 53.0) - 0.5) * 50.0), vec3(1.0), 0.3);
          add += col * a * (0.35 - 0.12 * fl);
        }
      }
      add = clamp(add * P0, 0.0, 1.0);
      return vec4(c.rgb + (1.0 - c.rgb) * add, c.a);`,
    cpu: (e, x, y, o, tmp) => {
      const [u, v] = center(e, x, y)
      e.S(u, v, o)
      let ar = 0
      let ag = 0
      let ab = 0
      for (let L = 0; L < 2; L++) {
        const n = 3 + L * 2
        const qx = u * e.ar * n
        const qy = (v + e.t * e.P[3] * (0.05 + 0.03 * L)) * n
        const bx = Math.floor(qx)
        const by = Math.floor(qy)
        for (let j = -1; j <= 1; j++)
          for (let i = -1; i <= 1; i++) {
            const cx = bx + i
            const cy = by + j
            const hx = fmod(cx, 4096)
            const hy = fmod(cy, 4096)
            const r0 = hash3(hx, hy, 41 + L)
            if (r0 > 0.75) continue
            const px = cx + hash3(hx, hy, 43 + L)
            const py = cy + hash3(hx, hy, 47 + L)
            const rad = (e.P[1] * n * (0.6 + 0.8 * r0)) / (1 + L)
            const d = Math.hypot(qx - px, qy - py)
            const a = (1 - smoothstep(rad * 0.75, rad, d)) * (0.55 + 0.45 * smoothstep(rad * 0.4, rad * 0.95, d))
            const col = hueRgb(e.P[2] + (hash3(hx, hy, 53) - 0.5) * 50, tmp[0])
            const w = a * (0.35 - 0.12 * L)
            ar += mix(col[0], 1, 0.3) * w
            ag += mix(col[1], 1, 0.3) * w
            ab += mix(col[2], 1, 0.3) * w
          }
      }
      ar = clamp01(ar * e.P[0])
      ag = clamp01(ag * e.P[0])
      ab = clamp01(ab * e.P[0])
      o[0] += (1 - o[0]) * ar
      o[1] += (1 - o[1]) * ag
      o[2] += (1 - o[2]) * ab
    }
  },
  // Light rays: soft beams fanning out from (P0, P1), slowly turning. P2 intensity, P3 speed.
  'light-rays': {
    glsl: `vec4 c = S(uv);
      vec2 d = vec2((uv.x - P0) * AR, uv.y - P1);
      float a = atan(d.y, d.x);
      float r = length(d);
      float w = 0.5 + 0.5 * sin(a * 11.0 + T * P3) * sin(a * 7.0 - T * P3 * 0.6 + 1.3);
      float beam = w * w * w * exp(-r * 1.2) * (1.0 - exp(-r * 20.0));
      float k = clamp((beam * 1.2 + exp(-r * r * 30.0) * 0.4) * P2, 0.0, 1.0);
      vec3 col = vec3(1.0, 0.93, 0.78) * k;
      return vec4(c.rgb + (1.0 - c.rgb) * col, c.a);`,
    cpu: (e, x, y, o) => {
      const [u, v] = center(e, x, y)
      e.S(u, v, o)
      const dx = (u - e.P[0]) * e.ar
      const dy = v - e.P[1]
      const a = Math.atan2(dy, dx)
      const r = Math.hypot(dx, dy)
      const w = 0.5 + 0.5 * Math.sin(a * 11 + e.t * e.P[3]) * Math.sin(a * 7 - e.t * e.P[3] * 0.6 + 1.3)
      const beam = w * w * w * Math.exp(-r * 1.2) * (1 - Math.exp(-r * 20))
      const k = clamp01((beam * 1.2 + Math.exp(-r * r * 30) * 0.4) * e.P[2])
      o[0] += (1 - o[0]) * k
      o[1] += (1 - o[1]) * 0.93 * k
      o[2] += (1 - o[2]) * 0.78 * k
    }
  },
  // ---- particles (FX-009, FX-008 sparkles): hashed particles per grid cell, positions are a pure
  // function of (cell, T), so every frame is deterministic (preview = export).
  // P0 density, P1 speed (canvas heights / s), P2 size (of height).
  snow: {
    glsl: `vec4 c = S(uv); float cov = 0.0;
      for (int L = 0; L < 3; L++) {
        float fl = float(L);
        float n = mix(5.0, 14.0, P0) * (1.0 + fl * 0.7);
        vec2 q = vec2(uv.x * AR, uv.y - T * P1 * (1.0 - fl * 0.25)) * n;
        vec2 base = floor(q);
        for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
          vec2 cid = base + vec2(float(i), float(j));
          vec2 h = vec2(fmod(cid.x, 4096.0), fmod(cid.y, 4096.0));
          float r0 = hash3(h.x, h.y, 17.0 + fl);
          if (r0 > 0.35 + 0.5 * P0) continue;
          vec2 pc = cid + vec2(0.2 + 0.6 * hash3(h.x, h.y, 19.0 + fl), 0.2 + 0.6 * hash3(h.x, h.y, 23.0 + fl));
          pc.x += 0.25 * sin(T * (0.8 + r0) + r0 * 40.0);
          float rad = P2 * n * (0.5 + r0) / (1.0 + fl * 0.6);
          float a = 1.0 - smoothstep(rad * 0.35, rad, length(q - pc));
          cov = max(cov, a * (1.0 - fl * 0.25));
        }
      }
      cov *= 0.95;
      return vec4(mix(c.rgb, vec3(1.0), cov), max(c.a, cov));`,
    cpu: (e, x, y, o) => {
      const [u, v] = center(e, x, y)
      e.S(u, v, o)
      let cov = 0
      for (let L = 0; L < 3; L++) {
        const n = mix(5, 14, e.P[0]) * (1 + L * 0.7)
        const qx = u * e.ar * n
        const qy = (v - e.t * e.P[1] * (1 - L * 0.25)) * n
        const bx = Math.floor(qx)
        const by = Math.floor(qy)
        for (let j = -1; j <= 1; j++)
          for (let i = -1; i <= 1; i++) {
            const cx = bx + i
            const cy = by + j
            const hx = fmod(cx, 4096)
            const hy = fmod(cy, 4096)
            const r0 = hash3(hx, hy, 17 + L)
            if (r0 > 0.35 + 0.5 * e.P[0]) continue
            const px = cx + 0.2 + 0.6 * hash3(hx, hy, 19 + L) + 0.25 * Math.sin(e.t * (0.8 + r0) + r0 * 40)
            const py = cy + 0.2 + 0.6 * hash3(hx, hy, 23 + L)
            const rad = (e.P[2] * n * (0.5 + r0)) / (1 + L * 0.6)
            const a = 1 - smoothstep(rad * 0.35, rad, Math.hypot(qx - px, qy - py))
            cov = Math.max(cov, a * (1 - L * 0.25))
          }
      }
      cov *= 0.95
      for (let i = 0; i < 3; i++) o[i] = mix(o[i], 1, cov)
      o[3] = Math.max(o[3], cov)
    }
  },
  // Rain streaks falling fast. P0 density, P1 speed, P2 streak length (of height).
  rain: {
    glsl: `vec4 c = S(uv); float cov = 0.0;
      for (int L = 0; L < 2; L++) {
        float fl = float(L);
        float n = mix(8.0, 22.0, P0) * (1.0 + fl * 0.6);
        vec2 q = vec2(uv.x * AR * 2.0, uv.y - T * P1 * (1.0 - fl * 0.2)) * n;
        q.x *= 0.5;
        vec2 base = floor(q);
        for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
          vec2 cid = base + vec2(float(i), float(j));
          vec2 h = vec2(fmod(cid.x, 4096.0), fmod(cid.y, 4096.0));
          float r0 = hash3(h.x, h.y, 61.0 + fl);
          if (r0 > 0.3 + 0.6 * P0) continue;
          vec2 pc = cid + vec2(0.2 + 0.6 * hash3(h.x, h.y, 67.0 + fl), hash3(h.x, h.y, 71.0 + fl));
          vec2 d = q - pc;
          float len = P2 * n * 0.5 * (0.6 + 0.8 * r0);
          float wdt = 0.035 * (1.0 - fl * 0.3);
          float ax = abs(d.x);
          float ay = max(abs(d.y) - len, 0.0);
          float a = (1.0 - smoothstep(wdt * 0.4, wdt, ax)) * (1.0 - smoothstep(0.0, 0.08, ay)) * (0.55 - 0.15 * fl);
          cov = max(cov, a);
        }
      }
      return vec4(mix(c.rgb, vec3(0.82, 0.88, 0.95), cov), max(c.a, cov));`,
    cpu: (e, x, y, o) => {
      const [u, v] = center(e, x, y)
      e.S(u, v, o)
      let cov = 0
      for (let L = 0; L < 2; L++) {
        const n = mix(8, 22, e.P[0]) * (1 + L * 0.6)
        const qx = u * e.ar * 2 * n * 0.5
        const qy = (v - e.t * e.P[1] * (1 - L * 0.2)) * n
        const bx = Math.floor(qx)
        const by = Math.floor(qy)
        for (let j = -1; j <= 1; j++)
          for (let i = -1; i <= 1; i++) {
            const cx = bx + i
            const cy = by + j
            const hx = fmod(cx, 4096)
            const hy = fmod(cy, 4096)
            const r0 = hash3(hx, hy, 61 + L)
            if (r0 > 0.3 + 0.6 * e.P[0]) continue
            const dx = qx - (cx + 0.2 + 0.6 * hash3(hx, hy, 67 + L))
            const dy = qy - (cy + hash3(hx, hy, 71 + L))
            const len = e.P[2] * n * 0.5 * (0.6 + 0.8 * r0)
            const wdt = 0.035 * (1 - L * 0.3)
            const ay = Math.max(Math.abs(dy) - len, 0)
            const a = (1 - smoothstep(wdt * 0.4, wdt, Math.abs(dx))) * (1 - smoothstep(0, 0.08, ay)) * (0.55 - 0.15 * L)
            cov = Math.max(cov, a)
          }
      }
      o[0] = mix(o[0], 0.82, cov)
      o[1] = mix(o[1], 0.88, cov)
      o[2] = mix(o[2], 0.95, cov)
      o[3] = Math.max(o[3], cov)
    }
  },
  // Confetti: coloured paper bits tumbling down. P0 density, P1 speed, P2 size.
  confetti: {
    glsl: `vec4 c = S(uv); vec4 acc = vec4(0.0);
      for (int L = 0; L < 2; L++) {
        float fl = float(L);
        float n = mix(5.0, 12.0, P0) * (1.0 + fl * 0.6);
        vec2 q = vec2(uv.x * AR, uv.y - T * P1 * (1.0 - fl * 0.3)) * n;
        vec2 base = floor(q);
        for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
          vec2 cid = base + vec2(float(i), float(j));
          vec2 h = vec2(fmod(cid.x, 4096.0), fmod(cid.y, 4096.0));
          float r0 = hash3(h.x, h.y, 83.0 + fl);
          if (r0 > 0.35 + 0.55 * P0) continue;
          vec2 pc = cid + vec2(0.25 + 0.5 * hash3(h.x, h.y, 89.0 + fl), 0.25 + 0.5 * hash3(h.x, h.y, 97.0 + fl));
          pc.x += 0.2 * sin(T * (1.5 + r0 * 2.0) + r0 * 30.0);
          float ang = r0 * 40.0 + T * (2.0 + 3.0 * r0);
          vec2 d = q - pc;
          float cs = cos(ang), sn = sin(ang);
          vec2 l = vec2(d.x * cs - d.y * sn, d.x * sn + d.y * cs);
          float sz = P2 * n * (0.7 + 0.6 * hash3(h.x, h.y, 101.0)) / (1.0 + fl * 0.5);
          float flp = abs(cos(T * (3.0 + 4.0 * r0) + r0 * 9.0)) * 0.8 + 0.2;
          vec2 hs = vec2(sz * flp, sz * 0.55);
          vec2 e2 = abs(l) - hs;
          float sd = length(max(e2, 0.0)) + min(max(e2.x, e2.y), 0.0);
          float a = 1.0 - smoothstep(-0.02, 0.02, sd);
          if (a > acc.a) acc = vec4(hueRgb(hash3(h.x, h.y, 103.0) * 360.0) * (0.75 + 0.25 * flp), a);
        }
      }
      return vec4(mix(c.rgb, acc.rgb, acc.a), max(c.a, acc.a));`,
    cpu: (e, x, y, o, tmp) => {
      const [u, v] = center(e, x, y)
      e.S(u, v, o)
      let best = 0
      let br = 0
      let bg = 0
      let bb = 0
      for (let L = 0; L < 2; L++) {
        const n = mix(5, 12, e.P[0]) * (1 + L * 0.6)
        const qx = u * e.ar * n
        const qy = (v - e.t * e.P[1] * (1 - L * 0.3)) * n
        const bx = Math.floor(qx)
        const by = Math.floor(qy)
        for (let j = -1; j <= 1; j++)
          for (let i = -1; i <= 1; i++) {
            const cx = bx + i
            const cy = by + j
            const hx = fmod(cx, 4096)
            const hy = fmod(cy, 4096)
            const r0 = hash3(hx, hy, 83 + L)
            if (r0 > 0.35 + 0.55 * e.P[0]) continue
            const px = cx + 0.25 + 0.5 * hash3(hx, hy, 89 + L) + 0.2 * Math.sin(e.t * (1.5 + r0 * 2) + r0 * 30)
            const py = cy + 0.25 + 0.5 * hash3(hx, hy, 97 + L)
            const ang = r0 * 40 + e.t * (2 + 3 * r0)
            const dx = qx - px
            const dy = qy - py
            const cs = Math.cos(ang)
            const sn = Math.sin(ang)
            const lx = dx * cs - dy * sn
            const ly = dx * sn + dy * cs
            const sz = (e.P[2] * n * (0.7 + 0.6 * hash3(hx, hy, 101))) / (1 + L * 0.5)
            const fx = Math.abs(Math.cos(e.t * (3 + 4 * r0) + r0 * 9)) * 0.8 + 0.2
            const ex = Math.abs(lx) - sz * fx
            const ey = Math.abs(ly) - sz * 0.55
            const sd = Math.hypot(Math.max(ex, 0), Math.max(ey, 0)) + Math.min(Math.max(ex, ey), 0)
            const a = 1 - smoothstep(-0.02, 0.02, sd)
            if (a > best) {
              const col = hueRgb(hash3(hx, hy, 103) * 360, tmp[0])
              const k = 0.75 + 0.25 * fx
              br = col[0] * k
              bg = col[1] * k
              bb = col[2] * k
              best = a
            }
          }
      }
      o[0] = mix(o[0], br, best)
      o[1] = mix(o[1], bg, best)
      o[2] = mix(o[2], bb, best)
      o[3] = Math.max(o[3], best)
    }
  },
  // Hearts floating up. P0 density, P1 speed, P2 size, P3 hue.
  hearts: {
    glsl: `vec4 c = S(uv); vec4 acc = vec4(0.0);
      float n = mix(4.0, 10.0, P0);
      vec2 q = vec2(uv.x * AR, uv.y + T * P1) * n;
      vec2 base = floor(q);
      for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
        vec2 cid = base + vec2(float(i), float(j));
        vec2 h = vec2(fmod(cid.x, 4096.0), fmod(cid.y, 4096.0));
        float r0 = hash3(h.x, h.y, 109.0);
        if (r0 > 0.3 + 0.55 * P0) continue;
        vec2 pc = cid + vec2(0.3 + 0.4 * hash3(h.x, h.y, 113.0), 0.3 + 0.4 * hash3(h.x, h.y, 127.0));
        pc.x += 0.15 * sin(T * (1.2 + r0) + r0 * 20.0);
        float sz = P2 * n * (0.6 + 0.8 * r0);
        vec2 p = (q - pc) / max(sz, 1e-4);
        p.y = -p.y + 0.25;
        float x2 = p.x * p.x;
        float k = x2 + p.y * p.y - 1.0;
        float f = k * k * k - x2 * p.y * p.y * p.y;
        float a = (1.0 - smoothstep(-0.03, 0.03, f)) * 0.95;
        if (a > acc.a) acc = vec4(mix(hueRgb(P3 + (r0 - 0.5) * 30.0), vec3(1.0), 0.15), a);
      }
      return vec4(mix(c.rgb, acc.rgb, acc.a), max(c.a, acc.a));`,
    cpu: (e, x, y, o) => {
      const [u, v] = center(e, x, y)
      e.S(u, v, o)
      let best = 0
      let br = 0
      let bg = 0
      let bb = 0
      const n = mix(4, 10, e.P[0])
      const qx = u * e.ar * n
      const qy = (v + e.t * e.P[1]) * n
      const bx = Math.floor(qx)
      const by = Math.floor(qy)
      const col = new Float32Array(3)
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          const cx = bx + i
          const cy = by + j
          const hx = fmod(cx, 4096)
          const hy = fmod(cy, 4096)
          const r0 = hash3(hx, hy, 109)
          if (r0 > 0.3 + 0.55 * e.P[0]) continue
          const px = cx + 0.3 + 0.4 * hash3(hx, hy, 113) + 0.15 * Math.sin(e.t * (1.2 + r0) + r0 * 20)
          const py = cy + 0.3 + 0.4 * hash3(hx, hy, 127)
          const sz = Math.max(e.P[2] * n * (0.6 + 0.8 * r0), 1e-4)
          const lx = (qx - px) / sz
          const ly = -(qy - py) / sz + 0.25
          const x2 = lx * lx
          const k = x2 + ly * ly - 1
          const f = k * k * k - x2 * ly * ly * ly
          const a = (1 - smoothstep(-0.03, 0.03, f)) * 0.95
          if (a > best) {
            hueRgb(e.P[3] + (r0 - 0.5) * 30, col)
            br = mix(col[0], 1, 0.15)
            bg = mix(col[1], 1, 0.15)
            bb = mix(col[2], 1, 0.15)
            best = a
          }
        }
      o[0] = mix(o[0], br, best)
      o[1] = mix(o[1], bg, best)
      o[2] = mix(o[2], bb, best)
      o[3] = Math.max(o[3], best)
    }
  },
  // Sparkles: four-point stars that twinkle in place. P0 density, P1 twinkle rate (Hz), P2 size, P3 hue (0 = white-gold).
  sparkles: {
    glsl: `vec4 c = S(uv); vec3 add = vec3(0.0);
      float n = mix(4.0, 12.0, P0);
      vec2 q = vec2(uv.x * AR, uv.y) * n;
      vec2 base = floor(q);
      for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
        vec2 cid = base + vec2(float(i), float(j));
        vec2 h = vec2(fmod(cid.x, 4096.0), fmod(cid.y, 4096.0));
        float r0 = hash3(h.x, h.y, 131.0);
        if (r0 > 0.3 + 0.6 * P0) continue;
        vec2 pc = cid + vec2(0.2 + 0.6 * hash3(h.x, h.y, 137.0), 0.2 + 0.6 * hash3(h.x, h.y, 139.0));
        float tw = max(0.0, sin(2.0 * PI * T * P1 * (0.6 + 0.8 * r0) + r0 * 50.0));
        tw = 0.25 + 0.75 * tw * tw * tw * tw;
        vec2 d = abs(q - pc) / max(P2 * n, 1e-4);
        float star = exp(-d.x * 1.5) * exp(-d.y * 25.0) + exp(-d.y * 1.5) * exp(-d.x * 25.0) + exp(-dot(d, d) * 10.0);
        vec3 col = P3 > 0.5 ? mix(hueRgb(P3), vec3(1.0), 0.4) : vec3(1.0, 0.95, 0.75);
        add += col * star * tw;
      }
      add = clamp(add, 0.0, 1.0);
      return vec4(c.rgb + (1.0 - c.rgb) * add, max(c.a, max(add.r, max(add.g, add.b))));`,
    cpu: (e, x, y, o) => {
      const [u, v] = center(e, x, y)
      e.S(u, v, o)
      let ar = 0
      let ag = 0
      let ab = 0
      const n = mix(4, 12, e.P[0])
      const qx = u * e.ar * n
      const qy = v * n
      const bx = Math.floor(qx)
      const by = Math.floor(qy)
      const col = new Float32Array(3)
      if (e.P[3] > 0.5) {
        hueRgb(e.P[3], col)
        for (let i = 0; i < 3; i++) col[i] = mix(col[i], 1, 0.4)
      } else {
        col[0] = 1
        col[1] = 0.95
        col[2] = 0.75
      }
      const sc = Math.max(e.P[2] * n, 1e-4)
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          const cx = bx + i
          const cy = by + j
          const hx = fmod(cx, 4096)
          const hy = fmod(cy, 4096)
          const r0 = hash3(hx, hy, 131)
          if (r0 > 0.3 + 0.6 * e.P[0]) continue
          const px = cx + 0.2 + 0.6 * hash3(hx, hy, 137)
          const py = cy + 0.2 + 0.6 * hash3(hx, hy, 139)
          let tw = Math.max(0, Math.sin(2 * Math.PI * e.t * e.P[1] * (0.6 + 0.8 * r0) + r0 * 50))
          tw = 0.25 + 0.75 * tw * tw * tw * tw
          const dx = Math.abs(qx - px) / sc
          const dy = Math.abs(qy - py) / sc
          const star = Math.exp(-dx * 1.5) * Math.exp(-dy * 25) + Math.exp(-dy * 1.5) * Math.exp(-dx * 25) + Math.exp(-(dx * dx + dy * dy) * 10)
          ar += col[0] * star * tw
          ag += col[1] * star * tw
          ab += col[2] * star * tw
        }
      ar = clamp01(ar)
      ag = clamp01(ag)
      ab = clamp01(ab)
      o[0] += (1 - o[0]) * ar
      o[1] += (1 - o[1]) * ag
      o[2] += (1 - o[2]) * ab
      o[3] = Math.max(o[3], ar, ag, ab)
    }
  }
}

// ---------------------------------------------------------------------------
// Batch 3C: cutout stroke styles (MK-015) and stylize (FX-016)
// ---------------------------------------------------------------------------

/** Sobel gradient magnitude of luma with a step of `k` px (both sides share it). */
const SOBEL_GLSL = `float sobel(vec2 uv, vec2 tx) {
  float tl = luma(S(uv + vec2(-tx.x, -tx.y)).rgb), tc = luma(S(uv + vec2(0.0, -tx.y)).rgb), tr = luma(S(uv + vec2(tx.x, -tx.y)).rgb);
  float ml = luma(S(uv + vec2(-tx.x, 0.0)).rgb), mr = luma(S(uv + vec2(tx.x, 0.0)).rgb);
  float bl = luma(S(uv + vec2(-tx.x, tx.y)).rgb), bc = luma(S(uv + vec2(0.0, tx.y)).rgb), br = luma(S(uv + vec2(tx.x, tx.y)).rgb);
  float gx = -tl - 2.0 * ml - bl + tr + 2.0 * mr + br;
  float gy = -tl - 2.0 * tc - tr + bl + 2.0 * bc + br;
  return length(vec2(gx, gy));
}`
function sobelCpu(e: KernelEnv, u: number, v: number, tx: number, ty: number, s: Float32Array): number {
  const L = (dx: number, dy: number) => {
    e.S(u + dx, v + dy, s)
    return luma(s[0], s[1], s[2])
  }
  const tl = L(-tx, -ty)
  const tc = L(0, -ty)
  const tr = L(tx, -ty)
  const ml = L(-tx, 0)
  const mr = L(tx, 0)
  const bl = L(-tx, ty)
  const bc = L(0, ty)
  const br = L(tx, ty)
  const gx = -tl - 2 * ml - bl + tr + 2 * mr + br
  const gy = -tl - 2 * tc - tr + bl + 2 * bc + br
  return Math.hypot(gx, gy)
}

/** Kernels that need helper functions above `vec4 fx(vec2 uv)` (see effectChain.ts KERNEL_PRELUDE). */
export const KERNEL_PRELUDE: Partial<Record<EffectType, string>> = {
  sketch: SOBEL_GLSL,
  cartoon: SOBEL_GLSL
}

Object.assign(KERNELS, {
  // Offset copy of the silhouette, drawn only where the layer is transparent.
  'body-offset': {
    glsl: `vec4 c = S(uv); float an = radians(P2); vec2 off = vec2(cos(an) / AR, sin(an)) * P1;
      vec2 q = uv - off;
      float inside = step(0.0, q.x) * step(q.x, 1.0) * step(0.0, q.y) * step(q.y, 1.0);
      float oa = S(q).a * inside * P3 * (1.0 - c.a);
      vec3 col = hueRgb(P0);
      float al = c.a + oa;
      return vec4(al > 0.0 ? (c.rgb * c.a + col * oa) / al : c.rgb, al);`,
    cpu: (e: KernelEnv, x: number, y: number, o: Float32Array, tmp: Float32Array[]) => {
      const [u, v] = center(e, x, y)
      const an = (e.P[2] * Math.PI) / 180
      const qx = u - (Math.cos(an) / e.ar) * e.P[1]
      const qy = v - Math.sin(an) * e.P[1]
      const inside = qx >= 0 && qx <= 1 && qy >= 0 && qy <= 1 ? 1 : 0
      e.S(qx, qy, tmp[0])
      const sa = tmp[0][3] * inside * e.P[3]
      const col = hueRgb(e.P[0], tmp[1])
      e.S(u, v, o)
      overOutline(o, [col[0], col[1], col[2]], sa)
    }
  },
  // Outline (dilated alpha, like Body Outline) cut into dashes by angle around the layer centre.
  'body-dashed': {
    glsl: `vec4 c = S(uv); vec2 r = vec2(P1 / AR, P1); float m = 0.0;
      for (int i = 0; i < 16; i++) {
        float a = float(i) * PI / 8.0; vec2 d = vec2(cos(a), sin(a));
        m = max(m, S(uv + d * r).a); m = max(m, S(uv + d * r * 0.5).a);
      }
      float ang = atan(uv.y - 0.5, (uv.x - 0.5) * AR) / (2.0 * PI) + 0.5;
      float dash = step(P3, fract(ang * floor(P2 + 0.5)));
      vec3 col = hueRgb(P0);
      float oa = m * dash * (1.0 - c.a);
      float al = c.a + oa;
      return vec4(al > 0.0 ? (c.rgb * c.a + col * oa) / al : c.rgb, al);`,
    cpu: (e: KernelEnv, x: number, y: number, o: Float32Array, tmp: Float32Array[]) => {
      const [u, v] = center(e, x, y)
      const rx = e.P[1] / e.ar
      const ry = e.P[1]
      let m = 0
      for (let i = 0; i < 16; i++) {
        const a = (i * Math.PI) / 8
        const dx = Math.cos(a)
        const dy = Math.sin(a)
        e.S(u + dx * rx, v + dy * ry, tmp[0])
        m = Math.max(m, tmp[0][3])
        e.S(u + dx * rx * 0.5, v + dy * ry * 0.5, tmp[0])
        m = Math.max(m, tmp[0][3])
      }
      const ang = Math.atan2(v - 0.5, (u - 0.5) * e.ar) / (2 * Math.PI) + 0.5
      const f = ang * Math.floor(e.P[2] + 0.5)
      const dash = f - Math.floor(f) >= e.P[3] ? 1 : 0
      const col = hueRgb(e.P[0], tmp[1])
      e.S(u, v, o)
      overOutline(o, [col[0], col[1], col[2]], m * dash)
    }
  },
  // Pencil sketch: dark lines where luma changes, on paper lightly shaded by the picture's tone.
  sketch: {
    glsl: `vec2 tx = max(1.0, SZ.y / 720.0) / SZ; vec4 c = S(uv);
      float e = clamp(sobel(uv, tx) * P0, 0.0, 1.0);
      float paper = mix(1.0, 0.55 + 0.45 * luma(c.rgb), P1);
      float v = paper * (1.0 - e);
      return vec4(mix(c.rgb, vec3(v), P2), c.a);`,
    cpu: (e: KernelEnv, x: number, y: number, o: Float32Array, tmp: Float32Array[]) => {
      const [u, v] = center(e, x, y)
      const k = Math.max(1, e.h / 720)
      const g = clamp01(sobelCpu(e, u, v, k / e.w, k / e.h, tmp[0]) * e.P[0])
      e.S(u, v, o)
      const paper = mix(1, 0.55 + 0.45 * luma(o[0], o[1], o[2]), e.P[1])
      const val = paper * (1 - g)
      for (let i = 0; i < 3; i++) o[i] = mix(o[i], val, e.P[2])
    }
  },
  // Cartoon: posterized colour with ink lines where the Sobel gradient passes the edge threshold.
  cartoon: {
    glsl: `vec2 tx = max(1.0, SZ.y / 720.0) / SZ; vec4 c = S(uv);
      float L = max(2.0, floor(P1 + 0.5)) - 1.0;
      vec3 flat_ = floor(c.rgb * L + 0.5) / L;
      float t = 1.0 - P0;
      float ink = smoothstep(t * 0.9, t * 0.9 + 0.08, sobel(uv, tx) * 0.5);
      return vec4(mix(c.rgb, flat_ * (1.0 - ink), P2), c.a);`,
    cpu: (e: KernelEnv, x: number, y: number, o: Float32Array, tmp: Float32Array[]) => {
      const [u, v] = center(e, x, y)
      const k = Math.max(1, e.h / 720)
      const sb = sobelCpu(e, u, v, k / e.w, k / e.h, tmp[0])
      e.S(u, v, o)
      const L = Math.max(2, Math.floor(e.P[1] + 0.5)) - 1
      const t = 1 - e.P[0]
      const ink = smoothstep(t * 0.9, t * 0.9 + 0.08, sb * 0.5)
      for (let i = 0; i < 3; i++) o[i] = mix(o[i], (Math.floor(o[i] * L + 0.5) / L) * (1 - ink), e.P[2])
    }
  },
  // Oil paint: Kuwahara filter (mean of the least-varied of four 3×3-sample quadrants).
  'oil-paint': {
    glsl: `vec4 c = S(uv); vec2 r = vec2(P0 / AR, P0) * 0.5;
      vec3 best = c.rgb; float bv = 1e9;
      for (int q = 0; q < 4; q++) {
        vec2 sg = vec2(q == 0 || q == 2 ? -1.0 : 1.0, q < 2 ? -1.0 : 1.0);
        vec3 m = vec3(0.0); vec3 m2 = vec3(0.0);
        for (int j = 0; j < 3; j++) for (int i = 0; i < 3; i++) {
          vec3 s = S(uv + sg * vec2(float(i), float(j)) * r).rgb;
          m += s; m2 += s * s;
        }
        m /= 9.0; m2 /= 9.0;
        vec3 va = m2 - m * m;
        float vv = va.r + va.g + va.b;
        if (vv < bv) { bv = vv; best = m; }
      }
      return vec4(mix(c.rgb, best, P1), c.a);`,
    cpu: (e: KernelEnv, x: number, y: number, o: Float32Array, tmp: Float32Array[]) => {
      const [u, v] = center(e, x, y)
      const rx = (e.P[0] / e.ar) * 0.5
      const ry = e.P[0] * 0.5
      const s = tmp[0]
      let bv = 1e9
      let b0 = 0
      let b1 = 0
      let b2 = 0
      for (let q = 0; q < 4; q++) {
        const sx = q === 0 || q === 2 ? -1 : 1
        const sy = q < 2 ? -1 : 1
        let m0 = 0
        let m1 = 0
        let m2 = 0
        let s0 = 0
        let s1 = 0
        let s2 = 0
        for (let j = 0; j < 3; j++)
          for (let i = 0; i < 3; i++) {
            e.S(u + sx * i * rx, v + sy * j * ry, s)
            m0 += s[0]
            m1 += s[1]
            m2 += s[2]
            s0 += s[0] * s[0]
            s1 += s[1] * s[1]
            s2 += s[2] * s[2]
          }
        m0 /= 9
        m1 /= 9
        m2 /= 9
        const vv = s0 / 9 - m0 * m0 + (s1 / 9 - m1 * m1) + (s2 / 9 - m2 * m2)
        if (vv < bv) {
          bv = vv
          b0 = m0
          b1 = m1
          b2 = m2
        }
      }
      e.S(u, v, o)
      o[0] = mix(o[0], b0, e.P[1])
      o[1] = mix(o[1], b1, e.P[1])
      o[2] = mix(o[2], b2, e.P[1])
    }
  }
} satisfies Partial<Record<EffectType, Kernel>>)
