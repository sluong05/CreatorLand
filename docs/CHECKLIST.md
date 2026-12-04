# CreatorLand development checklist

Legend: ✅ done **and tested** · 🟡 partially implemented (details say what is missing or untested) · ⬜ not implemented

"Tested" means covered by an automated test (`npm test` unit tests or `npm run test:e2e`, which
drives the real Electron app) unless noted as a manual check. Tests run on Linux in CI-like
conditions; items that need a real Mac to verify are marked 🟡 until checked on macOS.

Last updated: phase 3 (timeline, §4 and §16), merged with the keyframe animation system.

## 1. Local desktop application

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Electron + React + TypeScript + Vite app | ✅ | `npm run build`, `npm run dev`, e2e launches the built app |
| Secure renderer (context isolation, sandbox, no Node/fs/shell) | ✅ | e2e asserts no `require`/`process` in renderer; only `window.creatorland` exposed |
| Media served only for user-chosen files | ✅ | e2e: `/etc/passwd` via clmedia:// → 403; Range requests → 206 |
| FFmpeg/ffprobe bundled, run without a shell | ✅ | unit test probes real generated video/image/audio with bundled binaries |
| Works offline, no telemetry/accounts | ✅ | No network code; CSP forbids remote origins |
| Launch like a normal Mac app (.app / DMG) | 🟡 | `electron-builder.yml` written; packaging not yet run on a Mac (phase 9) |
| Never modifies original media | 🟡 | Nothing writes to media paths (by design); export refuses an imported file as output (e2e) |

## 2. User interface

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Dark CapCut-inspired workspace, original branding | ✅ | Screenshot review in e2e run |
| Top toolbar: project name (rename), undo, redo | ✅ | e2e: undo/redo buttons and labels |
| Toolbar: save, settings, export buttons | 🟡 | Save and Export work (e2e); settings still shows a phase notice |
| Left panel tabs: media, audio, text, transitions, effects, filters | 🟡 | Media/Audio/Text work (Text: presets, templates, shapes, subtitles); Transitions/Effects/Filters are placeholders (phase 7) |
| Center preview canvas | ✅ | Real video frames, images, text, shapes; e2e checks exact decoded frames on the canvas |
| Right properties panel | 🟡 | Transform, opacity, fit, flip, text content/size/color, volume, enable, project settings |
| Bottom multitrack timeline | ✅ | See section 4 for details |
| Resizable panels (persisted) | ✅ | e2e drags the library resizer; keyboard resizing supported |
| Tooltips, context menus, toasts | ✅ | e2e opens clip context menu |
| Keyboard shortcuts (see §16) | 🟡 | See section 16 |

## 3. Media import and management

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Multi-file import via file picker | ✅ | e2e (native dialog mocked in main) imports 3–4 files at once |
| Drag & drop import | 🟡 | Implemented (library + window drop); not covered by e2e (needs real OS drag) |
| Format support MP4/MOV/M4V/WebM/MKV, PNG/JPG/WebP, MP3/WAV/AAC/M4A/FLAC | ✅ | unit (probe) + e2e imports mp4/mkv/png/wav |
| HEIC import | 🟡 | Converted to PNG during import with macOS `sips`; cannot run on Linux CI, needs a check on a Mac |
| Video and image thumbnails (library posters) | ✅ | unit (real FFmpeg, cache invalidation) + e2e posters appear; PNG keeps transparency |
| Timeline thumbnail strips and waveforms (cached) | ✅ | unit + e2e IPC call; drawing on clips is the timeline thread's work |
| Duration, resolution, metadata | ✅ | cards show duration/resolution/fps; preview dialog shows codecs, audio, size, usage (e2e) |
| Search, sort (newest/name/duration/size/type), filter (kind/missing) | ✅ | unit (`queryMedia`) + e2e |
| Rename media within the project (file untouched) | ✅ | unit + e2e checks original file still exists |
| Media folders (create, nest, rename, delete, move by drag or menu, breadcrumbs) | ✅ | unit (folder ops) + e2e (menu move, open folder, import into folder); drag-to-folder not e2e-tested |
| Preview individual media | ✅ | e2e opens dialog, video reaches readyState ≥ 2 |
| Drag media onto the timeline / reuse media | 🟡 | Reuse e2e-tested (same media added twice); drag-to-timeline implemented, untested |
| Relink missing or moved files | ✅ | e2e: move footage, reopen → Missing badge → "Find missing media…" folder search relinks; replace file via picker (e2e); moved-with-project files found automatically (unit) |
| Unsupported codecs converted locally | ✅ | MPEG-2 → H.264 background job with progress (unit + e2e); ProRes/ALAC/PCM-BE detection unit-tested, conversion of those not run on real files |
| Proxy generation (≤540p H.264) + "use proxies" toggle | ✅ | unit (job, progress, cancel leaves no file) + e2e creates a proxy; preview thread consumes the toggle |

