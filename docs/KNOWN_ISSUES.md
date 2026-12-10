# Known issues

Each batch stream lists what it left out or could not verify. Items are grouped by stream; IDs refer to CAPCUT_FEATURE_AUDIT.md.

## Carried over / found during the audit

Carried over from earlier work (see docs/CHECKLIST.md for details):
- Files tagged bt470bg with unknown primaries decode with different colours in the export's WebCodecs decoder than in `<video>`.
- preview.e2e "no constant offset from the clock" and freeze.e2e "renders black under 2-core load" are known 2-core CI timing flakes.
- macOS runner: gpuexport "HDR GPU export matches CPU" measures 28 dB (HLG tone mapping differs on that runner).
- Files whose streams all start well after 0 (.MTS) map video time with a constant offset.
- Real AI models (Whisper word timestamps, MODNet) and macOS voices are untested in the cloud container.

Found during the CapCut audit (2026-12-10):
- docs/CHECKLIST.md row "Display waveforms on clips" is marked ⬜ but waveforms are drawn (stale row); "Workers ⬜" is also stale.
- Animated GIF/WebP stickers and media draw only their first frame (createImageBitmap).
- Transitions can't be removed except with undo (fixed in batch 1 if listed in PROGRESS.md).
- Buttons have `outline: none` with no `:focus-visible` replacement.

## Batch 1, stream 1A: Core timeline

- Shuttle at rates other than 1× has no sound, and the preview seeks frame by frame (choppy on heavy media), as allowed.
- When dragging Main clips with the magnet on, only a slot or ghost marker shows until the drop. Clips don't move live.
- Each magnet or linkage toggle is an undo step, because they are project settings.

## Batch 1, stream 1B: Copy/paste attributes, multi-clip edit

- Pasting Speed keeps each target's source span; a slower speed that does not fit before the next clip is skipped for that clip with a toast reason (rest of the paste applies). Speed is unticked by default in the dialog.
- Pasting the transform detaches motion-tracking (transform target) and follow-cam on the target, since generated keyframes would otherwise overwrite it.
- Blur-region clips only carry blend + mask; freeze frames carry no speed.
- Multi-clip panel does not edit effect stacks, masks or chroma key (use Paste attributes for those).

## Batch 1, stream 1C: Transitions and library drag

- No easing per transition (the model has none; TR-017).
- The drop highlight for stickers and text is a line at the drop time, not a box the size of the clip, because the size isn't known until the sticker is imported.
- Toasts overlap the bottom of the timeline and swallow clicks there until they fade. This was already the case and only matters in e2e (the new e2e waits them out).
- The library-drag e2e uses dispatched HTML5 drag events, like sfx.e2e, rather than real OS drag.

## Batch 1, stream 1D: Audio fades and keyframe lines

- Line resolution on a 52 px audio track is ~1.5 dB/px (Shift for fine, or type in Properties).
- With a user fade and a crossfade on the same edge, the fade is measured from the extended segment edge.

## Batch 1, stream 1E: Transcript editing and pause removal

- The transcript comes from captions. Words in a caption cut by hand are the estimated times (wordsForText). Real Whisper word accuracy is untested (huggingface blocked); the fake recognizer is used in e2e.
- Pause detection uses the speech-band (200 Hz-3.5 kHz) level, so the manual dB is that level, not full-band RMS. Pauses are not shaded on the timeline (shown as a list only).
- Cuts touch the clip's tracks + linked audio + grouped clips + subtitle tracks. Other tracks (music, b-roll) don't move unless "Cut every track" is ticked. That can interact with 1A's TL-004 attached-clip linkage when merged. A locked subtitle track blocks the cut with an error (on purpose, to avoid desync).
- Markers and Project.range (1A) are not shifted by ripple cuts.

## Batch 1, stream 1F: Auto colour and colour match

