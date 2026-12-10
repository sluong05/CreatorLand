## Transitions and animations

### TR-001 Transition library panel (categories, animated thumbnails)
- CapCut: The Transitions tab lists hundreds of transitions in categories (Trending, Basic, Camera, Blur, Light, Glitch, Slide, Wipe, Mask, Split, 3D, Social…), with an animated preview on hover and a download-on-first-use model.
- Sources: https://www.capcut.com/help/transitions-in-capcut ; https://www.tourboxtech.com/en/news/capcut-transitions.html
- Status: FULL
- CreatorLand: `src/renderer/src/features/effects/TransitionsTab.tsx` with 8 categories (`core/effects/transitions.ts` TRANSITION_CATEGORIES), 45 transitions, cards animate on hover using frames from the user's two clips at the cut (`liveThumbs.ts useTransitionFrames`). All local, no download.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Hovering a card animates it with the real cut frames; clicking applies it (e2e effects).

### TR-002 Basic transitions (dissolve, dip to black/white, flash, blur)
- CapCut: The Basic category includes Mix/Dissolve, Black fade, White flash, Blur and Flash.
- Sources: general knowledge; https://www.capcut.com/help/transitions-in-capcut
- Status: FULL
- CreatorLand: `cross-dissolve`, `fade-black`, `fade-white`, `flash`, `blur` in `core/effects/transitions.ts` and `composition/resolve.ts transitionStyle`. Unit and e2e tested (CHECKLIST §9–11).
- Deps: none | Complexity: S | Priority: P0
- Acceptance: At the transition midpoint the frame is a blend of A and B; at the endpoints only A or only B shows.

### TR-003 Slide, push, wipe and whip transitions
- CapCut: Slide and Wipe categories have directional pushes, slides, wipes and whip pans in four directions.
- Sources: general knowledge
- Status: FULL
- CreatorLand: slide ×4, push ×4, wipe ×4, whip ×2, diagonal, blinds and clock in `extendedTransitionStyle` (`core/effects/transitions.ts`).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Push-left moves A out to the left while B enters from the right.

### TR-004 Zoom and camera-move transitions (zoom in/out, pull in, spin, zoom punch)
- CapCut: Camera/Zoom transitions (Pull in, Pull out, Zoom, Rotate, Spin, Shake zoom) are the most-used social transitions.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: zoom, zoom-in, zoom-out, dissolve-zoom, spin and zoom-punch (shader) are present. Missing: camera-shake transition, "pull in/out" with motion blur, rotation-with-blur (twist), 3D swing.
- Approach: Add styles to `extendedTransitionStyle` that combine `scaleMul`, `rotation` and the existing `motion-blur` and `zoom-blur` effects in `effects[]` (as whip does). Add a `shake` transition that reuses `effectMotion` maths.
- Deps: TR-001 | Complexity: S | Priority: P1
- Acceptance: Each new transition gives only A at p=0 and only B at p=1 (existing unit-test pattern), and GPU and CPU renders agree.

### TR-005 Light, glitch and distort shader transitions
- CapCut: Light (light leak, flash, film burn), Glitch (block, RGB, scan), Distort (ripple, liquid, swirl).
- Sources: general knowledge
- Status: FULL
- CreatorLand: 15 shader transitions in `core/effects/shaderTransitions.ts` (film burn, light leak, ink, luma fade, wind, liquid, ripple, swirl, morph, chromatic split, block glitch, mosaic…), with WebGL2 and CPU twins in `preview/render/transitionBlender.ts`. Tested by e2e on SwiftShader only.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: An exported transition matches the paused preview at ≥39 dB (existing e2e).

### TR-006 Shape and mask transitions (heart, star, circle, split screens)
- CapCut: The Mask category reveals clip B through animated shapes (circle, heart, star, rectangle, stripes), and Split transitions break the frame into panels.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Circle (`iris`), clock, diagonal, blinds and ink are available. There is no heart, star or rectangle iris and no split/strip panel transition, although the mask system already rasterises star, heart and polygon shapes (`core/mask/shapes.ts`).
- Approach: Extend `TransitionStyle.shape.kind` with `mask-shape` and reuse `shapes.ts` coverage through `maskRaster.ts`, scaling the shape by p. For split, use N rectangular reveals with staggered offsets.
- Deps: mask system | Complexity: M | Priority: P2
- Acceptance: In "Heart reveal" at p=0.5, a heart-shaped region shows B and the rest shows A, on both GPU and CPU.

### TR-007 3D transitions (cube, page curl, flip, door)
- CapCut: The 3D category includes Cube, Flip, Page turn and Door open.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: The compositor draws 2D affine Canvas2D layers only. There is no perspective transform.
- Approach: Add shader transitions in `shaderTransitions.ts`, where both textures are already bound, that do the 3D projection per pixel (cube, flip and page curl are standard GLSL transitions), each with a CPU twin.
- Deps: TR-005 | Complexity: M | Priority: P2
- Acceptance: Cube at p=0.5 shows two faces in perspective, and GPU equals CPU within the existing tolerance.

### TR-008 Transition duration control
- CapCut: The transition properties panel has a Duration slider (about 0.1 s up to the clip-length limit). The duration can be changed after the transition is applied by selecting it on the timeline.
- Sources: https://www.capcut.com/help/transitions-not-working
- Status: PARTIAL
- CreatorLand: There is a global slider before applying (0.2–3 s, `TransitionsTab.tsx`). `setTransition` clamps to the shorter clip. To change the duration you must set the slider again and re-click the same transition. There is no per-transition editor.
- Approach: Add a Transition properties panel (see TR-009) with a NumberField bound to `transition.duration` through a new `updateTransition` op in `core/timeline/operations.ts`.
- Deps: TR-009 | Complexity: S | Priority: P0
- Acceptance: Selecting a transition and typing 1.5 s changes only that transition, as one undo step.

### TR-009 Transition shown on the timeline (select, edit, delete)
- CapCut: A transition appears as a small icon/box over the cut on the timeline. Clicking it selects it and opens its properties. Delete removes it, and its edges can be dragged to change the duration.
- Sources: https://www.capcut.com/help/transitions-in-capcut
- Status: MISSING
- CreatorLand: `project.transitions` is never drawn in `features/timeline/*`; a grep for "transition" there finds nothing. **No op or UI removes a transition.** `pruneTransitions` only drops transitions whose clips stop touching. Undo is the only way to remove one, which makes this a functional gap rather than polish.
- Approach: In `ClipView`/`TimelinePanel`, render an overlay chip at each `p.transitions` cut, centred on the cut with its width equal to the duration. Selection state `selection.transitionId` opens the properties panel. Add a `removeTransition(p, id)` op and wire the Delete key and context menu to it. Edge drag calls `updateTransition` with a mergeKey.
- Deps: none | Complexity: M | Priority: P0
- Acceptance: After a transition is applied, a chip is visible on the cut; selecting it and pressing Delete removes it with one undo step; dragging its edge changes the duration.

