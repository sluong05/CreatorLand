# D. Text, captions, templates and reusable assets

Audit date 2026-12-10. CapCut reference: desktop 2025-2026 builds (plus web and mobile features that make sense on desktop). CreatorLand checked by reading the code (UI -> store op -> resolver/drawText -> export), not just the buttons.

Main code: `src/core/text/{layout,srt,subtitles,templates,words}.ts`, `src/core/ai/captions.ts`, `src/core/templates/editTemplates.ts`, `src/core/library/stickers.ts`, `src/core/model/types.ts` (TextProps l.744), `src/renderer/src/features/text/*`, `src/renderer/src/features/ai/{AiPanel,aiActions}.tsx`, `src/renderer/src/features/templates/*`, `src/renderer/src/features/effects/StickersTab.tsx`, `src/main/text/*`, `src/main/templates/*`.

Source keys used below:
- [CAP] https://capcut.com/desktop/captions-for-video
- [BIL] https://www.capcut.com/help/bilingual-subtitles
- [BATCH] https://www.capcut.com/help/batch-edit-to-recognize-subtitle
- [BATCHTXT] https://www.capcut.com/help/batch-edit-text
- [LYR] https://www.capcut.com/help/entrance-to-auto-lyrics
- [TTS] https://www.capcut.com/help/text-to-speech-feature
- [EMOJI] https://www.capcut.com/id-id/help/caption-emoji-on-capcut
- [ANIM] https://autoae.online/blog/how-to-do-text-animation-in-capcut-pc
- [PRESET] https://capcutguide.com/capcut-text-presets/
- [TXFX] https://www.capcut.com/explore/text-effects-templates
- [CURVE] https://capcut.com/resource/create-curved-text
- [BRAND] https://capcut.com/resource/manage-brand-assets
- [KAP] https://www.kapwing.com/resources/how-to-get-capcut-caption-styles-and-best-alternatives/
- [DESC] https://descript.com/blog/article/capcut-captions-arent-free-anymore-heres-a-better-option
- [SHOT] https://shotkit.com/add-text-capcut/
- [GK] general knowledge of CapCut desktop (not confirmed on a page during this audit)

## Text, typography and captions

### TX-001 Add default text at the playhead
- CapCut: Text > Add text > "Default text" drops a text clip at the playhead on a free track; you can also drag it onto the timeline.
- Sources: [SHOT], [GK]
- Status: FULL
- CreatorLand: `TextLibrary.tsx` `addTextAtPlayhead` ("Default text" and "Title" cards) -> `createTextClip` + `findOrCreateTrackFor` + `addClip`. Covered by e2e (`tests/e2e/text.e2e.cjs`). Click only: you can't drag the card (see TP-020).
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Clicking "Default text" adds one text clip at the playhead and selects it.

### TX-002 Edit text content in the properties panel
- CapCut: Text > Basic has a multi-line text box. Edits show up live on the canvas.
- Sources: [SHOT]
- Status: FULL
- CreatorLand: `TextProperties.tsx` textarea -> `setTextContent` (re-times caption words via `retimeWords`). Typing merges into one undo step.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Typing changes the preview and the export. One undo reverts the typing burst.

### TX-003 Edit text directly on the canvas
- CapCut: Double-click a text layer in the player to get a caret and type straight onto the canvas.
- Sources: [GK]
- Status: MISSING
- CreatorLand: In `CanvasOverlay.tsx` `onDoubleClick`, a double-click only toggles crop for video/image. On a text hit it does nothing.
- Approach: On a double-click that hits text, place a positioned `<textarea>` over the layer box. Use the same transform as the box, the CSS font from TextProps and transparent text over the canvas render, or hide the layer while editing. Commit through `setTextContent` with a merge key. Esc or a click outside ends editing.
- Deps: TX-002 | Complexity: M | Priority: P1
- Acceptance: Double-clicking a title in the preview lets you type. The new text appears in the clip and is one undo step.

### TX-004 Choose a font from installed system fonts
- CapCut: The font list holds CapCut cloud fonts plus system fonts. It has a search box, shows each name in its own face, and has a favourites tab.
- Sources: [SHOT], [GK]
- Status: FULL
- CreatorLand: `src/main/text/fonts.ts` scans the system font folders and reads name tables. `fonts.ts` `useFonts`. A plain `<select>` in `TextProperties.tsx` shows each name in its own face. The macOS folders still need a manual check (CHECKLIST §9).
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Picking any installed family changes the preview and the export identically.

### TX-005 Font search, favourite fonts and recent fonts
- CapCut: The font dropdown has a search field, a starred "Favorites" list and recently used fonts.
- Sources: [GK]
- Status: MISSING
- CreatorLand: The `<select>` has no search, favourites or recent list. With hundreds of fonts it is slow to use.
- Approach: Replace the select with a combobox: a filter input plus a virtualised list. Store favourites and recent fonts in a renderer prefs store kept in userData (same pattern as `freezePref.ts` or shortcuts). Reuse the TP-010 favourites store.
- Deps: TP-010 | Complexity: S | Priority: P1
- Acceptance: Typing "hel" narrows the list to Helvetica families. A starred font stays at the top after a restart.

### TX-006 Use a custom font file and warn about missing fonts
- CapCut: You can add a local font (mobile "Import font"; desktop uses installed fonts plus uploaded ones). Opening a project whose font is missing shows a substitute and a warning.
- Sources: [PRESET] (notes that fonts are not embedded), [GK]
- Status: MISSING
- CreatorLand: Only system-installed fonts work. You can't add a .ttf/.otf from inside the app. Fonts are not bundled into templates or projects. When a font is missing it silently falls back (`fontList` prepends the missing name).
- Approach: Add a main IPC `text:importFont` that copies the file into `~/Movies/CreatorLand/Library/Fonts` and registers it in the renderer with `FontFace` (both the preview and the export renderer use the canvas). Add that folder to `fontDirectories`. On project open, compare the fonts used with `listFonts` and toast the missing families.
- Deps: TX-004 | Complexity: M | Priority: P2
- Acceptance: An imported .otf can be picked and renders in an MP4 export. A project that uses a missing font shows a warning naming it.

