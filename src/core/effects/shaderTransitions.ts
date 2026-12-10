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
  | 'zoom-blur-in'
  | 'zoom-blur-out'
  | 'pull-in'
  | 'spin-blur'
  | 'heart-reveal'
  | 'star-reveal'
  | 'diamond-reveal'
  | 'split-open'
  | 'split-panels'
  | 'cube'
  | 'flip'
  | 'door'
  | 'page-curl'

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
  'mosaic',
  'zoom-blur-in',
  'zoom-blur-out',
  'pull-in',
  'spin-blur',
  'heart-reveal',
  'star-reveal',
  'diamond-reveal',
  'split-open',
  'split-panels',
  'cube',
  'flip',
  'door',
  'page-curl'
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
#define CAM 1.5
vec4 shade(vec4 c, float k) { return vec4(c.rgb * k, c.a); }
/** Mirror-repeat (zoomed-out pictures fill the frame with mirrored copies). */
vec2 mir(vec2 q) { return 1.0 - abs(1.0 - mod(q, 2.0)); }
/**
 * Ray from the camera C along rd vs the plane through c (x axis tx, normal nr):
 * (u along tx + 0.5, y + 0.5, hit z, 1 if the plane faces the camera else -1);
 * u = -1 when there is no hit in front of the camera.
 */
