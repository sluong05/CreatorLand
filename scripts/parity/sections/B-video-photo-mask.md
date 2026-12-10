## Video editing and manipulation

### VE-001 Split at playhead
- CapCut: Split button / Ctrl+B (Cmd+B) cuts the selected clip (or the main-track clip under the playhead if nothing is selected) at the playhead; separated audio is cut too.
- Sources: https://www.capcut.com/resource/how-to-do-slow-motion-on-capcut ; general knowledge
- Status: FULL
- CreatorLand: `splitClip`/`splitAt` in src/core/timeline/operations.ts (keyframes, bezier curves and speed ramps are cut exactly: `retimeCurvedClip`, `bezierPiece`); command `split` in src/renderer/src/app/commands.ts; timeline toolbar Scissors, clip right-click; unit + e2e.
- Deps: — | Complexity: S | Priority: P0
- Acceptance: ⌘B at mid-clip produces two clips whose concatenated frames equal the original.

### VE-002 Delete left / delete right of playhead (trim to playhead)
- CapCut: "Delete left" (Q) and "Delete right" (W) split at the playhead and remove the part before/after it in one step (ripple on main track).
- Sources: general knowledge (CapCut desktop shortcut list)
- Status: MISSING
- CreatorLand: No command; only split + delete/ripple delete (commands.ts has no trim-to-playhead).
- Approach: New commands `trimLeft`/`trimRight` that call `trimClipStart`/`trimClipEnd` with the playhead time and `{ ripple: rippleMode || mainTrack }`; add to commandLabels so they're rebindable; add to clip context menu.
- Deps: TL ripple mode | Complexity: S | Priority: P1
- Acceptance: Q with the playhead inside a selected clip leaves the clip starting at the playhead (ripple: shifted to old start); one undo step.

### VE-003 Split all tracks at playhead
- CapCut: With nothing selected, split applies to the main track; with multiple clips selected, all are split. Desktop has no explicit "split all" but box-select + split covers it.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `splitAt(p, t, ids?)` splits every unlocked clip under t when ids omitted; selection respected.
- Deps: — | Complexity: S | Priority: P2
- Acceptance: Selecting 3 clips on 3 tracks and pressing ⌘B splits all three.

### VE-004 Freeze frame
- CapCut: Freeze button on the toolbar inserts a 3 s still of the frame under the playhead and splits the clip around it; freeze length adjustable by trimming.
- Sources: https://www.capcut.com/resource/how-to-do-slow-motion-on-capcut ; general knowledge
- Status: FULL
- CreatorLand: src/core/timeline/freezeFrame.ts; ❄ button, Edit > Freeze Frame ⌘⇧F, context menu; Length field in Properties (SpeedSection.tsx "Freeze frame"); tests/core/freezeFrame.test.ts, tests/e2e/freeze.e2e.cjs.
- Deps: — | Complexity: S | Priority: P0
- Acceptance: Already covered by freeze.e2e (held frame identical in export).

### VE-005 Reverse video clip
- CapCut: "Reverse" button on the toolbar/right-click; renders a reversed copy (progress dialog) and plays it smoothly; audio reversed too.
- Sources: general knowledge; https://filmora.wondershare.com/video-editing-tool/capcut-video-controller.html
- Status: PARTIAL
- CreatorLand: Model + resolver support `clip.reverse` (src/core/composition/resolve.ts `sourceTimeAt`, audio plan reverses PCM). But the only UI toggle is in AudioProperties.tsx and is shown for `clip.type === 'audio'` only, so a video clip cannot be reversed from the UI. Live preview of reversed video is seek-driven (`canPlay: false` in core/playback/videoSync.ts), i.e. choppy at normal speed; export takes the slow path (directPlan fails "clip speed or reverse").
- Approach: (1) Add a "Reverse" command (toolbar + context menu + shortcut) that toggles `reverse` on video clips (and their linked separated audio). (2) For smooth playback, generate a reversed intermediate with FFmpeg (`reverse` filter on GOP-sized chunks, all-intra H.264/ProRes proxy) through the existing media job queue (main/media proxy/convert jobs) and point preview + direct export at it via a `reversedPath` on MediaAsset (like `proxyPath`).
- Deps: proxy jobs (§3), directPlan | Complexity: M | Priority: P1
- Acceptance: Right-click > Reverse on a frame-numbered clip shows descending frame numbers in export; live playback stays ≥25 fps on a 1080p clip.

### VE-006 Constant speed (0.1x–100x) with duration display
- CapCut: Speed > Normal: slider 0.1x–100x, shows resulting duration, "Change pitch" toggle; also lets you type a new duration.
- Sources: https://www.capcut.com/resource/how-to-speed-up-a-video ; https://vocalremover.easeus.com/ai-article/how-to-speed-up-a-video-on-capcut.html
- Status: PARTIAL
- CreatorLand: `setClipSpeed` (operations.ts), SpeedSection.tsx NumberField limited to 0.1–10×; keep-pitch + pitch semitones present. No duration field; the max is 10×.
- Approach: Raise the field max to 100 (check audioPlan/WSOLA and decoder at 100× — likely needs frame-skipping decode or force seek-mode above ~16×); add a "Duration" NumberField that sets speed = sourceSpan / newDuration.
- Deps: core/playback/videoSync, audioPlan | Complexity: S | Priority: P1
- Acceptance: Setting 50× on a 100 s clip gives a 2 s clip that previews and exports; typing duration 4 s sets the matching speed.

### VE-007 Speed curve presets + custom curve
- CapCut: Speed > Curve: Custom, Montage, Hero, Bullet, Jump cut, Flash in, Flash out; editable beat points; duration shown.
- Sources: https://www.capcut.com/features/how-to-speed-ramp-a-video-capcut-workflow ; https://filmora.wondershare.com/video-editing/capcut-speed-ramp.html
- Status: FULL
- CreatorLand: src/core/speed/speedCurve.ts (8 presets: hero, montage, bullet, flash-in/out, ramp-up/down, pulse), SpeedSection CurveEditor with draggable points; split/trim keep the ramp.
- Deps: — | Complexity: S | Priority: P1
- Acceptance: covered by existing unit/e2e.

### VE-008 Smooth slow-mo (optical flow)
- CapCut: "Smooth slow-mo" toggle (Optical flow / frame blending) on speeds below 1x, rendered in background.
- Sources: https://www.capcut.com/resource/how-to-do-slow-motion-on-capcut
- Status: PARTIAL
- CreatorLand: Frame blending only: `VideoClip.slowMo = 'blend'`, src/core/composition/temporal.ts, SmoothMotionSection.tsx; e2e smoothmotion. No optical-flow interpolation, so ghosting at strong slow-mo.
- Approach: EXTERNAL-backed render: run RIFE (ONNX, MIT, ~10–20 MB; runs on onnxruntime-node already bundled) in the AI worker to pre-render interpolated frames into a cached intermediate file per clip span, consumed like a proxy (`slowMo: 'flow'`). Keep blend as fallback.
- Deps: AI worker (src/main/ai), media cache | Complexity: L | Priority: P1
- Acceptance: At 0.25× a moving ball shows one sharp ball per frame (no double image) in export; cancel leaves no file.