## 4. Multitrack timeline

`tl-e2e` = `tests/e2e/timeline.e2e.cjs` (real Electron app, run by `npm run test:e2e`).

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Shared data model (tracks, clips, keyframes, effects, audio, text) | ✅ | `tests/core/*`, `validateProject` invariants |
| Add video/text/audio tracks, unlimited | ✅ | unit (ops) + toolbar buttons (tl-e2e) |
| Multiple clips per track, stacking, overlap prevention | ✅ | unit |
| Move clips in time and across tracks (atomic multi-clip) | ✅ | unit + tl-e2e drags a clip onto another track |
| Drag a clip above/below all tracks to create a new track | ✅ | tl-e2e (one undo step removes clip move and track) |
| Trim by dragging edges (stops at neighbours and source length) | ✅ | unit + tl-e2e |
| Ripple edit (trim start/end shifts later clips; ripple mode toggle ⌘⇧R; Delete ripples in ripple mode) | ✅ | unit (`timeline-editing.test.ts`) + tl-e2e ripple trim |
| Split at playhead | ✅ | unit + e2e |
| Duplicate, copy, paste, delete, cut | ✅ | unit (store); duplicate driven 10× in tl-e2e |
| Ripple delete, close gap | ✅ | unit |
| Multi-select: shift/cmd click, select all, marquee (box) select, shift-marquee adds | ✅ | unit (`clipsInBox`) + tl-e2e |
| Group / ungroup | ✅ | unit (ops) |
| Lock, hide, mute, solo, rename, delete tracks | 🟡 | ops unit-tested; solo button tl-e2e and solo audio resolution unit-tested; lock/hide/mute/rename buttons not e2e-tested |
| Reorder tracks (drag the grip, or Move up/down menu) | 🟡 | `moveTrack` unit-tested; grip drag implemented, not e2e-tested |
| Enable/disable clips | ✅ | unit (resolver ignores disabled) |
| Snapping to clips, markers, playhead (toggle N, hold ⌥ to bypass) | ✅ | unit (`collectSnapPoints`, `snapEdges`) |
| Frame-accurate positions: drags, trims, ruler scrub and drops land on frame boundaries | ✅ | tl-e2e: a 37.3 px drag leaves the clip start on an exact frame boundary |
| Markers: add (M), drag, rename (double-click), colour/delete menu, jump prev/next (⇧↑/⇧↓) | ✅ | tl-e2e (add, drag, rename, jump); colour/delete menu untested |
| Zoom (buttons, slider, ⌘-wheel anchored at cursor, zoom to fit ⇧Z) and scroll | 🟡 | zoom to fit tl-e2e; cursor anchoring implemented, verified by hand only in screenshots |
| Video thumbnails on clips | ✅ | from `media.thumbnails`; tl-e2e waits for clmedia:// thumbnail tiles on video clips |
| Audio waveforms on clips (audio clips and under video clips, 48 dB display scale) | ✅ | from `media.waveform`; envelope + scale unit-tested (`clipVisuals.test.ts`); tl-e2e checks the canvases are drawn |
| Photo clips show their image tiled along the clip | 🟡 | implemented; not tested |
| Frame-by-frame navigation, edit-point jumps (↑/↓), ±1 s (⇧←/⇧→), timestamps | ✅ | unit (time, navigation) + e2e |
| Playhead + ruler scrubbing, ruler labels down to single frames | ✅ | e2e ruler click; tick generation unit-tested |
| Higher tracks render above lower | ✅ | unit (resolver layer order) |
| Performance with long timelines | ✅ | tl-e2e: 3,072 clips over 1 h 59 m; only clips near the viewport are in the DOM (<200), scrolling ~17 ms/frame median, ~17 ms per drag step (Linux CI VM). Zoom is capped so the timeline stays within Chromium's layout limits for very long projects |

