# CapCut parity audit: timeline, shortcuts/menus, UI, accessibility/preferences

Scope: CapCut desktop (2025-2026 builds, Mac first), checked against the CreatorLand source tree at /home/claude/creatorland (read-only). How the code was checked: docs/CHECKLIST.md, then the code path UI -> store/commands -> core op -> resolver. Key files: `src/renderer/src/features/timeline/TimelinePanel.tsx`, `TrackHeader.tsx`, `ClipView.tsx`, `src/renderer/src/app/commands.ts`, `src/renderer/src/platform/shortcuts.ts`, `src/main/menu.ts`, `src/core/timeline/*.ts`, `src/core/store/editorStore.ts`.

How reliable the shortcut sources are: the CapCut default keymap below agrees across defkey.com, a public gist and editlogic.io. Several "cheat sheet" sites list bindings that disagree with these three, so those sites were ignored. CapCut shows Windows keys; on Mac, Ctrl becomes Cmd and Alt becomes Option. The in-app Help > Shortcut panel is the authority for each build.

Short source keys used below:
- [DEFKEY] https://defkey.com/capcut-video-editor-shortcuts
- [GIST] https://gist.github.com/natthasath/cbcfad46ab260007b009d0b6889d5109
- [EDITLOGIC] https://editlogic.io/capcut-keyboard-shortcuts-pc/
- [FILMORA-TL] https://filmora.wondershare.com/advanced-video-editing/capcut-timeline.html
- [TOURBOX] https://tourboxtech.com/en/news/capcut-what-is-a-compound-clip.html
- [PERF] https://editlogic.io/tutorial-blueprint-how-to-fix-capcut-desktop-lagging/
- [LANG] https://www.capcut.com/help/how-to-switch-languages-in-capcut
- [KFHELP] https://www.capcut.com/help/keyframes-in-capcut-pc

## Timeline editing and navigation

### TL-001 Multitrack timeline with a main track
- CapCut: One main (magnetic) video track at the bottom, with overlay, text, sticker, effect and audio tracks above or below it. Tracks are unlimited and created automatically when you drop onto empty space.
- Sources: [FILMORA-TL]
- Status: FULL
- CreatorLand: `core/model` tracks/clips; add track buttons and drop above/below to make a new track (`TimelinePanel.tsx` `newTrack`); `mainTrack()` in `core/timeline/rippleInsert.ts`. Unit tests plus tl-e2e.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: Dropping a clip above the top track creates a new track, and one undo removes both the clip and the track.

### TL-002 Main track magnet (toggle, P)
- CapCut: When on, clips on the main track always stay packed together with no gaps. Deleting, moving or trimming a main-track clip closes the gap, and dragging a clip within the main track reorders by insertion. Toolbar toggle plus P.
- Sources: [DEFKEY], [FILMORA-TL]
- Status: MISSING
- CreatorLand: Only a global ripple mode exists (`rippleMode` in `core/store/editorStore.ts`, ⌘⇧R), and it applies to every track. `mainTrack()` exists, but there is no per-main-track magnet and no reorder-by-insert on the main track (moving a clip there leaves a gap, or is blocked by the overlap check in `moveClips`).
- Approach: Add `settings.mainMagnet` (project or editor pref). In `moveClips`/`deleteClips`/`trimClip*`, when the clip is on `mainTrack(p)` and the magnet is on, run a `packTrack(p, mainId)` pass after the op that ripples linked overlays (reuse the push logic in `rippleInsertClips`). Dragging on the main track computes an insertion index instead of a time (reuse `insertPointFor`).
- Deps: TL-004 (linkage), KB-028 | Complexity: M | Priority: P0
- Acceptance: With the magnet on, deleting the 2nd of 3 main-track clips leaves no gap and overlays move with their clips. Dragging clip 3 before clip 1 reorders them to 3,1,2 with no gaps.

### TL-003 Auto snapping (N)
- CapCut: Clips snap to clip edges, the playhead and markers, with a yellow snap line. Toggled with N.
- Sources: [DEFKEY]
- Status: FULL
- CreatorLand: `core/timeline/snapping.ts` (`collectSnapPoints`, `snapEdges`), snap line in `TimelinePanel.tsx`, N toggle, ⌥ bypass. Includes beats.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: Dragging a clip within the snap distance of the playhead lands exactly on it, and the snap line shows.

### TL-004 Linkage (~): attached items follow main-track clips
- CapCut: With linkage on, overlays, text, stickers and audio sitting above a main-track clip are tied to it, so they move and ripple with it. Separated audio stays linked to its video. Toggled with ~.
- Sources: [DEFKEY], [EDITLOGIC]
- Status: PARTIAL
- CreatorLand: Separated audio has `linkedClipId` (`core/model/types.ts:325`) and follows its video only during ripple insert and freeze frame (`rippleInsert.ts`, `freezeFrame.ts`). A normal drag (`moveClips`) or delete does not move the linked audio, and overlays are not linked to main clips.
- Approach: Give `moveClips`/`deleteClips`/trim-ripple an `expandLinked(ids)` step that adds audio clips whose `linkedClipId` is in the set and, when linkage is on, clips on other tracks that start inside a main-track clip's span. Add an editor toggle and a ~ shortcut.
- Deps: TL-002 | Complexity: M | Priority: P1
- Acceptance: Dragging a video whose audio was separated moves the audio by the same delta in one undo step. Turning linkage off lets them move independently.

### TL-005 Preview axis / hover skimming (S)
- CapCut: When on, hovering over the timeline shows the frame under the mouse in the player without moving the playhead (a secondary hover line). Toggled with S.
- Sources: [DEFKEY], [FILMORA-TL]
- Status: MISSING
- CreatorLand: The preview only follows `playhead`. Click-to-seek exists. Hover previews exist for library effects (`features/effects/hoverPreview.ts`), so a non-committing preview override mechanism already exists.
- Approach: Add `skimTime: Micros | null` to UI state, set from `pointermove` over the lanes/ruler (frame-snapped) and cleared on leave. The preview loop renders `skimTime ?? playhead` when paused. Draw a thin hover line in `TimelinePanel`. Add a toggle and S.
- Deps: KB-031 | Complexity: M | Priority: P1
- Acceptance: With skimming on, moving the mouse over a clip changes the preview frame and leaves the playhead where it was. Leaving the timeline restores the playhead frame.

### TL-006 Select tool (A) and Split/blade tool (B)
- CapCut: Cursor modes. In blade mode, clicking a clip splits it at the mouse position (with a split-preview line). A returns to select mode.
- Sources: [DEFKEY], [FILMORA-TL]
- Status: MISSING
- CreatorLand: Only select/move. Splitting happens only at the playhead (`splitAt`).
- Approach: Add `tool: 'select'|'blade'` to editor UI state. In blade mode, `onClipPointerDown` calls `splitClip(p, id, snapToFrame(timeAt(x)))` (snapping applies) and the cursor becomes a razor line.
- Deps: KB-013 | Complexity: S | Priority: P2
- Acceptance: In blade mode, clicking 2 s into a clip splits it at that frame (not at the playhead). A returns to select mode.

### TL-007 Select everything left/right of the playhead ([ / ])
- CapCut: Selects all clips before or after the playhead (the cursor variants "Select leftward/rightward").
- Sources: [DEFKEY], [FILMORA-TL]
- Status: MISSING
- CreatorLand: Select all, marquee select and select-all-on-track (track menu) exist. Nothing selects relative to the playhead.
- Approach: Add `clipsAfter(p, t)`/`clipsBefore(p, t)` in `core/timeline/navigation.ts`, register the commands and bind [ / ].
- Deps: KB-020 | Complexity: S | Priority: P2
- Acceptance: Pressing ] selects every clip that starts at or after the playhead, on unlocked tracks.

### TL-008 Delete left / Delete right of the playhead (Q / W)
- CapCut: Trims the selected clip (or the clip under the playhead on the main track) from its start up to the playhead (Q) or from the playhead to its end (W). On the main track the gap closes.
- Sources: [DEFKEY], [GIST], [FILMORA-TL]
- Status: MISSING
- CreatorLand: Trimming is by dragging edges only (`trimClipStart`/`trimClipEnd` in `core/timeline/operations.ts`). There is no trim-to-playhead.
- Approach: Add commands `trimStartToPlayhead`/`trimEndToPlayhead` that call `trimClipStart(p, id, playhead, {ripple: rippleMode || onMain})` on the selection, or on the topmost clip under the playhead. Add toolbar buttons plus Q/W.
- Deps: KB-014, TL-002 | Complexity: S | Priority: P0
- Acceptance: With the playhead at 3 s in a 0-10 s clip, Q leaves a clip starting at 0 with source in-point 3 s (ripple) and duration 7 s. W leaves 0-3 s. Each is one undo step.

### TL-009 Split at the playhead
- CapCut: ⌘B splits the selected clip, or all clips under the playhead.
- Sources: [DEFKEY]
- Status: FULL
- CreatorLand: `splitAtPlayhead` (`editorStore.ts:287`) uses the selection, otherwise every clip under the playhead. Keyframes are preserved. Covered by unit tests and e2e.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: ⌘B on a selected clip splits only that clip.

### TL-010 Split all tracks (⌘⇧B)
- CapCut: Splits every clip on every track at the playhead, whatever is selected.
- Sources: [DEFKEY], [EDITLOGIC]
- Status: PARTIAL
- CreatorLand: `splitAt(p, t)` with no ids splits everything, but only when nothing is selected. There is no explicit command.
- Approach: Add a `splitAll` command calling `splitAt(p, playhead)` and bind ⌘⇧B.
- Deps: KB-012 | Complexity: S | Priority: P2
- Acceptance: With one clip selected, ⌘⇧B still splits all 3 overlapping clips under the playhead.

### TL-011 Trim by dragging edges
- CapCut: Drag a clip's edges. Trimming stops at the source length and at neighbours, and ripples on the main track.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `trimClipStart/End`, frame-snapped with snapping. Covered by unit tests and tl-e2e.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: A trim cannot extend past the end of the source media.

### TL-012 Trim duration readout while dragging
- CapCut: While trimming or moving, a small tooltip shows the new duration and start time next to the clip.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Only the snap line is shown. The duration appears in Properties after the drag.
- Approach: Show a floating label in `TimelinePanel` drag state (`drag.current`) with `formatTimecode(newDuration)`, or `start` for moves.
- Deps: - | Complexity: S | Priority: P2
- Acceptance: While trimming, a label shows the clip duration updating frame by frame, and it disappears on pointer up.

### TL-013 Ripple edit and ripple delete
- CapCut: Ripple behaviour comes from the main track magnet. Deleting a selected gap closes it.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Ripple mode ⌘⇧R, ripple trim/delete (`deleteClips({ripple})`), ⇧Delete. Unit tests plus tl-e2e.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: ⇧Delete on a middle clip pulls later clips left by its length.

### TL-014 Select and delete a gap
- CapCut: Click an empty gap on a track to select it (highlighted) and press Delete to close it.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: `closeGap(p, trackId, t)` exists in `core/timeline/operations.ts:355`, but nothing in the UI calls it. Clicking an empty lane seeks and deselects.
- Approach: In the lane click handler, if the click lands between two clips on the same track, set `selection.gap = {trackId, t}` and draw a highlight. Delete calls `closeGap`. Also add "Close gap" to the empty-lane context menu (KB-059).
- Deps: KB-059 | Complexity: S | Priority: P1
- Acceptance: Clicking a 2 s gap highlights it, and Delete moves the following clips left by 2 s.

