import { describe, expect, it } from 'vitest'
import { evalFrameSequenceExpr, frameSequenceExpr, placementFilters, buildDirectGraph, filterValue, hlgLutCube, overlayConcatList, refineSegments, rotationFilter, shownPts, streamRotation, type DirectSpec, type SourceProbe } from '../../src/main/export/direct'

/** 59.94 fps file: frame n at round(n × 1001/60000 s). */
const pts5994 = (n: number) => Float64Array.from({ length: n }, (_, i) => Math.round((i * 1001e6) / 60000))
const probe = (ptsUs: Float64Array, o: Partial<SourceProbe> = {}): SourceProbe => ({ ptsUs, rotate: '', matrix: 'bt601', fullRange: false, hdr: false, ...o })
const seg = (o: object) => ({ kind: 'video' as const, mediaId: 'm', startFrame: 0, frames: 60, sourceTimeUs: 0, sourceWidth: 1920, sourceHeight: 1080, ...o })
const spec = (o: Partial<DirectSpec>): DirectSpec => ({ width: 1920, height: 1080, fps: 59.94, segments: [], overlays: [], ...o })

describe('shownPts', () => {
  it('is the last frame at or before the target, else the first', () => {
    const p = Float64Array.from([100, 200, 300])
    expect(shownPts(p, 50)).toBe(100)
    expect(shownPts(p, 200)).toBe(200)
    expect(shownPts(p, 299)).toBe(200)
    expect(shownPts(p, 9999)).toBe(300)
  })
})