## 5–6. Layering, transforms, photo editing

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Model for position/scale/rotation/flip/crop/opacity/blend/radius/border/shadow/background/mask/chroma key | ✅ | types + resolver unit tests (fit/fill/stretch/crop/transform) |
| Numeric transform editing in properties | ✅ | e2e (X, W with aspect lock) |
| Fit/fill/stretch | ✅ | unit |
| Rendering of masks (rect/ellipse/linear/mirror, feather, invert), chroma key, blend modes, rounded corners | ✅ | e2e pixel checks, GPU (WebGL2) and CPU fallback must agree |
| Rendering of crop, shadows, borders, background fill, blurred canvas background | 🟡 | implemented in compositor; not pixel-tested yet |
| Select layers by clicking the preview (top-most first, Shift adds) | ✅ | e2e |
| Drag-to-move with snapping guides (canvas centre/edges, other layers; Alt bypasses) | ✅ | unit (snapMove) + e2e (move, snap to centre, one undo step) |
| Resize handles: corners proportional when aspect locked (Shift toggles), edges free, Alt from centre | ✅ | unit (resizeBox incl. rotated) + e2e (corner + edge) |
| Rotate handle (Shift snaps to 15°, magnet at right angles) | ✅ | unit + e2e |
| On-canvas crop mode (double-click / Crop button; pixels stay in place; flips handled) | ✅ | unit (cropDrag, fit compensation) + e2e (left side unchanged after cropping right) |
| Align to canvas (left/centre/right/top/middle/bottom), reset transform | 🟡 | e2e covers Align left and Reset; others untested |
| Properties: blend mode, mask (shape, position, size, rotation, feather, roundness, invert), chroma key, corners, fill, border, shadow | 🟡 | controls e2e-toggled; rendering e2e-checked for blend/mask/chroma/corners only |
| Canvas edits on keyframed properties add a keyframe at the playhead | ✅ | unit (setAnimatable) |
| Safe-area and rule-of-thirds overlays | 🟡 | implemented; not tested |
| Canvas background: color or blurred video | 🟡 | implemented; not pixel-tested |
| Photo/video animation presets: In/Out (fade, slide ×4, zoom in/out) with length, Ken Burns loop | 🟡 | Animation section UI; Out-fade set via UI in e2e; procedural presets rendered by the resolver but only the keyframe versions below are pixel-tested |
| Keyframe presets (fade in/out, slide in/out, zoom, pan ×4, Ken Burns push in / pull out / drift left / right) | ✅ | unit (every preset on video, relative to layer size, re-apply replaces) + e2e (fade-in and Ken Burns pixels in export and live preview) |
| Color adjustments (exposure, brightness, contrast, saturation, temperature, tint, highlights, shadows), blur, sharpen, vignette | 🟡 | Adjust section, every slider keyframable; e2e pixel-checks keyframed brightness (GPU = CPU = live preview); the other sliders render through the same pixel pass but are not individually pixel-tested |
| Background removal | ⬜ | Phase 7 (optional local model download) |