### TL-015 Move clips in time and across tracks
- CapCut: Drag to move. Dropping on an occupied overlay spot creates a new track.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Atomic `moveClips`, cross-track moves, new track above/below, and ripple insert when the target spot is taken (`TimelinePanel.tsx` 360-440).
- Deps: - | Complexity: - | Priority: P0
- Acceptance: Dragging a clip onto another track keeps its start frame-exact, in one undo step.

### TL-016 Overlap handling on overlay tracks (auto new track)
- CapCut: Dropping an overlay onto a time range already occupied on that track bumps it to a new track instead of refusing or inserting.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: An occupied target does a ripple insert (pushes everything right) or is blocked horizontally. Library drops use `findOrCreateTrackFor` (auto track), but clip drags never auto-create a track mid-stack.
- Approach: When a drag targets a non-main track whose range is taken, fall back to `findOrCreateTrackFor`-style placement (a new track above the target) when the user holds no modifier. Keep ripple insert for the main track.
- Deps: TL-002 | Complexity: S | Priority: P2
- Acceptance: Dragging a sticker onto an occupied range of an overlay track puts it on a new track above, and nothing shifts.

### TL-017 Multi-select (shift/cmd-click, marquee, select all)
- CapCut: Ctrl/Cmd-click and box select.
- Sources: [TOURBOX]
- Status: FULL
- CreatorLand: `clipsInBox`, additive marquee, ⌘A. tl-e2e.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: A shift-marquee adds clips to the existing selection.

### TL-018 Group / ungroup clips
- CapCut: ⌘G / ⌘⇧G. Grouped clips select and move together.
- Sources: [DEFKEY]
- Status: FULL
- CreatorLand: `groupClips/ungroupClips` (operations.ts) from the clip context menu, with group expansion on select. The shortcut is missing (KB-022).
- Deps: KB-022 | Complexity: - | Priority: P1
- Acceptance: Clicking one member of a group selects all members.

### TL-019 Compound clips (create, open/edit, undo, pre-process)
- CapCut: Select clips, then right-click "Create compound clip" (⌥G). The clips collapse into one clip on one track that can be trimmed, effected and keyframed as a unit. Double-click opens it for editing inside. "Undo compound clip" (⌥⇧G) expands it again, and "Pre-process" renders it for smooth playback.
- Sources: [TOURBOX], [DEFKEY]
- Status: ARCH
- CreatorLand: Not present. Grouping only ties selection together. The model has no nested sequence, and `core/composition/resolve.ts` resolves one flat timeline.
- Approach: Add a `compound` clip type that references `project.sequences[id]` (a sub-project of tracks and clips with its own duration). The resolver resolves the child at `sourceTime` (recursion with transform/effects applied to the flattened child layer output, rendered to an offscreen layer). Editing inside means switching the timeline's "current sequence" with a breadcrumb. Pre-process renders it to a cached intermediate using the export pipeline. Undo compound copies the child clips back, offset.
- Deps: export fast path (must fall back), audio mix (`resolveAudio` recursion) | Complexity: L | Priority: P1
- Acceptance: Compounding a title plus video and then scaling the compound to 50% scales both. Undo compound restores the original clips at the same times. Export equals the preview.

### TL-020 Enable / disable (hide) a clip
- CapCut: V toggles a clip off. A disabled clip is greyed out and neither rendered nor heard.
- Sources: [DEFKEY]
- Status: FULL
- CreatorLand: `setClipsEnabled`, context menu, and the Properties checkbox. The resolver ignores disabled clips (unit test). The V shortcut is missing (KB-019).
- Deps: KB-019 | Complexity: - | Priority: P1
- Acceptance: A disabled clip renders nothing in the preview or export.

### TL-021 Duplicate, copy, cut, paste
- CapCut: Standard. Paste goes in at the playhead.
- Sources: [EDITLOGIC]
- Status: FULL
- CreatorLand: `copySelection/paste/duplicateSelection` in `editorStore.ts`. Unit tests plus e2e.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: ⌘C then ⌘V inserts copies at the playhead, keeping their relative offsets.

### TL-022 Copy / paste attributes
- CapCut: Copy a clip's attributes (transform, adjustments, filter, effects, animation, speed, volume, mask) and paste them onto other selected clips. A dialog lets you choose which groups to paste. ⌘⌥C / ⌘⌥V and the right-click menu.
- Sources: [EDITLOGIC]
- Status: MISSING
- CreatorLand: The clipboard holds whole clips only (`editorStore.clipboard`). There is no attribute paste. Text has "apply style to whole track" for subtitles only.
- Approach: Add `copyAttributes(clip)` that snapshots `visual.*`, `adjust`, `color`, `filter`, `effects`, `animation*`, `audio`, `speed/speedCurve`, `mask` (with keyframes rebased to clip-local time), and `pasteAttributes(p, ids, groups)` in `core/timeline/`. Add a small checkbox dialog in the renderer, plus menu items and shortcuts.
- Deps: KB-018, KB-050 | Complexity: M | Priority: P1
- Acceptance: Copying the attributes of a clip with filter X and 120% scale, then pasting onto 3 clips, gives all 3 filter X and 120% scale in one undo step. Unticking "Filter" leaves the filters unchanged.

### TL-023 Freeze frame
- CapCut: A Freeze button on the toolbar inserts a 3 s still at the playhead.
- Sources: [FILMORA-TL]
- Status: FULL
- CreatorLand: `core/timeline/freezeFrame.ts`, toolbar ❄, ⌘⇧F, context menu. Unit tests plus `freeze.e2e.cjs`.
- Deps: - | Complexity: - | Priority: P1
- Acceptance: A freeze holds the exact source frame in the export.

### TL-024 Toolbar quick actions: reverse, mirror, rotate, crop
- CapCut: The timeline toolbar has Crop, Reverse, Mirror (flip) and Rotate 90° buttons acting on the selected clip.
- Sources: [FILMORA-TL]
- Status: PARTIAL
- CreatorLand: All of these exist in Properties and on the canvas (flip/crop in `VisualStyleSections.tsx`, reverse in speed/motion), but the timeline toolbar has only split, freeze, insert, delete and marker (`TimelinePanel.tsx` ~615).
- Approach: Add IconButtons to `timeline__toolbar` that call existing ops (flip `visual.transform.flipX`, rotation +90, enter crop mode via the canvas crop event, reverse via the speed op).
- Deps: - | Complexity: S | Priority: P2
- Acceptance: Clicking Mirror with a clip selected flips it in the preview, in one undo step.

### TL-025 Replace clip
- CapCut: Right-click > Replace clip keeps length and effects.
- Sources: https://www.capcut.com/help/how-to-set-replaceable-material-clips
- Status: FULL
- CreatorLand: `core/timeline/replaceMedia.ts`, `ReplaceClipDialog`. Unit tests plus e2e.
- Deps: - | Complexity: - | Priority: P1
- Acceptance: A replaced clip keeps its start, duration and keyframes.

### TL-026 Extract / restore audio (separate audio)
- CapCut: ⌘⇧S or right-click. The audio goes to its own track, linked, and can be restored.
- Sources: [DEFKEY]
- Status: FULL
- CreatorLand: `separateAudio/restoreAudio` (`core/audio/operations.ts`) with a button in `AudioProperties.tsx`. Unit tests plus e2e. Not in the clip context menu (KB-052), and there is no shortcut (KB-024).
- Deps: KB-024, KB-052 | Complexity: - | Priority: P1
- Acceptance: After separating and then restoring, the mix is unchanged.

### TL-027 Track lock / hide / mute / solo
- CapCut: Track header icons for lock, hide (eye) and mute.
- Sources: [FILMORA-TL]
- Status: FULL
- CreatorLand: `TrackHeader.tsx` buttons, `updateTrack`, and `requireUnlocked` in operations. The resolver honours hidden/muted/solo. Solo is e2e tested, and lock/hide/mute are covered by unit tests only.
- Deps: - | Complexity: - | Priority: P1
- Acceptance: A clip on a locked track cannot be moved or trimmed, and the user gets an error toast.

### TL-028 Track rename, reorder, add/delete, select all on track
- CapCut: Track context and drag. CapCut tracks are mostly auto-managed.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `TrackHeader.tsx` menu (rename, move up/down, add above/below, select all, delete) and grip drag.
- Deps: - | Complexity: - | Priority: P2
- Acceptance: Dragging the grip reorders the track, and the render layer order follows.

### TL-029 Main-track "Cover" (thumbnail/cover frame) button
- CapCut: The main track header has a Cover tile. Click it to pick a frame from the video or an image (with text) as the export cover/thumbnail.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: The home dashboard shows covers derived from media (`coverMediaPath` in `main/ipc/project.ts`). There is no user-chosen cover frame and no cover embedded in the export.
- Approach: Add `project.cover = {time}|{imagePath}`. Put a cover tile in the main track header that opens a picker (scrub frame), render it with the export render API, and use it for the dashboard and as MP4 `attached_pic` (FFmpeg `-disposition:v:1 attached_pic`).
- Deps: export | Complexity: M | Priority: P2
- Acceptance: Picking frame 00:05 shows it as the project card cover, and the exported MP4 has an attached cover image (ffprobe shows the disposition).

### TL-030 Timeline zoom (buttons, slider, ⌘-wheel, zoom to fit)
- CapCut: ⌘= / ⌘-, ⌘-wheel, ⇧Z fit, a zoom slider.
- Sources: [DEFKEY], [EDITLOGIC]
- Status: FULL
- CreatorLand: `setZoomAt` with a cursor anchor, `maxZoomFor`, zoom to fit. tl-e2e.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: ⇧Z shows the whole project within the viewport.

### TL-031 Horizontal and vertical scroll gestures (⌥-wheel / ⇧-wheel / trackpad)
- CapCut: The wheel scrolls tracks vertically, ⌥/Alt-wheel scrolls horizontally, and a trackpad pans both ways.
- Sources: [EDITLOGIC], [DEFKEY]
- Status: PARTIAL
- CreatorLand: Native overflow scrolling (trackpad and ⇧-wheel horizontal work through Chromium). ⌥-wheel is not mapped (`onWheel` in `TimelinePanel.tsx` only handles ⌘/ctrl zoom). Track headers and the ruler are sticky (`styles/app.css` 739-794).
- Approach: In `onWheel`, when `e.altKey`, add `deltaY` to `scrollLeft` and call preventDefault.
- Deps: KB-034 | Complexity: S | Priority: P3
- Acceptance: ⌥ plus a vertical wheel scrolls the timeline horizontally.

### TL-032 Playhead follows during playback / page scroll
- CapCut: The timeline scrolls to keep the playhead visible while playing.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `TimelinePanel.tsx:216` keeps the playhead in view.
- Deps: - | Complexity: - | Priority: P1
- Acceptance: Playing past the right edge pages the view.

### TL-033 Markers (add, colour, rename, drag, jump)
- CapCut: M adds a marker, ⌥M adds one in a new colour, ⇧M / ⌥⇧M jump between them. Markers can be renamed, recoloured and deleted.
- Sources: [DEFKEY]
- Status: FULL
- CreatorLand: `addMarker/updateMarker/removeMarker`, the marker context menu (rename, colour, delete), and ⇧↑/⇧↓ jumps. tl-e2e. Key differences: KB-036, KB-037.
- Deps: KB-036, KB-037 | Complexity: - | Priority: P1
- Acceptance: Dragging a marker moves it on frames, and double-click renames it.

