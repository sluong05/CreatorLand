/** EXIF orientation of still image files (PH-026), read from their first bytes (core/media/exif.ts). */
import { open } from 'node:fs/promises'
import { EXIF_SCAN_BYTES, exifOrientation } from '../../core/media/exif'

/** EXIF orientation (1..8) of a still image file, or null (unreadable / no tag). */
export async function imageOrientation(path: string): Promise<number | null> {
  try {
    const fh = await open(path, 'r')
    try {
      const buf = new Uint8Array(EXIF_SCAN_BYTES)
      const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
      return exifOrientation(buf.subarray(0, bytesRead))
    } finally {
      await fh.close()
    }
  } catch {
    return null
  }
}