## 7. Keyframes

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Keyframe model, interpolation (linear/ease-in/out/in-out/hold) | ✅ | unit |
| Keyframes preserved through split/trim | ✅ | unit |
| Evaluated identically for preview/export (resolver) | ✅ | unit (every catalogued property incl. crop, mask, adjustments, effect params, volume) + e2e (position, opacity, scale, brightness: export render and live preview canvas agree) |
| Keyframable: position, scale, rotation, opacity, crop, mask (position/size/rotation/feather), colour adjustments, blur/sharpen, effect parameters, volume | ✅ | unit; e2e for position, opacity, scale, brightness, volume (offline mix follows the keys) |
| ◇ diamond per property (add/remove at playhead, position X+Y and scale W+H keyed together, prev/next key) | ✅ | e2e |
| Editing an animated value adds/updates a key at the playhead (properties panel and canvas) | ✅ | unit + e2e |
| Keyframe list per clip: jump, edit value, interpolation (linear / ease in / ease out / ease in-out / hold), delete, clear property | ✅ | e2e (hold and ease-in verified by pixels; clear keeps the value at the playhead) |
| Timeline diamonds on the selected clip: click selects + seeks, drag moves (frame-snapped, one undo), right-click interpolation/delete, Delete key | ✅ | e2e |
| Move selected keys to playhead | 🟡 | implemented; not e2e-tested |
| Effect-parameter keyframe UI | 🟡 | core + `AnimatedField` ready; effects panel controls belong to the effects work |
| Motion tracking writes keyframes | 🟡 | format agreed (`replaceKeyframeRange`); tracking itself is the motion-tracking work |

## 8. Audio

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Audio model: volume, fades, pitch, EQ, denoise, normalize, duck | 🟡 | types only; volume + fades + keyframes evaluated (unit) |
| Mute/solo resolution, detached video audio | ✅ | unit (`resolveAudio`) |
| Clip volume in properties (keyframable) | ✅ | e2e: volume keys shape the offline mix |
| Multitrack audio playback (Web Audio, sample-accurate, any length via PCM cache) | ✅ | e2e: audio clock runs, sources scheduled; offline mix RMS matches source, clip volume, track mute |
| Speed / reverse in audio playback | 🟡 | unit-tested plan; speed changes pitch (pitch-preserving stretch is phase 8) |
| Master level meters (L/R peak + RMS) | 🟡 | in transport bar; not tested |
| Master volume UI, recording, EQ, denoise, ducking | ⬜ | Phase 8 |

## 9–11. Video controls, text, transitions, effects

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Speed change (duration rescales), reverse, freeze-frame source mapping | ✅ | unit (ops + `sourceTimeAt`) |
| Add text clips, edit content/size/color | ✅ | e2e adds a title and edits text |
| Locally installed fonts (scans system font folders, reads font names) | ✅ | unit (`tests/main/text.test.ts` reads real font files); e2e font picker lists installed fonts. macOS folders (`/System/Library/Fonts`, `/Library/Fonts`, `~/Library/Fonts`) need a manual check on a Mac |
| Font size, weight, italic, underline, all caps, color, alignment | 🟡 | properties UI for all; e2e changes font family and color; weight/italic/underline/caps not asserted |
| Letter spacing, line spacing, word wrap width | ✅ | unit (`layoutText` wrap + resolver box); UI fields present |
| Text outline, background box (color, opacity, padding, rounded corners), shadow | ✅ | e2e enables each and checks the red box and green outline pixels on the preview canvas |
| Text opacity | ✅ | uses clip opacity (resolver unit-tested); field in text section |
| Text animations: fade, pop, rise, typewriter, slide ×4, zoom in/out (in and out) | ✅ | unit (typewriter reveal, pop overshoot, rise offset); e2e picks typewriter and checks the text is hidden at the clip start |
| Edge-anchored text (left/right aligned text grows away from its anchor) | ✅ | unit (resolver, incl. after editing the text) |
| Editable shapes: rectangle, rounded, ellipse, triangle, star, arrow, line; fill, outline, corners, opacity | 🟡 | library buttons + shape properties; e2e adds a star; only star/rectangle/ellipse seen rendered (screenshots) |
| Titles, YouTube title, lower third, player intro, tennis scoreboard, subtitle templates | ✅ | unit: every built-in inserts with valid layering above video; e2e inserts the scoreboard (6 grouped clips) |
| Save selection as a reusable template (stored in the app data folder, reusable across projects) | ✅ | unit (store save/replace/delete, junk rejected); e2e saves the scoreboard and checks the file |
| Manual subtitles (add at playhead, edit text in a list, jump to cue, style whole track) | ✅ | unit (`addSubtitleCue`, style copy); e2e adds/edits cues and applies style to all |
| SRT import (BOM, CRLF, tags, missing blank lines, overlaps, UTF-16/Windows-1252) and export | ✅ | unit (parser, serializer round trip, decoding); e2e imports a file and exports an edited one |
| Text in export matches preview | ✅ | export renders with the preview compositor, which calls `features/text/drawText.ts`; export e2e compares exported frames containing a title with the preview render (PSNR ≥ 33 dB). Styled text (outline/box/typewriter) shares that path but is not separately compared in an export |
| Transitions model + resolver styles (dissolve, fade, slide, push, wipe, zoom, blur) | 🟡 | model + dissolve unit-tested; no UI, other styles untested |
| Effects/filters UI | ⬜ | Phase 7 |