### TX-007 Font size, weight, italic and underline
- CapCut: Basic panel: size slider, bold/italic/underline toggles.
- Sources: [SHOT]
- Status: FULL
- CreatorLand: `TextProps.fontSize/fontWeight/italic/underline`; the UI is in `TextProperties.tsx`; drawn by `drawText.ts`. Weight, italic and underline are not asserted in e2e (CHECKLIST row 186 is marked 🟡). Strikethrough is missing.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: An e2e test toggles italic and underline and sees an underline pixel row in the export.

### TX-008 Case options
- CapCut: Case buttons for uppercase, lowercase and title case (newer builds).
- Sources: [GK]
- Status: PARTIAL
- CreatorLand: Only `uppercase` (the All caps toggle). `layout.ts` `displayText`.
- Approach: Replace `uppercase?: boolean` with `textCase?: 'none'|'upper'|'lower'|'title'` and handle the new values in `displayText`. Migrate the boolean.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: Title case turns "game set match" into "Game Set Match" in both the preview and the export.

### TX-009 Alignment and vertical text
- CapCut: Left, centre, right and justify, plus top/middle/bottom alignment in the box and a vertical (top-to-bottom) writing direction.
- Sources: [GK]
- Status: PARTIAL
- CreatorLand: `align: left|center|right` and edge anchoring (`anchor: 'align'`). No justify, no vertical alignment and no vertical writing.
- Approach: Add `direction: 'horizontal'|'vertical'` to `layoutText`: stack glyphs per column, the same way as the curved-text glyph path (`ArcGlyph`). Justify spreads the leftover width across word gaps.
- Deps: none | Complexity: M | Priority: P3
- Acceptance: Vertical text draws one character per row and the resolver box matches the drawn bounds.

### TX-010 Letter spacing and line spacing
- CapCut: Character spacing and line spacing sliders.
- Sources: [GK]
- Status: FULL
- CreatorLand: `letterSpacing` and `lineHeight` in TextProps. Unit-tested via `layoutText`.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Already covered.

### TX-011 Resize the text box by dragging and auto-wrap
- CapCut: Dragging the side handles of a text box changes the wrap width instead of scaling the glyphs. The corner handle scales.
- Sources: [GK]
- Status: PARTIAL
- CreatorLand: `wrapWidth` is only a number field. All canvas handles scale the layer (`CanvasOverlay.tsx`).
- Approach: For text layers, make the side handles in `CanvasOverlay` write `text.wrapWidth` (as a fraction of the canvas width) instead of `scaleX`. Keep the corner handles as scale.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Dragging the right edge of a long title rewraps it onto 2 lines at the same font size.

### TX-012 Solid text colour
- CapCut: Colour swatches, a colour picker and an eyedropper.
- Sources: [SHOT]
- Status: FULL
- CreatorLand: `TextProps.color` is set with a native `<input type=color>`. The picker has no eyedropper on the canvas and no swatch row (see TP-015).
- Deps: TP-015 | Complexity: S | Priority: P0
- Acceptance: Covered by e2e.

### TX-013 Gradient text fill
- CapCut: The colour panel offers gradient fills (preset gradients plus an editable gradient) for text.
- Sources: [GK]
- Status: MISSING
- CreatorLand: `color` is a single string.
- Approach: Add `fill?: {type:'gradient'; stops; angle}` to TextProps. In `drawText.ts`, build a `createLinearGradient` over the layout box. Because the export goes through the same function, the export gets it for free.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: A red-to-blue gradient title shows red on the left and blue on the right in the PNG export.

### TX-014 Text outline (stroke)
- CapCut: Stroke toggle with colour and thickness.
- Sources: [SHOT]
- Status: FULL
- CreatorLand: `stroke {enabled,color,width}`. E2E checks the outline pixels.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered.

### TX-015 Several strokes (double outline)
- CapCut: Word-art styles stack 2-3 outlines in different colours (for example a white inner and a black outer outline).
- Sources: [TXFX], [GK]
- Status: MISSING
- CreatorLand: Only one stroke.
- Approach: Add `extraStrokes?: {color,width}[]` and draw them from the widest to the narrowest in `drawText.ts` before the fill.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Two strokes render as two distinct rings around the glyphs.

### TX-016 Background box
- CapCut: Background with colour, opacity, roundness, height and width padding, and a per-line style.
- Sources: [GK]
- Status: FULL
- CreatorLand: `background {enabled,color,opacity,padding,radius}`. E2E checks the box pixels. No per-line "hug" style. Padding is one value, not separate width and height.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered. A per-line box would be an enhancement (P3).

### TX-017 Text shadow
- CapCut: Shadow with colour, opacity, blur, distance and angle.
- Sources: [GK]
- Status: FULL
- CreatorLand: `shadow` with offsetX/Y, blur and opacity. E2E-tested.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered.

### TX-018 Glow
- CapCut: The text "Glow" option (colour, intensity, range) is used heavily by creators for neon titles.
- Sources: [GK]
- Status: MISSING
- CreatorLand: No glow. A shadow with zero offset and a big blur only approximates it, with one pass.
- Approach: Add `glow?: {color,blur,strength}` and draw the text 2-3 times with `shadowBlur` and no offset under the fill in `drawText.ts`.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: A neon preset shows coloured pixels around the glyphs whose strength falls off with distance.

### TX-019 Built-in one-click text style presets
- CapCut: Text > Basic shows a grid of ready styles (colour + stroke + shadow + background combinations) that apply in one click.
- Sources: [PRESET], [GK]
- Status: MISSING
- CreatorLand: Only caption style presets (`CAPTION_STYLE_PRESETS`, word animation) and graphic templates. There is no grid of plain text looks.
- Approach: Add `TEXT_STYLE_PRESETS: Partial<TextProps>[]` in `core/text` and a chip grid in `TextStyleSection` that merges the preset into the clip's TextProps (keeping the content). Ship about 20 original styles.
- Deps: TX-013, TX-015, TX-018 for richer looks | Complexity: S | Priority: P1
- Acceptance: Clicking a style changes colour and stroke but not the content or position, in one undo step.

### TX-020 Word art (text effects)
- CapCut: Text > Effects: a library of word-art looks (metallic, 3D extrude, textured, multi-colour, sticker-style).
- Sources: [TXFX]
- Status: MISSING
- CreatorLand: Nothing equivalent. CapCut's own effect assets are licensed (INFEASIBLE to copy), but original procedural ones can be made.
- Approach: Build on TX-013/015/018: add an image or texture fill (`createPattern`), a pseudo-3D extrude (draw the glyphs N times with an offset), and an inner bevel via the shadow composite. Ship original presets as data.
- Deps: TX-013, TX-015, TX-018 | Complexity: L | Priority: P2
- Acceptance: 10 original word-art presets render identically in the preview and the export (PSNR at least 35 dB).

