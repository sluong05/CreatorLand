/**
 * WebGL2 per-layer pixel processing: crop, chroma key, colour adjustments,
 * sharpen, vignette, masks (rectangle / ellipse / linear / mirror analytically;
 * star / polygon / heart / text / pen as a coverage texture, see maskRaster.ts)
 * and rounded corners. Produces the layer's pixels at its on-canvas size with
 * correct alpha; the Canvas2D compositor then places them (transform, opacity,
 * blend mode, shadow, border).
 *
 * One shared WebGL context renders into its own canvas; `process()` returns that
 * canvas plus the sub-rectangle holding the result, which must be drawn
 * immediately (the next call overwrites it).
 *
 * Extension point for effects/filters (phase 7): add uniforms + shader code in
 * FRAG below and set them in `process()`; keep the math identical for export
 * (export renders through this same class).
 */
import type { ChromaKey, ColorAdjustments, Crop, ExtraMask, LumaKey, Mask } from '@core/model/types'
import { baseLuts, chainIsEmpty, lookIsEmpty, type Look } from '@core/effects/look'
import type { Lut } from '@core/effects/lut'
import { CURVE_LUT_SIZE, GRADE_GLSL, gradeUniforms, type GradeUniforms } from '@core/effects/colorGrade'
import { EffectChain } from './effectChain'
import { effectiveMaskShape, maskPlan } from './maskRaster'

export { MASK_SHADER_ID } from './maskRaster'