### TR-010 Apply transition to all cuts
- CapCut: The "Apply to all" button in the transition panel puts the same transition and duration on every cut of the main track.
- Sources: https://filmora.wondershare.com/basic-video-editing/how-to-add-transitions-in-capcut.html
- Status: MISSING
- CreatorLand: Only one cut at a time (`applyTransitionNear`).
- Approach: Add `applyTransitionToAll(p, trackId, type, duration)` that iterates adjacent clip pairs (`setTransition` for each, skipping adjustment and audio clips) as one undo step. Add a button in the transition panel.
- Deps: TR-009 | Complexity: S | Priority: P1
- Acceptance: A track with 5 touching clips gets 4 transitions in one undo step.

### TR-011 Drag a transition from the library onto a cut
- CapCut: Transitions can be dragged from the panel and dropped on a cut. The cut highlights while hovering.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Click only. The click uses the selected clip or the playhead to find the cut (`core/effects/operations.ts cutNear`).
- Approach: Make the cards draggable (the `soundDrag.ts` pattern already exists). The timeline drop handler finds the nearest cut to the pointer within a few pixels and calls `setTransition`.
- Deps: TR-009 | Complexity: S | Priority: P1
- Acceptance: Dropping "Dissolve" near the cut at 5 s adds it there regardless of the playhead.

### TR-012 Transition live preview in the player
- CapCut: Clicking or hovering a transition previews it in the player around the cut.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Hover previews run on the card only. CHECKLIST says "Transitions preview on the card only, not in the player". Effects and filters do preview in the player (`hoverPreview.ts`).
- Approach: In the hover preview, temporarily add the transition to a draft project (as `liveThumbs.ts` does) and loop playback over [cut−d/2, cut+d/2] in the player.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Hovering a card loops the cut window in the player, and leaving restores the exact pixels with no undo entry.

### TR-013 Transitions on overlay / PiP tracks
- CapCut: Transitions work between adjacent clips on any video track.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `setTransition` accepts any two touching clips on the same track. Audio and adjustment clips are rejected.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Two touching clips on an overlay track blend through the transition.

### TR-014 Transitions keep both clips moving (handles)
- CapCut: The transition uses media beyond the cut when available, so the picture keeps playing.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Clip time eases through the window instead of freezing (`composition/resolve.ts` around line 422). e2e `transitions.e2e.cjs`.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Frames advance through the transition window in export.

### TR-015 Transition favourites
- CapCut: A star on a card adds it to Favorites, and a Favorites category lists them.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: No favourites anywhere in the effects, filters or transitions tabs.
- Approach: Add a shared `favorites` set in app settings (renderer localStorage or a main settings file), a star on `Card`/`TransitionCard`, and a "Favorites" category chip. Reuse it for FX-020.
- Deps: FX-020 | Complexity: S | Priority: P3
- Acceptance: A starred transition appears under Favorites after an app restart.

### TR-016 Transition parameters (direction, colour, softness)
- CapCut: Some transitions expose options, for example the dip colour or feather. Most only expose duration.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: The `Transition` model is `{type, duration}` only. Directions are separate types.
- Approach: Add optional `params?: Record<string, number|string>` to `Transition` (an optional field, so no schema bump), read it in `extendedTransitionStyle` and the shader uniforms, and show it in the TR-009 panel.
- Deps: TR-009 | Complexity: S | Priority: P3
- Acceptance: "Dip to colour" with red gives a red midpoint frame.

