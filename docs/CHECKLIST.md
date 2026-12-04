# CreatorLand development checklist

Legend: ✅ done **and tested** · 🟡 partially implemented (details say what is missing or untested) · ⬜ not implemented

"Tested" means covered by an automated test (`npm test` unit tests or `npm run test:e2e`, which
drives the real Electron app) unless noted as a manual check. Tests run on Linux in CI-like
conditions; items that need a real Mac to verify are marked 🟡 until checked on macOS.

Last updated: phase 3 (timeline, §4 and §16) and phase 2 (media library and project persistence).

## 1. Local desktop application

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Electron + React + TypeScript + Vite app | ✅ | `npm run build`, `npm run dev`, e2e launches the built app |
| Secure renderer (context isolation, sandbox, no Node/fs/shell) | ✅ | e2e asserts no `require`/`process` in renderer; only `window.creatorland` exposed |
| Media served only for user-chosen files | ✅ | e2e: `/etc/passwd` via clmedia:// → 403; Range requests → 206 |
| FFmpeg/ffprobe bundled, run without a shell | ✅ | unit test probes real generated video/image/audio with bundled binaries |
| Works offline, no telemetry/accounts | ✅ | No network code; CSP forbids remote origins |
| Launch like a normal Mac app (.app / DMG) | 🟡 | `electron-builder.yml` written; packaging not yet run on a Mac (phase 9) |
| Never modifies original media | 🟡 | Nothing writes to media paths (by design); explicit test added when export/proxies exist |

## 2. User interface

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Dark CapCut-inspired workspace, original branding | ✅ | Screenshot review in e2e run |
| Top toolbar: project name (rename), undo, redo | ✅ | e2e: undo/redo buttons and labels |
| Toolbar: save, settings, export buttons | 🟡 | Save works (e2e via menu ⌘S path); settings/export still show phase notices |
| Left panel tabs: media, audio, text, transitions, effects, filters | 🟡 | Media/Audio/Text work; Transitions/Effects/Filters are placeholders (phase 7) |
| Center preview canvas | 🟡 | Draws images, text, shapes with transforms; video frames are placeholders (phase 4) |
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
| On-canvas selection, handles, guides, crop UI, masks, chroma key, blend rendering | ⬜ | Phase 5 (WebGL compositor) |
| In/out/Ken Burns animation presets | 🟡 | evaluated in resolver; no UI yet; dedicated tests pending |
| Color adjustments, blur/sharpen, background removal | ⬜ | Phase 5/7 (model fields exist) |

## 7. Keyframes

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Keyframe model, interpolation (linear/ease-in/out/in-out/hold) | ✅ | unit |
| Keyframes preserved through split/trim | ✅ | unit |
| Evaluated identically for preview/export (resolver) | ✅ | unit (opacity, audio volume) |
| Keyframe editing UI | ⬜ | Phase 7 |

## 8. Audio

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Audio model: volume, fades, pitch, EQ, denoise, normalize, duck | 🟡 | types only; volume + fades + keyframes evaluated (unit) |
| Mute/solo resolution, detached video audio | ✅ | unit (`resolveAudio`) |
| Clip volume in properties | 🟡 | implemented, not tested; no playback yet |
| Playback, meters, master volume UI, recording, EQ, denoise, ducking | ⬜ | Phases 4 and 8 |

## 9–11. Video controls, text, transitions, effects

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Speed change (duration rescales), reverse, freeze-frame source mapping | ✅ | unit (ops + `sourceTimeAt`) |
| Add text clips, edit content/size/color | ✅ | e2e adds a title and edits text |
| Text rendering (fill, stroke, background box, shadow) | 🟡 | canvas renderer implemented; only fill verified visually |
| Transitions model + resolver styles (dissolve, fade, slide, push, wipe, zoom, blur) | 🟡 | model + dissolve unit-tested; no UI, other styles untested |
| Shapes | 🟡 | model + renderer; no UI to add yet |
| Fonts, templates, SRT, effects/filters UI | ⬜ | Phase 7 |

## 12. Preview

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Play/pause/restart, frame stepping, timecode + duration | ✅ | e2e (Space plays ~1s, arrow steps a frame) |
| Aspect ratios 16:9, 9:16, 1:1, 4:3, 21:9 | ✅ | e2e switches to 9:16 and back |
| Fullscreen preview | 🟡 | button implemented; not tested |
| Video frames in preview, audio playback, sync | ⬜ | Phase 4 |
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
| All export features | ⬜ | Phase 6 (resolver API ready for it) |

## 15. Performance

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| Large files streamed (Range), never fully loaded | ✅ | e2e Range request; protocol streams from disk |
| Structural-sharing undo history (bounded at 300 steps) | ✅ | unit |
| Thumbnail/waveform/poster caches keyed by file version, atomic, deduplicated | ✅ | unit |
| Proxies for large media | ✅ | see §3 (preview must read them via `previewSourcePath`) |
| HW decode/encode, workers, virtualization | ⬜ | Phases 4, 6, 8 |

## 16. Keyboard shortcuts

| Feature | Status | Notes / evidence |
| --- | --- | --- |
| ⌘S save, ⌘E export | 🟡 | ⌘S saves (e2e via menu path); ⌘E shows the export phase notice |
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
