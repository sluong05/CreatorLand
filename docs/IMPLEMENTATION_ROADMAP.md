# Implementation roadmap (CapCut parity)

Built from [CAPCUT_FEATURE_AUDIT.md](CAPCUT_FEATURE_AUDIT.md) (644 features, 48% parity at start). Every gap is assigned to a phase below; features marked INFEASIBLE are listed at the end with alternatives. Work is grouped so that foundational systems land before what depends on them, and so parallel workstreams touch different parts of the code.

## Shared contracts (agreed before parallel work)
- **Edits** go through `editorStore.apply(label, recipe, {mergeKey})` so undo/redo and auto-save work. New model fields are optional and filled by `migrations.fillOptionalDefaults` (no schema bump unless a field changes meaning).
- **Preview = export:** anything visual is resolved in `core/composition/resolve.ts` and drawn by the shared compositor; new pixel kernels need a GLSL and a TS twin (`core/effects/kernels.ts`). Audio goes through `core/audio` + `features/audio/mixGraph.ts`, shared by preview and export.
- **Commands:** user intents are `CommandId`s in `platform/shortcuts.ts`, run by `app/commands.ts`, so the shortcut editor, menus and context menus all reach them.
- **Attribute groups** (`core/timeline/attributes.ts`, phase 1B): one definition of which clip fields form "Adjust", "Filter", "Effects", "Animation", "Mask", "Transform", "Speed", "Audio", "Text style". Copy/paste attributes, Apply to all, multi-clip editing and saved presets all reuse it.
- **Timeline range** (`Project.range` in/out, phase 1A) is the one source for I/O marks, range export and "selected range" operations.
- **Speech/word timings** (`MediaAsset.speech`, `TextProps.words`) are the one source for silence removal, transcript editing and filler-word removal.
- **Tests:** core logic gets vitest units in `tests/core`; each user-facing feature gets steps in an Electron e2e (`tests/e2e/*.e2e.cjs`, listed in `npm run test:e2e`). Only tested features are marked FULL.

## Phase 1: editing foundations (batch 1, parallel workstreams)
| Stream | Scope (audit IDs) |
|---|---|
| 1A Core timeline | Q/W delete left/right of playhead (TL-008, KB-014, VE-002); I/O range marks + clear + range export (TL-035, KB-009, EX-016); select/delete gaps (TL-014); main-track magnet (TL-002, KB-026); linkage of attached clips (TL-004); J/K/L shuttle (KB-004); rename clips (TL-044); context menus for clips, empty timeline and canvas (KB-040–KB-049, AU-012) |
| 1B Attributes | Copy/paste attributes with group choice (TL-022, KB-018, KB-041, VE-034, CO-020, TP-021); Apply to all (TP-022, AU-017); multi-clip property editing (VE-035) |
| 1C Transitions on the timeline | Draw, select, drag-resize and delete transitions; properties for the selected transition (TL-041, TR-009, TR-008); apply to all cuts (TR-010); drag a transition onto a cut (TR-011); drag effects/filters/stickers/text onto clips (UI-008, TP-020) |
| 1D Audio on the timeline | Volume line + fade handles on clips (TL-039, AU-003, AU-005); waveform follows the envelope (AU-042); audio crossfade under video transitions and overlaps (AU-006); pan and channel select (AU-055) |
| 1E Speech-driven editing | Remove silences (AI-005, AU-053); transcript panel: delete words to cut the video (AI-007, TX-047); filler-word removal (AI-006); scene detection / split by scene (AI-021); caption find & replace (TX-041), split/merge captions (TX-039), caption length (TX-042), batch caption select/delete (TX-040) |
| 1F Colour | Vibrance, whites/blacks (CO-002, CO-003); auto adjust (CO-012, AI-025); colour match (CO-013); saved adjustment presets (CO-015); separate LUT slot with .3dl + intensity (CO-010) |
| 1G Video/canvas | Reverse video in UI (VE-005); speed to 100× + duration field (VE-006, KF-014); aspect presets + custom resolution (VE-020, PM-016); per-clip canvas background (VE-022, VE-023); chroma-key eyedropper on the preview (MK-006); on-canvas mask handles (MK-010); extra blend modes; more clip In/Out/Combo animations (VE-040, TR-018, TR-019) |
| 1H App shell | Settings window with categories (PR-001, PM-020); cache size/clear (PR-003); keyboard focus rings (PR-017); more import formats (MI-004); media library multi-select (MI-015); missing-media check before export (EX-024); export presets (EX-019); automatic proxies for heavy media (PF-002); animated GIF/WebP playback (TP-017, MI-006) |

## Phase 2: content and polish (batch 2)
Text style presets and saved caption styles (TX-019, TP-012, TP-013); on-canvas text editing (TX-003); font search/favourites/recents (TX-005); favourites and recents across libraries (TP-010, TP-011); per-character animation library (TX-026); glow / gradient / multiple strokes (TX-013, TX-015, TX-018); effect segments on the timeline with Apply-to (FX-004); properties panel tabs (UI-012); preview axis / hover skimming (TL-005); audio scrubbing (AU-044); beat marks on clips (AU-036); fit music to length (AU-052); voice changer non-destructive + more presets (AU-023); GIF export (EX-012); export-done notification (EX-023); MI-009 source In/Out; remaining P2 items from the audit index.

## Phase 3: architecture
Compound clips / nested sequences (TL-019, KB-047): resolver and audio mix recurse into a sub-timeline; per-word text styling (TX-023): style runs in layout + drawing; render cache (PF-006); HDR export path (EX-008).

## Phase 4: optional local models (clearly labelled optional downloads)
General-object background removal (BiRefNet-lite MIT / ISNet Apache; AI-010, PH-009, MK-012); neural text to speech (Kokoro-82M Apache-2.0; AI-015, TX-029); vocal isolation (MDX-Net/HTDemucs ONNX, MIT; AU-020); optical-flow slow-mo (RIFE, MIT; VE-008, KF-017); face retouch (MediaPipe FaceMesh, Apache; FX-018); translation for bilingual captions (Opus-MT, CC-BY; TX-036). Downloads need huggingface/github hosts; real-model checks need the "creatorland" environment that allows them.

## Not reproducible offline (documented, with alternatives)
CapCut's licensed music, stock footage, sticker/effect/template marketplaces (alternative: user-imported packs + original built-ins), cloud spaces/collaboration and cloud drafts (alternative: local projects + Package project), generative text-to-video/image from cloud models (alternative: none bundled; optional local models only if licences allow), account-based publishing to social platforms (alternative: export presets per platform). Full list: INFEASIBLE rows in the audit.
