/**
 * Shader transitions: two-input pixel kernels that see BOTH clips at once
 * (film burn, light leak, ink, ripple, morph, ...), unlike the style-based
 * transitions in `transitions.ts` that move or mask each clip on its own.
 *
 * The compositor draws the outgoing clip ("A") and the incoming clip ("B")
 * into two canvas-sized buffers, then blends them with one of these kernels:
 *  - `glsl`: body of `vec4 tr(vec2 uv)` for the WebGL2 blender
 *    (renderer/.../render/transitionBlender.ts wraps it with the header below),
 *  - `cpu`: the same math in TypeScript, used without WebGL (and by the unit
 *    tests and the Transitions tab thumbnails).
 * Keep the two in lockstep: the e2e suite renders every transition through
 * both paths and compares the pixels.
 *
 * Conventions (both sides):
 *  - `uv` is 0..1 over the CANVAS, origin top-left, pixel centers.
 *  - Colors are PREMULTIPLIED RGBA 0..1 (so clips with transparent edges mix
 *    without dark fringes); the output is clamped and kept premultiplied.
 *  - `A(uv)` / `B(uv)` sample the outgoing / incoming picture bilinearly with
 *    clamp-to-edge. `PR` = progress 0..1, `AR` = width / height, `ENV` =
 *    max(sin(PI * PR), 0) (0 at both ends, 1 in the middle).
 *  - Every kernel returns exactly A at PR = 0 and B at PR = 1.
 *  - Spatial constants are fractions of the canvas, never pixels, so preview
 *    (screen resolution) and export (full resolution) look the same.
 */
import { hash3, luma, smoothstep } from './kernels'

export type ShaderTransitionType =
  | 'film-burn'
  | 'light-leak'
  | 'light-flash'
  | 'ink'
  | 'burn-away'
  | 'luma-fade'
  | 'wind'
  | 'liquid'
  | 'ripple'
  | 'swirl'
  | 'morph'
  | 'zoom-punch'
  | 'chromatic-split'
  | 'block-glitch'
  | 'mosaic'

export const SHADER_TRANSITION_TYPES: ShaderTransitionType[] = [
  'film-burn',
  'light-leak',
  'light-flash',
  'ink',
  'burn-away',
  'luma-fade',
  'wind',
  'liquid',
  'ripple',
  'swirl',
  'morph',
  'zoom-punch',
  'chromatic-split',
  'block-glitch',
  'mosaic'
]

const SHADER_SET = new Set<string>(SHADER_TRANSITION_TYPES)
export function isShaderTransition(type: string): type is ShaderTransitionType {
  return SHADER_SET.has(type)
}

export interface TransitionEnv {
  w: number
  h: number
  /** w / h */
  ar: number
  /** Progress 0..1 (rounded to float32 like the GPU uniform). */
  p: number
  /** max(sin(PI p), 0) */
  env: number
  A(u: number, v: number, o: Float32Array): void
  B(u: number, v: number, o: Float32Array): void
}