### TR-017 Transition easing / speed curve
- CapCut: Newer desktop versions let some transitions use an easing curve. Most transitions are fixed.
- Sources: general knowledge (unconfirmed)
- Status: MISSING
- CreatorLand: Progress p is linear (or the style's own ease).
- Approach: Add optional `easing` to `Transition` and map p through `core/animation/bezier.ts` before computing the style.
- Deps: TR-016 | Complexity: S | Priority: P3
- Acceptance: With "Snap" easing, p(0.25) is much less than 0.25.

### TR-018 Clip In animations (video/photo)
- CapCut: The Animation tab has an In category with about 60–100 presets (fade, zoom in/out, slide ×4, rotate, swing, bounce, blur in, shake, flip, wipe…), each with a duration slider and animated thumbnails.
- Sources: https://www.capcut.com/resource/how-to-add-keyframes-in-capcut ; general knowledge
- Status: PARTIAL
- CreatorLand: `AnimationSection.tsx` has a select with 7 In presets (fade, slide ×4, zoom in/out) and a Length field. Presets are procedural in resolve and follow trims. The text-only presets pop, rise and typewriter exist but are not offered for video. Missing: rotate, swing, bounce, blur-in, shake-in, flip, wipe/reveal, the pop/rise presets for visuals, and animated preset thumbnails.
- Approach: Extend `AnimationPreset` with rotate-in, spin-in, swing, bounce-in, blur-in (resolve can set `blur` on the layer style), shake-in, flip-x, wipe-left/right (reuse transition `reveal`), and expose pop/rise. Replace the select with a card grid that reuses the `LibraryGrid`/`PreviewCard` hover preview.
- Deps: TR-019 | Complexity: M | Priority: P1
- Acceptance: Each new preset is invisible or offset at local t=0 and exactly at rest after its duration (unit test), and hovering a card previews it on the clip.

### TR-019 Clip Out animations
- CapCut: An Out category mirrors In, with a duration slider.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: The same 7 presets are available as Out (`AnimRow which="animationOut"`).
- Approach: Same as TR-018.
- Deps: TR-018 | Complexity: S | Priority: P1
- Acceptance: The clip is at rest until clipEnd − duration and fully gone at the end.

### TR-020 Combo animations
- CapCut: The Combo category has whole-clip animations combining motions (for example "Rotate down", "Zoom in and out", "Swing left/right", "Shake 1–3"). They replace In/Out while active, and a slider sets the speed.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: The Loop animation select in `EffectsProperties.tsx` offers 9 sticker-style loops (pulse, bounce, spin, wiggle, float, swing, heartbeat, flicker) with a cycle slider, plus a Ken Burns checkbox. There are no one-shot combo presets, and loops and in/out live in two different panels.
- Approach: Add combo presets to `animations.ts` that use the clip's full duration (not a period). Group In/Out/Combo/Loop under one Animation section with tabs like CapCut's, so all animation lives in one panel.
- Deps: TR-018 | Complexity: M | Priority: P2
- Acceptance: "Zoom in-out" combo scales 1→1.2→1 across the clip, and choosing a combo clears In/Out.

### TR-021 Keyframe animation presets (editable)
- CapCut: Not a CapCut feature as such (CapCut has preset animations plus manual keyframes). CreatorLand adds editable keyframe presets.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `core/animation/presets.ts` (fade, slide, zoom, pan ×4, Ken Burns ×4) writes ordinary keys. Unit and e2e tested.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Applying Ken Burns push-in writes scale/x/y keys that can be edited.

### TR-022 Ken Burns / photo auto-motion
- CapCut: Photos get optional slow zoom presets (Combo/In), and some versions auto-apply "Ken Burns" to photos.
- Sources: general knowledge
- Status: FULL
- CreatorLand: The `ken-burns` loop checkbox plus 4 keyframe variants.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: A photo with Ken Burns scales over the clip in export.

### TR-023 Animation duration handles on the timeline
- CapCut: When a clip has In/Out animations, the clip shows a shaded bar for each one's length. The length can be adjusted by dragging in the panel.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: The timeline shows no indicator of in/out animation spans (`ClipView.tsx`).
- Approach: In `ClipView`, draw translucent ramps at the clip head and tail with widths `animationIn.duration` and `animationOut.duration`. Optionally make them draggable, calling the same set op with a mergeKey.
- Deps: TR-018 | Complexity: S | Priority: P3
- Acceptance: A clip with a 1 s In animation shows a ramp 1 s wide at its start.

### TR-024 Apply animation to multiple clips
- CapCut: Desktop applies to the selected clip. Batch apply is common via copy/paste attributes.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: `AnimRow` writes to one clip.
- Approach: Iterate `selection.clipIds` in the set recipe, or provide this through CO-020 Paste attributes.
- Deps: CO-020 | Complexity: S | Priority: P2
- Acceptance: With 3 photos selected, choosing Fade In sets it on all 3 in one undo step.

### TR-025 Transition and animation preview at the edit (play around)
- CapCut: After adding a transition, CapCut plays a short preview of the region.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Applying only shows a toast.
- Approach: After `applyTransitionHere`, seek to the cut minus d and play for 2d (setting-controlled).
- Deps: TR-012 | Complexity: S | Priority: P3
- Acceptance: Applying a transition with auto-preview on plays the window once and stops.

## Keyframes and motion controls

### KF-001 Keyframe add/remove per property (diamond button)
- CapCut: Each property in the inspector has a diamond that adds or removes a keyframe at the playhead, with prev/next arrows. Changing a value adds a key automatically once the property is animated.
- Sources: https://www.capcut.com/resource/how-to-add-keyframes-in-capcut ; https://www.capcut.com/help/keyframes-in-capcut-pc
- Status: FULL
- CreatorLand: `features/keyframes/AnimatedField.tsx`, `KeyframeButton.tsx`, `core/timeline/keyframeOps.ts toggleKeyframes` (position x+y and scale w+h toggle together). e2e tested.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Clicking ◇ at 2 s then changing X at 4 s animates X between those times.

### KF-002 Keyframable transform, opacity, crop, mask, volume
- CapCut: Position, scale, rotation, opacity, mask, volume and adjustments are keyframable.
- Sources: https://www.capcut.com/resource/how-to-add-keyframes-in-capcut
- Status: FULL
- CreatorLand: `core/animation/properties.ts ANIMATABLE_PROPERTIES`, and the resolver evaluates any numeric path.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Export equals the live preview for keyed position, opacity, scale and brightness (existing e2e).

### KF-003 Keyframable colour adjustments, HSL, wheels, effect params
- CapCut: Adjust sliders and effect parameters are keyframable.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Adjust sliders, HSL and wheels (`COLOR_ANIMATABLE_PATHS`), and `visual.effects.<id>.<param>`. Curves points are not keyframable (CapCut doesn't keyframe curves either).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Keyed HSL animates in export (existing e2e).

### KF-004 Keyframable text properties (font size, colour, letter spacing, outline)
- CapCut: Text clips can keyframe position, scale, rotation and opacity, and in newer versions also colour, font size, stroke and shadow.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Text clips use visual transform and opacity keys. The Text section in `features/text/*` has no `AnimatedField`. Colour values can't be keyed at all because keyframes are numeric only.
- Approach: Add numeric text paths (`text.fontSize`, `text.letterSpacing`, `text.outline.width`, …) to `ANIMATABLE_PROPERTIES` and evaluate them in resolve before `layoutText`. Store colours as keys of a packed RGB channel triple (`text.color.r/g/b`) and recompose them, or add `valueType: 'color'` to keyframes with lerp in linear RGB.
- Deps: text system | Complexity: M | Priority: P2
- Acceptance: Font size keyed 40→80 is 60 at the midpoint, and text colour keyed red→blue is purple at the midpoint.

### KF-005 Keyframable filter intensity and chroma-key params
- CapCut: Filter intensity can be keyframed on filter segments.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: The `Filter intensity` slider in `EffectsProperties.tsx` is a plain Slider. `visual.filter.intensity` is not in the catalog or read through keyframes in resolve.
- Approach: Use `AnimatedField` for `visual.filter.intensity`. In resolve, evaluate it like adjustments. Do the same for `visual.chromaKey.similarity` and `smoothness`.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: Intensity keyed 0→1 fades the filter in, and export matches the preview.

### KF-006 Keyframe interpolation (linear/ease/hold)
- CapCut: Right-click a keyframe for interpolation types, or use the keyframe graph.
- Sources: https://www.capcut.com/resource/how-to-add-keyframes-in-capcut
- Status: FULL
- CreatorLand: easing linear / ease-in / ease-out / ease-in-out / hold / bezier, via `setKeyframeEasing` and the timeline diamond right-click (`ClipKeyframes.tsx`).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Hold keeps the value until the next key (existing e2e pixels).

### KF-007 Keyframe graph / custom easing curves with presets
- CapCut: Keyframe "Graphs" offer preset ease curves (Custom, Ease in/out, Bounce…) and editable handles.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `CurveEditor.tsx` and `core/animation/bezier.ts` provide 10 presets and two draggable handles with overshoot allowed. e2e tested.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: The Snap preset changes the motion timing in export (existing e2e).

### KF-008 Keyframe diamonds on the timeline clip (select, drag, delete)
- CapCut: Diamonds show on the selected clip. They can be clicked to seek, dragged to retime and deleted.
- Sources: https://www.capcut.com/help/keyframes-in-capcut-pc
- Status: FULL
- CreatorLand: `features/timeline/ClipKeyframes.tsx`. Diamonds show only on the selected clip, as in CapCut.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Dragging a diamond moves the key, frame-snapped, in one undo step.

### KF-009 Multi-select keyframes and move together
- CapCut: Diamonds can be shift-selected or box-selected and dragged together.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: `moveKeyframes` takes `refs[]`, and "Move selected keys to playhead" exists but is not e2e tested. The ability to marquee diamonds was not confirmed.
- Approach: Add shift-click and box selection of diamonds in `ClipKeyframes.tsx` that feed `moveKeyframes` with all refs.
- Deps: KF-008 | Complexity: S | Priority: P2
- Acceptance: Shift-selecting 3 diamonds and dragging moves all 3 by the same delta.

### KF-010 Copy / paste keyframes
- CapCut: Keyframes can be copied and pasted (Ctrl+C / Ctrl+V on selected diamonds) to another time or another clip.
- Sources: general knowledge (unconfirmed for desktop)
- Status: MISSING
- CreatorLand: No keyframe clipboard. Clip copy carries keys only as part of the whole clip.
- Approach: Add a keyframe clipboard in the editor store holding `{path, relTime, value, easing}[]`. Paste at the playhead on the selected clip with `addKeyframes` and values. Route through `commands.ts` copy/paste when diamonds are selected.
- Deps: KF-009 | Complexity: S | Priority: P2
- Acceptance: Copying 2 scale keys and pasting on another clip at 3 s creates the same relative animation.

### KF-011 Keyframe shortcut (add at playhead)
- CapCut: A shortcut adds a keyframe to the active property group. Prev/next keyframe navigation is in the panel.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: `commands.ts` has no keyframe command.
- Approach: Add `addKeyframeAll` (toggles keys on the transform group of the selection) and `prevKeyframe`/`nextKeyframe` commands, bindable in the customizable shortcuts.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Pressing the bound key adds position+scale+rotation keys at the playhead.

### KF-012 Keyframe list panel (value, time, interpolation)
- CapCut: No equivalent list. CreatorLand extra.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `KeyframeSection.tsx` lets you edit a key's value and interpolation, delete it, and clear a property.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: Editing a value in the list updates the render.

### KF-013 Motion path visualisation / spatial bezier on canvas
- CapCut: Not shown in CapCut. Pro editors draw the position path on the canvas.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: The canvas overlay (`CanvasOverlay.tsx`) draws no path.
- Approach: Sample `visual.transform.x/y` keys in resolve and draw a polyline with dots in `CanvasOverlay`. Later, allow dragging dots to edit key values.
- Deps: KF-001 | Complexity: M | Priority: P3
- Acceptance: A clip with 3 position keys shows a path through 3 dots on the canvas.

### KF-014 Constant speed change (0.1×–100×) with duration field
- CapCut: The Speed tab → Normal has a 0.1×–100× slider and a Duration field. A "Change pitch" toggle goes with it.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: `SpeedSection.tsx` allows 0.1–10×, with a pitch field and keep-pitch. There is no duration input and no speed above 10×.
- Approach: Raise the `max` to 100 (check `setClipSpeed` and the audio WSOLA limits; mute audio above about 10× as CapCut does). Add a Duration NumberField that computes speed = source span / duration.
- Deps: audio stretch | Complexity: S | Priority: P1
- Acceptance: Typing a duration of 2.0 s on a 10 s clip sets the speed to 5×; 50× is accepted.

### KF-015 Speed curve presets
- CapCut: Curve presets are Montage, Hero, Bullet, Jump cut, Flash in, Flash out, plus Custom.
- Sources: https://www.capcut.com/resource/optical-flow-in-capcut ; general knowledge
- Status: PARTIAL
- CreatorLand: `core/speed/speedCurve.ts` has 8 presets (Hero, Montage, Bullet, Flash in/out, Ramp up/down, Pulse). Missing: Jump cut (fast–slow–fast steps).
- Approach: Add a `jump-cut` preset to `SPEED_PRESETS`.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: Jump cut maps monotonically with exact ends (existing unit pattern).

### KF-016 Custom speed curve editor
- CapCut: Drag beats (points) up and down, add or delete points, Reset.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: `SpeedSection` and `CurveEditor` support dragging and double-click/Alt editing, but point dragging isn't e2e tested (CHECKLIST §19).
- Approach: Add an e2e test for point drag. Also add an explicit "Add/Delete point at playhead" button as CapCut has.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Dragging a point to 0.5× changes the clip duration and frames, with one undo step.

### KF-017 Smooth slow-mo (optical flow / AI frame interpolation)
- CapCut: The "Smooth slow-mo" toggle on clips slowed below 1× uses optical flow (frame interpolation).
- Sources: https://www.capcut.com/resource/optical-flow-in-capcut
- Status: PARTIAL
- CreatorLand: Frame blending only (`SmoothMotionSection.tsx`, CHECKLIST §19 "Frame blending, not optical flow"). Fast objects ghost.
- Approach: Add an "Optical flow" mode computed in main as a cached pre-render: FFmpeg `minterpolate=mi_mode=mci` (offline, slow) or the RIFE ONNX model through the existing AI worker (`src/main/ai/worker.ts`). Write an intermediate file and use it as a source variant like proxies.
- Deps: AI worker, media cache | Complexity: L | Priority: P2
- Acceptance: On a 0.25× moving-ball clip, the in-between frames show one ball (not a double image), and export uses the cached file.
- EXTERNAL note: a local open model exists (RIFE v4 ONNX, MIT). FFmpeg minterpolate works with no model.

### KF-018 Reverse and freeze frame
- CapCut: Reverse button; Freeze inserts a 3 s held frame.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Reverse in the model and `sourceTimeAt`. Freeze is e2e tested (`tests/e2e/freeze.e2e.cjs`).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Freeze frame export holds the exact frame (existing e2e).

### KF-019 Motion tracking (box track, attach text/sticker)
- CapCut: Tracking → draw a box → Track. Other layers (text, stickers) can follow, optionally with size.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `core/tracking/tracker.ts`, `attach.ts`, and `features/motion/TrackingDialog.tsx` / `TrackingSection.tsx`, with followScale. e2e tested.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: A sticker attached to a tracked ball follows it in export (existing e2e).

### KF-020 Tracking with rotation
- CapCut: Some versions of tracking follow rotation as well as position and scale.
- Sources: general knowledge (unconfirmed)
- Status: MISSING
- CreatorLand: Links write x/y and optional scale only (`TRACKED_PATHS`, `TRACKED_SCALE_PATHS`).
- Approach: Estimate in-plane rotation per frame in `tracker.ts` (for example, two-patch or log-polar matching) and write `visual.transform.rotation` keys when "follow rotation" is on.
- Deps: KF-019 | Complexity: M | Priority: P3
- Acceptance: On a synthetic rotating target, the follower's rotation is within 3° of the truth.

### KF-021 Auto person / face tracking (no box)
- CapCut: "Auto reframe" and camera tracking can lock onto the main subject or face automatically.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Follow-cam selects a player by a click (`core/ai/followCam.ts`, `playerTracker.ts`). Auto reframe exists. There is no face lock.
- Approach: Add an optional face detector (BlazeFace or YuNet ONNX, both small and open) in the AI worker to seed the tracker.
- Deps: AI worker | Complexity: M | Priority: P3
- Acceptance: "Follow face" keeps the detected face centred within 10% of canvas width.

### KF-022 Motion blur
- CapCut: The Motion blur toggle or effect blurs movement from keyframed motion, with blur amount and direction settings.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Per-clip shutter-based motion blur that follows keys, animations, shake and transitions, plus speed blur (`MotionBlur`, `preview/render/temporalDraw.ts`). e2e tested. It is not checked on Apple GPUs (CHECKLIST).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: A keyframed box smears in proportion to its speed (existing e2e).

### KF-023 Stabilization
- CapCut: Stabilize with Recommended / Minimal crop / Most stable levels.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `core/stabilize/*` and `features/motion/StabilizeSection.tsx`, including rolling-shutter correction. e2e tested.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Measured jitter drops from 22 px to 0.2 px per frame (existing e2e).

### KF-024 Beat sync / beat markers for animation timing
- CapCut: Auto beat marks on music. Clips and animations snap to beats.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Beat detection, markers and cut-to-beat are FULL. Snapping to beats while dragging is not e2e tested, and beat ticks are not drawn on audio clips (CHECKLIST §19).
- Approach: Draw beat ticks in `ClipView` from `media.beats`, and add e2e coverage of the beat snap.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: A dragged clip snaps to a beat time within one frame.

### KF-025 Ease presets on in/out animations
- CapCut: In/Out animations have a fixed internal easing.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Procedural presets carry their own eases.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: n/a

## Visual effects and filters

### FX-001 Video effects library with categories and search
- CapCut: The Effects tab has Video effects in many categories (Trending, Basic, Party, Retro, Lens, Light, Glitch, Distortion, Bling, Nature, Comic, Frame, Split…) and search.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: `EffectsTab.tsx` offers 33 effects plus 3 body effects (`core/effects/catalog.ts`) in 8 categories, with search and live hover preview in the player. CapCut has thousands, and whole families are missing (see FX-008 to FX-014).
- Approach: Grow the catalog in the families below. Each effect needs a GLSL kernel and a CPU twin in `kernels.ts`.
- Deps: none | Complexity: L | Priority: P1
- Acceptance: Each new effect gives GPU = CPU within the existing tolerance.

### FX-002 Stack, reorder, enable/disable and remove effects on a clip
- CapCut: Effects stack. Each can be hidden or deleted, and the order follows the tracks.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `EffectsProperties.tsx` (checkbox, up/down, remove) and `core/effects/operations.ts`.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Disabling an effect restores the original pixels.

### FX-003 Effect parameters (intensity, speed, etc.) and keyframes
- CapCut: Each effect exposes 1–4 sliders (Intensity, Speed, Range…).
- Sources: general knowledge
- Status: FULL
- CreatorLand: Parameters come from `EffectParamDef` and are keyframable.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Keyed pixelate size changes over time (existing e2e).

### FX-004 Effects as independent timeline segments (effect track) with "Apply to"
- CapCut: A video effect is added as its own segment on an effect track with its own start and length. "Apply to" targets the Main track, all clips (Global) or a specific clip.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Effects attach to a clip for the clip's full length. An adjustment layer (`tests/e2e/adjustment.e2e.cjs`) carries effects over all layers below for any span, which equals "Global". There is no way to drop an effect straight from the library onto the timeline as a timed segment, and no "Apply to: main track only".
- Approach: When an effect is added with nothing selected, or dragged onto empty timeline, create an adjustment clip holding that effect (reuse adjustment placement). Add an "Apply to" option on adjustment clips limiting them to the main track by z-order.
- Deps: adjustment layers | Complexity: M | Priority: P1
- Acceptance: Dragging "VHS" to 3–5 s on empty timeline creates a 2 s adjustment segment that affects only 3–5 s.

### FX-005 Effect live hover preview in the player
- CapCut: Hovering or clicking an effect previews it on the player.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `hoverPreview.ts`, e2e `livepreview.e2e.cjs`.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Pixels return exactly after the pointer leaves.

### FX-006 Colour, retro and film effects (B&W, sepia, VHS, old film, grain, scanlines)
- CapCut: The Retro and Film categories.
- Sources: general knowledge
- Status: FULL
- CreatorLand: grayscale, sepia, invert, posterize, threshold, duotone, solarize, hue cycle, film grain, scanlines, VHS, old film, TV static, halftone.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Existing e2e (GPU = CPU).

### FX-007 Light and glow effects (light leak, glow, strobe, vignette)
- CapCut: The Light category.
- Sources: general knowledge
- Status: FULL
- CreatorLand: light-leak, strobe, glow (bloom), vignette.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Existing e2e.

### FX-008 Lens flare, bokeh, light rays, sparkle particles
- CapCut: The Lens/Bling categories include lens flare, bokeh lights, star sparkle, glitter and light rays.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: There are no particle or flare effects.
- Approach: Add procedural GLSL kernels (seeded hash-based particles and flare ghosts along a line), animated by `t` like `tv-static`, with CPU twins.
- Deps: FX-001 | Complexity: M | Priority: P2
- Acceptance: Sparkle is deterministic for a given t (same pixels on preview and export).

### FX-009 Nature / weather particles (snow, rain, confetti, hearts, fire)
- CapCut: Nature and Party effects (snow, rain, confetti, falling hearts, fireworks).
- Sources: general knowledge
- Status: MISSING
- CreatorLand: None. Stickers (60 vector) can partly substitute.
- Approach: Add procedural particle kernels (grid-cell hashed sprites falling with t) in `kernels.ts`, with density, speed and size params.
- Deps: FX-001 | Complexity: M | Priority: P2
- Acceptance: Snow falls downward between t and t+1 s, and the output is deterministic.

### FX-010 Distortion and lens effects (fisheye, swirl, wave, mirror, kaleidoscope)
- CapCut: The Lens and Distortion categories.
- Sources: general knowledge
- Status: FULL
- CreatorLand: bulge (fisheye), swirl, wave, mirror, kaleidoscope, pixelate.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Existing e2e.

### FX-011 Glitch effects (RGB split, block glitch, chromatic)
- CapCut: The Glitch category with many variants.
- Sources: general knowledge
- Status: FULL
- CreatorLand: glitch, rgb-split, plus block-glitch and chromatic-split transitions.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Existing e2e.

### FX-012 Split-screen / multi-screen effects (2, 3, 4, 9 panels)
- CapCut: Split effects tile the clip into 2, 3, 4, 6 or 9 copies, and Layout splits combine clips.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Mirror and kaleidoscope exist. There is no N-way tile effect and no layout template; a grep for "split screen" finds nothing.
- Approach: Add a `tile` effect kernel (uv = fract(uv × n), params rows/cols/gap). For multi-clip layouts, use a template that places N clips with crop and transform (`core/templates`).
- Deps: FX-001 | Complexity: S | Priority: P2
- Acceptance: A 2×2 tile shows 4 identical quarter-size copies.

### FX-013 Frame and border effects (cinematic bars, film frame, letterbox open/close)
- CapCut: Frame effects include cinematic letterbox bars that open and close, film frames and vintage borders.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: No letterbox effect. A rectangle shape or mask can approximate it by hand.
- Approach: Add a `letterbox` kernel (bar height, colour, open/close animation param) and an "Opening/Closing bars" In/Out animation.
- Deps: FX-001 | Complexity: S | Priority: P2
- Acceptance: At 2.35:1 on a 16:9 canvas, the bars cover the expected rows exactly.

### FX-014 Camera shake, zoom pulse and other motion effects
- CapCut: Shake (several variants) and zoom pulse (beat-style "Zoom lens").
- Sources: general knowledge
- Status: FULL
- CreatorLand: The `shake` and `zoom-pulse` motion effects (`animations.ts effectMotion`).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Existing e2e.

### FX-015 Blur effects (Gaussian, zoom, directional)
- CapCut: Blur, radial/zoom blur, motion blur.
- Sources: general knowledge
- Status: FULL
- CreatorLand: gaussian-blur, zoom-blur, motion-blur in `core/effects/blur.ts`. e2e `blur.e2e.cjs`.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Existing e2e.

### FX-016 Stylize (sketch/edge, emboss, comic, cartoon, oil paint)
- CapCut: Comic and Art effects (cartoon, sketch, oil paint, watercolour).
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: edge-detect (sketch), emboss and threshold (comic B&W) exist. Missing: cartoon/toon (posterize plus edges), oil paint (Kuwahara) and watercolour.
- Approach: Add a Kuwahara kernel and a toon kernel combining existing posterize and edge passes in `passes.ts`.
- Deps: FX-001 | Complexity: M | Priority: P3
- Acceptance: GPU = CPU on a test frame.

### FX-017 Body effects (outline, aura, silhouette, afterimage)
- CapCut: The Body effects category (body outline, neon edge, afterimage, clone, flame body), which uses person segmentation.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Effects → Body (Outline, Aura, Silhouette) for layers with alpha, plus the AI tab's Player outline/aura/spotlight/background blur/trail using MODNet (`core/effects/bodyEffects.ts`). Real-model quality has only been checked on a couple of clips. Clone and flame are missing.
- Approach: Add Clone (offset cutout copies) and Flame (noise-advected aura) as body presets that reuse the cutout layer builder.
- Deps: MODNet cutout | Complexity: M | Priority: P2
- Acceptance: "Clone ×3" creates 3 grouped cutout layers trailing the subject.

### FX-018 Face retouch / beauty (smooth skin, whiten teeth, eye brighten, face reshape)
- CapCut: The Retouch panel has Smooth, Whiten, Sharpen, Teeth, Eye bags and reshape sliders (slim face, eyes, nose, jaw), plus Makeup presets. All are face-landmark driven.
- Sources: https://www.capcut.com/tools/face-retouching ; https://www.capcut.com/resource/face-editor-for-video
- Status: EXTERNAL
- CreatorLand: None. CHECKLIST §18 lists it as out of scope.
- Approach: Smooth skin needs only a skin mask, so start there: an HSV/YCbCr skin-tone mask combined with a bilateral or surface blur kernel (no model). For reshape and makeup, add MediaPipe Face Mesh/FaceLandmarker (Apache-2.0, small ONNX/TFLite) in the AI worker, cache landmarks per frame, and apply a mesh warp kernel.
- Deps: AI worker | Complexity: L | Priority: P1
- Acceptance: Smooth at 50% lowers the high-frequency energy inside the face region by at least 30% and leaves the background unchanged.

### FX-019 Body reshape (slim body, longer legs)
- CapCut: Body retouch sliders driven by pose detection.
- Sources: https://www.capcut.com/resource/face-slimming-filters
- Status: EXTERNAL
- CreatorLand: None.
- Approach: Run MoveNet or MediaPipe Pose (open, local) for keypoints, then apply a liquify warp kernel. Low value for the tennis/creator use case.
- Deps: AI worker | Complexity: L | Priority: P3
- Acceptance: With "Longer legs" at 30%, the ankle keypoint moves down and the head stays fixed.

### FX-020 Effect favourites / recently used
- CapCut: A star marks favourites, and a Favorites tab lists them in Effects, Filters and Transitions.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: None.
- Approach: Same mechanism as TR-015 (a shared settings set plus a category chip).
- Deps: TR-015 | Complexity: S | Priority: P3
- Acceptance: Favourites persist across restarts.

### FX-021 Filters library with intensity
- CapCut: The Filters tab has categories and an Intensity slider. A filter can be its own segment or applied to a clip.
- Sources: https://www.capcut.com/resource/capcut-color-grading
- Status: FULL
- CreatorLand: 48 looks in 9 categories (`core/effects/filters.ts`), intensity slider, search, hover preview.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Existing e2e (5 filters via the UI, GPU = CPU).

### FX-022 Filter as a timeline segment / applied to multiple clips
- CapCut: Dragging a filter to the timeline creates a filter segment covering the clips below.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: A filter applies to all selected clips (`setFilterOnSelection`), and adjustment layers take filters. There is no direct drag-to-timeline creation.
- Approach: Same as FX-004 (dropping a filter creates an adjustment clip with that filter).
- Deps: FX-004 | Complexity: S | Priority: P2
- Acceptance: Dropping "Warm Stock" over empty timeline creates an adjustment segment with that filter.

### FX-023 Video denoise / image enhance (quality)
- CapCut: "Enhance image quality" / "Reduce image noise" toggles on video clips, plus AI upscaling.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: No video denoise. Audio denoise exists.
- Approach: Pre-render a denoised cached variant with FFmpeg `hqdn3d` or `nlmeans` (no model) as a source variant, like proxies, and use it in preview and export. Real-ESRGAN ONNX (BSD) could do upscaling.
- Deps: media cache | Complexity: M | Priority: P2
- Acceptance: Noise std on a flat patch drops by at least 40% and export uses the cached variant.

### FX-024 Remove flicker (deflicker)
- CapCut: Desktop "Remove flicker" for lights and timelapse.
- Sources: https://www.capcut.com/resource/capcut-color-grading
- Status: MISSING
- CreatorLand: None.
- Approach: Use a cached pre-render with FFmpeg `deflicker` (mode pm, size 5), or a per-frame gain computed from luma means written as brightness keyframes (fully parametric, keeps parity).
- Deps: FX-023 | Complexity: S | Priority: P3
- Acceptance: The frame-to-frame std of mean luma on a 50 Hz flicker clip drops by at least 70%.

### FX-025 Relight (AI lighting)
- CapCut: Desktop "Relight" adds a virtual light source or relights a face.
- Sources: https://www.capcut.com/resource/capcut-color-grading
- Status: EXTERNAL
- CreatorLand: None.
- Approach: For a cheap version without a model, use a radial gradient light (masked exposure/colour lift) with the subject matte as a multiplier. True relighting needs depth or normals (Depth-Anything ONNX, Apache-2.0).
- Deps: MODNet, mask | Complexity: M | Priority: P3
- Acceptance: The light position and intensity are keyframable and export matches the preview.

### FX-026 AI style effects (anime, cartoonize, AI art)
- CapCut: AI effects (AI anime, style transfer) run in the cloud.
- Sources: general knowledge
- Status: EXTERNAL
- CreatorLand: None.
- Approach: Run AnimeGANv2 ONNX (MIT, about 8 MB) per frame in the AI worker into a cached rendered file. It is slow but local.
- Deps: AI worker | Complexity: L | Priority: P3
- Acceptance: A 5 s clip converts and plays back from the cache.

### FX-027 Chroma key
- CapCut: Chroma key with a colour picker, intensity, shadow and edge; also Remove background.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `ChromaKey` (colour, similarity, smoothness, spill). e2e pixel tested.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Existing e2e.

### FX-028 Background removal (auto cutout)
- CapCut: "Remove background" (auto) and "Custom removal" with a brush.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: MODNet people only (CHECKLIST §5–6 and §18). There is no brush refine and no non-person objects.
- Approach: Add a refine brush that paints add/subtract strokes into a per-clip matte overlay. Add an optional general-object model (u2net or BiRefNet-lite ONNX).
- Deps: AI worker | Complexity: L | Priority: P2
- Acceptance: A brush stroke restores a dropped region across the frames where it is applied.

### FX-029 Effects on Mac GPU parity
- CapCut: n/a (CapCut runs natively).
- Sources: n/a
- Status: PARTIAL
- CreatorLand: All shader effects, transitions and half-float blur were verified on SwiftShader only (CHECKLIST "Effects/transitions checked on a real Mac GPU 🟡").
- Approach: Run the effects e2e on the macOS CI runner (Metal via ANGLE) and compare GPU against CPU.
- Deps: CI | Complexity: S | Priority: P1
- Acceptance: The effects e2e passes on the macOS runner.

### FX-030 Effect applied to text/stickers
- CapCut: Effects can apply to text and sticker clips through "Apply to".
- Sources: general knowledge
- Status: FULL
- CreatorLand: `needSelection` accepts video, photo, sticker or text clips.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: Glitch applied to a title distorts the title.

## Color correction and grading

### CO-001 Basic Adjust: exposure, brightness, contrast, saturation, temperature, tint, highlights, shadows
- CapCut: The Adjust → Basic sliders.
- Sources: https://www.capcut.com/resource/capcut-color-grading ; https://filmora.wondershare.com/advanced-video-editing/how-to-color-grade-video-in-capcut.html
- Status: FULL
- CreatorLand: `ColorAdjustments` and `features/keyframes/AdjustSection.tsx`, all keyframable. Only brightness is individually pixel-tested (CHECKLIST 🟡 note); the rest share the same pass.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Existing e2e brightness. Recommended: one pixel test per slider.

### CO-002 Vibrance
- CapCut: Adjust has a Vibrance slider (saturation weighted toward muted colours).
- Sources: https://filmora.wondershare.com/advanced-video-editing/how-to-color-grade-video-in-capcut.html
- Status: MISSING
- CreatorLand: The internal filter `Grade` supports `vibrance` (`core/effects/filters.ts`), but it is not exposed in `ADJUSTMENTS`.
- Approach: Add `vibrance` to `ColorAdjustments` (optional, filled by migrations `fillOptionalDefaults`) and to `ADJUSTMENTS`, reusing the filter grade's maths in the pixel pass (GLSL plus CPU).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Vibrance +50% raises a low-saturation pixel's saturation more than a high-saturation pixel's; GPU = CPU.

### CO-003 Whites and Blacks
- CapCut: Adjust → Lightness has Whites and Blacks sliders.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: None.
- Approach: Add two optional adjustment fields that apply a soft-knee remap of the top and bottom luma ranges in the same shader pass.
- Deps: CO-002 | Complexity: S | Priority: P2
- Acceptance: Blacks −50% maps luma 0.1 to below 0.07 and leaves luma 0.5 within 0.01.

### CO-004 Brilliance / Light sensation and Clarity
- CapCut: The "Light sensation" (brilliance) and Clarity (local contrast) sliders.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Sharpen exists. There is no clarity or local contrast.
- Approach: Clarity = an unsharp mask with a large radius on luma, reusing the Gaussian pass from `blur.ts`. Brilliance = adaptive midtone lift.
- Deps: blur pass | Complexity: M | Priority: P2
- Acceptance: Clarity +50% raises local contrast in an edge region without shifting mean luma by more than 1%.

### CO-005 Fade and Grain in Adjust
- CapCut: Adjust → Effects has Fade (lifts blacks) and Grain/Particles.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Grain exists as the `film-grain` effect. Fade exists only inside filter grades and is not exposed in Adjust.
- Approach: Expose `fade` as an adjustment, reusing the filter grade maths.
- Deps: CO-002 | Complexity: S | Priority: P3
- Acceptance: Fade 30% raises pure black to about 0.1.

### CO-006 Blur, sharpen, vignette in Adjust
- CapCut: Sharpen and Vignette appear under Adjust → Effects.
- Sources: general knowledge
- Status: FULL
- CreatorLand: The `blur`, `sharpen` and `vignette` adjustments.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Existing (blur e2e).

### CO-007 HSL (8 colours × hue/saturation/luminance)
- CapCut: The HSL tab has 8 colour swatches with H, S and L sliders.
- Sources: https://www.capcut.com/resource/capcut-color-grading
- Status: FULL
- CreatorLand: `ColorSection.tsx` and `core/effects/colorGrade.ts HSL_HUES`, keyframable. e2e `color.e2e.cjs`.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Existing e2e.

### CO-008 Curves (luma + R/G/B)
- CapCut: The Curves tab with a point editor.
- Sources: https://www.capcut.com/create/curves-adjustment-tone-contrast-video-editing
- Status: FULL
- CreatorLand: Master and RGB curves with a point editor and per-channel reset. e2e tested.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Existing e2e.

### CO-009 Colour wheels (shadows/midtones/highlights + offset)
- CapCut: The Color wheels tab has Lift/Gamma/Gain-style wheels with a brightness slider each. Desktop also shows a global Offset wheel.
- Sources: https://filmora.wondershare.com/advanced-video-editing/how-to-color-grade-video-in-capcut.html
- Status: PARTIAL
- CreatorLand: Lift, gamma and gain wheels with luma, keyframable (`WHEELS`). There is no Offset wheel.
- Approach: Add `offset` to `ColorWheels` (optional), add one to the coefficients in `wheelCoefficients`, and add a fourth wheel to the UI.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: Offset toward blue adds the same delta to all luma levels.

### CO-010 LUT import (.cube, .3dl) with intensity
- CapCut: Adjust → LUT imports .cube and .3dl files and has an intensity slider. It is separate from Filters, so both can be applied.
- Sources: https://filmora.wondershare.com/advanced-video-editing/how-to-color-grade-video-in-capcut.html
- Status: PARTIAL
- CreatorLand: .cube 3D import (`core/effects/lut.ts`). 1D .cube is rejected and .3dl is unsupported. The LUT shares the single `visual.filter` slot with built-in filters, so a clip can't have a LUT and a filter at the same time without an adjustment layer.
- Approach: Add a `.3dl` parser and 1D .cube support (expand to 3D). Add `visual.lut?: FilterRef` as a second slot, applied before the filter in the pixel pass (the LUT texture path already exists).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: A clip with a LogC→709 .3dl LUT and the "Warm Stock" filter renders both, and GPU = CPU.

### CO-011 LUT management (list, rename, delete imported LUTs)
- CapCut: Imported LUTs are listed and can be deleted.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Imported LUTs show as user packs in `FiltersTab.tsx`/`lutStore.ts`. No rename or delete UI was found.
- Approach: Add a context menu on user LUT cards (Delete/Rename) through library IPC.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: Deleting a LUT removes it from the list, and clips using it show "LUT unavailable".

### CO-012 Auto adjust (one-click auto colour/exposure)
- CapCut: "Auto adjust" (an AI toggle with intensity) corrects exposure, white balance and contrast automatically.
- Sources: https://filmora.wondershare.com/advanced-video-editing/how-to-color-grade-video-in-capcut.html
- Status: MISSING
- CreatorLand: None.
- Approach: Analysis only, no model. Sample N frames through the existing frame grab, compute the luma histogram percentiles (0.5% and 99.5%) and gray-world means, and write exposure, contrast, temperature and tint (and whites/blacks) into the adjustment fields with an intensity factor. The result is ordinary editable sliders, so parity is automatic.
- Deps: CO-003 | Complexity: M | Priority: P1
- Acceptance: On an underexposed, blue-cast test clip, Auto brings mean luma to 0.45±0.05 and R/B means within 5%.

### CO-013 Colour match (match clip to reference clip/frame)
- CapCut: "Color match" picks a reference clip or frame and matches the colour and tone of the selected clip to it.
- Sources: https://capcut.com/tools/match-color-with-ai ; https://filmora.wondershare.com/advanced-video-editing/how-to-color-grade-video-in-capcut.html
- Status: MISSING
- CreatorLand: None.
- Approach: Reinhard-style statistics transfer in Lab: compute the mean and std per channel of the source and reference frames, solve for lift, gamma, gain and saturation (or bake a 33³ LUT into the `visual.lut` slot from CO-010). Add the UI in ColorSection: "Match to… (pick clip at playhead)", with intensity.
- Deps: CO-010 | Complexity: M | Priority: P1
- Acceptance: After matching, the Lab channel means of the source frame are within 3 units of the reference's.

### CO-014 Video scopes (waveform, RGB parade, vectorscope, histogram)
- CapCut: Newer desktop builds offer scopes in the viewer. Unconfirmed for CapCut; standard in pro editors.
- Sources: general knowledge (unconfirmed)
- Status: MISSING
- CreatorLand: None.
- Approach: A panel that reads the preview canvas (or a downscaled `renderExact` frame) at about 10 Hz and computes histogram, waveform, parade and vectorscope in a worker on a ≤256 px image, drawn with Canvas2D.
- Deps: preview renderer | Complexity: M | Priority: P2
- Acceptance: A pure red frame puts the vectorscope dot at the red target and the parade shows R=1 and G=B=0.

### CO-015 Save adjustment preset / My presets
- CapCut: "Save preset" in Adjust stores the current adjust, HSL, curves and wheels to My presets for reuse.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: None.
- Approach: Serialise `{adjustments, color, filter, lut}` to the app data folder (pattern from the templates store in `src/main/templates`). Add a "Presets" list in ColorSection that applies one through an op.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: A saved preset applied to a clip in another project reproduces identical pixels.

### CO-016 Apply adjustments to all clips
- CapCut: The "Apply to all" button in the Adjust panel copies the current settings to every clip on the main track.
- Sources: https://filmora.wondershare.com/advanced-video-editing/how-to-color-grade-video-in-capcut.html
- Status: MISSING
- CreatorLand: Workaround: an adjustment layer with "Cover whole video". Nothing copies per-clip settings.
- Approach: Add a button that copies `visual.adjustments`/`color` (without keyframes, or rebased) to all video clips on the track in one undo step.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: After Apply to all, every main-track clip has identical adjustments.

### CO-017 Reset per section and per slider
- CapCut: Each tab has Reset, and double-clicking a slider resets it.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Reset adjustments, Reset colour, per-curve reset, and double-click to reset a wheel (`ColorSection.tsx`, `AdjustSection.tsx`).
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Reset restores neutral pixels.

### CO-018 Before/after compare toggle
- CapCut: A toggle (eye icon) switches adjust effects on and off to compare.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: No bypass or compare control for colour.
- Approach: A preview-only flag in previewSettings that skips adjustments, colour, filter and LUT in `layerLook` for the selected clip (no project change). Optionally add a split-screen wipe.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Holding the compare button shows the ungraded pixels, and releasing it restores them with no undo entry.

### CO-019 Adjustment layer (grade multiple clips)
- CapCut: The "Adjustment" track, where Adjust applies to everything below it.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Adjustment layers (`tests/e2e/adjustment.e2e.cjs`).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Existing e2e.

### CO-020 Copy / paste attributes (adjust, filter, effects, animation)
- CapCut: Right-click → Copy attributes, then Paste attributes with a checklist (Adjust, Filter, Effects, Animation, Speed, Volume…).
- Sources: general knowledge
- Status: MISSING
- CreatorLand: No attribute clipboard (`commands.ts` has only clip copy/paste).
- Approach: Add `copyAttributes` (snapshot of the selected clip's visual and audio groups) and `pasteAttributes(groups[])` op applied to all selected clips, with a dialog of checkboxes. Add context menu items and shortcuts (⌘⌥C / ⌘⌥V).
- Deps: none | Complexity: M | Priority: P0
- Acceptance: Pasting only "Adjust + Filter" onto 3 clips changes those fields and keeps their transforms, in one undo step.

### CO-021 Masked / selective grading
- CapCut: Grading applies to a masked region using an adjustment layer plus a mask.
- Sources: https://filmora.wondershare.com/advanced-video-editing/how-to-color-grade-video-in-capcut.html
- Status: FULL
- CreatorLand: Adjustment layers take masks (e2e covers the mask).
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Existing e2e.

### CO-022 Skin tone protection
- CapCut: A toggle in Adjust/HSL keeps skin hues stable while saturation or HSL changes. Unconfirmed.
- Sources: general knowledge (unconfirmed)
- Status: MISSING
- CreatorLand: None.
- Approach: Weight saturation, vibrance and HSL deltas by (1 − skinMask(hue≈20–50°, moderate saturation)) in the shader.
- Deps: CO-002 | Complexity: S | Priority: P3
- Acceptance: With protection on, saturation +100% leaves a skin-tone pixel within 5% of its original saturation.

### CO-023 White balance eyedropper
- CapCut: Pick a neutral point to set temperature and tint. Unconfirmed in CapCut; common in editors.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: No eyedropper. The chroma key colour picker is a plain colour input.
- Approach: Click on the preview to sample the frame pixel and solve for temperature and tint so that R≈G≈B. Reuse the same sampler for the chroma key colour pick.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Clicking a grey card in a warm frame makes the sampled pixel neutral within 2%.

### CO-024 HDR / colour-managed grading
- CapCut: The HDR toggle and HDR export on supported Macs.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: HLG and PQ input are tone-mapped to SDR (export HLG probe LUT, ARCHITECTURE §5.2). There is no HDR timeline or HDR output.
- Approach: Requires a float canvas pipeline and 10-bit HEVC HLG export. This is architectural work.
- Deps: compositor, export | Complexity: L | Priority: P3
- Acceptance: An HLG source exported as HLG keeps code values within tolerance.

### CO-025 Filter + adjust stacking order and intensity per clip
- CapCut: Filter, then Adjust, then LUT applied in a fixed order, each with its own intensity.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: A fixed order exists in the pixel pass (adjustments → colour grade → filter), but only one LUT/filter slot (see CO-010).
- Approach: Covered by CO-010.
- Deps: CO-010 | Complexity: S | Priority: P2
- Acceptance: See CO-010.

### CO-026 Colour keyframes in the timeline (graded transitions over time)
- CapCut: Keyframes on adjustments.
- Sources: general knowledge
- Status: FULL
- CreatorLand: All Adjust, HSL and wheel values are keyframable.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Existing e2e (keyed HSL animates).
