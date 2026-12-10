import { describe, expect, it } from 'vitest'
import { exifOrientation, orientationFilter, orientationRotation } from '@core/media/exif'

/** A TIFF block with only an Orientation entry. */
function tiff(o: number, le = true): number[] {
  const u16 = (v: number) => (le ? [v & 255, v >> 8] : [v >> 8, v & 255])
  const u32 = (v: number) => (le ? [v & 255, (v >> 8) & 255, (v >> 16) & 255, v >>> 24] : [v >>> 24, (v >> 16) & 255, (v >> 8) & 255, v & 255])
  return [...(le ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(8), ...u16(2), ...u16(0x010f), ...u16(2), ...u32(1), ...u32(0), ...u16(0x0112), ...u16(3), ...u32(1), ...u16(o), 0, 0, ...u32(0)]
}

function jpeg(o: number, le = true): Uint8Array {
  const app0 = [0xff, 0xe0, 0, 16, ...Array.from('JFIF\0', (c) => c.charCodeAt(0)), 1, 1, 0, 0, 1, 0, 1, 0, 0]
  const body = [...Array.from('Exif\0\0', (c) => c.charCodeAt(0)), ...tiff(o, le)]
  return new Uint8Array([0xff, 0xd8, ...app0, 0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255, ...body, 0xff, 0xda, 0, 2])
}

describe('EXIF orientation (PH-026)', () => {
  it('reads the tag from JPEG (both byte orders), PNG eXIf and WebP EXIF chunks', () => {
    for (const o of [1, 3, 6, 8]) {
      expect(exifOrientation(jpeg(o))).toBe(o)
      expect(exifOrientation(jpeg(o, false))).toBe(o)
    }
    const t = tiff(6)
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, ...Array.from('IHDR', (c) => c.charCodeAt(0)), ...new Array(13).fill(0), 0, 0, 0, 0, 0, 0, 0, t.length, ...Array.from('eXIf', (c) => c.charCodeAt(0)), ...t, 0, 0, 0, 0])
    expect(exifOrientation(png)).toBe(6)
    const webp = new Uint8Array([...Array.from('RIFF', (c) => c.charCodeAt(0)), 0, 0, 0, 0, ...Array.from('WEBP', (c) => c.charCodeAt(0)), ...Array.from('EXIF', (c) => c.charCodeAt(0)), t.length, 0, 0, 0, ...t])
    expect(exifOrientation(webp)).toBe(6)
  })
  it('is null without a tag, for truncated or bogus data', () => {
    expect(exifOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2, 0, 0, 0, 0, 0, 0]))).toBeNull()
    expect(exifOrientation(jpeg(6).subarray(0, 40))).toBeNull()
    expect(exifOrientation(new Uint8Array(64))).toBeNull()
    expect(exifOrientation(jpeg(9))).toBeNull()
  })
  it('maps orientations to a display rotation and FFmpeg filters', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(orientationRotation)).toEqual([0, 0, 180, 180, 90, 90, 270, 270])
    expect(orientationFilter(6)).toBe('transpose=1')
    expect(orientationFilter(8)).toBe('transpose=2')
    expect(orientationFilter(1)).toBe('')
    expect(orientationFilter(null)).toBe('')
  })
})