describe('buildDirectGraph', () => {
  const sources = { m: { path: '/v/game.mov', probe: probe(pts5994(3600)) } }

  it('seeks each cut near its first frame and trims to the frame the preview shows', () => {
    const g = buildDirectGraph(spec({ segments: [seg({ sourceTimeUs: 10_000_000, frames: 120 }), { kind: 'color', color: '#ff0000', startFrame: 120, frames: 30 }] }), sources, null)
    // Target 10.001 s → frame 599 (pts 9.993317); decoding starts 3 s before it. No FFmpeg inputs:
    // each cut is a lazily decoded `movie` source.
    expect(g.inputArgs).toEqual([])
    expect(g.inputCount).toBe(0)
    expect(g.outLabel).toBe('base')
    const [video, color, concat] = g.filter.split(';')
    expect(video).toMatch(/^movie=filename=\/v\/game\.mov:seek_point=6\.993317:dec_threads=\d+,trim=start=9\.993267,/)
    // d = 10.001 − 9.993317 = 7683 µs; shift = (16683.33 − 7683 − 0.5) × 10 ticks
    expect(video).toContain('setpts=PTS+89998,')
    expect(video).toContain('fps=60000/1001:round=down:start_time=0:eof_action=pass,')
    expect(video).toContain('trim=end_frame=120,')
    expect(video).toContain(',format=yuv420p,colormatrix=bt601:bt709,scale=1920:1080:flags=bicubic:in_color_matrix=bt709:out_color_matrix=bt709:in_range=tv:out_range=tv,format=yuv420p,setsar=1[s0]')
    expect(color).toContain('color=c=0xff0000:s=1920x1080')
    expect(concat).toBe('[s0][s1]concat=n=2:v=1:a=0,setpts=N/(60000/1001)/TB[base]')
  })

  it('applies phone rotation, full-range / BT.709 sources and escapes awkward file names', () => {
    const path = "/v/it's, a [clip]; 1:2.mp4"
    const g = buildDirectGraph(spec({ segments: [seg({ sourceTimeUs: 0 })] }), { m: { path, probe: probe(pts5994(3600), { rotate: 'transpose=clock', matrix: 'bt709', fullRange: true }) } }, null)
    expect(g.filter).toContain(`movie=filename=${filterValue(path)}:dec_threads=`)
    expect(filterValue(path)).toBe("/v/it\\\\\\'s\\, a \\[clip\\]\\; 1\\\\:2.mp4")
    expect(g.filter).toContain(',transpose=clock,scale=1920:1080')
    expect(g.filter).toContain('in_color_matrix=bt709:out_color_matrix=bt709:in_range=pc:out_range=tv')
    expect(g.filter).not.toContain('colormatrix=')
    expect([0, -90, 90, 180, -180, 270, 45].map(rotationFilter)).toEqual(['', 'transpose=clock', 'transpose=cclock', 'hflip,vflip', 'hflip,vflip', 'transpose=clock', null])
  })

  it('tone-maps HLG footage through the sampled LUT, and refuses HDR it cannot match', () => {
    const hlg = probe(pts5994(3600), { matrix: 'bt2020', hdr: true, transfer: 'hlg', rotate: 'transpose=clock' })
    const g = buildDirectGraph(spec({ segments: [seg({ sourceTimeUs: 0 })] }), { m: { path: '/v/iphone.mov', probe: hlg } }, null, [], { m: { file: '/c/hlg.cube', smoothChroma: false } })
    expect(g.filter).toContain(
      ',transpose=clock,scale=flags=neighbor,format=yuv444p16le,mergeplanes=0x000102:gbrp16le,lut3d=file=/c/hlg.cube:interp=tetrahedral,scale=1920:1080:flags=bicubic:out_color_matrix=bt709:out_range=tv,format=yuv420p,setsar=1[s0]'
    )
    const smooth = buildDirectGraph(spec({ segments: [seg({ sourceTimeUs: 0 })] }), { m: { path: '/v/iphone.mov', probe: hlg } }, null, [], { m: { file: '/c/hlg.cube', smoothChroma: true } })
    expect(smooth.filter).toContain(',transpose=clock,scale=flags=bilinear,format=yuv444p16le,')
    const s = spec({ segments: [seg({ sourceTimeUs: 0 })] })
    expect(() => buildDirectGraph(s, { m: { path: '/v/a.mov', probe: hlg } }, null)).toThrow('HDR footage')
    expect(() => buildDirectGraph(s, { m: { path: '/v/a.mov', probe: { ...hlg, transfer: 'pq' } } }, null, [], { m: { file: '/c/hlg.cube', smoothChroma: false } })).toThrow('HDR footage')
    expect(() => buildDirectGraph(s, { m: { path: '/v/a.mov', probe: { ...hlg, fullRange: true } } }, null, [], { m: { file: '/c/hlg.cube', smoothChroma: false } })).toThrow('HDR footage')
  })

  it('blurs regions on the base, below the overlays, only in their frames', () => {
    const s = spec({
      segments: [seg({ sourceTimeUs: 0, frames: 90 })],
      overlays: [{ frames: 90, image: 0 }],
      blurStates: [{ stages: [{ image: 1, x: 10, y: 20, w: 300, h: 160, sigma: 32.4 }] }],
      blurs: [{ frames: 30, state: 0 }, { frames: 30, state: -1 }, { frames: 30, state: 0 }]
    })
    const g = buildDirectGraph(s, sources, '/c/ov.ffconcat', [], {}, ['/c/ov_0.png', '/c/ov_1.png'])
    const chains = g.filter.split(';')
    expect(chains).toContain('[base]split[bl0a][bl0b]')
    expect(chains).toContain('movie=filename=/c/ov_1.png,format=rgba,alphaextract[bl0m]')
    expect(chains.find((c) => c.startsWith('[bl0b]'))).toMatch(/^\[bl0b\]crop=300:160:10:20,scale=in_color_matrix=bt709:in_range=tv:out_range=pc.*,format=gbrp\[bl0c\]$/)
    expect(chains).toContain('[bl0c]gblur=sigma=32.400:steps=6[bl0g]')
    expect(chains).toContain('[bl0g][bl0m]alphamerge,scale=out_color_matrix=bt709:out_range=tv:flags=bicubic+accurate_rnd,format=yuva420p[bl0d]')
    expect(chains).toContain("[bl0a][bl0d]overlay=x=10:y=20:format=yuv420:eof_action=repeat:enable='between(n,0,29)+between(n,60,89)'[bl0]")
    expect(chains.find((c) => c.includes('[ov]overlay'))).toMatch(/^\[bl0\]\[ov\]overlay=/)
  })

  it('writes the LUT as a .cube file, red fastest', () => {
    const data = new Uint8Array(8 * 3).map((_, i) => (i % 3 === 0 ? (i / 3) * 30 : 255))
    const lines = hlgLutCube(2, data).trim().split('\n')
    expect(lines.slice(0, 4)).toEqual(['TITLE "CreatorLand HLG to SDR (Chromium)"', 'LUT_3D_SIZE 2', 'DOMAIN_MIN 0 0 0', 'DOMAIN_MAX 1 1 1'])
    expect(lines.length).toBe(4 + 8)
    expect(lines[5]).toBe('0.117647 1.000000 1.000000')
  })

  it('shows one frame for a still segment and overlays PNGs by frame count', () => {
    const s = spec({ segments: [seg({ still: true, frames: 45, sourceTimeUs: 1_000_000 })], overlays: [{ frames: 15, image: 0 }, { frames: 30, image: 1 }] })
    const g = buildDirectGraph(s, sources, '/c/overlays.ffconcat')
    expect(g.filter).toContain('trim=end_frame=1,loop=loop=-1:size=1,trim=end_frame=45,')
    expect(g.inputArgs.slice(-5)).toEqual(['concat', '-safe', '0', '-i', '/c/overlays.ffconcat'])
    expect(g.outLabel).toBe('comp')
    expect(g.filter).toContain('[base][ov]overlay=')
    expect(g.filter).toContain('trim=end_frame=45[comp]')
    expect(overlayConcatList(s, ['/c/a.png', "/c/it's.png"]).split('\n')).toEqual([
      'ffconcat version 1.0',
      "file '/c/a.png'",
      'option framerate 60000/1001',
      'duration 0.250250',
      "file '/c/it'\\''s.png'",
      'option framerate 60000/1001',
      'duration 0.500500',
      "file '/c/it'\\''s.png'",
      'option framerate 60000/1001',
      ''
    ])
  })
})

