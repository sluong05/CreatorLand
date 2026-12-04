# CreatorLand development plan

Goal: a reliable, fully offline CapCut-style editor for macOS. Function before decoration;
every phase is tested before it is called done (see CHECKLIST.md).

## Technology decisions

| Choice | Why |
| --- | --- |
| Electron + React + TypeScript + Vite (electron-vite) | Requested stack; mature, macOS-native menus/dialogs, fast UI iteration. |
| FFmpeg/ffprobe bundled via `ffmpeg-static` / `@ffprobe-installer/ffprobe` | Works offline, no system install; per-arch binary (Apple Silicon / Intel). VideoToolbox HW encoders available on macOS. |
| Integer-microsecond timeline, normalized canvas coordinates | Exact cuts/adjacency; layouts survive aspect-ratio changes. |
| zustand + immer snapshot history | Cheap structural-sharing undo/redo, framework-agnostic and unit-testable. |
| One composition resolver for preview and export | Guarantees exported video matches preview. |
| Canvas 2D now → WebGL compositor in phase 4/5 | Canvas is enough for the shell; WebGL is needed for blend modes + chroma key + color adjustments at 60fps on multiple layers. |

## Phases and work streams

Phase 1 is done in this thread. After it, the remaining work splits into parallel threads
that build against `docs/ARCHITECTURE.md`. Dependencies are noted; threads should coordinate
through the shared model rather than editing each other's modules.

1. **Foundation and workspace** (done): scaffold, security, IPC, bundled FFmpeg, data model,
   operations, undo/redo store, composition resolver, workspace shell, tests.
2. **Media import, library and project saving** (stream A):
   thumbnails/waveforms with disk cache, metadata panel, folders, rename, filter, preview
   of single media, relink missing files, HEIC conversion, proxy generation (background
   FFmpeg workers), project dashboard (new/open/rename/duplicate/delete/recent/templates),
   save/save as, autosave, crash recovery, package project with media.
3. **Functional multitrack timeline** (stream B): marquee select, ripple edit modes,
   snapping polish, marker editing, track reorder by drag, frame-accurate navigation,
   thumbnails/waveforms on clips (consumes stream A's caches), group drag, keyboard nudge,
   separate audio from video, freeze frame, speed UI.
4. **Synchronized video/audio preview** (stream C): video frame decoding at `sourceTime`
   (HTMLVideoElement pool or WebCodecs), audio-clock transport with Web Audio mixing from
   `resolveAudio`, master volume + level meters, preview quality/resolution, proxies.
5. **Visual layering and transforms** (stream C after 4, or D): WebGL compositor, on-canvas
   selection of overlapping layers, bounding boxes with resize/rotate handles, guides and
   snapping, safe areas/grid, crop UI, masks, blend modes, borders/shadows/radius, chroma key,
   blurred-video canvas background.
6. **Reliable export** (stream E): offscreen render using the preview compositor, FFmpeg
   encode (H.264/HEVC/ProRes/VP9, VideoToolbox), audio mixdown, ranges, queue, progress/ETA,
   cancel, history, audio-only and frame exports. Parity tests: render frames in preview and
   export and compare.
7. **Keyframes, text, transitions and effects** (stream F): keyframe editor UI, text styling
   and templates, fonts list (local fonts), SRT import/export, shapes, transitions library,
   effects/filters with presets.
8. **Advanced audio and performance** (stream G): EQ, denoise, normalize, pitch, ducking,
   voice-over recording, long-project performance (virtualized timeline, caches, workers).
9. **Testing, refinement and macOS packaging**: signing-free DMG, icon, crash reporting to a
   local log, full regression pass, the tennis-match scenario end to end.

Suggested parallel start after phase 1: A (media + persistence), B (timeline), C (preview),
F-text (text/graphics UI). Export (E) starts once C has a compositor API, since it reuses it.

## Open questions for Steven

1. Is a self-signed/unsigned app fine (right-click → Open on first launch), or do you have an
   Apple Developer ID for signing/notarizing?
2. Which Mac do you have (Apple Silicon or Intel)? The bundled FFmpeg is per-architecture;
   we can ship a universal build if you need both.
3. Where should projects live by default? Proposal: `~/Movies/CreatorLand/Projects`, with
   caches in `~/Library/Caches/CreatorLand`.
4. Background removal (spec §6) needs a local ML model (~40–170 MB). OK to bundle one
   (e.g. a U²-Net/MODNet ONNX model run locally), or keep it optional/download-on-request?
