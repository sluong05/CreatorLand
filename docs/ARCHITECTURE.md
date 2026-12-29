# CreatorLand architecture

This document is the contract between the modules. Several work streams build on it in
parallel, so **change an interface here first, then in code**, and keep both in sync.

## 1. Process model and security

```
┌──────────────────────────── Electron main (Node) ────────────────────────────┐
│ src/main                                                                      │
│  index.ts        window lifecycle, single instance                            │
│  security.ts     navigation / window.open / permission lockdown               │
│  menu.ts         native menu → 'menu:command' events to the renderer          │
│  ipc/register.ts all ipcMain.handle registrations (one register*Ipc per module)│
│  media/          pathPolicy (allowlist), probe (ffprobe), protocol (clmedia://)│
│  services/ffmpeg bundled binary lookup, safe execFile/spawn                    │
│  persistence/    (phase 2) project files, autosave, recovery                  │
│  export/         (phase 6) FFmpeg render pipeline and job queue               │
└──────────────▲───────────────────────────────────────────────────────────────┘
               │ typed IPC (src/shared/ipc.ts) via contextBridge (src/preload)
┌──────────────┴─────────── Renderer (sandboxed Chromium) ─────────────────────┐
│ src/renderer/src   React UI, preview compositor, Web Audio                     │
│ src/core           framework-agnostic model + logic (no DOM, no Node)          │
└───────────────────────────────────────────────────────────────────────────────┘
```

Security rules (do not weaken):

- `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`.
- The renderer only sees `window.creatorland` (`CreatorLandApi` in `src/shared/ipc.ts`).
  No raw `ipcRenderer`, fs, shell or process access.
- Every IPC handler validates its arguments. File paths are accepted only via
  `media/pathPolicy.ts` (absolute, normalized, regular file, supported extension) and only
  for files the user chose (dialog, drag & drop, or a project file the user opened).
- `clmedia://local/<encoded path>` serves **only allowlisted** files, read-only, with Range
  support (seeking in multi-GB files without loading them) and CORS so canvases/WebGL stay
  untainted (the exporter reads pixels back). Always set `crossOrigin = 'anonymous'` on
  `<img>/<video>` elements that draw into a canvas.
- FFmpeg/ffprobe are spawned with argument arrays (`execFile`/`spawn`), never a shell.
- CSP in `src/renderer/index.html`: no remote origins. The app works fully offline.
- Original media is never written. Generated files (proxies, thumbnails, waveforms,
  conversions, exports) go to the app cache dir or the user's chosen output folder.

## 2. Folder layout (maps to the requested module separation)

| Concern (spec §17)            | Where                                                                 |
| ----------------------------- | --------------------------------------------------------------------- |
| User interface                | `src/renderer/src/{app,ui,features/*}`                                |
| Timeline state management     | `src/core/{model,timeline,store}` + `src/renderer/src/state`          |
| Media management              | `src/main/media`, `src/renderer/src/features/library`                 |
| Video preview and compositing | `src/core/composition` (what to draw), `src/renderer/src/features/preview` (how) |
| Audio processing              | `src/core/composition/resolve.ts` (`resolveAudio`, `gainAt`), `src/renderer/src/features/audio` (phase 4/8), FFmpeg filters in `src/main/export` |
| Project persistence           | `src/main/persistence` (phase 2), `src/core/model/{migrations,validate}.ts` |
| Export and rendering          | `src/main/export` (phase 6), shares `src/core/composition`            |
| Shared IPC types              | `src/shared`                                                           |
| Effects / filters / transitions / stickers / sounds | `src/core/effects`, `src/core/library`, `src/core/audio/synth.ts`, `src/main/library`, `src/renderer/src/features/effects` (§5e) |

Path aliases: `@core/*`, `@shared/*`, `@renderer/*`.

## 3. The data model (`src/core/model/types.ts`)

One JSON-serializable `Project` describes everything. Persistence writes it verbatim.

- **Time** is integer microseconds (`Micros`) everywhere. Convert only at the edges
  (`usToSeconds` for `<video>.currentTime`, FFmpeg args, display). Helpers in `time.ts`.
- **Tracks** `project.tracks` is in display order, **top first**. For visual tracks, earlier
  in the array = composited **on top** (CapCut convention). Kinds: `video` (video/image clips),
  `text` (text/shape clips), `audio`. Visual clips may move between any visual tracks.
- **Clips** `project.clips: Record<id, Clip>`; each names its `trackId`. Union of
  `VideoClip | ImageClip | AudioClip | TextClip | ShapeClip`.
  - `start`/`duration` are timeline µs. Media clips add `mediaId`, `sourceIn`, `speed`,
    `reverse`; source span = `duration × speed`.
  - Visual clips carry `visual: VisualProps` (fit mode, transform, crop, opacity, blend mode,
    corner radius, border, shadow, background, mask, chroma key, color adjustments, filter,
    effects, in/out/loop animations).
  - Audible clips carry `audio: AudioProps` (volume, fades, pitch, EQ, denoise, normalize, duck).
  - `keyframes: Record<propertyPath, Keyframe[]>` with dot paths such as
    `visual.transform.x`, `visual.opacity`, `audio.volume`, `visual.adjustments.brightness`,
    `visual.crop.left`, `visual.mask.feather`, `visual.effects.<effectId>.<param>`.
    Keyframe times are **clip-local**. Easing: linear, ease-in, ease-out, ease-in-out, hold.
- **Spatial values are normalized**: `transform.x/y` are fractions of the canvas (0.5 = center),
  `scale` multiplies the size produced by the fit mode, sizes of borders/shadows/fonts are
  fractions of canvas height. Changing resolution or aspect ratio never breaks a layout.
- **Transitions** live in `project.transitions` between two touching clips on one track,
  centered on the cut (half before, half after; edge frames are held).
- **Media** `project.media` holds `MediaAsset`s (absolute original path, probe metadata,
  optional `proxyPath`, `missing` flag for relinking).

Rules: create objects with `factories.ts`; adding optional fields is free; renaming or
changing meaning requires bumping `PROJECT_SCHEMA_VERSION` and a step in `migrations.ts`.
`validateProject()` must return `[]` after every operation (tests enforce this).

## 4. Editing: operations and the store

- `src/core/timeline/operations.ts`: pure functions that mutate a draft project and throw
  `TimelineError` on invalid input (overlap, locked track, wrong track kind, out of source).
  Includes add/move/trim/split/delete (+ripple)/duplicate/paste/speed/group/enable,
  track add/remove/move/update, transitions, markers. `snapping.ts` for snap points.
  Trims take `{ ripple }`: ripple trims keep the clip's start and shift later clips on that track.
- `src/core/timeline/placement.ts`: `placeMediaSequence` puts dropped/imported media on the
  timeline back to back (visual media on the lowest video track not covered by a busy one, else
  a new top track; audio on an audio track; or the drop row / a new track above/below).
  Renderer entry: `importDroppedFiles(files, place)` in `features/library/importMedia.ts`.
- `src/core/timeline/navigation.ts`: edit points, prev/next lookup, marquee hit-testing
  (`clipsInBox`) and `visibleRange` (binary search used to virtualize long tracks).
- `src/core/store/editorStore.ts` (zustand/vanilla + immer). **All project changes go through**
  `apply(label, recipe, { mergeKey? })`:
  - success → new frozen project (structural sharing) + one undo entry named `label`;
  - error → no change, `{ ok: false, error }` (show it to the user);
  - same `mergeKey` on consecutive applies → one undo step (use one key per drag/scrub gesture).
  - Selection, playhead, zoom, clipboard, `rippleMode` and `snapping` are editor state, **not** in undo history.
- Renderer binding: `import { editorStore, useEditor } from '@renderer/state/editor'`.
  Commands (`app/commands.ts`) are the single place shortcuts, the native menu and buttons
  call into; add new commands there.

### 4.0 Main track, linkage, range and playhead edits (`core/timeline/magnet.ts`, `range.ts`, `playheadEdits.ts`)

- **Post-pass:** `editorStore.apply` runs `afterEditLinkage(prev, draft, { linkage })` after every
  recipe (like `syncTrackingAfterEdit`). With `settings.mainMagnet` it packs the main track
  (`mainTrack()`) from 0; with `settings.linkage` (absent = on) every main-track clip, and every
  video with separated audio, that the edit moved drags its attached clips by the same delta.
  Attachments are computed on `prev`: clips on tracks above Main that START inside the main clip,
  plus `AudioClip.linkedClipId`. A follower that would overlap goes to a free/new track.
  Drag gestures carry companions themselves (`linkedCompanions`) and pass `{ linkage: false }` so
  a mergeKey'd drag doesn't pick up overlays it passes over.
- Magnet drags of Main clips apply nothing until the drop: `reorderMainTrack` (insertion by
  midpoint, `mainInsertSlot` for the marker) or a move/insert onto another track.
- `Project.range` (`TimelineRange {in,out}`, `range.ts`) is the single In/Out source: ruler shading,
  export dialog default ("In/Out range"), Play range (`playback.stopAt`).
- `trimTargets` / `trimToPlayhead` implement Q/W; `gapAt` + `closeGap` implement gap selection
  (gap selection itself is renderer UI state in `features/timeline/timelineUi.ts`).
- Shuttle: `EditorState.playRate`; `features/preview/playback.ts` runs non-1× rates on a scaled
  performance clock with audio muted and the preview drawn with exact seeks (`playback.shuttling`).
- Context menus are section registries (`ui/menuRegistry.ts`): `clipMenu`, `laneMenu`, `rulerMenu`
  (`features/timeline/menus.ts`) and `canvasMenu` (`features/preview/canvasMenu.ts`). Add entries
  with `clipMenu.register(id, ctx => items, order)`.

### 4.0b Timeline tools and edit modes (stream 2C: `core/timeline/editTools.ts`, `features/timeline/editModes.ts`)

