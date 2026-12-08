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
  glow: {
    glsl: `vec4 c = S(uv); vec3 acc = vec3(0.0);
      float th = min(P0, 0.99);
      vec2 rr = vec2(P2 / AR, P2);
      for (int i = 0; i < 12; i++) {
        float a = float(i) * PI / 6.0;
        float rad = (i < 6) ? 1.0 : 0.5;
        float a2 = (i < 6) ? a : a + PI / 12.0;
        vec3 s = S(uv + vec2(cos(a2), sin(a2)) * rr * rad).rgb;
        acc += max(s - th, 0.0) / (1.0 - th);
      }
      acc += max(c.rgb - th, 0.0) / (1.0 - th);
      acc /= 13.0;
      return vec4(clamp(c.rgb + acc * P1, 0.0, 1.0), c.a);`,
    cpu: (e, x, y, o, tmp) => {
      const [u, v] = center(e, x, y)
      e.S(u, v, o)
      const th = Math.min(e.P[0], 0.99)
      const rx = e.P[2] / e.ar
      const ry = e.P[2]
      let ar = 0
      let ag = 0
      let ab = 0
      const s = tmp[0]
      for (let i = 0; i < 12; i++) {
        const a = (i * Math.PI) / 6
        const rad = i < 6 ? 1 : 0.5
        const a2 = i < 6 ? a : a + Math.PI / 12
        e.S(u + Math.cos(a2) * rx * rad, v + Math.sin(a2) * ry * rad, s)
        ar += Math.max(s[0] - th, 0) / (1 - th)
        ag += Math.max(s[1] - th, 0) / (1 - th)
        ab += Math.max(s[2] - th, 0) / (1 - th)
      }
      ar = (ar + Math.max(o[0] - th, 0) / (1 - th)) / 13
      ag = (ag + Math.max(o[1] - th, 0) / (1 - th)) / 13
      ab = (ab + Math.max(o[2] - th, 0) / (1 - th)) / 13
      o[0] = clamp01(o[0] + ar * e.P[1])
      o[1] = clamp01(o[1] + ag * e.P[1])
      o[2] = clamp01(o[2] + ab * e.P[1])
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
  'zoom-blur': {
    glsl: `vec4 acc = vec4(0.0);
      for (int i = 0; i < 12; i++) { float s = 1.0 - P0 * float(i) / 11.0; acc += S((uv - 0.5) * s + 0.5); }
      return acc / 12.0;`,
    cpu: (e, x, y, o, tmp) => {
      const [u, v] = center(e, x, y)
      o.fill(0)
      for (let i = 0; i < 12; i++) {
        const s = 1 - (e.P[0] * i) / 11
        e.S((u - 0.5) * s + 0.5, (v - 0.5) * s + 0.5, tmp[0])
        for (let c = 0; c < 4; c++) o[c] += tmp[0][c] / 12
      }
    }
  },
  'motion-blur': {
    glsl: `float a = radians(P1); vec2 d = vec2(cos(a), sin(a) * AR) * P0; vec4 acc = vec4(0.0);
      for (int i = 0; i < 12; i++) acc += S(uv + d * (float(i) / 11.0 - 0.5));
      return acc / 12.0;`,
    cpu: (e, x, y, o, tmp) => {
      const [u, v] = center(e, x, y)
      const a = (e.P[1] * Math.PI) / 180
      const dx = Math.cos(a) * e.P[0]
      const dy = Math.sin(a) * e.ar * e.P[0]
      o.fill(0)
      for (let i = 0; i < 12; i++) {
        const k = i / 11 - 0.5
        e.S(u + dx * k, v + dy * k, tmp[0])
        for (let c = 0; c < 4; c++) o[c] += tmp[0][c] / 12
      }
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
  }
}