### VE-009 Motion blur from speed/movement
- CapCut: Effects/"Motion blur" adds shutter blur; speed-ramped clips can get blur.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `VisualProps.motionBlur` (temporal.ts, render/temporalDraw.ts), tested in smoothmotion.e2e.
- Deps: — | Complexity: — | Priority: P2
- Acceptance: covered.

### VE-010 Crop (free) with keyframes
- CapCut: Crop button opens a crop dialog (free mode), drag handles; crop values keyframable.
- Sources: https://www.capcut.com/resource/how-to-crop-video-in-capcut-pc
- Status: FULL
- CreatorLand: On-canvas crop mode (CanvasOverlay `useCropMode`, double-click layer), numeric L/T/R/B keyframable fields + Reset crop in VisualStyleSections.tsx; e2e.
- Deps: — | Complexity: — | Priority: P0
- Acceptance: covered.

### VE-011 Crop ratio presets
- CapCut: Crop dialog offers Free, 16:9, 9:16, 1:1, 4:3, 3:4, 4:5, 2:1, 2.35:1 etc. and constrains handles to the ratio.
- Sources: https://www.capcut.com/resource/how-to-crop-video-in-capcut-pc
- Status: MISSING
- CreatorLand: Crop mode is free only (no ratio lock in core/composition/canvasEdit.ts cropDrag).
- Approach: Add a ratio dropdown in the Crop section; `cropDrag` gets an optional target aspect (in source pixels, accounting for media w/h) and adjusts the opposite edge; "apply ratio" centres a max-size crop.
- Deps: canvasEdit.ts | Complexity: S | Priority: P2
- Acceptance: Choosing 1:1 on a 1920×1080 clip sets crop left/right to 21.875% each; dragging a corner keeps 1:1.

### VE-012 Crop rotate / straighten
- CapCut: Crop dialog has a rotation slider (straighten horizon) that auto-zooms to avoid empty corners.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Rotation exists in Transform but rotating shows canvas corners; no auto-fill.
- Approach: "Straighten" slider = rotation + computed minimum scale so the rotated box covers the original frame (closed-form cover scale = |cosθ|+|sinθ|·max(a,1/a)); store as transform values, keyframable.
- Deps: VE-013 | Complexity: S | Priority: P3
- Acceptance: Straighten 5° on a full-frame clip shows no background pixels in any corner.

### VE-013 Rotate (field, canvas handle)
- CapCut: Rotation field in Basic > Transform, rotate handle on the preview, keyframable.
- Sources: general knowledge
- Status: FULL
- CreatorLand: AnimatedField `visual.transform.rotation` (PropertiesPanel.tsx), rotate handle with Shift 15° snap (CanvasOverlay); e2e.
- Deps: — | Complexity: — | Priority: P0
- Acceptance: covered.

### VE-014 Rotate 90° quick button
- CapCut: Mobile "Rotate" and desktop player toolbar/shortcut rotate by 90° steps.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Only free rotation field/handle.
- Approach: Add "Rotate 90° CW/CCW" IconButtons next to Flip in VisualSection (setAnimatable rotation ±90, normalised); optionally swap fit when the source becomes portrait.
- Deps: — | Complexity: S | Priority: P2
- Acceptance: Clicking twice on a landscape clip yields rotation 180 and one undo step per click.

### VE-015 Mirror / flip horizontal and vertical
- CapCut: Mirror (flip horizontal) and flip vertical buttons.
- Sources: general knowledge
- Status: FULL
- CreatorLand: flipH/flipV IconButtons in PropertiesPanel.tsx; resolver/compositor handle flips (crop mode compensates).
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.

### VE-016 Position / scale with uniform scale lock
- CapCut: Scale slider (uniform scale toggle), X/Y position fields, drag on canvas, all keyframable.
- Sources: https://www.capcut.com/resource/how-to-add-keyframes-in-capcut
- Status: FULL
- CreatorLand: X/Y/W/H AnimatedFields with aspect lock, canvas drag/resize with guides; e2e.
- Deps: — | Complexity: — | Priority: P0
- Acceptance: covered.

### VE-017 Align / position presets on canvas
- CapCut: Position alignment buttons (left/centre/right/top/middle/bottom) in Transform.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Align row in VisualStyleSections.tsx (`align`), uses resolved bounds; e2e covers Align left (others untested).
- Deps: — | Complexity: — | Priority: P2
- Acceptance: covered; add e2e for the other 5 buttons.

### VE-018 Reset transform / reset all properties
- CapCut: Reset icon per section (Transform, Adjust, etc.) and "Reset" for the whole panel.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Reset transform + Reset crop buttons; no per-section reset for Style/Chroma/Mask, no "reset all".
- Approach: Generic `resetSection(clip, paths)` that deletes keyframes and restores factory defaults from `factories.ts`; reset icon in each prop-section title.
- Deps: — | Complexity: S | Priority: P3
- Acceptance: Reset on Style section restores corners 0, border/shadow off in one undo step.

### VE-019 Fit / Fill / Stretch
- CapCut: Canvas scale modes "Fit", "Fill", plus manual scale.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `visual.fit` (fit/fill/stretch/none) select in PropertiesPanel.tsx; resolver unit tests.
- Deps: — | Complexity: — | Priority: P0
- Acceptance: covered.

### VE-020 Project aspect ratio presets
- CapCut: Ratio menu under the player: Original, 16:9, 9:16, 1:1, 4:3, 3:4, 5.8", 2:1, 2.35:1, 1.85:1 (desktop also 4:5 / custom on web).
- Sources: https://www.alphr.com/capcut-how-to-change-aspect-ratio/ ; https://www.tourboxtech.com/en/news/how-to-change-aspect-ratio-capcut.html
- Status: PARTIAL
- CreatorLand: PreviewPanel.tsx ASPECTS = 16:9, 9:16, 1:1, 4:5, 4:3, 21:9 (factories.ts ASPECT_PRESETS). Missing Original, 3:4, 2:1, 2.35:1, 1.85:1.
- Approach: Extend `AspectPreset` + ASPECT_PRESETS (no schema bump needed: string union addition, keep validate in sync); "Original" = size of the first main-track media (rounded to even), computed on select.
- Deps: — | Complexity: S | Priority: P1
- Acceptance: Choosing Original with a 1080×1350 first clip sets 1080×1350; 2.35:1 gives 2538×1080 (even).

### VE-021 Custom canvas resolution
- CapCut: Project settings allow custom width/height (and resolution such as 720p/1080p/4K for the canvas).
- Sources: https://www.capcut.com/resource/how-to-change-canvas-size
- Status: PARTIAL
- CreatorLand: Model has `aspectPreset: 'custom'` and width/height, but no UI to enter them (ProjectProperties shows resolution read-only; select hides 'custom' unless already set). Export can choose custom output size separately.
- Approach: Width/Height NumberFields in ProjectProperties (even numbers, 16–8192) that set `aspectPreset: 'custom'`; base resolution selector (720/1080/1440/2160) scaling presets.
- Deps: — | Complexity: S | Priority: P2
- Acceptance: Entering 1200×628 updates the preview canvas and default export size; layouts keep normalized positions.