const VERT = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = vec2(a_pos.x, 1.0 - a_pos.y); // top-left origin
  gl_Position = vec4(a_pos * 2.0 - 1.0, 0.0, 1.0);
}`

const FRAG = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 v_uv;
out vec4 outColor;
uniform sampler2D u_tex;
uniform vec4 u_src;        // crop rect in texture uv: x0, y0, x1, y1
uniform vec2 u_texel;      // 1 / texture size
uniform vec2 u_size;       // output size px
// chroma key
uniform int u_ckOn;
uniform vec3 u_ckColor;
uniform float u_ckSim;
uniform float u_ckSmooth;
uniform float u_ckSpill;
// luma key (MK-021): threshold, softness, invert (0/1); x < 0 = off
uniform vec3 u_lk;
// adjustments (-1..1 unless noted)
uniform float u_exposure, u_brightness, u_contrast, u_saturation, u_temperature, u_tint, u_highlights, u_shadows;
uniform float u_vibrance, u_whites, u_blacks, u_brilliance, u_fade, u_skinProtect;
uniform float u_sharpen;   // 0..1
uniform float u_vignette;  // 0..1
// mask: 0 none, 1 rectangle, 2 ellipse, 3 linear, 4 mirror, 5 raster coverage (u_maskTex)
uniform int u_maskShape;
uniform sampler2D u_maskTex; // R8 coverage at output size (star/polygon/heart/text/pen)
uniform float u_maskExpand;  // px, grows the analytic shapes
uniform vec2 u_maskCenter; // 0..1 of layer
uniform vec2 u_maskSize;   // 0..1 of layer
uniform float u_maskRot;   // radians
uniform float u_maskFeather; // px
uniform float u_maskRound;   // 0..1
uniform int u_maskInvert;
uniform float u_radius;    // corner radius px
uniform int u_straight;    // 1: output straight alpha (an effect chain follows)
uniform int u_gradeOn;     // HSL / curves / wheels (core/effects/colorGrade.ts)
// Filter before Adjust (CO-025): up to two LUTs (imported slot, filter) before the adjustments.
uniform int u_blN;
uniform sampler3D u_bl0;   // texture unit 5
uniform sampler3D u_bl1;   // texture unit 6
uniform vec4 u_blP;        // size0, mix0, size1, mix1
vec3 baseLut(sampler3D l, float n, float m, vec3 c) {
  vec3 g = texture(l, clamp(c, 0.0, 1.0) * ((n - 1.0) / n) + 0.5 / n).rgb;
  return mix(c, g, m);
}
${GRADE_GLSL}

vec2 rgbToCbCr(vec3 c) {
  return vec2(-0.168736 * c.r - 0.331264 * c.g + 0.5 * c.b, 0.5 * c.r - 0.418688 * c.g - 0.081312 * c.b);
}
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float sdRoundBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
float coverage(float sd, float feather) {
  float f = max(feather, 1.0);
  return 1.0 - smoothstep(-f * 0.5, f * 0.5, sd);
}

void main() {
  vec2 uv = mix(u_src.xy, u_src.zw, v_uv);
  vec4 tex = texture(u_tex, uv);
  vec3 c = tex.rgb;
  float a = tex.a;

  if (u_sharpen > 0.0) {
    vec3 n = texture(u_tex, uv + vec2(u_texel.x, 0.0)).rgb + texture(u_tex, uv - vec2(u_texel.x, 0.0)).rgb
           + texture(u_tex, uv + vec2(0.0, u_texel.y)).rgb + texture(u_tex, uv - vec2(0.0, u_texel.y)).rgb;
    c = clamp(c + u_sharpen * 1.5 * (4.0 * c - n), 0.0, 1.0);
  }

  if (u_ckOn == 1) {
    float d = distance(rgbToCbCr(c), rgbToCbCr(u_ckColor));
    float base = d - u_ckSim * 0.5;
    float m = pow(clamp(base / max(u_ckSmooth * 0.3, 0.001), 0.0, 1.0), 1.5);
    float spill = pow(clamp(base / max(u_ckSpill * 0.5, 0.001), 0.0, 1.0), 1.5);
    c = mix(vec3(luma(c)), c, u_ckSpill > 0.0 ? spill : 1.0);
    a *= m;
  }
  if (u_lk.x >= 0.0) {
    float ly = luma(c);
    if (u_lk.z > 0.5) ly = 1.0 - ly;
    a *= clamp((ly - u_lk.x) / max(u_lk.y, 0.001), 0.0, 1.0);
  }

  if (u_blN > 0) c = baseLut(u_bl0, u_blP.x, u_blP.y, c);
  if (u_blN > 1) c = baseLut(u_bl1, u_blP.z, u_blP.w, c);
  // Colour adjustments (CPU twin: core/effects/adjust.ts adjustPixel).
  c *= exp2(u_exposure * 2.0);
  c += u_brightness * 0.3;
  c = (c - 0.5) * (1.0 + u_contrast) + 0.5;
  float y = luma(c);
  float keep = u_skinProtect > 0.0 ? 1.0 - u_skinProtect * skinWeight(clamp(c, 0.0, 1.0)) : 1.0;
  c = mix(vec3(y), c, 1.0 + u_saturation * keep);
  if (u_vibrance != 0.0) {
    // Saturation weighted toward muted colours (same maths as the filter grades).
    vec3 q = clamp(c, 0.0, 1.0);
    float mx = max(q.r, max(q.g, q.b));
    float sv = mx > 0.0 ? (mx - min(q.r, min(q.g, q.b))) / mx : 0.0;
    c = mix(vec3(y), c, 1.0 + u_vibrance * (1.0 - sv) * keep);
  }
  c.r += u_temperature * 0.1;
  c.b -= u_temperature * 0.1;
  c.g -= u_tint * 0.1;
  y = luma(clamp(c, 0.0, 1.0));
  c += u_highlights * 0.25 * smoothstep(0.5, 1.0, y);
  c += u_shadows * 0.25 * (1.0 - smoothstep(0.0, 0.5, y));
  // Whites / blacks: soft-knee offsets confined to the top / bottom of the luma range.
  float wW = smoothstep(0.6, 1.0, y);
  float wB = 1.0 - smoothstep(0.0, 0.4, y);
  c += u_whites * 0.15 * wW * wW + u_blacks * 0.15 * wB * wB;
  c += u_brilliance * 0.6 * y * (1.0 - y) * (1.0 - 1.6 * y);
  if (u_fade > 0.0) c = c * (1.0 - u_fade / 3.0) + u_fade / 3.0;
  if (u_gradeOn == 1) c = colorGrade(clamp(c, 0.0, 1.0));
  if (u_vignette > 0.0) {
    float r = length((v_uv - 0.5) * 1.4142);
    c *= 1.0 - u_vignette * smoothstep(0.35, 1.0, r);
  }
  c = clamp(c, 0.0, 1.0);

  vec2 px = v_uv * u_size; // output pixel position
  if (u_maskShape > 0) {
    vec2 p = px - u_maskCenter * u_size;
    float cs = cos(-u_maskRot), sn = sin(-u_maskRot);
    p = vec2(p.x * cs - p.y * sn, p.x * sn + p.y * cs);
    vec2 hs = max(u_maskSize * u_size * 0.5, vec2(0.5));
    float sd;
    float m;
    if (u_maskShape == 5) {
      m = texture(u_maskTex, v_uv).r;
    } else {
      if (u_maskShape == 1) sd = sdRoundBox(p, hs, u_maskRound * min(hs.x, hs.y));
      else if (u_maskShape == 2) sd = (length(p / hs) - 1.0) * min(hs.x, hs.y);
      else if (u_maskShape == 3) sd = p.y;
      else sd = abs(p.y) - hs.y;
      m = coverage(sd - u_maskExpand, u_maskFeather);
    }
    if (u_maskInvert == 1) m = 1.0 - m;
    a *= m;
  }
  if (u_radius > 0.0) {
    a *= coverage(sdRoundBox(px - u_size * 0.5, u_size * 0.5, min(u_radius, min(u_size.x, u_size.y) * 0.5)), 1.0);
  }
  outColor = u_straight == 1 ? vec4(c, a) : vec4(c * a, a); // premultiplied for the canvas
}`

