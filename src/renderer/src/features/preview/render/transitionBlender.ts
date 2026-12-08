/**
 * Blends the outgoing and incoming clip of a shader transition (film burn,
 * ink, ripple, ...). The compositor draws each clip into a canvas-sized
 * buffer; a blender mixes the two with the transition's kernel
 * (core/effects/shaderTransitions.ts):
 *  - GpuTransitionBlender: WebGL2, one program per transition type,
 *  - CpuTransitionBlender: the TypeScript kernels (no WebGL, and the CPU
 *    export/preview path, so both paths stay comparable pixel for pixel).
 * Output is a canvas the compositor draws at device pixels.
 */
import {
  blendTransitionCpu,
  premultiply,
  transitionShaderSource,
  type ShaderTransitionType
} from '@core/effects/shaderTransitions'

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas
type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

export interface TransitionBlender {
  readonly kind: 'gpu' | 'cpu'
  /** Blend buffers `a` (outgoing) and `b` (incoming), both w×h, at progress p. */
  blend(a: Ctx2D, b: Ctx2D, w: number, h: number, type: ShaderTransitionType, p: number): AnyCanvas
}

function makeCanvas(w: number, h: number): AnyCanvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h)
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

const VERT = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = vec2(a_pos.x, 1.0 - a_pos.y); // top-left origin
  gl_Position = vec4(a_pos * 2.0 - 1.0, 0.0, 1.0);
}`

interface Prog {
  prog: WebGLProgram
  uA: WebGLUniformLocation | null
  uB: WebGLUniformLocation | null
  uSize: WebGLUniformLocation | null
  uP: WebGLUniformLocation | null
}

export class GpuTransitionBlender implements TransitionBlender {
  readonly kind = 'gpu' as const
  readonly canvas: AnyCanvas
  private gl: WebGL2RenderingContext
  private vs: WebGLShader
  private progs = new Map<ShaderTransitionType, Prog>()
  private texA: WebGLTexture
  private texB: WebGLTexture
  lost = false
  static lastError: string | null = null

  static create(): GpuTransitionBlender | null {
    try {
      const canvas = makeCanvas(16, 16)
      const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false, alpha: true }) as WebGL2RenderingContext | null
      if (!gl) {
        GpuTransitionBlender.lastError = 'WebGL2 unavailable'
        return null
      }
      return new GpuTransitionBlender(canvas, gl)
    } catch (e) {
      GpuTransitionBlender.lastError = e instanceof Error ? e.message : String(e)
      return null
    }
  }

  private constructor(canvas: AnyCanvas, gl: WebGL2RenderingContext) {
    this.canvas = canvas
    this.gl = gl
    canvas.addEventListener('webglcontextlost', () => (this.lost = true))
    this.vs = this.compile(gl.VERTEX_SHADER, VERT)
    const buf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    const tex = () => {
      const t = gl.createTexture()!
      gl.bindTexture(gl.TEXTURE_2D, t)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      return t
    }
    this.texA = tex()
    this.texB = tex()
    // The kernels work on premultiplied colors (see shaderTransitions.ts).
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
  }

  private compile(type: number, src: string): WebGLShader {
    const gl = this.gl
    const s = gl.createShader(type)!
    gl.shaderSource(s, src)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader error')
    return s
  }

  private program(type: ShaderTransitionType): Prog {
    let p = this.progs.get(type)
    if (p) return p
    const gl = this.gl
    const prog = gl.createProgram()!
    gl.attachShader(prog, this.vs)
    gl.attachShader(prog, this.compile(gl.FRAGMENT_SHADER, transitionShaderSource(type)))
    gl.bindAttribLocation(prog, 0, 'a_pos')
    gl.linkProgram(prog)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'link error')
    p = {
      prog,
      uA: gl.getUniformLocation(prog, 'u_a'),
      uB: gl.getUniformLocation(prog, 'u_b'),
      uSize: gl.getUniformLocation(prog, 'u_size'),
      uP: gl.getUniformLocation(prog, 'u_p')
    }
    this.progs.set(type, p)
    return p
  }

  blend(a: Ctx2D, b: Ctx2D, w: number, h: number, type: ShaderTransitionType, p: number): AnyCanvas {
    const gl = this.gl
    if (gl.isContextLost()) {
      this.lost = true
      transitionBlendStats.gpuLost++
      throw new Error('WebGL context lost')
    }
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w
      this.canvas.height = h
    }
    const pr = this.program(type)
    gl.useProgram(pr.prog)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.texA)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, a.canvas as TexImageSource)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.texB)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, b.canvas as TexImageSource)
    gl.uniform1i(pr.uA, 0)
    gl.uniform1i(pr.uB, 1)
    gl.uniform2f(pr.uSize, w, h)
    gl.uniform1f(pr.uP, Math.min(1, Math.max(0, p)))
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, w, h)
    gl.disable(gl.BLEND)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    // A context lost mid-frame draws nothing and raises no error (the event comes later).
    if (gl.isContextLost()) {
      this.lost = true
      transitionBlendStats.gpuLost++
      throw new Error('WebGL context lost')
    }
    transitionBlendStats.gpu++
    return this.canvas
  }
}

export class CpuTransitionBlender implements TransitionBlender {
  readonly kind = 'cpu' as const
  private canvas: AnyCanvas = makeCanvas(16, 16)
  private ctx = this.canvas.getContext('2d') as Ctx2D
  private fa?: Float32Array
  private fb?: Float32Array

  blend(a: Ctx2D, b: Ctx2D, w: number, h: number, type: ShaderTransitionType, p: number): AnyCanvas {
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w
      this.canvas.height = h
    }
    this.fa = premultiply(a.getImageData(0, 0, w, h).data, this.fa)
    this.fb = premultiply(b.getImageData(0, 0, w, h).data, this.fb)
    const out = this.ctx.createImageData(w, h)
    blendTransitionCpu(type, this.fa, this.fb, w, h, p, out.data)
    this.ctx.putImageData(out, 0, 0)
    transitionBlendStats.cpu++
    return this.canvas
  }
}

/** Counters for tests and diagnostics. */
export const transitionBlendStats = { gpu: 0, cpu: 0, gpuLost: 0, gpuError: null as string | null }

let gpu: GpuTransitionBlender | null = null
let gpuRetryAt = 0
let cpu: CpuTransitionBlender | undefined

/** WebGL2 blender when `prefer` is 'gpu' and WebGL2 works, else the CPU one. */
export function getTransitionBlender(prefer: 'gpu' | 'cpu'): TransitionBlender {
  if (prefer === 'gpu') {
    if (gpu?.lost) gpu = null
    if (!gpu && performance.now() >= gpuRetryAt) {
      gpu = GpuTransitionBlender.create()
      if (!gpu) gpuRetryAt = performance.now() + 2000
    }
    if (gpu) return gpu
  }
  return (cpu ??= new CpuTransitionBlender())
}