### VE-022 Canvas background: color
- CapCut: Canvas > Color: palette of swatches + custom picker, per clip, "Apply to all".
- Sources: https://www.capcut.com/resource/how-to-change-background-color ; https://www.capcut.com/tools/change-video-background
- Status: PARTIAL
- CreatorLand: Project-level only: `settings.background {type:'color'}` with a colour input (PropertiesPanel.tsx ProjectProperties). Per-clip `visual.backgroundColor` exists but fills only the layer box, not the canvas. No swatches.
- Approach: Add optional `clip.canvasBackground` on main-track media clips (resolved in resolve.ts as `frame.background` when that clip is the bottom-most layer, falling back to project setting); swatch row + "Apply to all" writing project default; keep project-level as default.
- Deps: VE-023, VE-024 | Complexity: M | Priority: P2
- Acceptance: Two main-track clips with different canvas colours show their own colour in letterboxed areas, in preview and export.

### VE-023 Canvas background: blur
- CapCut: Canvas > Blur with 4 strength presets, per clip, "Apply to all".
- Sources: https://recapio.com/digest/how-to-blur-the-background-of-a-video-that-doesn-t-fit-the-canvas-in-capcut-for-windows-pc-or-mac-by ; https://www.capcut.com/resource/how-to-blur-background-in-capcut
- Status: PARTIAL
- CreatorLand: Project-level `{type:'blur', amount}` slider; compositor.ts draws a blurred fill of the bottom-most media layer. Not per clip; not pixel-tested (CHECKLIST §5–6 🟡).
- Approach: Same per-clip override as VE-022; add an e2e pixel check (letterbox area non-black and smooth).
- Deps: VE-022 | Complexity: S | Priority: P1
- Acceptance: 16:9 clip in a 9:16 project shows blurred content top/bottom in export; differs between two clips.

### VE-024 Canvas background: image / pattern
- CapCut: Canvas > Style: built-in pattern images or upload your own image as background.
- Sources: https://photography.tutsplus.com/tutorials/how-to-create-custom-backgrounds-in-capcut--cms-108866
- Status: MISSING
- CreatorLand: CanvasBackground union has only color|blur.
- Approach: Add `{type:'image', mediaId, fit:'fill'}` (and a few bundled CC0/generated gradient patterns); compositor draws it fill-scaled before layers; media usage tracking so relink/package include it.
- Deps: VE-022 | Complexity: M | Priority: P3
- Acceptance: Picking an imported PNG as background shows it behind a letterboxed clip in export; packaging copies it.

### VE-025 Picture-in-picture / overlay tracks
- CapCut: Add media as overlay (drag above main track or "Add to overlay"), position/scale over the main clip.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Unlimited video tracks, top track composited on top; drop on preview adds at playhead (dropseek e2e); transforms.
- Deps: — | Complexity: — | Priority: P0
- Acceptance: covered.

### VE-026 Move clip between main track and overlay ("Switch to main track")
- CapCut: Right-click overlay > "Switch to main track" / drag main clip up to overlay.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Drag across tracks and ripple insert onto Main (insert.e2e). No explicit context-menu command.
- Approach: Context-menu item calling the existing ripple-insert op for overlay→main and `moveClips` to a new top track for main→overlay.
- Deps: TL ripple insert | Complexity: S | Priority: P3
- Acceptance: Right-click overlay clip > Move to main track inserts it at its start time and pushes later clips.

### VE-027 Replace clip
- CapCut: Right-click > Replace clip; keeps length, effects, keyframes.
- Sources: general knowledge
- Status: FULL
- CreatorLand: src/core/timeline/replaceMedia.ts, ReplaceClipDialog.tsx; unit + e2e.
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.