export interface ProcessParams {
  crop: Crop
  chromaKey: ChromaKey
  adjustments: ColorAdjustments
  mask: Mask
  /** Extra masks combined with `mask` (MK-017). */
  masks?: ExtraMask[]
  /** Luma key (MK-021), applied right after the chroma key. */
  lumaKey?: LumaKey
  /** Corner radius in output px. */
  radiusPx: number
  /** Filter LUT + effect chain run after the base pass (null/empty = none). */
  look?: Look | null
  /** HSL / curves / wheels, precomputed by `gradeUniforms` (null = neutral). */
  grade?: GradeUniforms | null
}

export interface ProcessResult {
  canvas: HTMLCanvasElement | OffscreenCanvas
  sx: number
  sy: number
  sw: number
  sh: number
}

/** GPU (WebGL2) or CPU implementation of the per-layer pixel pass. */
export interface PixelProcessor {
  readonly kind: 'gpu' | 'cpu'
  process(source: CanvasImageSource & TexImageSource, srcW: number, srcH: number, outW: number, outH: number, p: ProcessParams, isStatic: boolean): ProcessResult
}

const ADJ_KEYS = ['exposure', 'brightness', 'contrast', 'saturation', 'temperature', 'tint', 'highlights', 'shadows', 'sharpen', 'vignette', 'vibrance', 'whites', 'blacks', 'brilliance', 'fade', 'skinProtect'] as const