### TX-021 Bubble text (speech bubbles and frames)
- CapCut: Text > Bubble: decorative frames and speech balloons behind the text that resize with it.
- Sources: [GK]
- Status: MISSING
- CreatorLand: Shapes exist (`ShapeKind` rectangle/ellipse/triangle/star/arrow/line), but there is no bubble shape that follows the text box.
- Approach: Add `bubble?: {kind, color, stroke, tail}` to TextProps and draw it in `drawText.ts` around the layout box (a rounded rectangle or ellipse with a tail path). Alternatively, add bubble shapes and group them via templates.
- Deps: none | Complexity: M | Priority: P2
- Acceptance: A bubble grows when the text gets longer. The tail position can be set.

### TX-022 Curved text
- CapCut: Curve slider from -100 to 100.
- Sources: [CURVE]
- Status: FULL
- CreatorLand: `curve` in TextProps, `layout.ts` arc glyphs, `CurveSection` UI. Unit and e2e tested, including the export.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Covered.

### TX-023 Style part of a text (per-word or per-character)
- CapCut: Select some words in the text box and change their colour, size or font only (desktop rich-text editing).
- Sources: [GK]
- Status: ARCH
- CreatorLand: TextProps is one style per clip. Only animated captions colour single words, and only through `wordStyle`.
- Approach: Add `runs?: {start,end,overrides:Partial<TextStyle>}[]` to TextProps. Teach `layoutText` and `drawText` to measure and draw runs (the word-by-word path in `drawText` already draws word by word). Keep `retimeWords`-style diffing so runs follow edits. The UI needs a selection in the textarea (or in TX-003).
- Deps: TX-003 | Complexity: L | Priority: P1
- Acceptance: Colouring one word yellow in a white sentence survives typing elsewhere in the sentence and exports identically.

### TX-024 Text in/out animations
- CapCut: Animation tab with In, Out and Loop slots, each with a duration slider.
- Sources: [ANIM]
- Status: FULL
- CreatorLand: `AnimationRow` in `TextProperties.tsx` (fade, pop, rise, typewriter, slide x4, zoom in/out) with a duration in seconds. Resolver presets. E2E for typewriter.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered.

### TX-025 Text loop animations
- CapCut: Loop slot (blink, wave, shake, heartbeat...) with a speed control.
- Sources: [ANIM]
- Status: FULL
- CreatorLand: `EffectsProperties.tsx` loop select (`LOOP_PRESETS`: pulse, bounce, spin, wiggle, float, swing, heartbeat, flicker) shows for text too. Note that `AnimationSection` (keyframe presets) is NOT shown for text (`PropertiesPanel.tsx` l.148 excludes text).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered. Consider showing the keyframe presets for text too (S).

### TX-026 Larger per-character animation library
- CapCut: Dozens of character-level presets: wave, flip-up, blur-in, glitch, scramble, bounce letters, ink, trail, fold.
- Sources: [ANIM]
- Status: PARTIAL
- CreatorLand: 11 in and 11 out presets. The only character-level one is typewriter (`textReveal`).
- Approach: Generalise `textReveal` into a per-glyph transform callback: drawText already has a glyph loop for curved text. Add per-glyph offset, scale, opacity and blur with a stagger. Make 10-15 original presets as data plus a pure function in core so they can be unit-tested.
- Deps: none | Complexity: M | Priority: P1
- Acceptance: The "Wave in" preset lifts letters in sequence, and the frame at t is identical in the preview and the export.

### TX-027 Keyframe text-specific properties
- CapCut: Keyframes on text colour, size, stroke and background as well as on transform.
- Sources: [GK]
- Status: PARTIAL
- CreatorLand: `ANIMATABLE_PROPERTIES` (`core/animation/properties.ts`) holds only transform, opacity, crop, mask, colour and volume. There is no `text.*` path.
- Approach: Add `text.fontSize`, `text.letterSpacing`, `text.stroke.width`, `text.background.opacity` and `text.curve` (numbers) to the list. For colours, add a colour interpolation in `resolve.ts`.
- Deps: none | Complexity: M | Priority: P2
- Acceptance: A keyframed letter spacing from 0 to 50 animates in the preview and the export.

### TX-028 Motion tracking for text
- CapCut: Text > Tracking makes text follow a tracked object.
- Sources: [GK]
- Status: FULL
- CreatorLand: CHECKLIST §19, "Attach text/sticker/clip to a track" (`core/tracking`), unit and e2e tested.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Covered.

### TX-029 Text to speech
- CapCut: Text > Text-to-speech: pick a voice character, change the speed, and apply it to the selected text clip(s). An audio clip is generated under the text.
- Sources: [TTS]
- Status: PARTIAL
- CreatorLand: `AiPanel.tsx` "Text to speech" with a voice and a rate. "Read selected text" uses `speak(..., fromSelection)` to place the speech at each clip's start. macOS `say` only. Tested with a fake `say`. Real voices are unverified (CHECKLIST §18).
- Approach: Verify on a Mac (MAC-TEST). Add a per-clip "Text to speech" button in TextProperties. Expose the language filter for voices (`englishVoices` is currently all voices).
- Deps: TX-030, TX-031 | Complexity: S | Priority: P1
- Acceptance: On macOS, the selected caption makes a WAV clip starting at the caption's start, audible in the export.

### TX-030 Keep speech linked to its text and update it after edits
- CapCut: The generated speech is linked to its text clip. After editing the text, "Update speech" regenerates the audio.
- Sources: [GK]
- Status: MISSING
- CreatorLand: The speech becomes an unlinked audio clip. Editing the text leaves the old audio.
- Approach: Store `ttsSource {textClipId, voice, rate, contentHash}` on the audio clip. Show an "Update speech" badge in TextProperties when the hash differs and replace the media through `replaceClipMedia`.
- Deps: TX-029 | Complexity: S | Priority: P2
- Acceptance: After editing a caption, "Update speech" swaps the audio clip and keeps its start, in one undo step.