### VE-028 Stabilize
- CapCut: Video > Basic > Stabilize with levels (Recommended, Minimal crop, Most stable).
- Sources: https://www.capcut.com/resource/capcut-stabilizer
- Status: FULL
- CreatorLand: src/core/stabilize/*, main/analysis/stabilize.ts worker, StabilizeSection.tsx; rolling-shutter fix; e2e stabilize/rollingshutter. Not checked on real wobbly footage.
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered; pending real-footage check.

### VE-029 Reduce image noise (video denoise)
- CapCut: Video > Basic "Reduce image noise" toggle / strength.
- Sources: https://www.capcut.com/tools/denoise-video-with-ai ; https://www.capcut.com/resource/ai-video-denoiser
- Status: MISSING
- CreatorLand: Audio denoise only; no video denoise.
- Approach: Pre-render cached denoised intermediate via FFmpeg `hqdn3d` (fast) or `nlmeans` (quality) through the media job queue, consumed like a proxy (`clip.denoise {strength}` → derived path keyed by span+strength). A live preview approximation could use a small temporal GLSL pass, but parity is easier with the intermediate.
- Deps: proxy/convert jobs, directPlan | Complexity: M | Priority: P2
- Acceptance: Grain PSNR vs clean reference improves ≥3 dB on a synthetic noisy clip; preview = export.

### VE-030 Remove flicker
- CapCut: Video > Basic "Remove flickers" (deflicker for lights/timelapse).
- Sources: https://capcut.com/tools/remove-video-flicker
- Status: MISSING
- CreatorLand: none.
- Approach: Analysis pass (per-frame mean luma, like stabilize analysis) stored on clip; resolver applies a per-frame exposure gain via adjustments (keeps GPU/CPU parity, no intermediate); or FFmpeg `deflicker` intermediate.
- Deps: stabilize-style analysis cache | Complexity: M | Priority: P3
- Acceptance: A synthetic clip with ±10% luma flicker has <2% frame-to-frame mean variation after the fix.

### VE-031 Enhance image quality / video upscale
- CapCut: "Enhance image quality" / AI upscaler (HD, UHD) for low-res video.
- Sources: https://www.capcut.com/resource/ai-video-enhancer-free ; https://www.capcut.com/resource/increase-video-quality-free
- Status: EXTERNAL
- CreatorLand: none.
- Approach: Optional download Real-ESRGAN x2/x4 (BSD-3) or realesr-general-x4v3 ONNX run in the AI worker to produce a cached upscaled intermediate; local models exist and run on CPU/CoreML (slow, show ETA).
- Deps: AI worker, model downloads | Complexity: L | Priority: P3
- Acceptance: 480p clip upscaled to 1080p media with visible sharper edges; job cancellable.

### VE-032 Auto reframe
- CapCut: Auto reframe to a new ratio, tracking the subject; adjustable tracking speed.
- Sources: https://www.capcut.com/tl-ph/resource/how-to-make-a-horizontal-video-vertical
- Status: PARTIAL
- CreatorLand: src/core/ai/reframe.ts + AI tab "Auto reframe" (aspect + smoothing), follow-cam player tracking; person tracking via MODNet untested.
- Approach: Validate on real footage; add face/saliency fallback.
- Deps: AI | Complexity: M | Priority: P2
- Acceptance: On a real interview clip the face stays inside the 9:16 window ≥95% of frames.

### VE-033 Scene detection / split scenes
- CapCut: Right-click media "Scene split"/"Split scene" detects cuts in a long video and splits it.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: none (no scene/cut detection in src/main/analysis).
- Approach: FFmpeg `select='gt(scene,0.3)'`/`scdet` in main analysis worker → cut times stored on MediaAsset; "Split at scenes" calls `splitAt` for each mapped time (via `sourceTimeAt` inverse).
- Deps: analysis worker | Complexity: S | Priority: P2
- Acceptance: A file concatenated from 3 shots is split into exactly 3 clips at the cut frames.

### VE-034 Copy / paste attributes
- CapCut: Right-click > Copy attributes, then Paste attributes (choose which: adjustments, filters, effects, animation, transform, speed…) to other clips.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Clip copy/paste copies whole clips; no attribute paste; multi-select shows "Multi-clip editing arrives with the timeline phase".
- Approach: `copyAttributes(clip, groups)` into editor clipboard; `pasteAttributes(p, ids, groups)` writes `visual.*`/`audio.*` subtrees + matching keyframes (rescaled to target duration for in/out presets); checkbox dialog.
- Deps: TL selection | Complexity: M | Priority: P1
- Acceptance: Paste "Adjust + Filter" from clip A to 5 selected clips sets identical values in one undo step; transform untouched.

### VE-035 Apply to all / multi-clip property editing
- CapCut: "Apply to all" for canvas backgrounds, duration of photos, filters/adjust; editing with multiple selection.
- Sources: https://www.capcut.com/tools/change-video-background ; general knowledge
- Status: MISSING
- CreatorLand: PropertiesPanel shows only a note for multi-selection.
- Approach: Show shared sections for multi-selection; edits fan out via apply() over all ids (same mergeKey); "Apply to all" buttons reuse VE-034 paste.
- Deps: VE-034 | Complexity: M | Priority: P1
- Acceptance: Selecting 3 clips and setting opacity 50% changes all three in one undo step.

### VE-036 Opacity per clip
- CapCut: Basic > Blend > Opacity slider, keyframable.
- Sources: https://resources.oreateai.com/resources/how-to-edit-blend-modes-in-capcut-pc-for-cinematic-video-overlays
- Status: FULL
- CreatorLand: AnimatedField `visual.opacity`; e2e pixel-tested keyframes.
- Deps: — | Complexity: — | Priority: P0
- Acceptance: covered.

### VE-037 Blur part of the frame (mosaic/face blur)
- CapCut: Effects "Blur"/"Mosaic" applied with mask, or "Face mosaic" auto.
- Sources: https://www.capcut.com/resource/how-to-blur-videos-in-capcut
- Status: FULL
- CreatorLand: Blur region (src/core/timeline/blurRegion.ts, BlurRegionOverlay.tsx), follows motion track; e2e. No automatic face detection (see MK-022).
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.

### VE-038 Split screen / layout presets
- CapCut: Layout/"Split screen" templates or manual masks to place 2–4 clips in a grid.
- Sources: https://capcutguide.com/capcut-masking-tutorial/
- Status: MISSING
- CreatorLand: Possible manually (transform + crop + mask), no one-click layouts.
- Approach: Layout presets (2 side-by-side, 2 stacked, 3, 2×2) in Templates tab that set fill + crop/scale/position of N selected clips on separate tracks, with gap/border options.
- Deps: VE-034 | Complexity: M | Priority: P2
- Acceptance: Selecting 4 clips + "2×2" places each in a quadrant with no overlap and no letterbox.

### VE-039 Detach / extract still frame
- CapCut: "Export still frame" / snapshot from the player.
- Sources: general knowledge
- Status: FULL
- CreatorLand: PNG/JPG frame export at playhead (CHECKLIST §14, e2e).
- Deps: — | Complexity: — | Priority: P2
- Acceptance: covered.

### VE-040 Video animations In/Out/Combo on clips
- CapCut: Animation tab for video clips (In, Out, Combo) with duration.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: animationIn/Out/Loop presets (AnimationSection.tsx; fade, slide×4, zoom in/out, Ken Burns, loops); procedural presets not individually pixel-tested; no "Combo" category and far fewer presets than CapCut's ~100.
- Approach: Owned by the animation category; noted here for completeness.
- Deps: animation category | Complexity: M | Priority: P1
- Acceptance: see animation audit.

### VE-041 Clip duration field for videos/photos
- CapCut: Duration shown; photos have a duration you can type; video duration via speed.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Duration read-only in ClipProperties; changed only by trimming; freeze-frame has a Length field.
- Approach: Editable Duration NumberField: images/text/shapes → `trimClipEnd(ripple per mode)`; video → VE-006 speed-by-duration.
- Deps: VE-006 | Complexity: S | Priority: P2
- Acceptance: Typing 2.5 s on a photo clip makes it exactly 2.5 s and ripples in ripple mode.

### VE-042 Track-matte style "Overlay as" / layer ordering commands
- CapCut: Right-click overlay: "Bring forward/Send backward" equivalent by moving tracks; layer level shown.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Track reorder (Move up/down menu, grip drag); no per-clip "bring to front".
- Approach: Context command that moves a clip to the nearest track above/below free at its span (create track if needed) via `moveClips(trackDelta)`.
- Deps: — | Complexity: S | Priority: P3
- Acceptance: Bring to front on a clip under a title moves it above the title track.

### VE-043 Image/video quality preview proxies per clip
- CapCut: Proxy toggle, preview quality.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Proxies + use-proxies toggle, preview quality select (preview category owns details).
- Deps: — | Complexity: — | Priority: P2
- Acceptance: covered.

### VE-044 Retime handles: "Speed by drag" (Alt-drag edge to change speed)
- CapCut: Not in CapCut desktop by default (Premiere's rate stretch); CapCut mobile lets you pinch speed only via panel.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: none.
- Approach: Modifier-drag of a clip edge calls `setClipSpeed` so the new length fits.
- Deps: TL trim | Complexity: S | Priority: P3
- Acceptance: Alt-drag right edge from 10 s to 5 s sets speed 2×.

### VE-045 Body effects / AI video effects on subject
- CapCut: Body effects (outline, glow, shadow clone, afterimage) via auto cutout.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: AI tab body effects (outline, aura, spotlight, background blur, trail) on MODNet cutout; real model quality only checked on two clips.
- Approach: Owned by effects/AI categories.
- Deps: MK-012 | Complexity: M | Priority: P2
- Acceptance: see effects audit.

## Photo and image editing

### PH-001 Import photos (PNG/JPG/WebP/HEIC/BMP)
- CapCut: Import photos into media; added as 5 s (mobile 3 s) clips.
- Sources: general knowledge
- Status: FULL
- CreatorLand: src/shared/mediaFormats.ts (png, jpg, jpeg, webp, heic, heif, gif, bmp); HEIC via `sips` on mac (needs MAC-TEST); `createImageClip` 5 s default.
- Deps: — | Complexity: — | Priority: P0
- Acceptance: covered (HEIC pending Mac check).

### PH-002 Default photo duration setting
- CapCut: Settings > Edit > default duration for photos (and "Apply to all").
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Hard-coded `DEFAULT_IMAGE_DURATION = 5 s` in src/core/model/factories.ts; no settings UI (Settings currently only has shortcuts).
- Approach: App preference (persisted like shortcuts) passed into placement (`placeMediaSequence`) for images; "Apply to all photos" button using ripple trim.
- Deps: settings dialog | Complexity: S | Priority: P2
- Acceptance: Setting 3 s then importing 4 photos places 12 s of clips.

### PH-003 Animated GIF playback
- CapCut: GIFs import as animated clips/stickers.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: .gif accepted as `image`; compositor draws images as stills (no ImageDecoder/frames found in render/mediaSource.ts), so animation is very likely lost (needs verification).
- Approach: On import, transcode animated GIFs (ffprobe nb_frames > 1) to a VP9-alpha WebM via existing convert jobs and treat as video (looping, like animated stickers).
- Deps: media convert jobs | Complexity: S | Priority: P2
- Acceptance: A 10-frame GIF shows different frames at t=0 and t=0.5 s in export.

### PH-004 Photo crop / rotate / flip
- CapCut: Same crop, rotate, mirror tools as video.
- Sources: https://www.capcut.com/resource/image-ratio-changer
- Status: FULL
- CreatorLand: Shared with video (VE-010, VE-013, VE-015).
- Deps: VE-011 | Complexity: — | Priority: P0
- Acceptance: covered.

### PH-005 Photo adjust (exposure, contrast, saturation, temperature, highlights/shadows, sharpen, vignette)
- CapCut: Adjust panel for photos with the same sliders as video.
- Sources: https://www.capcut.com/resource/how-to-edit-photos
- Status: FULL
- CreatorLand: AdjustSection.tsx on image clips; only brightness pixel-tested; HSL/curves/wheels in ColorSection (color.e2e).
- Deps: — | Complexity: — | Priority: P0
- Acceptance: covered (more pixel tests advisable).

### PH-006 Auto adjust / one-click enhance
- CapCut: "Auto adjust" (AI auto exposure/colour) toggle with intensity.
- Sources: https://www.capcut.com/resource/ai-enhance-image ; https://www.capcut.com/resource/ai-image-enhancer
- Status: MISSING
- CreatorLand: none.
- Approach: Analyse a downscaled frame (histogram: black/white points, grey-world white balance) in the renderer and write ordinary Adjust values (exposure, contrast, temperature, tint, highlights, shadows) with an intensity slider — no model needed.
- Deps: AdjustSection | Complexity: S | Priority: P2
- Acceptance: An under-exposed test image's mean luma moves into 0.4–0.6 and greys become neutral (|a|,|b| < 3 in Lab).

### PH-007 Filters on photos
- CapCut: Filter library applies to photos with intensity.
- Sources: general knowledge
- Status: FULL
- CreatorLand: 48 filters + .cube LUT import (FiltersTab.tsx).
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.

### PH-008 Ken Burns / photo motion
- CapCut: Animation "Zoom in/out", Ken Burns-style combos for photos.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Ken Burns loop preset and keyframe presets (core/animation/presets.ts), e2e pixels.
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.

### PH-009 Photo background removal
- CapCut: Remove background (auto) on images, any subject.
- Sources: https://www.capcut.com/resource/how-to-remove-background-in-capcut
- Status: PARTIAL
- CreatorLand: AI tab Remove background → PNG via optional MODNet (people only); objects/products/animals not supported.
- Approach: Add a general salient-object model option (BiRefNet-lite / RMBG-1.4 (non-commercial licence: check) / u2net (Apache-2.0) / ISNet) in the same `cutout` job; choose model by "People / Any subject".
- Deps: MK-012 | Complexity: M | Priority: P1
- Acceptance: A product photo on a white table gets an alpha matte with IoU ≥ 0.9 vs hand mask.

### PH-010 Retouch (face smoothing, whiten, slim face, eyes)
- CapCut: Retouch panel: Smooth, Whiten, Teeth whitening, face shape/slim, eye enlarge, auto retouch, for photos and video.
- Sources: https://www.capcut.com/resource/old-photo-editor ; https://www.capcut.com/resource/magic-photo-editor
- Status: EXTERNAL
- CreatorLand: none.
- Approach: MediaPipe Face Landmarker (Apache-2.0, tflite/ONNX, small) in the AI worker → per-frame landmarks cached; skin smoothing = bilateral/guided filter masked by the face-skin polygon as a GLSL+CPU kernel; warps (slim/eyes) as mesh warp. Smoothing alone is S/M; shape warps are L.
- Deps: AI worker, effects kernels | Complexity: L | Priority: P2
- Acceptance: Smooth 50% lowers skin-region high-frequency energy ≥40% while eyes/edges change <5%.

### PH-011 Remove object / magic eraser (inpainting)
- CapCut: Brush over an unwanted object and AI fills it in (photos; video "remove object" on web).
- Sources: https://www.capcut.com/resource/smart-photo-editor ; https://www.capcut.com/tools/ai-photo-editing
- Status: EXTERNAL
- CreatorLand: none.
- Approach: LaMa (Apache-2.0) ONNX for photos (~200 MB optional download); brush mask UI reusing mask canvas overlay; output new PNG media. Video inpainting (ProPainter etc.) too heavy: INFEASIBLE locally for now.
- Deps: brush tool (MK-014), AI worker | Complexity: L | Priority: P3
- Acceptance: Erasing a small object on a textured background leaves no visible outline at 100% zoom.

### PH-012 AI expand (outpainting)
- CapCut: Expand image beyond borders to a new ratio with generated content.
- Sources: https://www.capcut.com/resource/expand-your-image
- Status: EXTERNAL
- CreatorLand: none.
- Approach: Requires a diffusion inpainting model (SD-inpaint, multi-GB, slow on CPU); realistic only as optional heavy download with CoreML. Cheap fallback: blurred/mirrored edge extension (non-AI).
- Deps: AI worker | Complexity: L | Priority: P3
- Acceptance: 1:1 photo expanded to 16:9 without hard seams.

### PH-013 Image upscaler / enhance
- CapCut: AI image upscaler 2x/4x, "Enhance quality".
- Sources: https://www.capcut.com/tools/ai-image-upscaler ; https://www.capcut.com/resource/ai-image-enhancer
- Status: EXTERNAL
- CreatorLand: none.
- Approach: Real-ESRGAN ONNX (BSD-3) in AI worker → new PNG media; shared with VE-031.
- Deps: VE-031 | Complexity: M | Priority: P3
- Acceptance: 512 px image → 2048 px PNG; job cancellable.

### PH-014 Old photo restoration / colorize
- CapCut: Restore old photos (scratches, faces) and colorize B&W.
- Sources: https://www.capcut.com/tools/old-photo-restoration ; https://www.capcut.com/resource/old-photo-editor
- Status: EXTERNAL
- CreatorLand: none.
- Approach: DeOldify/DDColor ONNX for colorize, GFPGAN (Apache) for faces; optional downloads.
- Deps: AI worker | Complexity: L | Priority: P3
- Acceptance: Greyscale input yields an RGB output with mean chroma > threshold.

### PH-015 Photo style transfer / AI art styles
- CapCut: "AI styles"/image style (cartoon, anime, sketch).
- Sources: https://www.capcut.com/tools/online-ai-photo-editor
- Status: EXTERNAL
- CreatorLand: Stylize effects exist (halftone, posterize, edge detect) but no AI stylization.
- Approach: AnimeGANv2 ONNX (MIT) small; optional.
- Deps: AI worker | Complexity: M | Priority: P3
- Acceptance: Photo → cartoon PNG added as new media.

### PH-016 Text, stickers and shapes on photos
- CapCut: Add text, stickers, shapes over images.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Text/shape/sticker clips over any layer.
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.

### PH-017 Border, rounded corners, drop shadow on photo layers
- CapCut: Photo frames / stroke / shadow styles on overlay images.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Style section: corners, background fill, border, shadow (VisualStyleSections.tsx); rendering of shadows/borders not pixel-tested (CHECKLIST 🟡).
- Deps: — | Complexity: S | Priority: P2
- Acceptance: Add an e2e pixel check for border + shadow (export = preview).

### PH-018 Frames / decorative photo frames
- CapCut: Library of decorative frames (polaroid, film strip) for photos.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: none (stickers could be used as frames manually).
- Approach: Bundle a few transparent frame stickers + "Frame" preset that scales the photo into the frame's window via mask/crop.
- Deps: stickers library | Complexity: S | Priority: P3
- Acceptance: Applying "Polaroid" to a photo shows the photo inside the frame aperture.

### PH-019 Export a frame / design as image (PNG/JPG)
- CapCut: Export still frame or image project as PNG/JPG with size options.
- Sources: general knowledge
- Status: FULL
- CreatorLand: PNG/JPG frame export (playhead frame or sequence), resolution presets.
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.

### PH-020 Transparent PNG export
- CapCut: Export image with transparent background (e.g. cutout result) as PNG.
- Sources: https://www.capcut.com/resource/how-to-remove-background-in-capcut
- Status: MISSING
- CreatorLand: Export renders the project background (compositor has a "leave canvas transparent" option used only for direct-export overlays); no user option for alpha PNG / ProRes 4444 / WebM alpha.
- Approach: Export option "Transparent background" → compositor skips background, PNG keeps alpha; extend to ProRes 4444 / VP9 alpha (export category).
- Deps: export | Complexity: S | Priority: P2
- Acceptance: Exported PNG of a cutout has alpha 0 in background pixels.

### PH-021 Cover / thumbnail designer
- CapCut: "Cover" button on the main track: pick a frame or import an image, add text templates, export cover with the video.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: none (text templates and PNG export exist).
- Approach: Cover mode = temporary single-frame composition (chosen frame + text template) saved in project (`project.cover`), exported as JPG and optionally embedded as MP4 `attached_pic`.
- Deps: text templates, export | Complexity: M | Priority: P2
- Acceptance: Exported MP4 contains an attached cover image; Finder shows it.

### PH-022 Photo slideshow (multiple photos, auto transitions, beat sync)
- CapCut: Select many photos → add to timeline with default duration; apply transition to all; match cut to beats.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Multi-import places back to back; beat cut (`cutToBeats`); transitions are per cut (no "apply to all").
- Approach: "Apply to all cuts" button in TransitionsTab using `setTransition` on every touching pair of the track.
- Deps: transitions | Complexity: S | Priority: P2
- Acceptance: 10 photos + "Apply dissolve to all" creates 9 transitions in one undo step.

### PH-023 Live Photo / image sequence import
- CapCut: iPhone Live Photos import as video; image sequences treated as video.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: HEIC still only; no sequence detection.
- Approach: Detect numbered image sequences on import and wrap via FFmpeg concat → intermediate video; Live Photo = paired .MOV import.
- Deps: media import | Complexity: M | Priority: P3
- Acceptance: Importing img_0001..0120.png creates one 4 s clip at 30 fps.

### PH-024 Image to video (AI motion)
- CapCut: Animate a still into a video clip with AI.
- Sources: https://www.capcut.com/resource/capcut-ai
- Status: EXTERNAL
- CreatorLand: none.
- Approach: Requires video diffusion models (multi-GB, GPU); INFEASIBLE locally on most Macs today; Ken Burns + depth-parallax (Depth-Anything small ONNX) "3D photo" is a feasible alternative.
- Deps: AI worker | Complexity: L | Priority: P3
- Acceptance: Depth-parallax "3D zoom" on a photo shows foreground/background moving differently.

### PH-025 Photo transparency preserved on overlays
- CapCut: PNG overlays keep alpha.
- Sources: general knowledge
- Status: FULL
- CreatorLand: PNG posters/thumbnails keep transparency; compositor draws alpha; body effects on transparent PNG e2e.
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.

### PH-026 EXIF orientation honoured
- CapCut: Photos appear upright according to EXIF.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Not verified: Chromium honours EXIF in `<img>`/createImageBitmap by default, but probe width/height from ffprobe and thumbnails may not (no orientation handling found in main/media).
- Approach: Read EXIF orientation in probe; swap reported w/h; pass `-autorotate`/transpose for thumbnails; add a test with a rotated JPG.
- Deps: media probe | Complexity: S | Priority: P2
- Acceptance: A portrait phone JPG with orientation 6 shows portrait in preview, thumbnail and export with correct fit.

## Masking and compositing

### MK-001 Blend modes (core set)
- CapCut: Basic > Blend: Normal, Darken, Screen, Overlay, Multiply, Lighten, Hard light, Soft light, Linear burn, Color burn, Color dodge, Exclusion/Difference, Add.
- Sources: https://resources.oreateai.com/resources/how-to-edit-blend-modes-in-capcut-pc-for-cinematic-video-overlays ; https://www.capcut.com/create/blend-modes-creative-video-photo-effects
- Status: FULL
- CreatorLand: 13 modes (types.ts BlendMode; BLEND_OPS in render/compositor.ts via canvas `globalCompositeOperation`); e2e pixel checks GPU=CPU.
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.

### MK-002 Extra blend modes (Linear burn, Subtract, Hue, Saturation, Color, Luminosity)
- CapCut: Linear burn (and on some versions Subtract/Divide).
- Sources: https://www.capcut.com/create/blend-modes-creative-video-photo-effects
- Status: MISSING
- CreatorLand: Not in BlendMode union.
- Approach: Hue/Saturation/Color/Luminosity are native canvas composite ops (trivial additions to BLEND_OPS). Linear burn/Subtract/Divide need a two-input pass: draw the layer to a scratch canvas and blend with the backdrop in the GPU processor (reuse render/transitionBlender.ts two-input path) with CPU twin.
- Deps: compositor | Complexity: S (native ops) / M (shader ops) | Priority: P3
- Acceptance: Linear burn of 50% grey over 50% grey gives 0 (black) within 1/255, GPU = CPU.

### MK-003 Opacity + keyframed opacity
- CapCut: Opacity slider under blend mode, keyframable.
- Sources: https://resources.oreateai.com/resources/how-to-edit-blend-modes-in-capcut-pc-for-cinematic-video-overlays
- Status: FULL
- CreatorLand: `visual.opacity` AnimatedField; e2e.
- Deps: — | Complexity: — | Priority: P0
- Acceptance: covered.

### MK-004 Overlay compositing order and transparent media
- CapCut: Upper overlay tracks draw on top; transparent PNG/WebM/MOV overlays keep alpha.
- Sources: general knowledge
- Status: FULL
- CreatorLand: resolver layer order (unit), VP9-alpha WebM encode/decode e2e, transparent sticker packs (WebM/MOV).
- Deps: — | Complexity: — | Priority: P0
- Acceptance: covered.

### MK-005 Chroma key (strength, edges/shadow, spill)
- CapCut: Remove BG > Chroma key: color picker, Strength (intensity), Shadow; edge feather.
- Sources: https://www.capcut.com/resource/how-to-remove-green-screen-in-capcut ; https://www.capcut.com/help/chroma-key-feature
- Status: FULL
- CreatorLand: `ChromaKey {color, similarity, smoothness, spill}` with UI in VisualStyleSections.tsx (Key, Strength, Edges, Spill); rendering e2e pixel-checked GPU=CPU.
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.

### MK-006 Chroma key eyedropper on the preview
- CapCut: Color picker: drag a picker over the preview and pick the backdrop colour (averaged sample).
- Sources: https://www.capcut.com/resource/how-to-remove-green-screen-in-capcut
- Status: MISSING
- CreatorLand: Key colour is a native `<input type="color">` (no canvas picking; no EyeDropper usage in src).
- Approach: "Pick from preview" button → CanvasOverlay pick mode; on click read the source layer's unkeyed pixel (render the layer alone at the playhead with `renderFrame` minus chroma key, 5×5 average) → set `chromaKey.color`. Chromium's `EyeDropper` API is a fallback but samples the keyed result.
- Deps: canvas overlay | Complexity: S | Priority: P1
- Acceptance: Clicking a #00b140 area sets the key colour within ±3 per channel and the backdrop becomes transparent.

### MK-007 Chroma key keyframes / auto key colour
- CapCut: Intensity values can be keyframed (desktop); auto pick of dominant green.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Chroma fields are plain NumberFields (not AnimatedField).
- Approach: Switch to AnimatedField for similarity/smoothness/spill (resolve.ts:565 currently passes `v.chromaKey` through statically, so the resolver must evaluate `visual.chromaKey.*` keyframes like the mask fields, and ANIMATABLE_PROPERTIES must list them); "Auto" button = dominant saturated hue in border pixels.
- Deps: keyframes | Complexity: S | Priority: P3
- Acceptance: Strength keyed 0→60% over 2 s changes coverage mid-way in export.

### MK-008 Mask shapes: Linear (split), Mirror (filmstrip), Circle, Rectangle, Heart (love), Star
- CapCut: Mask tab shape row: None, Split, Filmstrip, Circle, Rectangle, Love, Star (+ custom pen on newer versions).
- Sources: https://capcutguide.com/capcut-masking-tutorial/ ; https://filmora.wondershare.com/video-editing/capcut-mask.html
- Status: FULL
- CreatorLand: MaskShape rect/ellipse/linear/mirror/star/polygon/heart/text/pen (core/mask/shapes.ts, sdf.ts, render/maskRaster.ts); e2e mask.e2e.cjs GPU=CPU.
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.

### MK-009 Mask controls: position, size, rotation, feather, rounded corners, invert
- CapCut: Fields + diamonds for Position, Rotation, Size, Feather, Round corners; Invert button.
- Sources: https://capcutguide.com/capcut-masking-tutorial/
- Status: FULL
- CreatorLand: MaskSection.tsx animated fields (center, size, rotation, feather, roundness, expand, star inner radius), invert checkbox; keyframes unit + e2e.
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.

### MK-010 On-canvas mask handles (move, resize, rotate, feather drag)
- CapCut: Mask shows on the preview with drag-to-move, edge/corner resize handles, rotate handle and a feather arrow handle; round-corner handle on rectangles.
- Sources: https://capcutguide.com/capcut-masking-tutorial/ ; https://www.techbloat.com/how-to-add-mask-in-capcut.html
- Status: MISSING
- CreatorLand: src/renderer/src/features/mask/MaskOverlay.tsx draws only a dashed outline for parametric shapes; interactive editing exists only for the pen tool. Position/size/feather require typing numbers.
- Approach: Add a mask-edit gizmo in MaskOverlay reusing `maskUnitToCanvas`/`canvasToMaskUnit` and canvasEdit `resizeBox`/rotate math (already used for layers): body drag → center, handles → width/height, rotate knob, feather arrow (distance → feather), corner dot → roundness; all through `setAnimatable` with a mergeKey per gesture.
- Deps: canvasEdit.ts | Complexity: M | Priority: P1
- Acceptance: Dragging the mask on the preview moves `visual.mask.centerX/Y` (keyed if animated), one undo step per drag; feather arrow drag changes feather and the render.

### MK-011 Pen / custom mask with bezier and path keyframes
- CapCut: Custom (pen) mask on newer desktop builds.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Pen tool (MaskOverlay pen mode, core/mask/penOps.ts), path keyframes morph; e2e.
- Deps: — | Complexity: — | Priority: P2
- Acceptance: covered.

### MK-012 Auto cutout (remove background on video)
- CapCut: Remove BG > Auto removal for people (and general subjects), processed in the background; toggle off restores.
- Sources: https://www.capcut.com/resource/how-to-remove-background-in-capcut ; https://www.capcut.com/resource/how-to-remove-green-screen-in-capcut
- Status: PARTIAL
- CreatorLand: AI tab Remove background (src/renderer/src/features/ai/aiActions.ts `removeBackground` → cutout job → VP9-alpha WebM, replaces `mediaId`), person-only MODNet optional download with person-focused crop passes (main/ai/personMatte.ts). Gaps: people only; dark hair vs dark background dropped; no toggle to switch back (undo only); not a clip property.
- Approach: (1) Store `clip.cutout {enabled, model, mediaIdOriginal}` so it toggles like CapCut; (2) add a general-object model option (u2net / ISNet / BiRefNet-lite ONNX); (3) temporal smoothing of mattes (EMA guided by flow) to cut flicker.
- Deps: AI worker | Complexity: M | Priority: P1
- Acceptance: Toggle off/on swaps original/cutout without re-running; a dog clip gets a usable matte with the general model.

### MK-013 Cutout edge refinement (feather, shrink/expand, smooth)
- CapCut: After cutout, edge options (feather/stroke) to clean halos.
- Sources: https://www.capcut.com/resource/how-to-remove-green-screen-in-capcut
- Status: MISSING
- CreatorLand: Cutout result is baked into the WebM alpha; no matte edge controls (mask Expand only applies to shape masks).
- Approach: Add `visual.matte {choke, feather}` applied in the GPU/CPU processor to the layer's alpha (erode/dilate via min/max pass + Gaussian on alpha, reusing blur.ts passes); works for chroma key and cutouts alike.
- Deps: core/effects/passes.ts | Complexity: M | Priority: P2
- Acceptance: Choke 2 px removes a 1 px green fringe on a keyed test image; GPU = CPU.

### MK-014 Custom cutout (brush / smart select)
- CapCut: Custom removal: Smart brush, brush, eraser on a frame; propagates through the video.
- Sources: general knowledge
- Status: EXTERNAL
- CreatorLand: none (no brush tool anywhere).
- Approach: Click/brush prompts → SAM-family model (MobileSAM/EfficientSAM ONNX, Apache-2.0) for the keyframe; propagate with SAM2-tiny (Apache-2.0, heavier) or XMem-style tracking; or use the existing player tracker to re-prompt each frame. Brush/eraser UI as an overlay on the preview writing a per-frame matte.
- Deps: MK-012, AI worker | Complexity: L | Priority: P2
- Acceptance: Clicking a racket in one frame yields a matte of the racket in the following 2 s with IoU ≥ 0.8.

### MK-015 Cutout stroke / outline styles
- CapCut: Stroke styles around a cutout subject (solid outline, glow, dashed, offset shadow).
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Effects → Body: Body Outline, Body Aura, Silhouette on any transparent layer (core/effects/kernels, e2e); no dashed/offset-shadow/multiple-stroke styles.
- Approach: Extend body-outline kernel params (offset X/Y, dash) or add "stroke" kernels sharing the SDF approach in core/mask/sdf.ts.
- Deps: effects | Complexity: S | Priority: P3
- Acceptance: Offset-shadow stroke draws a copy of the silhouette shifted by the set offset only outside the subject.

### MK-016 Replace background after cutout / green screen
- CapCut: Put any clip/image/colour on the track below the cutout.
- Sources: https://www.capcut.com/resource/how-to-use-green-screen-on-capcut
- Status: FULL
- CreatorLand: Track layering + chroma/cutout alpha.
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.

### MK-017 Multiple masks per clip
- CapCut: Single mask per clip historically; workaround by duplicating. (Unconfirmed whether 2025 builds allow several.)
- Sources: general knowledge (unconfirmed)
- Status: MISSING
- CreatorLand: `VisualProps.mask` is a single Mask.
- Approach: `masks?: Mask[]` with add/subtract/intersect modes combined in maskRaster coverage; keep `mask` as first for migration (fillOptionalDefaults).
- Deps: core/mask, maskRaster | Complexity: M | Priority: P3
- Acceptance: Two ellipse masks with Add show both holes; Subtract cuts one out of the other; GPU = CPU.

### MK-018 Mask on adjustment layers / effect regions
- CapCut: Adjustment layers and effects can be masked to an area.
- Sources: https://www.capcut.com/create/clipping-masks-video-effects-adjustments
- Status: FULL
- CreatorLand: Adjustment layer mask (adjustment.e2e), blur region masks with tracking (blurregion.e2e).
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.

### MK-019 Mask follows motion tracking
- CapCut: Mask animated via keyframes; tracking on effects/text only.
- Sources: https://capcutguide.com/capcut-masking-tutorial/
- Status: PARTIAL
- CreatorLand: Blur-region masks follow a track (core/timeline/blurRegion.ts); ordinary clip masks can only be keyframed by hand.
- Approach: Generalise the blur-region track link to any clip's `visual.mask.centerX/Y` (generated keys like `trackingLink` in core/tracking/attach.ts).
- Deps: tracking | Complexity: S | Priority: P2
- Acceptance: A circle mask linked to a tracked ball stays centred on it in export.

### MK-020 Track matte (alpha/luma matte from another layer)
- CapCut: Not a native CapCut feature (done with text masks / overlays); common in Premiere/AE.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Text mask exists (shape 'text'), but no "use layer above as matte".
- Approach: `visual.matte {sourceClipId, mode: alpha|luma, invert}`; compositor renders the matte layer to a scratch canvas and uses its alpha/luma as coverage (destination-in), CPU twin; matte layer hidden.
- Deps: compositor, maskRaster | Complexity: M | Priority: P3
- Acceptance: Video matted by a text clip above shows video only inside letters, animated text animates the matte.

### MK-021 Luma key
- CapCut: Not in CapCut (only via blend modes); common in other editors.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: none.
- Approach: Chroma-key sibling kernel keyed on luminance (threshold, softness, invert) in the same layer processor.
- Deps: MK-005 | Complexity: S | Priority: P3
- Acceptance: Black background of a light-leak clip becomes transparent at threshold 0.1.

### MK-022 Auto face mosaic / blur faces
- CapCut: Effect "Face mosaic"/auto face blur tracks faces.
- Sources: https://www.capcut.com/resource/how-to-blur-videos-in-capcut
- Status: EXTERNAL
- CreatorLand: Manual blur region + tracking only.
- Approach: Face detector (BlazeFace / YuNet ONNX, MIT/Apache, <1 MB) per frame in analysis worker → one blur region per face track with generated keyframes.
- Deps: VE-037, tracking | Complexity: M | Priority: P2
- Acceptance: Two faces in a test clip are both blurred in ≥95% of frames.

### MK-023 Rounded corners on layers (PiP)
- CapCut: Rectangle mask round corners commonly used for rounded PiP.
- Sources: https://capcutguide.com/capcut-masking-tutorial/
- Status: FULL
- CreatorLand: `visual.cornerRadius` (Style section) plus rectangle mask roundness; e2e corners pixel check.
- Deps: — | Complexity: — | Priority: P2
- Acceptance: covered.

### MK-024 Spotlight / background dim around subject
- CapCut: Body effects "Spotlight" style.
- Sources: general knowledge
- Status: FULL
- CreatorLand: AI tab Spotlight body effect (bodyEffects.ts); e2e with stand-in model; quality depends on MODNet.
- Deps: MK-012 | Complexity: — | Priority: P3
- Acceptance: covered.

### MK-025 Mask/compositing parity in fast export
- CapCut: n/a (internal).
- Sources: general knowledge
- Status: FULL
- CreatorLand: Masks, blend, chroma rendered by the app compositor; fast export splices rendered windows (CHECKLIST §14); mask PNG export = render.
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.
