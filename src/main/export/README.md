# Export (phase 6)

FFmpeg render pipeline, job queue, progress/ETA, cancellation and history.
Frames come from the preview's own renderer running in a hidden worker window, so
exports match the preview frame for frame. See docs/ARCHITECTURE.md §5.2.

- `manager.ts`   queue, worker windows, FFmpeg process, cancel/cleanup, history
- `ffmpegArgs.ts` pure settings → FFmpeg arguments (unit-tested)
- `encoders.ts`  available encoders + VideoToolbox test encode
- `eta.ts`       sliding-window throughput → ETA
- `history.ts`   persisted history

Renderer side: `src/renderer/src/features/export/` (dialog, queue UI, worker loop).
Tests: `tests/main/exportArgs.test.ts`, `tests/e2e/export.e2e.cjs`.
