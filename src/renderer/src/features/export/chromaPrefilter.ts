/**
 * Chroma pre-filter for the GPU export's hardware encoder. VideoToolbox (fed
 * the canvas as RGBA through WebCodecs) subsamples chroma to 4:2:0 without
 * averaging, so on sharp colour detail the export differs from the
 * frame-by-frame export (FFmpeg/libx264, which average) by ~30 dB while luma
 * matches (tests/e2e/gpuexport.e2e.cjs, macOS runner). This WebGL pass gives
 * every 2×2 block one chroma (the block's average colour) and keeps each
 * pixel's own luma: the colour then only moves along grey (R = G = B), which
 * has no chroma in any YCbCr matrix, so whichever way the encoder picks a
 * block's chroma it gets the average.
 */

const VERT = `#version 300 es
in vec2 a;
void main() { gl_Position = vec4(a, 0.0, 1.0); }`

const FRAG = `#version 300 es
precision highp float;
uniform sampler2D u_src;
out vec4 o;
const vec3 L = vec3(0.2126, 0.7152, 0.0722);
void main() {
  ivec2 size = textureSize(u_src, 0);
  // Texture row 0 = top of the picture; framebuffer row 0 = bottom.
  ivec2 q = ivec2(int(gl_FragCoord.x), size.y - 1 - int(gl_FragCoord.y));
  ivec2 b = (q / 2) * 2;
  ivec2 m = size - 1;
  vec3 avg = (texelFetch(u_src, min(b, m), 0).rgb + texelFetch(u_src, min(b + ivec2(1, 0), m), 0).rgb +
              texelFetch(u_src, min(b + ivec2(0, 1), m), 0).rgb + texelFetch(u_src, min(b + ivec2(1, 1), m), 0).rgb) * 0.25;
  vec3 c = texelFetch(u_src, q, 0).rgb;
  o = vec4(clamp(avg + vec3(dot(c, L) - dot(avg, L)), 0.0, 1.0), 1.0);
}`

export interface ChromaPrefilter {
  apply(src: HTMLCanvasElement | OffscreenCanvas): OffscreenCanvas
  dispose(): void
}

/** Null when WebGL2 isn't available (the caller encodes the canvas as it is). */
export function createChromaPrefilter(width: number, height: number): ChromaPrefilter | null {
  if (typeof OffscreenCanvas === 'undefined') return null
  const canvas = new OffscreenCanvas(width, height)
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, premultipliedAlpha: false, preserveDrawingBuffer: true })
  if (!gl) return null
  const shader = (type: number, src: string) => {
    const s = gl.createShader(type)!
    gl.shaderSource(s, src)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader')
    return s
  }
  let prog: WebGLProgram
  try {
    prog = gl.createProgram()!
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERT))
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAG))
    gl.linkProgram(prog)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'link')
  } catch (err) {
    console.warn('[export] chroma pre-filter unavailable:', err)
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    return null
  }
  gl.useProgram(prog)
  const buf = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buf)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const loc = gl.getAttribLocation(prog, 'a')
  gl.enableVertexAttribArray(loc)
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
  const tex = gl.createTexture()
  gl.activeTexture(gl.TEXTURE0)
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
  gl.uniform1i(gl.getUniformLocation(prog, 'u_src'), 0)
  gl.viewport(0, 0, width, height)
  return {
    apply(src) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      return canvas
    },
    dispose() {
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    }
  }
}