export interface TransitionKernel {
  glsl: string
  /** Output premultiplied RGBA for canvas uv (pixel center) into `o`. `t` = 6 scratch vec4s. */
  cpu(e: TransitionEnv, u: number, v: number, o: Float32Array, t: Float32Array[]): void
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

export const TRANSITION_GLSL_HEADER = `#version 300 es
precision highp float;
precision highp int;
in vec2 v_uv;
out vec4 outColor;
uniform sampler2D u_a;
uniform sampler2D u_b;
uniform vec2 u_size;
uniform float u_p;
#define PR u_p
#define AR (u_size.x / u_size.y)
#define PI 3.14159265358979
#define ENV max(sin(PI * u_p), 0.0)
vec4 A(vec2 uv) { return texture(u_a, clamp(uv, 0.0, 1.0)); }
vec4 B(vec2 uv) { return texture(u_b, clamp(uv, 0.0, 1.0)); }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
uint pcg(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
float hash3(float x, float y, float z) {
  return float(pcg(uint(x) + pcg(uint(y) + pcg(uint(z))))) / 4294967295.0;
}
float vnoise(vec2 q) {
  vec2 i = floor(q);
  vec2 f = q - i;
  vec2 s = f * f * (3.0 - 2.0 * f);
  float a = hash3(i.x, i.y, 7.0);
  float b = hash3(i.x + 1.0, i.y, 7.0);
  float c = hash3(i.x, i.y + 1.0, 7.0);
  float d = hash3(i.x + 1.0, i.y + 1.0, 7.0);
  return mix(mix(a, b, s.x), mix(c, d, s.x), s.y);
}
float fbm(vec2 q) {
  float r = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    r += a * vnoise(q);
    q = q * 2.03 + vec2(17.0, 31.0);
    a *= 0.5;
  }
  return r / 0.9375;
}
vec4 tr(vec2 uv);
void main() {
  vec4 c = clamp(tr(v_uv), 0.0, 1.0);
  outColor = vec4(min(c.rgb, vec3(c.a)), c.a);
}
`

const mix = (a: number, b: number, t: number) => a + (b - a) * t
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
/** GLSL step(edge, x). */
const step = (edge: number, x: number) => (x < edge ? 0 : 1)

/** Value noise (mirrors `vnoise` in the GLSL header). Coordinates must stay positive. */
export function vnoise(x: number, y: number): number {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = x - ix
  const fy = y - iy
  const sx = fx * fx * (3 - 2 * fx)
  const sy = fy * fy * (3 - 2 * fy)
  const a = hash3(ix, iy, 7)
  const b = hash3(ix + 1, iy, 7)
  const c = hash3(ix, iy + 1, 7)
  const d = hash3(ix + 1, iy + 1, 7)
  return mix(mix(a, b, sx), mix(c, d, sx), sy)
}

export function fbm(x: number, y: number): number {
  let r = 0
  let a = 0.5
  for (let i = 0; i < 4; i++) {
    r += a * vnoise(x, y)
    x = x * 2.03 + 17
    y = y * 2.03 + 31
    a *= 0.5
  }
  return r / 0.9375
}

/** o = mix(a, b, t) for vec4s. */
function mix4(o: Float32Array, a: Float32Array, b: Float32Array, t: number) {
  o[0] = a[0] + (b[0] - a[0]) * t
  o[1] = a[1] + (b[1] - a[1]) * t
  o[2] = a[2] + (b[2] - a[2]) * t
  o[3] = a[3] + (b[3] - a[3]) * t
}

/** o = mix(A(u, v), B(u, v), m). */
function sampleMix(e: TransitionEnv, u: number, v: number, m: number, o: Float32Array, ta: Float32Array, tb: Float32Array) {
  e.A(u, v, ta)
  e.B(u, v, tb)
  mix4(o, ta, tb, m)
}

/** Premultiplied screen of a light color over `o` (c + (a - c) * light). */
function screen(o: Float32Array, r: number, g: number, b: number) {
  o[0] += (o[3] - o[0]) * r
  o[1] += (o[3] - o[1]) * g
  o[2] += (o[3] - o[2]) * b
}

// ---------------------------------------------------------------------------
// Kernels
// ---------------------------------------------------------------------------

export const TRANSITION_KERNELS: Record<ShaderTransitionType, TransitionKernel> = {
  // Warm, drifting film-burn blotches flare up over a quick crossfade.
  'film-burn': {
    glsl: `float e = ENV;
      float n = fbm(vec2(uv.x * AR, uv.y) * 2.5 + vec2(64.0 + 2.0 * PR, 64.0));
      float heat = clamp((n - 0.8 + 0.6 * e) * 2.5, 0.0, 1.0) * e;
      vec4 c = mix(A(uv), B(uv), smoothstep(0.35, 0.65, PR));
      vec3 burn = mix(vec3(0.95, 0.25, 0.02), vec3(1.0, 0.85, 0.45), heat) * heat;
      c.rgb = c.rgb + (c.a - c.rgb) * burn;
      c.rgb = mix(c.rgb, vec3(1.0, 0.95, 0.85) * c.a, 0.6 * heat * heat * e);
      return c;`,
    cpu: (e, u, v, o, t) => {
      const n = fbm(u * e.ar * 2.5 + 64 + 2 * e.p, v * 2.5 + 64)
      const heat = clamp01((n - 0.8 + 0.6 * e.env) * 2.5) * e.env
      sampleMix(e, u, v, smoothstep(0.35, 0.65, e.p), o, t[0], t[1])
      screen(o, mix(0.95, 1, heat) * heat, mix(0.25, 0.85, heat) * heat, mix(0.02, 0.45, heat) * heat)
      const k = 0.6 * heat * heat * e.env
      o[0] = mix(o[0], o[3], k)
      o[1] = mix(o[1], 0.95 * o[3], k)
      o[2] = mix(o[2], 0.85 * o[3], k)
    }
  },

  // Two soft orange light blobs sweep across the frame while it crossfades.
  'light-leak': {
    glsl: `float e = ENV;
      vec2 q = vec2(uv.x * AR, uv.y);
      float cx = mix(-0.4, AR + 0.4, PR);
      vec2 d1 = (q - vec2(cx, 0.3)) * vec2(0.55, 1.0);
      vec2 d2 = (q - vec2(cx - 0.5, 0.8)) * vec2(0.7, 1.0);
      float g1 = exp(-dot(d1, d1) * 5.0);
      float g2 = exp(-dot(d2, d2) * 7.0);
      float leak = (g1 + 0.7 * g2) * e;
      vec3 col = clamp(mix(vec3(1.0, 0.35, 0.08), vec3(1.0, 0.8, 0.45), g1) * leak * 1.3 + vec3(0.2, 0.08, 0.0) * e, 0.0, 1.0);
      vec4 c = mix(A(uv), B(uv), smoothstep(0.3, 0.7, PR));
      c.rgb = c.rgb + (c.a - c.rgb) * col;
      return c;`,
    cpu: (e, u, v, o, t) => {
      const qx = u * e.ar
      const cx = mix(-0.4, e.ar + 0.4, e.p)
      const d1x = (qx - cx) * 0.55
      const d1y = v - 0.3
      const d2x = (qx - (cx - 0.5)) * 0.7
      const d2y = v - 0.8
      const g1 = Math.exp(-(d1x * d1x + d1y * d1y) * 5)
      const g2 = Math.exp(-(d2x * d2x + d2y * d2y) * 7)
      const leak = (g1 + 0.7 * g2) * e.env
      sampleMix(e, u, v, smoothstep(0.3, 0.7, e.p), o, t[0], t[1])
      screen(
        o,
        clamp01(mix(1, 1, g1) * leak * 1.3 + 0.2 * e.env),
        clamp01(mix(0.35, 0.8, g1) * leak * 1.3 + 0.08 * e.env),
        clamp01(mix(0.08, 0.45, g1) * leak * 1.3)
      )
    }
  },

  // Over-exposure: the picture blooms to white at the cut and settles back.
  'light-flash': {
    glsl: `float e = pow(ENV, 1.5);
      float m = smoothstep(0.45, 0.55, PR);
      vec4 c = mix(A(uv), B(uv), m);
      vec4 bl = vec4(0.0);
      float rad = 0.04 * e;
      for (int i = 0; i < 8; i++) {
        float ang = float(i) * PI / 4.0;
        vec2 o = vec2(cos(ang) / AR, sin(ang)) * rad;
        bl += mix(A(uv + o), B(uv + o), m);
      }
      bl /= 8.0;
      c.rgb = c.rgb * (1.0 + 1.6 * e) + bl.rgb * 0.8 * e + vec3(0.9, 0.92, 1.0) * c.a * e * e * 0.35;
      return c;`,
    cpu: (e, u, v, o, t) => {
      const k = Math.pow(e.env, 1.5)
      const m = smoothstep(0.45, 0.55, e.p)
      sampleMix(e, u, v, m, o, t[0], t[1])
      const bl = t[2]
      bl[0] = bl[1] = bl[2] = 0
      const rad = 0.04 * k
      for (let i = 0; i < 8; i++) {
        const ang = (i * Math.PI) / 4
        sampleMix(e, u + (Math.cos(ang) / e.ar) * rad, v + Math.sin(ang) * rad, m, t[3], t[0], t[1])
        bl[0] += t[3][0]
        bl[1] += t[3][1]
        bl[2] += t[3][2]
      }
      const w = k * k * 0.35 * o[3]
      o[0] = o[0] * (1 + 1.6 * k) + (bl[0] / 8) * 0.8 * k + 0.9 * w
      o[1] = o[1] * (1 + 1.6 * k) + (bl[1] / 8) * 0.8 * k + 0.92 * w
      o[2] = o[2] * (1 + 1.6 * k) + (bl[2] / 8) * 0.8 * k + w
    }
  },

  // An ink blot spreads from the center with a dark, ragged edge.
  ink: {
    glsl: `vec2 q = vec2((uv.x - 0.5) * AR, uv.y - 0.5);
      float r = length(q) / (0.5 * length(vec2(AR, 1.0)));
      float n = fbm(q * 4.0 + 64.0);
      float f = r * 0.7 + n * 0.45;
      float t = PR * 1.3 - 0.08;
      float m = 1.0 - smoothstep(t - 0.03, t + 0.03, f);
      float rim = clamp(1.0 - abs(f - t) / 0.07, 0.0, 1.0) * ENV;
      vec4 c = mix(A(uv), B(uv), m);
      c.rgb *= 1.0 - 0.85 * rim;
      return c;`,
    cpu: (e, u, v, o, t) => {
      const qx = (u - 0.5) * e.ar
      const qy = v - 0.5
      const r = Math.hypot(qx, qy) / (0.5 * Math.hypot(e.ar, 1))
      const n = fbm(qx * 4 + 64, qy * 4 + 64)
      const f = r * 0.7 + n * 0.45
      const th = e.p * 1.3 - 0.08
      const m = 1 - smoothstep(th - 0.03, th + 0.03, f)
      const rim = clamp01(1 - Math.abs(f - th) / 0.07) * e.env
      sampleMix(e, u, v, m, o, t[0], t[1])
      const k = 1 - 0.85 * rim
      o[0] *= k
      o[1] *= k
      o[2] *= k
    }
  },

  // The outgoing clip burns away from the bottom up with a glowing ember edge.
  'burn-away': {
    glsl: `float n = fbm(vec2(uv.x * AR, uv.y) * 3.0 + 64.0);
      float f = n * 0.8 + (1.0 - uv.y) * 0.25;
      float t = PR * 1.3 - 0.15;
      float m = 1.0 - smoothstep(t - 0.01, t + 0.01, f);
      float d = f - t;
      float g = step(0.0, d) * clamp(1.0 - d / 0.06, 0.0, 1.0);
      float ch = step(0.0, d) * clamp(1.0 - d / 0.12, 0.0, 1.0);
      vec4 c = mix(A(uv), B(uv), m);
      c.rgb *= 1.0 - 0.7 * ch * (1.0 - m);
      c.rgb = c.rgb + (c.a - c.rgb) * vec3(1.0, 0.55, 0.1) * g * g;
      return c;`,
    cpu: (e, u, v, o, t) => {
      const n = fbm(u * e.ar * 3 + 64, v * 3 + 64)
      const f = n * 0.8 + (1 - v) * 0.25
      const th = e.p * 1.3 - 0.15
      const m = 1 - smoothstep(th - 0.01, th + 0.01, f)
      const d = f - th
      const g = step(0, d) * clamp01(1 - d / 0.06)
      const ch = step(0, d) * clamp01(1 - d / 0.12)
      sampleMix(e, u, v, m, o, t[0], t[1])
      const k = 1 - 0.7 * ch * (1 - m)
      o[0] *= k
      o[1] *= k
      o[2] *= k
      screen(o, g * g, 0.55 * g * g, 0.1 * g * g)
    }
  },

  // Dark areas of the outgoing clip give way first, highlights last.
  'luma-fade': {
    glsl: `vec4 a = A(uv);
      float l = luma(a.rgb);
      float t = PR * 1.2 - 0.1;
      float m = smoothstep(l - 0.1, l + 0.1, t);
      return mix(a, B(uv), m);`,
    cpu: (e, u, v, o, t) => {
      e.A(u, v, t[0])
      const l = luma(t[0][0], t[0][1], t[0][2])
      const th = e.p * 1.2 - 0.1
      e.B(u, v, t[1])
      mix4(o, t[0], t[1], smoothstep(l - 0.1, l + 0.1, th))
    }
  },

  // Streaky horizontal wipe, as if the new clip blows in from the left.
  wind: {
    glsl: `float r = hash3(floor(uv.y * 180.0), 5.0, 9.0);
      float sz = 0.2;
      float m = 1.0 - smoothstep(-sz, 0.0, uv.x * (1.0 - sz) + sz * r - PR * (1.0 + sz));
      return mix(A(uv), B(uv), m);`,
    cpu: (e, u, v, o, t) => {
      const r = hash3(Math.floor(v * 180), 5, 9)
      const sz = 0.2
      const m = 1 - smoothstep(-sz, 0, u * (1 - sz) + sz * r - e.p * (1 + sz))
      sampleMix(e, u, v, m, o, t[0], t[1])
    }
  },

  // Both clips melt into flowing liquid and pour into each other.
  liquid: {
    glsl: `float e = ENV;
      vec2 q = vec2(uv.x * AR, uv.y) * 3.0;
      vec2 off = vec2(fbm(q + vec2(64.0, 64.0 + PR * 2.0)) - 0.5, fbm(q + vec2(80.0 + PR * 2.0, 70.0)) - 0.5) * 0.3 * e;
      float m = clamp((PR - 0.5) * 3.5 + 0.5 + (fbm(q * 1.7 + 90.0) - 0.5) * 1.5, 0.0, 1.0);
      m = m * m * (3.0 - 2.0 * m);
      return mix(A(uv + off), B(uv - off), m);`,
    cpu: (e, u, v, o, t) => {
      const qx = u * e.ar * 3
      const qy = v * 3
      const ox = (fbm(qx + 64, qy + 64 + e.p * 2) - 0.5) * 0.3 * e.env
      const oy = (fbm(qx + 80 + e.p * 2, qy + 70) - 0.5) * 0.3 * e.env
      let m = clamp01((e.p - 0.5) * 3.5 + 0.5 + (fbm(qx * 1.7 + 90, qy * 1.7 + 90) - 0.5) * 1.5)
      m = m * m * (3 - 2 * m)
      e.A(u + ox, v + oy, t[0])
      e.B(u - ox, v - oy, t[1])
      mix4(o, t[0], t[1], m)
    }
  },

  // Concentric water ripples run through the picture during the crossfade.
  ripple: {
    glsl: `float e = ENV;
      vec2 d = vec2((uv.x - 0.5) * AR, uv.y - 0.5);
      float r = length(d);
      float w = sin(r * 50.0 - PR * 30.0) * 0.025 * e;
      vec2 o = d / max(r, 1e-4) * w;
      o.x /= AR;
      return mix(A(uv + o), B(uv + o), smoothstep(0.3, 0.7, PR));`,
    cpu: (e, u, v, o, t) => {
      const dx = (u - 0.5) * e.ar
      const dy = v - 0.5
      const r = Math.hypot(dx, dy)
      const w = Math.sin(r * 50 - e.p * 30) * 0.025 * e.env
      const k = w / Math.max(r, 1e-4)
      sampleMix(e, u + (dx * k) / e.ar, v + dy * k, smoothstep(0.3, 0.7, e.p), o, t[0], t[1])
    }
  },

  // The picture twists into a whirlpool and untwists as the new clip.
  swirl: {
    glsl: `float e = ENV;
      vec2 d = vec2((uv.x - 0.5) * AR, uv.y - 0.5);
      float R = 0.5 * length(vec2(AR, 1.0));
      float k = clamp(1.0 - length(d) / R, 0.0, 1.0);
      float a = e * 5.0 * k * k;
      float cs = cos(a);
      float sn = sin(a);
      vec2 s = vec2(d.x * cs - d.y * sn, d.x * sn + d.y * cs);
      vec2 su = vec2(s.x / AR + 0.5, s.y + 0.5);
      return mix(A(su), B(su), smoothstep(0.35, 0.65, PR));`,
    cpu: (e, u, v, o, t) => {
      const dx = (u - 0.5) * e.ar
      const dy = v - 0.5
      const R = 0.5 * Math.hypot(e.ar, 1)
      const k = clamp01(1 - Math.hypot(dx, dy) / R)
      const a = e.env * 5 * k * k
      const cs = Math.cos(a)
      const sn = Math.sin(a)
      const sx = dx * cs - dy * sn
      const sy = dx * sn + dy * cs
      sampleMix(e, sx / e.ar + 0.5, sy + 0.5, smoothstep(0.35, 0.65, e.p), o, t[0], t[1])
    }
  },

  // Cross-warp: each clip's colors push its pixels toward the other clip's shapes.
  morph: {
    glsl: `vec4 a = A(uv);
      vec4 b = B(uv);
      vec2 oa = vec2(a.r + a.b, a.g + a.b) - 1.0;
      vec2 ob = vec2(b.r + b.b, b.g + b.b) - 1.0;
      vec2 oc = mix(oa, ob, 0.5) * 0.1;
      return mix(A(uv + oc * PR), B(uv - oc * (1.0 - PR)), PR);`,
    cpu: (e, u, v, o, t) => {
      const a = t[0]
      const b = t[1]
      e.A(u, v, a)
      e.B(u, v, b)
      const ocx = ((a[0] + a[2] - 1) * 0.5 + (b[0] + b[2] - 1) * 0.5) * 0.1
      const ocy = ((a[1] + a[2] - 1) * 0.5 + (b[1] + b[2] - 1) * 0.5) * 0.1
      e.A(u + ocx * e.p, v + ocy * e.p, t[2])
      e.B(u - ocx * (1 - e.p), v - ocy * (1 - e.p), t[3])
      mix4(o, t[2], t[3], e.p)
    }
  },

  // Punch in with a radial zoom blur, flash, and land on the new clip.
  'zoom-punch': {
    glsl: `float e = ENV;
      float za = 1.0 / (1.0 + 1.5 * PR * PR);
      float zb = 1.0 / (1.0 + 1.5 * (1.0 - PR) * (1.0 - PR));
      float k = 0.12 * e;
      vec2 d = uv - 0.5;
      vec4 sa = vec4(0.0);
      vec4 sb = vec4(0.0);
      for (int i = 0; i < 12; i++) {
        float f = 1.0 - k * float(i) / 11.0;
        sa += A(0.5 + d * za * f);
        sb += B(0.5 + d * zb * f);
      }
      vec4 c = mix(sa, sb, smoothstep(0.4, 0.6, PR)) / 12.0;
      c.rgb = c.rgb + (c.a - c.rgb) * pow(e, 10.0) * 0.5;
      return c;`,
    cpu: (e, u, v, o, t) => {
      const za = 1 / (1 + 1.5 * e.p * e.p)
      const zb = 1 / (1 + 1.5 * (1 - e.p) * (1 - e.p))
      const k = 0.12 * e.env
      const dx = u - 0.5
      const dy = v - 0.5
      const sa = t[2]
      const sb = t[3]
      sa.fill(0)
      sb.fill(0)
      for (let i = 0; i < 12; i++) {
        const f = 1 - (k * i) / 11
        e.A(0.5 + dx * za * f, 0.5 + dy * za * f, t[0])
        e.B(0.5 + dx * zb * f, 0.5 + dy * zb * f, t[1])
        for (let c = 0; c < 4; c++) {
          sa[c] += t[0][c]
          sb[c] += t[1][c]
        }
      }
      mix4(o, sa, sb, smoothstep(0.4, 0.6, e.p))
      for (let c = 0; c < 4; c++) o[c] /= 12
      const fl = Math.pow(e.env, 10) * 0.5
      screen(o, fl, fl, fl)
    }
  },

  // Red, green and blue pull apart from the center and snap back together.
  'chromatic-split': {
    glsl: `float e = ENV;
      vec2 d = uv - 0.5;
      float k = 0.08 * e;
      float m = smoothstep(0.35, 0.65, PR);
      vec4 cr = mix(A(uv + d * k), B(uv + d * k), m);
      vec4 cg = mix(A(uv), B(uv), m);
      vec4 cb = mix(A(uv - d * k), B(uv - d * k), m);
      return vec4(cr.r, cg.g, cb.b, cg.a);`,
    cpu: (e, u, v, o, t) => {
      const dx = u - 0.5
      const dy = v - 0.5
      const k = 0.08 * e.env
      const m = smoothstep(0.35, 0.65, e.p)
      sampleMix(e, u + dx * k, v + dy * k, m, t[2], t[0], t[1])
      const r = t[2][0]
      sampleMix(e, u - dx * k, v - dy * k, m, t[3], t[0], t[1])
      const b = t[3][2]
      sampleMix(e, u, v, m, o, t[0], t[1])
      o[0] = r
      o[2] = b
    }
  },

  // Digital glitch: blocks tear sideways, split RGB and flip to the new clip at random.
  'block-glitch': {
    glsl: `float e = ENV;
      float st = floor(PR * 14.0);
      vec2 blk = floor(uv * vec2(12.0, 18.0));
      float row = hash3(blk.y, st + 5.0, 3.0);
      float shift = (row - 0.5) * 0.25 * e * step(0.55, row);
      vec2 q = vec2(uv.x + shift, uv.y);
      float m = step(hash3(blk.x, blk.y, 99.0), PR);
      if (hash3(blk.x, blk.y, st + 1.0) < 0.15 * e) m = 1.0 - m;
      float rs = 0.015 * e;
      vec4 c = mix(A(q), B(q), m);
      vec4 cr = mix(A(q + vec2(rs, 0.0)), B(q + vec2(rs, 0.0)), m);
      vec4 cb = mix(A(q - vec2(rs, 0.0)), B(q - vec2(rs, 0.0)), m);
      return vec4(cr.r, c.g, cb.b, c.a);`,
    cpu: (e, u, v, o, t) => {
      const st = Math.floor(e.p * 14)
      const bx = Math.floor(u * 12)
      const by = Math.floor(v * 18)
      const row = hash3(by, st + 5, 3)
      const shift = (row - 0.5) * 0.25 * e.env * step(0.55, row)
      const qx = u + shift
      let m = step(hash3(bx, by, 99), e.p)
      if (hash3(bx, by, st + 1) < 0.15 * e.env) m = 1 - m
      const rs = 0.015 * e.env
      sampleMix(e, qx + rs, v, m, t[2], t[0], t[1])
      const r = t[2][0]
      sampleMix(e, qx - rs, v, m, t[3], t[0], t[1])
      const b = t[3][2]
      sampleMix(e, qx, v, m, o, t[0], t[1])
      o[0] = r
      o[2] = b
    }
  },

  // The picture breaks into tiles that flip to the new clip one by one.
  mosaic: {
    glsl: `float e = ENV;
      float n = floor(mix(60.0, 8.0, e));
      vec2 grid = vec2(floor(n * AR + 0.5), n);
      vec2 cell = floor(uv * grid);
      vec2 cu = (cell + 0.5) / grid;
      float m = step(hash3(cell.x, cell.y, 11.0), PR);
      vec4 pix = mix(A(cu), B(cu), m);
      vec4 sharp = mix(A(uv), B(uv), smoothstep(0.4, 0.6, PR));
      return mix(sharp, pix, smoothstep(0.0, 0.25, e));`,
    cpu: (e, u, v, o, t) => {
      const n = Math.floor(mix(60, 8, e.env))
      const gx = Math.floor(n * e.ar + 0.5)
      const cx = Math.floor(u * gx)
      const cy = Math.floor(v * n)
      const m = step(hash3(cx, cy, 11), e.p)
      sampleMix(e, (cx + 0.5) / gx, (cy + 0.5) / n, m, t[2], t[0], t[1])
      sampleMix(e, u, v, smoothstep(0.4, 0.6, e.p), t[3], t[0], t[1])
      mix4(o, t[3], t[2], smoothstep(0, 0.25, e.env))
    }
  }
}

/** Full fragment shader source for a transition. */
export function transitionShaderSource(type: ShaderTransitionType): string {
  return `${TRANSITION_GLSL_HEADER}\nvec4 tr(vec2 uv) {\n${TRANSITION_KERNELS[type].glsl}\n}\n`
}

/** Bilinear clamp-to-edge sampler over a float RGBA buffer (texel centers at i+0.5). */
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

/** Straight-alpha RGBA bytes → premultiplied floats (reusing `out` when it fits). */
export function premultiply(src: Uint8ClampedArray, out?: Float32Array): Float32Array {
  const f = out && out.length === src.length ? out : new Float32Array(src.length)
  for (let i = 0; i < src.length; i += 4) {
    const a = src[i + 3] / 255
    f[i] = (src[i] / 255) * a
    f[i + 1] = (src[i + 1] / 255) * a
    f[i + 2] = (src[i + 2] / 255) * a
    f[i + 3] = a
  }
  return f
}

/**
 * Blend two premultiplied float frames (w×h) with a transition kernel at
 * progress `p`, writing straight-alpha RGBA bytes (ImageData layout) to `out`.
 * The CPU reference path; used without WebGL, by the thumbnails and in tests.
 */
export function blendTransitionCpu(type: ShaderTransitionType, a: Float32Array, b: Float32Array, w: number, h: number, p: number, out: Uint8ClampedArray): void {
  const k = TRANSITION_KERNELS[type]
  const pr = Math.fround(Math.min(1, Math.max(0, p)))
  const e: TransitionEnv = {
    w,
    h,
    ar: w / h,
    p: pr,
    env: Math.max(Math.sin(Math.PI * pr), 0),
    A: makeSampler(a, w, h),
    B: makeSampler(b, w, h)
  }
  const o = new Float32Array(4)
  const t = Array.from({ length: 6 }, () => new Float32Array(4))
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h
    for (let x = 0; x < w; x++) {
      k.cpu(e, (x + 0.5) / w, v, o, t)
      const al = clamp01(o[3])
      const i = (y * w + x) * 4
      if (al <= 0) {
        out[i] = out[i + 1] = out[i + 2] = out[i + 3] = 0
        continue
      }
      // Clamp premultiplied rgb to [0, a] (like the shader), then unpremultiply.
      out[i] = (Math.min(Math.max(o[0], 0), al) / al) * 255
      out[i + 1] = (Math.min(Math.max(o[1], 0), al) / al) * 255
      out[i + 2] = (Math.min(Math.max(o[2], 0), al) / al) * 255
      out[i + 3] = al * 255
    }
  }
}
