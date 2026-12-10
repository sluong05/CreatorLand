/**
 * Cutout / chroma-key edge refinement (MK-013): shrink or expand the layer's
 * alpha (choke) and soften it (feather), as a multi-pass effect run by the GPU
 * effect chain and `runPassesCpu` alike (GLSL + TypeScript twins).
 *
 *  1. Choke, horizontal then vertical (separable min / max of alpha over
 *     ±r px, a square structuring element). Expanding carries the colour of
 *     the most opaque neighbour along, so a grown edge doesn't show the
 *     (keyed-out) background colour underneath.
 *  2. Feather: Gaussian blur of the choked layer (blur.ts, premultiplied).
 *  3. Mix: alpha = feathered alpha; colour = the choked layer's own colour
 *     where it is opaque, the blurred colour where the edge grew.
 *
 * Parameters (VisualLayer.matte → layerLook): P0 = choke as a fraction of the
 * layer height (+ shrinks, − expands), P1 = feather sigma as a fraction of the
 * layer height; the planner turns them into output pixels, so the edge looks
 * the same at any preview quality or export size.
 */
import type { BufRef, Pass, PassKernel } from './passes'

/** Largest choke radius in output px (keeps the per-pixel loop bounded). */
export const MAX_CHOKE_PX = 32

function chokeKernel(axis: 'x' | 'y'): PassKernel {
  const dx = axis === 'x' ? 1 : 0
  const dy = axis === 'y' ? 1 : 0
  return {
    key: `matte-choke-${axis}`,
    // P0 = radius px (≥ 0), P1 = +1 erode (shrink) / −1 dilate (expand).
    glsl: `vec4 c = S0(uv); float r = P0; vec2 st = vec2(${dx}.0 / IN0.x, ${dy}.0 / IN0.y);
      float a = c.a; vec3 col = c.rgb;
      for (int i = -${MAX_CHOKE_PX}; i <= ${MAX_CHOKE_PX}; i++) {
        if (abs(float(i)) > r || i == 0) continue;
        vec4 s = S0(uv + st * float(i));
        if (P1 > 0.0) a = min(a, s.a);
        else if (s.a > a) { a = s.a; col = s.rgb; }
      }
      return vec4(col, a);`,
    cpu: (e, x, y, o, tmp) => {
      const [iw, ih] = e.inSize[0]
      const u = (x + 0.5) / e.w
      const v = (y + 0.5) / e.h
      e.S[0](u, v, o)
      const r = e.P[0]
      const s = tmp[0]
      for (let i = -MAX_CHOKE_PX; i <= MAX_CHOKE_PX; i++) {
        if (Math.abs(i) > r || i === 0) continue
        e.S[0](u + (dx * i) / iw, v + (dy * i) / ih, s)
        if (e.P[1] > 0) o[3] = Math.min(o[3], s[3])
        else if (s[3] > o[3]) {
          o[0] = s[0]
          o[1] = s[1]
          o[2] = s[2]
          o[3] = s[3]
        }
      }
    }
  }
}

const K_CHOKE_X = chokeKernel('x')
const K_CHOKE_Y = chokeKernel('y')

/** Final mix: input 0 = choked layer, input 1 = its blur. */
const K_MATTE_MIX: PassKernel = {
  key: 'matte-mix',
  glsl: `vec4 c = S0(uv); vec4 b = S1(uv);
    return vec4(mix(b.rgb, c.rgb, c.a), b.a);`,
  cpu: (e, x, y, o, tmp) => {
    const u = (x + 0.5) / e.w
    const v = (y + 0.5) / e.h
    e.S[0](u, v, tmp[0])
    e.S[1](u, v, tmp[1])
    const c = tmp[0]
    const b = tmp[1]
    o[0] = b[0] + (c[0] - b[0]) * c[3]
    o[1] = b[1] + (c[1] - b[1]) * c[3]
    o[2] = b[2] + (c[2] - b[2]) * c[3]
    o[3] = b[3]
  }
}

/** Plain copy (no choke, no feather: keeps the planner total). */
const K_COPY: PassKernel = {
  key: 'matte-copy',
  glsl: `return S0(uv);`,
  cpu: (e, x, y, o) => e.S[0]((x + 0.5) / e.w, (y + 0.5) / e.h, o)
}

type Gaussian = (input: BufRef, output: BufRef, w: number, h: number, sigma: number, temp?: number) => { passes: Pass[]; temp: number }

/** Passes for choke `P[0]` and feather `P[1]` (fractions of the layer height) on a w×h layer. */
export function mattePasses(P: number[], w: number, h: number, gaussian: Gaussian): Pass[] {
  const chokePx = Math.max(-MAX_CHOKE_PX, Math.min(MAX_CHOKE_PX, Math.round((Number(P[0]) || 0) * h)))
  const sigma = Math.max(0, (Number(P[1]) || 0) * h)
  const passes: Pass[] = []
  let cur: BufRef = 'in'
  const feather = sigma > 0.25
  if (chokePx !== 0) {
    const r = Math.abs(chokePx)
    const sign = chokePx > 0 ? 1 : -1
    passes.push({ kernel: K_CHOKE_X, inputs: ['in'], out: 0, w, h, P: [r, sign] })
    passes.push({ kernel: K_CHOKE_Y, inputs: [0], out: feather ? 1 : 'out', w, h, P: [r, sign] })
    cur = 1
  }
  if (feather) {
    const g = gaussian(cur, 2, w, h, sigma, 3)
    passes.push(...g.passes)
    passes.push({ kernel: K_MATTE_MIX, inputs: [cur, 2], out: 'out', w, h, P: [] })
  } else if (chokePx === 0) passes.push({ kernel: K_COPY, inputs: ['in'], out: 'out', w, h, P: [] })
  return passes
}
