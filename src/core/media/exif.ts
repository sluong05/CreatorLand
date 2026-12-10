/**
 * EXIF orientation of still images (PH-026). Phones store portrait photos as
 * landscape pixels plus an Orientation tag; Chromium draws them upright, but
 * FFmpeg (posters, AI decoding) and ffprobe's width/height do not, so the
 * import reads the tag itself. Pure: works on the first bytes of a file.
 *
 * Orientation values (TIFF/EXIF): 1 normal, 2 mirrored, 3 180°, 4 flipped,
 * 5 transposed, 6 90° clockwise, 7 transverse, 8 90° counter-clockwise.
 */

/** How many leading bytes of a file to read to find the tag. */
export const EXIF_SCAN_BYTES = 256 * 1024

/** Orientation (1..8) from a TIFF block (starting at its byte-order mark), or null. */
function fromTiff(b: Uint8Array, start: number): number | null {
  if (start + 8 > b.length) return null
  const le = b[start] === 0x49 && b[start + 1] === 0x49
  const be = b[start] === 0x4d && b[start + 1] === 0x4d
  if (!le && !be) return null
  const u16 = (o: number) => (le ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1])
  const u32 = (o: number) => (le ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 0x1000000 : b[o] * 0x1000000 + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]))
  if (u16(start + 2) !== 42) return null
  const ifd = start + u32(start + 4)
  if (ifd + 2 > b.length) return null
  const n = u16(ifd)
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12
    if (e + 12 > b.length) return null
    if (u16(e) !== 0x0112) continue
    const v = u16(e + 8)
    return v >= 1 && v <= 8 ? v : null
  }
  return null
}

/** EXIF orientation (1..8) of a JPEG, PNG (eXIf), WebP (EXIF chunk) or TIFF file's leading bytes; null when absent. */
export function exifOrientation(b: Uint8Array): number | null {
  if (b.length < 12) return null
  // JPEG: walk the markers up to the image data.
  if (b[0] === 0xff && b[1] === 0xd8) {
    let o = 2
    while (o + 4 <= b.length) {
      if (b[o] !== 0xff) return null
      const marker = b[o + 1]
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
        o += 2
        continue
      }
      if (marker === 0xda || marker === 0xd9) return null
      const len = (b[o + 2] << 8) | b[o + 3]
      if (len < 2) return null
      // APP1 "Exif\0\0"
      if (marker === 0xe1 && b[o + 4] === 0x45 && b[o + 5] === 0x78 && b[o + 6] === 0x69 && b[o + 7] === 0x66 && b[o + 8] === 0 && b[o + 9] === 0) {
        const v = fromTiff(b, o + 10)
        if (v) return v
      }
      o += 2 + len
    }
    return null
  }
  // PNG: eXIf chunk holds a bare TIFF block.
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    let o = 8
    while (o + 8 <= b.length) {
      const len = b[o] * 0x1000000 + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3])
      const type = String.fromCharCode(b[o + 4], b[o + 5], b[o + 6], b[o + 7])
      if (type === 'eXIf') return fromTiff(b, o + 8)
      if (type === 'IDAT' || type === 'IEND') return null
      o += 12 + len
    }
    return null
  }
  // WebP: RIFF container with an EXIF chunk (optionally "Exif\0\0" prefixed).
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
    let o = 12
    while (o + 8 <= b.length) {
      const type = String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3])
      const len = b[o + 4] | (b[o + 5] << 8) | (b[o + 6] << 16) | (b[o + 7] * 0x1000000)
      if (type === 'EXIF') return fromTiff(b, b[o + 8] === 0x45 && b[o + 9] === 0x78 ? o + 14 : o + 8)
      o += 8 + len + (len & 1)
    }
    return null
  }
  // Bare TIFF.
  return fromTiff(b, 0)
}

/** Display rotation (0/90/180/270) an orientation implies: 90/270 swap width and height. */
export function orientationRotation(o: number | null | undefined): number {
  return o === 6 || o === 5 ? 90 : o === 8 || o === 7 ? 270 : o === 3 || o === 4 ? 180 : 0
}

/** FFmpeg filters that turn a decoded (stored-orientation) picture upright; '' when upright already. */
export function orientationFilter(o: number | null | undefined): string {
  switch (o) {
    case 2:
      return 'hflip'
    case 3:
      return 'hflip,vflip'
    case 4:
      return 'vflip'
    case 5:
      return 'transpose=0'
    case 6:
      return 'transpose=1'
    case 7:
      return 'transpose=3'
    case 8:
      return 'transpose=2'
    default:
      return ''
  }
}