- Auto adjust white balance uses the additive temperature/tint sliders (±0.1 per channel): very strong casts (> ~20 %) cannot be fully neutralised within slider range; the solver then trades balance against exposure.
- Colour match maps onto 6 Adjust sliders (not a baked LUT): matches Lab mean well, std only approximately; strongly non-linear looks (e.g. split toning) aren't reproduced.
- Analysis blocks the renderer thread ~0.3–1 s during the solve (button shows "Analysing…"); no Web Worker (CSP/file:// risk).
- Chroma key is ignored while sampling (keyed-out areas count in the stats).
- Presets store the LUT/filter id only; a preset referencing an imported LUT needs that LUT in the library ("LUT unavailable" hint otherwise).
- `window.__clColor` test hook added (renderer-only diagnostics).

## Batch 1, stream 1G: Reverse, speed, masks

- Reversed preview copy is ≤1080p H.264 (preview only); a 10-min clip takes a while to prepare (progress shown in the Speed panel; until it is ready playback falls back to the old seek-driven reverse). The job is not retried in the same session if it fails (toast shown).
- Above 10× clips are silent (by design, like CapCut); above 16× the preview seeks per frame (choppy but correct); export always exact.
- Mask handle mode is explicit ("Adjust on player" in the Mask section, auto-on when a shape is picked; Enter/Esc to finish) so dragging a layer and dragging its mask don't fight.
- EffectsProperties' "Loop animation" select does not list combo presets (combo is set in the Animation section; choosing a loop there replaces a combo).

## Batch 1, stream 1H: Media import (GIF, TS, image sequences)

- The Linux static ffmpeg/ffprobe builds in node_modules segfault on ANY MPEG-TS input (.ts/.mts/.m2ts) in this container (system /usr/bin/ffmpeg reads them fine). TS import/convert is therefore not exercised here (unit test skips TS when the bundled ffprobe can't read it). Needs a check on a Mac with the bundled darwin builds (AVCHD .MTS import).
- Animated WebP shares the GIF path but has no automated test; a GIF longer than 1000 frames loops over its first 1000.
- Direct export with an animated image makes one overlay PNG per output frame (falls back to the frame renderer past 1500 states) — correct but slower than a still.
- Multi-select drag of several cards onto the timeline is not implemented (drag still carries one item; batch add is via button/menu).

## Batch 2, stream 2A: Text: inline edit, per-letter, captions sidecar

- Per-letter presets apply to straight, non-caption-animated text; curved text or word-animated captions draw without the per-letter effect.
- Caption sidecar is written when the export is queued (not after it finishes); only the top visible caption track is used.
- Inline editor caret alignment for wrapped text can drift slightly from the canvas layout (textarea wrapping vs canvas measurer); the text itself is always drawn by the canvas.
- TX-035 UI path only unit-tested (needs Whisper).

## Batch 2, stream 2B: Libraries: favourites, brand kit, presets

- No e2e for brand fonts, animation/audio presets or the text-length pref; these have unit tests only.
- `text.e2e.cjs` failed once with a startup race (the `.toolbar` wait timed out while the projects dashboard was still loading). It passed on the rerun.

## Batch 2, stream 2C: Timeline: skimming, unlink, crop, keymaps

- After Unlink, "Restore audio" on the video turns its own sound back on, while the unlinked audio clip stays. Unlink is meant as "this audio is now independent".
- An overlay moved to a new track leaves its old track in place, even if it is now empty, the same as other moves.
- Skimming shows picture only (no audio scrub).
- The crop ratio lock is editor state: it is not saved, and it resets when another clip is cropped. The crop values themselves are saved.
- Keymap presets are approximations of the other editors' keys, limited to commands we have.

## Batch 2, stream 2D: Audio: voice changer and effects

- The vinyl voice preset leaves out crackle, because `aeval` segfaults in the bundled FFmpeg.
- Pitch-shifting presets move onsets by up to about 15 ms (WSOLA).
- If FFmpeg has no rubberband, pitch and formant fall back to asetrate+atempo plus a tone tilt, which sounds rougher.
- Latency compensation has not been checked on real hardware.

## Batch 2, stream 2E: Effects: effect segments and hover loops

- Effect segments are created on the adjustment track, which sits under text tracks. So 'All layers below' does not grade titles unless the track is moved above them. The e2e reorders the track to test this.
- The TR-012 hover loop uses the existing live-preview path. On very slow machines the loop shows fewer distinct frames. The e2e requires at least 3 distinct frames and saw 3 in both runs, so it could be flaky under load.
- Under heavy CPU load the existing rollingShutter unit test can hit its 5 s timeout. That test is not part of this stream. The particle test's timeout was raised to 30 s.
- The livepreview CHECKLIST row still says "Transitions preview on the card only". The new 2E row supersedes it.
- Everything was checked on Linux with SwiftShader only, not on a real Mac GPU.

## Batch 2, stream 2F: Export: GIF, alpha, cover, audio formats

- Bug fixed during e2e: the CoverTile replaced React-owned children imperatively, causing a `removeChild` page error.
- Cover embedding works for MP4 only; MOV and WebM get a sidecar JPEG instead.
- ProRes alpha probes as yuva444p12le, which is what ffmpeg reports for prores_ks 4444.
- GIF and alpha exports always take the frame-by-frame path, so they are slower than direct or GPU exports.
- The "Don't Save" fix sets `hasProject=false`. After "Don't Save" with a cancelled Open dialog, the editor still shows the discarded work, but it will no longer prompt.
- No visual check on a Mac: notifications, Dock badge, or the look of the UI-scale and checkerboard.
- `tests/core/rollingShutter.test.ts` timed out once when vitest ran alongside an e2e. It passes alone and in a clean full run.

## Batch 2, stream 2G: Compound clips

- No Pre-process cache; deep or heavy compounds render live each frame (one extra canvas-size draw per compound).
- Compound visual/audio props (transform, effects, volume) are dropped on Break apart (inner clips keep their own).
- Audio: no transition crossfade at a compound clip's own cuts; loudness normalization of clips inside a compound isn't auto-measured before export (withMeasuredLoudness only scans top-level clips); inner speed-curve clips cropped by a compound trim keep their whole-clip curve shape; inner pan keyframes are approximate when the compound speed != 1.
- Live preview: clips inside compounds aren't pre-rolled before they appear (lookahead covers top-level clips only); stabilized inner clips don't get the playing-frame grab correction.
- Crop-on-canvas and chroma-key UI are not shown for compounds (the resolver/compositor support them).
- Clicking transparent parts of a full-canvas compound in the preview selects the compound.
- Navigation (open/close) is part of undo history: undoing past "Open compound clip" goes back to the parent.

## Batch 2, stream 2H: Derived video: optical flow, noise reduction, matte refine

- FFmpeg minterpolate and ISNet are CPU-only and slow on long clips or at 4K. Renders are cancellable and cached, and preview falls back to blending until a render is ready.
- The first ~5 flow frames after a clip start are softer, because minterpolate warms up.
- Model downloads in the app use Electron net.fetch from github.com release URLs. The real download path was only exercised with a local HTTP server in tests; the model files were fetched separately for testing.
- Clips using noise reduction, optical flow or edge refine fall back to frame-by-frame export, which the export dialog explains.
- Pre-existing: smoothmotion.e2e "live playback draws blended frames" fails under load (got 4/9/7, needs 10). It fails the same way on base commit 8c9c8c0 (7), so it is not caused by this stream.

## Integration (batch 1+2)

- Shortcut changes to remove collisions: add beat marker is Shift+B (B is the blade), go to time is Cmd+J (Cmd+G is group).
- Under heavy parallel load a few e2e checks are timing-sensitive (appshell selection count, smoothmotion live blending, livepreview paused stability, keyframes linear midpoint); each passes when run alone.


## Batch 3, stream 3A: Timeline, keyboard and player tools

- The disk filled up (0 MB free) during the final checks. About 48 GB is /tmp/creatorland-audio2d-e2e-* and other streams' e2e dirs, which I did not delete. So:
  - The full `npx vitest run` could not finish cleanly: tests/main tests that write to /tmp failed, and the run reported ENOSPC.
  - insert.e2e failed with ENOSPC.
  - The final timeline3a rerun after the menu-wait change was not repeated. The change only replaces fixed sleeps with polling, and the earlier full run passed.
  Rerun these once space is freed.
- No collapse-track UI (TL-052). No editor for clip marker notes.

## Batch 3, stream 3B: Preferences, accessibility, templates

- The auto-save interval counts from the last *completed* save. A save that finishes after a newer edit does not reset the timer (pre-existing session.ts behaviour), so the next file save can come earlier than the interval. This is harmless.
- If setHardwareDecoding fails over IPC, the optimistic checkbox state stays until the dialog is reopened.

## Batch 3, stream 3C: Masks, compositing, photo tools

- keyframes.e2e: NOT a regression. On a temporary worktree of base a06cde8 it failed the same way under load (stale
  preview pixel 28,42,58 read 350 ms after a playhead change; base failed 2 of 3, branch 2 of 3 runs at load 11-19), and
  it passes on the branch at moderate load (passed 3 more times, including in the final run). A timing flake of the test's
  fixed 350 ms wait.
- effects.e2e: body-offset / body-dashed (from MK-015) now run on the cutout like the other body effects; thresholds for the
  thin dashed stroke (0.4) and oil paint on the flat test scene (0.5) lowered in the test.
- Image sequences of stills with alpha are VP9 WebM; very long sequences encode synchronously in main (no progress bar,
  a toast says it is building). Live Photo pairing needs the .MOV next to the still with the same name.
- Photo frames are not clipped by the clip's mask and are mirrored with the picture when flipped.
- The new blend modes (linear-burn/subtract/divide) and track mattes use getImageData per layer. This is correct but slower than
  composite ops.

## Batch 3, stream 3D: Text styling, templates, transitions, AutoCut

None found. Docs (CHECKLIST/ARCHITECTURE) not updated by this stream.

## Batch 3, stream 3E: Audio, recording, export options

- Screen recording records the mic only (no system audio; macOS has no loopback).
- The badge context menu "Apply to all cuts on this track" on an audio crossfade gives the error toast "no cuts" (visual cuts only).
- A long take is streamed to disk, but the transcode runs after Stop (it can take a while).

## Batch 3, stream 3F: Render cache and long sessions

- Soak RSS ceiling (1.5×) had ~5% headroom at 240 s on the shared box; the curve plateaus, but it could flake under very different load.
- GPU export path ignores the cache (see EX-029).

## Batch 3, stream 3G: Local AI models

- In the e2e, auto reframe lags behind the fast-moving box with the default "balanced" smoothing at 3.5 s, so the test only checks that the subject is in frame. ai.e2e's stricter centre check passes, and I didn't find the reason for the difference.
- Before the model is installed, the renderer caches AI-mode audio (served by the standard filter) under the neural key. It drops that cache when any download finishes.

## Integration (batch 3)

- Shortcut change: player rulers are Cmd+Opt+Shift+R (Cmd+Opt+R is render preview).
- Two features overlapped and were unified: one Shift+arrow step preference (amount + frames/seconds) and one F6 panel-focus implementation.
- The render-cache scan resolves every frame of the timeline in the background; on a 2-hour, 3,000-clip timeline it takes a while but yields every 6 ms so scrolling stays at ~17 ms/frame.
- Translation (AI-003) and real Whisper filler-word detection need models hosted on huggingface.co, which the build container can't reach; they are tested with stand-in engines only.

## Batch 4, stream 4B: Re-audit fixes (LUTs, cutout, contrast, schema, captions timing)

- A cutout combined with noise reduction / deflicker / optical flow on the same clip: the cutout is not used (the derived render wins).
- Long videos (>180 s): extending a trim more than 10 s past the render shows the original background there. The tab warns and offers Render again.
- Newer-format projects are refused, not opened read-only. They are also still hidden from the dashboard list (as before for unreadable files).
- Dashboard listing/recents unchanged.

## Batch 4, stream 4C: Real Whisper and vocal isolation

- Spleeter cuts above 11 kHz are handled by extending the top-band mask (sherpa zeroes them). 2-stems quality is below MDX-Net/Demucs, which have no clear weight licence on GitHub.
- Real Whisper is CPU only (no CoreML/GPU EP). base runs at about 3x real time on this shared 4-core container; small at about 1x.
- Whisper translate mode and non-English word grouping: implemented (no-space languages get a word per character), but only English was measured.
- The legacy transformers.js path ignores `verbatim`.
- MAC-TEST rows for the GitHub Whisper download and vocal isolation were not added. MAC-TEST is stream 4b's file in this batch.

## Batch 4, stream 4D: AI upscale, object removal, 3D photo

- The brush dialog shows the frame from `api.tracking.frame` (JPEG). For a photo with an EXIF orientation, the job turns the photo upright but the dialog frame may not, so the strokes could land in the wrong place. This was not tested.
- Upscaling or object removal on a clip with a speed curve or reverse uses `spanOf`, which maps time linearly (the same as the existing cutout path). 4b is fixing the speed-curve mapping in captions.
- 3D photo drops transparency (H.264 output). Photo upscale keeps alpha (PNG). A `.webm` video source keeps alpha (VP9).
- Video upscale and object removal run on CPU only, and are slow.

## Integration (batch 4) and the second audit

- Linux test display: Chromium's X11 screen capturer under Xvfb often finds no screen; the recorder now re-asks every 1.5 s, and the e2e tolerates it on Linux only. Screen and camera recording have never run on a Mac (docs/MAC-TEST.md).
- No Mac GPU check yet: every GPU = CPU pixel test ran on SwiftShader.
- The rubberband pitch filter used by voice changer presets is unverified in the Mac FFmpeg build.
- Features found by the second audit that the audit table does not list yet: free layer mode, Match cut shortcut, caption speaker labels and punctuation refinement, hand/body camera-tracking subjects, AI image layer splitting and region editing, prompt-driven editing (EditPilot), recording teleprompter. These are not counted in the parity figure.
- Some features are counted in more than one audit row (TTS, captions, background removal, tracking, slow motion, chroma key). The second audit estimated this inflates the headline by about 1 point.