### TL-034 Markers with notes on clips (clip markers)
- CapCut: Markers can be placed on a selected clip (they move with the clip) as well as on the timeline ruler.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Markers are project-level only (`project.markers`).
- Approach: Add optional `clipId` and a clip-local time to `Marker`. When a clip is selected, M adds a clip marker. Draw it on the clip body and move it in `moveClips` (it is clip-local, so it moves for free). Include it in snap points.
- Deps: - | Complexity: S | Priority: P3
- Acceptance: With a clip selected, M adds a marker that stays at the same frame of the clip after the clip is moved.

### TL-035 In/out range on the timeline (I / O)
- CapCut: I and O set a timeline range (shaded on the ruler), used for range export and playback.
- Sources: [DEFKEY], https://capcutguide.com/capcut-keyboard-shortcuts.md
- Status: PARTIAL
- CreatorLand: The export dialog has a custom in/out range (`ExportDialog.tsx`, e2e frames 30-59). There is no timeline in/out, no shading and no keys.
- Approach: Add `editor.range {in, out}` (stored in the project for reopen), I/O/⌥X commands and ruler shading. The export dialog defaults to "In/out range" when one is set, and playback can loop within the range (UI-021).
- Deps: KB-009, UI-021 | Complexity: S | Priority: P1
- Acceptance: Pressing I at 2 s and O at 5 s shades the ruler, and the export dialog preselects 2-5 s.

### TL-036 Frame step, ±N frames, edit-point and start/end navigation
- CapCut: ←/→ step one frame, ⇧←/→ jump many frames, ↑/↓ go to cut points, Home/End.
- Sources: [DEFKEY]
- Status: FULL
- CreatorLand: `commands.ts` (frameBack/Forward, secondBack/Forward = 1 s, prev/nextEdit, jumpStart/End). Unit tests plus e2e.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: ↓ lands exactly on the next clip boundary.

### TL-037 Click and drag the ruler or lanes to seek
- CapCut: Click anywhere on the ruler to seek, and drag the playhead.
- Sources: general knowledge
- Status: FULL
- CreatorLand: The click-to-seek handler on the ruler and lanes is frame-snapped (dropseek-e2e).
- Deps: - | Complexity: - | Priority: P0
- Acceptance: Clicking the ruler moves the playhead, and the preview updates.

### TL-038 Clip thumbnails, waveforms, photo tiles
- CapCut: Film strip on video clips, waveforms on audio and on video clips with audio.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `ClipView.tsx` VideoThumbs, WaveformCanvas, image tiles (photo tiles are untested).
- Deps: - | Complexity: - | Priority: P1
- Acceptance: Video clips show thumbnail tiles from clmedia:// URLs.

### TL-039 Audio clip volume line and fade handles on the timeline
- CapCut: Audio clips show a horizontal volume line you can drag up or down, and fade-in/out handles at the clip corners that you drag to set fade length.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Volume and fades are set only in `AudioProperties.tsx`. The clip body has no handles.
- Approach: In `ClipView`, for audio clips (and video clips with audio) add an overlay with a draggable line mapped to `audio.volumeDb` (merge key for one undo step) and two corner handles mapped to `audio.fadeIn/fadeOut`. Draw the fade ramp shape.
- Deps: - | Complexity: M | Priority: P1
- Acceptance: Dragging the fade-in corner 1 s to the right sets fade-in to 1.0 s (shown in Properties). Dragging the line down to -6 dB changes the mix by -6 dB.

### TL-040 Keyframe diamonds on the selected clip
- CapCut: Keyframes show as diamonds on the selected clip in the timeline and can be dragged.
- Sources: [KFHELP]
- Status: FULL
- CreatorLand: `ClipKeyframes.tsx` (select, seek, drag, right-click easing/delete). e2e.
- Deps: - | Complexity: - | Priority: P1
- Acceptance: Dragging a diamond moves the key by whole frames, in one undo step.

### TL-041 Transitions shown on the timeline (select, edit, delete)
- CapCut: A transition shows as an icon/bar at the cut between two clips. Clicking it selects it, the right panel shows Duration and "Apply to all", and Delete removes it. The transition can be dragged from the library onto the cut.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Transitions exist in the model (`project.transitions`, `setTransition`) and render fully, but the timeline draws nothing for them (no reference in `features/timeline/*`). There is no UI to remove a transition or change an existing one's duration, and the only removal is automatic via `pruneTransitions`. Applying uses the playhead or selection ("nearest cut", `features/effects/apply.ts`).
- Approach: Render a small badge centred on `fromClip` end / `toClip` start with width = duration. Clicking it sets `selection.transitionId`. Add a `TransitionProperties` panel (type picker, duration slider that calls `setTransition`, Remove, Apply to all). Delete and Backspace remove the selected transition (`delete p.transitions[id]`). Add a context menu "Remove transition".
- Deps: TL-042, UI-013 | Complexity: M | Priority: P0
- Acceptance: After a dissolve is applied, a badge appears at the cut. Selecting it and pressing Delete removes the transition (the render becomes a hard cut), in one undo step. Changing duration to 1.5 s updates the render window.

### TL-042 Apply transition to all cuts
- CapCut: The "Apply to all" button on a transition applies it to every cut on the main track.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Only one cut at a time (`applyTransitionNear`).
- Approach: Add `applyTransitionToAll(p, trackId, type, dur)` looping adjacent pairs on `mainTrack` with `setTransition`, as one undo step.
- Deps: TL-041 | Complexity: S | Priority: P2
- Acceptance: With 5 back-to-back clips, Apply to all creates 4 transitions.

### TL-043 Clip badges (speed, reverse, missing, effects/filter/mask/keyframe icons)
- CapCut: Clip bodies show small icons for applied effects, filters, speed, mute, animation and similar.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Speed, reverse and missing-media badges (`ClipView.tsx`). Nothing for filter, effects, mask, animation, muted clip volume or stabilisation.
- Approach: Derive flags from the clip model and render compact lucide icons in `clip__label` with tooltips.
- Deps: - | Complexity: S | Priority: P3
- Acceptance: A clip with a filter shows a filter icon, and removing the filter removes the icon.

### TL-044 Clip rename
- CapCut: Clips show their name and can be renamed (right-click > Rename, or in the properties header).
- Sources: general knowledge
- Status: MISSING
- CreatorLand: `clip.name` is shown read-only in Properties (`PropertiesPanel.tsx:123`) and on the clip label. There is no rename UI.
- Approach: Make the Properties Name an inline input (`updateClip`), add "Rename" to the clip context menu, and double-click the label to rename.
- Deps: KB-056 | Complexity: S | Priority: P2
- Acceptance: Renaming a clip updates its timeline label and survives save and reopen.

### TL-045 Beat markers on audio clips
- CapCut: Auto beat detection puts yellow beat dots on the music clip, used for snapping.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Beats are detected and shown as ruler markers, and snap points include beats (`core/beats`). They are not drawn on the clip (CHECKLIST §19 ⬜).
- Approach: In `WaveformCanvas`, draw ticks at `media.beats` mapped through clip trim, speed and reverse.
- Deps: - | Complexity: S | Priority: P2
- Acceptance: Beat ticks stay aligned to the waveform after trimming the clip start.

### TL-046 Drag media, sounds and files onto the timeline
- CapCut: Drag from the media panel or Finder onto any track or new track.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `TimelinePanel.tsx` `onDrop` (media, sounds, Finder files), dropseek-e2e.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: Dropping a file below the last track creates a new track at the drop time.

### TL-047 Insert vs overwrite on the main track
- CapCut: Dropping between main-track clips inserts and pushes the rest. Dropping onto a clip replaces it (with a "Replace" hint). The + button on a media card appends at the playhead.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Ripple insert by drag or `,` (`rippleInsertClips`, insert.e2e). Replace on drop-onto-clip is not offered (Replace is only in the menu). Library drops do not insert-ripple on the main track. They place on a free track.
- Approach: In `onDrop`, if the target is the main track and the drop lands on a clip, show "Insert"/"Replace" zones (edge third vs centre) and call `rippleInsertClips` or `replaceClipMedia`.
- Deps: TL-002 | Complexity: M | Priority: P2
- Acceptance: Dropping a library video between two main-track clips pushes the second clip right by the new clip's length.

### TL-048 Nudge a clip by one frame (⌥←/→ or ,/.)
- CapCut: Move the selected clip one frame left or right with the keyboard (reported by some sources. Not confirmed in the defkey list).
- Sources: https://www.skillademia.com/shortcuts/capcut-shortcuts/ (unverified)
- Status: MISSING
- CreatorLand: Arrows only move the playhead.
- Approach: Add a `nudgeLeft/Right` command calling `moveClips(p, sel, ±frame)` with a merge key so repeated presses form one undo step. Bind ⌥←/⌥→.
- Deps: - | Complexity: S | Priority: P2
- Acceptance: ⌥→ moves the selected clip exactly one frame, and is refused (with a toast) at a neighbour.

### TL-049 Long-timeline performance
- CapCut: Handles hour-long projects.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Clip virtualisation, tested with 3,072 clips over 1 h 59 m (tl-e2e).
- Deps: - | Complexity: - | Priority: P1
- Acceptance: Fewer than 200 clip DOM nodes with 3,000 clips.

### TL-050 Track height / timeline display density
- CapCut: Tracks can be made taller or shorter to see thumbnails and waveforms better (timeline view options). The main track is taller by default.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Fixed `TRACK_H[kind]` in `features/timeline/geometry.ts`.
- Approach: Add a `trackScale` UI pref (S/M/L) or a per-track `height` dragged at the header's bottom edge. Geometry already reads `TRACK_H`, so make it a function of the pref.
- Deps: - | Complexity: S | Priority: P3
- Acceptance: Choosing Large increases video track height, and thumbnails rescale.

### TL-051 Undo/redo granularity (one step per gesture)
- CapCut: Every edit is undoable.
- Sources: general knowledge
- Status: FULL
- CreatorLand: History with merge keys, 300 steps (`core/store/history.ts`).
- Deps: - | Complexity: - | Priority: P0
- Acceptance: One drag is one undo step.

### TL-052 Collapse / expand track area, scroll to selected clip
- CapCut: Double-clicking a clip in the preview selects it on the timeline and scrolls to it. Tracks scroll vertically when many exist.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Selecting on the canvas selects the clip, but the timeline does not auto-scroll vertically or horizontally to reveal it.
- Approach: On a selection change from the canvas, scroll `scrollRef` so the clip rectangle is visible.
- Deps: - | Complexity: S | Priority: P3
- Acceptance: Selecting a layer on the preview whose clip is off-screen scrolls the timeline to it.

## Keyboard shortcuts and contextual menus

CreatorLand defaults are in `src/renderer/src/platform/shortcuts.ts` (`DEFAULT_SHORTCUTS`) and `src/main/menu.ts`. Commands are in `src/renderer/src/app/commands.ts`. CapCut defaults are for Mac (Ctrl becomes ⌘, Alt becomes ⌥).

Full CapCut desktop default list (Mac), consolidated from [DEFKEY], [GIST] and [EDITLOGIC]:

| Group | Action | CapCut Mac | CreatorLand today |
| --- | --- | --- | --- |
| Playback | Play/pause | Space | Space ✓ |
| Playback | Shuttle back / stop / forward | J / K / L | missing |
| Playback | Previous / next frame | ← / → | ← / → ✓ |
| Playback | Step many frames back / forward | ⇧← / ⇧→ | ⇧← / ⇧→ = 1 s |
| Playback | First / last frame | Home / End (fn←/fn→) | Home / End ✓ |
| Playback | Previous / next cut point | ↑ / ↓ | ↑ / ↓ ✓ |
| Playback | Set In / Out point | I / O | missing |
| Edit | Split | ⌘B | ⌘B ✓ |
| Edit | Split all tracks | ⌘⇧B | missing |
| Edit | Select tool / Split tool | A / B | missing |
| Edit | Delete left / right of playhead | Q / W | missing |
| Edit | Delete | Delete / ⌫ | ✓ |
| Edit | Copy / Cut / Paste / Select all | ⌘C / ⌘X / ⌘V / ⌘A | ✓ |
| Edit | Duplicate | (menu) | ⌘D ✓ |
| Edit | Undo / Redo | ⌘Z / ⌘⇧Z (⌘Y) | ✓ |
| Edit | Copy / Paste attributes | ⌘⌥C / ⌘⌥V (some lists: ⌘⇧C / ⌘⇧V) | missing |
| Edit | Activate/deactivate clip | V | missing |
| Edit | Select left / right of playhead | [ / ] | missing |
| Edit | Select by clip / Deselect | ⇧X / ⌥X | Esc deselect |
| Edit | Group / Ungroup | ⌘G / ⌘⇧G | missing (menu only) |
| Edit | Create / undo compound clip | ⌥G / ⌥⇧G | missing (no feature) |
| Audio | Extract / restore audio | ⌘⇧S | missing (⌘⇧S = Save As) |
| Audio | Volume +/- 0.1 dB | ⌘. / ⌘, | missing (⌘, = Settings) |
| Speed | Speed panel / Curve speed | ⌘R / ⇧B | missing |
| Timeline | Main track magnet | P | missing |
| Timeline | Auto snapping | N | N ✓ |
| Timeline | Linkage | ~ | missing |
| Timeline | Preview axis | S | missing |
| Timeline | Zoom in / out | ⌘= / ⌘- | ✓ |
| Timeline | Zoom to fit | ⇧Z (⌘⇧=) | ⇧Z ✓ |
| Timeline | Zoom / horizontal scroll with the wheel | ⌘-wheel / ⌥-wheel | ⌘-wheel ✓ / ⌥ missing |
| Markers | Add / add with new colour | M / ⌥M | M ✓ / missing |
| Markers | Next / previous marker | ⇧M / ⌥⇧M | ⇧↓ / ⇧↑ |
| Keyframes | Show/hide keyframe panel | ⌥K | missing |
| Keyframes | Add keyframe | ⇧-click on panel | ◇ button |
| Player | Fullscreen / exit | ⌘⇧F / Esc | button only (⌘⇧F = Freeze) |
| Player | Fit preview / zoom preview | ⌥⇧Z / ⌥⇧+ / ⌥⇧- | missing |
| Player | Rulers / guides | ⌘⌥R / ⌘; | missing |
| Player | Ignore alignment snapping while dragging | hold ⌘ | hold ⌥ |
| Captions | Split caption at cursor / line break | Return / ⌘Return | missing |
| Project | Save / Export / New / Open / Import / Quit | ⌘S / ⌘E / ⌘N / ⌘O / ⌘I / ⌘Q | ✓ |
| UI | Cycle panels | Tab | missing |

### KB-001 Shortcut editor (view, rebind, conflicts, reset)
- CapCut: Help > Shortcut (or the keyboard icon) opens a panel grouped as Timeline / Player / Basic. Click a binding, press keys, get a conflict warning with an offer to reassign, and Reset to defaults.
- Sources: [EDITLOGIC]
- Status: FULL
- CreatorLand: `features/settings/ShortcutsDialog.tsx` (⌘/ and ⌘,) with groups, a filter, record, conflict refusal, menu-reserved protection, reset one or all, and live persistence. tl-e2e. Difference: conflicts are refused rather than offering "reassign".
- Deps: - | Complexity: - | Priority: P1
- Acceptance: Rebinding Split to ⌘K makes ⌘K split, and ⌘B stops splitting (if it was rebound away).

### KB-002 Conflict "reassign" option and multiple bindings per command
- CapCut: When a key is taken, CapCut offers to move it to the new command.
- Sources: [EDITLOGIC]
- Status: PARTIAL
- CreatorLand: `bindingProblem` refuses the binding ("Remove it there first"). The model supports multiple combos per command (`string[]`), but recording replaces the list with one combo, so alternates such as ⌘Y redo get lost after a rebind.
- Approach: In the dialog, show "Reassign" on a `taken` conflict (remove the combo from the owner and add it to the target). Add a "+" to append an alternate binding.
- Deps: KB-001 | Complexity: S | Priority: P3
- Acceptance: Assigning N to Add marker and confirming Reassign leaves snapping unbound and N adding markers.

### KB-003 Keymap presets (CapCut / Premiere Pro / Final Cut Pro)
- CapCut: Recent desktop builds let you pick a shortcut preset modelled on other editors (unconfirmed for every build).
- Sources: general knowledge (unconfirmed)
- Status: MISSING
- CreatorLand: One default map.
- Approach: Ship preset `ShortcutMap`s (CapCut-style, FCP-style, Premiere-style) in `platform/shortcuts.ts` with a picker in the dialog. Presets can only use commands that exist.
- Deps: KB-004..KB-040 | Complexity: S | Priority: P2
- Acceptance: Choosing the "CapCut" preset makes ⇧M jump to the next marker and P toggle the magnet.

### KB-004 J/K/L shuttle playback
- CapCut: L plays forward (repeat for 2×/4×/8×), J plays in reverse, K stops.
- Sources: [DEFKEY], [EDITLOGIC]
- Status: MISSING
- CreatorLand: Playback is 1× forward only (`setPlaying`). The audio engine and video pool support rate for speed ramps (`playbackRate` in `features/audio/audioEngine.ts`, `videoPool.ts`), but there is no transport rate.
- Approach: Add `playRate` to the editor store. L/J step through ±1, 2, 4, 8 and K sets 0. Forward rates scale the audio clock (pitch kept via the existing WSOLA path, or muted above 2×). Reverse uses seek-driven frame display (as reversed clips do) with audio muted.
- Deps: playback clock (`core/playback`) | Complexity: M | Priority: P1
- Acceptance: Pressing L twice plays at 2× (the playhead advances 2 s per wall second). J plays backwards, and K stops.

### KB-005 Shift+arrows step "many frames"
- CapCut: ⇧←/⇧→ jump several frames (about 10 frames by default).
- Sources: [DEFKEY]
- Status: PARTIAL
- CreatorLand: ⇧←/⇧→ jump 1 s (`secondBack/Forward`). The behaviour is equivalent, but the step is not configurable.
- Approach: Add a preference "Shift-step: 1 s / 5 / 10 frames" (PR-012).
- Deps: PR-012 | Complexity: S | Priority: P3
- Acceptance: With the 10-frame setting, ⇧→ advances exactly 10 frames.

### KB-006 Space / arrows / Home / End / ↑↓ navigation
- CapCut: As in the table above.
- Sources: [DEFKEY]
- Status: FULL
- CreatorLand: `DEFAULT_SHORTCUTS` playPause, frameBack/Forward, jumpStart/End, prev/nextEdit. e2e.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: → steps exactly one frame.

### KB-007 Split (⌘B)
- CapCut: ⌘B.
- Sources: [DEFKEY]
- Status: FULL
- CreatorLand: `split` command plus menu.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: e2e.

### KB-008 Undo/redo, copy/cut/paste/duplicate/select all, Delete
- CapCut: Standard.
- Sources: [EDITLOGIC]
- Status: FULL
- CreatorLand: The menu plus the renderer map, with menu edit commands routed to focused text fields (`runMenuCommand`).
- Deps: - | Complexity: - | Priority: P0
- Acceptance: ⌘Z in a focused text field undoes the typing, not the timeline.

