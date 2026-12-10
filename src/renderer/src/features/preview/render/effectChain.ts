/**
 * GPU side of a layer's look (filter LUT + effect chain), sharing the
 * LayerProcessor's WebGL2 context. The base pass renders into buffer A
 * (straight alpha); each LUT/effect pass ping-pongs between two framebuffers
 * (RGBA16F when the GPU can render half floats, else RGBA8); the last pass
 * writes premultiplied pixels into the top-left w×h of the processor's
 * canvas, exactly where the base pass would have.
 *
 * Multi-pass effects (blur, glow: core/effects/blur.ts) run their passes
 * through pooled temporary textures of any size. Looks containing them dither
 * the final 8-bit write (see `lookDithers`).
 *
 * Shader math comes from `core/effects/kernels.ts` / `blur.ts` (GLSL next to
 * its CPU twin) so the CPU renderer and tests use the same formulas.
 */
import { GLSL_HEADER, KERNEL_PRELUDE, KERNELS } from '@core/effects/kernels'
import { MULTIPASS, bsplineGlsl } from '@core/effects/blur'
import { PASS_GLSL_HEADER, type BufRef, type Pass, type PassKernel } from '@core/effects/passes'
import { chainLuts, lookDithers, type Look } from '@core/effects/look'
import type { Lut } from '@core/effects/lut'

/** pcg/hash3 from the shared header (identical integer hash on GPU and CPU). */
const HASH_GLSL = GLSL_HEADER.slice(GLSL_HEADER.indexOf('uint pcg('), GLSL_HEADER.indexOf('vec3 hueRgb('))

/** Final write: premultiply, plus ±0.5 LSB dither when u_dither (matches applyLookCpu). */
const FINAL_GLSL = `uniform int u_final;
uniform int u_dither;
vec4 finish(vec4 r) {
  if (u_final == 0) return r;
  r = clamp(r, 0.0, 1.0);
  if (u_final == 1) return r;
  r.rgb *= r.a;
  if (u_dither == 1) {
    vec2 p = floor(v_uv * u_size);
    r.rgb += (hash3(p.x, p.y, 0.0) - 0.5) / 255.0 * r.a;
  }
  return r;
}
`

function passFrag(k: PassKernel): string {
  return (
    PASS_GLSL_HEADER +
    HASH_GLSL +
    [0, 1, 2, 3].map(bsplineGlsl).join('') +
    FINAL_GLSL +
    `vec4 fx(vec2 uv) {
${k.glsl}
}
void main() { outColor = finish(fx(v_uv)); }`
  )
}

const LUT_FRAG = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 v_uv;
out vec4 outColor;
uniform sampler2D u_tex;
uniform sampler3D u_lut;
uniform float u_n;
uniform float u_mix;
uniform int u_final;
uniform vec2 u_region;
void main() {
  vec4 c = texture(u_tex, vec2(v_uv.x, 1.0 - v_uv.y) * u_region);
  vec3 g = texture(u_lut, clamp(c.rgb, 0.0, 1.0) * ((u_n - 1.0) / u_n) + 0.5 / u_n).rgb;
  vec3 o = mix(c.rgb, g, u_mix);
  outColor = u_final == 1 ? vec4(o * c.a, c.a) : vec4(o, c.a);
}`

function effectFrag(body: string, prelude = ''): string {
  // Inputs are framebuffer textures (GL origin bottom-left), uv is top-left: flip y.
  return (
    GLSL_HEADER.replace(
      'vec4 S(vec2 uv) { return texture(u_tex, clamp(uv, 0.0, 1.0)); }',
      'uniform vec2 u_region;\nvec4 S(vec2 uv) { vec2 q = clamp(uv, 0.5 / u_size, 1.0 - 0.5 / u_size); return texture(u_tex, vec2(q.x, 1.0 - q.y) * u_region); }'
    ) +
    FINAL_GLSL +
    prelude +
    `