vec4 planeHit(vec3 C, vec3 rd, vec3 c, vec3 tx, vec3 nr) {
  float den = dot(rd, nr);
  if (abs(den) < 1e-6) return vec4(-1.0, -1.0, 1e9, 0.0);
  float tt = dot(c - C, nr) / den;
  if (tt <= 0.0) return vec4(-1.0, -1.0, 1e9, 0.0);
  vec3 h = C + rd * tt;
  return vec4(dot(h - c, tx) + 0.5, h.y + 0.5, h.z, den < 0.0 ? 1.0 : -1.0);
}
/** Polar outline of the reveal shapes: 0 heart, 1 star, 2 diamond (radius per direction). */
float shapeR(float kind, vec2 p) {
  float th = atan(p.y, p.x);
  if (kind < 0.5) {
    float s = sin(th);
    return max((2.0 - 2.0 * s + s * sqrt(abs(cos(th))) / (s + 1.4)) / 4.0, 0.25);
  }
  if (kind < 1.5) {
    float c = abs(cos(2.5 * (th - PI * 0.5)));
    return mix(0.45, 1.0, c * c * c);
  }
  return 1.0 / (abs(cos(th)) + abs(sin(th)));
}
vec4 shapeReveal(vec2 uv, float kind) {
  vec2 p = vec2((uv.x - 0.5) * AR, 0.5 - uv.y);
  if (kind < 0.5) p.y -= 0.15;
  float len = length(p);
  float f = len < 1e-5 ? 0.0 : len / shapeR(kind, p);
  float minR = kind < 0.5 ? 0.25 : kind < 1.5 ? 0.45 : 0.70710678;
  float RM = length(vec2(AR * 0.5, 0.65)) / minR + 0.03;
  float r = mix(-0.03, RM, PR * PR);
  float m = 1.0 - smoothstep(r - 0.03, r, f);
  return mix(A(uv), B(uv), m);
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

const CAM = 1.5

/** Multiply premultiplied colour (not alpha) by k (GLSL `shade`). */
function scale4(o: Float32Array, k: number) {
  o[0] *= k
  o[1] *= k
  o[2] *= k
}

/** GLSL `mir`: mirror-repeat coordinate. */
function mir(q: number): number {
  return 1 - Math.abs(1 - (q - 2 * Math.floor(q / 2)))
}

/**
 * GLSL `planeHit` for a camera at (0, 0, -CAM) looking through canvas point
 * (rx, ry, 0), planes containing the y axis direction: centre (cx, 0, cz),
 * x axis (txx, 0, txz), normal (nx, 0, nz). Writes (u, v, z, facing) into `out`.
 */
function planeHit(rx: number, ry: number, cx: number, cz: number, txx: number, txz: number, nx: number, nz: number, out: Float32Array): Float32Array {
  // rd = (rx, ry, CAM), C = (0, 0, -CAM)
  const den = rx * nx + CAM * nz
  if (Math.abs(den) < 1e-6) {
    out[0] = out[1] = -1
    out[2] = 1e9
    out[3] = 0
    return out
  }
  const tt = (cx * nx + (cz + CAM) * nz) / den
  if (tt <= 0) {
    out[0] = out[1] = -1
    out[2] = 1e9
    out[3] = 0
    return out
  }
  const hx = rx * tt
  const hy = ry * tt
  const hz = -CAM + CAM * tt
  out[0] = (hx - cx) * txx + (hz - cz) * txz + 0.5
  out[1] = hy + 0.5
  out[2] = hz
  out[3] = den < 0 ? 1 : -1
  return out
}

/** GLSL `shapeR`. */
function shapeR(kind: number, px: number, py: number): number {
  const th = Math.atan2(py, px)
  if (kind < 0.5) {
    const s = Math.sin(th)
    return Math.max((2 - 2 * s + (s * Math.sqrt(Math.abs(Math.cos(th)))) / (s + 1.4)) / 4, 0.25)
  }
  if (kind < 1.5) {
    const c = Math.abs(Math.cos(2.5 * (th - Math.PI * 0.5)))
    return mix(0.45, 1, c * c * c)
  }
  return 1 / (Math.abs(Math.cos(th)) + Math.abs(Math.sin(th)))
}

/** GLSL `shapeReveal`: B inside a growing heart (0) / star (1) / diamond (2). */
function shapeReveal(e: TransitionEnv, u: number, v: number, kind: number, o: Float32Array, t: Float32Array[]) {
  const px = (u - 0.5) * e.ar
  const py = 0.5 - v - (kind < 0.5 ? 0.15 : 0)
  const len = Math.hypot(px, py)
  const f = len < 1e-5 ? 0 : len / shapeR(kind, px, py)
  const minR = kind < 0.5 ? 0.25 : kind < 1.5 ? 0.45 : 0.70710678
  const RM = Math.hypot(e.ar * 0.5, 0.65) / minR + 0.03
  const r = mix(-0.03, RM, e.p * e.p)
  const m = 1 - smoothstep(r - 0.03, r, f)
  sampleMix(e, u, v, m, o, t[0], t[1])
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
  },

  // ---- Camera moves (TR-004)
  // A zooms in with a radial blur, B lands from zoomed-in.
  'zoom-blur-in': {
    glsl: `float e = ENV;
      float za = 1.0 / (1.0 + 2.0 * PR * PR);
      float zb = 1.0 / (1.0 + 2.0 * (1.0 - PR) * (1.0 - PR));
      float k = 0.2 * e;
      vec2 d = uv - 0.5;
      vec4 sa = vec4(0.0);
      vec4 sb = vec4(0.0);
      for (int i = 0; i < 10; i++) {
        float f = 1.0 - k * float(i) / 9.0;
        sa += A(0.5 + d * za * f);
        sb += B(0.5 + d * zb * f);
      }
      return mix(sa, sb, smoothstep(0.42, 0.58, PR)) / 10.0;`,
    cpu: (e, u, v, o, t) => {
      const za = 1 / (1 + 2 * e.p * e.p)
      const zb = 1 / (1 + 2 * (1 - e.p) * (1 - e.p))
      const k = 0.2 * e.env
      const dx = u - 0.5
      const dy = v - 0.5
      const sa = t[2]
      const sb = t[3]
      sa.fill(0)
      sb.fill(0)
      for (let i = 0; i < 10; i++) {
        const f = 1 - (k * i) / 9
        e.A(0.5 + dx * za * f, 0.5 + dy * za * f, t[0])
        e.B(0.5 + dx * zb * f, 0.5 + dy * zb * f, t[1])
        for (let c = 0; c < 4; c++) {
          sa[c] += t[0][c]
          sb[c] += t[1][c]
        }
      }
      mix4(o, sa, sb, smoothstep(0.42, 0.58, e.p))
      for (let c = 0; c < 4; c++) o[c] /= 10
    }
  },
  // A shrinks away (mirrored copies fill the edges) with a radial blur, B arrives from small.
  'zoom-blur-out': {
    glsl: `float e = ENV;
      float za = 1.0 + 2.0 * PR * PR;
      float zb = 1.0 + 2.0 * (1.0 - PR) * (1.0 - PR);
      float k = 0.2 * e;
      vec2 d = uv - 0.5;
      vec4 sa = vec4(0.0);
      vec4 sb = vec4(0.0);
      for (int i = 0; i < 10; i++) {
        float f = 1.0 - k * float(i) / 9.0;
        sa += A(mir(0.5 + d * za * f));
        sb += B(mir(0.5 + d * zb * f));
      }
      return mix(sa, sb, smoothstep(0.42, 0.58, PR)) / 10.0;`,
    cpu: (e, u, v, o, t) => {
      const za = 1 + 2 * e.p * e.p
      const zb = 1 + 2 * (1 - e.p) * (1 - e.p)
      const k = 0.2 * e.env
      const dx = u - 0.5
      const dy = v - 0.5
      const sa = t[2]
      const sb = t[3]
      sa.fill(0)
      sb.fill(0)
      for (let i = 0; i < 10; i++) {
        const f = 1 - (k * i) / 9
        e.A(mir(0.5 + dx * za * f), mir(0.5 + dy * za * f), t[0])
        e.B(mir(0.5 + dx * zb * f), mir(0.5 + dy * zb * f), t[1])
        for (let c = 0; c < 4; c++) {
          sa[c] += t[0][c]
          sb[c] += t[1][c]
        }
      }
      mix4(o, sa, sb, smoothstep(0.42, 0.58, e.p))
      for (let c = 0; c < 4; c++) o[c] /= 10
    }
  },
  // Pull in: A rushes toward the camera while B starts small (mirrored) and grows, crossing mid-way.
  'pull-in': {
    glsl: `float s = PR * PR * (3.0 - 2.0 * PR);
      float za = 1.0 / (1.0 + 3.0 * s);
      float zb = 1.0 + 2.0 * (1.0 - s);
      vec2 d = uv - 0.5;
      vec4 a = A(0.5 + d * za);
      vec4 b = B(mir(0.5 + d * zb));
      return mix(a, b, smoothstep(0.3, 0.7, PR));`,
    cpu: (e, u, v, o, t) => {
      const s = e.p * e.p * (3 - 2 * e.p)
      const za = 1 / (1 + 3 * s)
      const zb = 1 + 2 * (1 - s)
      const dx = u - 0.5
      const dy = v - 0.5
      e.A(0.5 + dx * za, 0.5 + dy * za, t[0])
      e.B(mir(0.5 + dx * zb), mir(0.5 + dy * zb), t[1])
      mix4(o, t[0], t[1], smoothstep(0.3, 0.7, e.p))
    }
  },
  // Spin with rotational blur: A spins out, B spins in (edges mirrored).
  'spin-blur': {
    glsl: `float e = ENV;
      float s = PR * PR * (3.0 - 2.0 * PR);
      float aa = s * PI;
      float ab = (s - 1.0) * PI;
      float k = 0.35 * e;
      vec2 d = (uv - 0.5) * vec2(AR, 1.0);
      vec4 sa = vec4(0.0);
      vec4 sb = vec4(0.0);
      for (int i = 0; i < 10; i++) {
        float o = k * (float(i) / 9.0 - 0.5);
        float ca = cos(aa + o), sna = sin(aa + o);
        float cb = cos(ab + o), snb = sin(ab + o);
        vec2 ra = vec2(d.x * ca - d.y * sna, d.x * sna + d.y * ca) / vec2(AR, 1.0) + 0.5;
        vec2 rb = vec2(d.x * cb - d.y * snb, d.x * snb + d.y * cb) / vec2(AR, 1.0) + 0.5;
        sa += A(mir(ra));
        sb += B(mir(rb));
      }
      return mix(sa, sb, smoothstep(0.4, 0.6, PR)) / 10.0;`,
    cpu: (e, u, v, o, t) => {
      const s = e.p * e.p * (3 - 2 * e.p)
      const aa = s * Math.PI
      const ab = (s - 1) * Math.PI
      const k = 0.35 * e.env
      const dx = (u - 0.5) * e.ar
      const dy = v - 0.5
      const sa = t[2]
      const sb = t[3]
      sa.fill(0)
      sb.fill(0)
      for (let i = 0; i < 10; i++) {
        const off = k * (i / 9 - 0.5)
        const ca = Math.cos(aa + off)
        const sna = Math.sin(aa + off)
        const cb = Math.cos(ab + off)
        const snb = Math.sin(ab + off)
        e.A(mir((dx * ca - dy * sna) / e.ar + 0.5), mir(dx * sna + dy * ca + 0.5), t[0])
        e.B(mir((dx * cb - dy * snb) / e.ar + 0.5), mir(dx * snb + dy * cb + 0.5), t[1])
        for (let c = 0; c < 4; c++) {
          sa[c] += t[0][c]
          sb[c] += t[1][c]
        }
      }
      mix4(o, sa, sb, smoothstep(0.4, 0.6, e.p))
      for (let c = 0; c < 4; c++) o[c] /= 10
    }
  },

  // ---- Shape reveals (TR-006): B grows inside a shape (polar outline, see `shapeRadius`).
  'heart-reveal': {
    glsl: `return shapeReveal(uv, 0.0);`,
    cpu: (e, u, v, o, t) => shapeReveal(e, u, v, 0, o, t)
  },
  'star-reveal': {
    glsl: `return shapeReveal(uv, 1.0);`,
    cpu: (e, u, v, o, t) => shapeReveal(e, u, v, 1, o, t)
  },
  'diamond-reveal': {
    glsl: `return shapeReveal(uv, 2.0);`,
    cpu: (e, u, v, o, t) => shapeReveal(e, u, v, 2, o, t)
  },
  // The outgoing picture splits down the middle and both halves slide out.
  'split-open': {
    glsl: `float s = PR * PR * (3.0 - 2.0 * PR);
      float off = 0.5 * s;
      float ax = uv.x < 0.5 ? uv.x + off : uv.x - off;
      bool gone = uv.x < 0.5 ? ax >= 0.5 : ax < 0.5;
      if (PR >= 1.0 || gone) return B(uv);
      vec4 a = A(vec2(ax, uv.y));
      float sh = 1.0 - 0.5 * ENV * exp(-abs(ax - 0.5) * 40.0);
      return vec4(a.rgb * sh, a.a);`,
    cpu: (e, u, v, o) => {
      const s = e.p * e.p * (3 - 2 * e.p)
      const off = 0.5 * s
      const ax = u < 0.5 ? u + off : u - off
      const gone = u < 0.5 ? ax >= 0.5 : ax < 0.5
      if (e.p >= 1 || gone) {
        e.B(u, v, o)
        return
      }
      e.A(ax, v, o)
      const sh = 1 - 0.5 * e.env * Math.exp(-Math.abs(ax - 0.5) * 40)
      o[0] *= sh
      o[1] *= sh
      o[2] *= sh
    }
  },
  // Six panels drop away one after another.
  'split-panels': {
    glsl: `float i = min(floor(uv.x * 6.0), 5.0);
      float lp = clamp((PR - i * 0.08) / 0.6, 0.0, 1.0);
      lp = lp * lp;
      float ay = uv.y - lp * 1.05;
      if (ay < 0.0) return B(uv);
      return A(vec2(uv.x, ay));`,
    cpu: (e, u, v, o) => {
      const i = Math.min(Math.floor(u * 6), 5)
      let lp = clamp01((e.p - i * 0.08) / 0.6)
      lp = lp * lp
      const ay = v - lp * 1.05
      if (ay < 0) e.B(u, v, o)
      else e.A(u, ay, o)
    }
  },

  // ---- 3D (TR-007): per-pixel ray casts against planes, camera at z = -CAM (canvas = plane z = 0).
  // Cube turning left: A's face turns away, B's face (the right side) comes to the front.
  cube: {
    glsl: `float th = PR * PR * (3.0 - 2.0 * PR) * PI * 0.5;
      vec3 C = vec3(0.0, 0.0, -CAM);
      vec3 rd = vec3(uv - 0.5, 0.0) - C;
      vec3 ctr = vec3(0.0, 0.0, 0.5);
      float cs = cos(th), sn = sin(th);
      vec4 hA = planeHit(C, rd, ctr + vec3(-0.5 * sn, 0.0, -0.5 * cs), vec3(cs, 0.0, -sn), vec3(-sn, 0.0, -cs));
      vec4 hB = planeHit(C, rd, ctr + vec3(0.5 * cs, 0.0, -0.5 * sn), vec3(sn, 0.0, cs), vec3(cs, 0.0, -sn));
      bool okA = hA.w > 0.0 && hA.x >= 0.0 && hA.x <= 1.0 && hA.y >= 0.0 && hA.y <= 1.0;
      bool okB = hB.w > 0.0 && hB.x >= 0.0 && hB.x <= 1.0 && hB.y >= 0.0 && hB.y <= 1.0;
      if (okA && (!okB || hA.z <= hB.z)) return shade(A(hA.xy), 0.55 + 0.45 * cs);
      if (okB) return shade(B(hB.xy), 0.55 + 0.45 * sn);
      return vec4(0.0, 0.0, 0.0, 1.0);`,
    cpu: (e, u, v, o, t) => {
      const s = e.p * e.p * (3 - 2 * e.p)
      const th = s * Math.PI * 0.5
      const cs = Math.cos(th)
      const sn = Math.sin(th)
      const rx = u - 0.5
      const ry = v - 0.5
      const hA = planeHit(rx, ry, -0.5 * sn, 0.5 - 0.5 * cs, cs, -sn, -sn, -cs, t[4])
      const hB = planeHit(rx, ry, 0.5 * cs, 0.5 - 0.5 * sn, sn, cs, cs, -sn, t[5])
      const okA = hA[3] > 0 && hA[0] >= 0 && hA[0] <= 1 && hA[1] >= 0 && hA[1] <= 1
      const okB = hB[3] > 0 && hB[0] >= 0 && hB[0] <= 1 && hB[1] >= 0 && hB[1] <= 1
      if (okA && (!okB || hA[2] <= hB[2])) {
        e.A(hA[0], hA[1], o)
        scale4(o, 0.55 + 0.45 * cs)
      } else if (okB) {
        e.B(hB[0], hB[1], o)
        scale4(o, 0.55 + 0.45 * sn)
      } else {
        o[0] = o[1] = o[2] = 0
        o[3] = 1
      }
    }
  },
  // A card flip about the vertical axis: A on the front, B on the back.
  flip: {
    glsl: `float th = PR * PR * (3.0 - 2.0 * PR) * PI;
      vec3 C = vec3(0.0, 0.0, -CAM);
      vec3 rd = vec3(uv - 0.5, 0.0) - C;
      float cs = cos(th), sn = sin(th);
      vec4 h = planeHit(C, rd, vec3(0.0), vec3(cs, 0.0, -sn), vec3(-sn, 0.0, -cs));
      if (h.x < 0.0 || h.x > 1.0 || h.y < 0.0 || h.y > 1.0) return vec4(0.0, 0.0, 0.0, 1.0);
      float sh = 0.6 + 0.4 * abs(cs);
      return shade(h.w > 0.0 ? A(h.xy) : B(vec2(1.0 - h.x, h.y)), sh);`,
    cpu: (e, u, v, o, t) => {
      const s = e.p * e.p * (3 - 2 * e.p)
      const th = s * Math.PI
      const cs = Math.cos(th)
      const sn = Math.sin(th)
      const h = planeHit(u - 0.5, v - 0.5, 0, 0, cs, -sn, -sn, -cs, t[4])
      if (h[0] < 0 || h[0] > 1 || h[1] < 0 || h[1] > 1) {
        o[0] = o[1] = o[2] = 0
        o[3] = 1
        return
      }
      if (h[3] > 0) e.A(h[0], h[1], o)
      else e.B(1 - h[0], h[1], o)
      scale4(o, 0.6 + 0.4 * Math.abs(cs))
    }
  },
  // Double doors: A's halves swing open toward the camera, revealing B behind.
  door: {
    glsl: `float th = PR * PR * (3.0 - 2.0 * PR) * PI * 0.56;
      vec3 C = vec3(0.0, 0.0, -CAM);
      vec3 rd = vec3(uv - 0.5, 0.0) - C;
      float cs = cos(th), sn = sin(th);
      // Left door: hinge at x = -0.5, local x 0..0.5; right door: hinge at x = +0.5.
      vec4 hl = planeHit(C, rd, vec3(-0.5 + 0.25 * cs, 0.0, -0.25 * sn), vec3(cs, 0.0, -sn), vec3(-sn, 0.0, -cs));
      vec4 hr = planeHit(C, rd, vec3(0.5 - 0.25 * cs, 0.0, -0.25 * sn), vec3(cs, 0.0, sn), vec3(sn, 0.0, -cs));
      hl.x -= 0.25;
      hr.x -= 0.25;
      bool okL = hl.x >= 0.0 && hl.x <= 0.5 && hl.y >= 0.0 && hl.y <= 1.0 && hl.z > -CAM;
      bool okR = hr.x >= 0.0 && hr.x <= 0.5 && hr.y >= 0.0 && hr.y <= 1.0 && hr.z > -CAM;
      float sh = 0.55 + 0.45 * cs;
      if (okL && (!okR || hl.z <= hr.z)) return shade(A(vec2(hl.x, hl.y)), sh);
      if (okR) return shade(A(vec2(hr.x + 0.5, hr.y)), sh);
      return shade(B(uv), 1.0 - 0.35 * ENV);`,
    cpu: (e, u, v, o, t) => {
      const s = e.p * e.p * (3 - 2 * e.p)
      const th = s * Math.PI * 0.56
      const cs = Math.cos(th)
      const sn = Math.sin(th)
      const rx = u - 0.5
      const ry = v - 0.5
      const hl = planeHit(rx, ry, -0.5 + 0.25 * cs, -0.25 * sn, cs, -sn, -sn, -cs, t[4])
      const hr = planeHit(rx, ry, 0.5 - 0.25 * cs, -0.25 * sn, cs, sn, sn, -cs, t[5])
      const lx = hl[0] - 0.25
      const rxx = hr[0] - 0.25
      const okL = lx >= 0 && lx <= 0.5 && hl[1] >= 0 && hl[1] <= 1 && hl[2] > -CAM
      const okR = rxx >= 0 && rxx <= 0.5 && hr[1] >= 0 && hr[1] <= 1 && hr[2] > -CAM
      const sh = 0.55 + 0.45 * cs
      if (okL && (!okR || hl[2] <= hr[2])) {
        e.A(lx, hl[1], o)
        scale4(o, sh)
      } else if (okR) {
        e.A(rxx + 0.5, hr[1], o)
        scale4(o, sh)
      } else {
        e.B(u, v, o)
        scale4(o, 1 - 0.35 * e.env)
      }
    }
  },
  // Page fold: A peels back from the bottom-right corner along a moving diagonal crease.
  'page-curl': {
    glsl: `vec2 q = vec2(uv.x * AR, uv.y);
      vec2 n = vec2(0.70710678, 0.70710678);
      float mx = (AR + 1.0) * 0.70710678;
      float c = mix(mx + 0.05, -0.05, PR);
      float x = dot(q, n);
      if (x > c) {
        vec4 b = B(uv);
        return vec4(b.rgb * (1.0 - 0.45 * ENV * exp(-(x - c) * 25.0)), b.a);
      }
      vec2 p0 = q + n * 2.0 * (c - x);
      if (p0.x >= 0.0 && p0.x <= AR && p0.y >= 0.0 && p0.y <= 1.0) {
        vec4 back = A(vec2(p0.x / AR, p0.y));
        float l = luma(back.rgb);
        return vec4(mix(back.rgb, vec3(l * 0.6 + 0.4 * back.a), 0.7) * (0.75 + 0.25 * smoothstep(0.0, 0.15, c - x)), back.a);
      }
      vec4 a = A(uv);
      return vec4(a.rgb * (1.0 - 0.3 * ENV * exp(-(c - x) * 18.0)), a.a);`,
    cpu: (e, u, v, o, t) => {
      const qx = u * e.ar
      const qy = v
      const n = 0.70710678
      const mx = (e.ar + 1) * 0.70710678
      const c = mix(mx + 0.05, -0.05, e.p)
      const x = (qx + qy) * n
      if (x > c) {
        e.B(u, v, o)
        const k = 1 - 0.45 * e.env * Math.exp(-(x - c) * 25)
        o[0] *= k
        o[1] *= k
        o[2] *= k
        return
      }
      const px = qx + n * 2 * (c - x)
      const py = qy + n * 2 * (c - x)
      if (px >= 0 && px <= e.ar && py >= 0 && py <= 1) {
        e.A(px / e.ar, py, o)
        const l = luma(o[0], o[1], o[2])
        const g = l * 0.6 + 0.4 * o[3]
        const k = 0.75 + 0.25 * smoothstep(0, 0.15, c - x)
        o[0] = mix(o[0], g, 0.7) * k
        o[1] = mix(o[1], g, 0.7) * k
        o[2] = mix(o[2], g, 0.7) * k
        return
      }
      e.A(u, v, o)
      const k = 1 - 0.3 * e.env * Math.exp(-(c - x) * 18)
      o[0] *= k
      o[1] *= k
      o[2] *= k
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
