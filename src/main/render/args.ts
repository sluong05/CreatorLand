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

/**
 * EX-029: FFmpeg arguments that keep a frame-by-frame export's RGBA frames
 * losslessly (FFV1, BGRA = a pure byte swizzle of RGBA, so decoding with
 * `storedFramesReadArgs` gives back the exact bytes the renderer produced).
 */
export function storedFramesArgs(width: number, height: number, fps: number, file: string): string[] {
  return [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-r', fpsRational(fps), '-i', 'pipe:0',
    '-c:v', 'ffv1', '-level', '3', '-slices', '16', '-threads', '4', '-g', '1', '-pix_fmt', 'bgra',
    '-f', 'matroska', file
  ]
}

/** Decode a `storedFramesArgs` file back to raw RGBA on stdout. */
export function storedFramesReadArgs(file: string): string[] {
  return ['-hide_banner', '-loglevel', 'error', '-i', file, '-map', '0:v:0', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1']
}
