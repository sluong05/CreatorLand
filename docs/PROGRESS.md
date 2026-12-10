# Progress log (CapCut parity project)

Resume point for any session: read this file top to bottom, then IMPLEMENTATION_ROADMAP.md.

## 2026-12-10
- Research + code audit done: 644 CapCut features in 19 categories, initial parity 48% (CAPCUT_FEATURE_AUDIT.md).
- Roadmap written (IMPLEMENTATION_ROADMAP.md).
- Batch 1 (phase 1, streams 1A–1H) started in parallel git worktrees off main @ f0d40c8; integrated on branch `claude/project-thread-0n8oab`.
- Batch 1 merged into the integration branch: 1A core timeline (delete left/right, In/Out range, gaps, main-track magnet, linkage), 1B copy/paste attributes and multi-clip edit, 1C transition removal and library drag to timeline, 1D audio fades and volume keyframe lines, 1E transcript-based editing and pause removal, 1F auto adjust and colour match, 1G reverse playback copy, speed up to 100x and on-canvas mask handles, 1H GIF/WebP/TS/image-sequence import. Full e2e (46 files) green.
- Batch 2 merged: 2A inline text editing, per-letter animation, caption sidecar export; 2B favourites/recents, brand kit, animation/audio presets; 2C skimming, unlink, crop ratio lock, keymap presets; 2D voice changer and audio effects; 2E effect segments that apply to all layers below and hover loops; 2F GIF/alpha/cover/M4A/FLAC export; 2G compound clips; 2H optical-flow slow motion, video noise reduction and matte edge refine (models downloaded on click).
- Integration fixes: shortcut collisions removed (add beat = Shift+B, go to time = Cmd+J), stale ShortcutsDialog mount removed, compound clips get the full video property tabs, node_modules symlink kept out of git.
- Parity after batch 1+2: 76% (434 full, 94 partial of 644). Shipped as one PR from `claude/project-thread-0n8oab`.
- PR 60 (batches 1+2) green on CI. CI now splits e2e across 3 parallel jobs (one job hit 30 min).
- Batch 3 merged: 3A timeline/keyboard/player tools (clip duration field, layer order, rulers and guides, history panel, undo toasts, fps meter, snapshot, clip markers and badges), 3B preferences and accessibility (light/system theme, reduced motion, high contrast, screen reader labels, F6 panels, proxy size/location, starred and unused media, LUT manager, template file import/export), 3C compositing (multiple masks, track matte, luma key, blend modes, motion path, straighten, backgrounds, deflicker, EXIF orientation, Live Photo, photo frames, slideshow), 3D text (style runs, custom fonts, vertical text, word art, auto emoji, linked TTS, soft subtitles, spellcheck, 23 templates, transition parameters and easing, AutoCut), 3E media/export (audio crossfades, ducking controls, punch-in, screen and camera recording, colour mattes, AV1, separate audio, size estimate, chapters, batch export, all-intra proxies), 3F render cache (background render bar, compound pre-process, export reuse 11x on effects), 3G local AI (DeepFilterNet voice enhance, Kokoro TTS, translation engine, object-model reframe fallback).
- Integration fixes: two merged stylesheets lost a closing brace (nested the rest of the sheet and broke layout), render-cache scan made big timelines scroll at 60 ms/frame (now yields inside segments), blur regions follow tracks with their mask again, library toolbar wraps.
- Parity after batch 3: 90% (553 full, 35 partial of 644; 34 need external models/services, 13 infeasible).
- Next: second PR for batch 3, then the second independent audit.