vec4 fx(vec2 uv) {
${body}
}
void main() { outColor = finish(clamp(fx(v_uv), 0.0, 1.0)); }`
  )
}

interface Prog {
  prog: WebGLProgram
  loc: Map<string, WebGLUniformLocation | null>
}

interface Target {
  tex: WebGLTexture
  fbo: WebGLFramebuffer
  w: number
  h: number
}

/** Texture units for pass inputs 0..3 (unit 1 is the LUT's 3D texture). */
const PASS_UNITS = [0, 2, 3, 4]
/** Pooled temporaries kept between frames (beyond this the pool is flushed). */
const MAX_POOLED = 32

export class EffectChain {
  private gl: WebGL2RenderingContext
  private vert: string
  private progs = new Map<string, Prog | null>()
  private fbos: WebGLFramebuffer[] = []
  private texs: WebGLTexture[] = []
  private fw = 0
  private fh = 0
  /** 3D textures of recently used LUTs (a layer can use two: its LUT slot and its filter). */
  private lutTexs = new Map<Lut, WebGLTexture>()
  /** Free temporaries by "w×h". */
  private pool = new Map<string, Target[]>()
  private pooled = 0
  /** Internal format of the ping-pong buffers and temporaries. */
  readonly precision: 'half-float' | '8-bit'
  /** Compile errors by program key (diagnostics). */
  readonly errors = new Map<string, string>()

  constructor(gl: WebGL2RenderingContext, vert: string) {
    this.gl = gl
    this.vert = vert
    this.precision = gl.getExtension('EXT_color_buffer_float') && this.halfFloatRenders() ? 'half-float' : '8-bit'
  }

  /** Some drivers expose the extension but still refuse RGBA16F attachments: check once. */
  private halfFloatRenders(): boolean {
    const gl = this.gl
    const t = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 4, 4, 0, gl.RGBA, gl.HALF_FLOAT, null)
    const f = gl.createFramebuffer()!
    gl.bindFramebuffer(gl.FRAMEBUFFER, f)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0)
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.deleteFramebuffer(f)
    gl.deleteTexture(t)
    return ok
  }

  private program(key: string, frag: () => string): Prog | null {
    if (this.progs.has(key)) return this.progs.get(key)!
    const gl = this.gl
    let result: Prog | null = null
    try {
      const compile = (type: number, src: string) => {
        const s = gl.createShader(type)!
        gl.shaderSource(s, src)
        gl.compileShader(s)
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader error')
        return s
      }
      const prog = gl.createProgram()!
      gl.attachShader(prog, compile(gl.VERTEX_SHADER, this.vert))
      gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, frag()))
      gl.bindAttribLocation(prog, 0, 'a_pos')
      gl.linkProgram(prog)
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'link error')
      result = { prog, loc: new Map() }
    } catch (e) {
      this.errors.set(key, e instanceof Error ? e.message : String(e))
      console.error(`[effects] ${key} shader failed:`, e)
    }
    this.progs.set(key, result)
    return result
  }

  private u(p: Prog, name: string): WebGLUniformLocation | null {
    if (!p.loc.has(name)) p.loc.set(name, this.gl.getUniformLocation(p.prog, name))
    return p.loc.get(name)!
  }

  private makeTarget(w: number, h: number): Target {
    const gl = this.gl
    const tex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, tex)
    if (this.precision === 'half-float') gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null)
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    const fbo = gl.createFramebuffer()!
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
    return { tex, fbo, w, h }
  }

  private ensureBuffers(w: number, h: number) {
    const gl = this.gl
    if (this.fbos.length && this.fw >= w && this.fh >= h) return
    this.fw = Math.max(this.fw, w)
    this.fh = Math.max(this.fh, h)
    for (const t of this.texs) gl.deleteTexture(t)
    for (const f of this.fbos) gl.deleteFramebuffer(f)
    this.texs = []
    this.fbos = []
    for (let i = 0; i < 2; i++) {
      const t = this.makeTarget(this.fw, this.fh)
      this.texs.push(t.tex)
      this.fbos.push(t.fbo)
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }

  private acquire(w: number, h: number): Target {
    const free = this.pool.get(`${w}x${h}`)
    const t = free?.pop()
    if (t) {
      this.pooled--
      return t
    }
    return this.makeTarget(w, h)
  }

  private release(t: Target) {
    const gl = this.gl
    if (this.pooled >= MAX_POOLED) {
      // Sizes changed a lot (preview resized, many PiP sizes): start over.
      for (const list of this.pool.values())
        for (const x of list) {
          gl.deleteTexture(x.tex)
          gl.deleteFramebuffer(x.fbo)
        }
      this.pool.clear()
      this.pooled = 0
    }
    const key = `${t.w}x${t.h}`
    if (!this.pool.has(key)) this.pool.set(key, [])
    this.pool.get(key)!.push(t)
    this.pooled++
  }

  /** Bind buffer 0 as the render target of the base pass (w×h at its bottom-left). */
  beginBase(w: number, h: number): void {
    this.ensureBuffers(w, h)
    const gl = this.gl
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos[0])
    gl.viewport(0, 0, w, h)
  }

  /** The 3D texture for `lut` (cached), for the base pass's Filter-before-Adjust LUTs. */
  lutTexture(lut: Lut): WebGLTexture {
    return this.uploadLut(lut)
  }

  /** The 3D texture for `lut` (uploaded once, kept for the next frames), bound on unit 1. */
  private uploadLut(lut: Lut): WebGLTexture {
    const gl = this.gl
    let tex = this.lutTexs.get(lut)
    gl.activeTexture(gl.TEXTURE1)
    if (tex) {
      // Most recently used last (eviction order).
      this.lutTexs.delete(lut)
      this.lutTexs.set(lut, tex)
      gl.bindTexture(gl.TEXTURE_3D, tex)
      gl.activeTexture(gl.TEXTURE0)
      return tex
    }
    while (this.lutTexs.size >= 6) {
      const [old, t] = this.lutTexs.entries().next().value as [Lut, WebGLTexture]
      gl.deleteTexture(t)
      this.lutTexs.delete(old)
    }
    tex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_3D, tex)
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB16F, lut.size, lut.size, lut.size, 0, gl.RGB, gl.FLOAT, lut.data)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE)
    gl.activeTexture(gl.TEXTURE0)
    this.lutTexs.set(lut, tex)
    return tex
  }

  /**
   * Run one multi-pass effect: `src` ping-pong buffer → `dst` (the other
   * ping-pong buffer, or the canvas when `final`).
   */
  private runPasses(passes: Pass[], src: number, w: number, h: number, final: boolean, canvasH: number, dither: boolean) {
    const gl = this.gl
    const temps = new Map<number, Target>()
    try {
      for (const p of passes) {
        const prog = this.program(`pass:${p.kernel.key}`, () => passFrag(p.kernel))
        if (!prog) throw new Error(`pass ${p.kernel.key} unavailable`)
        let outFinal = 0
        if (p.out === 'out') {
          if (final) {
            gl.bindFramebuffer(gl.FRAMEBUFFER, null)
            gl.viewport(0, canvasH - h, w, h)
            outFinal = 2
          } else {
            gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos[1 - src])
            gl.viewport(0, 0, w, h)
            outFinal = 1
          }
        } else if (p.out === 'in') {
          throw new Error('a pass cannot write the effect input')
        } else {
          let t = temps.get(p.out)
          if (t && (t.w !== p.w || t.h !== p.h)) {
            this.release(t)
            t = undefined
          }
          if (!t) {
            t = this.acquire(p.w, p.h)
            temps.set(p.out, t)
          }
          gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo)
          gl.viewport(0, 0, p.w, p.h)
        }
        gl.useProgram(prog.prog)
        p.inputs.forEach((ref: BufRef, i) => {
          let tex: WebGLTexture
          let iw: number
          let ih: number
          let rx = 1
          let ry = 1
          if (ref === 'in') {
            tex = this.texs[src]
            iw = w
            ih = h
            rx = w / this.fw
            ry = h / this.fh
          } else {
            const t = typeof ref === 'number' ? temps.get(ref) : undefined
            if (!t) throw new Error(`pass ${p.kernel.key}: buffer ${String(ref)} read before written`)
            tex = t.tex
            iw = t.w
            ih = t.h
          }
          gl.activeTexture(gl.TEXTURE0 + PASS_UNITS[i])
          gl.bindTexture(gl.TEXTURE_2D, tex)
          gl.uniform1i(this.u(prog, `u_t${i}`), PASS_UNITS[i])
          gl.uniform2f(this.u(prog, `u_in${i}`), iw, ih)
          gl.uniform2f(this.u(prog, `u_reg${i}`), rx, ry)
        })
        gl.activeTexture(gl.TEXTURE0)
        const P = p.P
        gl.uniform2f(this.u(prog, 'u_size'), p.w, p.h)
        gl.uniform4f(this.u(prog, 'u_p'), P[0] ?? 0, P[1] ?? 0, P[2] ?? 0, P[3] ?? 0)
        gl.uniform4f(this.u(prog, 'u_q'), P[4] ?? 0, P[5] ?? 0, P[6] ?? 0, P[7] ?? 0)
        gl.uniform1i(this.u(prog, 'u_final'), outFinal)
        gl.uniform1i(this.u(prog, 'u_dither'), dither ? 1 : 0)
        if (outFinal === 2) {
          gl.clearColor(0, 0, 0, 0)
          gl.clear(gl.COLOR_BUFFER_BIT)
        }
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      }
    } finally {
      for (const t of temps.values()) this.release(t)
      for (let i = 1; i < PASS_UNITS.length; i++) {
        gl.activeTexture(gl.TEXTURE0 + PASS_UNITS[i])
        gl.bindTexture(gl.TEXTURE_2D, null)
      }
      gl.activeTexture(gl.TEXTURE0)
    }
  }

  /**
   * Run the look on buffer 0 (filled by the base pass) and draw the result into
   * the default framebuffer's top-left w×h (canvas height `canvasH`).
   * With `deferFinal` the result stays in a ping-pong buffer (straight alpha)
   * and its index is returned, for a caller's own final pass (the mask, which
   * applies AFTER the effects; see LayerProcessor.process).
   */
  run(look: Look, w: number, h: number, canvasH: number, deferFinal = false): number {
    const gl = this.gl
    type Step = { kind: 'lut'; lut: Lut; mix: number } | { kind: 'fx'; i: number } | { kind: 'multi'; i: number }
    const steps: Step[] = []
    // Adjust-stage steps (Clarity) first, then LUTs, then effects; step.i indexes `all`.
    const all = [...(look.pre ?? []), ...look.effects]
    const nPre = look.pre?.length ?? 0
    const fxAt = (i: number) => all[i]
    const pushFx = (i: number) => {
      if (MULTIPASS[all[i].type]) steps.push({ kind: 'multi', i })
      else if (KERNELS[all[i].type]) steps.push({ kind: 'fx', i })
    }
    for (let j = 0; j < nPre; j++) pushFx(j)
    for (const l of chainLuts(look)) steps.push({ kind: 'lut', lut: l.lut, mix: l.mix })
    for (let j = 0; j < look.effects.length; j++) pushFx(nPre + j)
    const dither = lookDithers(look)
    let src = 0
    if (!steps.length && !deferFinal) steps.push({ kind: 'fx', i: -1 }) // copy
    steps.forEach((step, n) => {
      const last = !deferFinal && n === steps.length - 1
      if (step.kind === 'multi') {
        const e = fxAt(step.i)
        try {
          this.runPasses(MULTIPASS[e.type](e.P, w, h, look.time), src, w, h, last, canvasH, dither)
        } catch (err) {
          // Pass unavailable: fall through unchanged (like a failed single-pass shader).
          if (!this.errors.has(`multi:${e.type}`)) {
            this.errors.set(`multi:${e.type}`, err instanceof Error ? err.message : String(err))
            console.error(`[effects] ${e.type} failed:`, err)
          }
          this.copy(src, w, h, last, canvasH)
        }
        src = 1 - src
        return
      }
      let prog: Prog | null
      if (step.kind === 'lut') prog = this.program('lut', () => LUT_FRAG)
      else {
        const type = step.i >= 0 ? fxAt(step.i).type : 'copy'
        prog = this.program(`fx:${type}`, () => effectFrag(step.i >= 0 ? KERNELS[fxAt(step.i).type]!.glsl : 'return S(uv);', step.i >= 0 ? KERNEL_PRELUDE[fxAt(step.i).type] ?? '' : ''))
      }
      this.target(src, w, h, last, canvasH)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, this.texs[src])
      if (!prog) {
        // Shader unavailable: pass through unchanged.
        prog = this.program('fx:copy', () => effectFrag('return S(uv);'))
        if (!prog) return
      }
      gl.useProgram(prog.prog)
      gl.uniform1i(this.u(prog, 'u_tex'), 0)
      if (step.kind === 'lut') {
        gl.uniform1i(this.u(prog, 'u_final'), last ? 1 : 0)
        this.uploadLut(step.lut)
        gl.uniform1i(this.u(prog, 'u_lut'), 1)
        gl.uniform1f(this.u(prog, 'u_n'), step.lut.size)
        gl.uniform1f(this.u(prog, 'u_mix'), step.mix)
      } else {
        gl.uniform1i(this.u(prog, 'u_final'), last ? 2 : 1)
        gl.uniform1i(this.u(prog, 'u_dither'), dither ? 1 : 0)
        const P = step.i >= 0 ? fxAt(step.i).P : []
        gl.uniform2f(this.u(prog, 'u_size'), w, h)
        gl.uniform1f(this.u(prog, 'u_time'), look.time)
        gl.uniform4f(this.u(prog, 'u_p'), P[0] ?? 0, P[1] ?? 0, P[2] ?? 0, P[3] ?? 0)
      }
      // The buffers may be larger than w×h: sample only the used bottom-left region.
      gl.uniform2f(this.u(prog, 'u_region'), w / this.fw, h / this.fh)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      src = 1 - src
    })
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    return src
  }

  /** Ping-pong buffer `i` and the fraction of it a w×h image occupies (for sampling a deferred result). */
  buffer(i: number, w: number, h: number): { tex: WebGLTexture; rx: number; ry: number } {
    return { tex: this.texs[i], rx: w / this.fw, ry: h / this.fh }
  }

  /** Bind the next ping-pong buffer (or the canvas region when last) and clear it. */
  private target(src: number, w: number, h: number, last: boolean, canvasH: number) {
    const gl = this.gl
    if (last) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.viewport(0, canvasH - h, w, h)
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos[1 - src])
      gl.viewport(0, 0, w, h)
    }
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
  }

  private copy(src: number, w: number, h: number, last: boolean, canvasH: number) {
    const gl = this.gl
    const prog = this.program('fx:copy', () => effectFrag('return S(uv);'))
    if (!prog) return
    this.target(src, w, h, last, canvasH)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.texs[src])
    gl.useProgram(prog.prog)
    gl.uniform1i(this.u(prog, 'u_tex'), 0)
    gl.uniform1i(this.u(prog, 'u_final'), last ? 2 : 1)
    gl.uniform1i(this.u(prog, 'u_dither'), 0)
    gl.uniform2f(this.u(prog, 'u_size'), w, h)
    gl.uniform2f(this.u(prog, 'u_region'), w / this.fw, h / this.fh)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }
}
