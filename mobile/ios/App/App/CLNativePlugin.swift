import Foundation
import Capacitor
import AVFoundation
import CoreMedia
import ImageIO
import Photos
import PhotosUI
import UIKit
import UniformTypeIdentifiers

/// The iPhone counterpart of the Mac app's Electron main process (see mobile/src/platform/native.ts):
/// Photos picker, media probing, audio decoding to the shared PCM format, export file
/// writing and saving to Photos. Apple frameworks replace FFmpeg here.
@objc(CLNativePlugin)
public class CLNativePlugin: CAPPlugin, CAPBridgedPlugin, PHPickerViewControllerDelegate {
    public let identifier = "CLNativePlugin"
    public let jsName = "CLNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "paths", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pickMedia", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "probe", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "decodeAudio", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openOutput", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "writeOutput", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "closeOutput", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveToPhotos", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "removeFile", returnType: CAPPluginReturnPromise)
    ]

    private var pickCall: CAPPluginCall?
    /// Export files being written; all file I/O for them runs on `io` in call order.
    private var outputs: [String: FileHandle] = [:]
    private let io = DispatchQueue(label: "com.creatorland.mobile.io")
    private let fm = FileManager.default

    private var documents: URL { fm.urls(for: .documentDirectory, in: .userDomainMask)[0] }
    private var caches: URL { fm.urls(for: .cachesDirectory, in: .userDomainMask)[0] }

    private func folder(_ base: URL, _ name: String) -> URL {
        let dir = base.appendingPathComponent(name, isDirectory: true)
        try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    /// `dir/name.ext`, or `dir/name 2.ext` … if taken.
    private func unique(_ dir: URL, _ name: String, _ ext: String) -> URL {
        let clean = name.replacingOccurrences(of: "/", with: "-")
        var url = dir.appendingPathComponent(clean).appendingPathExtension(ext)
        var n = 2
        while fm.fileExists(atPath: url.path) {
            url = dir.appendingPathComponent("\(clean) \(n)").appendingPathExtension(ext)
            n += 1
        }
        return url
    }

    // MARK: - Paths

    @objc func paths(_ call: CAPPluginCall) {
        call.resolve(["documents": documents.path, "caches": caches.path])
    }

    // MARK: - Photos picker

    @objc func pickMedia(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            var config = PHPickerConfiguration()
            config.selectionLimit = 0
            config.selection = .ordered
            config.filter = .any(of: [.videos, .images])
            // The original file (e.g. HEVC from the camera), not a transcoded copy.
            config.preferredAssetRepresentationMode = .current
            let picker = PHPickerViewController(configuration: config)
            picker.delegate = self
            self.pickCall = call
            guard let vc = self.bridge?.viewController else {
                call.reject("No view to present the picker from")
                return
            }
            vc.present(picker, animated: true)
        }
    }

    public func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard let call = pickCall else { return }
        pickCall = nil
        if results.isEmpty {
            call.resolve(["files": []])
            return
        }
        let dir = folder(documents, "Media")
        var files = [[String: String]?](repeating: nil, count: results.count)
        let lock = NSLock()
        let group = DispatchGroup()
        for (i, result) in results.enumerated() {
            let provider = result.itemProvider
            let type: UTType
            if provider.hasItemConformingToTypeIdentifier(UTType.movie.identifier) {
                type = .movie
            } else if provider.hasItemConformingToTypeIdentifier(UTType.jpeg.identifier) {
                type = .jpeg // HEIC photos come as JPEG, which every part of the app decodes
            } else if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
                type = .image
            } else {
                continue
            }
            group.enter()
            provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in
                defer { group.leave() }
                guard let url = url else { return }
                // The provided file is deleted when this handler returns: copy it now.
                let base = provider.suggestedName ?? url.deletingPathExtension().lastPathComponent
                let ext = url.pathExtension.isEmpty ? (type == .movie ? "mov" : "jpg") : url.pathExtension
                let dest = self.unique(dir, base, ext)
                do {
                    try self.fm.copyItem(at: url, to: dest)
                    lock.lock()
                    files[i] = ["path": dest.path, "name": dest.lastPathComponent]
                    lock.unlock()
                } catch {
                    // Skipped; the JS side reports what was imported.
                }
            }
        }
        group.notify(queue: .main) {
            call.resolve(["files": files.compactMap { $0 }])
        }
    }

    // MARK: - Probe

    @objc func probe(_ call: CAPPluginCall) {
        guard let path = call.getString("path") else {
            call.reject("path is required")
            return
        }
        let url = URL(fileURLWithPath: path)
        let attrs = try? fm.attributesOfItem(atPath: path)
        let size = (attrs?[.size] as? NSNumber)?.doubleValue ?? 0
        let mtime = ((attrs?[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0) * 1000
        let base: [String: Any] = ["fileSize": size, "fileMtimeMs": mtime]

        if let t = UTType(filenameExtension: url.pathExtension), t.conforms(to: .image) {
            guard let src = CGImageSourceCreateWithURL(url as CFURL, nil),
                  let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any] else {
                call.reject("Could not read this photo")
                return
            }
            var out = base
            out["kind"] = "image"
            out["duration"] = 0
            out["width"] = props[kCGImagePropertyPixelWidth] as? Int ?? 0
            out["height"] = props[kCGImagePropertyPixelHeight] as? Int ?? 0
            out["hasVideo"] = true
            out["hasAudio"] = false
            if let o = props[kCGImagePropertyOrientation] as? Int, o != 1 { out["orientation"] = o }
            call.resolve(out)
            return
        }

        Task {
            do {
                let asset = AVURLAsset(url: url)
                let duration = try await asset.load(.duration)
                let video = try await asset.loadTracks(withMediaType: .video)
                let audio = try await asset.loadTracks(withMediaType: .audio)
                if video.isEmpty && audio.isEmpty {
                    call.reject("This file has no video or audio")
                    return
                }
                var out = base
                out["duration"] = Int((duration.seconds * 1_000_000).rounded())
                out["hasVideo"] = !video.isEmpty
                out["hasAudio"] = !audio.isEmpty
                out["kind"] = video.isEmpty ? "audio" : "video"
                if let v = video.first {
                    let (natural, transform, fps, formats) = try await v.load(.naturalSize, .preferredTransform, .nominalFrameRate, .formatDescriptions)
                    out["width"] = Int(abs(natural.width).rounded())
                    out["height"] = Int(abs(natural.height).rounded())
                    if fps > 0 { out["fps"] = Double(fps) }
                    // Same convention as ffprobe on the Mac (a portrait iPhone clip reports 270).
                    let deg = Int((atan2(transform.b, transform.a) * 180 / .pi).rounded())
                    let rotation = (((360 - deg) % 360) + 360) % 360
                    if rotation != 0 { out["rotation"] = rotation }
                    if let f = formats.first { out["videoCodec"] = Self.codecName(CMFormatDescriptionGetMediaSubType(f)) }
                }
                if let a = audio.first {
                    let formats = try await a.load(.formatDescriptions)
                    if let f = formats.first, let asbd = CMAudioFormatDescriptionGetStreamBasicDescription(f)?.pointee {
                        out["sampleRate"] = asbd.mSampleRate
                        out["channels"] = Int(asbd.mChannelsPerFrame)
                        out["audioCodec"] = Self.codecName(asbd.mFormatID)
                    }
                }
                call.resolve(out)
            } catch {
                call.reject("Could not read this file: \(error.localizedDescription)")
            }
        }
    }

    /// ffprobe-style codec names for the common cases, else the four-character code.
    private static func codecName(_ code: FourCharCode) -> String {
        switch code {
        case kCMVideoCodecType_H264: return "h264"
        case kCMVideoCodecType_HEVC, kCMVideoCodecType_HEVCWithAlpha: return "hevc"
        case kCMVideoCodecType_AppleProRes422, kCMVideoCodecType_AppleProRes4444, kCMVideoCodecType_AppleProRes422HQ, kCMVideoCodecType_AppleProRes422LT, kCMVideoCodecType_AppleProRes422Proxy: return "prores"
        case kAudioFormatMPEG4AAC: return "aac"
        case kAudioFormatLinearPCM: return "pcm"
        case kAudioFormatAppleLossless: return "alac"
        case kAudioFormatMPEGLayer3: return "mp3"
        default:
            let bytes = [24, 16, 8, 0].map { UInt8((code >> $0) & 0xff) }
            return String(bytes: bytes, encoding: .ascii)?.trimmingCharacters(in: .whitespaces) ?? "\(code)"
        }
    }

    // MARK: - Audio → PCM (48 kHz, stereo, s16le, interleaved; like the Mac's PCM cache)

    @objc func decodeAudio(_ call: CAPPluginCall) {
        guard let path = call.getString("path") else {
            call.reject("path is required")
            return
        }
        let dir = folder(caches, "pcm")
        Task.detached(priority: .userInitiated) {
            do {
                let r = try await CLNativePlugin.decode(URL(fileURLWithPath: path), into: dir)
                var res: [String: Any] = ["frames": r.frames]
                if let p = r.path { res["pcmPath"] = p } else { res["pcmPath"] = NSNull() }
                call.resolve(res)
            } catch {
                call.reject("Could not decode the audio: \(error.localizedDescription)")
            }
        }
    }

    private static func decode(_ url: URL, into dir: URL) async throws -> (path: String?, frames: Int) {
        let fm = FileManager.default
        let asset = AVURLAsset(url: url)
        guard let track = try await asset.loadTracks(withMediaType: .audio).first else { return (nil, 0) }
        let attrs = try? fm.attributesOfItem(atPath: url.path)
        let size = (attrs?[.size] as? NSNumber)?.int64Value ?? 0
        let mtime = Int64(((attrs?[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0) * 1000)
        let key = url.lastPathComponent.unicodeScalars.map { CharacterSet.alphanumerics.contains($0) ? String($0) : "_" }.joined()
        let out = dir.appendingPathComponent("\(key)-\(size)-\(mtime).s16")
        if let s = (try? fm.attributesOfItem(atPath: out.path))?[.size] as? NSNumber {
            return (out.path, s.intValue / 4)
        }
        let reader = try AVAssetReader(asset: asset)
        let settings: [String: Any] = [
            AVFormatIDKey: kAudioFormatLinearPCM,
            AVSampleRateKey: 48_000,
            AVNumberOfChannelsKey: 2,
            AVLinearPCMBitDepthKey: 16,
            AVLinearPCMIsFloatKey: false,
            AVLinearPCMIsBigEndianKey: false,
            AVLinearPCMIsNonInterleaved: false
        ]
        let output = AVAssetReaderTrackOutput(track: track, outputSettings: settings)
        output.alwaysCopiesSampleData = false
        reader.add(output)
        guard reader.startReading() else { throw reader.error ?? NSError(domain: "CreatorLand", code: 1) }
        let tmp = out.appendingPathExtension("part")
        fm.createFile(atPath: tmp.path, contents: nil)
        let fh = try FileHandle(forWritingTo: tmp)
        var frames = 0
        var first = true
        while let sb = output.copyNextSampleBuffer() {
            if first {
                first = false
                // Sample N must be source time N/48000: pad audio that starts late with silence.
                let pts = CMSampleBufferGetPresentationTimeStamp(sb).seconds
                if pts.isFinite && pts > 0.0005 {
                    let pad = Int((pts * 48_000).rounded())
                    try fh.write(contentsOf: Data(count: pad * 4))
                    frames += pad
                }
            }
            guard let bb = CMSampleBufferGetDataBuffer(sb) else { continue }
            let len = CMBlockBufferGetDataLength(bb)
            var data = Data(count: len)
            let status = data.withUnsafeMutableBytes { CMBlockBufferCopyDataBytes(bb, atOffset: 0, dataLength: len, destination: $0.baseAddress!) }
            if status != kCMBlockBufferNoErr { continue }
            try fh.write(contentsOf: data)
            frames += len / 4
        }
        try fh.close()
        if reader.status == .failed {
            try? fm.removeItem(at: tmp)
            throw reader.error ?? NSError(domain: "CreatorLand", code: 2)
        }
        try? fm.removeItem(at: out)
        try fm.moveItem(at: tmp, to: out)
        return (out.path, frames)
    }

    // MARK: - Export file

    @objc func openOutput(_ call: CAPPluginCall) {
        let name = call.getString("name") ?? "CreatorLand.mp4"
        let url = URL(fileURLWithPath: name)
        let dest = unique(folder(documents, "Exports"), url.deletingPathExtension().lastPathComponent, url.pathExtension.isEmpty ? "mp4" : url.pathExtension)
        io.async {
            self.fm.createFile(atPath: dest.path, contents: nil)
            guard let fh = try? FileHandle(forWritingTo: dest) else {
                call.reject("Could not create the export file")
                return
            }
            self.outputs[dest.path] = fh
            call.resolve(["path": dest.path])
        }
    }

    @objc func writeOutput(_ call: CAPPluginCall) {
        guard let path = call.getString("path"), let b64 = call.getString("data"), let data = Data(base64Encoded: b64) else {
            call.reject("path and data are required")
            return
        }
        let position = UInt64(max(0, call.getDouble("position") ?? 0))
        io.async {
            guard let fh = self.outputs[path] else {
                call.reject("The export file is not open")
                return
            }
            do {
                try fh.seek(toOffset: position)
                try fh.write(contentsOf: data)
                call.resolve()
            } catch {
                call.reject("Could not write the export: \(error.localizedDescription)")
            }
        }
    }

    @objc func closeOutput(_ call: CAPPluginCall) {
        guard let path = call.getString("path") else {
            call.reject("path is required")
            return
        }
        io.async {
            try? self.outputs[path]?.close()
            self.outputs[path] = nil
            let size = ((try? self.fm.attributesOfItem(atPath: path))?[.size] as? NSNumber)?.doubleValue ?? 0
            call.resolve(["size": size])
        }
    }

    @objc func removeFile(_ call: CAPPluginCall) {
        guard let path = call.getString("path") else {
            call.reject("path is required")
            return
        }
        io.async {
            try? self.outputs[path]?.close()
            self.outputs[path] = nil
            try? self.fm.removeItem(atPath: path)
            call.resolve()
        }
    }

    @objc func saveToPhotos(_ call: CAPPluginCall) {
        guard let path = call.getString("path") else {
            call.reject("path is required")
            return
        }
        PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
            guard status == .authorized || status == .limited else {
                call.reject("CreatorLand isn't allowed to add to Photos. Turn it on in Settings > Privacy & Security > Photos.")
                return
            }
            PHPhotoLibrary.shared().performChanges({
                PHAssetCreationRequest.creationRequestForAssetFromVideo(atFileURL: URL(fileURLWithPath: path))
            }) { ok, error in
                if ok { call.resolve() } else { call.reject("Could not save to Photos: \(error?.localizedDescription ?? "unknown error")") }
            }
        }
    }
}
