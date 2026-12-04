# CreatorLand

A personal, fully offline desktop video editor for macOS, inspired by CapCut Desktop.
Electron + React + TypeScript, with FFmpeg bundled for all media processing.
No accounts, no cloud, no telemetry; original media files are never modified.

> Status: **phase 1 (foundation and workspace) complete.** See
> [docs/CHECKLIST.md](docs/CHECKLIST.md) for exactly what works and what is tested.

## Run it

Requirements: macOS (Apple Silicon or Intel), Node.js 22+.

```bash
npm install          # also downloads the FFmpeg binary for your Mac's architecture
npm run dev          # launch the app with hot reload
npm run build && npm start   # launch the production build
npm run dist:mac     # build release/CreatorLand.app + DMG (unsigned, personal use)
```

First launch of an unsigned build: right-click CreatorLand.app → Open.

## Test it

```bash
npm test             # unit tests (core model, timeline ops, store, probe, shortcuts)
npm run typecheck
npm run build && npm run test:e2e   # drives the real Electron app (Linux CI: xvfb-run -a)
```

## Docs

- [docs/PLAN.md](docs/PLAN.md) development plan and phases
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) modules, data model, IPC and security
- [docs/CHECKLIST.md](docs/CHECKLIST.md) completed / partial / not implemented
