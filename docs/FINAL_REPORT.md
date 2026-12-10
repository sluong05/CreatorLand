# Feature parity project: final report

Date: 2026-12-10. Branch `claude/project-thread-0n8oab` (PR 60). Comparison target: CapCut desktop for Mac (2025–2026), plus mobile/web features that make sense on desktop. Nothing from CapCut (code, assets, effects, music, templates, name or look) is used in CreatorLand.

## Result
- **644 features audited** in 19 categories (docs/CAPCUT_FEATURE_AUDIT.md, one section per feature with sources, status, files, acceptance criteria and completion notes).
- **Parity: 48% at the start, 92% now** (FULL = 1, PARTIAL = 0.5; infeasible features excluded).
- At the start: 218 full, 164 partial, 1 defective, 207 missing, 7 needing architecture work, 34 needing external models/services, 13 infeasible.
- Now: 564 full, 36 partial, 4 missing, 2 architecture, 27 external, 11 infeasible.
- About **350 features were added or completed** in 4 batches (35 work streams).

## Parity by category

| Category | Features | Parity before | Parity now | Full now | Partial now | Still missing / external |
|---|---|---|---|---|---|---|
| Timeline editing and navigation | 52 | 60% | 99% | 51 | 1 | 0 / 0 |
| Keyboard shortcuts and contextual menus | 54 | 34% | 99% | 53 | 1 | 0 / 0 |
| User interface and user experience | 29 | 55% | 95% | 26 | 3 | 0 / 0 |
| Accessibility and application preferences/settings | 22 | 33% | 95% | 20 | 0 | 1 / 0 |
| Video editing and manipulation | 45 | 56% | 99% | 44 | 1 | 0 / 0 |
| Photo and image editing | 26 | 42% | 83% | 21 | 1 | 0 / 4 |
| Masking and compositing | 25 | 54% | 92% | 23 | 0 | 0 / 2 |
| Audio editing and mixing | 61 | 48% | 91% | 51 | 3 | 0 / 4 |
| Text, typography and captions | 56 | 46% | 96% | 51 | 5 | 0 / 0 |
| Templates, presets and reusable assets | 25 | 36% | 98% | 23 | 1 | 0 / 0 |
| Transitions and animations | 25 | 46% | 96% | 24 | 0 | 1 / 0 |
| Keyframes and motion controls | 25 | 64% | 98% | 24 | 1 | 0 / 0 |
| Visual effects and filters | 30 | 52% | 82% | 23 | 3 | 0 / 4 |
| Color correction and grading | 26 | 42% | 98% | 25 | 1 | 0 / 0 |
| AI-powered editing tools | 41 | 28% | 60% | 21 | 6 | 0 / 13 |
| Media importing and organization | 30 | 54% | 89% | 23 | 4 | 1 / 0 |
| Exporting, rendering and encoding | 31 | 47% | 88% | 24 | 3 | 2 / 0 |
| Project management and autosaving | 23 | 59% | 95% | 21 | 0 | 1 / 0 |
| Performance and optimization | 18 | 53% | 94% | 16 | 2 | 0 / 0 |
| **Overall** | **644** | **48%** | **92%** | **564** | **36** | 6 / 27 |

"Still missing / external" = MISSING + ARCH, then EXTERNAL (needs a model or online service that is not available locally under a usable licence).

## Second independent audit
Three reviewers who had not built the features re-traced every FULL claim through UI → edit → preview → export → save → tests, and re-researched CapCut.
- They found the headline close to right (about 90% at the time) but **9 FULL claims were wrong**, among them: transitions froze the picture while the sound kept playing (lip-sync error at cuts), background removal replaced the clip's media and capped it at 1080p, no loop playback, renaming a LUT broke projects, captions on speed-ramped clips were mistimed, project schema had no version guard. All of these were **fixed in batch 4** and re-tested.
- They also found a broken package.json from a merge (npm ci failed); fixed.
- Under-claimed items (favourites for transitions/effects, emoji stickers, local TTS) were corrected upward.
- Features the audit does not list yet are in KNOWN_ISSUES.md and are not counted.

## What still isn't there
- **External (27):** generative features that need large cloud-class models (script to video, AI dubbing with voice cloning, text-to-image/video, AI avatars, some AI effects), and stock libraries. Local, licence-clean replacements were added where they exist on GitHub: Whisper (captions, filler words), Spleeter (vocal isolation), DeepFilterNet (voice enhance), Kokoro (text to speech), Real-ESRGAN (upscale), LaMa (object removal), Depth Anything V2 Small (3D photo), U²-Net/ISNet/MODNet (cutouts). All are optional, user-clicked downloads with checksums.
- **Infeasible (11):** cloud collaboration and sharing, CapCut's licensed stock music/effects/templates, account-based features.
- **Partial (36):** listed in the audit; the biggest are translation (engine done, real Opus-MT weights untested because huggingface.co is blocked here), video object removal for moving objects (fixed areas only), auto reframe quality, track collapsing.

## Tests
- Unit/integration: 146 files, **1,287 passed**, 9 opt-in real-model tests (run by hand with downloaded weights). At the start: 64 files, 566 tests.
- End-to-end (real Electron app, real FFmpeg, pixel and audio checks on preview and exported files): **65 files, all pass**. At the start: 38 (plus the packaged-app check).
- CI runs typecheck, unit tests, build and the e2e suite split across 3 parallel jobs.
- Not tested here: a real Mac (GPU, VideoToolbox, ScreenCaptureKit, macOS voices, camera). docs/MAC-TEST.md lists the manual checks; the Mac build workflow runs the unit suite on Apple Silicon.

## Performance (measured in the 4-core build container)
- Render cache: re-exporting an effects-heavy timeline 27.4 s → 2.5 s (11x, 120 of 180 frames reused); transitions-only fast export 2.4 s → 1.6 s.
- Long session soak: 240 s, 312 edits/undos on 50 clips; JS heap after GC flat at 15.4 MB, no WebGL leaks.
- Timeline with 3,072 clips scrolls at about 17 ms/frame (a regression to 60 ms from the render-cache scan was found and fixed during integration).
- Real Whisper base runs about 3x real time on CPU; Spleeter 7.6x real time; Real-ESRGAN video about 1 s+ per frame (CPU only).

## Files changed
619 files, about 87,000 lines added and 1,700 removed versus main (215 commits). Main areas: src/core (timeline ops, composition, text, audio, effects, export planning), src/main (export, media jobs, AI engines and model manager, render cache, recording), src/renderer (UI for every feature), tests (unit + 27 new e2e files), docs (audit, roadmap, progress, testing report, known issues, this report).

## Where things are
- Audit: docs/CAPCUT_FEATURE_AUDIT.md (rebuild with `python3 scripts/parity/build_audit.py`; statuses in scripts/parity/updates.tsv)
- Plan and history: docs/IMPLEMENTATION_ROADMAP.md, docs/PROGRESS.md
- Evidence: docs/TESTING_REPORT.md; limits: docs/KNOWN_ISSUES.md