## 12. Preview

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Play/pause/restart, frame stepping, timecode + duration | ✅ | e2e (Space plays ~1s, arrow steps a frame) |
| Aspect ratios 16:9, 9:16, 1:1, 4:3, 21:9 | ✅ | e2e switches to 9:16 and back |
| Fullscreen preview | 🟡 | button implemented; not tested |
| Frame-accurate video decoding (paused / scrubbing / frame step) | ✅ | e2e: frame-numbered fixture, exact frames at 6 times + live canvas after seeks and → step |
| Audio/video sync during playback (audio clock master) | ✅ | e2e: shown frame within 2 frames of the clock in software-decoded CI (limit 3) |
| Export render API (same compositor, exact frames, offline audio mix) | ✅ | e2e uses it for all pixel and RMS checks |
| Preview quality (Full, 1/2, 1/4), canvas zoom, proxies toggle | 🟡 | implemented; not tested |
| Reverse / freeze-frame video, speed changes in preview | 🟡 | seek-driven / rate-driven; unit-tested decisions, no e2e |
| Custom resolution, preview quality, canvas zoom, guides, safe areas, blurred background | ⬜ | Phases 4–5 (blurred background in model) |

## 13. Project management

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Undo/redo (one step per gesture) | ✅ | unit (store) + e2e |
| Dirty-state tracking (dot in toolbar, macOS close button) | 🟡 | unit for dirty flag; macOS indicator unverified |
| Schema version + migration framework, validation | ✅ | unit (`validateProject`); migrations ready, none needed yet |
| Home dashboard (new with aspect presets, open, search, covers) | ✅ | e2e |
| Save / Save As / open (atomic write, .bak fallback, schema check) | ✅ | unit (round trip, damaged file → .bak, newer schema refused) + e2e save; Save As dialog not e2e-tested |
| Auto-save to file (30 s, and on leaving/closing) | ✅ | e2e: unsaved edit is written on window close |
| Crash recovery | ✅ | e2e: edit, SIGKILL the app, relaunch → Recover restores the edit |
| Rename / duplicate / move to Trash from the dashboard | ✅ | unit + e2e (Trash verified on Linux; macOS Trash uses the same Electron API) |
| Templates (save as template, new from template) | ✅ | e2e |
| Package project with media (copies originals, portable) | ✅ | unit (dedupes names, skips missing, survives being moved) + e2e |
| "Save changes?" prompt when auto-save is off | 🟡 | Implemented; not e2e-tested |