describe('streamRotation', () => {
  it('reads the display matrix, or the rotate tag of older ffprobe builds', () => {
    expect(streamRotation({})).toBe(0)
    expect(streamRotation({ side_data_list: [{}, { rotation: -90 }] })).toBe(-90)
    expect(streamRotation({ side_data_list: [{ rotation: '90' }], tags: { rotate: '270' } })).toBe(90)
    // iPhone portrait on an old ffprobe: rotate=90 (clockwise) = display rotation -90.
    expect(streamRotation({ tags: { rotate: '90' } })).toBe(-90)
    expect(rotationFilter(streamRotation({ tags: { rotate: '90' } }))).toBe('transpose=clock')
  })
})

describe('refineSegments', () => {
  it('leaves ordinary cuts alone', () => {
    const s = spec({ segments: [seg({ sourceTimeUs: 2_345_678, frames: 600 })] })
    expect(refineSegments(s, { m: { probe: probe(pts5994(3600)) } })).toEqual(s.segments)
  })

  it('splits where a source frame sits exactly on a seek target (59.94 fps footage at 30 fps, 1 s in)', () => {
    // Output frame 30 seeks to 1.001 s, which is exactly frame 60's time; in double
    // arithmetic (1 + 0.001) × 1e6 truncates to 1000999, so the preview shows frame 59.
    const s = spec({ fps: 30, segments: [seg({ frames: 90 })] })
    const out = refineSegments(s, { m: { probe: probe(pts5994(3600)) } })
    expect(out.map((x) => [x.startFrame, x.frames])).toEqual([
      [0, 30],
      [30, 60]
    ])
    expect(out.reduce((n, x) => n + x.frames, 0)).toBe(90)
  })
})

describe('frameSequenceExpr', () => {
  it('reproduces every frame of a follow-cam path with a few linear runs', () => {
    // Piecewise-linear pan (linear keyframes every ~0.4 s at 30 fps), rounded to pixels like placementFilters does.
    const keys = [0, 12, 30, 41, 77, 90, 140, 200]
    const vals = [-1100, -900, -950, -400, -380, -2000, -2100, -1500]
    const xs: number[] = []
    for (let n = 0; n < 200; n++) {
      const j = keys.findIndex((k, i) => n >= k && n < (keys[i + 1] ?? Infinity))
      const t = (n - keys[j]) / ((keys[j + 1] ?? keys[j] + 1) - keys[j])
      xs.push(-Math.round(vals[j] + (vals[j + 1] - vals[j]) * t))
    }
    const e = frameSequenceExpr(xs)
    expect(xs.map((_, n) => evalFrameSequenceExpr(e, n))).toEqual(xs)
    expect((e.match(/floor\(/g) ?? []).length).toBeLessThanOrEqual(2 * keys.length)
    expect(frameSequenceExpr([5, 5, 5])).toBe('5')
  })

  it('places a follow-cam segment: scaled to its box, then a moving crop', () => {
    const spec: DirectSpec = {
      width: 1080,
      height: 1920,
      fps: 30,
      segments: [{ kind: 'video', mediaId: 'm', startFrame: 0, frames: 3, sourceTimeUs: 0, sourceWidth: 1920, sourceHeight: 1080, place: { w: 3413.333 / 1080, h: 1, x: [-1, -1.01, -1.02], y: [0, 0, 0], background: '#102030' } }],
      overlays: []
    }
    const g = buildDirectGraph(spec, { m: { path: '/v.mp4', probe: { ptsUs: Float64Array.from([0, 33333, 66667]), rotate: '', matrix: 'bt709', fullRange: false, hdr: false } } }, null)
    expect(g.filter).toContain('scale=3413:1920:flags=bicubic')
    expect(g.filter).toMatch(/crop=w=1080:h=1920:x=.*:exact=1/)
    // Covers the canvas: no padding, no background.
    expect(g.filter).not.toMatch(/\bpad=/)
    expect(g.filter).not.toContain('0x102030')
    const { filters, bars } = placementFilters({ w: 1, h: 0.3, x: [0], y: [0.35], background: '#102030' }, 1, 1080, 1920, 1080, 576)
    expect(bars).toBe(true)
    expect(filters[1]).toBe('pad=w=1080:h=1920:x=0:y=672:color=black@0')
  })
})