### TX-031 Natural voices (neural text to speech)
- CapCut: Dozens of natural cloud voices and characters, plus custom voice clone.
- Sources: [TTS]
- Status: EXTERNAL
- CreatorLand: Only macOS system voices. Local open models exist: Piper (MIT, ONNX, many languages) and Kokoro-82M (Apache-2.0, ONNX). Both run on onnxruntime-node, which is already shipped.
- Approach: Add a model in `shared/ai.ts` with an optional download. Run it in the existing AI worker and output a WAV, then reuse `placeSpeech`. Voice cloning (XTTS, Coqui licence) is P3.
- Deps: TX-029, AI worker | Complexity: M | Priority: P2
- Acceptance: With Kokoro downloaded, "Add speech" works offline on a non-macOS-voice path and is under 1 s per sentence on an M1.

### TX-032 Auto captions from speech
- CapCut: Captions > Auto captions: pick the spoken language and generate a caption track from the audio.
- Sources: [CAP]
- Status: PARTIAL
- CreatorLand: `AiPanel.tsx` "Generate captions" -> Whisper (tiny/base/small) in the worker -> `segmentsToCues` -> `insertCaptionTrack`. The pipeline is e2e-tested with a fake recognizer. Real Whisper accuracy and word timestamps are untested (CHECKLIST §18).
- Approach: Run MAC-TEST with real models. Add a Whisper medium/turbo option for accuracy.
- Deps: AI worker | Complexity: S | Priority: P0
- Acceptance: A 60 s English talking-head clip captions with fewer than 10% word errors and cues aligned within 0.3 s.

### TX-033 Choose what to caption (source)
- CapCut: Caption all clips, selected clips, or voiceover only.
- Sources: [CAP], [BATCH]
- Status: FULL
- CreatorLand: `captionScope()` captions the selected clips, or all clips with sound when nothing is selected.
- Deps: TX-032 | Complexity: S | Priority: P1
- Acceptance: Covered by e2e.

### TX-034 Spoken language choice
- CapCut: Spoken-language dropdown and an auto-detect option.
- Sources: [BIL]
- Status: PARTIAL
- CreatorLand: `CAPTION_LANGUAGES` plus "Detect automatically", passed to Whisper. Untested without the model.
- Approach: Verify with real models.
- Deps: TX-032 | Complexity: S | Priority: P1
- Acceptance: A Spanish clip with "Spanish" selected gives Spanish text.

### TX-035 Replace existing captions when regenerating
- CapCut: The "Clear current captions" checkbox replaces the old caption track instead of stacking a new one.
- Sources: [GK]
- Status: MISSING
- CreatorLand: `insertCaptionTrack` always adds a new "Captions" track.
- Approach: Add an option that deletes the clips on the existing caption tracks covering the scope before inserting (one undo step).
- Deps: TX-032 | Complexity: S | Priority: P2
- Acceptance: Generating twice with the option on leaves one caption track.

### TX-036 Translated and bilingual captions
- CapCut: Auto captions can translate into a target language and show both lines (original plus translation) as bilingual subtitles.
- Sources: [BIL]
- Status: EXTERNAL
- CreatorLand: Only Whisper's translate-to-English (`translate` checkbox), which replaces the original. No other target languages and no two-line bilingual layout.
- Approach: Use a local MT model via transformers.js in the AI worker, such as Marian opus-mt (Apache-2.0) per language pair or NLLB-200-distilled-600M (CC-BY-NC, so check the licence). Create a second subtitle track with the same cue times, or a second line, with a style option for line 2 (smaller, different colour).
- Deps: TX-032, AI worker | Complexity: M | Priority: P2
- Acceptance: An English clip with "Bilingual: Spanish" gets cues with an English line and a Spanish line at the same timings.

### TX-037 Caption list editor
- CapCut: The Captions panel lists every line with its time. Click a line to jump there, edit it inline, and the timeline updates.
- Sources: [BATCH]
- Status: FULL
- CreatorLand: The "Subtitles" section in `TextLibrary.tsx`: cue list with the time button (jumps the playhead), a textarea per cue, delete, add at the playhead, and a track selector. The active cue is highlighted.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by e2e.

### TX-038 Edit caption timing in the list
- CapCut: Each line's start and end can be adjusted in the caption editor as well as by dragging on the timeline.
- Sources: [GK]
- Status: PARTIAL
- CreatorLand: Timing can only be changed by dragging or trimming clips on the timeline. Per-word In/Out exists in `CaptionAnimation.tsx`.
- Approach: Add start and end timecode fields per cue row that call the existing trim and move ops, clamped by neighbours.
- Deps: TX-037 | Complexity: S | Priority: P2
- Acceptance: Typing an end time of 00:03.50 on cue 1 trims that clip without overlapping cue 2.

