# CreatorLand for iPhone

The iPhone app is the same editor core as the Mac app, wrapped with
[Capacitor](https://capacitorjs.com) in an iOS web view, with a phone-sized UI.

| Shared with the Mac app (unchanged)                         | Phone only (`mobile/`)                                    |
| ------------------------------------------------------------ | --------------------------------------------------------- |
| `src/core`: project model, timeline operations, undo, resolve | Touch UI: home, preview, timeline, tools, export sheet   |
| `src/renderer/.../preview/render`: compositor, WebGL effects, WebCodecs decode | `platform/`: a `CreatorLandApi` built on the Swift plugin |
| `features/audio`: Web Audio mix (preview and export)          | `exportVideo.ts`: WebCodecs encode → MP4 (mediabunny)     |
| `features/preview/playback.ts`: the playback clock            | `ios/App/App/CLNativePlugin.swift`: Photos, AVFoundation  |

The shared renderer only talks to the platform through `src/renderer/src/platform/api.ts`
(`window.creatorland`). On the Mac that is Electron's preload; on the phone
`mobile/src/platform/install.ts` installs an implementation backed by the Swift plugin:

| Mac (Electron main + FFmpeg)        | iPhone (`CLNativePlugin.swift`)                      |
| ----------------------------------- | ---------------------------------------------------- |
| Open dialog                         | Photos picker (copies picks into Documents/Media)    |
| ffprobe                             | AVFoundation metadata                                |
| FFmpeg → 48 kHz s16 PCM cache       | AVAssetReader → the same PCM format in Caches/pcm    |
| FFmpeg encode / mux                 | WebCodecs (VideoToolbox) + mediabunny MP4, then Photos |
| `clmedia://` with Range             | Capacitor file URLs with Range                       |

## What the first version does

- New project from the Photos picker (videos and photos). The canvas and frame rate follow
  the first clip (a portrait iPhone video gives a 9:16 project).
- Preview with sound, play/pause, swipe the timeline to scrub, pinch to zoom.
- Tap a clip to select it; drag its white handles to trim. The main track stays packed.
- Split at the playhead, delete, duplicate, speed (0.25× to 4×), undo/redo.
- Export 720p / 1080p / 4K at 24–60 fps to an MP4 that is saved to Photos.
- Projects are saved automatically and listed on the home screen.

Everything else the Mac app has (text, effects, transitions, AI tools…) is not in the
phone UI yet, although the shared core already understands it.

## Build and install on your iPhone

Needs: a Mac with **Xcode 27** (App Store), Node 22+, an iPhone on **iOS 26 or newer**, and
your Apple developer account signed in to Xcode (Xcode > Settings > Accounts).

```sh
npm install
npm run ios          # builds mobile/dist, syncs it into the Xcode project, opens Xcode
```

In Xcode, once:

1. Select the **App** project > **App** target > **Signing & Capabilities**, tick
   *Automatically manage signing* and pick your **Team**. If the bundle id
   `com.creatorland.mobile` is taken, change it to something of your own.
2. Plug in the iPhone (or pick it over Wi-Fi), choose it as the run destination and press **Run**.
3. The first time, on the iPhone: Settings > Privacy & Security > **Developer Mode** on, and
   trust the developer profile if asked.

After changing web code, `npm run ios` again (or `npm run build:mobile && node scripts/ios.cjs sync ios`)
and press Run.

## Develop and test without an iPhone

`npm run build:mobile` then open `mobile/dist/index.html` through any static server in a
browser: the browser backend (`platform/backend.ts`) takes files from a file picker and
decodes audio with Web Audio, so the UI, timeline and export run the same code.

`npm run test:mobile` runs that in a phone-sized Chromium: import two clips, trim, split, undo,
play and export, then checks the MP4 (size, audio, duration, a frame's colour) with ffprobe.
CI runs it in the `test` job; the **iOS build** workflow compiles the Xcode project for the
simulator when native files change.