/** Whether a layer needs the GPU pass (otherwise the compositor draws the source directly). */
export function needsProcessing(p: ProcessParams): boolean {
  if (p.chromaKey.enabled || effectiveMaskShape(p.mask) !== 'none' || p.radiusPx > 0.5) return true
  if (p.masks?.length || p.lumaKey?.enabled) return true
  if (!lookIsEmpty(p.look)) return true
  if (p.grade) return true
  return ADJ_KEYS.some((k) => Math.abs(p.adjustments[k] ?? 0) > 1e-4)
}

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return [0, 1, 0]
  const n = parseInt(m[1], 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

export class LayerProcessor implements PixelProcessor {
  readonly kind = 'gpu' as const
  readonly canvas: HTMLCanvasElement | OffscreenCanvas
  private gl: WebGL2RenderingContext
  private prog: WebGLProgram
  private tex: WebGLTexture
  private loc = new Map<string, WebGLUniformLocation | null>()
  private lastStatic: unknown = null
  private chain: EffectChain
  private maskTex: WebGLTexture
  private maskUploaded: Uint8Array | null = null
  private curveTex: WebGLTexture | null = null
  private curveKey: string | null = null
  /** Set when the WebGL context is lost; the compositor then creates a new processor. */
  lost = false

  /** Why the last create() failed (diagnostics). */
  static lastError: string | null = null

  static create(): LayerProcessor | null {
    try {
      const canvas: HTMLCanvasElement | OffscreenCanvas =
        typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(16, 16) : document.createElement('canvas')
      const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false }) as WebGL2RenderingContext | null
      if (!gl) {
        LayerProcessor.lastError = 'WebGL2 unavailable'
        return null
      }
      return new LayerProcessor(canvas, gl)
    } catch (e) {
      LayerProcessor.lastError = e instanceof Error ? e.message : String(e)
      return null
    }
  }

  private constructor(canvas: HTMLCanvasElement | OffscreenCanvas, gl: WebGL2RenderingContext) {
    this.canvas = canvas
    this.gl = gl
    canvas.addEventListener('webglcontextlost', () => (this.lost = true))
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!
      gl.shaderSource(s, src)
      gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader error')
      return s
    }
    const prog = gl.createProgram()!
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT))
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG))
    gl.bindAttribLocation(prog, 0, 'a_pos')
    gl.linkProgram(prog)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'link error')
    this.prog = prog
    gl.useProgram(prog)
    const buf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    this.tex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, this.tex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
    this.maskTex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([255]))
    gl.bindTexture(gl.TEXTURE_2D, this.tex)
    this.chain = new EffectChain(gl, VERT)
  }

  /** Effect chain buffer precision and shader errors (diagnostics). */
  get effectInfo(): { precision: string; errors: Record<string, string> } {
    return { precision: this.chain.precision, errors: Object.fromEntries(this.chain.errors) }
  }

  private u(name: string): WebGLUniformLocation | null {
    if (!this.loc.has(name)) this.loc.set(name, this.gl.getUniformLocation(this.prog, name))
    return this.loc.get(name)!
  }

  /**
   * Render `source` (natural size srcW×srcH) processed into an outW×outH region.
   * `isStatic` sources (images) skip re-upload when unchanged.
   */
  process(
    source: TexImageSource,
    srcW: number,
    srcH: number,
    outW: number,
    outH: number,
    p: ProcessParams,
    isStatic: boolean
  ): ProcessResult {
    const gl = this.gl
    const w = Math.max(1, Math.min(8192, Math.round(outW)))
    const h = Math.max(1, Math.min(8192, Math.round(outH)))
    if (this.canvas.width < w || this.canvas.height < h) {
      this.canvas.width = Math.max(this.canvas.width, w)
      this.canvas.height = Math.max(this.canvas.height, h)
    }
    gl.useProgram(this.prog)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.tex)
    if (!isStatic || this.lastStatic !== source) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
      this.lastStatic = isStatic ? source : null
    }
    const withLook = !chainIsEmpty(p.look)
    if (withLook) {
      // Base pass into the chain's first buffer; the chain draws the final result.
      this.chain.beginBase(w, h)
      // beginBase may (re)create its textures, which rebinds TEXTURE_2D on unit 0:
      // bind the source again or the first frame would sample an empty buffer.
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, this.tex)
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      // Draw into the TOP-left w×h of the canvas (GL viewport origin is bottom-left).
      gl.viewport(0, this.canvas.height - h, w, h)
    }
    gl.disable(gl.BLEND)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    const { crop } = p
    gl.uniform1i(this.u('u_tex'), 0)
    gl.uniform4f(this.u('u_src'), crop.left, crop.top, 1 - crop.right, 1 - crop.bottom)
    gl.uniform2f(this.u('u_texel'), 1 / Math.max(1, srcW), 1 / Math.max(1, srcH))
    gl.uniform2f(this.u('u_size'), w, h)
    const ck = p.chromaKey
    gl.uniform1i(this.u('u_ckOn'), ck.enabled ? 1 : 0)
    gl.uniform3f(this.u('u_ckColor'), ...hexToRgb(ck.color))
    gl.uniform1f(this.u('u_ckSim'), ck.similarity)
    gl.uniform1f(this.u('u_ckSmooth'), ck.smoothness)
    gl.uniform1f(this.u('u_ckSpill'), ck.spill)
    const lk = p.lumaKey
    gl.uniform3f(this.u('u_lk'), lk?.enabled ? lk.threshold : -1, lk?.softness ?? 0, lk?.invert ? 1 : 0)
    const adj = p.adjustments
    for (const k of ADJ_KEYS) gl.uniform1f(this.u(`u_${k}`), adj[k] ?? 0)
    const m = p.mask
    const plan = maskPlan(m, p.masks, w, h)
    const shape = plan.shape
    // With a look (filter / effects) the mask is applied AFTER it, in a final
    // pass below: masking first would let blur / pixelate pull in the
    // transparent pixels outside the mask, fading the masked area back out.
    const maskAfter = withLook && shape > 0
    gl.uniform1i(this.u('u_maskShape'), maskAfter ? 0 : shape)
    gl.uniform1f(this.u('u_maskExpand'), (m.expansion ?? 0) * Math.min(w, h))
    gl.uniform1i(this.u('u_maskTex'), 3)
    gl.activeTexture(gl.TEXTURE3)
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex)
    if (shape === 5 && plan.cov) {
      const cov = plan.cov
      if (this.maskUploaded !== cov) {
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, cov)
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4)
        this.maskUploaded = cov
      }
    }
    gl.activeTexture(gl.TEXTURE0)
    gl.uniform2f(this.u('u_maskCenter'), m.centerX, m.centerY)
    gl.uniform2f(this.u('u_maskSize'), m.width, m.height)
    gl.uniform1f(this.u('u_maskRot'), (m.rotation * Math.PI) / 180)
    gl.uniform1f(this.u('u_maskFeather'), m.feather * Math.min(w, h))
    gl.uniform1f(this.u('u_maskRound'), m.roundness)
    gl.uniform1i(this.u('u_maskInvert'), plan.invert ? 1 : 0)
    gl.uniform1f(this.u('u_radius'), p.radiusPx)
    gl.uniform1i(this.u('u_straight'), withLook ? 1 : 0)
    this.setGrade(p.grade ?? null)
    this.setBaseLuts(baseLuts(p.look))
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    if (withLook && !maskAfter) this.chain.run(p.look!, w, h, this.canvas.height)
    else if (maskAfter) {
      // Effects first, then this program again as a pure mask pass over their
      // result: neutral colour uniforms, mask only, premultiplied output.
      const out = this.chain.buffer(this.chain.run(p.look!, w, h, this.canvas.height, true), w, h)
      gl.useProgram(this.prog)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.viewport(0, this.canvas.height - h, w, h)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, out.tex)
      gl.uniform1i(this.u('u_tex'), 0)
      // Chain buffers hold the image bottom-up (GL framebuffer origin), the source texture top-down.
      gl.uniform4f(this.u('u_src'), 0, out.ry, out.rx, 0)
      gl.uniform1i(this.u('u_ckOn'), 0)
      gl.uniform3f(this.u('u_lk'), -1, 0, 0)
      for (const k of ADJ_KEYS) gl.uniform1f(this.u(`u_${k}`), 0)
      this.setGrade(null)
      this.setBaseLuts([])
      gl.uniform1i(this.u('u_maskShape'), shape)
      gl.uniform1f(this.u('u_radius'), 0)
      gl.uniform1i(this.u('u_straight'), 0)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    }
    return { canvas: this.canvas, sx: 0, sy: 0, sw: w, sh: h }
  }

  /** LUTs applied before the adjustments (Filter before Adjust), on texture units 5 and 6. */
  private setBaseLuts(luts: { lut: Lut; mix: number }[]): void {
    const gl = this.gl
    const n = Math.min(2, luts.length)
    gl.uniform1i(this.u('u_blN'), n)
    gl.uniform1i(this.u('u_bl0'), 5)
    gl.uniform1i(this.u('u_bl1'), 6)
    const P = [1, 0, 1, 0]
    for (let i = 0; i < n; i++) {
      const tex = this.chain.lutTexture(luts[i].lut)
      gl.activeTexture(i === 0 ? gl.TEXTURE5 : gl.TEXTURE6)
      gl.bindTexture(gl.TEXTURE_3D, tex)
      P[i * 2] = luts[i].lut.size
      P[i * 2 + 1] = luts[i].mix
    }
    gl.activeTexture(gl.TEXTURE0)
    gl.uniform4f(this.u('u_blP'), P[0], P[1], P[2], P[3])
  }

  /** Set the color-grade uniforms; uploads the curve table when it changed (texture unit 2). */
  private setGrade(g: GradeUniforms | null): void {
    const gl = this.gl
    gl.uniform1i(this.u('u_gradeOn'), g ? 1 : 0)
    gl.uniform1i(this.u('u_gradeWheels'), g?.wheels ? 1 : 0)
    gl.uniform1i(this.u('u_gradeCurves'), g?.curves ? 1 : 0)
    gl.uniform1i(this.u('u_gradeHsl'), g?.hsl ? 1 : 0)
    gl.uniform1i(this.u('u_gradeCurve'), 2)
    if (!g) return
    if (g.wheels) {
      gl.uniform3f(this.u('u_lift'), ...g.wheels.lift)
      gl.uniform3f(this.u('u_gain'), ...g.wheels.gain)
      gl.uniform3f(this.u('u_gammaExp'), ...g.wheels.gammaExp)
      gl.uniform3f(this.u('u_offset'), ...g.wheels.offset)
    }
    gl.uniform1f(this.u('u_skinProt'), g.skinProtect ?? 0)
    if (g.hsl) gl.uniform3fv(this.u('u_hsl[0]') ?? this.u('u_hsl'), g.hsl)
    if (g.curves) {
      gl.activeTexture(gl.TEXTURE2)
      if (!this.curveTex) {
        this.curveTex = gl.createTexture()
        gl.bindTexture(gl.TEXTURE_2D, this.curveTex)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      } else gl.bindTexture(gl.TEXTURE_2D, this.curveTex)
      if (this.curveKey !== g.curves.key) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, CURVE_LUT_SIZE, 1, 0, gl.RGBA, gl.FLOAT, g.curves.data)
        this.curveKey = g.curves.key
      }
      gl.activeTexture(gl.TEXTURE0)
    }
  }
}