### KB-009 Set In / Out (I / O) and clear range
- CapCut: I / O.
- Sources: [DEFKEY], https://capcutguide.com/capcut-keyboard-shortcuts.md
- Status: MISSING
- CreatorLand: None (only export dialog fields).
- Approach: See TL-035. Commands `markIn`, `markOut`, `clearRange` (⌥X is CapCut's deselect, so use ⌥⇧X or Esc twice).
- Deps: TL-035 | Complexity: S | Priority: P1
- Acceptance: I then O sets the range shown on the ruler.

### KB-010 Split all tracks (⌘⇧B)
- CapCut: ⌘⇧B.
- Sources: [DEFKEY]
- Status: MISSING
- CreatorLand: No command (see TL-010).
- Approach: Register `splitAll` and bind ⌘⇧B.
- Deps: TL-010 | Complexity: S | Priority: P2
- Acceptance: See TL-010.

### KB-011 Duplicate (⌘D)
- CapCut: Duplicate is in the menu, and CapCut has no default ⌘D on some builds.
- Sources: [EDITLOGIC]
- Status: FULL
- CreatorLand: ⌘D.
- Deps: - | Complexity: - | Priority: P2
- Acceptance: e2e.

### KB-012 Freeze frame key collides with CapCut fullscreen (⌘⇧F)
- CapCut: ⌘⇧F is full-screen preview.
- Sources: [EDITLOGIC]
- Status: PARTIAL
- CreatorLand: ⌘⇧F is Freeze frame (menu-reserved in `MENU_RESERVED`). Fullscreen preview has no shortcut (button only, `PreviewPanel.tsx:340`).
- Approach: Add a `toggleFullscreenPreview` command. In a "CapCut" preset bind it to ⌘⇧F and move Freeze to ⇧R or ⌥F. The default map could keep ⌘⇧F for Freeze but add ⌃⌘F (macOS standard) for fullscreen. Esc exits.
- Deps: KB-003 | Complexity: S | Priority: P2
- Acceptance: ⌃⌘F toggles the preview stage fullscreen, and Esc exits.

### KB-013 Select / blade tool keys (A / B)
- CapCut: A / B.
- Sources: [DEFKEY]
- Status: MISSING
- CreatorLand: No tools (TL-006).
- Approach: Commands `toolSelect`, `toolBlade`.
- Deps: TL-006 | Complexity: S | Priority: P2
- Acceptance: B changes the cursor to a blade, and A restores it.

### KB-014 Delete left / right (Q / W)
- CapCut: Q / W.
- Sources: [DEFKEY]
- Status: MISSING
- CreatorLand: None.
- Approach: See TL-008.
- Deps: TL-008 | Complexity: S | Priority: P0
- Acceptance: See TL-008.

### KB-015 Shortcuts ignored while typing
- CapCut: Standard.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `isEditableTarget` and `GLOBAL_COMMANDS` (save/export still fire). e2e.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: Space in a text field types a space.

### KB-016 Shortcut hints in tooltips and context menus
- CapCut: Menus show their key combos.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `IconButton shortcut` and context-menu `shortcut: sc(...)` follow the live map.
- Deps: - | Complexity: - | Priority: P2
- Acceptance: After rebinding, the tooltip shows the new combo.

### KB-017 Group / Ungroup (⌘G / ⌘⇧G)
- CapCut: ⌘G / ⌘⇧G.
- Sources: [DEFKEY]
- Status: MISSING
- CreatorLand: Context menu only (TL-018).
- Approach: Add `group`/`ungroup` commands (ops exist) and bind ⌘G / ⌘⇧G.
- Deps: TL-018 | Complexity: S | Priority: P2
- Acceptance: Selecting 2 clips and pressing ⌘G groups them.

### KB-018 Copy / paste attributes (⌘⌥C / ⌘⌥V)
- CapCut: As listed.
- Sources: [EDITLOGIC]
- Status: MISSING
- CreatorLand: No feature (TL-022).
- Approach: See TL-022.
- Deps: TL-022 | Complexity: S | Priority: P1
- Acceptance: ⌘⌥V with 2 clips selected pastes the attributes to both.

### KB-019 Toggle clip enabled (V)
- CapCut: V.
- Sources: [DEFKEY]
- Status: MISSING
- CreatorLand: Menu and Properties only.
- Approach: Add a `toggleEnabled` command calling `setClipsEnabled(p, sel, !allEnabled)`.
- Deps: TL-020 | Complexity: S | Priority: P2
- Acceptance: V greys out the selected clip, and pressing V again restores it.

### KB-020 Select left / right of the playhead ([ / ])
- CapCut: [ / ].
- Sources: [DEFKEY]
- Status: MISSING
- CreatorLand: None.
- Approach: See TL-007.
- Deps: TL-007 | Complexity: S | Priority: P2
- Acceptance: See TL-007.

### KB-021 Deselect (⌥X) / select by clip (⇧X)
- CapCut: ⌥X clears the selection, and ⇧X selects by clip.
- Sources: [DEFKEY]
- Status: PARTIAL
- CreatorLand: Esc deselects.
- Approach: Add ⌥X as a second default for `deselect`. ⇧X can be skipped (its semantics are unclear).
- Deps: - | Complexity: S | Priority: P3
- Acceptance: ⌥X clears the selection.

### KB-022 Compound clip keys (⌥G / ⌥⇧G)
- CapCut: As listed.
- Sources: [DEFKEY], [TOURBOX]
- Status: ARCH
- CreatorLand: No feature.
- Approach: See TL-019.
- Deps: TL-019 | Complexity: S (after TL-019) | Priority: P1
- Acceptance: ⌥G compounds the selected clips.

### KB-023 Extract / restore audio (⌘⇧S)
- CapCut: ⌘⇧S.
- Sources: [DEFKEY]
- Status: MISSING
- CreatorLand: Button in AudioProperties only. ⌘⇧S is Save As in the native menu (`menu.ts`), which is the macOS convention, so keep it.
- Approach: Add a `toggleSeparateAudio` command, default ⌥⌘S (CapCut preset: ⌘⇧S with Save As moved to ⌥⌘⇧S).
- Deps: TL-026, KB-003 | Complexity: S | Priority: P2
- Acceptance: The shortcut separates audio for the selected video, and pressing it again restores it.

### KB-024 Clip volume ±0.1 dB (⌘. / ⌘,)
- CapCut: ⌘. / ⌘,.
- Sources: [DEFKEY]
- Status: MISSING
- CreatorLand: None. ⌘, is Settings on macOS (reserved).
- Approach: Add `volumeUp/Down` commands adjusting `audio.volumeDb` by ±0.1 dB (⇧ for ±1 dB) with a merge key. Defaults ⌥⌘. / ⌥⌘,.
- Deps: - | Complexity: S | Priority: P3
- Acceptance: Pressing 10 times raises the selected clip volume by 1.0 dB, as one undo step.

### KB-025 Speed panel (⌘R) and curve speed (⇧B)
- CapCut: These jump to the Speed section or the Curve tab of the selected clip.
- Sources: [DEFKEY]
- Status: MISSING
- CreatorLand: Speed is in `features/motion/SpeedSection.tsx` inside the Properties scroll.
- Approach: A `focusSection(id)` event scrolls Properties to the section and opens it. Commands `showSpeed`, `showCurveSpeed`.
- Deps: UI-014 | Complexity: S | Priority: P3
- Acceptance: ⌘R with a video selected scrolls the Speed section into view.

### KB-026 Main track magnet (P), Linkage (~), Preview axis (S)
- CapCut: Single-key toggles.
- Sources: [DEFKEY]
- Status: MISSING
- CreatorLand: None (features missing: TL-002, TL-004, TL-005).
- Approach: Add commands with toolbar toggles next to ripple and snapping.
- Deps: TL-002, TL-004, TL-005 | Complexity: S | Priority: P1
- Acceptance: P toggles the magnet button state and shows a toast.

### KB-027 Snapping (N), zoom (⌘= / ⌘-), fit (⇧Z)
- CapCut: As listed. Fit also has ⌘⇧=.
- Sources: [DEFKEY], [EDITLOGIC]
- Status: FULL
- CreatorLand: Present. ⌘⇧= is not a second binding for fit (trivial).
- Deps: - | Complexity: - | Priority: P1
- Acceptance: tl-e2e.

### KB-028 Wheel modifiers (⌘-wheel zoom, ⌥-wheel horizontal scroll)
- CapCut: As listed.
- Sources: [EDITLOGIC]
- Status: PARTIAL
- CreatorLand: ⌘-wheel and ctrl-wheel zoom work. ⌥-wheel does not.
- Approach: See TL-031.
- Deps: TL-031 | Complexity: S | Priority: P3
- Acceptance: See TL-031.

### KB-029 Add marker (M), marker in new colour (⌥M)
- CapCut: As listed.
- Sources: [DEFKEY]
- Status: PARTIAL
- CreatorLand: M works. ⌥M does not exist (colour is changed via the menu).
- Approach: Add an `addMarkerNextColor` command cycling through the marker palette.
- Deps: - | Complexity: S | Priority: P3
- Acceptance: ⌥M adds a marker whose colour differs from the previous one.

### KB-030 Next / previous marker (⇧M / ⌥⇧M)
- CapCut: As listed.
- Sources: [DEFKEY]
- Status: PARTIAL
- CreatorLand: ⇧↓ / ⇧↑ do this.
- Approach: Add ⇧M / ⌥⇧M as second defaults (no conflicts).
- Deps: - | Complexity: S | Priority: P3
- Acceptance: ⇧M jumps to the next marker.

### KB-031 Keyframe keys (⌥K panel, add keyframe at playhead, previous/next keyframe)
- CapCut: ⌥K shows or hides the keyframe panel. ⇧-click on the panel adds a key.
- Sources: [DEFKEY], [KFHELP]
- Status: PARTIAL
- CreatorLand: ◇ per property, keyframe list, graph editor and timeline diamonds (FULL as features). No shortcut to add or remove a keyframe for the last-touched property at the playhead, no previous/next keyframe keys, and no panel toggle.
- Approach: Add commands `toggleKeyframe` (uses the last focused `AnimatedField` path group, via `toggleKeyframes`) and `prevKeyframe/nextKeyframe` (keyframe times of the selected clip). Bind ⌥K and ⌥[ / ⌥].
- Deps: - | Complexity: S | Priority: P2
- Acceptance: After editing Scale, ⌥K at a new time adds a scale keyframe there.

### KB-032 Fullscreen preview (shortcut) and Esc exit
- CapCut: ⌘⇧F / Esc.
- Sources: [EDITLOGIC]
- Status: PARTIAL
- CreatorLand: Button, and Esc exits.
- Approach: See KB-012.
- Deps: KB-012 | Complexity: S | Priority: P2
- Acceptance: See KB-012.

### KB-033 Preview zoom / fit keys (⌥⇧+ / ⌥⇧- / ⌥⇧Z)
- CapCut: As listed.
- Sources: [EDITLOGIC]
- Status: MISSING
- CreatorLand: The canvas zoom select exists (`previewSettings.ts` zoom 'fit', 0.25-2). There are no keys and no pinch or wheel zoom on the canvas.
- Approach: Commands cycle the `PreviewZoom` values. Add ⌘-wheel zoom on the stage.
- Deps: - | Complexity: S | Priority: P3
- Acceptance: ⌥⇧+ moves the preview zoom from Fit to the next step.

### KB-034 Rulers and guides on the preview (⌘⌥R / ⌘;)
- CapCut: Show rulers along the player edges. Drag guides from the rulers. ⌘; toggles guides.
- Sources: [EDITLOGIC]
- Status: MISSING
- CreatorLand: Safe areas, rule-of-thirds grid and smart snapping guides (`CanvasOverlay.tsx`). No rulers or user guides.
- Approach: Add rulers in `CanvasOverlay` (project pixel units). Guides are stored in the project (`settings.guides`), dragged from the rulers, and added to `snapMove` targets.
- Deps: - | Complexity: M | Priority: P3
- Acceptance: A guide dragged to x=540 attracts layer edges while moving.

### KB-035 Bypass canvas snapping while dragging
- CapCut: Hold ⌘.
- Sources: [EDITLOGIC]
- Status: PARTIAL
- CreatorLand: Hold ⌥ (`CanvasOverlay`), consistent with timeline snapping.
- Approach: Also accept ⌘ while dragging (optional).
- Deps: - | Complexity: S | Priority: P3
- Acceptance: Holding ⌘ while dragging disables the centre snap.

### KB-036 Caption editing keys (Return splits a caption, ⌘Return inserts a line break)
- CapCut: In the caption or text editor, Return splits the caption at the cursor into two timed cues. ⌘Return adds a newline.
- Sources: [EDITLOGIC]
- Status: MISSING
- CreatorLand: The subtitle cue list edits text (`features/text`). Return does not split a cue.
- Approach: In the cue editor `onKeyDown`, Return splits the cue at a time proportional to the caret position (or the word time if word timings exist, via `core/text/subtitles.ts`). ⌘Return inserts `\n`.
- Deps: - | Complexity: S | Priority: P2
- Acceptance: Pressing Return in the middle of "hello world" makes 2 cues whose times are contiguous.

### KB-037 Project and file keys (⌘S, ⌘E, ⌘N, ⌘O, ⌘I, ⌘Q, ⌘⇧S Save As, ⌘⇧H home)
- CapCut: As listed.
- Sources: [EDITLOGIC]
- Status: FULL
- CreatorLand: `menu.ts`.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: ⌘N creates a new project.

### KB-038 Tab cycles panels / keyboard focus between panels
- CapCut: Tab cycles the media-area panels.
- Sources: [EDITLOGIC]
- Status: MISSING
- CreatorLand: Panels are not focus regions, and the timeline clips are not focusable.
- Approach: Add `F6`/Tab-style region cycling (library, preview, properties, timeline) with landmarks. See PR-021.
- Deps: PR-021 | Complexity: S | Priority: P3
- Acceptance: Pressing F6 moves the focus ring through 4 panels.

### KB-039 Native Mac menu bar coverage
- CapCut: The Mac app menu bar mirrors editing commands (Edit, Clip, Timeline/View, Playback, Window, Help > Shortcut).
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: `src/main/menu.ts` has App (Settings…), File, Edit (Undo..Select All, Split, Freeze), View (fullscreen only) and Window. Missing: Clip menu (enable, group, separate audio, speed, ripple delete, insert), Timeline/View items (snapping, ripple, zoom, zoom to fit, markers), Playback menu (play, frame step, go to), and a Help menu (shortcuts, docs). Menu accelerators are not regenerated after the user rebinds.
- Approach: Generate the menu from `commandLabels` plus the current `ShortcutMap` (send the map to main over IPC and rebuild the menu on change). Add checkbox items for the toggles.
- Deps: KB-001 | Complexity: M | Priority: P2
- Acceptance: The View menu shows "Snapping ✓ N". Rebinding snapping to ⇧N updates the menu accelerator.

### KB-040 Clip right-click menu
- CapCut: Clip menu items, roughly: Copy, Cut, Paste, Delete, Split, Copy/Paste attributes, Separate audio, Speed, Reverse, Freeze, Replace clip, Create compound clip / Undo compound clip / Pre-process, Group/Ungroup, Link/Unlink, Show/Hide (enable) clip, Rename, Locate in media, Sync video and audio.
- Sources: [TOURBOX], [FILMORA-TL]
- Status: PARTIAL
- CreatorLand: `TimelinePanel.tsx:465` has Split, Freeze (video), Insert at playhead, Replace clip…, Duplicate, Copy, Cut, Enable/Disable, Group/Ungroup, Delete, Ripple delete. Missing items follow as KB-041..KB-047.
- Approach: Extend the menu array (existing ops in most cases).
- Deps: KB-041..KB-047 | Complexity: S | Priority: P1
- Acceptance: Right-clicking a video shows every listed item that applies to its type.

### KB-041 Clip menu: Paste / Paste attributes
- CapCut: Present.
- Sources: [EDITLOGIC]
- Status: MISSING
- CreatorLand: Copy and Cut are there, but Paste is not.
- Approach: Add `Paste` (runCommand('paste')) and "Paste attributes…" (TL-022).
- Deps: TL-022 | Complexity: S | Priority: P1
- Acceptance: The clip menu Paste inserts the clipboard at the playhead.

### KB-042 Clip menu: Separate / restore audio
- CapCut: "Extract audio".
- Sources: [FILMORA-TL]
- Status: MISSING
- CreatorLand: Only in AudioProperties.
- Approach: Add a menu item calling `separateAudio`/`restoreAudio`.
- Deps: TL-026 | Complexity: S | Priority: P1
- Acceptance: The menu item creates the linked audio clip.

### KB-043 Clip menu: Speed / Reverse / Mirror / Rotate / Crop
- CapCut: Quick actions.
- Sources: [FILMORA-TL]
- Status: MISSING
- CreatorLand: Properties only.
- Approach: Add a "Reverse" item plus a submenu "Speed" (0.5×, 1×, 2×, Custom…) calling `setClipSpeed`.
- Deps: TL-024 | Complexity: S | Priority: P2
- Acceptance: The menu item Reverse marks the clip with the Reverse badge.

### KB-044 Clip menu: Link / Unlink audio
- CapCut: Present when audio is separated.
- Sources: [DEFKEY]
- Status: MISSING
- CreatorLand: No link UI.
- Approach: Set or clear `linkedClipId` (TL-004).
- Deps: TL-004 | Complexity: S | Priority: P2
- Acceptance: Unlink lets the audio move independently.

### KB-045 Clip menu: Locate in media library / Show in Finder
- CapCut: Jumps to the source in the media panel.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Show in Finder exists only on media cards.
- Approach: Items "Show in media" (switch to the media tab, open its folder, scroll to and select the card) and "Show in Finder" (`api.media.reveal`).
- Deps: - | Complexity: S | Priority: P2
- Acceptance: The menu item selects and highlights the media card.

### KB-046 Clip menu: Rename
- CapCut: Present.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: None (TL-044).
- Approach: See TL-044.
- Deps: TL-044 | Complexity: S | Priority: P2
- Acceptance: See TL-044.

### KB-047 Clip menu: Compound clip / Pre-process
- CapCut: Present.
- Sources: [TOURBOX]
- Status: ARCH
- CreatorLand: No feature.
- Approach: See TL-019.
- Deps: TL-019 | Complexity: S | Priority: P1
- Acceptance: See TL-019.

### KB-048 Track header right-click menu
- CapCut: Hide/lock/mute toggles. CapCut track menus are minimal.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `TrackHeader.tsx` (rename, move, add above/below, select all clips, delete). Richer than CapCut. Lock/hide/mute could also go in the menu.
- Deps: - | Complexity: - | Priority: P2
- Acceptance: "Add track below" inserts a track of the same kind.

### KB-049 Empty timeline / ruler right-click menu
- CapCut: Right-clicking empty timeline space offers Paste (at that point), Add marker and similar.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: The App root suppresses the default menu (`App.tsx:92`). There is no handler for empty lanes or the ruler.
- Approach: In `onLanesPointerDown`/`onContextMenu` for empty lanes, offer: Paste here (pasteClips at the clicked time), Close gap (TL-014), Add marker here, Add text here, Select all after this point, Zoom to fit. For the ruler: Add marker, Set In/Out (TL-035).
- Deps: TL-014, TL-035 | Complexity: S | Priority: P2
- Acceptance: Right-clicking an empty lane at 4 s and choosing Paste here pastes the clip at 4 s on that track.

### KB-050 Media library card right-click menu
- CapCut: Add to timeline, Show in folder/Finder, Rename, Delete, plus proxy actions.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `MediaBrowser.tsx:75` (add at playhead, preview and info, rename, move to folder, proxy create/remove/cancel, relink/replace file, Show in Finder, remove) plus a folder menu.
- Deps: - | Complexity: - | Priority: P1
- Acceptance: Show in Finder reveals the file.

### KB-051 Preview canvas right-click menu
- CapCut: Right-clicking a selected layer in the player offers layer actions (copy, paste, delete, arrange order, reset).
- Sources: general knowledge (unconfirmed exact items)
- Status: MISSING
- CreatorLand: No context menu on the canvas (the default menu is suppressed app-wide).
- Approach: In `CanvasOverlay`, on contextmenu hit-test the layer, select it, and show: Copy/Cut/Paste/Delete, Bring forward / Send backward (move the clip to the track above or below via `moveClips` trackDelta), Fit / Fill / Reset transform, Crop, Align submenu.
- Deps: - | Complexity: S | Priority: P2
- Acceptance: Right-clicking a title on the canvas and choosing "Bring forward" moves it above the overlay above it.

### KB-052 Marker and keyframe right-click menus
- CapCut: Marker edit/delete. Keyframe easing.
- Sources: [KFHELP]
- Status: FULL
- CreatorLand: The marker menu (rename, colour, delete) and the keyframe menu (interpolation, delete) in `ClipKeyframes.tsx`.
- Deps: - | Complexity: - | Priority: P2
- Acceptance: Choosing Hold on a keyframe makes the value step.

### KB-053 Library item (effect / filter / transition / text / sticker) right-click: Favorite, Apply to all, Apply
- CapCut: Asset cards have a star (favorite) and, for filters and transitions, "Apply to all".
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Only text templates and edit templates have context menus (`TextLibrary.tsx:121`, `TemplatesTab.tsx:137`).
- Approach: In `LibraryGrid` add a menu with Add to favorites (UI-009), Apply to selected clips, and Apply to all (transitions: TL-042; filters: every clip on the main track).
- Deps: UI-009, TL-042 | Complexity: S | Priority: P2
- Acceptance: "Apply to all" on a filter sets the filter on every main-track clip, in one undo step.

### KB-054 Context menu keyboard navigation
- CapCut: Native menus support arrow keys and Return.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: `ui/ContextMenu.tsx` has `role=menu`/`menuitem` and Esc closes it. There is no ↑/↓/Return navigation and no focus on open.
- Approach: Add a roving tabindex and key handling, and focus the first item on open.
- Deps: PR-021 | Complexity: S | Priority: P2
- Acceptance: Opening the menu then pressing ↓↓ and Return runs the third item.

## User interface and user experience

### UI-001 Editor workspace: library / player / properties / timeline, dark theme
- CapCut: A four-zone dark workspace. The media and asset tabs sit on the left, the player in the centre, details/properties on the right, and the timeline at the bottom.
- Sources: [FILMORA-TL]
- Status: FULL
- CreatorLand: `app/App.tsx` grid layout, `styles/global.css` dark tokens. Screenshot review.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: All four panels are visible on a 1440×900 window with no overlap.

### UI-002 Resizable panels, persisted
- CapCut: Panel dividers can be dragged.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `ui/Resizer.tsx` (mouse plus keyboard), `state/ui.ts` `creatorland.layout.v1`. e2e.
- Deps: - | Complexity: - | Priority: P1
- Acceptance: The library width survives a restart.

### UI-003 Hide/show panels and layout presets
- CapCut: Panels can be collapsed (for example hiding the details panel to enlarge the player). Menu > Layout offers presets and "Reset layout".
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Panels can be resized down to a minimum (220/240 px) but cannot be collapsed. There is no reset and no presets.
- Approach: Add `collapsed: {left,right}` to `Layout`, toggle buttons in the panel headers, View menu items ("Show Library ⌘1", "Show Properties ⌘2"), and "Reset layout" restoring `DEFAULT_LAYOUT`. Presets: Default, Big player, Big timeline.
- Deps: KB-039 | Complexity: S | Priority: P2
- Acceptance: Collapsing the properties panel widens the preview, and Reset layout restores 320/320/300.

### UI-004 Top bar: project name (rename), undo/redo with labels, save state, export
- CapCut: The title bar shows the project name (click to rename), autosave status and an Export button.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `features/toolbar/Toolbar.tsx`: rename on double-click, a dirty dot, undo/redo with action labels, Save, Settings, Export.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: The undo tooltip shows "Undo Move clips" after a drag.

### UI-005 Home screen (project list, new with aspect presets, search, covers, card actions)
- CapCut: The home page has a Create project button, a draft grid with thumbnails, duration and size, search, multi-select delete, and a list/grid toggle.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: `features/home/HomeScreen.tsx`: aspect presets, Projects/Templates tabs, search, covers, menu (open, rename, duplicate, package, Show in Finder, Trash), recovery banner. Missing: sort options, grid/list toggle, multi-select batch delete, and duration/size shown on cards.
- Approach: Add a sort dropdown (modified, name, size) and a list view to the project listing (`main/ipc/project.ts` already returns stats, so add duration/size if absent). Add shift/cmd multi-select with a batch Trash.
- Deps: - | Complexity: S | Priority: P2
- Acceptance: Selecting 3 cards and choosing Move to Trash removes all 3 after one confirmation.

### UI-006 Left asset tabs (media, audio, text, stickers, effects, transitions, filters, templates, AI)
- CapCut: Media / Audio / Text / Stickers / Effects / Transitions / Captions / Filters / Adjustment / Templates / AI tabs.
- Sources: [FILMORA-TL]
- Status: FULL
- CreatorLand: `features/library/LibraryPanel.tsx`. Captions live in the AI and text tabs. Adjustment is a timeline button.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: e2e drives every tab.

### UI-007 Search inside asset tabs
- CapCut: Each asset tab has a search box.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Media, stickers, effects, filters and sounds have search (`LibraryGrid.tsx`, `MediaBrowser.tsx`). Transitions and text templates do not.
- Approach: Reuse the `LibraryGrid` search input in `TransitionsTab` and `TextLibrary`.
- Deps: - | Complexity: S | Priority: P3
- Acceptance: Typing "zoom" in Transitions shows only zoom transitions.

### UI-008 Drag assets (effects, filters, transitions, text, stickers) onto the timeline or a clip
- CapCut: Any asset card can be dragged onto a clip (effect/filter applies to that clip), onto a cut (transition), or onto a track/time (text/sticker/effect as its own timeline item). The + button adds at the playhead.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Media and sounds are draggable (`MediaBrowser.tsx:113`, `SoundsTab.tsx:157`). Effects, filters, transitions, text and stickers are click-to-apply only (apply to the selection or the playhead, `features/effects/apply.ts`). `LibraryGrid` sets `draggable={false}`.
- Approach: Add `ASSET_DRAG_TYPE` with `{kind, id}`. In `TimelinePanel.onDrop`, hit-test the clip under the drop point (effect/filter applies to that clip), the nearest cut within N px (transition via `setTransition`), or empty space (text/sticker/adjustment clip at the drop time). Highlight the target during dragover.
- Deps: TL-041 | Complexity: M | Priority: P1
- Acceptance: Dragging "Dissolve" onto the cut between clips A and B creates a transition between exactly A and B, even if the playhead is elsewhere.

### UI-009 Favorites for assets
- CapCut: Star effects, filters, transitions, text styles and stickers. A Favorites category shows them.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: None.
- Approach: Store favourite ids per asset kind in the app data (main-process JSON, like templates). Add a star on hover in `LibraryGrid` and a "Favorites" chip in `CategoryChips`.
- Deps: KB-053 | Complexity: S | Priority: P2
- Acceptance: A starred filter appears under Favorites after a restart.

### UI-010 Live hover preview of assets in the player
- CapCut: Hovering an effect or filter previews it on the selected clip in the player.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `features/effects/hoverPreview.ts`, `livepreview.e2e.cjs`.
- Deps: - | Complexity: - | Priority: P1
- Acceptance: The player pixels change on hover and are restored on leave, with no undo step added.

### UI-011 Transition hover preview in the player
- CapCut: Hovering a transition plays it across the current cut in the player.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: The animated preview plays on the card only (CHECKLIST §9-11).
- Approach: Extend `hoverPreview` with a transition override (a temporary `transitions` entry at the nearest cut) and loop the player over the cut window while hovering.
- Deps: - | Complexity: M | Priority: P3
- Acceptance: Hovering Spin loops the cut region in the player with spin applied, and the project is unchanged after leaving.

### UI-012 Properties panel organised in tabs (Video: Basic / Remove BG / Mask / Adjust / Animation / Speed / Audio)
- CapCut: The right panel has top-level tabs per clip type with sub-tabs, so a section can be found without scrolling.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: `features/properties/PropertiesPanel.tsx` stacks every section in one long scroll (Visual, Style, Adjust, Color, Animation, Motion, Effects, Audio…). There are no tabs and no section collapse memory.
- Approach: Add a tab bar (Video / Audio / Speed / Animation / Adjust / Effects / AI) mapping to existing section components. Remember the last tab per clip type. This also gives KB-025 its focus targets.
- Deps: - | Complexity: M | Priority: P1
- Acceptance: Selecting a video clip shows tabs. Choosing Audio shows only the audio sections, and the choice persists when another video is selected.

### UI-013 Reset buttons per property group
- CapCut: Every section header has a reset icon.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Reset exists for transform (`VisualStyleSections.tsx:125`), colour and curves (`ColorSection.tsx`). Adjust, mask, audio, text style and effects have no section reset.
- Approach: Add a generic `SectionHeader` with `onReset` that restores the factory defaults (`core/model/factories.ts`) for that group's paths.
- Deps: - | Complexity: S | Priority: P2
- Acceptance: Reset on Adjust sets every slider back to 0, in one undo step.

### UI-014 Scrubbable numeric fields and sliders with direct entry
- CapCut: Sliders with a numeric box. Drag to scrub.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `ui/NumberField.tsx` (drag-to-scrub label, one undo step per scrub).
- Deps: - | Complexity: - | Priority: P1
- Acceptance: One scrub is one undo step.

### UI-015 Tooltips with shortcuts, toasts with undo label
- CapCut: Tooltips and transient notifications.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `ui/Tooltip.tsx`, `ui/Toasts.tsx` (aria-live). Toasts have no "Undo" action button.
- Deps: - | Complexity: - | Priority: P2
- Acceptance: Hovering Split shows "Split ⌘B".

### UI-016 Toast "Undo" action for destructive operations
- CapCut: Some operations show a notice with an action.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Toasts are text only.
- Approach: Add an optional `action {label, run}` to `Toast` and use it for delete, ripple delete, remove media and delete track.
- Deps: - | Complexity: S | Priority: P3
- Acceptance: Deleting a track shows a toast with Undo, and clicking it restores the track.

### UI-017 Player controls (timecode, play, step, ratio, quality, zoom, fullscreen)
- CapCut: The player shows current/total time, ratio, a quality menu ("Performance / Full quality"), fullscreen and zoom.
- Sources: [PERF]
- Status: FULL
- CreatorLand: `features/preview/PreviewPanel.tsx` (ratio, quality 1/½/¼, canvas zoom, safe areas, grid, snapping, follow player, transport, fullscreen). Quality and zoom are untested.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: Switching to 9:16 changes the canvas aspect.

### UI-018 Click timecode to type a time (jump to time)
- CapCut: Clicking the player timecode lets you type a time and jump there.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: The timecode is display-only (`timeline__time`, preview time). Clip Start and Duration in Properties are read-only text.
- Approach: Make the timecode an input that parses `HH:MM:SS:FF` or seconds (add `parseTimecode` in `core/model/time.ts`) and calls `setPlayhead(snapToFrame)`. Reuse it to make clip Start and Duration editable in Properties (moveClip / trimClipEnd).
- Deps: - | Complexity: S | Priority: P2
- Acceptance: Typing 00:00:05:12 moves the playhead to 5 s plus 12 frames. Typing a clip duration of 3 s trims the clip end.

### UI-019 Loop playback / play range
- CapCut: The player has a loop toggle. With an In/Out range set, playback loops within it.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Playback stops at the end of the project.
- Approach: Add a `loop` flag in preview settings. In the playback clock, at range end (or project end) seek back to range start (or 0) and keep playing.
- Deps: TL-035 | Complexity: S | Priority: P2
- Acceptance: With loop on and range 2-4 s, after 5 s of playback the playhead is between 2 and 4 s.

### UI-020 Player safe zones for platforms (TikTok/Reels/Shorts UI overlays)
- CapCut: Player overlay option showing where TikTok or YouTube Shorts UI elements cover the frame.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Generic title/action safe areas plus a thirds grid (`CanvasOverlay.tsx`). No platform-specific overlays.
- Approach: Add overlay presets (TikTok, Reels, Shorts) drawn as translucent masks in `CanvasOverlay`, selectable in the safe-area toggle.
- Deps: - | Complexity: S | Priority: P2
- Acceptance: Choosing TikTok shows a right-side button column and a bottom caption zone on 9:16.

### UI-021 Background job feedback (conversion, proxies, AI, export)
- CapCut: Progress shown inline.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Media job badges, the AI job queue and the export queue with ETA (CHECKLIST §3, §14, §18).
- Deps: - | Complexity: - | Priority: P1
- Acceptance: A proxy job shows a percentage that reaches 100.

### UI-022 Export finished notification and Dock progress
- CapCut: A notification or dialog when the export finishes.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Export history in the app. No `BrowserWindow.setProgressBar`, no Dock badge and no macOS notification.
- Approach: In `main/export` job progress, call `win.setProgressBar(fraction)`. On completion, show `new Notification({title:'Export finished'})` (local, offline), plus `app.dock.bounce('informational')`.
- Deps: - | Complexity: S | Priority: P2
- Acceptance: During export the Dock icon shows a progress bar, and on completion a macOS notification appears.

### UI-023 Window state restore
- CapCut: Reopens at the last window size and position.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: `main/index.ts:29` always opens at 1600×980.
- Approach: Save `getBounds()` and the maximized state to the state dir on close, and restore them (clamped to the visible displays).
- Deps: - | Complexity: S | Priority: P3
- Acceptance: Resize, quit and relaunch: the window keeps its size.

### UI-024 First-run onboarding / feature tips / Help menu
- CapCut: New-feature tooltips, a beginner guide and links to the help center.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: No onboarding and no Help menu. Inline hints exist in some tabs.
- Approach: Add a Help menu (Keyboard shortcuts, "Getting started" dialog with bundled offline docs). A one-time coach-mark overlay on first launch, stored in localStorage.
- Deps: KB-039 | Complexity: S | Priority: P3
- Acceptance: The first launch shows the getting-started dialog once. Help > Keyboard Shortcuts opens the editor.

### UI-025 Confirmation for destructive actions
- CapCut: Confirms deleting drafts and similar actions.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Trash and pack removal confirm. Delete track with clips, remove media in use and delete folder happen immediately (undoable).
- Approach: Because everything is undoable, prefer UI-016 (toast with Undo) over modal confirms. Confirm only for non-undoable file operations.
- Deps: UI-016 | Complexity: S | Priority: P3
- Acceptance: Deleting a track that holds clips shows a toast with an Undo action.

### UI-026 Canvas selection, handles, snapping guides
- CapCut: A bounding box with corner, edge and rotate handles, plus alignment guides.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `features/preview/CanvasOverlay.tsx`. e2e.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: Dragging near the centre snaps the layer to the centre.

### UI-027 Media panel view options (thumbnail size, list view, "used" badge)
- CapCut: Media cards show an "Added" check when the media is used on the timeline. Grid and list views are available.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Grid with posters, duration, sort and filter. Usage appears only in the preview/info dialog. No in-use badge, no list view and no size slider.
- Approach: Compute the set of used media ids from `project.clips` and add a badge to `media-card`. Add a list view toggle.
- Deps: - | Complexity: S | Priority: P2
- Acceptance: After a media file is added to the timeline its card shows the used badge, and removing the clip removes the badge.

### UI-028 Empty-state hints and inline guidance
- CapCut: Placeholder prompts ("Drag media here").
- Sources: general knowledge
- Status: FULL
- CreatorLand: Hints in the transitions tab, library and properties ("Select a clip…").
- Deps: - | Complexity: - | Priority: P3
- Acceptance: An empty project shows the drop prompt.

### UI-029 Multi-selection properties (edit several clips at once)
- CapCut: With several clips selected, some properties (volume, speed, filter) can be applied to all of them.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: With several clips selected, the panel shows "N clips selected" with limited content (`PropertiesPanel.tsx:254`). Library apply actions use the selection.
- Approach: Show the shared sections (Volume, Opacity, Speed, Filter intensity) that write to every selected clip in one `apply`.
- Deps: - | Complexity: M | Priority: P2
- Acceptance: With 3 clips selected, setting volume to -6 dB changes all 3, and one undo reverts all.

## Accessibility and application preferences/settings

### PR-001 Settings window with categories
- CapCut: Menu > Settings (gear) has tabs General, Performance, Project/Cache, and Shortcuts (Help > Shortcut).
- Sources: [PERF]
- Status: PARTIAL
- CreatorLand: The Settings button and ⌘, open only the shortcuts dialog (`commands.ts` `settings` case, comment "more join it later"). The toolbar label says "Settings: keyboard shortcuts". Other prefs are scattered: autosave on the Home screen, proxies in the Library, preview prefs in the Preview, freeze length in Properties.
- Approach: Add `features/settings/SettingsDialog.tsx` with sidebar tabs (General, Editing, Playback & Performance, Storage, Accessibility, Shortcuts = the existing dialog body). Back it with a `usePrefs` zustand store persisted through main (JSON in `stateDir`) so main-side prefs (paths, cache) work.
- Deps: PR-002..PR-020 | Complexity: M | Priority: P1
- Acceptance: ⌘, opens Settings on General, and Shortcuts is one of its tabs.

### PR-002 Project (draft) location
- CapCut: Settings > General > Draft location lets you choose where projects are stored.
- Sources: https://editlogic.io/where-are-capcut-drafts-stored-windows/
- Status: MISSING
- CreatorLand: Fixed at `~/Movies/CreatorLand/Projects` (`main/services/appPaths.ts:36`). It can be overridden only through the env var `CREATORLAND_HOME`.
- Approach: Store `projectsRoot` in main prefs. A folder picker in Settings updates it and `IPC.projectFolders`. Offer "Move existing projects" (copy plus verify). Keep the `inside()` path guard working for the new root.
- Deps: PR-001 | Complexity: S | Priority: P2
- Acceptance: After choosing /Volumes/X/CL, new projects save there and appear on the Home screen.

### PR-003 Cache size and clear cache
- CapCut: Settings > Project shows the cache size with a delete button. Projects and media are untouched.
- Sources: [PERF]
- Status: MISSING
- CreatorLand: `cacheDir()` (userData/Cache) holds thumbnails, waveforms, PCM, proxies, mattes and analysis. There is no UI to see or clear it.
- Approach: Add IPC `cache:stats` (du per subdir) and `cache:clear(subdirs)` that refuses while jobs run and skips proxies in use unless chosen. Show per-category sizes in Settings > Storage.
- Deps: PR-001 | Complexity: S | Priority: P1
- Acceptance: Clear thumbnails drops the reported size to ~0, and thumbnails regenerate when a project is opened.

### PR-004 Proxy settings (enable, resolution, auto-create on import)
- CapCut: Settings > Performance has a Proxy toggle with resolution (720p/540p). Proxies are created automatically for large media.
- Sources: [PERF]
- Status: PARTIAL
- CreatorLand: A global "use proxies" toggle (`state/ui.ts useProxies`) and per-media "Create proxy" (≤540p). No resolution choice and no auto-create above a threshold.
- Approach: Add prefs `proxyResolution` (540/720/1080) passed to the proxy job args, and `autoProxy: off|>1080p|>4K` triggered after import.
- Deps: PR-001 | Complexity: S | Priority: P2
- Acceptance: With auto-proxy >4K, importing a 4K clip queues a proxy job automatically.

### PR-005 Hardware decoding / encoding toggles
- CapCut: Settings > Performance has "Speed up hardware decoding" and "Speed up hardware encoding" checkboxes.
- Sources: [PERF]
- Status: PARTIAL
- CreatorLand: Encoding: the export dialog shows "Hardware encoding" and picks VideoToolbox after a test encode (`ExportDialog.tsx:160-235`). Decoding: always Chromium/WebCodecs with no switch.
- Approach: Add a global default "Prefer hardware encoding" used by the export dialog, and a "Hardware video decoding" pref that sets `hardwareAcceleration: 'prefer-software'` in WebCodecs configs and the Chromium switch `--disable-accelerated-video-decode` on relaunch.
- Deps: PR-001 | Complexity: S | Priority: P3
- Acceptance: Turning hardware decoding off and relaunching still plays and exports correctly (software path).

### PR-006 Auto-save preference
- CapCut: Drafts are saved automatically and continuously.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: An auto-save checkbox on the Home screen (`HomeScreen.tsx:161`). The interval is fixed at 30 s (`AUTOSAVE_FILE_MS`). Crash recovery exists.
- Approach: Move the toggle into Settings > General and add an interval choice (10 s/30 s/2 min). Keep the Home checkbox as a shortcut.
- Deps: PR-001 | Complexity: S | Priority: P3
- Acceptance: With a 10 s interval, an edit is on disk within 12 s.

### PR-007 Default durations (image/photo, text, transition, freeze)
- CapCut: Settings let you set the default length of photos, and of freeze frames and transitions.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Constants: `DEFAULT_IMAGE_DURATION` and `DEFAULT_TEXT_DURATION` of 5 s (`core/model/factories.ts:40`). Freeze length is remembered (`freezePref.ts`). The transition duration is a slider in the tab that is not persisted.
- Approach: Add `prefs.defaults {image, text, transition, freeze}`, passed into `placeMediaSequence`/`createImageClip`/`applyTransitionHere` (the factories already take a `duration` parameter).
- Deps: PR-001 | Complexity: S | Priority: P2
- Acceptance: With a 3 s image default, a dropped photo is 3 s long.

### PR-008 New project defaults (resolution/aspect, frame rate, "match first clip")
- CapCut: Project settings default to adapting to the first added clip (ratio and frame rate), or a fixed preset.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Aspect presets at creation, per-project fps select, and a "Use 59.94 fps (footage)" button (`MatchFootageFps`). Nothing adapts automatically to the first clip, and there is no default fps pref.
- Approach: Add a pref `newProjectFps` (default 30 or "match first clip"). On the first media placement into an empty project, when "Original/auto" was chosen, set width, height and fps from the media.
- Deps: PR-001 | Complexity: S | Priority: P2
- Acceptance: In a new "Auto" project, adding a 1080×1920 60 fps clip sets the project to 9:16 at 60 fps.

### PR-009 Interface language
- CapCut: 20+ UI languages, chosen in settings.
- Sources: [LANG]
- Status: MISSING
- CreatorLand: English strings are hard-coded in components. There is no i18n layer.
- Approach: Introduce a light message catalog (`t('id')`) and migrate strings incrementally (menus and toolbar first). Electron `app.getLocale()` sets the default. The offline constraint is fine.
- Deps: - | Complexity: L | Priority: P3
- Acceptance: Switching to French translates the menus, toolbar and context menus after a relaunch.

### PR-010 Appearance: theme / UI scale
- CapCut: Dark UI only (no light theme in most builds). The UI scales with OS display settings.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Dark only (`color-scheme: dark`). No UI zoom or scale pref: Electron's zoom roles are absent from the View menu in packaged builds.
- Approach: Add an "Interface size" pref (90-125%) using `webContents.setZoomFactor`, plus View menu zoom in/out/reset. Layout must stay usable at 125% on 1440×900.
- Deps: PR-001 | Complexity: S | Priority: P2
- Acceptance: At 125% all panels render without clipped toolbars at the minimum window size.

### PR-011 Timeline preferences (follow playhead, default zoom, thumbnails/waveforms on clips)
- CapCut: The timeline has toggles for waveforms and thumbnail display, the snapping default and the preview axis.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Snapping and ripple toggles exist but are not persisted across sessions (editor store state). Thumbnails and waveforms are always on, and auto-scroll is always on.
- Approach: Persist `snapping`/`rippleMode`/`mainMagnet`/`linkage`/`skim` in prefs. Add toggles "Show thumbnails", "Show waveforms" and "Auto-scroll while playing".
- Deps: PR-001, TL-002, TL-004, TL-005 | Complexity: S | Priority: P2
- Acceptance: Turning snapping off, restarting and reopening a project keeps snapping off.

### PR-012 Playback/navigation preferences (shift-step size, playback start behaviour)
- CapCut: Fixed. Varies by build.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Fixed 1 s shift-step. Play at the end restarts from 0.
- Approach: Prefs `shiftStep` (frames or seconds) and "After stop: return to start position" (a common NLE pref).
- Deps: KB-005 | Complexity: S | Priority: P3
- Acceptance: With the 5-frame setting, ⇧→ moves 5 frames.

### PR-013 Export defaults (location, format preset)
- CapCut: The export dialog remembers the last location and settings.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: The save dialog defaults to `~/Movies` (`main/ipc/export.ts:52`). "Match source" fps is remembered. Other settings are not persisted as a default preset across projects (to verify in the export audit).
- Approach: Persist the last export settings and folder in prefs, and offer "Set as default".
- Deps: PR-001 | Complexity: S | Priority: P2
- Acceptance: After exporting to /tmp/out as HEVC, the next export dialog opens with HEVC and /tmp/out.

### PR-014 Reset all preferences
- CapCut: Not prominent (reinstalling resets).
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Prefs are spread over localStorage keys (`creatorland.layout.v1`, `shortcuts.v1`, `preview.v1`, `useProxies`, `autosave`).
- Approach: Add a "Reset all settings" button that clears these keys and the main-process prefs.
- Deps: PR-001 | Complexity: S | Priority: P3
- Acceptance: After a reset, the layout, shortcuts and preview prefs return to their defaults.

### PR-015 Privacy / offline guarantees surfaced in settings
- CapCut: Account, cloud space and sign-in settings (cloud features are not applicable here).
- Sources: general knowledge
- Status: INFEASIBLE
- CreatorLand: The app is fully offline with no account (CHECKLIST §1). Cloud drafts, team spaces and account settings are intentionally absent. Optional: an "AI models" storage section already exists in the AI tab.
- Approach: n/a (show an "Offline, no telemetry" note in Settings > General).
- Deps: - | Complexity: S | Priority: P3
- Acceptance: n/a

### PR-016 Keyboard operability of the timeline (focusable clips, move/trim with keys)
- CapCut: Limited, mouse-centric.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Clips are `div`s without `tabIndex` or ARIA roles (`ClipView.tsx`). Selection is mouse-only apart from select all and the track menu.
- Approach: Give clips `role="button"`, `tabIndex` (roving within a track), `aria-label` (name, start, duration) and `aria-selected`. Arrow keys move focus to the previous or next clip on the track, ⌥↑/↓ change track, and Space/Return selects. Combine with TL-048 nudge.
- Deps: TL-048 | Complexity: M | Priority: P2
- Acceptance: Using only the keyboard, a user can focus the third clip, select it and delete it.

### PR-017 Visible focus indicators
- CapCut: Not documented.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Inputs, selects and textareas have a focus ring (`styles/global.css:78`). Buttons and icon buttons reset `outline: none` (`styles/app.css:57`, `global.css:75`) without a `:focus-visible` replacement. No `focus-visible` rules exist anywhere.
- Approach: Add `:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px }` for buttons, cards, tabs and menu items.
- Deps: - | Complexity: S | Priority: P2
- Acceptance: Tabbing through the toolbar shows a ring on each button.

### PR-018 Screen reader labels and live regions
- CapCut: Minimal.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: IconButtons carry `aria-label` (`ui/IconButton.tsx`). Panels are labelled sections. Toasts are `aria-live=polite`. Dialogs use `role=dialog`. Gaps: clips, timeline ruler and player canvas have no accessible names. The playhead timecode is not announced, and asset cards are canvas-only thumbnails (they have names).
- Approach: Add `aria-label`s on clips and markers. Make the ruler a `role=slider` with `aria-valuetext` timecode. Add an `aria-live` announcement on command toasts (already present).
- Deps: PR-016 | Complexity: S | Priority: P3
- Acceptance: VoiceOver reads "Video clip Beach.mp4, starts 0:05, 3 seconds" when a clip is focused.

### PR-019 Reduced motion
- CapCut: n/a.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Animated hover thumbnails and transition cards play continuously. No `prefers-reduced-motion` handling.
- Approach: Respect `prefers-reduced-motion` (and add a pref): pause card animations unless hovered or clicked, and disable UI transitions.
- Deps: - | Complexity: S | Priority: P3
- Acceptance: With macOS "Reduce motion" on, effect cards do not animate until clicked.

### PR-020 Contrast and colour-independent cues
- CapCut: Dark UI with low-contrast secondary text.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: The token `--text-3: #5d6170` on a near-black background is below WCAG AA for text. Track kinds and selection rely partly on colour. Marker colours are user-selectable.
- Approach: Raise `--text-2`/`--text-3` to meet 4.5:1 for text. Add a "High contrast" pref that strengthens borders and selection outlines. Keep the icon and shape cues already used (track icons, badges).
- Deps: PR-001 | Complexity: S | Priority: P3
- Acceptance: Every text token measures ≥4.5:1 against its panel background.

### PR-021 Panel landmarks and focus cycling
- CapCut: Tab cycles panels.
- Sources: [EDITLOGIC]
- Status: PARTIAL
- CreatorLand: Panels are `<section aria-label>` (Preview, Properties, Timeline), but there is no shortcut to move focus between them.
- Approach: F6 / ⇧F6 cycle the focus to each panel's first focusable element (KB-038).
- Deps: KB-038 | Complexity: S | Priority: P3
- Acceptance: F6 moves focus Library → Preview → Properties → Timeline.

### PR-022 Caption display preferences for accessibility (default caption style)
- CapCut: Caption templates and a default style can be applied to all captions.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: "Style whole track" and 7 animated styles (CHECKLIST §10, §18). No saved default caption style used for new auto-captions.
- Approach: Add a pref `defaultCaptionStyle` (a saved text style id) applied by the auto-caption and SRT import paths.
- Deps: PR-001 | Complexity: S | Priority: P3
- Acceptance: With a default style "Bold yellow", newly generated captions use it.
