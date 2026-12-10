# Manual test on a real Mac (about 20 minutes)

Everything else is covered by automated tests on Linux (see [CHECKLIST.md](CHECKLIST.md)).
These checks need real macOS hardware or system services. Run them on the Apple Silicon Mac
with a freshly installed DMG (see the README). Tick each box; for anything that fails, note
what you saw (a screenshot helps) and send it back in the project chat.

You need: one iPhone photo (`.heic`), one short video with sound (any `.mp4` or `.mov`),
a microphone (the built-in one is fine), and an internet connection for step 9 only.

## Install and launch

- [ ] **1. First launch.** Install from the DMG into Applications and double-click it. When macOS
  says *"CreatorLand" Not Opened*, click **Done**, then **System Settings → Privacy & Security →
  Open Anyway** (or run `xattr -dr com.apple.quarantine /Applications/CreatorLand.app`), as in
  the README. *Expect:* the Home dashboard opens; the Dock shows the
  coral/magenta CreatorLand icon; *CreatorLand → About* shows the version.
- [ ] **2. Native app check.** Open *Activity Monitor*, find CreatorLand, look at the *Kind*
  column. *Expect:* "Apple", not "Intel" (it is not running under Rosetta).

## Files and Finder

- [ ] **3. Save and double-click a project.** New project → rename it "Mac test" → ⌘S. Quit
  (⌘Q). In Finder open `~/Movies/CreatorLand/Projects` and double-click `Mac test.cland`.
  *Expect:* the file shows the CreatorLand icon and kind "CreatorLand Project"; CreatorLand opens
  straight into that project. With the app already open, double-clicking it again switches to it.
- [ ] **4. Drag and drop from Finder.** Drag the video and the HEIC photo from Finder onto the
  media library. *Expect:* both import with thumbnails, durations and resolutions, and nothing is
  added to the timeline. Then drag the video from Finder onto the **preview**. *Expect:* it is
  added to the timeline at the playhead (and shows in the preview). Drag the photo onto the
  **timeline** a few seconds in. *Expect:* it lands where you dropped it.
- [ ] **5. HEIC.** *Expect:* the iPhone photo imported as an image (converted locally with
  macOS `sips`), right side up, and shows on the canvas when added to the timeline.
- [ ] **6. Trash.** Home → a project's ⋯ menu → *Move to Trash*. *Expect:* it disappears from
  the dashboard and is in the Finder Trash (*Put Back* restores it).

## Editing

- [ ] **7. Playback.** Put the video on the timeline and press Space. *Expect:* smooth
  playback, sound in sync with the picture, no stutter at 1080p. Click anywhere on the timeline
  (ruler, empty space, or on a clip). *Expect:* the playhead and the preview jump there. Click
  the ⤢ fullscreen button under the preview. *Expect:* the preview fills the screen; Esc exits.
- [ ] **8. Fonts.** Add a Title (Text tab), open the font list. *Expect:* your Mac's fonts
  appear (for example *Helvetica Neue*, *Avenir Next*, *Futura*, plus any you installed) and the
  preview draws the chosen font.
- [ ] **9. Text fields and menu keys.** Click into the title's text box, select a word and use
  ⌘C / ⌘V / ⌘Z. *Expect:* they edit the text, not the timeline. With unsaved changes the red
  close button shows a dot.
- [ ] **9b. Smooth slow-mo and motion blur.** Set a serve clip's Speed to 0.25×, tick *Smooth
  motion › Smooth slow-mo* and play it. *Expect:* the motion glides instead of stepping every
  4th frame. Add two position keyframes 0.3 s apart (a whip), tick *Motion blur*. *Expect:* the
  clip smears along its path while moving, sharp when still, no darkening or colour bands; an
  export of the same span looks the same.

## Microphone and voices

- [ ] **10. Voice-over permission.** Audio tab → *Record voice-over* → Record. *Expect:* macOS
  asks "CreatorLand would like to access the microphone" (first time only); after allowing, a
  few seconds of your voice land on a voice-over track and play back. If you choose *Don't
  Allow*, the app explains how to enable it in System Settings.
- [ ] **11. Text to speech.** AI tab → Text to speech, pick a macOS voice, generate.
  *Expect:* an audio clip with that voice at the playhead.

## Camera and screen recording (MI-022 / MI-023)

- [ ] **11b. Camera recording.** Media panel → the camera button (*Record Camera…*, also in the File menu) → Record for a few
  seconds → Stop. *Expect:* macOS asks "CreatorLand would like to access the camera" (first time
  only); after allowing, the recording (with microphone sound) lands on the timeline at the
  playhead and in the media library. With *Don't Allow*, a message points to System Settings ›
  Privacy & Security › Camera.
- [ ] **11c. Screen recording permission.** File menu → *Record Screen…*. The first time, macOS shows
  the Screen Recording prompt; allow CreatorLand in System Settings › Privacy & Security › Screen
  Recording and **quit and reopen** CreatorLand (macOS requires a restart). *Expect:* the screen
  and window list shows live thumbnails (not blank or wallpaper-only); without the permission the
  dialog says how to allow it. Note whether the permission had to be granted again after
  installing a newer DMG (ad-hoc signing can reset it).
- [ ] **11d. Screen recording result.** Record a window for ~5 s while moving something on screen.
  *Expect:* the clip shows the window (not black), plays smoothly, and has microphone sound if
  enabled (system audio is not captured).

## Export (VideoToolbox)

- [ ] **12. Hardware export.** ⌘E → MP4, H.264, 1080p, tick *Hardware encoding* → Export.
  *Expect:* next to the checkbox it says *VideoToolbox available*; the export finishes much faster than
  real time; the file plays in QuickTime with sound. Repeat once with **HEVC** and once with
  **MOV / ProRes 422**.
- [ ] **13. 4K speed.** Export a 4K version of a ~30 s timeline. Note how long it took (the
  only 4K timing so far is from a slow Linux test machine).

## Optional AI models (needs internet once)

- [ ] **14. Download a model.** AI tab → download *Whisper tiny* (about 75 MB). *Expect:*
  progress, then "Ready". Turn Wi-Fi off for the next step.
- [ ] **15. Auto captions offline.** Select the video clip → Auto captions. *Expect:* a caption
  track with sensible text and timing, created with Wi-Fi off.
- [ ] **16. Background removal.** Download *MODNet*, select a clip with a person →
  Remove background. *Expect:* the clip shows the person cut out over a transparent
  background (put a colour behind it to see it), at the clip's full resolution, with its sound.
  In the clip's *Cutout* tab, untick *Background removed*: the original picture comes back at
  once (tick it again: the cutout, without running the model again).

## Report

Note the macOS version (Apple menu → About This Mac) and chip, and which numbers failed.
