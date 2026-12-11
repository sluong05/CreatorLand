/**
 * The iOS side of the app: a Capacitor plugin written in Swift
 * (ios/App/App/CLNativePlugin.swift) that does what the Electron main process
 * does on the Mac, with Apple's frameworks instead of FFmpeg:
 *
 *  - pickMedia      Photos picker (PHPicker); copies the picked files into
 *                   Documents/Media so they stay readable (originals are never written)
 *  - probe          AVFoundation metadata, same shape as the desktop's ffprobe result
 *  - decodeAudio    AVAssetReader → 48 kHz stereo s16le PCM file in Caches/pcm
 *                   (the format main/media/audioPcm.ts produces on the Mac)
 *  - open/write/closeOutput  export file written in chunks at byte positions
 *  - saveToPhotos   PHPhotoLibrary
 *
 * Files are read by the web view through Capacitor's file URLs, which support
 * Range requests (the sequential WebCodecs decoder reads sample tables that way).
 */
import { Capacitor, registerPlugin } from '@capacitor/core'

export interface PickedFile {
  path: string
  name: string
}

export interface NativeProbe {
  kind: 'video' | 'image' | 'audio'
  /** µs */
  duration: number
  width?: number
  height?: number
  fps?: number
  hasVideo: boolean
  hasAudio: boolean
  videoCodec?: string
  audioCodec?: string
  sampleRate?: number
  channels?: number
  rotation?: number
  /** EXIF orientation of a still (2..8). */
  orientation?: number
  fileSize: number
  fileMtimeMs: number
}

export interface CLNativePlugin {
  /** Where the app keeps its files now (the container path changes when the app is updated). */
  paths(): Promise<{ documents: string; caches: string }>
  pickMedia(): Promise<{ files: PickedFile[] }>
  probe(o: { path: string }): Promise<NativeProbe>
  decodeAudio(o: { path: string }): Promise<{ pcmPath: string | null; frames: number }>
  openOutput(o: { name: string }): Promise<{ path: string }>
  writeOutput(o: { path: string; position: number; data: string }): Promise<void>
  closeOutput(o: { path: string }): Promise<{ size: number }>
  saveToPhotos(o: { path: string }): Promise<void>
  removeFile(o: { path: string }): Promise<void>
}

export const CLNative = registerPlugin<CLNativePlugin>('CLNative')

export const isNativeApp = Capacitor.isNativePlatform()

/** URL the web view can load / fetch (with Range) for an app file. */
export function nativeFileUrl(path: string): string {
  return Capacitor.convertFileSrc(path)
}
