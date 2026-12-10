/** FFmpeg arguments for render cache files (PF-006). */
import { fpsRational } from '../../shared/export'

/**
 * FFmpeg arguments that store one rendered segment for preview playback:
 * the export's RGB → BT.709 conversion, H.264 with short GOPs (fast exact
 * seeks while paused) and no B-frames, frame i at i / fps.
 */
export function previewSegmentArgs(width: number, height: number, fps: number, file: string): string[] {
  const gop = String(Math.max(1, Math.round(fps / 2)))
  return [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-r', fpsRational(fps), '-i', 'pipe:0',
    '-vf', 'scale=w=trunc(iw/2)*2:h=trunc(ih/2)*2:out_color_matrix=bt709:out_range=tv:flags=bicubic,format=yuv420p',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', '-g', gop, '-bf', '0',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-movflags', '+faststart', '-an', '-f', 'mp4', file
  ]
}
