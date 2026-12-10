# Testing report

Baseline (main @ f0d40c8, 2026-12-10, cloud container, 4 cores, Electron 45 under xvfb + SwiftShader):
- `npm run typecheck`: pass
- `npm test` (vitest): 64 files, 566 passed, 1 skipped
- e2e: smoke passes; full suite runs per batch below.

Not testable in this container (see docs/MAC-TEST.md): real Mac GPU/VideoToolbox, real Whisper/MODNet downloads (huggingface.co blocked), macOS `say` voices, HEIC via `sips`.

## Batch 1+2 integration (branch claude/project-thread-0n8oab, 2026-12-10)
- `npm run typecheck`: pass
- `npm test`: 101 files, 986 passed, 1 skipped (baseline was 64 files, 566 passed)
- `npm run build`: pass
- e2e (`xvfb-run`, each file with its own `XDG_CONFIG_HOME`): all 50 files pass. Under full parallel load, smoothmotion (live blending count), livepreview (paused stability) and appshell (selection count) failed once each and passed on a solo rerun. dropseek failed because batch 1 renamed the fullscreen button label; the test now targets `.preview__fullscreen`.
- New e2e files from the batches exercise each feature through the real UI and check rendered pixels or exported files (frame counts, PSNR against preview, audio RMS), not just that a control exists.

## Batch 3 integration (2026-12-10)
- `npm run typecheck`: pass
- `npm test`: 132 files, 1,198 passed, 4 skipped
- `npm run build`: pass
- e2e: all 60 files pass (each with its own `XDG_CONFIG_HOME`). Found and fixed during integration: CSS merge breaks (smoke, canvas, text, color, adjustment and others failed until fixed), blur region tracking target, timeline scroll performance (60 → 17 ms/frame with 3,072 clips), the library search box hidden by new toolbar buttons, and a CI-only derived.e2e setup gap (no real model file there).
- Measured: render-cache export reuse 27.4 s → 2.5 s on an effects timeline; soak test 240 s with 312 edits, JS heap after GC flat at 15.4 MB; DeepFilterNet +12.1 dB SNR on a noisy speech sample.

## Batch 4 integration (2026-12-10)
- `npm run typecheck`: pass
- `npm test`: 146 files, 1,287 passed, 9 skipped (the skipped ones are opt-in real-model tests that need downloaded weights; they were run by hand: Whisper tiny/base word timing median 6 ms, Spleeter vocal removal −26.7 dB, Real-ESRGAN edges 2.1x sharper than bicubic, LaMa fill error 10.4 vs 81, Depth Anything depth order correct, DeepFilterNet +12 dB, Kokoro TTS, U²-Net cutout)
- `npm run build`: pass
- e2e: all 65 files pass. Retried once: followcam (dialog screenshot race, now tolerant), appshell (selection-count timing under load). 3e-media's screen-recording step depends on Chromium's X11 capturer, which fails about 1 run in 3 under Xvfb; the app now re-asks for screens and the test tolerates the empty state on Linux only.
- New: transitions keep A/V in sync (flash and click land on the same frame, 0 ms apart) in preview, fast export and frame export.

