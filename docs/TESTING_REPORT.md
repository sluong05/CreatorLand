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

