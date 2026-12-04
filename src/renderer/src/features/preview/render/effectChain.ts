/**
 * GPU side of a layer's look (filter LUT + effect chain), sharing the
 * LayerProcessor's WebGL2 context. The base pass renders into buffer A
 * (straight alpha); each LUT/effect pass ping-pongs between two RGBA8
 * framebuffers; the last pass writes premultiplied pixels into the top-left
 * w×h of the processor's canvas, exactly where the base pass would have.
 *
 * Shader math comes from `core/effects/kernels.ts` (GLSL next to its CPU
 * twin) so the CPU renderer and tests use the same formulas.
 */
import { GLSL_HEADER, KERNELS } from '@core/effects/kernels'
import type { Look } from '@core/effects/look'
import type { Lut } from '@core/effects/lut'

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

function effectFrag(body: string): string {
  // Inputs are framebuffer textures (GL origin bottom-left), uv is top-left: flip y.
  return (
    GLSL_HEADER.replace(
      'vec4 S(vec2 uv) { return texture(u_tex, clamp(uv, 0.0, 1.0)); }',
      'uniform vec2 u_region;\nvec4 S(vec2 uv) { vec2 q = clamp(uv, 0.5 / u_size, 1.0 - 0.5 / u_size); return texture(u_tex, vec2(q.x, 1.0 - q.y) * u_region); }'
    ) +
    `uniform int u_final;
vec4 fx(vec2 uv) {
${body}
}
void main() {
  vec4 r = clamp(fx(v_uv), 0.0, 1.0);
  outColor = u_final == 1 ? vec4(r.rgb * r.a, r.a) : r;
}`
  )
}

interface Prog {
  prog: WebGLProgram
  loc: Map<string, WebGLUniformLocation | null>
}

export class EffectChain {
  private gl: WebGL2RenderingContext
  private vert: string
  private progs = new Map<string, Prog | null>()
  private fbos: WebGLFramebuffer[] = []
  private texs: WebGLTexture[] = []
  private fw = 0
  private fh = 0
  private lutTex: WebGLTexture | null = null
  private lastLut: Lut | null = null
  /** Compile errors by program key (diagnostics). */
  readonly errors = new Map<string, string>()

  constructor(gl: WebGL2RenderingContext, vert: string) {
    this.gl = gl
    this.vert = vert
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
      const t = gl.createTexture()!
      gl.bindTexture(gl.TEXTURE_2D, t)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, this.fw, this.fh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      const f = gl.createFramebuffer()!
      gl.bindFramebuffer(gl.FRAMEBUFFER, f)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0)
      this.texs.push(t)
      this.fbos.push(f)
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }

  /** Bind buffer 0 as the render target of the base pass (w×h at its bottom-left). */
  beginBase(w: number, h: number): void {
    this.ensureBuffers(w, h)
    const gl = this.gl
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos[0])
    gl.viewport(0, 0, w, h)
  }

  private uploadLut(lut: Lut) {
    const gl = this.gl
    if (this.lastLut === lut && this.lutTex) return
    this.lutTex ??= gl.createTexture()!
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex)
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB16F, lut.size, lut.size, lut.size, 0, gl.RGB, gl.FLOAT, lut.data)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE)
    gl.activeTexture(gl.TEXTURE0)
    this.lastLut = lut
  }

  /**
   * Run the look on buffer 0 (filled by the base pass) and draw the result into
   * the default framebuffer's top-left w×h (canvas height `canvasH`).
   */
  run(look: Look, w: number, h: number, canvasH: number): void {
    const gl = this.gl
    type Pass = { kind: 'lut' } | { kind: 'fx'; i: number }
    const passes: Pass[] = []
    if (look.lut && look.lutMix > 0) passes.push({ kind: 'lut' })
    look.effects.forEach((e, i) => {
      if (KERNELS[e.type]) passes.push({ kind: 'fx', i })
    })
    let src = 0
    if (!passes.length) passes.push({ kind: 'fx', i: -1 }) // copy
    passes.forEach((pass, n) => {
      const last = n === passes.length - 1
      let prog: Prog | null
      if (pass.kind === 'lut') prog = this.program('lut', () => LUT_FRAG)
      else {
        const type = pass.i >= 0 ? look.effects[pass.i].type : 'copy'
        prog = this.program(`fx:${type}`, () => effectFrag(pass.i >= 0 ? KERNELS[look.effects[pass.i].type]!.glsl : 'return S(uv);'))
      }
      if (last) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        gl.viewport(0, canvasH - h, w, h)
      } else {
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos[1 - src])
        gl.viewport(0, 0, w, h)
      }
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, this.texs[src])
      if (!prog) {
        // Shader unavailable: pass through unchanged.
        prog = this.program('fx:copy', () => effectFrag('return S(uv);'))
        if (!prog) return
      }
      gl.useProgram(prog.prog)
      gl.uniform1i(this.u(prog, 'u_tex'), 0)
      gl.uniform1i(this.u(prog, 'u_final'), last ? 1 : 0)
      if (pass.kind === 'lut') {
        this.uploadLut(look.lut!)
        gl.activeTexture(gl.TEXTURE1)
        gl.bindTexture(gl.TEXTURE_3D, this.lutTex)
        gl.activeTexture(gl.TEXTURE0)
        gl.uniform1i(this.u(prog, 'u_lut'), 1)
        gl.uniform1f(this.u(prog, 'u_n'), look.lut!.size)
        gl.uniform1f(this.u(prog, 'u_mix'), Math.min(1, look.lutMix))
      } else {
        const P = pass.i >= 0 ? look.effects[pass.i].P : []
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
  }
}