- Core ops (all mutate a draft, one undo step each): `clipsBeside` ([ / ]), `nudgeClips` (frame
  nudge, lands on the frame grid), `splitAllAt`, `bladeAt`, `linkAction`/`linkAudio`/`unlinkAudio`
  (`AudioClip.linkedClipId`; only a video's own separated sound can be re-linked),
  `clearTrackRange` + `overwriteClips` (overwrite: clips cut at the range edges keep their ids),
  `moveToNewTrackAbove` (overlay drop on a taken spot), `dropMediaOnTrack` (library media insert /
  overwrite on Main). Quick actions live in `core/composition/quickActions.ts` (mirror, rotate by
  90° keeping animated rotation's shape, crop to an aspect via `cropForAspect`); `cropDrag` takes an
  optional `aspect` (`lockCropAspect`). Keyframe copy/paste: `core/timeline/keyframeClipboard.ts`.
- Editor-only modes (`useEditModes`, not in the project): `tool` ('select' | 'blade'), `skimming`
  and `dropMode` ('insert' | 'overwrite'; Shift flips it on a drop), the latter two in localStorage.
  `hoverT` is the frame under the timeline pointer; `PreviewPanel` draws `skimTime() ?? clock`
  while paused (`__clPreview.shownTime()` reports the drawn time for tests). The crop ratio lock is
  `features/preview/cropRatio.ts`.
- Commands: `app/editCommands.ts` (`EDIT_COMMANDS`, routed from `runCommand`). Keymap presets:
  `platform/keymapPresets.ts` (presets only add to/override defaults; app-menu combos always stay
  with their menu command). Freeze frame keeps ⌘⇧F (app menu) and the window's own full screen owns
  ⌃⌘F, so Fullscreen preview defaults to ⌘⌥F (Esc leaves it).
- Keyboard: clips are focusable (`role=button`, one tab stop) and `features/timeline/timelineKeyboard.ts`
  handles arrows/Return on a focused clip; mouse clicks never focus clips. Context menus
  (`ui/ContextMenu.tsx`) take ↑/↓/Home/End/→/←/Return/Esc.

### 4.1 Keyframes (`core/model/keyframes.ts`, `core/timeline/keyframeOps.ts`, `core/animation/*`)

- Data: `clip.keyframes[path] = Keyframe[]` (`{ id, time, value, easing }`), sorted, times clip-local µs in
  `[0, clip.duration]`; `easing` is the curve from that key to the next (linear, ease-in, ease-out,
  ease-in-out, hold, bezier). `easing: 'bezier'` uses `key.bezier = [x1, y1, x2, y2]` (CSS
  cubic-bezier handles, x in 0..1, y in -0.6..1.6 for overshoot; math in `core/animation/bezier.ts`).
  Splitting a clip, trimming, or adding a key inside a bezier segment cuts the curve exactly
  (`bezierPiece`), so motion never changes shape. Any numeric dot path works (`getPath`/`setPath`), including
  `visual.effects.<effectId>.<param>`. `core/animation/properties.ts` names/formats the known paths
  (`ANIMATABLE_PROPERTIES`, `describeProperty`, `ADJUSTMENTS`).
- Edits (all undoable, throw `TimelineError`): `addKeyframes(p, clipId, paths, local, {values?, easing?})`,
  `toggleKeyframes` (the ◇ button; a group such as position = x+y toggles together), `removeKeyframes`,
  `clearKeyframes`, `moveKeyframes` (clamped, replaces keys it lands on), `setKeyframeEasing`,
  `updateKeyframe`, `setKeyframeCurve` (graph editor). Removing the last key of a property writes the animated value into the static field,
  so nothing jumps. New keys inherit the easing of the segment they split.
- UI rule: never write an animated property's static field. Use `setAnimatable(clip, path, value, local)`
  (canvas, properties) which keys at the playhead when the property is animated. Renderer helpers:
  `features/keyframes/{AnimatedField,KeyframeButton}` (field + ◇ with prev/next), `KeyframeSection`
  (key list: value, interpolation, curve editor `CurveEditor` with draggable handles + presets, delete), `timeline/ClipKeyframes` (diamonds on the selected clip:
  click, drag, right-click interpolation/delete, Delete key via `deleteSelectedKeyframes`).
- Bulk writers (motion tracking, beat sync): `replaceKeyframeRange(map, path, from, to, samples, easing)`
  replaces keys inside a window and keeps the rest.
- Presets: `visual.animationIn/Out/Loop` are procedural (resolver, follow trims); `applyKeyframePreset`
  (`core/animation/presets.ts`: fade, slide, zoom, pan, Ken Burns variants) writes ordinary editable keys
  relative to the layer's current value.

### 4.2 Attribute groups (`core/timeline/attributes.ts`, `features/attributes`)
- ONE definition of which clip fields form each copyable group (`ATTRIBUTE_GROUPS`): transform
  (fit/transform/crop), blend (opacity/blend mode), style (corners/border/shadow/background fill),
  adjust (`visual.adjustments` + `visual.color`), filter, effects (+ motion blur), animation
  (in/out/loop presets), mask, chroma key, speed (`speed`/`speedCurve`), audio (whole `AudioProps`)
  and text style (`TextProps` minus `content`/`words`). Each group lists field paths (whole
  sub-objects are copied, so fields added inside them later travel automatically) and keyframe
  path prefixes. `clipAttributeGroups(clip)` says which groups a clip carries (blur regions: blend
  and mask only; freeze frames: no speed).
- `extractGroup`/`extractAttributes` snapshot values + clip-local keyframes (JSON-safe);
  `applyGroupToClip` writes a group (target's keys of that group replaced, new key ids, keys past
  the target's end clamped with `sliceKeyframes`, effect ids remapped with their keyframes, in/out
  preset lengths fitted, tracking/follow-cam detached when the transform is pasted);
  `pasteAttributes(p, ids, snapshot, groups)` does many clips (speed first via
  `setClipSpeed`/`setSpeedCurve`, skipped with a reason when it does not fit; locked tracks
  skipped); `applyGroupToAll(p, sourceId, group)` targets clips of the same kind on the same track.
- Multi-clip editing helpers: `commonValue` (value or `MIXED`), `sharedGroups`, `editClips`,
  `setAnimatableOnClips` (keyframe at the playhead on animated clips, static value otherwise).
- UI: commands `copyAttributes` (⌘⌥C) / `pasteAttributes` (⌘⌥V, Edit menu + clip context menu)
  open `PasteAttributesDialog` (last ticked groups remembered in localStorage);
  `ApplyToAllButton` in the Adjust, Filter, Effects, Animation, Audio and Text sections;
  `MultiClipProperties` replaces the multi-selection placeholder in the Properties panel.

### 4.3 Compound clips / nested sequences (`core/timeline/compound.ts`, TL-019)

- **Model.** `CompoundClip` (`type: 'compound'`) references `project.sequences[sequenceId]`, a
  `Sequence` with its own `tracks` / `clips` / `transitions` / `markers` (same shape as the
  project timeline; canvas = project canvas; time 0 = sequence start). Like a media clip it has
  `sourceIn` / `speed` (`reverse` always false), so trim, split (both halves keep the same
  `sequenceId`, different `sourceIn`), move and `setClipSpeed` are the ordinary operations
  (`isTimedClip`; trims are capped at the sequence's end). It carries full `visual` and `audio`
  props. Both fields are optional: old projects need no migration; `migrateProject` fills
  per-clip defaults inside sequences too.
- **Create / break apart.** `createCompound(p, ids)` moves the clips (ids kept) into a new
  sequence with copies of their tracks (same ids), offset so the earliest starts at 0, and puts
  one compound on the lowest selected visual track at the earliest start (a new track above it
  if something else is in the way). `breakApartCompound` copies the visible window back (fresh
  ids, cropped to the trim, retimed by the compound speed) onto the compound's track for the
  lowest inner visual track, else the same-id track, else new tracks; transitions and links are
  remapped; unreferenced sequences are pruned. Compound visual/audio props are not baked in.
- **Editing inside.** `openCompound` swaps the sequence into the top-level
  `tracks`/`clips`/`transitions`/`markers` and pushes the parent's onto `project.openSequences`;
  `closeCompound` writes it back. Every existing operation, the timeline, preview and undo work
  unchanged; open / close are undo steps themselves (the store skips the magnet / linkage
  post-pass for them, and the main-track magnet is off inside a compound). `rootView(p)` closes
  every level (pure, structurally shared): saves, autosave, templates, packaging and exports use
  it, and `migrateProject` returns it, so `openSequences` is never persisted. UI: double-click a
  compound clip, breadcrumb above the tracks (`CompoundBreadcrumb`), Properties → Compound
  contents (rename, edit, break apart, speed, volume, fades, mute).
- **Rendering.** `resolveFrame` builds a `type: 'compound'` layer (intrinsic size = canvas) whose
  `nested` is the sequence resolved at `sourceIn + local × speed` (`nestedView`). Nested layer
  ids are prefixed `<compoundId>/` (unique per instance, used as decoder keys), carry their clip
  in `srcClip` (`layerClip()`), and multiply `timeRate` by the compound speed. The compositor
  renders each compound's nested frame (transparent, canvas size × output scale) before drawing
  any layer of the frame, then uses it as the layer's source, so crop / adjust / colour / LUT /
  filter / effects / mask / transform / opacity / blend / animation apply as for video.
  `flattenLayers()` lets `videoRequests` and `FrameRenderer.prepare` sync / seek the inner
  videos. The direct export planner treats a compound frame as a `render` segment.
- **Audio.** `resolveAudio` flattens each audible compound's sequence (resolved with master 1)
  into the parent: segments are cropped to the visible window, mapped to parent time
  (start, sourceIn, speed × compound speed), routed to the compound's track bus with ids
  `<compoundId>/<innerId>`; `seg.nest` keeps the inner segment and the compound's own envelope,
  and `clipGainAt` = inner gain (sequence time) × inner track volume × compound volume /
  keyframes / fades / ducking. Limits: no transition crossfade at a compound's own cuts; inner
  speed-curve segments cropped by a trim keep their whole-clip curve shape.
- **Limits.** `MAX_COMPOUND_DEPTH` = 8 (create / paste / template apply refuse deeper);
  `assertCanPlaceSequence` refuses cycles (a sequence containing an open one); the resolver
  stops at depth 16 or a repeated sequence for corrupt files. Copy stores the needed sequences
  with the clipboard (`clipboardSequences`) so paste works across projects; templates save
  `project.sequences` (+ inner media) and give applied sequences fresh ids.

## 5. Preview / export parity (the most important rule)

Both the preview and the exporter must get "what is on screen/heard at time t" from
`src/core/composition/resolve.ts`, never by reading clip fields themselves:

- `resolveFrame(project, t, { measureText })` → `ResolvedFrame` with layers **bottom-to-top**,
  each with an evaluated `box` (center, size, rotation, flips in canvas px), crop, opacity,
  blend, mask, chroma key, adjustments, effects, `sourceTime` for video, and an optional
  `transition` style (opacity/offset/scale/blur/reveal/tint). Keyframes, in/out animations,
  fit modes, hidden tracks, disabled clips and transitions are all applied here.
- `resolveAudio(project)` → `AudioSegment[]` with mute/solo/detach applied, plus per segment:
  `eq` bands, `denoise` strength, `normalizeGain`, `duck` envelope, `trackGain`, `masterGain`.
  `clipGainAt(seg, t)` = clip volume × keyframes × fades × normalization × auto-ducking;
  `gainAt(seg, t)` = `clipGainAt` × track × master (the total).
- `sourceTimeAt(clip, t, media)` maps timeline time to source time (speed, reverse, freeze).

### 5.1 The reusable render API (preview and export share it)

```
resolveFrame (core) ──► FrameRenderer (features/preview/render/frameRenderer.ts)
                           ├─ sources: VideoPool (<video> per clip) + still images
                           └─ renderFrame (compositor.ts, Canvas2D)
                                └─ PixelProcessor per layer: LayerProcessor (WebGL2)
                                   or CpuProcessor (same math in JS, no-GPU fallback)
```

- `renderFrame(ctx2d, frame, { scale, sources, processor })` draws one `ResolvedFrame`.
  Per layer: crop, chroma key, colour adjustments, sharpen, vignette, mask (rectangle/ellipse/
  linear/mirror analytically; star/polygon/heart/text/pen through a coverage texture, with
  feather, expand, invert) and rounded corners run in the pixel pass at on-screen
  resolution; then Canvas2D applies transition reveal, transform, flips, opacity, blend
  mode, shadow, background fill, border and fade tints. Layer blur (Adjust > Blur and blur
  transitions) is a Gaussian pass appended to the media layer's look (`layerLook(L, true, H)`,
  edges clamp so the frame stays filled); text and shapes still use a canvas blur filter. Text/shapes call
  `drawTextLayer`/`drawShapeLayer` (text module) with the context at the layer centre.
- Masks (core/mask): shapes live in a unit box mapped through the mask's center/size/
  rotation (`shapes.ts`). Raster shapes (star, polygon, heart, text, pen) are filled with
  Canvas2D and, when feathered/expanded, turned into a signed distance field (`sdf.ts`,
  exact EDT on a ≤0.5 MP grid) so feather/expand use the shaders' own ramp; the coverage
  bytes (`preview/render/maskRaster.ts`, cached per mask+size) are uploaded by the GPU path
  and read by the CPU path, so both match. Pen anchors are keyframable numbers at
  `visual.mask.points.<i>.<x|y|inX|inY|outX|outY>`, always keyed as a whole path
  (`penOps.ts`); the keyframe panel shows them as one "Mask path" row. Older projects get the
  new optional mask fields filled on load (`migrations.ts` fillOptionalDefaults, no schema bump).
- `FrameRenderer.drawLive(ctx, project, t, scale, playing)`: preview. Syncs decoders to `t`
  (`core/playback/videoSync.ts`: rate nudges while playing, exact seeks while paused) and draws.
- Scrubbing (paused, playhead moving): `VideoPool.sync` lets a running seek land instead of
  replacing it (`decideVideoSync` + `seekAgeMs`, `MAX_SEEK_WAIT_MS`) and waits for its frame to be
  presented before seeking on; while a seek is on its way the element has no drawable frame
  (readyState drops to HAVE_METADATA), so `FrameRenderer.pickScrubFrames` draws whichever is closest to
  the wanted time: the element, the pool's copy of its last paused frame (`VideoPool.heldFrame`, ≤1280 px)
  or a cached keyframe (`ScrubFrameCache`, `features/preview/render/scrubFrames.ts`: WebCodecs decodes
  the keyframes of MP4/MOV files around the playhead while paused, ≤960 px copies, 384 MB cap; pure
  choices in `core/playback/scrubFrames.ts`). Once the exact frame is there (`settledAt`) nothing
  changes from before. localStorage `creatorland.preview.scrubFramesOff=1` turns the keyframe cache off.
  e2e `scrub.e2e.cjs` (iPhone-style 4K HEVC HLG on the macOS runner).
- `FrameRenderer.renderExact(ctx, project, t, scale)`: **export / frame grabs.** Awaits exact
  seeks of every video layer and image decodes, then draws. Output equals the paused preview.
  `createExportRenderer(project, scale, { sequentialVideo })` wraps it: `await r.renderAt(project, t)`
  → `ImageData`. With `sequentialVideo` (default; the export worker) video comes from
  `SequentialVideoSource` (`render/sequentialVideo.ts`): a WebCodecs `VideoDecoder` per clip fed
  in decode order from `core/media/mp4Index.ts` (moov sample tables read with Range requests),
  so each source frame is decoded once instead of one GOP-long seek per output frame (was
  ~5 fps at 1080p60). Frame choice = last frame with pts ≤ trunc((t + 1 ms)·1e6) µs, exactly the
  frame a paused `<video>` lands on; colour = the container `colr`, else BT.601 for untagged
  H.264 (Chromium's `<video>` default; WebCodecs alone would assume BT.709). Files the index
  refuses (fragmented MP4, rotation matrix, non-square pixels, multi-entry edit lists, HEVC
  without `colr`, other codecs) or WebCodecs can't decode keep exact seeks for that clip.
  Frames whose video all came from it are drawn on an OffscreenCanvas (draw + readback ~6× faster than a DOM canvas
  for VideoFrames). Parity: `tests/e2e/exportspeed.e2e.cjs` compares sequential vs seek renders
  for phone-style 59.94 fps B-frame .mov, VFR, colour variants, trims/reuse/reverse/2×/freeze.
  `window.__clExport.compareSequential(times)` is the test hook; `localStorage`
  `creatorland.export.sequentialOff = '1'` makes the worker seek (A/B diagnostics).
  Video frames are decoded by Chromium from `exportPath(asset)` (conversion if any, never a
  proxy). The exporter should run this in a (hidden) renderer window, pipe frames to FFmpeg.
- Audio: `mixAudioOffline(project, from, to)` (features/audio/audioEngine.ts) renders the mix
  with an OfflineAudioContext using exactly the live engine's scheduling (`core/playback/
  audioPlan.ts` pieces) and the same node graph (`features/audio/mixGraph.ts`, §5.3). Source
  audio comes from the PCM cache (`audio:pcmInfo` / `audio:pcmRead`, main/media/audioPcm.ts:
  FFmpeg → 48 kHz stereo s16le in `<cache>/pcm`, mono upmixed at full level, laid out by
  timestamps with `aresample=async` (main/media/audioTiming.ts: holes padded, late-starting audio
  offset, so sample N is source time N/48000 like the video frames; otherwise audio drifts ahead
  the longer a clip plays)), read via
  `exportAudioPath(asset)`. It renders 250 ms of pre-roll before `from` so EQ filter state is
  settled: chunked export mixes equal one long mix (e2e-checked). It also measures any missing
  loudness for normalized clips first.
- Live playback clock: the AudioContext (`features/preview/playback.ts`). The playhead is what
  is being heard; video follows it using the frame actually presented
  (`requestVideoFrameCallback`). Falls back to `performance.now()` if audio can't start.
- Preview settings (quality 1, 1/2, 1/4; zoom; proxies) live in `features/preview/previewSettings.ts`.
- Pitch-preserving speed and pitch shift: WSOLA in `core/playback/pieceRender.ts` produces each
  piece's buffer (speed-curves work); the audio graph (§5.3) starts after that buffer.
- Effects, filters and LUTs run in the pixel pass: see §5e.

### 5.3 Audio graph and tools (`features/audio`, `core/audio`)

```
piece source (audioPlan piece, PCM buffer [+ stretch/pitch: speed thread])
  → piece gain (clipGainAt curve: volume, keyframes, fades, normalize, ducking)
  → clip chain: EQ biquads (one chain per clip, so filter state spans pieces)
  → track bus GainNode (track volume; live: + AnalyserNode for mixer meters)
  → master GainNode (master volume) → soft clipper (×1/8 GainNode → WaveShaperNode with
    `core/audio/limiter.ts` curve: identity below -1 dBFS, tanh knee to -0.1 dBFS, no latency)
    → destination (live: + master L/R analysers). Clip volume goes up to 50x (+34 dB,
    `MAX_CLIP_GAIN`); the clipper keeps big boosts from clipping harshly.
```

- Clip envelope helpers (`core/audio/envelope.ts`) are shared by the mix and the timeline:
  linear fades, the volume line's dB↔height mapping (0 dB at 75 %, -48 dB..+12 dB), channel
  select (`audio.channels`: a 2×2 matrix applied to the piece's samples before the gain) and pan
  (`audio.pan`, keyframable; a StereoPannerNode per piece, `mixGraph.piecePan`, only when panned;
  `panStereo` is its TS twin for tests). Timeline: `features/timeline/ClipAudioEnvelope.tsx`
  (volume line, fade handles, ramps); `WaveformCanvas` scales each column by `clipEnvelopeGain`.
- Transition crossfades (AU-006): `resolveAudio` extends the two clips of each video transition
  into their unused source ("handles", limited to the transition window; not for reversed /
  speed-curve / frozen clips) and sets equal-power ramps (`AudioSegment.xfadeIn/xfadeOut`). With
  no handle on either side they fade out to / in from the cut. `clipStart/clipDuration` keep
  keyframes on clip time; fades follow the extended segment. Overlapping clips on one audio
  track are still not allowed (tracks stay non-overlapping); crossfade audio by putting clips on
  two tracks with fades.
- Transition handles for video (TR-014): `transitionClock` takes the clip's handle
  (`videoHandle`, the same `sourceHandle` the audio uses; 0 for reverse / speed-curve / freeze /
  derived-render clips or clips not touching the cut). The picture plays at 1x into the handle,
  so a transition's picture and its audio crossfade show/hear the same source time. With a
  partial or no handle it plays 1x while footage lasts, then eases to a stop on the last
  available frame. `ClipClock.source` (clip-local, may be < 0 or > duration) drives
  `VisualLayer.sourceTime`; `local` stays in the clip for keyframes. `videoSourceTimeAt` serves
  preview pre-roll and motion blur. Direct export renders the window from the same frames.
- Loop playback (UI-019): `previewSettings.loop` (persisted); `Playback.tick` asks
  `core/playback/loop.ts playbackBoundary` where to stop or restart (In/Out range if set, else
  the timeline) and re-anchors the clock there.
- `MixGraph` builds this for both the live `AudioEngine` and `mixAudioOffline`. Track and master
  volume live on bus nodes, so `AudioEngine.update` only moves faders (no rescheduling) when an
  edit changes nothing but track/master volume (`sameMixStructure`).
- Denoise / voice enhance: baked into a processed PCM variant
  (`audio:pcmInfo/pcmRead(path, …, { denoise, enhance })`, cached as `<key>.al1.dn<n>.ve<n>.s16le`).
  Made from the raw PCM with FFmpeg: `afftdn` after estimating the source's noise floor (10th
  percentile of 50 ms RMS windows), then `voiceEnhanceFilter` (80 Hz high-pass, −250 Hz mud cut,
  3:1 `acompressor` + make-up, +3 kHz presence, +10 kHz air; all zero-latency). `afftdn` delays its
  output (1200 frames with FFmpeg 7); `denoiseLatencyFrames` measures that once per run by
  cross-correlation and `alignFilter` trims/pads, so variants are sample-aligned and exactly as
  long as the raw PCM (`.al1` in the key: older, 25 ms-late denoise files are not reused).
- Speech detection (`core/audio/speech.ts`, `audio:speech`): main streams the raw PCM through
  `SpeechMeter` (200 Hz–3.5 kHz band level per 20 ms), `detectSpeechRegions` thresholds it
  adaptively (noise floor + 8 dB, within 35 dB of the loud parts), bridges pauses ≤ 250 ms,
  drops blips < 100 ms, pads −100/+150 ms. Stored on `MediaAsset.speech` (source µs, versioned)
  via `patchMedia`; `withDetectedSpeech` fills it in for export like `withMeasuredLoudness`.
- One-click cleanup (`core/audio/cleanup.ts` `cleanUpSpeech`): denoise 50 %, voice enhance 60 %,
  −14 LUFS, `audio.speech = true`; audio clips overlapping any voice get `duckUnderVoice`.
- Normalize: `audio:analyze(path, fromUs, toUs, proc)` runs EBU R128 (`loudnorm` measure) on the
  PCM the mix hears. Results are derived data on the media asset (`MediaAsset.loudness[key]`,
  key = source span + denoise, `core/audio/loudness.ts`) written with `patchMedia` (no undo step).
  Gain = target − measured, capped so true peak ≤ −1 dBTP and boost ≤ 24 dB.
- EQ: 5 bands (low shelf 100 Hz, peaking 400/1k/3.5k, high shelf 10 kHz) with presets
  (`core/audio/eq.ts`); `EqBand.type` follows BiquadFilterNode types.
- Auto-ducking: voice = clips on `Track.voiceover` tracks (whole clip) plus clips with
  `audio.speech` on any track (only their detected speech spans, mapped through trim, speed,
  reverse and speed curves by `clipSpeechSpans`; whole clip until analysed). Clips with
  `audio.duckUnderVoice` (not voice themselves) are lowered by `settings.ducking.amountDb` (default −12 dB) while
  heard voice plays, with a 250 ms anticipatory attack and 500 ms release (cosine,
  dB-linear); gaps < 0.8 s are bridged (`core/audio/ducking.ts`). Timeline-driven, so preview
  and export are identical.
- Separate audio: `core/audio/operations.ts` `separateAudio` / `restoreAudio` (copies timing,
  speed, reverse and any other media-clip fields, audio props and `audio.*` keyframes).
- Voice-over: `VoiceoverRecorder` records with MediaRecorder (optionally playing the project),
  `audio:saveRecording` converts to 48 kHz WAV in `<projects root>/Recordings`, the file is
  imported and placed at the start playhead on a voice-over track (`findOrCreateVoiceoverTrack`).
  `audio:micAccess` asks macOS for microphone permission (Info.plist has the usage string).

#### 5.3.1 Batch 2D audio tools
- Beats: `core/beats/beatOps.ts` `mediaBeats` merges detected beats with hand edits
  (`MediaAsset.beatEdits {added, removed}`, source µs, so split/trimmed clips of one file share
  them). `clipBeats` (snapping, markers, cut-to-beat) and the clip marks (`ClipBeats.tsx`) use it.
  Command `addBeat` (B) adds at the playhead; a click on a mark of the selected clip removes it.
- Fit music (`core/beats/fitMusic.ts`): `planFit` picks downbeat pairs to remove (shorten, keeps the
  natural ending) or repeat (extend); the clip becomes back-to-back parts of the same file joined by
  `cross-dissolve` transitions on the audio track (resolved to equal-power audio crossfades, AU-006);
  the end is trimmed with a fade-out. `setTransition` still refuses audio clips (UI); fit inserts them directly.
- Voice changer: `AudioProps.voiceEffect {preset, pitch, timbre, intensity}` →
  `AudioSegment.voice` → `PcmProcessing.voice` → main bakes `core/audio/voiceEffects.ts`
  `voiceChain` into a cached processed PCM variant (same length, pad/trim). Pitch/formant use
  `rubberband` when the FFmpeg build has it (`hasFilter`), else asetrate+atempo and a tone tilt.
  Pitch-shifting presets move onsets by up to ~15 ms (WSOLA); filters/echo presets are 0-latency.
- Live effects: `AudioProps.fx` (filter, echo, reverb, distortion, `mix`) built per clip by
  `mixGraph.buildFx` after the EQ; `audio.fx.filter.cutoff` / `audio.fx.mix` keyframes are sampled
  every 10 ms into `setValueCurveAtTime` from a `MixClock` (live: engine anchor; offline: render
  start). Reverb IRs are seeded noise (identical in preview and export). The offline mix pre-rolls
  by the longest effect tail (`fxTailUs`) so chunked exports stay seamless.
- Scrubbing: `AudioEngine.scrubGrain` plays a 70 ms grain of the mix through a throw-away
  `MixGraph` into the master tap (meters see it); `playback.scrub` keeps one grain in flight.
- Track height: `Track.height` (px, 28–240, absent = default per kind, `core/model/trackHeight.ts`).
- Export: `ExportSettings.loudnessTarget` (LUFS) → main `export/loudness.ts` measures the raw mix,
  applies gain + a 4×-oversampled limiter (-1 dBTP), re-checks once. Formats `m4a` (AAC, ipod
  muxer) and `flac` added.
- Extract audio: `audio:extract` writes `Generated/Audio/<name> (audio <hash>).flac` from the
  decoded PCM (so it lines up like the mix); "Add audio only" puts an AudioClip on the video media.
- Recording: `inputLatencyUs` (track `latency` or context base latency) + the user's Sync offset
  (`features/audio/audioPrefs.ts`) shifts the take earlier (`core/audio/recording.ts`).

### 5.2 Export pipeline (`src/main/export`, `features/export`)

```
editor window ──export:start(project snapshot, settings)──► ExportManager (main, one job at a time)
                                                             │ opens hidden worker window
worker window (#export-worker=<id>, same renderer bundle) ◄──┘
  init → mixAudioOffline in 10 s chunks ──export:workerAudio──► temp f32le file (cache/export)
       → begin {frame size} ─────────────────────────────────► spawn FFmpeg (args from ffmpegArgs.ts)
       → createExportRenderer.renderAt(t_i) ──export:workerFrame──► RGBA → FFmpeg stdin (back-pressure)
       → finish ────────────────────────────────────────────► close stdin, wait, record history
```

- Background export (EX-018): `start` takes a snapshot of the project; the dialog closes back to
  the editor (toolbar `ExportChip` shows progress and opens the queue; `notify.ts` reports the end).
  The worker window's renderer process and every export FFmpeg run below normal priority
  (`main/export/priority.ts`), so editing during an export goes first. e2e `bgexport.e2e.cjs`.
- Fast path ("direct render", `core/export/directPlan.ts` + `main/export/direct.ts`): after the
  audio mix the worker resolves every output frame and asks `planDirect` whether the timeline is
  "plain full-frame footage cuts (speed 1, or a held/frozen frame) or background gaps, with only
  non-video layers on top that stay the same for stretches of frames". If so it draws each
  distinct state of the layers above ONCE with the app compositor on a transparent canvas
  (`FrameRenderer.drawOverlay`) and sends them as PNGs (`export:workerOverlay`), then
  `export:workerDirect(spec)`: main probes the sources (frame timestamps, colour), builds one
  FFmpeg graph (one input per cut → `trim`/`fps`/`scale` → `concat` → `overlay` of the PNG
  timeline) and encodes; no frame crosses IPC. Frame choice reproduces the preview's seek rule
  exactly (`refineSegments` splits a cut where a source frame sits exactly on a seek target);
  colour follows Chromium (untagged = BT.601 → BT.709). Frames FFmpeg can't draw alone
  (transitions, PiP, transforms, effects on the footage) become `render` segments ("smart
  render"): the worker renders only those windows with `createExportRenderer` (the frame-by-frame
  export's exact pixels) and streams them window by window (`export:workerRenderBegin/Frame/End`);
  main stores each as a short lossless FFV1 file after the frame renderer's own RGB → BT.709
  conversion (`renderPartArgs`), and the graph splices them between the cuts (`movie` source per
  window). If more than half the frames would need rendering (`MAX_RENDERED_SHARE`), or for
  speed/reverse, animated titles, PQ HDR, > 200 segments, `planDirect`/main return a reason, which is
  shown as a note on the job, and the frame renderer below is used for everything. Switch off for A/B:
  `localStorage['creatorland.export.directOff']='1'`; `CREATORLAND_DEBUG_EXPORT=1` logs the
  FFmpeg command. Measured (4-core container, libx264, 1080p 59.94, 20 cuts + title): 27 → ~70 fps;
  one minute with 10 cuts and 9 transitions (0.5 s each): 190 s frame by frame → ~100 s (cuts only: 71 s).
  HLG (iPhone HDR) footage takes the fast path too: main encodes a probe picture (a 33³ grid of
  10-bit code values, `core/export/hlgProbe.ts`) losslessly in the source's codec (HEVC/H.264,
  cached as `hlg-probe-v1-<codec>` in the export cache, `export:workerHlgProbe`); the worker decodes
  it with the export's sequential WebCodecs decoder (hardware on a Mac: VideoToolbox HEVC tone-maps
  differently from software decode, ~29 dB apart on the macOS runner) and reads back Chromium's
  colours per code value (`features/export/hdrLut.ts`). Main writes a .cube per source; the graph
  runs nearest chroma upsampling → YUV planes relabelled as GBR (`mergeplanes`) → `lut3d` → BT.709.
  e2e (gpuexport, blurfast) checks it against the frame-by-frame export (≈38 dB through two
  encodes). Out-of-gamut codes (naively converted test patterns) differ; camera footage has none.
  Blur regions (an adjustment layer with only a Gaussian blur and a mask, directly above the
  footage; `isDirectBlur`) stay on the fast path too: the worker draws each distinct mask once with
  the compositor itself (layer drawn black over white without its blur → 255 − red = coverage ×
  opacity), and FFmpeg crops the region (+3σ), `gblur`s it, alphamerges the mask and overlays it
  (`enable` = the frames of that state) below the title overlays: base × (1 − m) + blur(picture) × m,
  like drawAdjustmentLayer (mask after effects, PR 49). ≈38–40 dB inside the region
  vs the app's pyramid blur. Moving/animated regions (> `MAX_BLUR_STATES`) and pixelate are
  rendered by the app.
  Footage that doesn't exactly fill the canvas stays on the fast path too (follow-cam / reframe
  on a 9:16 canvas, a zoomed or moved clip, a fitted clip with bars): the video segment carries
  `place` (box size + per-frame top-left, canvas fractions). FFmpeg scales the picture to the box
  (Mitchell cubic like the canvas' 'high' drawImage), pads where it leaves the canvas uncovered and
  crops a W×H window whose x/y are a per-frame expression of `n` (`frameSequenceExpr`: linear runs
  in a balanced if-tree, exact to the pixel; positions round to whole pixels, ≤ 0.5 px from the
  preview). Coloured bars: transparent padding over a colour source (pad's RGB→YUV matrix differs
  between FFmpeg versions). Frames where the box size changes (animated zoom) are rendered by the
  app; a blurred canvas background behind uncovered parts too. e2e tests/e2e/followfast.e2e.cjs
  (frame order at clip starts, luma ≈ 33 dB vs the frame export on a busy synthetic pattern).
- Frame renderer speed: sequential WebCodecs decode (§5.1), up to 3 frames in flight over IPC while the next
  renders. 1080p60 H.264 → 1080p60 libx264 in the 4-core cloud container: 4.9 → ~30 fps.
- GPU export path (`features/export/gpuEncode.ts`, CapCut-style): when the fast path can't take
  a timeline (PQ HDR footage, speed changes, animated titles, mostly PiP/effects, FFmpeg failing),
  the worker draws each frame with the same export renderer on a GPU-backed canvas
  (`createExportRenderer().renderGpu`) and encodes it with WebCodecs `VideoEncoder` (H.264/HEVC,
  `prefer-hardware` = VideoToolbox on a Mac), no RGBA IPC. For a hardware encoder the canvas is first
  converted to BT.709 limited I420 with 2×2-averaged chroma by a WebGL pass (`yuvConvert.ts`, one
  1.5 byte/pixel readback): Chromium's own conversion for VideoToolbox desaturated HDR colours at
  the sRGB gamut edge (29 dB vs the frame export on the macOS runners; 39.9 dB with it). Annex B chunks go to
  main (`export:workerEncodedBegin/Chunk`, then `finish`), FFmpeg only muxes them with the audio
  (`-r fps -c:v copy`, colour tags from the encoder's `decoderConfig.colorSpace` via
  `h264_metadata`, sRGB transfer tagged BT.709 like the CPU export). Only MP4/MOV at the output
  size; WebCodecs' software encoder only with `localStorage['creatorland.export.gpuSoftware']='1'`
  (CI); under SwiftShader it draws on CPU canvases. Any problem (encoder error, frame reordering)
  → `encodedAbort` and the CPU frame export below. `localStorage['creatorland.export.gpuOff']='1'`
  disables it. e2e `tests/e2e/gpuexport.e2e.cjs` (also run by the macOS build workflow with a
  timed 1080p comparison).
- Background: the worker window has `backgroundThrottling: false`; while any job is queued or
  running main holds `powerSaveBlocker('prevent-app-suspension')` (no system sleep / App Nap).
  e2e exports with the editor window hidden at full speed.
- Frame rate: the dialog defaults to the project fps (a fixed rate is NOT remembered across
  exports); "Match source" = `footageFps(project)` (highest fps of timeline video, snapped by
  `snapFps`: VFR 59.1–59.97 → 59.94) and that choice is remembered. Project properties show
  "Use N fps (footage)" when the project rate differs from the footage.
- Frames: `t_i = range.start + frameOffsetUs(i, fps)` (exact NTSC rationals), rendered at
  `renderScale = min(outW/projW, outH/projH)` by the preview's `renderExact` path; FFmpeg pads
  (letterbox) when the output aspect differs, converts RGB→YUV with the BT.709 matrix and tags
  the stream BT.709. PNG frames are lossless copies of the render (tested bit-exact).
- Audio: the preview's `mixAudioOffline`, 48 kHz stereo float, exactly as long as the video;
  FFmpeg resamples to the chosen rate. Mono = (L+R)/2.
- Hardware encoder failure mid-export: both paths retry with the software encoder instead of
  failing (`ExportManager.encodePlan`, `softwareOnly`). Direct render: FFmpeg is run again with
  libx264/libx265. Frame renderer: `workerFrame`/`workerFinish` answer `'restart'` and the worker
  begins again from the first frame. The job notes say so. `CREATORLAND_DEBUG_EXPORT=fail-hw`
  simulates it (e2e), since CI has no VideoToolbox.
- Encoders (`encoders.ts`): parsed from `ffmpeg -encoders`; VideoToolbox (`h264_/hevc_/
  prores_videotoolbox`) is offered only after a test encode succeeds (macOS), else software
  (libx264/libx265/prores_ks/libvpx-vp9) with a note on the job. Quality presets map to CRF /
  VideoToolbox `-q:v`; bitrate mode sets `-b:v` (+VBV for x264/x265).
- Safety: the worker IPC checks the sender is that job's worker window; output paths must come
  from the export save dialog and may never be an imported media file; cancel/failure kills
  FFmpeg and deletes partial output. History (100 entries) in `<state>/export/history.json`.

Hardware encoders for export: `h264_videotoolbox`/`hevc_videotoolbox` (Apple Silicon).

## 5b. Text, subtitles and templates

- `src/core/text/layout.ts`: `layoutText(text, W, H, measureLine)` does line breaking (explicit
  breaks, `wrapWidth` word wrap, all caps). The resolver sizes text boxes with it and the drawing
  code draws the same lines, so pass the same measurer everywhere (`features/preview/textLayout.ts`).
- Text/shape drawing: `features/text/drawText.ts` exports `drawTextLayer(c, L, H)` and
  `drawShapeLayer(c, L, H)`. The compositor sets position, rotation, flips, opacity, blend and
  transition offsets and calls them with the origin at the layer centre; they draw only the
  layer's own content (fill, outline, background box, text shadow, typewriter reveal via
  `L.textReveal`).
- `src/core/text/srt.ts` parse/serialize SRT; `subtitles.ts`: a subtitle track is a text track with
  `subtitles: true`, one text clip per cue (`importSubtitleCues`, `addSubtitleCue`,
  `subtitleCuesFromTrack`, `applySubtitleStyleToTrack`).
- **Word-by-word captions** (`src/core/text/words.ts`): `TextProps.words` holds one
  `{ text, start, end }` per whitespace-separated word of `content`, times CLIP-LOCAL µs.
  `setTextContent` (all text edits) re-aligns them with a word diff (`retimeWords`: kept words keep
  their time, replacements take the replaced span, insertions split a neighbour); trim-start
  shifts them and split divides them (`timeline/operations.ts`). `TextProps.wordStyle` picks the
  animation (highlight, pop, box, karaoke, reveal, bounce, single). The resolver puts a small,
  quantized `wordAnim` state on the layer (`wordAnimState`: spoken word, seconds into its pop
  capped at 0.18 s, karaoke fraction), and `drawText.ts` draws words one by one asking `wordLook`
  how each looks; a grown word pushes its line apart and draws on top. Because the state is a
  value on the layer, the direct-export planner's layer key sees every visual change and reuses
  frames once a pop settles. Presets (`CAPTION_STYLE_PRESETS`) = text look + word style;
  `applyCaptionStyleToTrack` restyles a whole caption track (UI: `features/text/CaptionAnimation.tsx`).
- `src/core/text/templates.ts`: `GraphicTemplate` = text/shape clips with a `row` (0 = top) and an
  `offset`. `insertTemplate` places rows on text tracks above whatever is visible then, in order,
  and groups the clips; `templateFromClips` saves a selection; built-ins in `BUILT_IN_TEMPLATES`.

### 5b-2. Text looks, per-letter animation and caption tools (batch 2, stream 2a)

- **Looks** (`core/text/textLook.ts`): optional `TextProps.gradient`, `extraStrokes`, `glow`,
  `bubble`, `emphasisColor`. `drawText.ts` paints every text path (straight lines, curved glyphs,
  animated words, per-letter animation, one-word captions) through one painter (`paintText`): glow
  passes (fill + spread stroke with a zero-offset shadow, blur scaled to device px), outline rings
  outermost first (`strokePasses`), then the fill (colour or a block-space linear gradient). Bubbles
  are drawn behind the box from the measured block (`bubbleBody`), so they grow with the text.
  `TEXT_STYLE_PRESETS` are style-only (`STYLE_KEYS`; `applyTextStyle` never touches content, words,
  wrap, anchor or curve). Saved styles: `main/text/styleStore.ts` → `userData/text-styles.json`
  (`textStyles:*` IPC), `kind: 'caption'` entries also carry a `wordStyle`.
- **Per-letter In/Out** (`core/text/charAnim.ts`): `AnimationPreset`s `chars-*`, `typewriter-cursor`,
  `scramble`, `words-slide` move glyphs, not the layer (`presetAt` returns rest). The resolver puts
  `textCharAnim {preset, progress, entering}` on the layer; the drawer lays out glyphs and asks
  `glyphLook` (pure, deterministic scramble) for each, so preview and export frames match.
- **Text keyframes** (`core/text/textKeyframes.ts`): `text.fontSize|letterSpacing|lineHeight|stroke.width|
  background.opacity` and colours `text.color|text.stroke.color`. Colour paths are listed in
  `COLOR_KEYFRAME_PATHS` (`core/model/keyframes.ts`): `getPath`/`setPath` read/write them as packed
  0xRRGGBB and `evaluateProperty` interpolates per channel. The resolver hands the drawer
  `textPropsAt(clip, local)` and measures that, so animated size/spacing also resize the box.
- **Canvas editing**: double-click a text layer → `InlineTextEditor` (a transparent textarea in a
  `foreignObject` that follows the layer box; one merge key per session). Text side handles write
  `text.wrapWidth` (gesture `wrap` in `CanvasOverlay`).
- **Captions** (`core/text/captionTools.ts`, `subtitleFormats.ts`): `clearCaptionsInRange` (replace on
  regenerate), `setCueTiming` (list time fields, clamped by neighbours), `Track.linkCaptionPositions`
  (default on for subtitle tracks; a canvas move on one cue calls `propagateCaptionMove`), platform
  `SAFE_AREAS`, keyword highlight (`CaptionWord.emphasis`, `pickKeywords` heuristic; `retimeWords`
  keeps marks), VTT/ASS/LRC/TXT parsers, SRT/VTT/TXT serializers, export-dialog sidecar
  (`subtitles:writeSidecar`, top visible caption track, re-based to the export range).

## 5c. Offline AI tools (`src/main/ai`, `src/core/ai`, `features/ai`)

Auto captions, text to speech, voice changer, background removal (people) and auto reframe.
All run on the Mac; no cloud APIs.

- **Models are optional downloads** (`main/ai/models.ts`: Whisper tiny/base/small for speech,
  MODNet for person cutout). Never bundled, never fetched implicitly: the AI panel shows size and
  license and the user clicks Download. Files live in `<userData>/Models` (`CREATORLAND_MODELS`
  overrides), laid out by transformers.js as `<repo>/<file>`; `.installed/<id>.json` marks a
  finished download. Only the download job sets `allowRemoteModels = true`; every other job runs
  with remote loading off.
- **Runtime**: transformers.js + onnxruntime-node (CPU, native arm64), loaded only inside the AI
  worker (`main/ai/worker.ts`, built as `out/main/ai-worker.js`), an Electron `utilityProcess`
  started per heavy job (download/captions/cutout/reframe) and killed on cancel. `AiJobQueue`
  (`jobs.ts`) runs one heavy job at a time; TTS and voice jobs are child processes in main.
  Engines are an interface (`engine.ts`); `fakeEngines.ts` is a deterministic stand-in used by
  e2e when `CREATORLAND_AI_FAKE_ENGINES=1` in an unpackaged run.
- **Outputs are new media**, never edits of originals: `<projects root>/Generated/{Cutouts,Speech,
  Voice}/<source> (<tag>) <hash>.<ext>` (allowlisted as a generated root, named by a hash of the
  inputs so reruns reuse them). The renderer imports them and applies results as one undoable edit.
  - Captions: 16 kHz PCM of the clip span → Whisper in ≤5 min blocks cut at a quiet point →
    `segmentsToCues` (≤42 chars, ≤5 s) → `cuesForClip` (clip start/speed/reverse) →
    `insertCaptionTrack` → `importSubtitleCues` (new top subtitle track "Captions", one text clip
    per cue, so the subtitle tools and SRT export work on captions).
  - Word timestamps: speech models are the `onnx-community/whisper-*_timestamped` exports (they
    output cross-attentions). Each block is transcribed in ≤28 s windows cut in pauses with
    `return_timestamps: 'word'` (`transcribeWordWindows`; transformers.js's own `chunk_length_s`
    chunking breaks word times, transformers.js#1358). Windows whose word times look broken, and
    installs of the older non-timestamped repos (the marker's `repo`, shown as "outdated" with an
    Update button), fall back to sentence timestamps; captions then get estimated word timing.
    With words, `segmentsToCues` groups words into cues (breaks at sentence ends and pauses > 0.6 s).
  - Voice changer: FFmpeg filter preset (`voice.ts`, pitch via asetrate+atempo) → FLAC of the clip
    span. Audio clip: media swapped (`sourceIn` 0). Video clip: processed sound goes on an audio
    clip linked to it and the video gets `audioDetached`.
  - Cutout: RGBA frames → `PersonMatter` (`main/ai/personMatte.ts`: full-frame MODNet pass every
    frame + a MODNet pass on a padded square crop around each small person (≤ 3), followed frame to
    frame; boxes may shrink only slowly and survive ~1 s of misses; cuts reset; crop mattes are
    max-combined with the full-frame one, so nothing the full-frame pass finds is lost) → matte
    stabilized against flicker → VP9 WebM with alpha. Bump `CUTOUT_VERSION` (tasks.ts) when cutouts
    change so cached ones are redone. About 2 model runs per frame with one small person
    (`yuva420p`) + original audio, or PNG for photos. Chromium decodes VP9 alpha, so the preview
    and export composite it with transparency like any clip. Clip's media swapped, `sourceIn` 0.
  - Body effects (`core/effects/bodyEffects.ts`, AI tab → Body effects): run the cutout for the
    clip's span (cached), then `applyBodyEffect` builds grouped ordinary layers: a muted cutout
    copy on a new track right above the clip (+ Body Outline / Body Aura effect), spotlight
    (grayscale + exposure + vignette on the original), background blur (original's blur
    adjustment), afterimage trail (cutout copies starting `g × delay` later with the same in-point,
    keyframes sliced by the lag, faded + Silhouette tint, one track each, under the player).
    The Body effect kernels (`body-outline`, `body-aura`, `silhouette`) only draw where a layer is
    transparent, so they also work on stickers and text.
  - Reframe: subject centre per sample (MODNet matte if installed, else frame-difference motion)
    → `planReframe` (zero-phase smoothing, clamped so the layer covers the canvas, RDP
    simplification) → Fill + `visual.transform.x/y` keyframes, which preview/export follow.
  - TTS: macOS `say` (built-in voices; text passed via a file) → 48 kHz WAV, placed at the playhead
    or at each selected text clip's start. Not available off macOS (UI says so).
- IPC (`shared/ai.ts`): `ai:status|voices|deleteModel|startJob|cancelJob|listJobs|revealModels`,
  main→renderer `ai:job` progress events. `validate.ts` checks every request (imported paths only,
  known models/presets/languages).

### 5c.1 Speech-driven editing and scene detection (Smart cut tab)

- **One cut primitive:** `core/timeline/rippleCut.ts` `rippleRemoveSpans(p, spans, trackIds)` removes timeline
  spans from the listed tracks and closes the gaps (last span first). Media clips are split at the span edges and
  the middle piece deleted (source ranges stay exact under speed/reverse/curves); text/shape/image clips are
  shortened instead, and captions drop exactly the words whose middle is inside the span (content + word timing
  follow). Separated audio pieces are re-linked to the video piece they overlap. `cutTracksFor(p, clipId)` = the
  clip's track + its linked audio / video + grouped clips + subtitle tracks (option: every unlocked track).
- **Remove pauses** (`core/audio/silence.ts`): main returns speech-band levels per 20 ms (`smartCut:levels`, same
  `SpeechMeter` as ducking); quiet source stretches → timeline via `clipSourceSpans` (core/audio/speech.ts) →
  minimum length → padding next to speech. Threshold automatic (same rule as speech detection, digital silence
  counts as floor) or manual dB.
- **Transcript** (`core/ai/transcript.ts`): the words of the captions over the selected clip (`TextProps.words`,
  timeline = clip start + word time, already mapped through speed/reverse by `cuesForClip`). Deleting words =
  `rippleRemoveSpans` of each run of chosen words. `findFillers` marks hesitation words, optional verbal tics and
  1–3 word repeats.
- **Scenes** (`core/ai/scenes.ts`, `main/media/scenes.ts`): FFmpeg `select='gte(scene,0)'` + `metadata=print` on a
  160 px copy of the clip's source span; scores ≥ 0.02 cached as JSON per file + span; cancellable
  (`smartCut:cancelScenes`), progress events. `sceneCutTimes` (threshold, one cut per 0.4 s) → `clipTimeForSource`
  → `splitClipAtTimes` (also splits linked audio).
- **Caption tools** (`core/text/captionEdit.ts`): `replaceInText` (via `setTextContent`, so word times stay),
  `splitCaptionAtWord`, `mergeCaptions`, `resplitCaptionTrack` (regroups stored word times with `wordsToCues`;
  `CueOptions.maxWords`, presets `CAPTION_LENGTHS`).
- IPC: `shared/smartCut.ts` (`window.creatorland.smartCut`). UI: `features/smartcut` (tab "Smart cut"),
  `features/text/CaptionTools.tsx` (subtitle list). Commands `removeSilences` (Mod+Alt+S) and `splitScenes`
  (Mod+Alt+D), also in the Edit menu (no menu accelerator, so the shortcut stays rebindable). e2e `tests/e2e/speech.e2e.cjs`.
### 5c.2 Neural audio, translation, natural voices (stream 3G)

- **AI noise removal** (`core/audio/deepFilter.ts`, `main/ai/deepFilterEngine.ts`, `main/ai/enhanceTask.ts`): DeepFilterNet 3's
  three ONNX networks (model `deepfilternet3`, a pinned .tar.gz from GitHub unpacked by `main/ai/tarGz.ts`). The DSP is TS
  (960-pt mixed-radix STFT, Vorbis window, 32 ERB features + 96 unit-normed bins, ERB gains + 5-tap deep filter, network
  outputs read 2 frames ahead, 20 s blocks with 2 s warm-up and 100 ms cross-fades). `audio.denoise.ai` → `AudioSegment.neural`
  → `PcmProcessing.neural` (`.nnNN` cache key) → `audioPcm.ts` calls the `NeuralEnhancer` registered by ai/ipc.ts (an `enhance`
  AI job, main-only) before the FFmpeg chain. Model missing / pass failed → afftdn at the same strength. The renderer drops
  `|nn` PCM chunks when a download finishes.
- **Translation** (`core/ai/translate.ts`, job `translate`): `opus-mt-<from>-<to>` transformers.js models; `addTranslatedTrack`
  copies each cue to a new subtitle track (same times): bilingual (smaller, under the line, or the original lifted) or replace
  (original track hidden).
- **Kokoro voices** (`main/ai/kokoro.ts`, `core/ai/g2p.ts`): `kokoro-82m` = int8 ONNX + voice pack + misaki US lexicons (pinned
  GitHub downloads). Dictionary G2P, no eSpeak. Voices `kokoro:<id>` run as heavy jobs in the worker; 24 kHz WAV in Generated/Speech.
- **Object-model fallback**: reframe (`method: 'object'`) and body-effect cutouts use ISNet / U²-Net when MODNet is missing.
  Body effects `clone` and `flame`.

### 5c.3 Speech models from GitHub, vocal isolation (stream 4c)

- **Whisper without huggingface.co** (`main/ai/sherpaWhisper.ts`): `whisper-tiny|base|small` download the sherpa-onnx
  Whisper export (MIT weights, Apache-2.0 export) as pinned `.tar.bz2` GitHub release assets; `main/ai/bzip2.ts` +
  `tarGz.ts` `extractTarBz2` stream-unpack the encoder (fp32), decoder (int8) and token list, check each against its pinned
  SHA-256 (`ModelFile.members`) and delete the archive. onnxruntime-node runs them directly (no sherpa runtime):
  `whisperMel.ts` (80-bin log-mel), greedy decoding with the decoder's self-attention cache (`tokens`, caches, `offset`),
  ≤ 28 s windows cut in pauses, a re-seek when the decoder stops early, the no-speech guard, a loop guard.
- **Word timestamps**: the published decoder has no attention output, so `onnxProto.ts` (a minimal protobuf walker) adds the
  cross-attention Softmax outputs of the upper half of the layers as graph outputs in memory (files stay untouched).
  `whisperAlign.ts`: timing.py's z-score + median filter + DTW over the rows that predict each token, words from byte
  tokens (punctuation merged), then `refineWithEnergy` snaps word edges to a 10 ms energy envelope (stranded words move
  onto the nearest sound). `verbatim` (captions job, "Keep filler words") prepends a filler-style prompt (`sot_prev`,
  `whisperTokenizer.ts` BPE) so hesitations are written out (AI-006). Older transformers.js installs (marker repo
  `onnx-community/...`) still load through transformers.js and show "outdated".
- **Vocal isolation / removal** (AU-020, `core/audio/spleeter.ts`, `main/ai/separateTask.ts`): model `spleeter-2stems`
  (Deezer, MIT; sherpa-onnx ONNX). `audio.stem: 'vocals' | 'music'` → `AudioSegment.stem` → `PcmProcessing.stem`
  (`.stv`/`.stm` cache key, `|st` in the renderer) → `audioPcm.ts` calls the `StemSeparator` registered by ai/ipc.ts (a
  `separate` AI job, main-only) before neural/FFmpeg processing: 48 k → 44.1 k, 30 s excerpts with 1 s cross-faded
  overlaps, STFT 4096/1024 Hann, both networks on 512-frame blocks, Wiener-style masks (bins above 11 kHz get the mean
  mask of the top quarter), inverse STFT, back to 48 k at the exact source length. Model missing → the full mix plays.
  Preview and export read the same processed PCM.
### 5c.3 Image AI: upscale, object removal, 3D photo (stream 4D)

- **Models** (all optional downloads from GitHub, SHA-256 pinned, in `models.ts`): `realesr-general-x4v3` (official
  Real-ESRGAN `.pth`, BSD-3), `lama-inpaint` (OpenCV Zoo LaMa ONNX, Apache-2.0, media.githubusercontent.com pinned to a
  commit), `depth-anything-v2-small` (fabio-sim ONNX export, Apache-2.0). Purposes `upscale` / `inpaint` / `depth`.
- **Real-ESRGAN without PyTorch**: `torchWeights.ts` reads the checkpoint zip with a data-only unpickler (no code runs;
  only `OrderedDict` and `_rebuild_tensor_v2` are understood), `upscaler.ts` `compactNetOnnx` builds SRVGGNetCompact
  (conv/PReLU chain, DepthToSpace CRD, + nearest ×4 of the input) and `onnxWriter.ts` serialises the ONNX protobuf; the
  session is created from the bytes in memory. `upscaleRgba` runs overlapping tiles (border discarded), alpha bilinear;
  `areaResize` to the target (2× = ×4 then area average; caps `UPSCALE_MAX_VIDEO` 3840, `UPSCALE_MAX_PHOTO` 6144).
- **Object removal** (`inpaint.ts`): strokes (`InpaintStroke`, normalized, `core/ai/inpaintMask.ts` sanitize/rasterize)
  → widened mask → crop ≈2.2× the hole (≥ 256 px) → 512² LaMa → scaled back and blended only inside the feathered mask
  (outside pixels bit-exact). Video: the same plan every frame, `steadyFill` blends small frame-to-frame changes.
- **3D photo** (`parallax.ts`): Depth Anything (518², ImageNet norm, min–max, 3×3 smoothed) → per frame backward warp
  (fixed-point inverse of p = c + (q − c)·s(d) + t(d), overscan 1.06), camera presets push-in / sweep / orbit.
- **Jobs** `upscale` / `inpaint` / `photo3d` (heavy, AI worker; `transformFrames` in `tasks.ts`): photo → PNG; video →
  H.264 MP4 (`writeFrames({opaque})`, BT.709, AAC of the span) or VP9+alpha for `.webm` sources. Files in
  `Generated/{Upscaled,Object removed,3D photos}` named by input hash (reruns reuse them). Renderer (`aiActions.ts`):
  the clip's media is swapped in one undo step (`sourceIn` 0); 3D photo uses `replaceClipMedia` (image → video clip).
  UI: AI tab sections Enhance quality / Remove object (`RemoveObjectDialog.tsx`) / 3D photo; commands `upscaleClip`,
  `removeObject`, `photo3d` (no default shortcuts). Stand-ins in `fakeEngines.ts` (nearest ×4, diffusion fill, luma depth).

## 5g. Video / canvas tools (stream 1G)

- **Reverse** (`core/speed/speedOps.ts` `setClipsReverse`, command `reverseClip`): flips `clip.reverse` on
  video/audio clips (separated audio that still lines up goes along). Live preview: media job `reverse`
  (`main/media/reverse.ts`) writes a reversed copy of the video stream to `<cache>/reversed/<key>.mp4`
  (cut into 2 s key-frame-aligned chunks, each reversed with FFmpeg's `reverse`, joined last-first) and
  stores it as `MediaAsset.reversedPath` (derived data, `patchMedia`, dropped on open when missing).
  `FrameRenderer.drawLive` plays that copy forwards while playing (pool key `<clip>~rev`, `VideoItem.reversed`
  maps source time s to `duration − s`); paused frames and export keep exact frames from the original.
  `features/library/mediaJobs.ts` `ensureReversedPreviews` starts the job when a clip is reversed or a project opens.
- **Speed** 0.1–100× (`MIN/MAX_CLIP_SPEED`), `speedForDuration` for the Duration field; `resolveAudio` drops
  clips faster than `MAX_AUDIBLE_SPEED` (10×); `videoRequests` seeks instead of playing above `MAX_PLAY_RATE` (16×).
- **Canvas size** (`core/composition/canvasSize.ts`): `ASPECT_MENU`, `applyAspect` ('original' = first main-track
  picture, rotation applied), `setCanvasSize` (even, 16–8192; preset follows the size).
- **Per-clip canvas background**: optional `visual.canvasBackground` (`ClipCanvasBackground`: colour / blur /
  `{type:'none'}` = black; absent = project). `resolve.ts` `frameBackground` picks the bottom-most picture's,
  so preview, export and the direct-export plan all see it in `ResolvedFrame.background`. Ops in
  `core/composition/canvasBackground.ts` (`setClipCanvasBackground`, `applyCanvasBackgroundToAll`).
- **Chroma-key eyedropper** (`features/preview/KeyPicker.tsx`, `core/composition/keyPick.ts`): renders the clip
  alone without key / adjustments / effects / mask (`keySampleProject`) with the export renderer at the
  playhead and averages 5×5 px at the click.
- **Mask handles** (`core/mask/maskGizmo.ts` maths in layer px; `features/mask/MaskOverlay.tsx` `MaskGizmo`,
  mode store `maskEditMode.ts`): writes through `setAnimatable` (keys at the playhead when animated), one
  mergeKey per drag. CanvasOverlay hides the layer handles while the mask is being adjusted.
- **Blend modes** hue / saturation / color / luminosity map to Canvas 2D composite ops (same for GPU and CPU
  processors, which only differ in the per-layer pixel pass).
- **Animations** (`core/effects/animations.ts`): `inOutMotion` (Turn, Spin zoom, Sway, Bounce = `hop`, Blur,
  Shake, Drop) and `comboMotion` (`combo-*` presets stored in `animationLoop`, evaluated over the whole clip).
  An animation may add layer blur (`AnimState.blur`, added to `adjustments.blur` in the resolved layer).

## 5h. Derived video renders, object cutout, cutout edges (stream 2H)

- **Derived renders** (`core/media/derivedVideo.ts`, `main/media/derivedVideo.ts`, media job `'derived'`):
  cached FFmpeg renders of a clip's source span that preview AND export decode instead of the original.
  `VideoClip.noiseReduction` ('low'/'medium' hqdn3d, 'high' nlmeans) and `slowMo: 'flow'` (minterpolate
  `mi_mode=mci` at `flowFpsFor` = project fps ÷ slowest speed, ≤ 240) make a `DerivedRequest` (spec + span;
  denoise-only spans widened to whole seconds). Finished files are listed in `MediaAsset.derived`
  (`{path, startUs, endUs, denoise?, flowFps?}`, `patchMedia`, no undo, dropped on open when missing,
  Settings › Storage category `derived`); `findDerived` uses any file with the same spec covering the span.
  The file's time 0 is source time `startUs`: FFmpeg seeks to one frame before the span start and ffprobe
  finds the first kept frame (`firstFrameAtOrAfter`), recorded in `<file>.mp4.json`.
  `resolve.ts` sets `VisualLayer.variant = {path, offset, fps}` and shifts `sourceTime`/`frameMix` onto the
  file's axis; with an optical-flow file there is no blend. `FrameRenderer` / `videoRequests` (incl. pre-roll)
  decode `variant.path`; the direct (FFmpeg) export plan returns a reason so those frames go through the app
  renderer. `features/library/mediaJobs.ts` `ensureDerivedVideos` (debounced in PreviewPanel) starts missing
  renders and cancels ones no clip needs; `awaitDerivedVideos` runs before an export from the dialog.
  UI: Smooth motion › method (Frame blending / Optical flow), Reduce noise section, `DerivedRenderStatus`.
- **Any-object cutout**: model catalog entries with `files` (direct HTTPS downloads, `fileDownload.ts`:
  `.partial` + Range resume, size + SHA-256 check before install) and `input` (size/mean/std). The AI worker
  runs them with onnxruntime-node directly (`engine.ts` `objectMatting`, pre/post in `objectMatte.ts`,
  rembg's normalisation); `cutout` jobs take `subject: 'object'` (ISNet if installed, else U²-Net small) and
  `smoothing` (weight of the previous matte in `stabilizeMatte`). `onnxruntime-node` is external in the
  main build (unpacked by electron-builder). Install markers record per-file SHA-256 (`verifyModel`,
  IPC `ai:verifyModel`); `AiModelInfo.path/source` feed the model list.
- **Cutout edge** (`VisualProps.matte {choke, feather}` canvas px → `VisualLayer.matte` → `layerLook`
  prepends effect `'matte-refine'`, multi-pass in `core/effects/matte.ts`): separable min/max of alpha
  (dilation carries the most opaque neighbour's colour), Gaussian feather, mix. Same passes on GPU and CPU;
  not dithered.

## 5d. Speed curves, motion tracking, beat sync, multi-camera

- **Speed curves** (`core/speed/speedCurve.ts`, `speedOps.ts`): `clip.speedCurve = { preset, points[{u, speed}] }`,
  u = fraction of the clip's timeline duration, cosine-eased between points. Invariant kept:
  `duration × speed = source span` with `speed` = average rate, so code unaware of curves stays
  correct. `sourceTimeAt` maps through the curve; split/trim call `retimeCurvedClip` (each part keeps
  its piece of the ramp); `setClipSpeed` removes a curve. `instantSpeed()` drives video decoders.
- **Audio speed/pitch** (`core/playback/audioPlan.ts` + `pieceRender.ts`, `core/audio/timeStretch.ts`):
  pieces carry `playbackRate` and `stretch`. Kept pitch (default) or `pitchSemitones` ≠ 0 → WSOLA
  time-stretch of the piece's PCM (fetched with 4096-frame margins) so that played at
  `playbackRate` (= pitch factor) it fills its timeline span. Tape mode on a ramp → short
  constant-rate pieces at the curve's speed. Live preview and `mixAudioOffline` share `renderPiece`.
- **Smooth slow-mo and motion blur** (`core/composition/temporal.ts`, decided in `resolve.ts`):
  `VideoClip.slowMo = 'blend'` and `VisualProps.motionBlur = {enabled, shutter}` (shutter = fraction of a
  timeline frame). Layers carry `frameMix` (source frames + integer weights summing to 255: slow-mo lerps
  frame k/k+1 by position; with motion blur, footage faster than 1× box-averages the frames skipped over
  the extra travel, forward from the shown frame so 1× is untouched) and `motionBlur` (relative affine
  per shutter sample, centred on t, sample count from the distance travelled). Renderer:
  `render/temporalDraw.ts` blends frames into float16 canvases with `'lighter'` + weight/255 (exact
  sums); the compositor draws a blurred layer once into a scratch canvas and accumulates moved copies.
  Frame sources: export = kept ImageBitmaps of the sequential decoder (it only moves forward), paused
  preview/seek path = one <video> per blended frame (`clipId~mixN`), live playback = the element's
  history ring of presented frames (`VideoPool.historyFrame`, element runs ½ frame ahead). Such frames
  are `render` segments in the fast export path. e2e: `tests/e2e/smoothmotion.e2e.cjs`.
- **Motion tracking** (`core/tracking/tracker.ts`, `attach.ts`; main `analysis/tracking.ts`): FFmpeg decodes
  grey frames (≤480 px, constant fps) and `RegionTracker` (NCC template matching, coarse-to-fine,
  velocity prediction, scale, anchored template update) runs forward and backward from the picked
  frame. Samples (source time, source-frame fractions, confidence) are stored in `clip.tracking`.
  A follower stores `trackingLink {sourceClipId, offset, followScale}` and its
  `visual.transform.x/y(/scaleX/Y)` keyframes are GENERATED (smoothed + simplified) by mapping
  samples through the tracked clip's resolved layer box. `editorStore.apply` regenerates them when
  the tracked clip changes (`syncTrackingAfterEdit`). Rendering only sees keyframes.
- **Follow-cam / player tracking** (`core/tracking/playerTracker.ts`, `core/ai/followCam.ts`; main
  `analysis/playerTracking.ts`; UI `features/motion/FollowCam{Dialog,Section}.tsx`, Player header
  "Follow player", AI tab): `TrackingRequest.mode = 'player'` (region may be a bare click, w/h 0;
  `forwardOnly` for "Fix from here"). Main builds a background plate (per-pixel median of 24 frames
  spread over the span), finds the clicked person as a foreground blob (`boxFromClick`, else a
  person-sized box), then `PlayerTracker` runs on RGB frames (≤480 px, ≤30 fps) forward and backward:
  colour likelihood of the player's upper/lower half vs their surroundings × foreground mask (dropped
  per frame when the plate stops matching = camera moved), searched within a physically reachable radius
  around a constant-velocity prediction, top candidates re-ranked by Bhattacharyya similarity, coasting
  while hidden (velocity reset on re-acquire). The result is stored as the clip's normal `clip.tracking`
  (so text can follow the player too) and `followCam {smoothing, zoom}`; `refreshFollowCam` turns it
  into Fill + scale + `visual.transform.x/y` keyframes: median de-glitch, hold through hidden stretches,
  zero-phase smoothing with point-reflection padding (no lag at the clip ends), then a hard clamp so the
  player's box never leaves the visible window. One undo step also switches the canvas (9:16 default
  for landscape projects; 4:5 preset added). e2e: `tests/e2e/followcam.e2e.cjs`.
- **Follow ball** (`core/tracking/ballTracker.ts`, `followBallPath`/`planFollowBall` in `core/ai/followCam.ts`;
  main `analysis/ballTracking.ts` in the `ball-worker` thread): `TrackingRequest.mode = 'ball'` analyses the
  whole range (no pick) on RGB frames ≤960 px at the source rate ≤60 fps. Detection = three-frame
  differencing (a pixel differs from BOTH neighbours in the same direction), blobs too big or inside a
  "big mover" (8 px block map of changed pixels, person-sized groups grown by a block) dropped. Linking =
  steady-velocity triplet seeds grown with a constant-velocity prediction (≤0.1 s misses), then DP over
  tracklets (overlaps cut, jumps cost (dist/5% width)^1.5) and ≤0.35 s gaps interpolated; elsewhere
  confidence 0. Stored as `clip.ballTrack` (TrackingData); `followCam.subject` `'ball'` or `'ball-player'`
  (also uses `clip.tracking`): the camera must keep the ball inside the window (hard clamp), aims 65/35
  between ball and player when both fit, frames the player (or holds) while the ball isn't seen, and uses
  0.6× the smoothing time constant of the player camera. e2e: `tests/e2e/followball.e2e.cjs`.
- **Beats** (`core/audio/beats.ts`, `core/beats/beatOps.ts`; main `analysis/audioAnalysis.ts`): spectral-flux
  onsets → autocorrelation tempo → DP beat tracking; stored on `MediaAsset.beats` (source µs,
  via `patchMedia`, no undo). `clipBeats` maps them through trim/speed/ramps/reverse; beats are snap
  points; `addBeatMarkers`, `cutToBeats`. Detection runs automatically for audio clips on the
  timeline (renderer `features/motion/autoBeats.ts`, pref `autoBeats`, once per file per session,
  files ≤ 20 min). `core/beats/snapCuts.ts` `snapCutsToBeats` moves each cut between touching clips
  of a track to the nearest reachable beat with rolling edits (trimClipStart/End), puts back the
  transitions the trims pruned, and rolls separated (`linkedClipId`) audio cut at the same place.
- **Multi-camera** (`core/multicam/multicam.ts`, `core/audio/sync.ts`): angles synced by cross-correlating
  1 kHz onset envelopes. `project.multicams[id] = {angles[{mediaId, offset}], audioAngle}`; the edit is
  ordinary muted video clips on a program track tagged `multicam {groupId, angle}`, plus one audio
  clip from the audio angle. `switchAngleAt` splits at the playhead and changes media + in-point.

- **Stabilization** (`core/stabilize/{motion,stabilize,stabilizeOps}.ts`; main `analysis/stabilize.ts` +
  worker thread `stabilizeWorker.ts` → `out/main/stabilize-worker.js`): FFmpeg decodes the clip's source
  span (±0.5 s) as grey frames ≤320 px at ≤60 fps; `MotionEstimator` measures frame-to-frame camera
  motion (textured blocks, 3-level SAD search, RANSAC similarity → shift/rotation/zoom, moving players
  ignored). Cached on disk (`<cache>/stabilize`, key = file version + span + fps) and stored on
  `clip.stabilization = {level, analysis}` (motion as base64 Float32, ~21 B/frame; split clips share it).
  `stabilizeAt` (memoised per analysis + level) smooths the camera path with a Gaussian (σ 0.25/0.8/2.5 s
  for Minimal crop/Recommended/Most stable, ends point-reflected about a fitted line), picks one zoom per
  clip (capped 8/15/30 %) so edges never show, and shrinks corrections of frames that would still
  exceed it. `resolve.ts` puts it on video layers as `layer.stabilize`; the compositor draws the picture
  `scale·R·(p + shift)` inside the clipped box. Live playback grabs the playing element's current frame as a VideoFrame
  (`VideoPool.snapshot`), draws that and uses its timestamp for the correction. Each decoded frame gets its own frame's correction (span snapped to
  the source frame grid; interpolated only when the source has more fps than analysed); smooth slow-mo
  blends shift each blended frame into line first (`MixImage.offset`). `planDirect` renders stabilized
  clips (not FFmpeg-cut).
- **Rolling-shutter correction** (`core/stabilize/rollingShutter.ts`, part of stabilization): the estimator
  also runs RANSAC over 3-point affine fields and splits the result into rigid motion (rotation from
  dy/dx, zoom from dx/dx) plus per-pair *shear* (bottom-minus-top row movement), stored as
  `analysis.shear` (base64 Float32 [shx, shy], cache v2; older analyses lack it). Shear = R × the
  band-limited derivative of the frame shifts, so `estimateReadout` regresses low-passed shear on a
  6th-order derivative of the shifts (robust, outliers dropped) → readout R (fraction of a frame; shown in
  ms). Confident ≈0 (e.g. iPhone footage the phone already straightened) counts as measured; too little
  shake → typical 10 ms. `clip.stabilization.rollingShutter` = 'auto' (default) | 'off' | ms. Velocity at
  each frame fuses the shifts (slow part) with summed shear / R (fast part, σ 1.5 frames), the path is
  Hermite-interpolated, and row y of frame i moves by P(i) − P(i + (y − ½)·R) (`rowWarp`, 9 knots on
  `layer.stabilize.rows`). The zoom also hides the moved top/bottom rows (`zoomNeeded` edges). The
  compositor draws the picture in 16 horizontal strips, each an affine shear piece (`drawRowWarped`).

## 5e. Content library: effects, filters, LUTs, transitions, stickers, sounds

Everything is bundled or generated locally; nothing is downloaded.

- **Look of a layer** (`core/effects/look.ts`): `layerLook(layer)` in compositor.ts builds a
  `Look` = optional 3D LUT (filter preset via `presetLut(id)`, or a user `.cube` by FilterRef id
  `user:<pack>/<file>.cube`) × intensity, then the enabled *pixel* effects with evaluated
  (keyframed) params packed into 4 floats, plus clip-local time `VisualLayer.time` for animated
  effects. Transition styles can append effects too (`TransitionStyle.effects`).
- **Twin kernels** (`core/effects/kernels.ts`): every pixel effect is written twice, GLSL and
  TS, side by side, with the same PCG hash, bilinear clamp-to-edge sampling and texel-centre
  convention. GPU: `features/preview/render/effectChain.ts` (ping-pong FBOs sharing the
  LayerProcessor context, RGBA16F when `EXT_color_buffer_float` renders, else RGBA8 —
  `__clPreview.debug().effectPrecision`; base pass writes straight alpha, last pass
  premultiplies; LUT is an RGB16F 3D texture). CPU: `applyLookCpu` in CpuProcessor (float32).
  **Adding an effect = catalog entry (`catalog.ts`) + both kernels**; the e2e test then checks
  GPU = CPU automatically.
- **Multi-pass effects** (`core/effects/passes.ts` + `blur.ts`): Blur, Glow, Zoom Blur and
  Directional Blur are lists of passes over pooled temp buffers of any size, each pass a
  GLSL/TS twin kernel (`PassKernel`); `MULTIPASS[type](P, w, h, t)` builds them. Primitives
  for reuse (e.g. motion blur from movement): `gaussianBlurPasses` (separable Gaussian on a
  downsampled pyramid, exact sigma, ≤25 taps/pass), `directionalBlurPasses` /
  `zoomBlurPasses` (up to three chained 8-tap comb passes = 512 taps), `bloomPasses`
  (soft-knee bright pass + 3 summed Gaussians through a 1 - e^-3x curve, may spill onto
  transparent pixels). All blur premultiplied colour. Looks containing them dither the final
  8-bit write with `hash3(x, y, 0)` on both paths (`lookDithers`). e2e: tests/e2e/blur.e2e.cjs.
- **Transform effects** (shake, zoom pulse) and **loop animations** (`core/effects/animations.ts`)
  are motion, applied in the resolver (`animationAt`) like in/out animations.
- **Transitions**: `core/effects/transitions.ts` maps the 30 style types to `TransitionStyle`
  (offset, scale, rotation, blur, rect reveal, `shape` reveal circle/clock/diagonal/blinds,
  tint, effects); the compositor clips shapes with `shapeRevealPath`.
- **Transitions on the timeline** (`core/timeline/transitions.ts`): `removeTransition`,
  `updateTransition` (type/duration, clamped by `maxTransitionDuration` = the shorter clip),
  `applyTransitionToAll(p, trackId, …)`, `nearestCut`. `Selection.transitionId` (optional,
  exclusive with `clipIds`; `selectTransition`, pruned like clips). UI: `TransitionBadges.tsx`
  (badge per transition in its lane: click selects, edge drag = duration with a mergeKey,
  context menu), `features/timeline/transitionActions.ts` (remove / apply to all, used by the
  Delete command and the `applyTransitionToAll` command), `features/effects/TransitionProperties.tsx`.
- **Library drag and drop** (`features/effects/assetDrag.ts`, `core/timeline/assetDrop.ts`):
  cards set an `ASSET_DRAG_TYPE` payload (`AssetRef`: transition, effect, filter, sticker,
  sticker file, text, text template) and keep it in `activeAssetDrag()` for dragover (drag data
  is unreadable there). `TimelinePanel` maps the pointer to a time + track, `assetDropTarget`
  picks a cut (transition), the clip under the pointer (effect/filter) or a spot (sticker/text:
  `stickerTrackForDrop` / `textTrackForDrop` prefer the dropped-on track), shows a highlight, and
  `dropAsset` applies it as one undo step.
- **Shader transitions** (15: film burn, light leak/flash, ink, burn away, luma fade, wind,
  liquid, ripple, swirl, morph, zoom punch, chromatic split, block glitch, mosaic) blend BOTH
  clips per pixel. `core/effects/shaderTransitions.ts` holds each kernel twice (GLSL body of
  `vec4 tr(vec2 uv)` + the same math in TS, premultiplied colours, `A()`/`B()` samplers,
  `PR` progress, shared value noise/fbm on the PCG hash). Their `TransitionStyle` has
  `shader: true` and full opacity; `renderFrame` pairs the outgoing/incoming layers (same
  type + progress), draws each into a canvas-sized buffer and blends them with
  `render/transitionBlender.ts` (WebGL2, or the TS kernels when the layer pass is on the CPU),
  then draws the result in the incoming layer's place. A lone side falls back to a crossfade.
  New shader transition = TransitionType + catalog entry + kernel (GLSL AND TS); the effects
  e2e checks GPU = CPU and that each blend ran on both paths.
- **User LUTs** load through `features/effects/lutStore.ts` (`library:readLut`);
  `FrameRenderer.prepare` awaits `ensureLuts(project)` so exact/export renders never miss one.
- **Stickers** (`core/library/stickers.ts`): original SVGs, rasterized to 512 px PNG in the
  renderer once, stored via `library:storeSticker` in `<cache>/library-stickers`, then imported
  as normal image media on a free overlay track with the sticker's default loop. The tennis
  pack is drawn there too. Emoji stickers (`emoji-<codepoints>` ids, list in
  `core/library/emoji.json`) are Noto Color Emoji SVGs in `renderer/src/assets/emoji`, loaded
  lazily as raw text for the same rasterize → storeSticker path (built by
  `scripts/stickers/build_emoji.py`).
- **Bundled fonts** (`features/text/bundledFonts.ts`): WOFF2 files in
  `renderer/src/assets/fonts` (manifest + LICENSES.txt, built by `scripts/fonts/build_fonts.py`)
  registered as `FontFace`s in every renderer window at startup (`main.tsx`). The export worker
  awaits `loadBundledFonts()` before drawing; the preview redraws when they finish loading. The
  font picker lists them first, grouped by style, then the installed fonts.
- **Sound effects** (`resources/sfx`, `main/library/sfx.ts`): bundled catalog + Opus files
  (12 sounds supplied by Steven, Dec 2026). New sounds: hand-over format in `resources/sfx/README.md`,
  added with `scripts/sfx/add_sounds.py` (merges into catalog.json, rewrites LICENSES.md).
- **Music loops** (`core/audio/synth.ts`): deterministic synthesis (seeded), loudness-normalized,
  written as 44.1 kHz stereo WAV to `<cache>/library-sounds` by `library:soundPath`, then
  imported as normal audio media. Bump `BUILTIN_VERSION` in `main/library/library.ts` when a
  sound or sticker changes so caches regenerate.
- **User packs**: `library:importPack` copies chosen files/folders into
  `~/Movies/CreatorLand/Library/{Stickers,Sounds,LUTs}/<pack>/` (projects keep working if the
  originals move); `.cube` files are validated on import.
- E2E: `tests/e2e/effects.e2e.cjs`.
- **Color tools** (`core/effects/colorGrade.ts`, UI `features/color/ColorSection.tsx`):
  `VisualProps.color` = HSL per hue (8 hues, tent-weighted between hue centres, faded out
  below 0.1 chroma), tone curves (master then R/G/B, monotone cubic, baked into a 256-entry
  RGBA32F table) and lift/gamma/gain wheels (puck x/y in the unit disk + luma). Runs in the
  base LayerProcessor pass after the basic adjustments and before vignette; the GLSL
  (`GRADE_GLSL`) and TS (`applyGradePixel`) are twins fed by the same `gradeUniforms()`.
  HSL and wheel values are keyframable (`visual.color.…`), curves are not. New clips get a
  neutral grade; clips from older projects have none (resolver treats it as neutral,
  `keyframeOps.requirePath` and the UI create it on first edit). A graded video is never the
  plain GPU-export base (`plainBaseProblem`). E2E: `tests/e2e/color.e2e.cjs`.
- **Adjustment layers** (`AdjustmentClip`, type `'adjustment'`, `core/timeline/adjustment.ts`):
  a visual clip that draws nothing itself. The resolver emits it as a full-canvas layer (stretch
  fit) at its track's z position, with keyframed opacity, adjustments, mask, filter, effects and
  effect motion like any layer. In `renderFrame`, `drawAdjustmentLayer` re-processes the canvas
  drawn so far (everything below) through the same PixelProcessor (GPU or CPU) and draws it
  back at the layer's opacity; a mask leaves the rest untouched; shake / zoom pulse move the
  processed copy. New ones go on a `Track.adjustment` track inserted just above the top-most
  footage track (titles above stay ungraded unless the track is dragged up). They take no
  transitions, are not canvas hit/snap targets, and `planDirect` renders their frames in the
  app (`'adjustment layer'`). E2E: `tests/e2e/adjustment.e2e.cjs`.
- **Blur region** (`core/timeline/blurRegion.ts`): an adjustment clip flagged `blurRegion: { style }`
  with one Blur (`gaussian-blur`) or Pixelate effect, limited by its mask (canvas fractions, since an
  adjustment layer's box is the canvas). Timeline "Blur region" button: covers the selected clips,
  else the whole video, then the preview enters draw mode (`features/mask/BlurRegionOverlay.tsx`:
  drag to draw, drag inside to move, 8 handles; writes mask center/size through `setAnimatable`).
  Following a motion track writes mask keys: `TrackingLink.target = 'mask'` for adjustment clips
  (`core/tracking/attach.ts`). E2E: `tests/e2e/blurregion.e2e.cjs`.
- **Mask order**: when a layer has a filter/effects, its mask is applied AFTER them (GPU: the effect
  chain defers its final write and LayerProcessor runs a mask-only pass; CPU: coverage is multiplied
  into alpha after `applyLookCpu`). Masking first let blur/pixelate pull in transparent pixels and
  fade the masked area back to the picture underneath.

### 5e.1 Colour tools (batch 1F)
- **Adjust pixel maths** lives in `core/effects/adjust.ts` (`adjustPixel`): the CPU twin of the
  "Colour adjustments" block of the LayerProcessor shader, used by the CPU fallback and by the
  solvers below. Vibrance / whites / blacks are optional `ColorAdjustments` fields (filled with 0 by
  `fillOptionalDefaults`).
- **Auto adjust / Colour match** (`core/effects/colorAnalysis.ts`, `features/color/colorTools.ts`):
  the clip is rendered ALONE through `createExportRenderer` (same decode + pixel pass as preview and
  export) at 192 px wide, with its colour steps neutral ('source') or applied ('look', for a match
  reference). Nelder–Mead solves ordinary Adjust values against the real CPU model (adjustments, then
  the clip's grade / LUT / filter via `postModel`): Auto targets mean luma 0.45, 0.5/99.5 %
  percentiles toward 0.03/0.97 and equal channel means of near-neutral pixels; Match targets the
  reference's Lab mean/std. Results are written in one undo step; the strength slider re-writes with
  the same mergeKey.
- **My presets** (`core/effects/colorPresets.ts`, `main/color/presetStore.ts`, IPC `colorPresets:*`):
  `userData/color-presets.json`, validated on read and write; apply replaces adjustments, grade,
  LUT and filter (and their keyframes) in one step.
- **LUT slot** `VisualProps.lut` (`FilterRef`, `user:<pack>/<file>.cube|.3dl`): resolved as
  `VisualLayer.lut`, carried in `Look.preLut` and applied before the filter LUT on both paths
  (`lookLuts`). The effect chain keeps a small texture cache per LUT. `.3dl` and 1D `.cube` are parsed
  by `core/effects/lut.ts` (`parseLutFile`); 1D tables are expanded to 33³.

### 5e.2 Effects and colour batch 2E
- **Effect / filter segments** are ordinary adjustment clips (`core/timeline/adjustment.ts`
  `addEffectSegment`). `AdjustmentClip.applyTo: 'below' | 'main'`: `resolve.ts` moves a 'main'
  segment's layer to just above the main (bottom-most non-adjustment video) track.
- **Look stages**: `Look.pre` (multipass steps that must run before the LUTs, e.g. Clarity's local
  contrast) → Adjust (with `brilliance`) → LUTs → effects. `VisualProps.lookOrder = 'filter-first'`
  sets `Look.lutsFirst`: the LUTs move into the base pass ahead of Adjust (GPU: `u_bl0/u_bl1` 3D
  samplers; CPU: `baseLuts`). `adjustMix` scales every Adjust value in the resolver.
- **White balance** (`core/effects/whiteBalance.ts`) solves Temperature/Tint in closed form from the
  colour the eyedropper (`KeyPicker` mode 'wb') sampled.
- **Frame / light / particle effects** are single-pass kernels in `kernels.ts`; particles hash a
  3×3 cell neighbourhood from (cell, time), so every frame is a pure function of t (preview = export).
- **3D and shape transitions** reuse the shader-transition header helpers `planeHit` (ray / rotated
  plane, perspective CAM) and `shapeReveal`; gaps are opaque black.
- **Scopes / compare** (`core/effects/scopes.ts`, `features/preview/ScopesPanel.tsx`,
  `core/composition/compare.ts`): scopes read the live player canvas at 256 px every 100 ms; compare
  draws a second live frame of `withoutColour(project)` into an offscreen canvas and blits the left
  part. Neither touches the project or history.
- **Transition hover** sets a hover preview with a `loop` window; `hoverLoopTime` overrides the
  render time while paused.
- **Split-screen layouts** (`core/timeline/layouts.ts`) crop each clip to its panel's aspect and
  scale it with `fittedSize`, one clip per video track, all starting together.

## 5f. Edit templates (`core/templates/editTemplates.ts`, `core/timeline/replaceMedia.ts`, `main/templates`, `features/templates`)

- An `EditTemplate` is a **mini Project** (`template.project`: only the saved tracks top-first, clips shifted to
  start at 0, their media, transitions between saved clips, markers in range) plus `slots` (placeholder clip ids)
  and a `kind` (`intro | outro | edit | overlay`, which only picks the default placement). Because it is a Project,
  `migrateProject` + `validateProject` validate it on load (`parseEditTemplate`); media paths must be absolute.
- `createEditTemplate(p, selection, { name, kind, slots })`: selection + group members (everything when empty).
  Default slots = video/photo clips (`defaultSlotIds`); music etc. stays. A placeholder video's separated audio is
  dropped (sample plays its own sound); kept video brings its separated audio. Footage-specific data (tracking,
  follow-cam, stabilization, multicam) is cleared on placeholders.
- `applyEditTemplate(p, tpl, { at, ripple, fills })`: ripple = shift everything at/after `at` on unlocked tracks
  by the template length (`at` snaps to a main-track clip edge, like ripple insert). Template visual rows are placed
  bottom-up on free compatible tracks (subtitle/voiceover flags must match) keeping their order, new tracks created
  where needed; without ripple the search starts above the top-most track busy in that range (overlay). Media is
  reused by path, else added; ids, groups, links, tracking links are remapped. Each filled slot goes through
  `replaceClipMedia`; sample media replaced everywhere is not added. One `apply` = one undo step.
- `replaceClipMedia(p, clipId, mediaId)` keeps id/start/duration/visual/keyframes/audio props (so transitions and
  groups survive), sourceIn = 0, converts video↔image as needed, clears footage-specific data and removes the old
  separated audio. Video shorter than `duration × speed` shortens the clip (`trimClipEnd`) and returns a warning.
- Storage (main): one `<id>.cltemplate` JSON per template in `~/Movies/CreatorLand/Templates/Edit Templates`
  (`EditTemplateStore`; id = file name, so copied files work). Listing registers each template's media paths with
  pathPolicy (the user saved them from their own projects) and flags missing ones. IPC: `api.editTemplates`.
- UI: library tab **Templates** (`TemplatesTab`: save section with placeholder ticks, template cards),
  `ApplyTemplateDialog` (slot rows: pick from library, drag from Media/Finder, "Add clips…" fills empty slots in
  order; placement select), `ReplaceClipDialog` (clip context menu "Replace clip…"). e2e `tests/e2e/templates.e2e.cjs`.

## 5g. Export formats & project tools (stream 2f)
- GIF / alpha / cover: `shared/export.ts` (`gif` format, `alpha`, `supportsAlpha`, `supportsCover`), `main/export/ffmpegArgs.ts`
  (palettegen/paletteuse; ProRes 4444 `yuva444p10le`; VP9 `yuva420p` + `alpha_mode=1`; PNG `rgba`; MP4 `attached_pic`,
  MOV/WebM get a `-cover.jpg` sidecar). Alpha/GIF/stills always take the frame path; the export canvas is created with
  `alpha` only for alpha exports. Canvas background `{ type: 'transparent' }` = checkerboard in the preview, black in
  opaque exports, alpha in alpha exports.
- Cover: `Project.cover` (`core/cover/cover.ts`), drawn by `features/cover/renderCover.ts` with the export renderer, stored by
  main as `State/Covers/<id>.jpg` (only covers main wrote are accepted as `coverImagePath`).
- Versions: `main/persistence/versions.ts` (`State/Versions/<projectId>/<ms>.json.gz`, recorded on save/autosave, at most one
  per interval, identical content skipped); restore = new identity, unsaved copy.
- Projects folder: `main/persistence/locations.ts` (`State/locations.json`). Notifications + Dock progress: `main/export/notify.ts`.
- Renderer: `match first clip` post-pass in `editorStore.apply`; source In/Out on `MediaAsset.sourceRange` (`core/media/sourceRange.ts`);
  folder import `core/media/folderImport.ts` + `api.projectTools.openMediaFolder/expandFolders`; adaptive preview
  `features/preview/adaptiveQuality.ts`. IPC namespace `api.projectTools` (`shared/projectTools.ts`). e2e `tests/e2e/2f-export.e2e.cjs`.

## 5i. Batch 3E: recording, crossfades, export extras

- **Audio crossfades on audio tracks** (`core/audio/crossfade.ts`): a `cross-dissolve` transition between two
  touching audio clips on an audio track; `resolveAudio` already turns transitions into equal-power ramps with
  source handles (§5.3), so preview and export match. `setTransition` still refuses audio (picture styles);
  TransitionProperties shows "Audio crossfade" without a style picker.
- **Sync audio to video** (`core/audio/syncClips.ts`, `features/audio/audioClipActions.ts`): `analysis:syncAngles`
  offsets, then the audio clip is moved (head trimmed if before 0, other audio track if busy). `findOffset` masks
  correlation lags outside the overlap (the FFT correlation is circular; similar lengths aliased).
- **Ducking**: `settings.ducking.attack/release` in the Mixer, `audio.duckDb` per clip (`clipDuckEnvelope`).
- **Recording** (`main/media/capture.ts`, `features/library/RecordVideoDialog.tsx`, `recordState.ts`): any mix of
  screen (getDisplayMedia, source picked from `record:sources`), camera, microphone and computer sound
  (`audio: 'loopback'`, macOS 14.2+ needs `NSAudioCaptureUsageDescription`). `planTakes` decides the files: one
  MediaRecorder each, started and stopped together; the mic goes with the camera, else the screen, else its own WAV.
  macOS sends screen frames only when something changes, so `steadyTrack` repeats the last one (else the file would
  start at the first change). Chunks stream to main (`record:begin/chunk/finish`) → FFmpeg MP4 (VideoToolbox when available, CFR 30, last frame
  held to the recorded duration because still screens send no frames; the raw file is kept if this fails) in
  Recordings → import → `placeTakes` (camera in the corner above the screen, grouped, one undo step).
  `main/media/recordSession.ts` hides the window and offers Stop from the menu bar and ⌥⌘R: macOS 15.4+ ignores
  `setContentProtection`, so there is no floating control bar.
  Voice-over: `recordPlan`/`takePlacement`
  (auto-stop at project end, punch-in over In–Out with pre-roll).
- **Export**: `av1` codec (`AV1_ENCODERS`, offered via `videoCodecsFor` only if the build has one); chapters
  (`ExportSettings.chapters`, main writes an ffmetadata file into the export cache, `-map_chapters`) and `title`;
  `companionAudio` (manager queues a second audio job next to the video); `export:startBatch` (one job per range,
  `<name> - <label>.<ext>`); `estimateSizeBytes` (bits-per-pixel table). `app:copyText` for the chapter list.
- **Intra proxies** (PF-017): proxy jobs with `intra` (`-g 1 -bf 0`, `<key>-intra.mp4`); pref `proxyIntra`,
  always for multicam angles.

## 6. IPC contract (`src/shared/ipc.ts`)

Current channels include `audio:pcmInfo`, `audio:pcmRead`, `app:getInfo`, `app:nativeEdit`, `app:setDocumentEdited`,
`dialog:openMedia`, `media:register`, `media:probe`, the main→renderer `menu:command`, and for
text & graphics (`src/main/text`): `text:listFonts` (installed families, scanned from the font
folders and cached), `textTemplates:list|save|delete` (user templates in
`<userData>/text-templates.json`, validated with `parseTemplate`), `subtitles:open|save` (.srt via
native dialogs; decoded as UTF-8/UTF-16/Windows-1252).
To add one: (1) add the channel and the method on `CreatorLandApi`, (2) implement and validate
in `src/main/ipc/` (or the module's own file, registered from `register.ts`), (3) expose in
`src/preload/index.ts`. Long jobs (proxies, export) should report progress with
main→renderer events and support cancellation by job id.

Planned additions per work stream (names are suggestions; keep them in this file):

- Persistence (implemented, `src/main/ipc/project.ts`, logic in `src/main/persistence/{projectFiles,autosave}.ts`,
  renderer flow in `src/renderer/src/state/session.ts`):
  - A project is one JSON file `<Name>.cland` in `~/Movies/CreatorLand/Projects` (env `CREATORLAND_HOME`
    overrides the root); templates are `.cland` files in `~/Movies/CreatorLand/Templates`.
  - Saves are atomic (temp + rename, verified) and keep `<file>.bak`; a damaged file opens from the .bak.
    Each media asset gets `relativePath` (relative to the project file) on save, so moved/packaged
    projects find media again. On open: `migrateProject` → `validateProject` → resolve media
    (relative path, else `missing: true`) → drop vanished proxy/converted paths → register paths.
  - Channels: `project:list|listTemplates|folders|open|save|saveAs|rename|duplicate|delete(→Trash)|reveal|
    saveTemplate|fromTemplate|package|autosave|clearAutosave|recoverable|recover`, `app:forceClose`,
    main→renderer `project:packageProgress`.
  - Auto-save (default on, toggle on the Home screen): the file is saved every 30 s while dirty and
    before leaving the editor/closing. Crash recovery: a snapshot goes to `<userData>/Autosave/<id>.json`
    every 5 s while dirty and is deleted on every save; leftovers at startup are offered on Home.
  - The app opens on the **Home dashboard** (`useSession().view`). E2E tests must click
    `[data-testid="home-new-project"]` first. Editor commands are ignored while Home is showing.
- Media (implemented, `src/main/ipc/media.ts`, generators in `src/main/media/{derived,jobs,relink}.ts`):
  - `media:poster(path, {height?})` → clmedia:// URL of a library cover (video frame at min(1s,10%) as JPG,
    images as PNG so transparency survives).
  - `media:thumbnails(path, {intervalSec, height})` → `{ intervalSec, urls }`; `urls[i]` = frame at source
    time `i × intervalSec`. Capped at 600 frames, so **use the returned intervalSec**.
  - `media:waveform(path)` → `{ peaksPerSecond: 100, peaks }`, peaks 0..1 (max abs per bucket, mono mix).
    The timeline consumes both only through `features/timeline/clipVisuals.ts`.
  - `media:startJob('proxy'|'convert', path)` / `media:cancelJob(id)` + main→renderer `media:job` events
    `{ id, kind, path, outputPath, state, progress, error? }`. One job runs at a time.
    Proxy = H.264 ≤540p, GOP 15 (fast seeking). Convert = full quality for codecs Chromium can't decode
    (`shared/mediaSupport.ts`): video → H.264 (or stream copy + AAC when only the audio is unsupported),
    audio → FLAC. HEIC/HEIF → PNG happens inline during `media:probe` (`sips` on macOS) and the probe
    returns `convertedPath`; other formats return `conversionNote` and the library queues a convert job.
  - `media:checkFiles([{path,fileSize}])` → `'ok'|'missing'|'changed'` (registers found files),
    `media:relinkFile(name)` (file dialog), `media:relinkSearch([{id,name,fileSize}])` (folder dialog +
    recursive search by name, size match preferred), `media:reveal(path)`.
  - All generated files live in the cache dir (`services/appPaths.ts`: `cacheDir()`, `cacheSubdir(name)`;
    env `CREATORLAND_CACHE` overrides for tests), keyed by `cacheKey(path, size, mtime)`
    (`media/cache.ts`), written atomically. `pathPolicy.allowGeneratedRoot(cacheDir())` lets clmedia://
    serve anything under the cache dir, so other modules (e.g. PCM for preview audio) just write there.
  - **Which file to decode**: never read `asset.path` directly; use `core/model/mediaPaths.ts`
    `previewSourcePath(asset, {useProxies})` (proxy → converted → original) and `exportSourcePath(asset)`.
- Export (implemented, `src/main/ipc/export.ts`, types in `src/shared/export.ts`):
  `export:capabilities`, `export:chooseOutput(name, format)` (save dialog; only paths chosen here
  are writable), `export:start(project, settings)` → queued `ExportJob`, `export:cancel(id)`,
  `export:list` → `{ jobs, history }`, `export:clearHistory`, `export:reveal|open(path)` (history
  files only), main→renderer `export:update` (job with progress, etaSec, renderFps, framesDone).
  Worker-only: `export:workerInit|workerAudio|workerBegin|workerFrame|workerFinish|workerFail`.
- Analysis (`src/main/analysis/ipc.ts`): `analysis:beats(path)` → `BeatAnalysis` (cached JSON in
  `<cache>/analysis`), `analysis:syncAngles(paths)` → offsets vs the first file,
  `tracking:frame(path, sec)` → JPEG data URL, `tracking:start(path, req)` / `tracking:cancel(id)` +
  main→renderer `tracking:progress` events (`state` running/done/error/cancelled; all samples on done).
- Audio (implemented, `src/main/ipc/audio.ts`): `audio:pcmInfo|pcmRead` (optional processing
  `{ denoise }`), `audio:analyze` (EBU R128 loudness + true peak), `audio:saveRecording`
  (MediaRecorder blob → WAV in Recordings, registered), `audio:micAccess`. See §5.3.

## 7. UI shell conventions

- Layout grid in `app/App.tsx`; sizes in `state/ui.ts` (persisted to localStorage).
  `ui/Resizer.tsx` for draggable/keyboard-resizable splits.
- `ui/IconButton` (tooltip via `data-tooltip`, shown by `ui/Tooltip.tsx`), `ui/ContextMenu`
  (`openContextMenu(e, items)`), `toast(message, kind)` for user feedback, `ui/NumberField`
  (drag-to-scrub label; passes a gesture key to use as `mergeKey`).
- Theme tokens in `styles/global.css`; component styles in `styles/app.css`.
- Timeline UI: `features/timeline/` — `TimelinePanel` (gestures, virtualization), `ClipView`
  (memoized clip + visuals), `TrackHeader`, `geometry.ts` (px↔time, ticks, zoom limits),
  `clipVisuals.ts` (the only consumer of `media.thumbnails` / `media.waveform`; in-memory cache,
  degrades to plain clips when unavailable). Only clips within one viewport of the visible window
  are rendered; never render all clips or all ruler ticks.
- Shortcuts: `platform/shortcuts.ts` (data-driven, customizable, ignored while typing). The live map
  is `getShortcuts()/setShortcuts()`; `MENU_RESERVED` combos belong to the native menu and can't be
  rebound. Editor: `features/settings/ShortcutsDialog.tsx` (`ShortcutsEditor`, the Shortcuts page of Settings; ⌘/ opens it directly).
  On macOS the native menu owns Cmd+Z/C/V/X/D/B/A/S/E/I and forwards `menu:command`; when a text
  field has focus those go to the field instead (`app:nativeEdit`).

### 7.1 Settings, preferences and the app cache (`features/settings`, `main/media/cacheAdmin.ts`)

- `features/settings/SettingsDialog.tsx` (⌘, / toolbar gear / `menu:command settings`) has pages
  General, Editing, Playback & proxies, Export, Shortcuts, Storage & cache, AI models. Open it with
  `openSettings(page)` or the `SETTINGS_DIALOG_EVENT` / `SHORTCUTS_DIALOG_EVENT` window events.
- Preferences: `features/settings/appPrefs.ts` (zustand store, localStorage `creatorland.prefs.v1`,
  validated by `prefsModel.ts` `sanitizePrefs`). Prefs that had a home before keep it and Settings edits
  them in place: auto-save on/off (`state/session.ts`), freeze length (`timeline/freezePref.ts`),
  preview quality (`preview/previewSettings.ts`), proxies on/off (`state/ui.ts`). Where each new pref
  takes effect: photo length → `core/model/factories.ts` `setDefaultImageDuration`; auto-save interval →
  `session.ts` (`autosaveFileMs`); transition length → Transitions tab initial value; snapping/ripple
  defaults → editor store at startup (`applyPrefsAtStartup`); automatic proxies → `importMedia.ts`
  (`autoProxyReason`); default export preset → `ExportDialog`.
- Export presets: `shared/exportPresets.ts` (pure: built-ins, `applyExportPreset`, user preset
  validation); user presets in `features/export/presetStore.ts` (localStorage `creatorland.exportPresets.v1`).
- Cache: `main/media/cacheAdmin.ts` lists categories (thumbnails+posters, waveforms, decoded audio,
  analysis, proxies, converted media, export scratch) as subfolders of `cacheDir()`; IPC `cache:stats` /
  `cache:clear` (refuses a category while a media job / export writes there). Built-in library
  sounds/stickers in the cache are never cleared (projects reference them). After clearing, the
  renderer (`features/settings/cacheActions.ts`) drops its in-memory thumbnail/waveform/poster caches
  (`invalidateAllClipVisuals`, `invalidatePosters`) and re-queues proxies/conversions the project uses.
- Animated GIF/WebP: `MediaAsset.animation = { frames, duration }` (measured on import with WebCodecs
  `ImageDecoder`, `preview/render/animatedImage.ts`); the resolver sets `VisualLayer.imageTime` (clip
  time modulo the loop) and `FrameRenderer` draws the matching decoded frame, so preview, frame-by-frame
  export and direct-export overlays (the overlay key includes `imageTime`) all animate.
- Legacy containers (AVI, MPEG-PS/TS, MTS/M2TS, 3GP, MXF, FLV, WMV, VOB, OGV): accepted by
  `shared/mediaFormats.ts`; `shared/mediaSupport.ts` `conversionReason` sends them through the convert
  job (video copied into MP4 when H.264/HEVC/AV1/VP9, else H.264 with yadif deinterlace of interlaced frames).

## 8. Testing

- Unit tests (`npm test`, Vitest, Node): `tests/core` (model, ops, store, resolver),
  `tests/main` (probe against real bundled FFmpeg, range parsing), `tests/renderer` (shortcuts,
  timeline geometry, waveform envelope).
- E2E (`npm run build && npm run test:e2e`): `tests/e2e/*.e2e.cjs` launch the real Electron app
  with Playwright, generate media with FFmpeg, and drive the UI (smoke, library, projects, timeline;
  timeline includes a 3,000-clip performance run).
  Launch with `env: { CREATORLAND_CACHE, CREATORLAND_HOME }` pointing at a temp dir so tests never
  touch the real ~/Movies or caches.
- Every new operation should keep `validateProject` clean and have a test. Only mark a
  checklist item done once it has a test or a recorded manual check.
- Packaged build: `npm run dist:mac && npm run test:packaged` launches the real `.app` and checks the
  bundled FFmpeg/ffprobe run from `app.asar.unpacked`. Things only a Mac can verify are listed in
  `docs/MAC-TEST.md` (manual script). CI: `.github/workflows/ci.yml` (Linux, every PR) and
  `mac-build.yml` (Apple Silicon DMG, on packaging changes / tags / by hand).

## 9. macOS packaging (`electron-builder.yml`, `scripts/after-pack.cjs`, `src/main/openFiles.ts`)

- arm64 DMG, ad-hoc signed (`mac.identity: '-'`): Apple Silicon won't run unsigned code and we have
  no Developer ID, so first launch needs System Settings → Privacy & Security → Open Anyway (README). No hardened runtime, so
  no entitlements are needed for the mic (only `NSMicrophoneUsageDescription`).
- FFmpeg comes from `ffmpeg-static`, ffprobe from `@ffprobe-installer/ffprobe` (platform packages,
  installed for the build machine). `after-pack.cjs` refuses to finish a Mac build whose binaries
  aren't arm64 Mach-O. `binaryPaths()` rewrites `app.asar` → `app.asar.unpacked`.
- `.cland` is a document type (`fileAssociations`) with an exported UTI `com.creatorland.project`.
  macOS delivers Finder/Dock opens via `open-file`, often before the window exists, so
  `openFiles.ts` queues them (and argv paths), adds them to the project-path allowlist, and the
  renderer pulls them with `app.takeOpenFiles()` on start and on `app:openFilesPending`.

## 5h. User library: favourites, recents, presets, brand kit (stream 2B)

- **Store**: `core/library/userLibrary.ts` (pure model + sanitizers) saved as `<userData>/user-library.json` by
  `main/library/userLibraryStore.ts` (atomic tmp+rename). IPC `userLibrary:get/set/pickLogos`
  (`main/library/userLibraryIpc.ts`; logo paths are registered with the media allow-list on read).
  Renderer store `state/userLibrary.ts` (`useUserLibrary`, debounced writes, `markUsed`, `toggleFavoriteItem`).
  Holds favourites + recents per library kind, user presets (`effects`, `animation`, `audio`; captured/applied
  with the attribute groups of `core/timeline/attributes.ts`), brand colours/fonts/logos, recent colours and the
  default text style. Never part of the project file.
- **Group reset** `core/timeline/groupDefaults.ts` (`resetGroup` through `editorStore.apply`).
- **Properties tabs**: `features/properties/propTabModel.ts` maps each section to a tab per clip kind; default
  tab "All" shows every section (so existing selectors keep working); choice kept in localStorage.
- **Panels**: `state/ui.ts` layout gains `hideLibrary/hideProperties/hideTimeline` (+ `resetLayout`).
- **Safe zones** `core/composition/safeZones.ts`, drawn by `CanvasOverlay`; **timecode entry** `ui/TimecodeField.tsx`
  using `parseTimecode` (`core/model/time.ts`); **hover preview** (`hoverPreview.ts`) gains a looping window
  used by animation cards and text templates.

### Batch 3C: compositing, photo tools (later items)
- **Tracking rotation (KF-020)**: `RegionTracker` (core/tracking/tracker.ts) estimates in-plane angle by sampling the frame
  patch at trial angles (template kept in the target's own orientation; re-matches position in the target frame once
  turned). `TrackSample.rot` (deg); `TrackingLink.followRotation/refRotation/baseRotation` write rotation keys and turn the offset.
- **Canvas background pattern / photo (VE-024)**: `CanvasBackground` += `pattern` / `image`; `paintPattern`
  (core/composition/canvasBackground.ts) and a cover-fit photo drawn by `renderFrame`; `FrameRenderer.prepare` loads the
  photo; background photos count as used media; direct export renders those frames in-app.
- **Deflicker (VE-030)**: `VideoClip.deflicker` adds `deflicker` to the derived-video spec (FFmpeg `deflicker`, before denoise).
- **EXIF orientation (PH-026)**: core/media/exif.ts parses the tag; probe sets `rotation`/`orientation` for stills; posters
  and AI frame reads turn stills with explicit transpose filters (`-noautorotate`).
- **Image sequences / Live Photos (PH-023)**: core/media/imageSequence.ts detects numbered runs; import asks, then
  main/media/imageSequence.ts encodes one video (WebM VP9 alpha when the stills have alpha) under Generated/Sequences.
  `MediaAsset.livePhotoMotion` = sibling .MOV; "Play the movie" replaces the photo clip's media (replaceClipMedia).
- **Slideshow (PH-022)**: core/timeline/slideshow.ts + `slideshow` command / SlideshowDialog.
- **Photo frames (PH-018)**: `VisualProps.photoFrame` drawn behind the picture in the layer transform (core/composition/photoFrame.ts).
## 5i. Render cache (stream 3f: PF-006, KB-047, EX-029, PF-018)

- **Keys** (`core/render/renderCache.ts`): the timeline is cut into 2 s segments on the export frame
  grid (`cacheFrameTime` = shared/export `frameOffsetUs`). A segment's key is SHA-256 (128 bits) of
  `segmentKeyInput`: every frame's resolved layers (ids dropped), a table of the clips (minus id, name,
  group, sound) and media files (path, size, mtime, conversion) they use, canvas / render size, fps,
  purpose and app build. Content-addressed: an edit changes the key, undo finds the old file again;
  nothing is invalidated explicitly. `segmentDeps` (project fields that can affect pictures + clips
  within 5 s and their media, by reference) lets the editor skip re-resolving untouched segments.
  `frameCost` ≥ `HEAVY_COST` marks a segment heavy (effects, motion blur, frame blending, masks, ...).
- **Editor** (`features/renderCache/renderCacheStore.ts`): re-keys changed segments after each edit
  in 10 ms idle slices, asks main which keys have files, publishes segment states for `RenderBar`
  (strip under the ruler: rendered / heavy-not-rendered hatched / rendering). `previewRenderCache.at`
  returns a file only for the exact project object the keys were made for, so edits fall back to live
  compositing at once. `FrameRenderer.drawLive` plays the segment's file through the `<video>` pool
  (pre-rolls the next cached segment, or the live clips after the cached stretch); paused it waits for
  the exact frame (`VideoPool.settledAt`) and draws live meanwhile.
- **Rendering** (`main/render/renderCache.ts`, `features/renderCache/renderCacheWorker.ts`): one job at
  a time in a hidden window (`#render-cache=<id>`) drawing with `createExportRenderer`; main pipes RGBA
  to FFmpeg (`main/render/args.ts`: BT.709, H.264 CRF 14, GOP fps/2, no B-frames) into
  `<cache>/render/preview/<key>.mp4`. Commands: `renderPreview` (⌥⌘R: In/Out range, else selected
  clips, else every heavy section), `cancelRender`; clip menu "Render preview of selection" /
  "Pre-process" (compound, KB-047); ruler menu. Settings › Storage category `render`.
- **Export reuse** (EX-029): the direct export's app-rendered windows (`renderWindows`) are keyed the
  same way (purpose `export`, output size, app + FFmpeg build, GPU/CPU processor, decode path);
  `export:workerRenderReuse` hands back a stored FFV1 window (`<cache>/render/export/<key>.mkv`, hard
  link of the job's own file) instead of rendering it again, so the result is bit-identical.
  Frame-by-frame exports (effects, compounds, ...; CPU path) key every heavy 2 s segment the same way
  (purpose `export`, version + `|rgba`); `export:workerFrameSegment` either streams a stored segment's
  lossless RGBA (FFV1 BGRA, `main/render/args.ts storedFramesArgs`) straight into the encoder or tees
  the frames the worker sends into a new one. Identical input bytes → bit-identical output. Not used
  by the GPU (WebCodecs) export path.
- **Caps** (`main/render/store.ts`): each folder is LRU-pruned to 4 GB (`CREATORLAND_RENDER_CACHE_MB`
  overrides); files in use by the running job are kept. Renderer memory caps (PF-018): decoded stills
  512 MB (`mediaSource.ts`), animated GIF/WebP frames 384 MB (`animatedImage.ts`), both LRU, never
  dropping anything used in the last 5 s.


## 10. iPhone app (`mobile/`, `capacitor.config.ts`, `mobile/ios`)

- Capacitor 9 wraps a separate Vite build (`mobile/vite.config.mts` → `mobile/dist`) in WKWebView.
  It reuses `@core`, `@shared` and renderer modules (`FrameRenderer`, `createExportRenderer`,
  `mixAudioOffline`, `playback`, `editorStore`) unchanged; only the UI is phone-specific.
- `mobile/src/platform/install.ts` sets `window.creatorland` **before** any renderer module loads,
  spreading `platform/browserStub.ts` and implementing `media.{register,probe,urlFor,checkFiles}`
  and `audio.{pcmInfo,pcmRead}` from `platform/backend.ts` (native = `CLNativePlugin.swift`,
  web = file input + Web Audio for development and CI). Add a renderer→platform call? Give it a
  phone implementation there or the phone gets the stub's "needs the desktop app" answer.
- PCM matches the Mac's cache: 48 kHz stereo s16le interleaved, sample N = source time N/48000
  (leading gaps padded). Read with Range requests on Capacitor file URLs.
- Export (`mobile/src/exportVideo.ts`): `renderGpu` frames → mediabunny `VideoSampleSource`
  (WebCodecs, H.264 first) + `mixAudioOffline` windows → `AudioBufferSource` (AAC, else Opus) → MP4.
  On iOS a `StreamTarget` writes 4 MB chunks at byte positions through the plugin, then the file is
  saved to Photos. No FFmpeg on the phone.
- Projects are JSON in localStorage (`clm.project.<id>`, index `clm.projects`); media live in
  Documents/Media and are re-rooted on load because iOS moves the container on app updates.
- Capacitor's CLI needs Node 24: `scripts/ios.cjs` borrows it via npx on older Node.
- Deployment target stays 17.0: `cap sync` writes it into CapApp-SPM/Package.swift as `.iOS(.v17)`, and
  swift-tools 5.9 has no `.v26`. The export needs iOS 26 WebCodecs and says so at run time.
