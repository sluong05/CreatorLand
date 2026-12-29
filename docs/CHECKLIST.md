# CreatorLand development checklist

Legend: ✅ done **and tested** · 🟡 partially implemented (details say what is missing or untested) · ⬜ not implemented

"Tested" means covered by an automated test (`npm test` unit tests or `npm run test:e2e`, which
drives the real Electron app) unless noted as a manual check. Tests run on Linux in CI-like
conditions; items that need a real Mac to verify are marked 🟡 until checked on macOS.

Last updated: timeline completion (phase 3, §4 and §16) merged after packaging, plus drop-to-timeline and click-to-seek.

**Needs a real Mac:** everything marked 🟡 only because it can't run on Linux (HEIC, macOS
fonts, microphone prompt, VideoToolbox, Trash, real AI models, macOS voices, Finder
integration) is gathered into one ~20 minute script: [MAC-TEST.md](MAC-TEST.md).

## 1. Local desktop application

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Electron + React + TypeScript + Vite app | ✅ | `npm run build`, `npm run dev`, e2e launches the built app |
| Secure renderer (context isolation, sandbox, no Node/fs/shell) | ✅ | e2e asserts no `require`/`process` in renderer; only `window.creatorland` exposed |
| Media served only for user-chosen files | ✅ | e2e: `/etc/passwd` via clmedia:// → 403; Range requests → 206 |
| FFmpeg/ffprobe bundled, run without a shell | ✅ | unit test probes real generated video/image/audio with bundled binaries; packaged-app e2e (`tests/e2e/packaged.e2e.cjs`) finds and runs them inside `app.asar.unpacked` |
| Bundled binaries are native arm64 | ✅ | `scripts/after-pack.cjs` fails any Mac build whose ffmpeg/ffprobe aren't arm64 Mach-O (unit-tested). It caught `ffprobe-static`'s "arm64" ffprobe being an Intel binary, now replaced by `@ffprobe-installer/ffprobe`. The arm64 FFmpeg includes the VideoToolbox H.264/HEVC/ProRes encoders (checked in the binary) |
| Works offline, no telemetry/accounts | ✅ | No network code; CSP forbids remote origins |
| Launch like a normal Mac app (.app / DMG) | 🟡 | `npm run dist:mac` → ad-hoc signed arm64 DMG (unsigned arm64 apps won't start); icon, mic usage string, macOS 12+. Bundle layout verified by packaging for darwin-arm64 from Linux; the DMG itself is built and launch-tested by the *macOS build* GitHub workflow. First launch on Steven's Mac: [MAC-TEST.md](MAC-TEST.md) steps 1–2 |
| Open `.cland` projects from Finder / Dock / command line | 🟡 | document type + exported UTI in Info.plist (verified in the packaged plist); `open-file` and argv handling e2e-tested (`tests/e2e/openfile.e2e.cjs`); Finder double-click needs MAC-TEST step 3 |
| CI on every PR and on main | ✅ | `.github/workflows/ci.yml` (typecheck, unit, build, e2e under xvfb). It always ran; it was red because of the tracker test and real-time playback timing on the 2-core runner (fixed in PR 14) and a video seek race in export reference renders (fixed in PR 16) |
| Never modifies original media | 🟡 | Nothing writes to media paths (by design); export refuses an imported file as output (e2e) |

## 2. User interface

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Dark CapCut-inspired workspace, original branding | ✅ | Screenshot review in e2e run |
| Top toolbar: project name (rename), undo, redo | ✅ | e2e: undo/redo buttons and labels |
| Toolbar: save, settings, export buttons | ✅ | Save and Export (e2e); Settings window with General / Editing / Playback & proxies / Export / Shortcuts / Storage & cache / AI models pages, every pref takes effect (unit `tests/core/appShell.test.ts` + `tests/e2e/appshell.e2e.cjs`) |
| Keyboard focus rings (:focus-visible, accent) | ✅ | appshell-e2e checks the ring on a Tab-focused toolbar button |
| Left panel tabs: media, audio, text, stickers, sounds, transitions, effects, filters, AI | ✅ | all tabs functional; e2e drives each (`tests/e2e/effects.e2e.cjs` for the content-library tabs) |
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
| Drag & drop import | ✅ | dropseek-e2e (real file-backed drops): on the library = import only; on the preview or any other panel = import + add at the playhead (lowest visible video track, new top track if the top one is busy; audio to an audio track); on the timeline = at the drop time/row; several files go back to back; already-imported files aren't duplicated. A real Finder drag is MAC-TEST |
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
| More containers: AVI, MPG/MPEG, TS/M2TS/MTS, 3GP, MXF, FLV, WMV, VOB, OGV; Opus/WMA audio | ✅ | rewrapped into MP4 (H.264/HEVC/AV1/VP9 copied) or converted to H.264 in the job queue; unit converts FLV/AVI/WMV/MPG/MXF/3GP with real FFmpeg (MPEG-TS skipped in CI: the Linux static FFmpeg build crashes on any TS file), appshell-e2e imports an MJPEG AVI and checks the converted frame in the preview |
| Library multi-select (⌘/Shift click, ⌘A, batch add / proxies / move / remove with in-use warning) | ✅ | unit (`rangeSelection`, `removeMediaAssets`) + appshell-e2e (selection-order add as one undo step, remove-unused-only) |
| Animated GIF / WebP play in a loop | ✅ | appshell-e2e: 10-frame GIF shows frames 0 / 3 / 3 (looped) at 0 / 0.35 / 1.35 s in the preview and the exported MP4; animated WebP uses the same ImageDecoder path (not e2e-tested) |
| Automatic proxies on import (size / HEVC / ProRes rules) | ✅ | unit (`autoProxyReason`) + appshell-e2e (1080p import with the 720p rule gets a proxy) |
| Video in the library → "Extract audio to library" (lossless FLAC in Generated/Audio, aligned like the mix) or "Add audio only to timeline" | ✅ | e2e `audio2d` (extracted file as long as the video; audio-only clip sounds the same as the video's audio) |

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
| Click anywhere on the timeline to seek (ruler, empty track space, clips), frame-snapped; preview follows | ✅ | dropseek-e2e: empty-lane click seeks + deselects, clip click selects + seeks and the preview canvas changes, clip drag and box select don't seek |
| Higher tracks render above lower | ✅ | unit (resolver layer order) |
| Performance with long timelines | ✅ | tl-e2e: 3,072 clips over 1 h 59 m; only clips near the viewport are in the DOM (<200), scrolling ~17 ms/frame median, ~17 ms per drag step (Linux CI VM). Zoom is capped so the timeline stays within Chromium's layout limits for very long projects |
| Delete left / right of the playhead (Q / W): trim the selected clip, or the clip under the playhead (selected track, else Main), to the playhead; ripple in ripple mode and on Main with the magnet on | ✅ | unit (`timelineMagnet.test.ts`) + tl1a-e2e (Q, W, one undo step each) |
| Timeline In/Out range (I / O, ⌥X clears, ruler shading, Play range ⇧Space, saved in the project; export dialog defaults to it) | ✅ | unit (set/clear/migrate) + tl1a-e2e (shaded on the ruler, export preselects it and the file is exactly 90 frames, survives save + reopen) |
| Select a gap (click empty space between clips) and Delete closes it; lane menu "Close gap" | ✅ | unit (`gapAt`, `closeGap`) + tl1a-e2e |
| Main-track magnet (P): Main stays gap-free on delete/trim/move, dragging within Main reorders by insertion; saved in the project | ✅ | unit (`afterEditLinkage`, `reorderMainTrack`) + tl1a-e2e (delete closes gap, drag 3rd before 1st gives 3,1,2) |
| Linkage (` / ⇧~, default on): clips above a Main clip that start inside it, and separated audio, move with it; followers never overwrite (go to a free track) | ✅ | unit (follow, linkage off, locked tracks, overlap) + tl1a-e2e (overlay follows on delete and reorder; off leaves it) |
| J / K / L shuttle (L 1×→2×→4×→8×, J reverse, K stop; picture only at rates other than 1×) | ✅ | tl1a-e2e (L L ≈2×, J moves backwards, K stops and resets the rate) |
| Rename clips (clip menu Rename…, F2, double-click the name in Properties) | ✅ | tl1a-e2e (both paths; label updates; survives reopen) |
| Context menus: clip (cut/copy/paste/duplicate, split, delete left/right, insert, freeze, separate/restore audio, mute, reverse, speed submenu, rename, replace, show in media library, enable, group, delete), empty lane (paste here, close gap, marker, In/Out, select track, zoom to fit), ruler (marker, In/Out, play range), preview canvas (cut/copy/paste, reset transform, fit/fill, delete). Sections are a registry (`ui/menuRegistry.ts`) other features append to | ✅ | unit (registry) + tl1a-e2e (separate audio, speed 2×, show in library, copy + paste here at the clicked time, canvas reset) |
| Copy / paste attributes (⌘⌥C / ⌘⌥V, Edit menu, clip right-click): dialog to tick groups (transform, opacity & blend, style, adjust & colour, filter, effects, animation, mask, chroma key, speed, audio, text style), last choice remembered, all selected clips, one undo step | ✅ | unit `attributes.test.ts` (groups, keyframe clamp, effect id remap, speed, locked tracks); attributes-e2e (context menu copy, menu paste, untick transform, A and B render identically in preview GPU/CPU and exported stills, undo/redo, remembered choice, saved in .cland) |
| Apply to all (Adjust, Filter, Effects, Animation, Audio, Text sections): copies the group to every clip of the same kind on the track, one undo step | ✅ | unit `attributes.test.ts`; attributes-e2e (filter applied to all main-track clips) |
| Multi-clip property editing: shared sections (transform, layer, adjust, filter, animation, speed, audio, text style), "—" for differing values, one undo step per change (slider drags merge) | ✅ | unit (`setAnimatableOnClips`, `commonValue`); attributes-e2e (mixed brightness shown as —, opacity/animation/mute on 2 clips, single-step undo) |
| Skimming (S, toolbar): hovering over the timeline shows that frame in the player, the playhead stays; leaving restores it | ✅ | tl2c-e2e step 1 (`shownTime`, skim line) |
| Select (A) / Blade (B) tools: blade click cuts the clip under the pointer (snapping applies), ⇧ cuts every track; preview line | ✅ | unit `editTools.test.ts` + tl2c-e2e step 2 |
| Select left / right of the playhead ([ / ]); Split all tracks (⌘⇧B, clip menu) | ✅ | unit + tl2c-e2e step 3 |
| Move / trim readout next to the pointer (start or duration and the change) | ✅ | tl2c-e2e step 4 |
| Nudge selected clips ⌥←/⌥→ (1 frame), ⌥⇧←/→ (10); repeated presses one undo step; refused at a neighbour | ✅ | unit + tl2c-e2e step 5 |
| Group / Ungroup keys (⌘G / ⌘⇧G); V enables / disables | ✅ | tl2c-e2e step 5 |
| Link / Unlink separated audio (clip menu, ⌘L) | ✅ | unit + tl2c-e2e step 6 (unlinked audio stays when the video moves) |
| Insert vs overwrite on the main track (toolbar toggle, ⇧ flips; library drops and clip drags) | ✅ | unit + tl2c-e2e step 7 |
| Dragging an overlay onto a taken spot puts it on a new track above (⇧ ripple-inserts instead) | ✅ | unit + tl2c-e2e step 8 |
| Keyframe keys: ⌥K add/remove for the last touched property group, ⌥[ / ⌥] previous/next; box-select diamonds on the keyframe lane, move together; ⌘C/⌘V copy/paste keys at the playhead | ✅ | unit (clipboard) + tl2c-e2e step 9 |
| Fullscreen preview ⌘⌥F, Esc exits | ✅ | tl2c-e2e step 10 |
| Context menus by keyboard (↑/↓, →/← submenus, Return, Esc) | ✅ | tl2c-e2e step 11 |
| Keyboard-only timeline: Tab to a clip, arrows move the selection, Return opens properties | ✅ | tl2c-e2e step 12 |
| Keymap presets (CreatorLand, Premiere Pro-style, Final Cut Pro-style) in Settings › Shortcuts | ✅ | unit `keymapPresets.test.ts` + tl2c-e2e step 13 |
| Toolbar quick actions: mirror, rotate 90°, crop with ratio presets (ratio stays locked while crop-dragging), reverse | ✅ | unit + tl2c-e2e step 14 (saved and reopened) |
| Compound clips (TL-019 / KB-047): select clips on any tracks → Create compound clip (⌥G, clip menu, Edit menu) = one clip on the lowest track at the earliest start, one undo step; Break apart (⌥⇧G) restores the inner clips at their times (trim / speed honoured); double-click opens the contents in the timeline with a breadcrumb back (edits are undo steps and show in the parent); trim / split (halves share the contents) / move / speed / transform / adjust / colour / filter / effects / mask / animation like a video clip; sound inside mixed under the clip's volume / fades; nesting limit 8, no cycles; copy / paste (also into another project) and templates keep the contents | ✅ | unit `compound.test.ts` (resolve + audio recursion, trim / split / speed mapping, break-apart round trip, open / close + undo, migration, depth / cycle, paste, template); compound-e2e (⌥G, render parity, trim drag, double-click edit + breadcrumb, undo inside, scale 50 %, GPU = CPU, live preview, export PSNR + audio, save / reopen, ⌥⇧G) |

## 5–6. Layering, transforms, photo editing

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Model for position/scale/rotation/flip/crop/opacity/blend/radius/border/shadow/background/mask/chroma key | ✅ | types + resolver unit tests (fit/fill/stretch/crop/transform) |
| Numeric transform editing in properties | ✅ | e2e (X, W with aspect lock) |
| Fit/fill/stretch | ✅ | unit |
| Rendering of masks (rect/ellipse/linear/mirror, feather, invert), chroma key, blend modes, rounded corners | ✅ | e2e pixel checks, GPU (WebGL2) and CPU fallback must agree |
| More mask shapes: star (points, inner radius, round), polygon (sides, round), heart, text (font, bold), rounded rectangle; Expand (grow/shrink) for every shape | ✅ | unit (shape paths, distance field vs analytic circle) + e2e tests/e2e/mask.e2e.cjs pixel checks, GPU = CPU for each shape/feather/expand |
| Pen tool: click/drag on the preview to place bezier anchors, close, drag anchors/handles (Alt breaks), double-click smooth/sharp, Delete removes | ✅ | e2e with real mouse events; undo/redo one step per gesture not separately e2e-tested |
| Mask path keyframes (whole path morphs), saved in .cland, PNG export = render | ✅ | unit + e2e (morph mid-frame, live preview = export render, saved file read back) |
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
| Color tools: HSL (8 hues × hue/saturation/lightness), curves (RGB + R/G/B with point editor), lift/gamma/gain color wheels | ✅ | unit (curve monotonicity, per-hue isolation, wheel math, keyframed resolve, old projects) + e2e `color.e2e.cjs` (each tool driven through the UI, GPU = CPU pixel parity, keyframed HSL animates, exported PNG = preview render, graded video clip, saved in .cland). Tested on SwiftShader, not a real Mac GPU |
| Vibrance, Whites and Blacks sliders in Adjust (CO-002, CO-003), keyframable | ✅ | unit `tests/core/colorAdjust.test.ts` (vibrance boosts muted colours more than saturated ones, blacks −50 % maps luma 0.1 below 0.07 and keeps 0.5, migration fills old projects, not on the plain fast export path) + e2e `colortools.e2e.cjs` (typed through the Adjust UI, GPU = CPU, keyframed vibrance animates) |
| Auto adjust (CO-012, AI-025): one click analyses the clip and writes editable Adjust values (exposure, contrast, temperature/tint, highlights/shadows, saturation), strength slider, one undo step; also a command (shortcut editor) | ✅ | unit `tests/core/colorAnalysis.test.ts` (−1.5 EV blue-cast scene → mean luma 0.45±0.05, R/B within 5 %; models the clip's grade) + e2e (dark blue-cast clip → mean luma 0.46, grey patch within ΔE 0.5 of neutral, GPU = CPU, undo/redo, strength 50 %, menu command) |
| Colour match (CO-013): match the selected clip to another clip's frame (under the playhead, else its middle), Lab mean/std transfer solved as editable Adjust values, strength slider | ✅ | unit (Lab means within 3 units, self-match is neutral) + e2e (Lab means of the rendered clip within 0.2 of the reference, GPU = CPU, one undo step) |
| My presets (CO-015): save Adjust + HSL/curves/wheels + LUT + filter as a named preset (app data folder, every project), apply (one undo step), rename, delete | ✅ | unit `tests/core/colorPresets.test.ts`, `tests/main/colorPresets.test.ts` + e2e (save, apply to another clip of the same picture = identical pixels, undo, rename, delete, file in userData) |
| Separate LUT slot (CO-010): an imported .cube (3D or 1D) or .3dl LUT with its own intensity in Adjust, applied before the built-in filter, so a clip has both | ✅ | unit `tests/core/lutSlot.test.ts` (.3dl orientation/shaper/Mesh header, 1D expansion, LUT→filter order and mix, resolve, fast-path fallback) + `tests/main/library.test.ts` (.3dl / 1D import) + e2e (.3dl + Warm Stock filter and 1D .cube: GPU = CPU, intensity, exported PNG = preview, saved in .cland). Older projects keep an imported LUT in the filter slot unchanged |
| Background removal | 🟡 | People only, video and photos, via the optional MODNet model (AI tab). Person-focused passes for small players in wide shots (see §18). Checked with the real MODNet weights on Steven's tennis clips; pipeline e2e-tested with a stand-in model |
| Per-clip canvas background (project / none / colour with swatches / blur with 4 strengths), Apply to all (VE-022, VE-023) | ✅ | unit `tests/core/videoCanvas.test.ts` (bottom-most picture decides, validation, apply to all) + e2e `videocanvas.e2e.cjs` (two clips in a 9:16 project: magenta bars on one, blurred red on the next, same pixels in the exported MP4, blur smooth across the bar, Apply to all + undo) |
| Chroma-key eyedropper on the player (MK-006) | ✅ | unit (sample project strips key/adjustments/effects/mask but keeps position; 5×5 average) + e2e (Pick, click the backdrop of a brightened green-screen still: key = #00b140 ±3, backdrop removed, subject kept) |
| On-canvas mask handles: move (body/centre), 8 resize handles (Shift keeps aspect, Alt from centre), rotate knob (Shift 15°), feather arrow, corner-roundness dot (MK-010) | ✅ | unit (handle positions + drag maths incl. rotated masks) + e2e (real mouse drags: move, corner, rotate, feather; one undo step per drag; keyframed position gets a key at the playhead) |
| Blend modes hue, saturation, color, luminosity | ✅ | e2e: red over blue, GPU = CPU = W3C formula (±8) |
| More In/Out presets (Turn, Spin zoom, Sway, Bounce, Blur, Shake, Drop, Pop, Rise) and whole-clip Combo presets (6) (VE-040, TR-018, TR-019) | ✅ | unit: every preset away at local 0 and exactly at rest after its length (In), at rest until end − length and away at the end (Out); combos move and zoom-wave is 1 → 1.2 → 1 + e2e: Turn hides the start, preview = export render, combo clears In/Out, undo |

## 7. Keyframes

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Keyframe model, interpolation (linear/ease-in/out/in-out/hold) | ✅ | unit |
| Keyframes preserved through split/trim | ✅ | unit |
| Evaluated identically for preview/export (resolver) | ✅ | unit (every catalogued property incl. crop, mask, adjustments, effect params, volume) + e2e (position, opacity, scale, brightness: export render and live preview canvas agree) |
| Keyframable: position, scale, rotation, opacity, crop, mask (position/size/rotation/feather/expand/roundness/star inner/pen path), colour adjustments, blur/sharpen, effect parameters, volume | ✅ | unit; e2e for position, opacity, scale, brightness, volume (offline mix follows the keys) |
| ◇ diamond per property (add/remove at playhead, position X+Y and scale W+H keyed together, prev/next key) | ✅ | e2e |
| Editing an animated value adds/updates a key at the playhead (properties panel and canvas) | ✅ | unit + e2e |
| Keyframe list per clip: jump, edit value, interpolation (linear / ease in / ease out / ease in-out / hold / custom curve), delete, clear property | ✅ | e2e (hold and ease-in verified by pixels; clear keeps the value at the playhead) |
| Keyframe graph editor: per-segment bezier curve with two draggable handles (overshoot / anticipation allowed), 10 curve presets (Smooth, Snap, Whoosh, Overshoot, Anticipate…), playhead dot on the curve | ✅ | unit (`tests/core/bezier.test.ts`: curve math, named-easing match, adding a key / splitting a clip mid-curve keeps the motion identical, clamping) + e2e (Snap preset and a dragged handle: export render and live preview follow the curve; one drag = one undo step) |
| Timeline diamonds on the selected clip: click selects + seeks, drag moves (frame-snapped, one undo), right-click interpolation/delete, Delete key | ✅ | e2e |
| Move selected keys to playhead | 🟡 | implemented; not e2e-tested |
| Effect-parameter keyframe UI | ✅ | every effect parameter in Properties is an `AnimatedField`; e2e keys pixelate size and checks the frame changes over time |
| Motion tracking writes keyframes | ✅ | unit + e2e: followers get sorted, simplified linear `visual.transform.x/y` (and scale) keys; see §19 |

## 8. Audio

"Mix" checks below measure the offline mix (`mixAudioOffline`, the export path), which uses the same
node graph and gain curves as live playback (`features/audio/mixGraph.ts`). e2e = `tests/e2e/audio.e2e.cjs`.

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Import audio, multiple independent audio tracks, overlay music/SFX/voice/video audio | ✅ | e2e: several files mixed at the expected combined level |
| Mute/solo resolution, detached video audio | ✅ | unit (`resolveAudio`) + e2e mixer mute |
| Separate audio from video (and restore) | ✅ | unit (timing, speed, reverse, audio keyframes carried over) + e2e: mix unchanged after separate and restore |
| Move / trim / split / duplicate / delete audio clips | ✅ | shared timeline operations (unit + timeline e2e) |
| Clip volume in dB, slider, keyframable (◇) | ✅ | e2e: -6 dB field edit; keyframes 0 dB→-∞ give 0.5× at the midpoint in the mix |
| Clip volume boost up to 50x (+34 dB) with a soft output limiter | ✅ | unit (limiter curve transparent below -1 dBFS, bounded, smooth knee); e2e: -40 dB tone × 50 = -6 dB in the mix, field clamps at 50×, a boosted full-level tone stays under full scale, unity level unchanged |
| Fade in / fade out | ✅ | e2e: 1 s linear fade RMS shape at both ends |
| Track volume, mute, solo (mixer) | ✅ | e2e: track -6 dB + master -6 dB = -12 dB in the mix; mixer mute silences |
| Master volume | ✅ | e2e: master -6 dB; live fader moves don't reschedule audio (sources kept while playing) |
| Level meters: master L/R + per-track meters in the mixer | ✅ | e2e: master and track meters read signal during live playback |
| Equalizer: 5 bands + presets (voice, podcast, bass, treble, music, telephone) | ✅ | unit (presets) + e2e: 1 kHz band -12 dB → -12 dB in the mix; chunked export mix seamless with EQ (diff < 1e-6) |
| Loudness normalization (-14 / -16 / -23 LUFS, true-peak capped) | ✅ | unit (gain math, cache keys) + main unit (EBU R128 on real audio) + e2e: measured gain applied in the mix |
| Noise reduction (local FFT denoiser, strength slider) | ✅ | main unit: white noise down > 6 dB, clean tone kept within 1.5 dB; e2e: noise -31 dB at full strength |
| Auto-ducking under voice-over tracks (depth setting) | ✅ | unit (envelope: attack/release, gap bridging, mute disables) + e2e: music -12 dB under voice, full level elsewhere |
| Speech-driven ducking: any clip marked "speech" (e.g. camera dialogue) dips music only while someone talks, back up in pauses | ✅ | unit (speech detector on synthetic levels, source→timeline mapping with trim/speed/reverse, resolver) + main unit (detects the two spoken parts of a synthetic file) + e2e: export mix -12 dB during speech, full level in a 1.2 s pause; live playback track meter dips -12.0 dB. Only tested on synthetic voice-like signals, not real recordings |
| Voice enhance (rumble cut, de-mud, compression, presence/air; amount slider) | 🟡 | main unit: 40 Hz rumble halved, 3 kHz vs 250 Hz lifted > 2x, same length, onsets unmoved, full-scale speech doesn't clip; e2e via one-click cleanup. Nobody has listened to it on a real voice yet |
| One-click "Clean up voice" (noise removal + voice enhance + -14 LUFS + speech ducking of overlapping music clips) | ✅ | unit (settings, keeps user values, only overlapping audio clips ducked, locked tracks refused) + e2e (button → speech found, loudness measured, music ducked live and in export) |
| Noise reduction no longer delays audio (afftdn's 25 ms latency measured once and compensated) | ✅ | main unit: denoised speech onsets within 3 ms of the original (were 25 ms late) |
| Record voice-over with the microphone | ✅ | main unit (WebM → WAV, Recordings folder) + e2e with Chromium's fake microphone: clip on a voice-over track at the playhead, ~2 s, has signal. macOS permission prompt needs a check on a Mac |
| Reverse audio | ✅ | e2e: silence-then-tone file reversed puts the tone first |
| Display waveforms on clips | ⬜ | waveform data exists (phase 2); drawing on clips is the timeline's work |
| Recording sync with playback (input latency measured + manual Sync offset in ms) | 🟡 | unit (placement trims the head at 0) + e2e (fake mic: take moved earlier by latency + 100 ms). No loopback test on real hardware |
| Record button in the timeline toolbar and R shortcut (press again to stop) | ✅ | e2e `audio2d` (toolbar mic starts, second click stops, clip on a voice-over track) |
| Multitrack audio playback (Web Audio, sample-accurate, any length via PCM cache) | ✅ | e2e: audio clock runs, sources scheduled; offline mix RMS matches source, clip volume, track mute |
| Speed / reverse in audio playback | ✅ | unit (plan + WSOLA stretch: 440 Hz stays 440 Hz at 0.5×/2×) + e2e (export mix of a ramped clip keeps 1 kHz) |
| Keep pitch on speed change (on by default) / pitch shift in semitones | ✅ | unit (2× keeps pitch, +12 st doubles it, durations exact); e2e (keep pitch off → pitch follows speed, 1 kHz → ~250 Hz at 0.25×) |
| Volume line on timeline clips (audio clips and video clips with sound): drag up/down with a dB readout, one undo step; drawn through `audio.volume` keyframes (a drag moves the whole envelope; Shift = fine) | ✅ | unit `tests/core/audioEnvelope.test.ts` (dB↔position mapping, snap to 0 dB) + e2e `tests/e2e/audioenvelope.e2e.cjs` (real mouse drag to -6 dB → mix -6 dB, undo label, keyframed envelope shifted) |
| Fade handles at the clip's top corners (frame-snapped, fades never overlap), ramps drawn on the clip | ✅ | unit (fade math) + e2e (drag 1 s → fadeIn 1,000,000 µs, shown in Properties, mix and exported WAV match the linear fade shape) |
| Waveform on clips follows the envelope (volume keys × fades × normalization) | ✅ | e2e: 1 s fade-in waveform rises from (almost) nothing |
| Audio crossfade under video transitions (equal-power; clips extended into their source handles, dip to/from the cut when there is no handle) | ✅ | unit (spans, handles, keys on clip time, muted side, reversed clips) + e2e (constant RMS through a 1 s dissolve in the mix and in the exported WAV; each side at -3 dB at the cut) |
| Voice changer as a clip setting: 27 presets (None restores), pitch / timbre / intensity; baked into a cached processed copy (like denoise) so preview = export | ✅ | main unit `tests/main/voiceEffects.test.ts` (every preset renders with and without rubberband, same length, robot 100 vs 50 % differ, None = original) + e2e (chipmunk +7 st in the mix, switch preset, 50 % mix, export == preview, None without undo; AI tab chips use the same setting) |
| Audio effects on any clip: low-pass / high-pass / band-pass filter (keyframable cutoff), echo, reverb, distortion, keyframable wet mix; live in the mix graph | ✅ | unit `tests/core/audioTools2.test.ts` (normalize, keyed cutoff, tails, deterministic reverb) + e2e (low-pass keyed 20 kHz → 400 Hz: 4 kHz down > 20 dB in mix and export; reverb tail; chunked export seamless) |
| Audio scrubbing (short grains while dragging the ruler; toolbar toggle, ⇧S) | ✅ | e2e (meters show the tone while scrubbing on, silent off) |
| Track height (drag the header's bottom edge, double-click resets; saved with the project) | ✅ | unit (clamp, migration) + e2e (52 → 104 px, waveform doubles, undo) |
| Waveform follows ducking and transition crossfades | ✅ | e2e (waveform lower under a voice-over) |
| Copy / paste audio attributes (EQ, denoise, enhance, voice effect, audio effects + their keyframes) | ✅ | unit (batch 1 attributes `audio` group copies everything incl. the new fields) |
| Pan (-100 L … 100 R, keyframable) and channel select (stereo / left only / right only / mono mix / swap) | ✅ | unit (StereoPannerNode twin, channel matrices, migration defaults) + e2e (L-tone file: left only gives equal L/R, pan -1 silences R, pan keyframes in the mix and exported WAV) |

## 9–11. Video controls, text, transitions, effects

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Speed change (duration rescales), reverse, freeze-frame source mapping | ✅ | unit (ops + `sourceTimeAt`) |
| One-click freeze frame: timeline ❄ button, Edit > Freeze Frame (⌘⇧F) and clip right-click split the video under the playhead and insert a held frame (3 s default; the Length field in Properties changes it, ripples the track and becomes the next default). Keyframed values are baked at the frozen moment, separated audio is split and rippled too, the hold is silent | ✅ | unit `tests/core/freezeFrame.test.ts` + e2e `tests/e2e/freeze.e2e.cjs` (button, length field, menu command, preview pixels, fast and frame-by-frame exports hold the exact source frame) |
| Ripple insert (CapCut main-track style): drag a clip onto a taken spot on another track (e.g. an overlay clip onto Main at 0:00) and a dashed “Insert here” box shows; dropping puts it there and pushes everything after that point right by its length on every unlocked track (text, overlays, sounds, markers), so sync is kept. Inside a clip the drop goes to the nearer edge. Insert at playhead (timeline button, clip right-click, `,`) puts the selected clip(s) on the main track (video/photo) or their own track and splits the clip under the playhead (with its separated audio). Clips playing across the insert point (background music) and locked tracks stay put; a moved clip's separated audio moves with it. One undo step | ✅ | unit `tests/core/rippleInsert.test.ts` + e2e `tests/e2e/insert.e2e.cjs` (real mouse drag onto Main at 0:00, undo, `,` at the playhead) |
| Add text clips, edit content/size/color | ✅ | e2e adds a title and edits text |
| Locally installed fonts (scans system font folders, reads font names) | ✅ | unit (`tests/main/text.test.ts` reads real font files); e2e font picker lists installed fonts. macOS folders (`/System/Library/Fonts`, `/Library/Fonts`, `~/Library/Fonts`) need a manual check on a Mac |
| Bundled caption fonts: 22 Google Fonts families (OFL / Apache, 210 WOFF2 files, ~3 MB: Anton, Bebas Neue, Oswald, Teko, Barlow Condensed, Big Shoulders Display, Montserrat, Poppins, Inter, Rubik, Kanit, Russo One, Racing Sans One, Black Ops One, Chakra Petch, Archivo Black, Bowlby One, Titan One, Lilita One, Luckiest Guy, Bangers, Permanent Marker), latin + latin-ext + vietnamese; listed first in the font picker by style group; work without installing anything; licences in assets/fonts/LICENSES.txt (built by scripts/fonts/build_fonts.py) | ✅ | unit `tests/main/contentPacks.test.ts` (files, licences, weights) + e2e `tests/e2e/content.e2e.cjs` (all families load, picker groups, Anton draws differently from the fallback, PNG export from the hidden export window equals the preview). Not yet seen on a real Mac |
| Font size, weight, italic, underline, all caps, color, alignment | 🟡 | properties UI for all; e2e changes font family and color; weight/italic/underline/caps not asserted |
| Letter spacing, line spacing, word wrap width | ✅ | unit (`layoutText` wrap + resolver box); UI fields present |
| Text outline, background box (color, opacity, padding, rounded corners), shadow | ✅ | e2e enables each and checks the red box and green outline pixels on the preview canvas |
| Text opacity | ✅ | uses clip opacity (resolver unit-tested); field in text section |
| Text animations: fade, pop, rise, typewriter, slide ×4, zoom in/out (in and out) | ✅ | unit (typewriter reveal, pop overshoot, rise offset); e2e picks typewriter and checks the text is hidden at the clip start |
| Curved text (Curve slider -100…100 in Text properties; arcs up or down, works with typewriter, outline, shadow, background box) | ✅ | unit (arc layout, symmetry, bounds, resolver box); e2e sets curve 70 and checks the box gets taller/narrower, typewriter hides curved text at the start, and a real MP4 export types the curved title in letter by letter |
| Edge-anchored text (left/right aligned text grows away from its anchor) | ✅ | unit (resolver, incl. after editing the text) |
| Editable shapes: rectangle, rounded, ellipse, triangle, star, arrow, line; fill, outline, corners, opacity | 🟡 | library buttons + shape properties; e2e adds a star; only star/rectangle/ellipse seen rendered (screenshots) |
| Titles, YouTube title, lower third, player intro, tennis scoreboard, subtitle templates | ✅ | unit: every built-in inserts with valid layering above video; e2e inserts the scoreboard (6 grouped clips) |
| Tennis title pack + caption styles (13 built-in templates using the bundled fonts): match title, highlights title, point of the match, final score, set break, player card, stat line; captions: bold pop, karaoke, highlight box, clean, comic, one word (word-by-word animation). Text tab groups templates into Titles / Lower thirds / Scoreboards / Captions | ✅ | unit (only bundled fonts, caption word styles, every built-in inserts cleanly) + e2e (match title and bold-pop caption insert with their fonts and word animation) |
| Save selection as a reusable template (stored in the app data folder, reusable across projects) | ✅ | unit (store save/replace/delete, junk rejected); e2e saves the scoreboard and checks the file |
| Manual subtitles (add at playhead, edit text in a list, jump to cue, style whole track) | ✅ | unit (`addSubtitleCue`, style copy); e2e adds/edits cues and applies style to all |
| SRT import (BOM, CRLF, tags, missing blank lines, overlaps, UTF-16/Windows-1252) and export | ✅ | unit (parser, serializer round trip, decoding); e2e imports a file and exports an edited one |
| One-click text styles: 22 original looks (outline, double/triple outline, neon glow, gradients, labels, bubbles); content and position kept, one undo step (TX-019) | ✅ | unit `textLooks.test.ts` (presets reset extras, keep content/wrap/curve); 2a-text-e2e (preset applied, undo) |
| Save a text style / caption style (look + word animation) to the app data folder; apply to any text, in Caption animation chips and the AI caption style list (TP-012, TP-013) | ✅ | unit (`tests/main/textStyleStore.test.ts`, `normalizeSavedStyle`); 2a-text-e2e (saved, file content, applied to another text, caption style saved with its animation) |
| Font picker with search, starred favourites and recent fonts (windowed list, kept in local storage) (TX-005) | ✅ | unit `textBrowse.test.ts` ("hel" → Helvetica families, favourites/recents); 2a-text-e2e + text-e2e (search narrows, star persists, recent stored) |
| Gradient fill (2–4 colours, angle), extra outlines (up to 3 rings), glow (colour, size, strength) drawn by the shared text drawer (TX-013, TX-015, TX-018) | ✅ | unit (gradient line, stroke ring widths, glow passes); 2a-text-e2e (export-renderer pixels: red left / blue right, green outer ring, magenta glow) |
| Bubbles and frames behind text: speech, thought, shout, tag, frame, ribbon; follows the text box, tail position (TX-021) | ✅ | unit (bubble grows with text, overflow); 2a-text-e2e (bubble widens when the text gets longer) |
| Per-letter / per-word In and Out animations (10): letters fade, rise, pop, unblur, wave, drop, spin; typing with cursor; scramble; words slide (TX-026) | ✅ | unit (stagger order, out reverse, cursor, deterministic scramble, resolver exposes the state without layer motion); 2a-text-e2e (wave: letters arrive over time in export frames) |
| Keyframe text font size, letter / line spacing, outline width, box opacity, text and outline colour (colours interpolate per channel) (TX-027, KF-004) | ✅ | unit (`textPropsAt`, packed colour keys); 2a-text-e2e (letter-spacing diamond + typed value → two keys, text widens in export frames) |
| Edit text on the canvas: double-click a title in the preview, type, Esc to finish; one undo step (TX-003) | ✅ | 2a-text-e2e (double-click, type, one undo step) |
| Text box side handles set the wrap width (text re-wraps at the same size); corner handles scale (TX-011) | ✅ | 2a-text-e2e (side drag sets wrapWidth, scale unchanged) |
| Text template search and categories (TP-003) | ✅ | unit `textBrowse.test.ts`; 2a-text-e2e (search "score", lower-third chip) |
| Import VTT, ASS/SSA, LRC and TXT subtitles; export captions as SRT, VTT or TXT from the list and as a sidecar next to an exported video (TX-050, TX-052, EX-013) | ✅ | unit `captionTools.test.ts` (parsers, round trip, range re-basing); 2a-text-e2e (VTT + LRC import, VTT export, export dialog writes final.srt next to final.mp4) |
| Replace current captions when regenerating (AI panel checkbox, same undo step) (TX-035) | 🟡 | unit (`clearCaptionsInRange` + insert leaves one track); UI not driven in e2e (needs a Whisper model) |
| Caption start / end time fields in the subtitle list, clamped by neighbours, word timing kept on the timeline (TX-038) | ✅ | unit (`setCueTiming`); 2a-text-e2e (end 3.50 clamps to the next cue, 2.00 and start 4.5 applied) |
| Caption positions linked across a subtitle track (toggle), platform safe-area guide and "Fit captions" (TX-055) | ✅ | unit (`propagateCaptionMove`, `setCaptionTrackPosition`); 2a-text-e2e (drag one caption, all move, one undo step; safe area guide + fit) |
| Keyword highlight in captions: automatic (your keywords, numbers, long / rare words) or click a word; highlight colour; kept through edits (TX-044, AI-037) | ✅ | unit (`pickKeywords`, `highlightKeywords`, retime keeps marks); 2a-text-e2e ("rally" drawn in the highlight colour in export frames) |
| Text in export matches preview | ✅ | export renders with the preview compositor, which calls `features/text/drawText.ts`; export e2e compares exported frames containing a title with the preview render (PSNR ≥ 33 dB). Styled text (outline/box/typewriter) shares that path but is not separately compared in an export |
| Transitions: 30 style-based (dissolve, dips, flash, blur, slide/push/wipe ×4, zoom in/out, soft zoom, spin, whip ×2, circle, clock, diagonal, blinds, glitch, pixelate) with animated previews, duration slider, applied at the nearest cut | ✅ | unit (every type: endpoints show only the outgoing/incoming clip) + e2e (each applied through the Transitions tab at a cut; GPU and CPU renders agree and differ from a hard cut) |
| Shader transitions (15): film burn, light leak, light flash, ink, burn away, luma fade, wind, liquid, ripple, swirl, morph, zoom punch, chromatic split, block glitch, mosaic. Both clips blended per pixel (WebGL2, same kernels in JS without a GPU); new Light and Distort categories; thumbnails run the real kernel | ✅ | unit (every kernel: exactly A at 0 and B at 1, changes the picture mid-way, stays opaque) + e2e effects (applied through the Transitions tab; GPU and CPU blends both ran and agree, worst mean 0.07/255) + e2e transitions (ink and film burn exports: ink spreads center-first, burn adds warm light; export matches paused preview ≥39 dB). Not yet seen on a real Mac GPU |
| Transitions keep both clips moving (no mid-transition freeze): the outgoing clip eases out and the incoming clip eases in across the window instead of holding their edge frames; live-preview decoders follow the eased rate and pre-roll before the transition | ✅ | unit (`resolve.test.ts`, `playback.test.ts`) + e2e `tests/e2e/transitions.e2e.cjs` (real circle export: both clips advance every few frames; circle and spin exports match the paused preview) |
| Transitions on the timeline: a badge centred on each cut, as wide as the transition; click selects it (Transition properties: style, duration clamped by the shorter clip, Apply to all cuts, Remove); Delete/Backspace and right-click › Remove transition remove it (hard cut again); drag either edge to change the duration; one undo step per edit | ✅ | unit `tests/core/transitionEdit.test.ts` (remove, update + clamps, locked tracks, apply to all, nearest cut, store selection) + e2e `tests/e2e/transitionsTimeline.e2e.cjs` (badge position/width, click select, 1.5 s typed, edge drag + clamp, style picker, Delete, context menu, preview pixels before/after, export matches preview with a dissolve and a hard cut) |
| Apply transition to all cuts of a track (properties button, badge menu, Transitions card right-click › Apply to all cuts, command "Apply selected transition to all cuts" with no default shortcut) | ✅ | unit (5 clips → 4 transitions, replaces existing, one undo step) + e2e (properties button and library card menu, one undo step each) |
| Drag library items onto the timeline: transitions onto a cut (the cut under the pointer highlights; playhead ignored), effects and filters onto the clip under the pointer (highlighted), stickers, Default text/Title and text templates onto a time (dropped-on track when it fits, else a suitable one). Click-to-apply unchanged | ✅ | unit (`visualClipAt`, sticker/text track choice) + e2e (each kind dropped with HTML5 drag events; only the target clip changes; sticker at 1 s on V2, text at 5 s, template at 7 s). Shapes are click-only |
| Body effects in the AI tab: Player outline, Player aura, Spotlight, Background blur, Afterimage trail (cutout of the player, cached, built as grouped editable layers) | 🟡 | unit (`tests/core/bodyEffects.test.ts`: layer order, muted cutout copy, trail lag/fade/keyframes) + e2e with the stand-in cutout model (`ai.e2e`: green outline drawn just outside the player, spotlight greys the background but not the player, trail ghost visible behind a moving subject, one undo removes each). Body Outline and Body Aura kernels (CPU twins) rendered on a real MODNet cutout of TweenerLose2: outline and glow hug the player; where the matte drops the back of the head, the outline does too |
| Body effects in Effects → Body: Body Outline, Body Aura (pulsing), Silhouette, for any layer with transparency | ✅ | unit (halo only outside the shape, subject untouched, aura pulses) + e2e (on a transparent PNG; WebGL2 and CPU agree) |
| Video effects: 32 (color, retro/VHS/film, light leak, glow, distort, blur, stylize, camera shake, zoom pulse), stackable, reorder/enable/remove, keyframable params | ✅ | unit (CPU kernels, deterministic noise) + e2e (each added through the Effects tab; WebGL2 and CPU fallback agree: worst mean diff 0.13/255, p99 2) |
| High-quality blur and glow: Gaussian Blur effect, bloom-style Glow, 512-tap Zoom/Directional Blur, Adjust > Blur keeps frame edges filled, half-float GPU buffers + dithered output | ✅ | unit (exact sigma, single peak, energy kept, premultiplied edges, smooth streaks, monotonic glow falloff, dither) + e2e blur.e2e.cjs (GPU half-float on SwiftShader = CPU, worst mean 0.007/255; no ghost peaks; filled edges). Not yet seen on a real Mac GPU |
| Filters: 58 built-in looks in 10 categories with intensity, incl. Tennis & sport (Hard Court, Clay Court, Grass Court, Night Session, Broadcast, Indoor Lights Fix, Overcast Fix, Highlight Reel, Ball Pop, Golden Match) | ✅ | unit (all distinct, valid LUTs) + e2e (5 applied via UI, GPU = CPU; content.e2e: Ball Pop keeps a tennis-ball yellow and greys a blue court). Looks judged on test colours only, not on real court footage yet |
| Import your own .cube LUTs (3D, DOMAIN_MIN/MAX) | ✅ | unit (parser, errors) + e2e (imported inverting LUT inverts the preview, CPU path and an exported PNG) |
| Stickers: 60 built-in animated vector stickers (8 categories) + import your own sticker packs (PNG/JPG/GIF/WebP/SVG) | ✅ | unit (SVG sanity, PNG cache) + e2e (heart lands on an overlay track with its heartbeat loop and draws red; pack import copies into ~/Movies/CreatorLand/Library) |
| Tennis sticker pack (22 original drawings: ball, racket, crossed rackets, fast ball, bounce, scoreboard, ACE!, WINNER, MATCH/BREAK/SET POINT, GAME SET MATCH, DEUCE, LOVE, OUT!, IN, court, net, trophy, serve speed, shot path, WHAT A SHOT) + 320 Noto Color Emoji (Apache-2.0) in 9 categories under Stickers > Emoji, searchable, each with a default loop animation | ✅ | unit (ids, SVG files self-contained, licence, raster cache accepts emoji ids) + e2e (ACE! and the tennis emoji land on the timeline; the emoji draws its yellow-green ball in the preview). No animated Lottie stickers: no redistributable source was reachable |
| Loop animations (pulse, bounce, spin, wiggle, float, swing, heartbeat, flicker) on any visual clip | ✅ | unit (motion math) + e2e (sticker moves between frames) |
| Music loops (6), synthesized locally, license-free; preview + add at playhead (the 30 synthesized sound effects were removed in Dec 2026) | 🟡 | unit (all render, loudness-normalized, valid WAV) + e2e (a loop lands on an audio track and is audible in the mix). Sound quality is only judged by numbers: nobody has listened to them yet |
| Bundled sound-effects library: 119 sounds in 7 categories (Tennis 13, Crowd 14, Whooshes & risers 28, Hits & impacts 10, Pops, clicks & dings 29, Comedy & reactions 13, Camera & tech 12): Steven's 12 plus 107 CC0 sounds from Freesound (HQ previews), each credited to its author with a link (LICENSES.md + Sounds tab credits), Opus, ~2.6 MB; search by name/tag/description, hover preview, drag to timeline, + at playhead. Added with scripts/sfx/add_sounds.py (format: resources/sfx/README.md). Projects that used a sound removed in Dec 2026 keep their Library copy or show it as missing media (silent, no crash) | 🟡 | unit `tests/main/sfx.test.ts` (catalog, every file decodes, peaks -6..-0.9 dBFS, CC0 + author + link per Freesound sound, copy into Library/Sound Effects) + e2e `tests/e2e/sfx.e2e.cjs` (categories, search, hover preview, + adds tennis hit and tennis smash audibly, drag applause onto timeline, per-sound credits, missing old sound). Nobody has listened to the sounds yet (levels and trims only checked by numbers); 'Ball on racket' needed +21 dB so may be noisy |
| Import your own sound packs (WAV/MP3/M4A/AIFF/FLAC/OGG) | ✅ | unit + e2e (pack listed after import) |
| Adjustment layers (CapCut-style): timeline "Adjustment" button adds one over the selected clips (else 5 s at the playhead) on an adjustment track above the footage; its Adjust sliders, filter, effects (incl. shake/zoom pulse), mask and keyframed opacity apply to every layer below it; "Cover whole video" stretches it over the whole timeline; saved in .cland | ✅ | unit `tests/core/adjustment.test.ts` (placement, spans, resolve, no transitions, fast-export fallback, JSON round trip) + e2e `tests/e2e/adjustment.e2e.cjs` (footage greyed/inverted while the title above keeps its colour, GPU = CPU, live preview, opacity ramp, mask, filter + effect from the library tabs, shake, MP4 export matches the editor render ≥ 35 dB, save + reopen renders the same) |
| Blur region: timeline "Blur region" button (selected clips, else the whole video), drag a box on the preview, move/resize it there, Blur or Pixelate with keyframable strength, box/oval or any mask shape, feather, follows a motion track; titles above stay sharp | ✅ | unit `tests/core/blurRegion.test.ts` (span, placement, style switch, drag rect, mask follows a track) + e2e `tests/e2e/blurregion.e2e.cjs` (real pointer drag draws/moves/resizes + undo, only the box is blurred and the title stays sharp, GPU = CPU for blur and pixelate, live preview, mask follows a track, MP4 export matches the editor render) |
| Effects, filters and LUTs render identically in export | ✅ | e2e: exported PNG with an effect + imported LUT equals the preview render |
| Live effect previews: hovering an effect or filter card shows it on your clip in the player (selected clip, else the clip under the playhead) with no undo step and no project change; animated effects (glitch, shake…) keep moving in the paused player and on the hovered card; effect/filter thumbnails are rendered from your clip's frame at the playhead, transition cards from the two clips at the cut | ✅ | e2e `tests/e2e/livepreview.e2e.cjs` (player pixels change on hover and return exactly on leave, undo depth unchanged, paused player + card animate, click commits the same pixels). Transitions preview on the card only, not in the player |
| Effect / filter segments (batch 2E, FX-004/FX-022): an effect or filter clicked with no clip under the playhead, or dropped on empty timeline space, becomes a 2 s adjustment segment; "Apply to: All layers below / Main track only" | ✅ | unit `tests/core/effectsBatch2.test.ts` + e2e `tests/e2e/2e-effects.e2e.cjs` (segment from a click, Main track only leaves a title above untouched while the footage is inverted, GPU = CPU) |
| Clarity and Brilliance sliders, per-clip Adjust intensity and Adjust/filter order, white balance eyedropper (CO-004, CO-025, CO-023) | ✅ | unit (CPU twins, order, mix, WB solver) + e2e `2e-effects` (GPU = CPU for clarity, brilliance and filter-first; mix 0 = no Adjust; WB pick turns a warm grey neutral in one undo step) |
| Frame effects (cinema bars, film frame, rounded frame), light effects (lens flare, bokeh, light rays) and particles (snow, rain, confetti, hearts, sparkles), deterministic per frame (FX-008, FX-009, FX-013) | ✅ | unit (bars rows, snow falls, deterministic) + e2e `effects.e2e.cjs` (every effect card, GPU = CPU) |
| 13 more shader transitions: zoom/camera, shape reveals, 3D cube/flip/door/page curl (TR-004, TR-006, TR-007) | ✅ | unit (A at 0, B at 1, opacity) + e2e `effects.e2e.cjs` (every transition, blended on GPU and CPU, GPU = CPU) |
| Transition hover preview in the player: loops the transition at the cut near the playhead, no undo step (TR-012) | ✅ | e2e `2e-effects` (player animates while hovering, no transition added, frame restored exactly on leave) |
| Split-screen layouts 2/3/4/9 panels from the selected clips (FX-012, VE-038) | ✅ | unit (2×2 quadrants, no overlap, no letterbox) + e2e `2e-effects` (quadrant colours, GPU = CPU, one undo step) |
| Video scopes (waveform, RGB parade, histogram, vectorscope) and before/after split compare in the player (CO-014, CO-018) | ✅ | unit (scopes maths, compare project) + e2e `2e-effects` (red frame: parade 253/0/0, vector peak on the red target; compare left shows the ungraded colours, no undo step) |
| Effects/transitions checked on a real Mac GPU (Metal via ANGLE) | 🟡 | all tests ran on Linux with SwiftShader |
| Reverse video from the UI (Speed panel toggle, clip right-click, Alt+Shift+R), smooth reversed playback from a cached reversed copy made by FFmpeg in the media job queue (VE-005) | ✅ | unit (`setClipsReverse` with separated audio, `tests/main/reverse.test.ts`: chunked reverse holds every frame once, last first, cached job) + e2e: live playback plays the reversed copy with a new frame on nearly every redraw and descending frames; export frames 0..59 = source 119..60 |
| Constant speed 0.1×–100× and a Duration field; clips above 10× are silent, above 16× seek-driven (VE-006, KF-014) | ✅ | unit (speedForDuration, 50×/100×, muting, decoder mode) + e2e (Duration 2 s on a 4 s clip = 2×, 50× = 0.08 s, field clamps to 100×) |

## 12. Preview

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Play/pause/restart, frame stepping, timecode + duration | ✅ | e2e (Space plays ~1s, arrow steps a frame) |
| Aspect ratios 16:9, 9:16, 1:1, 4:3, 21:9 | ✅ | e2e switches to 9:16 and back |
| Fullscreen preview | ✅ | dropseek-e2e: the button puts the preview stage fullscreen and the canvas grows; Esc or the button exits. It never worked before: the session permission handler denied the `fullscreen` permission |
| Frame-accurate video decoding (paused / scrubbing / frame step) | ✅ | e2e: frame-numbered fixture, exact frames at 6 times + live canvas after seeks and → step |
| Smooth scrubbing on long-GOP 4K / HDR footage (iPhone HEVC): the player never goes blank while dragging (keeps the last landed frame), a running seek is left to land instead of being replaced on every move, and decoded keyframes (≤960 px copies, built in the background while paused, 384 MB cap) show instantly while the exact frame decodes | ✅ | unit `tests/core/scrubFrames.test.ts` + e2e `tests/e2e/scrub.e2e.cjs` (frame number burned into the footage, read on every redraw of a 3 s drag): 1080p60 H.264 with 2 s GOPs went from 18 of 19 redraws blank to none, 10 different frames shown, release → exact frame 626 → ~300 ms in the 4-core container. The same test runs an iPhone-style 4K HEVC Main10 HLG file on the macOS runner (VideoToolbox) and logs its numbers. Not yet felt on Steven's Mac |
| Audio/video sync during playback (audio clock master) | ✅ | e2e: shown frame within 3 frames of the clock (one sample may reach 5 on the slow 2-core CI runner); clock rate within 0.2 s of wall time. Real-hardware sync: MAC-TEST step 7 |
| Audio stays on the video's timeline over long clips (holes in the audio timestamps, late-starting audio) | ✅ | decoded audio for preview, export and waveforms follows timestamps (AI captions/voice use the same filter, not separately tested); main test (MKV + MP4 with a dropped AAC frame every second: no drift over 40 s; audio starting 0.5 s late keeps its offset) + e2e `avsync` (40 s clip: flash and beep coincide at 2/20/38 s in the mix, and within one frame in an exported MP4). Not yet checked on Steven's own files |
| Export render API (same compositor, exact frames, offline audio mix) | ✅ | e2e uses it for all pixel and RMS checks |
| Preview quality (Full, 1/2, 1/4), canvas zoom, proxies toggle | 🟡 | implemented; not tested |
| Reverse / freeze-frame video, speed changes in preview | 🟡 | seek-driven / rate-driven; unit-tested decisions, no e2e |
| Custom resolution, preview quality, canvas zoom, guides, safe areas, blurred background | ⬜ | Phases 4–5 (blurred background in model) |
| Aspect presets Original (first clip), 16:9, 21:9, 2.35:1, 2:1, 1.85:1, 4:3, 1:1, 4:5, 3:4, 9:16 and custom W × H (even, 16–8192) in the player menu and Project panel (VE-020, VE-021, PM-016) | ✅ | unit (ratios, even sides, Original with rotation, clamping, normalized layout kept) + e2e (Original = 320×180, 2.35:1 = 2538×1080, typed 1201×628 → 1202×628, undo) |

## 13. Project management

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Undo/redo (one step per gesture) | ✅ | unit (store) + e2e |
| Dirty-state tracking (dot in toolbar, macOS close button) | 🟡 | unit for dirty flag; macOS indicator unverified |
| Schema version + migration framework, validation | ✅ | unit (`validateProject`); migrations ready, none needed yet |
| Home dashboard (new with aspect presets, open, search, covers) | ✅ | e2e |
| Save / Save As / open (atomic write, .bak fallback, schema check) | ✅ | unit (round trip, damaged file → .bak, newer schema refused) + e2e save; Save As dialog not e2e-tested. Dec 2026 hardening: every write is temp file + fsync + rename (no 0-byte files after a power cut), saves to one file run one at a time, a damaged file never replaces the good .bak; unit `tests/main/autosaveHardening.test.ts` (overlapping saves, leftover temp file, a process SIGKILLed mid-write 6× always leaves a complete file). Power loss itself untested (needs a real Mac) |
| Auto-save to file (30 s, and on leaving/closing) | ✅ | e2e: unsaved edit is written on window close |
| Crash recovery | ✅ | e2e: edit, SIGKILL the app, relaunch → Recover restores the edit. Dec 2026 hardening: snapshot only rewritten when the project changed (no 5 s re-send of big projects), never overlapping a save; writes/clears ordered per project (a snapshot can't outlive the save that cleared it); identical-to-file snapshots not offered; previous snapshot kept as fallback; unreadable snapshots moved to Autosave/Damaged instead of deleted, newer-format ones kept; snapshot failures (disk full) shown once; a crashed editor renderer reloads the window and offers recovery (max 3 per minute). unit `tests/main/autosaveHardening.test.ts` + e2e `tests/e2e/long4k.e2e.cjs` |
| Long 4K project start to finish | ✅ | e2e `tests/e2e/long4k.e2e.cjs`: 3 min 4K UHD 30 fps timeline (36 cuts of three 4K sources, titles, dissolves, music) built in the UI, app SIGKILLed halfway → recovered exactly, renderer crashed → window reloads and recovers, save/quit/reopen identical, full 4K export checked (3840×2160, 5400 frames, audio length, every cut shows the right source), editor responsive during export. Length via CL_LONG_SECONDS. Container: ~10 fps 4K export on CPU; Steven's Mac not measured |
| Rename / duplicate / move to Trash from the dashboard | ✅ | unit + e2e (Trash verified on Linux; macOS Trash uses the same Electron API) |
| Templates (save as template, new from template) | ✅ | e2e |
| Edit templates: save the selection (or whole timeline) as an Intro / Outro / Edit / Overlay template with placeholder clips (Templates tab) | ✅ | unit (mini project, slots, group members, separated audio, JSON round trip, junk/overlap/relative paths rejected, store files) + e2e `templates.e2e.cjs` (file written to Templates/Edit Templates) |
| Use a template: fill placeholders (pick, drag from Media/Finder, Add clips…), place at start / playhead / on top / after the end | ✅ | unit (keeps length, keyframes, filter, transition, layering, markers; ripple; overlay; outro; photo fills; too-short video shortened with a warning) + e2e (fills 2 slots, existing video pushed right, preview shows the new footage, one undo step). Finder drop onto a slot row not e2e-tested |
| Replace clip (right-click › Replace clip…): new footage keeps place, length, effects, keyframes, transitions | ✅ | unit (video↔photo, follow-cam/stabilization/separated audio dropped) + e2e |
| Package project with media (copies originals, portable) | ✅ | unit (dedupes names, skips missing, survives being moved) + e2e |
| "Save changes?" prompt when auto-save is off | 🟡 | Implemented; not e2e-tested |

## 14. Export

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Renders with the preview's own renderer (layers, transforms, keyframes, masks, text, blend) | ✅ | e2e: every one of 120 exported MP4 frames shows the right source frame (frame-numbered fixture); 6 full frames vs editor render PSNR 37–43 dB; PNG export bit-identical to the render |
| Audio mix in export equals the preview mix | ✅ | e2e: MP4/WAV tone at source level, length = video length; mono keeps level |
| MP4 (H.264/HEVC + AAC), MOV (H.264/HEVC/ProRes + AAC/PCM), WebM (VP9 + Opus) | ✅ | e2e probes codec/tag/fps of each; unit tests for every argument set |
| MP3 and WAV (16/24-bit, mono/stereo) audio-only export | ✅ | e2e |
| M4A (AAC) and FLAC (16/24-bit) audio-only export; MP3 hidden when the FFmpeg build lacks libmp3lame | ✅ | unit (args) + e2e `audio2d` (M4A probes as AAC ~192 kb/s, FLAC bit-identical to WAV) |
| Master loudness target on export (-14 / -16 / -23 LUFS, -1 dBTP ceiling) | ✅ | main unit (three targets ±0.5 LU, TP ≤ -1) + e2e (exported WAV -14 ±0.5 LUFS, TP ≤ -1) |
| PNG/JPG frame export (playhead frame or numbered sequence) | ✅ | e2e |
| VideoToolbox hardware encoding (H.264/HEVC/ProRes) on Apple Silicon | 🟡 | Encoder picked only after a test encode passes, else software + note (unit-tested). **Not yet run on a Mac**; the bundled macOS FFmpeg must include VideoToolbox |
| Resolution presets 480p–4K, custom size (letterbox if aspect differs) | ✅ | unit (preset math) + e2e (720p, 360×360 letterbox, 4K job started) |
| Frame-rate presets incl. exact 23.976/29.97/59.94, custom fps | ✅ | unit + e2e (25, 29.97 → 30000/1001) |
| Quality presets, target bitrate, encoder speed, audio codec/bitrate/sample rate/channels | ✅ | unit (args) + e2e (bitrate, 44.1 kHz MP3, mono WAV) |
| Range export: whole project, selected clips, custom in/out | 🟡 | custom range e2e-tested (frames 30–59 exactly); "selected clips" option implemented, untested |
| Queue, progress, ETA, render fps, cancel, history (persisted) | ✅ | e2e: 7 jobs queued at once run in order; cancel deletes the partial file; history shown with Finder/Open buttons; ETA unit-tested |
| Keep editing during export (snapshot + background worker window) | ✅ | pressing Export goes straight back to the editor (progress on the toolbar chip, notification at the end); the export window and its FFmpeg processes run below normal priority so the editor goes first (unit `tests/main/exportPriority.test.ts`). e2e `bgexport.e2e.cjs`: during a running export the editor keeps drawing, plays, scrubs to the exact frame, edits and undo/redo work, and the file is the project as it was when Export was pressed; `3e-media` step 9: a colour changed mid-export stays out of the file |
| No watermark | ✅ | nothing is added; PNG export bit-identical to the render |
| Never overwrite originals; only write user-chosen paths | ✅ | e2e: output = imported file refused; unchosen path refused |
| ⌘E opens the export dialog | ✅ | e2e (menu command path) |
| Export speed | 🟡 | Fast path: timelines that are footage cuts + static titles/images are cut, composited and encoded by FFmpeg itself (titles drawn once per state): 20 cuts + title at 1080p 59.94 runs 27 → ~70 fps in the 4-core cloud container (libx264); e2e proves the frames equal the paused preview (cuts, gaps, title, colour variants, 59.94/30 fps) and that other timelines fall back. Fallback path: sequential WebCodecs decode instead of a seek per frame (4.9 → ~30 fps; 33 fps reported on Steven's Mac). The job shows which path ran and why. Transitions, PiP and effects no longer drop the whole export off the fast path: only their windows are rendered by the app and spliced in (1080p 59.94 minute with 9 transitions: 190 s → ~100 s in the container; e2e proves the result equals the frame-by-frame export and the paused preview for circle and spin). Everything the fast path can't cut (HDR, speed changes, animated titles, mostly PiP/effects) now goes through the GPU export path: GPU canvas → WebCodecs hardware encoder (VideoToolbox), FFmpeg only muxes; e2e proves the same frames and colours as the CPU export, HLG footage included. HLG (iPhone HDR) footage now takes the fast path with Chromium's tone mapping sampled as a 3D LUT through the footage's own decoder (e2e: matches the frame-by-frame export within ≈38 dB PSNR with H.264 HLG in the container; **HEVC on a Mac not verified yet**, CI was blocked). Static blur regions (Gaussian blur + mask) are blurred by FFmpeg instead of forcing frame-by-frame (e2e blurfast: ≈38–40 dB vs the app's blur, SDR and HLG). Follow-cam / reframed / zoomed / fitted footage (moving camera keyframes, 16:9 in a 9:16 Reel) is cropped by FFmpeg on the fast path (e2e followfast: same frames as the frame-by-frame export, no repeated or skipped frame at clip starts, SDR and HLG); only frames where the zoom itself animates are rendered by the app. **Neither path measured on Steven's Mac yet** (the macOS build workflow logs a 1080p timing) |
| Export keeps running in the background / Mac doesn't sleep | ✅ | e2e: export with the editor window hidden runs at full speed; power-save blocker on during export and released after (e2e). Closing a laptop lid still sleeps the Mac |
| Export frame rate defaults to the project; "Match source" (VFR 59.6 → 59.94) | ✅ | unit (`snapFps`, `footageFps`) + e2e (default "Project (30 fps)", Match source exports 60000/1001 and is remembered, project "Use 59.94 fps (footage)" button) |
| Export presets (built-in platform presets, save/delete your own, default preset in Settings) | ✅ | unit (every built-in validates; save/load round trip) + appshell-e2e (vertical 1080×1920/30/H.264, saved WebM preset reappears as the Settings default) |
| Instagram Reels / TikTok export: "Export for" buttons + File › Export for Instagram Reels… / TikTok… (1080×1920 H.264 High MP4, footage frame rate capped 23–60, 14/20 Mbit/s, AAC 48 kHz at -14 LUFS, faststart, captions burned in, whole video); upload checks (9:16 / black bars, codec, fps, bitrate, length limits 3 s–20 min Reels / 10 min TikTok, 4 GB, sound, captions under the app buttons with "Move captions up") | ✅ | unit `tests/core/socialExport.test.ts` + `socialexport.e2e.cjs` (menu opens the Reels preset, caption fix, export probed: 1080×1920 59.94 fps H.264 High/AAC, no subtitle stream, captions burned at the new spot). Uploading to the apps themselves not tested |
| Offline-media check before export (list, Relink…, Search a folder…, Export anyway) | ✅ | unit (`mediaUsedInRange`) + appshell-e2e (file deleted after import is listed and marked missing) |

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
| Cache size and clear per category (never user media/projects); in-use items regenerate | ✅ | unit (`tests/main/appShell.test.ts`) + appshell-e2e (clear thumbnails + proxies; proxy and thumbnails regenerate) |
| Render cache: heavy sections marked on the ruler, Render preview (⌥⌘R) renders them in a hidden worker with the export renderer, playback plays the file (PF-006) | ✅ | unit `tests/core/renderCache.test.ts`, `tests/main/renderCache.test.ts`; rendercache-e2e (exact paused frames, playback A/B, edit → needs render, undo → rendered, Settings › Storage) |
| Compound clip Pre-process (KB-047) | ✅ | rendercache-e2e |
| Export reuses app-rendered windows / heavy frame-by-frame segments from earlier exports, bit-exact (EX-029) | ✅ | unit `tests/main/renderCache.test.ts` (RGBA round trip); rendercache-e2e (framemd5 identical, job note; effects export 11× faster) |
| Long-session soak, capped image / animation / render caches (PF-018) | ✅ | rendercache-e2e soak: play / scrub / edit / undo; RSS ≤ 1.5×, JS heap after GC flat, no GL objects leaked |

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
| ⌥G create compound clip, ⌥⇧G break apart (KB-022); Edit / Leave compound commands are bindable | ✅ | compound-e2e presses both keys |

## 17. Development requirements

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Modular architecture (UI, timeline state, media, preview, audio, persistence, export) | ✅ | docs/ARCHITECTURE.md |
| One timeline model shared by preview and export | ✅ | `core/composition/resolve.ts` |
| Path validation, no unrestricted fs/shell in renderer | ✅ | e2e + code review |
| Error handling and user feedback | 🟡 | operations return errors → toasts; broader coverage per phase |

## 18. Offline AI tools (AI tab)

Real model inference could not run in CI: the cloud test machine can't reach huggingface.co.
Every pipeline is tested end to end in the real app with deterministic stand-in models
(`tests/e2e/ai.e2e.cjs`, `CREATORLAND_AI_FAKE_ENGINES=1`); what is untested is the models'
own output quality and the download itself. transformers.js + onnxruntime-node were checked to
load inside Electron. Mark ✅ once checked on a Mac.

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Optional model downloads (size, license, delete, cancel), never at install | 🟡 | UI, marker files, cancel and "not downloaded" errors e2e/unit-tested; real download from huggingface.co untested |
| Jobs run offline in a background worker with progress and cancel | ✅ | utility-process worker e2e-tested; queue order/cancel unit-tested; remote loading disabled except for downloads |
| Auto captions from speech → editable caption track | 🟡 | block splitting, timing, cue splitting, clip speed/reverse mapping unit-tested; UI → caption clips e2e-tested; real Whisper (GitHub sherpa-onnx export) measured in batch 4, see below |
| Quick captions: select clips, press ⌘P (rebindable; also a button in the AI tab and Generate captions in the clip menu) → 2-3 word captions, Classic look (Montserrat bold, white, black outline), near the bottom third on vertical video; replaces captions in that span, one undo step | ✅ | unit `speechEdit` (no stranded single word inside a phrase, look and position); e2e `ai` (shortcut, look, replace, undo) with the stand-in recognizer; checked by hand with real Whisper Base on an 11 s speech clip. Not yet tried on Steven's Mac |
| Animated word-by-word captions (word timing from Whisper, 7 caption styles: highlight, pop, boxed word, karaoke, word by word, bounce, one word) | 🟡 | unit: word diff on text edits, trim/split keep words on their sound, animation states, direct-export frame reuse; e2e `captions` with a fake recognizer: word times reach the clips, the spoken word is drawn in colour and moves word to word, text edit keeps timings, style applies to the whole track + undo, PNG export identical to the preview mid-pop, MP4 export highlights each word. Real Whisper word timestamps (the `_timestamped` models) untested here: huggingface.co is blocked in the test container |
| Editable word timing (In/Out per word, spread evenly) | 🟡 | timing edit rules unit-tested; list shown and updated in e2e; editing the fields by hand not e2e-tested |
| Caption language choice and translate-to-English | 🟡 | passed to Whisper; untested without the model |
| Text to speech with macOS voices (at playhead, or read selected text/captions) | 🟡 | e2e with a fake `say`; real macOS voices untested |
| Voice changer: 11 presets (chipmunk, deep, monster, robot, alien, echo, hall, telephone, megaphone, whisper, shaky) | ✅ | each preset rendered with real FFmpeg; pitch shift measured; e2e applies robot to a video, hears it in the mix, undo restores |
| Background removal for videos (VP9 alpha WebM) and photos (PNG) | 🟡 | encode/decode with alpha e2e-tested. Real MODNet (photographic weights, run outside the app's download path because huggingface.co is blocked here) on TweenerLose2 (wide back-court shot, player 10–20% of frame height), 262 frames sampled at 10 fps: the plain full-frame matte lost the player (under ¼ of the usual area) on 21 frames, the person-focused matter on 0, and was never worse on any frame. TweenerFailReel (9:16, closer shots, cuts): no frame worse, no real gain (the player is already big). Known gaps: back of a dark-haired head against a dark fence is often dropped (MODNet misses it on many frames; u2net human-seg and RVM, tried for comparison, were inconsistent there too); far players behind the net and a dark kit against the dark indoor curtain are often missed by both the old and the new pass; whole pipeline about 2x slower than before |
| Auto reframe to 9:16 / 1:1 / 4:3 / 16:9 with editable camera keyframes | 🟡 | motion tracking (no model) unit-tested on real video; keyframe math checked through the resolver; e2e keeps a moving subject centred in 9:16; person tracking with MODNet untested |
| Packaged app includes the AI runtime (arm64) without models | 🟡 | electron-builder unpacks onnxruntime-node/sharp, drops non-Mac binaries (checked in a darwin-arm64 package built from Linux); loading them on a Mac is MAC-TEST steps 14–16 |
| Remove pauses (auto jump-cut): automatic or manual quiet level, shortest pause, padding kept next to speech, preview list with per-pause untick, one undo step; clip, separated audio and captions cut together; command + Edit menu | ✅ | unit `speechEdit` (pause cuts through trim/speed/reverse, padding, ripple on video + linked audio, transcripts stay in sync) + `tests/main/smartCut` (levels of a real file find the pauses); e2e `speech`: 2 pauses found on a 9 s file, cut, export is 6.5 s with no silence over 0.5 s left, undo, menu command |
| Transcript editing: word list from caption word timing, click seeks, Shift/Cmd selection, Delete cuts the words from the video, its audio and the captions (one undo step) | ✅ | unit (word spans → ripple cut, source times after the cut); e2e `speech` with the fake recognizer: delete "caption 2." cuts that span, caption 3 stays on its sound, undo restores. Real Whisper word timing untested (see auto captions) |
| Filler words ("um", "uh", "erm"…, optional "like"/"you know"/"I mean") and repeated words: find, review, remove all in one step | ✅ | unit (fillers, 1–3 word repeats, exact 2.0–2.3 s cut); e2e `speech` removes an "um" exactly. Whisper's tendency to drop fillers: "Keep filler words" verbatim prompt (batch 4, see below) |
| Split by scene: FFmpeg scene scores in main (cached per file + span, progress, cancel), sensitivity slider, split the selected video (and its separated audio) at each shot change | ✅ | `tests/main/smartCut` (4 concatenated shots → 3 cuts within a frame, cache hit, cancel); unit (threshold, min shot, speed/trim mapping, linked audio); e2e `speech` splits 4 shots at their first frames |
| Caption tools: find & replace across captions/text (case, whole word, all text), Enter splits a caption at the cursor, merge with next / merge selected, re-split a track to Short/Medium/Standard or max characters, caption length when generating, select all / Shift/Cmd select, delete selected, match style of selected | ✅ | unit (`captionEdit`: replace keeps word times, split at word, merge, re-split keeps every word's time, max 3 words); e2e `speech` drives each control and undo |
| Motion tracking, speed curves, beat sync | ⬜ | Handled by another work stream |
| Beauty retouch, body effects, script-to-video, cloud libraries | ⬜ | Out of scope (need large generative models or online content) |
| Background removal, Subject "Any object" (products, animals, things): optional ISNet general (171 MB) or U²-Net small (4.4 MB) from rembg's GitHub release (Apache-2.0), onnxruntime-node in the AI worker; photos and videos; edge steadiness slider (matte smoothing over time) | ✅ | real models: `tests/main/objectCutout.test.ts` (product shot with no person: ISNet IoU 1.00, U²-Net small 0.95; whole photo task IoU 1.00) + e2e `tests/e2e/derived.e2e.cjs` (real U²-Net small in the Electron utility process via the AI tab: IoU 1.00 against the true shape; table removed). ISNet ~4–5 s/frame on the 4-core cloud container (CPU) |
| Model manager: every model marked Optional, size, licence, source host, disk path, Verify files (SHA-256 recorded at install; published checksum for direct downloads), Download again, delete; direct downloads resume an interrupted transfer (HTTP Range) and are only installed after the checksum matches | ✅ | unit (resume after a dropped connection, wrong checksum rejected and deleted, damaged/missing file reported, delete) + e2e (Optional badge/licence/source on ISNet, disk path and Verify on U²-Net small). Download through Electron `net.fetch` (system proxy) from github.com not run in CI; the release URLs and checksums were checked with curl |
| AI noise removal (AU-015 / AI-013): Reduce noise › AI noise removal runs DeepFilterNet 3 (optional 8 MB ONNX from GitHub, MIT/Apache) as a queued AI job baked into the decoded-audio cache (preview = export); standard afftdn until the model is installed or if the pass fails | ✅ | unit `tests/core/deepFilter.test.ts` + `tests/main/deepFilterNet.test.ts` (opt-in real model: +12.1 dB SNR, speech in white noise at 5 dB; +8.0 dB in speech-band noise; 0-sample lag; ~15x real time) + e2e `tests/e2e/3g-ai.e2e.cjs` (stand-in network) |
| Caption translation / bilingual captions (AI-003): optional Opus-MT models (en→es/fr/de/zh, es/fr/de/zh/ja→en); AI tab › Translate captions adds a subtitle track with the same cue times, bilingual or translation only | 🟡 | unit `tests/core/translate.test.ts`, `tests/main/ai.test.ts`; e2e with a stand-in translator. Real Opus-MT weights (huggingface.co) untested |
| Natural text to speech (AI-015 / TX-029): optional Kokoro-82M (19 US English voices) with a dictionary G2P (misaki lexicons, no eSpeak); works without macOS `say` | ✅ | unit `tests/core/g2p.test.ts`, `tests/main/kokoro.test.ts` (opt-in real model) + e2e (stand-in voice) |
| Reframe and body effects use the object cutout model when the person model is missing; body effects Clone ×3 and Flame (AI-009, AI-028, FX-017, VE-045) | ✅ | unit `tests/core/bodyEffects.test.ts`, `tests/main/ai.test.ts`; opt-in real U²-Net small on vtest.avi (`tests/main/realSubjectModels.test.ts`); e2e |
| Speech models from GitHub (batch 4, stream 4c): Whisper tiny/base/small (sherpa-onnx export, MIT weights) as pinned .tar.bz2 release assets, unpacked in TS and checked file by file; run with onnxruntime-node (no huggingface.co, no sherpa runtime); word timestamps from the decoder's cross-attention (patched in memory) + DTW + energy snapping | ✅ | unit `tests/main/sherpaWhisper.test.ts`, `tests/main/bzip2.test.ts`; opt-in real models: test sentence transcribed; Kokoro-spoken 29 s script with 5 fillers: phrase edges median 6 ms, p90 15–63 ms, max ≤ 0.34 s (tiny/base/small), 5/5 fillers; real download from github.com → verify → load (opt-in) |
| Keep filler words when captioning (AI-006 / TX-046 / AU-054): verbatim prompt, so Smart cut can find and remove "um"/"uh" | ✅ | e2e `tests/e2e/4c-speech.e2e.cjs` (stand-in recognizer writes the fillers; both removed exactly, one undo). Prompt benefit on natural human speech not measured (Kokoro fillers were found with and without it) |
| Isolate voice / Remove vocals (AU-020): clip audio "Voice / music", optional Spleeter 2-stems (71 MB, MIT, GitHub), cached processed copy of the decoded audio (preview = export), full mix until the model is installed | ✅ | unit `tests/core/spleeter.test.ts`, `tests/main/spleeter.test.ts` (opt-in real model on a Kokoro voice + synthetic band: voice −26.7 dB in "Remove vocals", band −34.5 dB in "Isolate voice", 7.6x real time); e2e `4c-speech` (stand-in separator: preview mix + exported WAV, undo/redo, saved) |
| AI upscale / Enhance quality (PH-013, VE-031, AI-023): AI tab › Enhance quality, 2× or 4× (video ≤ 3840 px, photo ≤ 6144 px). Optional Real-ESRGAN realesr-general-x4v3 (official BSD-3 `.pth` from the Real-ESRGAN GitHub release, 4.9 MB); the app builds the ONNX graph itself; tiled; photo → PNG, video → H.264 MP4 with the sound; clip media swapped in one undo step; command `upscaleClip` | ✅ | unit `tests/main/imageAi.test.ts` (graph maths, tiling = one pass, checkpoint reader, jobs; opt-in REAL model: 4× edge energy 2.1× bicubic, PSNR −1.2 dB) + e2e `tests/e2e/4d-imageai.e2e.cjs` (real model when present) |
| Remove object (PH-011 photos, AI-030 a fixed area of video): brush dialog (size, undo stroke, clear) on the frame at the playhead; optional LaMa (Apache-2.0, OpenCV Zoo ONNX, 88 MB, pinned GitHub LFS URL); crop around the mask → 512² → blended back inside the feathered mask only; video: same mask every frame + temporal steadying; command `removeObject` | ✅ | unit `tests/main/imageAi.test.ts` (opt-in REAL LaMa: hole error 10.4 vs 81 before, ring 6.9, no red left) + e2e (photo ball, video logo: flicker 0.00/255) |
| 3D photo (PH-024): AI tab › 3D photo (push in / sweep / circle, depth amount) turns a photo clip into a video clip of the same length (≤ 20 s, 30 fps) with depth parallax; optional Depth Anything V2 Small (Apache-2.0, ONNX from GitHub, 95 MB); command `photo3d` | ✅ | unit `tests/main/imageAi.test.ts` (near/far layers move differently; opt-in REAL model orders floor depth correctly) + e2e |

## 19. Speed curves, motion tracking, beat sync, multi-camera

All of these run offline. Data lives in the shared model (`speedCurve` on media clips,
`tracking`/`trackingLink` on clips, `beats` on media, `project.multicams`), so preview and
export read the same thing. E2E: `tests/e2e/motion.e2e.cjs` drives each feature in the real app.

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Speed curves: 8 presets (Hero, Montage, Bullet time, Flash in/out, Ramp up/down, Pulse) | ✅ | unit (monotone mapping, exact ends) + e2e (Hero via UI; export renderer shows 1× and 0.25× sections at the right source frames) |
| Smooth slow-mo (per clip): blends the two neighbouring source frames by position wherever the clip plays slower than 1× (constant speed or curve) | ✅ | unit (weights, ramps, freeze frames excluded) + e2e `smoothmotion.e2e.cjs` (0.25×: exported frames ramp evenly instead of repeating 4×; export = paused preview; WebCodecs export decode = seeks). Frame blending, not optical flow: fast objects show a soft double image between frames |
| Smooth slow-mo during live playback | 🟡 | blends the frames the decoder just showed (e2e: blended frames drawn while playing); approximate near drift corrections, exact when paused and in export |
| Motion blur (per clip, Amount = shutter, 50% = 180°): follows the clip's own movement (position/scale/rotation keyframes, in/out/loop animations, shake effects, transitions); samples adapt to the distance travelled | ✅ | unit (relative transforms, sample count) + e2e (keyframed box: edges smear ~12 px at 15 px/frame, none once it stops, export = preview 55 dB). Averaged in float16 canvases with exact weights (no darkening/banding) |
| Speed blur: with motion blur on, footage faster than 1× (speed or ramps) averages the source frames it skips | ✅ | unit + e2e (4×: frames blended with the expected weights; export = preview) |
| Motion blur / smooth slow-mo on Apple GPUs | ⬜ | float16 canvas accumulation tested on SwiftShader only; check on the Mac (MAC-TEST) |
| Smooth slow-mo, Optical flow method: FFmpeg minterpolate (motion-compensated) renders the clip's span at project fps ÷ slowest speed (≤ 240 fps) into the cache as a media job (progress, Cancel, Render again); preview and export decode it; frame blending until it is ready; the export dialog finishes missing renders first | ✅ | unit `tests/main/derivedVideo.test.ts` (moving square: one solid square at the in-between position, a blend shows two half-bright ghosts; file time 0 = the frame on screen at the span start; cancel leaves no file) + `tests/core/derivedVideo.test.ts` + e2e `derived.e2e.cjs` (0.25×: paused preview = export renderer, exported frames advance ~1 px/frame with no ghosts except 5 soft frames at the clip start, cancel, undo/redo). Slow on CPU: ~80 s per source second at 1080p → 120 fps on the 4-core container |
| Reduce noise per video clip (Off / Low / Medium hqdn3d / High nlmeans): cached denoised render of the clip span (whole seconds, reused after trims), used by preview and export; Off restores the original | ✅ | unit (grain std −50% Medium, −85% High, PSNR vs clean +3 dB) + e2e (Medium: grain std 6.2 → 2.9 in the export renderer, paused preview and exported file; Off = original pixels) |
| Cutout edge (Shrink/grow, Feather) for cutouts and chroma key, on the layer's alpha (multi-pass effect, GPU + CPU twins), scale-independent | ✅ | unit `tests/core/matteRefine.test.ts` (2 px choke removes a 1 px green fringe, −2 px grows with the subject colour, feather ramp without green) + e2e (Shrink 4 px narrows a cutout 90 → 82 px; GPU = CPU p99 0) |
| Custom curve editor (drag points, double-click to add, Alt-click to remove, Reset) | 🟡 | implemented; preset path e2e-tested, point dragging not e2e-tested |
| Split / trim / constant speed on a ramped clip | ✅ | unit: frames under the playhead are unchanged by split and trim; ramps can't be extended past their ends |
| Video decoder follows the instantaneous ramp speed during playback | 🟡 | implemented (`videoRequests` uses `instantSpeed`); drift correction covers it; live playback of ramps not e2e-measured |
| Ramped audio, pitch kept or tape-style | ✅ | unit + e2e (see §8) |
| Motion tracking: draw a box on the frame, track forward and backward through the clip | ✅ | unit (synthetic) + main test on a real H.264 file (≤4.5 px error at 640 px) + e2e via the dialog (≤6 px). Weak matches on the predicted path are followed rather than dropped (PR 14) |
| One-click follow-cam: Player "Follow player" (or AI tab / clip properties), click a player, canvas switches to 9:16 / 4:5 / 1:1 and a smooth camera follows them | ✅ | unit (synthetic court: look-alike crossing in front, hidden behind an umpire chair, path keeps the player in frame at every smoothness, no end lag) + e2e `followcam.e2e.cjs` (click → 9:16, our player's shorts stay near the canvas centre in rendered frames through the crossing; zoom regenerates keyframes; one undo step) + real footage (OpenCV `vtest.avi` pedestrians: one person followed for 20 s across the frame and behind a sign; the old template tracker lost them within 3 s) |
| Follow-cam settings: smoothness, zoom, Fix from here, Another player, Remove | ✅ | e2e for zoom + Fix-from-here picker; smoothness/merge unit-tested |
| Follow-cam on real courtside tennis footage / handheld (moving) camera | 🟡 | not tested on tennis video yet (none available in the cloud container); a moving camera disables the background cue and relies on colour + motion only; two players dressed identically who cross can still swap (use Fix from here) |
| Follow ball (tennis): Player "Follow ball" (or AI tab / clip Follow-cam section) finds the ball by itself (no model download) and the 9:16 camera keeps it in frame; click a player too and the camera leans towards them when both fit and frames them while the ball is out of play; "Ball only" without a player | ✅ | unit `ballTracker.test.ts` (synthetic rally at 60 fps: two shots with bounces, running player and flickering speck ignored, ball in a 9:16 frame at every smoothness, player in view more often with ball+player) + e2e `followball.e2e.cjs` (ball tracked within 11 px in 175/175 frames, ball pixels inside the rendered 9:16 canvas, smoothness keeps the subject, Ball only, undo) + Steven's real indoor doubles clip (10 s, 59.94 fps): ball found in all of the rally after the serve (it is seen ~54% of the clip; before the serve and after the point there is nothing to follow), kept in frame in every frame it was seen, Steven in frame 233/298 frames vs 169 for ball only; ~22 s analysis for 10 s in the cloud container |
| Follow ball limits | 🟡 | needs a fixed (tripod/fence) camera; the ball is lost while it passes a moving player or racket (short gaps are bridged, longer ones hold); a ball on the next court can be picked up between points; not yet tried on a Mac or on outdoor/daylight footage |
| Lost-target detection | 🟡 | confidence drops when the target vanishes (unit); no re-acquire after long occlusions |
| Attach text/sticker/clip to a track, keeps its offset, optional follow size | ✅ | unit (transform, flip, scale of the tracked clip honoured) + e2e (sticker drawn at ball + offset by the export renderer) |
| Followers refresh when the tracked clip is moved, trimmed, re-timed or re-tracked | ✅ | unit (store) |
| Beat detection (tempo + beats + bars) | ✅ | unit (synthetic 120 BPM) + main test (real decode, 100 BPM) + e2e (UI shows 100.1 BPM) |
| Beat / bar markers | ✅ | e2e (markers land on the clicks) |
| Snapping to beats while dragging | ✅ | unit (snap points include detected and hand-added beats) + e2e `audio2d` (a clip dragged 4 px past a beat starts exactly on it) |
| Cut clips to the beat (n beats each, keeps in-points) | ✅ | unit + e2e |
| Beats found automatically when music is on the timeline (Settings › Find beats in music, on by default; "Detect again" still there). Audio without a clear pulse (steady tone, noise: clarity < 6) keeps no automatic beats, so it adds no stray snap points | ✅ | e2e `beatsync` (120 BPM found with no click), `motion`, `audio2d`, `3d-text` now rely on it; unit: tone/noise clarity < 6, click track above; measured 4.0–4.5 for tone/noise vs 9.8–30.8 for a tennis reel, courtside audio and the 120 BPM test music |
| Snap cuts to the beat: every cut on a track moves to the nearest beat with rolling edits (order, sync and total length kept; transitions and separated audio follow; next beat in reach when footage runs out; density/sensitivity apply). Clip menu, Beats section "Snap cuts", command palette | ✅ | unit `tests/core/snapCuts.test.ts` + e2e `beatsync` (3 cuts land exactly on detected beats, ≤ half a beat moved, export renderer switches colour at the beat, one undo step, already-on-beat is a no-op) |
| Beat ticks drawn on audio clips in the timeline (bars taller, hand-added marked) | ✅ | e2e `audio2d` (marks at the beat x-positions, still aligned after trimming the clip start) |
| Manual beats: B adds a beat at the playhead (also while playing), click a mark on the selected clip removes it, Reset edits | ✅ | unit `tests/core/audioBeats2.test.ts` (source-time storage through trim/speed, remove/restore, migration) + e2e (B, B while playing, click removes, undo/redo) |
| Fit music to video: shorten/lengthen on bar lines (keeps the song's ending), crossfaded cuts, fade-out when trimmed | ✅ | unit (3-min song → 45 s within one bar of the natural ending, downbeat cuts, loop to extend, crossfades resolve) + e2e (ends with the video, parts start on downbeats, no RMS spike at the cut, one undo) |
| Multi-camera: sync angles by audio | ✅ | unit (synthetic) + main test (AAC vs WAV, 2.5 s offset within 30 ms) + e2e |
| Program track + continuous audio from one angle | ✅ | unit + e2e |
| Switch angle at the playhead (click tile or keys 1–9), change a clip's angle | ✅ | unit + e2e (key "2" cuts to camera B; export renderer shows red before, blue after) |
| Live angle viewer tiles | 🟡 | implemented (muted videos follow the playhead); visuals checked in a screenshot only |
| Change the audio angle after creating the group / adjust sync by hand | ⬜ | not built yet |
| Stabilize a clip: Off / Minimal crop / Recommended / Most stable, analysis with progress + cancel, cached | ✅ | unit (shift/rotation recovery with a moving "player", jitter removed, pan kept, no edges at the chosen zoom) + main test on a real H.264 decode (≤0.6 px/frame error) + e2e `tests/e2e/stabilize.e2e.cjs` (scene mark moves 22 → ~0.2 px/frame in the paused preview and the exported MP4, ~0.1 with smooth slow-mo at 0.5×, 16 → ~0.2 px/frame in live playback at 320 px, also pinned to 2 cores) |
| Rolling-shutter fix (lean / wobble on fast pans): Auto (readout measured from the shake) / Off / Custom ms | ✅ | unit (shear measured per frame pair, readout recovered 0.62 vs 0.6 frame, ~0 for a global shutter, 91 % of the row displacement removed incl. 14 Hz vibration, zoom hides moved rows) + main test (real decode, global shutter → <2 ms) + e2e `tests/e2e/rollingshutter.e2e.cjs` (simulated 20 ms sensor: measured 20.6 ms, red bar lean 5.7 → 0.3 px in preview and exported MP4, 6.5 with the fix Off) |
| Stabilization / rolling-shutter fix on real wobbly phone footage | 🟡 | Steven's two clips analysed: tripod clip has nothing to fix, the 9:16 reel measures ~0.7 ms (no rolling shutter left, likely straightened in camera by the iPhone); not yet tried on a clip that visibly wobbles |
| Re-analyze when a trimmed clip shows new footage | 🟡 | panel offers "Analyze again" (unit-tested detection); outside the analysed span the nearest correction is held |
| Beat-sync / multicam / tracking checked on a real Mac | 🟡 | all tests ran on Linux (Electron + bundled FFmpeg) |
| Animated GIF export (palette, fps/size, loop, dithering) | ✅ | main test (real ffmpeg: frames/loop/dither) + e2e `2f-export` (10 frames at 10 fps) |
| Transparent background; alpha export PNG / ProRes 4444 / WebM VP9 | ✅ | main test (alpha values decoded) + e2e (transparent corner, opaque centre in all three) |
| Project cover: frame or photo + text, save as image, MP4 attached picture, dashboard card | ✅ | unit + main test + e2e (dialog, PNG save, `attached_pic`, card uses the cover) |
| Export finished notification + Dock progress/badge | ✅ | unit (`noticeFor`) + e2e (main-process records); macOS visuals not checked |
| Version history (auto snapshots, open as copy) | ✅ | main test + e2e |
| Unsaved changes prompt (auto-save off) | ✅ | e2e (Cancel / Don't Save / Save) |
| File › Open Recent | ✅ | unit (labels) + e2e (menu item opens the project) |
| Projects folder setting, new project defaults incl. "match first clip" | ✅ | unit + e2e |
| Import a folder (recursive, library folders) / copy media into project | ✅ | unit + main test + e2e |
| Source In/Out in the media preview | ✅ | unit + e2e |
| Home sort + multi-select trash; UI scale; timeline prefs; adaptive preview | ✅ | unit + e2e (follow-playhead / default zoom: not e2e-tested) |

## 5h. Libraries, presets, brand kit, panels (stream 2B)

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Favourites (star) + Favourites filter in every library, persisted in userData | ✅ | unit `tests/core/userLibrary.test.ts`; e2e `libraries.e2e.cjs` (kept after restart) |
| Recently used chip per library | ✅ | unit + e2e |
| Properties tabs per clip kind ("All" default), choice remembered | ✅ | unit (every section reachable); e2e |
| Reset per attribute group | ✅ | unit `groupDefaults`; e2e |
| Custom presets for effects stacks, animations, audio | ✅ | unit (all three kinds); e2e for effects presets (survive restart) |
| Brand kit: colours in every colour picker, brand fonts first, logos as stickers | ✅ | unit; e2e for colours and logos (brand fonts list: unit only) |
| Default text style + default text length for new text | ✅ | unit; e2e for the default style (text length pref: unit, default + clamp) |
| Hide/show library, properties, timeline + reset layout (persisted) | ✅ | e2e |
| Click a timecode to type a time (player, timeline, clip start/duration) | ✅ | unit `parseTimecode`; e2e |
| Vertical-video safe zones overlay | ✅ | unit; e2e |
| Media view size/list, "used" badge + used/unused filter, hover scrub | ✅ | unit `usedMediaIds`; e2e |
| Library right-click menu (apply, add as adjustment layer, apply to all, preview, favourite) | ✅ | e2e |
| Live hover preview of animations and text templates | ✅ | e2e (player time loops while hovering) |

## 3E. Media, audio and export (batch 3, stream 3e)

| Feature | Status | Tests |
|---|---|---|
| Audio crossfade between touching audio clips (clip menu "Crossfade", Alt+Shift+X; equal power, preview = export) | ✅ | unit `audioCrossfade3e`; e2e 3e-media (export RMS has no step) |
| Sync audio to video by waveform (+ mute camera); cross-correlation alias fix | ✅ | unit; e2e (2.5 s offset found exactly) |
| Ducking attack / release sliders, per-clip ducking depth | ✅ | unit; e2e (release lengthens the ramp in the mix) |
| Per-section audio resets (pan, enhance, EQ) | ✅ | unit |
| Voice-over auto-stop at project end, punch-in over In–Out with 2 s pre-roll | ✅ | unit; e2e (take kept exactly In..Out) |
| Beat modes: half / normal / double density, onset-strength sensitivity | ✅ | unit |
| Sound favourites / recents (from 2B) | ✅ | unit round trip |
| Record screen, camera, microphone and computer sound in any mix, from the dashboard or the media panel, onto the timeline (separate files, synced, grouped) | ✅ | unit (`planTakes`, `placeTakes`, conversion) + e2e `record` (fake camera/mic; still test screen on Linux, the runner's real screen on macOS) |
| Computer sound on a real Mac (permission prompt and level) | 🟡 | e2e with a test tone only; docs/MAC-TEST.md 11e |
| Colour mattes (full-canvas solid clips, below the footage) | ✅ | unit (any aspect); e2e |
| AV1 export when FFmpeg has libsvtav1 / libaom-av1 | ✅ | unit args; e2e (probes av1, 30 fps) |
| Chapters + title from markers (MP4 / MOV), copy chapter list | ✅ | unit; e2e (ffprobe chapters, clipboard) |
| Separate audio file with the video (WAV / MP3 / M4A) | ✅ | e2e (same duration) |
| File size estimate in quality mode | ✅ | unit; e2e (within 2×) |
| One file per selected clip / per marker section | ✅ | unit; e2e (3 files, right durations) |
| Keep editing during export | ✅ | e2e (edit mid-export does not change the file) |
| All-intra proxies (Settings; automatic for multicam angles) | ✅ | unit args; e2e (GOP 1, seek median ~8 ms vs ~16 ms) |

## 4A. Timeline fixes (batch 4, stream 4a)

| Item | Status | Tests |
|---|---|---|
| Transitions use footage beyond the cut (handles) at 1x; ease only without footage (TR-014) | ✅ | unit transitionHandles; e2e timeline4a (flashes in handles), transitions |
| Picture and sound in sync through transitions (AU-006) | ✅ | unit (layer vs audio source time); e2e timeline4a (flash/click offsets, fast + frame export) |
| Loop playback: In/Out range or whole timeline; ⌘⇧L, transport button, Playback menu; persists (UI-019) | ✅ | unit loopPlayback; e2e timeline4a |
| Crop submenu in the clip right-click menu (KB-043) | ✅ | e2e timeline4a |
| ⌥-drop library media onto a main-track clip = Replace, with hint (TL-047) | ✅ | unit replaceDrop; e2e timeline4a |

## iPhone app (`mobile/`, Capacitor)

Tested in a phone-sized Chromium by `npm run test:mobile` (web backend, same UI/core/render/export
code). The native side (Swift plugin, Photos, AVFoundation, VideoToolbox through WebKit) is
compiled by the "iOS build" workflow but needs a real iPhone to verify, so those rows are 🟡.

| Feature | Status | Notes |
| --- | --- | --- |
| Shared core + renderer behind `CreatorLandApi` (`window.creatorland` from `mobile/src/platform/install.ts`) | ✅ | e2e mobile |
| New project, import videos/photos; canvas + fps follow the first clip | ✅ | e2e mobile (file input); Photos picker 🟡 needs an iPhone |
| Preview with sound, play/pause, swipe to scrub, pinch to zoom | 🟡 | e2e mobile covers draw, play and scrub; pinch and iPhone audio untested |
| Trim handles, split, undo; main track stays packed | ✅ | e2e mobile |
| Delete, duplicate, speed presets | 🟡 | shared core ops (unit tested on desktop); phone buttons not in the e2e |
| Export MP4 720p/1080p/4K, 24–60 fps | ✅ | e2e mobile (720p, ffprobe checks size, audio, duration, a frame) |
| Export saved to Photos; AAC audio; HEVC/HLG iPhone footage | 🟡 | needs an iPhone (Chromium has no AAC encoder, so the e2e gets Opus) |
| Projects autosaved, listed on home, reopened after app updates (paths re-rooted) | 🟡 | e2e mobile covers save + list; re-rooting needs an app update on a device |
| Text, effects, transitions, audio tools, AI on the phone | ⬜ | in the shared core, no phone UI yet |
