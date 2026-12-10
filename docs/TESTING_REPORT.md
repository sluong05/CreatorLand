# Testing report

Baseline (main @ f0d40c8, 2026-12-10, cloud container, 4 cores, Electron 45 under xvfb + SwiftShader):
- `npm run typecheck`: pass
- `npm test` (vitest): 64 files, 566 passed, 1 skipped
- e2e: smoke passes; full suite runs per batch below.

Not testable in this container (see docs/MAC-TEST.md): real Mac GPU/VideoToolbox, real Whisper/MODNet downloads (huggingface.co blocked), macOS `say` voices, HEIC via `sips`.
