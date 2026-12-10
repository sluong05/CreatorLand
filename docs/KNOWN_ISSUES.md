# Known issues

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
