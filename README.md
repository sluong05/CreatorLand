# CreatorLand

A personal, fully offline desktop video editor for macOS, inspired by CapCut Desktop.
Electron + React + TypeScript, with FFmpeg bundled for all media processing.
No accounts, no cloud, no telemetry; original media files are never modified.

See [docs/CHECKLIST.md](docs/CHECKLIST.md) for exactly what works and what is tested, and
[docs/MAC-TEST.md](docs/MAC-TEST.md) for the short manual check to run on a real Mac.

## Install on your Mac (Apple Silicon)

CreatorLand is built for Apple Silicon (M1 and later), macOS 12 or newer. It is a personal
build without an Apple Developer certificate, so macOS asks you to confirm the first launch.

### Option A: download the DMG built by GitHub

1. On GitHub open **Actions → macOS build → Run workflow** (or open the latest successful run).
2. When it finishes, download **CreatorLand-mac-arm64** from the run's *Artifacts* and unzip it.
3. Continue with "Open the DMG" below.

### Option B: build it yourself (about 5 minutes)

Needs [Node.js 22 or newer](https://nodejs.org) (`brew install node` works too) and git
(`xcode-select --install` if `git` is missing).

```bash
git clone https://github.com/sluong05/CreatorLand.git
cd CreatorLand
npm ci               # downloads the arm64 FFmpeg/ffprobe for this Mac
npm run dist:mac     # → release/CreatorLand-0.1.0-arm64.dmg and release/mac-arm64/CreatorLand.app
```

Always run `npm ci` on the Mac itself: the FFmpeg binaries are chosen for the machine that
installs them, and the build stops with an explanation if they are not arm64.

### Open the DMG

1. Double-click `CreatorLand-<version>-arm64.dmg` and drag **CreatorLand** onto **Applications**.
2. Double-click CreatorLand in Applications. Because this personal build isn't notarized by Apple,
   macOS shows **"CreatorLand" Not Opened – Apple could not verify "CreatorLand" is free of malware…**
   with *Move to Trash* / *Done*. Click **Done** (not Move to Trash), then either:
   - **System Settings → Privacy & Security**, scroll down to the *Security* section, next to
     *"CreatorLand" was blocked to protect your Mac* click **Open Anyway**, confirm with your
     password or Touch ID, then click **Open Anyway** once more in the dialog that follows; or
   - in **Terminal**: `xattr -dr com.apple.quarantine /Applications/CreatorLand.app`, then
     double-click the app again.

   (Right-click → Open no longer skips this on macOS 15 Sequoia and later.) You only do this once
   per downloaded copy. The same fix applies if macOS says the app "is damaged".
3. After that, open it like any other app (Launchpad, Spotlight, Dock).

A build you made yourself with `npm run dist:mac` is not quarantined and opens directly.

### What the app asks for

- **Microphone**: only when you record a voice-over (Audio tab). macOS shows its permission
  prompt the first time; change it later in *System Settings → Privacy & Security → Microphone*.
- Nothing else: no network access is needed after installation. AI models (captions,
  background removal) are optional downloads you start yourself from the AI tab.

### Where things are stored

| What | Where |
| --- | --- |
| Projects (`.cland`, double-click to open) | `~/Movies/CreatorLand/Projects` |
| Recordings, generated media, your libraries | `~/Movies/CreatorLand/…` |
| Caches, auto-save, AI models, settings | `~/Library/Application Support/CreatorLand` |

Uninstall: drag the app to the Trash; delete the two folders above to remove all data.

## iPhone app

There is also an iPhone version that shares the editor core: see [mobile/README.md](mobile/README.md)
(`npm run ios` builds it and opens Xcode).

## Develop

```bash
npm install          # also downloads the FFmpeg binary for your Mac's architecture
npm run dev          # launch the app with hot reload
npm run build && npm start   # launch the production build
```

## Test

```bash
npm run typecheck
npm test                              # unit tests (Vitest)
npm run build && npm run test:e2e     # drives the real Electron app (Linux: xvfb-run -a npm run test:e2e)
npm run dist:mac && npm run test:packaged   # launches the packaged .app and checks bundled FFmpeg
```

CI (`.github/workflows/ci.yml`) runs typecheck, unit and e2e tests on every pull request and on
`main`. `.github/workflows/mac-build.yml` builds and smoke-tests the DMG on an Apple Silicon
runner; it runs when the packaging files change, on `v*` tags, or by hand (macOS runner minutes
count 10× against a private repository's Actions allowance).

## Docs

- [docs/PLAN.md](docs/PLAN.md) development plan and phases
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) modules, data model, IPC and security
- [docs/CHECKLIST.md](docs/CHECKLIST.md) completed / partial / not implemented
- [docs/MAC-TEST.md](docs/MAC-TEST.md) manual test script for a real Mac