### TX-039 Split or merge caption lines
- CapCut: In the caption editor, Enter at the cursor splits a line in two (time split by words), and "merge" joins a line with the next.
- Sources: [GK]
- Status: MISSING
- CreatorLand: A timeline split cuts the time, but both halves keep the FULL text (word timing is split by `splitCaptionWords`, but the content isn't). There is no merge.
- Approach: Add `splitCue(p, clipId, charIndex)`: the cut time comes from the word timings (`words`), or proportionally from characters, and each half gets its own text. Add `mergeCues` (concatenate the content and words, extend the end). Bind Enter at the textarea caret and a merge button.
- Deps: TX-037 | Complexity: M | Priority: P1
- Acceptance: Splitting "hello there world" after "there" gives two clips, "hello there" and "world", with the cut at the start of "world".

### TX-040 Batch edit or delete several captions
- CapCut: Multi-select lines (Ctrl/Cmd for single lines, Shift for ranges) to restyle, delete or replace them together.
- Sources: [BATCH], [BATCHTXT]
- Status: PARTIAL
- CreatorLand: "Apply this style to all subtitles" (`applySubtitleStyleToTrack`, which copies the whole text style AND the visual/position) and track-wide caption animation. Selected clips are highlighted in the cue list, but the list itself has no multi-select, no "delete selected" and no style that applies to only the selection.
- Approach: Add Cmd/Shift-click selection in the cue list (it already reflects the timeline selection). Add "Delete selected" and "Apply style to selected", reusing `applySubtitleStyleToTrack` with an id filter. Add a toggle to copy the style without the position.
- Deps: TX-037 | Complexity: S | Priority: P1
- Acceptance: Selecting cues 2-4 and applying a style changes only those three.

### TX-041 Find and replace in captions and text
- CapCut: Find & replace in the caption editor (desktop) fixes a misheard name everywhere.
- Sources: [BATCH]
- Status: MISSING
- CreatorLand: Nothing.
- Approach: Add a pure core op `replaceInText(p, trackIds, find, replace, {caseSensitive, wholeWord})` that runs `setTextContent` per clip, so the word timing is kept by `retimeWords`. Add a search bar over the cue list with a match count and next/previous.
- Deps: TX-037 | Complexity: S | Priority: P1
- Acceptance: Replacing "Nadel" with "Nadal" changes every matching cue in one undo step and keeps word timings for the unchanged words.

### TX-042 Line length and caption length settings
- CapCut: Caption options for the number of characters or words per line and lines per caption ("single line" or "short" styles for Shorts).
- Sources: [KAP], [GK]
- Status: PARTIAL
- CreatorLand: `CueOptions.maxChars/maxSeconds/minSeconds` exist in `core/ai/captions.ts` (default 42) but are not shown in the UI. Existing captions can't be re-chunked.
- Approach: Add a "Caption length" select (Short 1-3 words / Medium 20 chars / Standard 42) to the AI panel that passes `CueOptions`. Add a "Re-split track" op that rebuilds cues from the stored word timings.
- Deps: TX-032 | Complexity: S | Priority: P1
- Acceptance: "Short" gives cues of at most 3 words, and re-splitting a track keeps the word timings.

### TX-043 Animated word-by-word caption styles
- CapCut: Caption templates and styles where the spoken word lights up, pops or gets a box (karaoke style).
- Sources: [KAP], [DESC]
- Status: FULL
- CreatorLand: `words.ts` `WORD_ANIMATIONS` (highlight, pop, box, karaoke, word by word, bounce, one word), `CAPTION_STYLE_PRESETS` (7), `CaptionAnimation.tsx`, editable word timing. The export matches the preview (e2e). The quality of real Whisper word timing is part of TX-032.
- Deps: TX-032 | Complexity: S | Priority: P0
- Acceptance: Covered.

### TX-044 Highlight keywords automatically
- CapCut: "Highlight keywords" colours the important words in captions automatically (AI).
- Sources: [KAP], [GK]
- Status: MISSING
- CreatorLand: No per-word emphasis apart from the current spoken word.
- Approach: Add `CaptionWord.emphasis?: boolean` and draw emphasised words with the word-style colour all the time. Picking the words can be done with a heuristic (longest or rare nouns using a stop-word list, numbers, proper nouns) and no model. A local LLM is optional. Clicking a word in the timing list toggles it by hand.
- Deps: TX-043 | Complexity: M | Priority: P2
- Acceptance: Toggling the word "match" keeps it yellow for the whole cue in the preview and the export.

### TX-045 Emoji in captions automatically
- CapCut: The caption emoji option adds emojis that fit the words.
- Sources: [EMOJI]
- Status: MISSING
- CreatorLand: Emoji typed by hand render through the system emoji font, but nothing adds them automatically.
- Approach: Use a keyword-to-emoji table (offline, an open emoji keyword dataset such as emojilib, MIT) and insert at most one emoji per cue. As an alternative, make it a sticker: rasterise the emoji to an image clip above the caption.
- Deps: TX-032 | Complexity: S | Priority: P3
- Acceptance: The cue "I love pizza" gets a pizza or heart emoji at most once.

### TX-046 Remove filler words from captions and clips
- CapCut: The transcript tool finds filler words ("um", "uh") and pauses and removes them from the captions and the video.
- Sources: [DESC], [GK]
- Status: MISSING
- CreatorLand: Whisper drops most fillers. Nothing removes them from the timeline.
- Approach: Use word timings to find filler tokens and gaps, then build split and ripple-delete ops (reuse the timeline `rippleDelete`). Whisper often hides fillers, so prompt it with a filler-heavy initial prompt. Overlaps with transcript editing (TX-047).
- Deps: TX-032, TX-047 | Complexity: M | Priority: P2
- Acceptance: A clip with 3 marked "um"s loses those 3 spans after one click, and the captions stay in sync.

### TX-047 Edit the video by editing the transcript
- CapCut: Delete words or sentences in the transcript to cut the matching video ("text-based editing" or transcript editing).
- Sources: [DESC], [GK]
- Status: MISSING
- CreatorLand: Not present. Word timing exists (`CaptionWord`) and is mapped through clip speed and reverse (`core/ai/captions.ts`).
- Approach: Add a transcript view that maps each word to its source media time. Deleting a word range splits and ripple-deletes the matching span on the source clip and its linked audio. Reuse the speed mapping. It may also belong to the editing or AI category.
- Deps: TX-032 | Complexity: L | Priority: P1
- Acceptance: Deleting a sentence in the transcript removes the matching 2.3 s from the video, in one undo step.

### TX-048 Auto lyrics
- CapCut: Text > Auto lyrics recognises song lyrics into a timed lyrics track (karaoke styles).
- Sources: [LYR]
- Status: PARTIAL
- CreatorLand: Auto captions can run on any audio clip with Whisper, but there is no lyrics mode. Whisper on mixed music is weak without vocal isolation.
- Approach: Add a "Lyrics" mode: separate the vocals first with a local model (Demucs or htdemucs ONNX, MIT), then run Whisper with `keepAnnotations=false` and line-based cues. Default to the karaoke style.
- Deps: TX-032, audio separation (EXTERNAL) | Complexity: M | Priority: P3
- Acceptance: A sung clip gives lines that are at least 70% correct, timed within 0.5 s.

### TX-049 Import SRT
- CapCut: Import a subtitle file into a caption track.
- Sources: [GK]
- Status: FULL
- CreatorLand: `srt.ts` `parseSrt` (BOM, CRLF, tags, encodings), `importSubtitleCues`, IPC `subtitles:open`. E2E-tested.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered.

### TX-050 Import other subtitle formats (VTT, ASS, LRC, TXT)
- CapCut: Desktop imports SRT, LRC and ASS.
- Sources: [GK]
- Status: MISSING
- CreatorLand: The dialog filter only allows `srt` (`src/main/text/ipc.ts`).
- Approach: Add parsers in `core/text` (VTT is close to SRT; LRC is line times only, so an end is the next line's start; ASS takes Dialogue lines and strips override tags) that return `SubtitleCue[]`. Extend the file filter.
- Deps: TX-049 | Complexity: S | Priority: P2
- Acceptance: Importing a .vtt and an .lrc gives the expected number of cues and times.

### TX-051 Export captions as SRT
- CapCut: Export captions as SRT or TXT from the export dialog.
- Sources: [GK]
- Status: FULL
- CreatorLand: `serializeSrt` and `subtitles:save` from the Subtitles section. E2E-tested.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered.

### TX-052 Export captions as TXT or VTT, and from the export dialog
- CapCut: The export dialog has a "Captions" checkbox with a format (SRT/TXT) next to the video export.
- Sources: [GK]
- Status: MISSING
- CreatorLand: SRT only, and only from the Text tab. The video export dialog has no caption option.
- Approach: Add serialisers for TXT (plain lines) and VTT. In `features/export`, add a "Captions file" checkbox that writes the sidecar next to the video after the job finishes.
- Deps: TX-051 | Complexity: S | Priority: P2
- Acceptance: Exporting with "Captions: SRT" writes `video.srt` next to `video.mp4`.

### TX-053 Soft (switchable) subtitles in the exported video
- CapCut: Not a core CapCut feature (it burns captions in). Desktop users want MP4/MOV with a subtitle stream for YouTube or players.
- Sources: [GK]
- Status: MISSING
- CreatorLand: Captions are always burned in (they are text clips).
- Approach: An option in the export settings: "Captions: burned / soft track / both". For soft, skip subtitle tracks in the compositor and mux the SRT with FFmpeg `-c:s mov_text` (MP4) or `srt` (MKV) in `src/main/export`.
- Deps: TX-051 | Complexity: S | Priority: P3
- Acceptance: ffprobe shows a subtitle stream, and the frames have no burned text.

### TX-054 Caption track visibility, lock and delete
- CapCut: The caption track can be hidden, locked or deleted like any track.
- Sources: [GK]
- Status: FULL
- CreatorLand: Captions are a normal text track (`subtitles: true`), and the track header menu covers this (`TrackHeader.tsx`).
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Covered by the general track tests.

### TX-055 Caption position and safe area for all captions
- CapCut: Moving one caption moves the whole caption track (captions are linked in position), and there are safe-zone guides for TikTok/Shorts UI.
- Sources: [GK]
- Status: PARTIAL
- CreatorLand: Position is copied to every cue only when you press "Apply this style to all subtitles" (it clones `visual`). Moving one cue on the canvas moves only that cue. Safe-zone overlays may belong to the preview category.
- Approach: Add a "Link caption positions" track flag (default on for caption tracks). A transform edit on one cue then writes `visual.transform.x/y` to all cues in the same store op.
- Deps: TX-040 | Complexity: S | Priority: P1
- Acceptance: Dragging cue 5 up moves all cues on that track up by the same amount, in one undo step.

### TX-056 Automatic spell check in text fields
- CapCut: Not prominent. A common desktop expectation is red underlines while correcting captions.
- Sources: [GK]
- Status: PARTIAL
- CreatorLand: Plain `<textarea>`s. Chromium's spellcheck depends on the Electron session and is not configured.
- Approach: `session.setSpellCheckerLanguages` and a context-menu "replace with suggestion" through `webContents.on('context-menu')`.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: A misspelt caption word is underlined, and right-click offers a fix.

## Templates, presets and reusable assets

### TP-001 Built-in text and graphic templates
- CapCut: Text > Text templates: hundreds of animated title, lower-third, subscribe and caption templates in categories.
- Sources: [TXFX]
- Status: PARTIAL
- CreatorLand: `BUILT_IN_TEMPLATES` (7: title, title + subheading, YouTube title, lower third, player intro, tennis scoreboard, subtitle), `insertTemplate` groups the clips, thumbnails in `TemplateThumb.tsx`. CapCut's own template library is licensed and online (INFEASIBLE). Growth has to come from original templates.
- Approach: Write 30-50 original templates as data (they can use the TX-026 animations and TX-019 styles). Add categories and search (TP-003).
- Deps: TX-019, TX-026, TP-003 | Complexity: M | Priority: P1
- Acceptance: At least 30 built-ins across at least 5 categories, each inserting valid grouped clips (unit test that loops over all of them).

### TP-002 CapCut online template and asset library
- CapCut: Cloud libraries of video templates, text templates, stickers, music and stock, refreshed weekly.
- Sources: [TXFX]
- Status: INFEASIBLE
- CreatorLand: Offline app. Licensed content can't be copied.
- Deps: none | Complexity: L | Priority: P3
- Acceptance: n/a. Covered by user packs (TP-016) and original built-ins.

### TP-003 Search and categories for text templates
- CapCut: Category tabs (Trending, Titles, Social...) and a search for templates.
- Sources: [GK]
- Status: MISSING
- CreatorLand: `GraphicTemplate.category` exists ('title'|'lower-third'|'scoreboard'|'subtitle'|'custom'), but `TemplatesSection` shows a flat grid with no chips or search. Stickers, effects and filters already use `CategoryChips` and `SearchBox` (`effects/LibraryGrid.tsx`).
- Approach: Reuse `CategoryChips` and `SearchBox` in `TextLibrary.tsx`.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Typing "lower" shows only lower-third templates.

### TP-004 Save the selection as a text template
- CapCut: Save a text style or text template as "Mine" for reuse.
- Sources: [PRESET]
- Status: FULL
- CreatorLand: `templateFromClips` and `textTemplates:save` -> `<userData>/text-templates.json`. Saved templates appear under "My templates". Unit and e2e tested.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered.

### TP-005 Rename, duplicate and reorder user templates
- CapCut: Long-press or right-click a saved item to rename or delete it.
- Sources: [GK]
- Status: PARTIAL
- CreatorLand: The context menu has only "Add at playhead" and "Delete template" (`TextLibrary.tsx`). Edit templates have a similar set.
- Approach: Add "Rename…" (save with the same id) and "Duplicate" to both template menus. The stores already overwrite by id.
- Deps: TP-004 | Complexity: S | Priority: P3
- Acceptance: Renaming a template persists after a restart.

### TP-006 Edit templates with placeholders (intro, outro, edit, overlay)
- CapCut: CapCut templates: replaceable media slots, "Use template", fill with your clips.
- Sources: [GK]
- Status: FULL
- CreatorLand: `core/templates/editTemplates.ts`, `TemplatesTab.tsx`, `ApplyTemplateDialog.tsx` (fill the slots, choose the placement, ripple). Unit and e2e tested (`templates.e2e.cjs`).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered.

### TP-007 Editable text fields in edit templates
- CapCut: Template text slots are listed in the "Use template" flow so you can retype the titles without touching the timeline.
- Sources: [GK]
- Status: MISSING
- CreatorLand: `slots` are only media clips (`'mediaId' in c`). Text has to be edited after inserting.
- Approach: Add `textSlots: Id[]` to `EditTemplate`, plus text inputs in `ApplyTemplateDialog` that call `setTextContent` on the copied clips during `applyEditTemplate`.
- Deps: TP-006 | Complexity: S | Priority: P2
- Acceptance: Applying an intro with the title field "Match day" makes the inserted title read "Match day".

### TP-008 Replace clip, keeping its effects
- CapCut: Right-click > Replace keeps the length, effects and keyframes.
- Sources: [GK]
- Status: FULL
- CreatorLand: `ReplaceClipDialog.tsx` and `core/timeline/replaceMedia.ts`, in the clip context menu.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered.

### TP-009 Project templates (new from template)
- CapCut: Start a new project from a saved draft or template.
- Sources: [GK]
- Status: FULL
- CreatorLand: `.cland` templates in `~/Movies/CreatorLand/Templates`. `HomeScreen.tsx` `api.project.listTemplates`. E2E-tested (CHECKLIST row 246).
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Covered.

### TP-010 Favourites (stars) across libraries
- CapCut: Star or heart any effect, filter, transition, sticker, sound, text template, animation or font. They appear under "Favorites" in each tab.
- Sources: [GK]
- Status: MISSING
- CreatorLand: No favourites anywhere (a grep for favorite/starred finds nothing).
- Approach: Add a `favorites` prefs store (`{kind: id[]}`) persisted via a small main IPC in userData. Add a star button on `LibraryGrid` `Card` and template cards, plus a "Favorites" chip in `CategoryChips`.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: A starred filter shows under "Favorites" in the Filters tab after a restart.

### TP-011 Recently used items
- CapCut: The libraries show recently used effects, stickers, text templates and fonts first.
- Sources: [GK]
- Status: MISSING
- CreatorLand: Nothing.
- Approach: Same store as TP-010: push on apply (in `effects/apply.ts`, `insertTemplate` and the sticker add), cap at 12, and show a "Recent" chip.
- Deps: TP-010 | Complexity: S | Priority: P2
- Acceptance: After applying "Blur", the Effects "Recent" chip lists Blur first.

### TP-012 Save a text style as a preset
- CapCut: Text > Basic > "Save as preset" stores font, size, colour, stroke, shadow and background. It appears under Text > Presets (Mine).
- Sources: [PRESET]
- Status: MISSING
- CreatorLand: Only whole-clip templates (TP-004), which carry position and content. There are no style-only presets.
- Approach: Store `Partial<TextProps>` without content or words (and optionally the animations) in a userData JSON beside text-templates. Add a "Save style" button in `TextStyleSection` and a presets row next to the TX-019 built-ins. Applying one merges the style only.
- Deps: TX-019 | Complexity: S | Priority: P1
- Acceptance: A saved style applied to another text changes its look but not its content or position.

### TP-013 Save caption style templates
- CapCut: Caption templates and styles that you can save and reuse across projects.
- Sources: [KAP]
- Status: MISSING
- CreatorLand: Only the built-in `CAPTION_STYLE_PRESETS`. A custom colour or word style can't be saved.
- Approach: Extend TP-012's store with `CaptionStylePreset` (text + wordStyle). Show user presets in the `CaptionAnimation.tsx` chips and in the AI panel style select.
- Deps: TP-012 | Complexity: S | Priority: P1
- Acceptance: A saved "My yellow pop" style can be chosen in "Generate captions" in a new project.

### TP-014 Custom presets for adjustments, effects, animation and audio
- CapCut: Adjust > "Save preset" for colour settings (My presets). Effect and animation combinations and keyframe curves can also be saved.
- Sources: [GK]
- Status: MISSING
- CreatorLand: All presets are built in (`FILTER_PRESETS`, `EQ_PRESETS`, `KEYFRAME_PRESETS`, `CURVE_PRESETS`, `SPEED_PRESETS`). Users can import `.cube` LUTs (a partial substitute for colour).
- Approach: Add a generic `UserPresetStore<kind>` in main (one JSON per kind). Kinds: adjust and colour (`visual.adjustments` + `visual.color`), effect stack, EQ and speed curve. Add "Save as preset…" buttons in each section and list the presets beside the built-ins.
- Deps: TP-010 storage pattern | Complexity: M | Priority: P2
- Acceptance: A saved Adjust preset applied to another clip gives identical adjustment values.

### TP-015 Brand kit and saved colours
- CapCut: Brand kit (CapCut web, Pro) holds brand colours, fonts and logos that can be reached from text and colour pickers. Colour pickers also show recent colours.
- Sources: [BRAND]
- Status: MISSING
- CreatorLand: The native colour input has no swatches. There are no brand assets.
- Approach: Add a custom colour picker component (HSV + hex + eyedropper via the `EyeDropper` API in Chromium) with a "Brand" and "Recent" swatch row persisted in userData. Brand fonts pin to the top of the font list (TX-005). Brand logos are a sticker pack (TP-016).
- Deps: TX-005, TP-016 | Complexity: M | Priority: P2
- Acceptance: Adding #FFCC00 to the brand kit makes it appear in every colour field, and the eyedropper picks a canvas pixel.

### TP-016 Built-in stickers and importing your own sticker packs
- CapCut: The Stickers tab has categories, search and thousands of animated stickers. You can upload your own images as stickers.
- Sources: [GK]
- Status: FULL
- CreatorLand: 60 original animated SVG stickers in 8 categories (`core/library/stickers.ts`), `StickersTab.tsx` with search and category chips, and pack import into `~/Movies/CreatorLand/Library/Stickers`. E2E-tested. The size of CapCut's library is INFEASIBLE (TP-002).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered.

### TP-017 Animated GIF and WebP stickers
- CapCut: GIF/animated stickers (including GIPHY search) play in motion on the timeline.
- Sources: [GK]
- Status: DEFECTIVE
- CreatorLand: The pack import accepts `gif` and `webp` (`src/main/library/library.ts` l.30). But images are decoded with `new Image()` -> `createImageBitmap` (`preview/render/mediaSource.ts` l.53-60), which keeps only the FIRST frame. So animated GIF and WebP stickers show a still image in the preview and the export. WebM/MOV stickers go through the video path and should animate. GIPHY is online and INFEASIBLE.
- Approach: Decode animated images with WebCodecs `ImageDecoder` (in Chromium) into a frame list with durations, and treat them as looping video in `mediaSource`. Alternatively, transcode them on import to VP9-alpha WebM with FFmpeg (the alpha pipeline already exists for background removal).
- Deps: media pipeline | Complexity: M | Priority: P2
- Acceptance: A 10-frame GIF sticker shows different frames at t=0 and t=0.3 s in an exported MP4, and loops.

### TP-018 Emoji sticker category
- CapCut: The Stickers tab has an Emoji section with the full system emoji set.
- Sources: [GK]
- Status: MISSING
- CreatorLand: There are 7 hand-drawn "emoji" faces. The system emoji set is not offered.
- Approach: Add an emoji grid (Unicode list with CLDR names for search). Pressing one rasterises it with the system emoji font on a 512 px canvas, then follows the same `library:storeSticker` path as the SVG stickers.
- Deps: TP-016 | Complexity: S | Priority: P3
- Acceptance: Searching "fire" and clicking it adds a 512 px emoji image clip on an overlay track.

### TP-019 Sticker and text animations (in, out, loop)
- CapCut: Stickers have In, Out and Loop animations like text.
- Sources: [GK]
- Status: FULL
- CreatorLand: Stickers are image clips with a default loop (`setLoopAnimation`). Loop, in and out presets are in `EffectsProperties` and `AnimationSection`.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Covered.

### TP-020 Drag library items onto the timeline or preview
- CapCut: Drag any sticker, text template, effect, filter or transition onto a timeline position or a clip. The "+" button adds at the playhead.
- Sources: [GK]
- Status: PARTIAL
- CreatorLand: Sounds can be dragged (`SoundsTab.tsx` `draggable`, `soundDrag.ts`). Text cards, text templates, stickers, effects and filters are click-only (`LibraryGrid` `Card` has no drag; template cards are buttons).
- Approach: Generalise `soundDrag.ts` into a typed library drag payload (`{kind, id}`). In `TimelinePanel`, drop handling resolves the time and track (use the existing insert-hint logic). Dropping an effect or filter onto a clip applies it to that clip.
- Deps: none | Complexity: M | Priority: P1
- Acceptance: Dragging a sticker to 0:05 on V2 creates it there. Dragging a filter onto a clip applies it to that clip only.

### TP-021 Copy and paste attributes
- CapCut: Right-click > Copy attributes / Paste attributes (choose which: adjust, filter, effects, animation, text style, speed, volume) onto one or many clips.
- Sources: [GK]
- Status: MISSING
- CreatorLand: The clip context menu (`TimelinePanel.tsx` l.465+) has Copy, Cut and Duplicate but no attribute paste. Only the subtitle "Apply style to all" exists.
- Approach: Add a clipboard `attributes` snapshot (the `visual` sub-objects, `text` style without content, `audio`, `speedCurve`) and a "Paste attributes…" dialog with checkboxes. Apply it with a core op `pasteAttributes(p, ids, snapshot, parts)` (unit-testable). Add the shortcut Cmd+Alt+V.
- Deps: none | Complexity: M | Priority: P1
- Acceptance: Pasting "Filter + Adjust" from clip A onto clips B and C makes their adjustments equal A's, with transforms untouched, in one undo step.

### TP-022 Apply to all clips
- CapCut: "Apply to all" buttons for transitions, filters, animations and canvas background, which copy the setting to every main-track clip.
- Sources: [GK]
- Status: MISSING
- CreatorLand: A grep finds no "apply to all" outside subtitles. (Transitions may have their own; check with the effects category.)
- Approach: A core op that copies a property path from the source clip to every clip on the same track (or the main track). Add buttons in the Filter, Animation and Transition sections.
- Deps: TP-021 | Complexity: S | Priority: P1
- Acceptance: "Apply to all" on a filter sets the same filter on all 12 main-track clips.

### TP-023 Share and import templates or presets as files
- CapCut: Templates are shared through the CapCut cloud and links.
- Sources: [GK]
- Status: PARTIAL
- CreatorLand: Edit templates are `.cltemplate` files (copying the file into the folder works). Text templates live in one JSON in userData. There is no Import or Export button, and media isn't bundled (absolute paths).
- Approach: Add "Export template…" that packs the JSON and its media into a zip (`.cltemplatepack`) and "Import…" that unpacks it into the Library folder and rewrites paths. Do the same for text and style presets.
- Deps: TP-006, TP-012 | Complexity: M | Priority: P3
- Acceptance: A template exported on one machine imports on another with its media present.

### TP-024 Live preview of templates and animations on hover
- CapCut: Hovering a template, sticker or animation plays it in the thumbnail. Clicking an animation previews it on the selected clip.
- Sources: [GK]
- Status: PARTIAL
- CreatorLand: Effects, filters and transitions have hover previews (`effects/hoverPreview.ts`, `liveThumbs.ts`). Text templates use a static `TemplateThumb`. The text animation selects are `<select>` lists with no preview.
- Approach: Render `TemplateThumb` frames over time on hover using `resolveFrame` on a mini project. Replace the animation selects with a card grid that plays the preset on hover.
- Deps: TX-026 | Complexity: M | Priority: P2
- Acceptance: Hovering the "Pop" card animates a sample word inside the card.

### TP-025 Defaults for new text and clips
- CapCut: Settings set the default duration for images and text, the default transition duration, and a "Set as default" text style for new texts.
- Sources: [GK]
- Status: MISSING
- CreatorLand: There is no settings screen apart from shortcuts (`features/settings/ShortcutsDialog.tsx`). `createTextClip` defaults are hard-coded.
- Approach: Add a prefs store with `defaultTextStyle` (from TP-012, with a "Set as default" button), default text and photo durations, and the default transition length. Read it in the add-text and add-media paths.
- Deps: TP-012 | Complexity: S | Priority: P2
- Acceptance: After "Set as default", a new "Default text" uses that font and colour.