## 14. Export

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Renders with the preview's own renderer (layers, transforms, keyframes, masks, text, blend) | ✅ | e2e: every one of 120 exported MP4 frames shows the right source frame (frame-numbered fixture); 6 full frames vs editor render PSNR 37–43 dB; PNG export bit-identical to the render |
| Audio mix in export equals the preview mix | ✅ | e2e: MP4/WAV tone at source level, length = video length; mono keeps level |
| MP4 (H.264/HEVC + AAC), MOV (H.264/HEVC/ProRes + AAC/PCM), WebM (VP9 + Opus) | ✅ | e2e probes codec/tag/fps of each; unit tests for every argument set |
| MP3 and WAV (16/24-bit, mono/stereo) audio-only export | ✅ | e2e |
| PNG/JPG frame export (playhead frame or numbered sequence) | ✅ | e2e |
| VideoToolbox hardware encoding (H.264/HEVC/ProRes) on Apple Silicon | 🟡 | Encoder picked only after a test encode passes, else software + note (unit-tested). **Not yet run on a Mac**; the bundled macOS FFmpeg must include VideoToolbox |
| Resolution presets 480p–4K, custom size (letterbox if aspect differs) | ✅ | unit (preset math) + e2e (720p, 360×360 letterbox, 4K job started) |
| Frame-rate presets incl. exact 23.976/29.97/59.94, custom fps | ✅ | unit + e2e (25, 29.97 → 30000/1001) |
| Quality presets, target bitrate, encoder speed, audio codec/bitrate/sample rate/channels | ✅ | unit (args) + e2e (bitrate, 44.1 kHz MP3, mono WAV) |
| Range export: whole project, selected clips, custom in/out | 🟡 | custom range e2e-tested (frames 30–59 exactly); "selected clips" option implemented, untested |
| Queue, progress, ETA, render fps, cancel, history (persisted) | ✅ | e2e: 7 jobs queued at once run in order; cancel deletes the partial file; history shown with Finder/Open buttons; ETA unit-tested |
| Keep editing during export (snapshot + background worker window) | 🟡 | design guarantees it; no test edits during an export yet |
| No watermark | ✅ | nothing is added; PNG export bit-identical to the render |
| Never overwrite originals; only write user-chosen paths | ✅ | e2e: output = imported file refused; unchosen path refused |
| ⌘E opens the export dialog | ✅ | e2e (menu command path) |
| Export speed | 🟡 | ~4 s for 4 s of 640×360 with software WebGL in CI; 4K speed on a Mac not measured yet. Frames are copied over IPC (≈33 MB per 4K frame) |

## 15. Performance

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Large files streamed (Range), never fully loaded | ✅ | e2e Range request; protocol streams from disk |
| Structural-sharing undo history (bounded at 300 steps) | ✅ | unit |
| Thumbnail/waveform/poster caches keyed by file version, atomic, deduplicated | ✅ | unit |
| Proxies for large media | ✅ | see §3; preview reads them via `previewSourcePath` when the library's proxy toggle is on (preview use not e2e-tested) |
| Decoded-audio PCM cache (one FFmpeg decode per file, streamed in chunks) | ✅ | e2e (offline mix + live playback read it) |
| HW video decode (Chromium), HW encode (VideoToolbox, see §14) | 🟡 | encode path unit-tested; not yet run on a Mac |
| Workers, virtualization | ⬜ | Phase 8 |

## 16. Keyboard shortcuts

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| ⌘S save, ⌘E export | ✅ | ⌘S saves (e2e via menu path); ⌘E opens the export dialog (e2e) |
| Timeline navigation keys (↑/↓ edit points, ⇧↑/⇧↓ markers, ⇧←/⇧→ one second, ⇧Z fit, N snapping, ⌘⇧R ripple, Esc deselect) | ✅ | unit (mapping) + tl-e2e |
| ⌘Z / ⌘⇧Z undo/redo | ✅ | unit (mapping) + e2e (via menu command path) |
| ⌘C / ⌘V / ⌘D / ⌘B / ⌘A, Delete, Space, ←/→ | ✅ | unit (mapping) + store unit tests; e2e for ⌘B, Space, → |
| Native menu routes edit keys to focused text fields | 🟡 | implemented; needs manual check on macOS |
| Shortcuts ignored while typing | ✅ | unit + e2e (Space in text field doesn't play) |
| Customizable shortcuts with conflict detection | ✅ | Settings → Keyboard shortcuts (⌘, or ⌘/): click a binding, press keys; duplicates and menu-owned combos are refused; reset one/all; applies live and persists. unit + tl-e2e (rebind, conflict refused, old key stops working) |

## 17. Development requirements

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Modular architecture (UI, timeline state, media, preview, audio, persistence, export) | ✅ | docs/ARCHITECTURE.md |
| One timeline model shared by preview and export | ✅ | `core/composition/resolve.ts` |
| Path validation, no unrestricted fs/shell in renderer | ✅ | e2e + code review |
| Error handling and user feedback | 🟡 | operations return errors → toasts; broader coverage per phase |
