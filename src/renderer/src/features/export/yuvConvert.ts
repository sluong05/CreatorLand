/**
 * RGB → I420 (BT.709, limited range, 2×2-averaged chroma) on the GPU, for the
 * GPU export's hardware encoder. Handing VideoToolbox the canvas itself lets
 * Chromium convert it, and on the macOS runners that conversion desaturates
 * colours HDR footage leaves at the sRGB gamut edge (saturated cyan R 22 →
 * 159 at equal luma; tests/e2e/gpuexport.e2e.cjs). Converting here, the way
 * FFmpeg converts the frame-by-frame export, makes both exports agree. One
 * small readback per frame (1.5 bytes a pixel).
 *
 * The render target is RGBA8, W/4 × 1.5H: its bytes, in order, are exactly an
 * I420 buffer (Y rows of W, then U and V rows of W/2), so a single readPixels
 * fills the VideoFrame's planes.
 */

const VERT = `#version 300 es
in vec2 a;
void main() { gl_Position = vec4(a, 0.0, 1.0); }`

const FRAG = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_src;
uniform int u_w;
uniform int u_h;
out vec4 o;
vec3 px(int x, int y) { return texelFetch(u_src, ivec2(x, y), 0).rgb; }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float byteAt(int b) {
  int ySize = u_w * u_h;
  int cw = u_w / 2;
  int cSize = ySize / 4;
  if (b < ySize) return floor(16.0 + 219.0 * luma(px(b % u_w, b / u_w)) + 0.5);
  int i = b - ySize;
  bool v = i >= cSize;
  if (v) i -= cSize;
  int x = (i % cw) * 2;
  int y = (i / cw) * 2;
  vec3 c = (px(x, y) + px(x + 1, y) + px(x, y + 1) + px(x + 1, y + 1)) * 0.25;
  float l = luma(c);
  float d = v ? (c.r - l) / 1.5748 : (c.b - l) / 1.8556;
  return clamp(floor(128.0 + 224.0 * d + 0.5), 0.0, 255.0);
}
void main() {
  // Framebuffer row 0 is read back first: no flip needed for the byte order.
  int base = int(gl_FragCoord.y) * u_w + int(gl_FragCoord.x) * 4;
  o = vec4(byteAt(base), byteAt(base + 1), byteAt(base + 2), byteAt(base + 3)) / 255.0;
}`

export interface YuvConverter {
  /** A BT.709 limited-range I420 VideoFrame of the canvas (caller closes it). */
  frame(src: HTMLCanvasElement | OffscreenCanvas, init: { timestamp: number; duration: number }): VideoFrame
  dispose(): void
}

/** Null when the size doesn't pack (width % 8, height % 4) or WebGL2 is missing: encode the canvas instead. */
export function createYuvConverter(width: number, height: number): YuvConverter | null {
  if (typeof OffscreenCanvas === 'undefined' || width % 8 || height % 4) return null
  const tw = width / 4
  const th = (height * 3) / 2
  const canvas = new OffscreenCanvas(tw, th)
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, premultipliedAlpha: false, preserveDrawingBuffer: false })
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
    console.warn('[export] GPU YUV conversion unavailable:', err)
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    return null
  }
  gl.useProgram(prog)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const loc = gl.getAttribLocation(prog, 'a')
  gl.enableVertexAttribArray(loc)
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
  gl.activeTexture(gl.TEXTURE0)
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
  gl.uniform1i(gl.getUniformLocation(prog, 'u_src'), 0)
  gl.uniform1i(gl.getUniformLocation(prog, 'u_w'), width)
  gl.uniform1i(gl.getUniformLocation(prog, 'u_h'), height)
  gl.viewport(0, 0, tw, th)
  const buf = new Uint8Array(tw * th * 4)
  return {
    frame(src, init) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.readPixels(0, 0, tw, th, gl.RGBA, gl.UNSIGNED_BYTE, buf)
      return new VideoFrame(buf, {
        format: 'I420',
        codedWidth: width,
        codedHeight: height,
        timestamp: init.timestamp,
        duration: init.duration,
        colorSpace: { matrix: 'bt709', primaries: 'bt709', transfer: 'bt709', fullRange: false }
      })
    },
    dispose() {
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    }
  }
}
