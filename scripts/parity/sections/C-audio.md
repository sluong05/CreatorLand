## Audio editing and mixing

Notes: code was verified in `src/core/audio/*`, `src/core/composition/resolve.ts` (`resolveAudio`, `clipGainAt`), `src/renderer/src/features/audio/*` (AudioProperties, Mixer, VoiceoverRecorder, mixGraph, audioEngine), `src/renderer/src/features/motion/{SpeedSection,BeatSection}.tsx`, `src/renderer/src/features/effects/SoundsTab.tsx`, `src/main/ai/{voice,tts}.ts`, `src/main/media/audioPcm.ts`, `src/renderer/src/features/timeline/*`, plus docs/CHECKLIST.md §8, §18, §19. Recurring CapCut sources:
- [S1] https://store.hollyland.com/apps/arenza/blogs/creator-hub/add-audio-transitions-in-capcut
- [S2] https://www.capcut.com/resource/video-sound-editor
- [S3] https://www.capcut.com/create/audio-ducking-in-capcut-for-clear-commentary
- [S4] https://store.hollyland.com/blogs/creator-hub/increase-volume-in-capcut-pc
- [S5] https://www.capcut.com/resource/how-to-change-your-voice-in-a-video-with-capcut
- [S6] https://www.capcut.com/create/beat-detection-workflow-goal-compilation-edits
- [S7] https://www.capcut.com/resource/extract-audio-from-video
- [S8] https://www.capcut.com/help/auto-cut-in-capcut

### AU-001 Clip volume (slider + numeric dB, boost)
- CapCut: Audio > Basic > Volume slider in dB (-∞ to +20 dB) on any audio or video clip; typing a value is allowed.
- Sources: [S4]
- Status: FULL
- CreatorLand: `AudioProperties.tsx` has a dB NumberField and a range slider, linear gain `AudioProps.volume` from 0 to 50x (+34 dB), with a soft limiter (`core/audio/limiter.ts`). Unit and e2e tests (CHECKLIST §8).
- Deps: mixGraph | Complexity: S | Priority: P0
- Acceptance: Setting -6 dB halves the RMS in `mixAudioOffline`. A +34 dB boost stays under full scale.

### AU-002 Volume keyframes
- CapCut: A keyframe diamond next to Volume. Adding keys at different times automates the level, often used for manual ducking.
- Sources: [S1], https://www.capcut.com/resource/how-to-add-keyframes-in-capcut
- Status: FULL
- CreatorLand: The `audio.volume` path is keyframable (`KeyframeButton` in AudioProperties). `clipGainAt` evaluates it, and keyframe diamonds show on selected clips (`ClipKeyframes.tsx`). The e2e test checks the mix halfway between 0 dB and -∞ keys.
- Deps: keyframes | Complexity: S | Priority: P0
- Acceptance: Keys at 0 dB and -∞ give 0.5x gain at the midpoint in the export mix.

### AU-003 Drag volume line on the timeline clip (rubber band)
- CapCut: In the desktop timeline, an audio clip shows a horizontal volume line. Dragging it up or down changes clip volume, with a dB tooltip. Keyframes show as points on the line.
- Sources: general knowledge (CapCut desktop timeline), [S4]
- Status: MISSING
- CreatorLand: `ClipView.tsx` draws only the waveform. Volume can be changed only in the Properties panel.
- Approach: Add an overlay line in `ClipView` at `volumeToDb(volume)` mapped to the clip height. A pointer drag calls `setAnimatedValue(clipId,'audio.volume',…)` with one mergeKey, and Alt/Cmd-click adds a key. When `audio.volume` keys exist, draw the line as a polyline through the evaluated keyframe values.
- Deps: AU-002, AU-042 | Complexity: M | Priority: P1
- Acceptance: Dragging the line down to -6 dB sets the volume to 0.5 in one undo step. A tooltip shows the dB value during the drag.

### AU-004 Fade in / fade out duration
- CapCut: Audio > Basic > Fade in and Fade out sliders, in seconds (up to the clip length).
- Sources: [S1]
- Status: FULL
- CreatorLand: The `audio.fadeIn` and `audio.fadeOut` NumberFields are in AudioProperties. Fades are linear in `clipGainAt`. The e2e test checks the 1 s RMS shape.
- Deps: — | Complexity: S | Priority: P0
- Acceptance: A 1 s fade-in gives about 0.5 gain at 0.5 s.

### AU-005 Fade handles on timeline clips
- CapCut: Small handles at the top-left and top-right corners of an audio clip. Dragging one inward sets the fade length, and the clip shows a fade ramp.
- Sources: general knowledge (CapCut desktop), [S1]
- Status: MISSING
- CreatorLand: There is no handle or ramp in `ClipView.tsx` or `TimelinePanel.tsx`. Fades can be set only in Properties.
- Approach: Add corner handles to audible clips in `ClipView`. A drag sets `audio.fadeIn` or `audio.fadeOut` (clamped like `maxFade`) through `editorStore.apply` with a mergeKey, and a translucent triangle shows the ramp. Snap the handles to frames.
- Deps: AU-004 | Complexity: S | Priority: P1
- Acceptance: Dragging the left handle 1 s right sets fadeIn to 1,000,000 µs in one undo step. The ramp is drawn and the export mix matches.

### AU-006 Audio crossfade between adjacent/overlapping clips and across video transitions
- CapCut: Users overlap clips on two tracks and combine a fade-out with a fade-in. With a video transition between two clips, both clips' audio blends over the transition.
- Sources: [S1]
- Status: MISSING
- CreatorLand: `resolveAudio` ignores `project.transitions`, and `clipGainAt` applies only fades, keys, normalization and ducking. Audio cuts hard at a transition even while the pictures cross-dissolve.
- Approach: In `resolveAudio`, for each transition on a track, extend the gain curves: fade the outgoing clip out over the transition window (using source handles if the model overlaps clips, otherwise half-window fades on both sides). Add an optional "Crossfade" action (context menu on adjacent audio clips) that overlaps them onto two tracks and sets matching fades. Use equal-power curves.
- Deps: transitions model (TL/TR category), AU-004 | Complexity: M | Priority: P1
- Acceptance: With a 1 s dissolve between two tone clips, the export RMS shows no step and both tones are present mid-transition.

### AU-007 Mute clip
- CapCut: A Mute toggle on a clip, plus "Mute clip audio" on the main track header.
- Sources: general knowledge
- Status: FULL
- CreatorLand: The `audio.muted` checkbox in AudioProperties. `resolveAudio` skips muted clips.
- Deps: — | Complexity: S | Priority: P0
- Acceptance: A muted clip contributes 0 RMS to the mix.

### AU-008 Track mute / solo / lock
- CapCut: Track header buttons mute a whole track. The main track has a "turn off original sound" toggle.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `TrackHeader.tsx` has mute, solo and lock. `resolveAudio` applies mute and solo (unit test plus mixer-mute e2e). The lock, mute and rename buttons themselves have no e2e test.
- Deps: — | Complexity: S | Priority: P0
- Acceptance: Soloing one track silences all the others in the export.

### AU-009 Track and master volume (mixer)
- CapCut: CapCut has no full mixer, only per-clip volume and track mute. CreatorLand goes further with a mixer.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `Mixer.tsx` (opened from the Preview panel `MixerButton`) has track faders, a master fader and `settings.masterVolume`. The e2e test checks track -6 dB plus master -6 dB.
- Deps: — | Complexity: S | Priority: P1
- Acceptance: Track -6 dB plus master -6 dB gives -12 dB in the export.

### AU-010 Audio level meters
- CapCut: The desktop shows a vertical L/R audio level meter beside the timeline during playback.
- Sources: general knowledge
- Status: FULL
- CreatorLand: The Mixer has master L/R meters and per-track meters (`LevelBar`), tested in e2e. They are visible only while the mixer is open. There is no always-on meter next to the timeline.
- Deps: — | Complexity: S | Priority: P2
- Acceptance: Meters read signal during playback.

### AU-011 Separate (extract) audio from a video clip
- CapCut: Right-click a video clip > "Extract audio" / "Separate audio", or use the shortcut (Ctrl/Cmd+Shift+S on desktop). The audio goes to an audio track and stays linked in time.
- Sources: [S3], [S7]
- Status: FULL
- CreatorLand: `core/audio/operations.ts` `separateAudio`/`restoreAudio`, with a button in AudioProperties. Timing, speed, reverse and keys are carried over (unit and e2e). There is no context-menu item and no shortcut (see AU-012).
- Deps: — | Complexity: S | Priority: P0
- Acceptance: The mix is unchanged after separating and after restoring.

### AU-012 Audio actions in the clip context menu and keyboard shortcuts
- CapCut: The clip right-click menu has Separate audio, Mute and others. The desktop has shortcuts for separating audio and for recording.
- Sources: general knowledge (CapCut desktop shortcuts list)
- Status: MISSING
- CreatorLand: `onClipContextMenu` in `TimelinePanel.tsx` has no audio items. `commands.ts` has no separateAudio, muteClip, recordVoiceover or detectBeats commands.
- Approach: Add `CommandId`s separateAudio, restoreAudio, toggleClipMute, normalize and cleanUpVoice. Wire them into `runCommand`, the context menu (for audible clips), the Edit/Clip menu (`main/menu.ts`) and the shortcuts dialog. Use Cmd+Shift+S for separate audio, as in CapCut.
- Deps: AU-011 | Complexity: S | Priority: P1
- Acceptance: Right-click on a video clip > Separate audio works the same as the panel button. The shortcut works and is undoable.

### AU-013 Extract audio from a video file in the library (audio-only import)
- CapCut: Audio panel > "Extracted": pick a video file, and only its audio is imported as a music asset.
- Sources: [S7]
- Status: PARTIAL
- CreatorLand: A video can be added and then separated (AU-011). The Audio tab `MediaBrowser kinds={['audio']}` lists audio files only. There is no "use audio only" action on library video items.
- Approach: Add "Add audio only" to the right-click menu of library video items and an "Extract audio from video…" button in the Audio tab. Either add an AudioClip referencing the video MediaAsset (`resolveAudio` already handles mediaId-based PCM), or transcode to an m4a in Library. List video-with-audio assets under an "Extracted" filter.
- Deps: — | Complexity: S | Priority: P2
- Acceptance: Picking a video creates an audio clip with only that video's sound, and the mix equals the video's audio.

### AU-014 Reduce noise
- CapCut: Audio > Enhance > "Reduce noise" toggle (AI denoise). Newer versions add strength levels.
- Sources: [S2]
- Status: FULL
- CreatorLand: The `audio.denoise {enabled,strength}` checkbox plus strength slider. FFT denoiser baked into a PCM variant (`main/media/audioPcm.ts`) with latency compensation. Tests: main unit (-6 dB of noise) and e2e.
- Deps: — | Complexity: S | Priority: P0
- Acceptance: White noise drops by more than 6 dB while a clean tone stays within 1.5 dB.

### AU-015 Enhance voice
- CapCut: Audio > Enhance > "Enhance voice", a one-click AI speech enhancement for studio-like clarity.
- Sources: [S2], https://www.capcut.com/tools/voice-enhancer
- Status: PARTIAL
- CreatorLand: A DSP chain (`voiceEnhanceFilter`: high-pass, de-mud, compression, presence) with an amount slider (`audio.voiceEnhance`). Tested numerically only. Nobody has listened to it on a real voice (CHECKLIST 🟡). It is not ML-based like CapCut's.
- Approach: Run a listening test on real recordings and tune. Optionally add an ML mode using a local open model (DeepFilterNet3 ONNX, or Resemble-Enhance) through the AI jobs pipeline, baked as a PCM variant like denoise.
- Deps: AI job runner (`main/ai/jobs.ts`) | Complexity: M | Priority: P1
- Acceptance: A noisy, reverberant voice sample improves measurably (e.g. a DNSMOS score rises) without timing drift (onsets within 3 ms).

### AU-016 Normalize loudness
- CapCut: Audio > Enhance > "Normalize loudness" evens out the clip level.
- Sources: [S2]
- Status: FULL
- CreatorLand: `audio.normalizeLufs` with targets of -14, -16 and -23 LUFS. EBU R128 measurement in main (`audio:analyze`), gain in `resolveAudio`. Tested in unit, main and e2e.
- Deps: — | Complexity: S | Priority: P0
- Acceptance: A clip measured at -20 LUFS gets +6 dB with the -14 target.

### AU-017 Apply audio settings to several clips / "Apply to all"
- CapCut: With several clips selected, the Audio panel edits them together. Normalize and Reduce noise offer "apply to all".
- Sources: general knowledge
- Status: MISSING
- CreatorLand: `PropertiesPanel.tsx` shows "Multi-clip editing arrives with the timeline phase." for a multi-selection. `cleanUpSpeech(p, ids)` accepts several ids, but the UI passes one.
- Approach: Add a multi-select audio section for volume (relative dB offset), fades, mute, normalize, denoise, enhance, duck and clean up. Each applies its op over `selection.clipIds` in one `apply`. Add "Apply to all audio clips" links next to normalize and denoise.
- Deps: AU-001, AU-014, AU-016 | Complexity: M | Priority: P1
- Acceptance: Selecting 3 clips and setting -6 dB changes all 3 in one undo step. "Normalize all" sets normalizeLufs on every audible clip.

### AU-018 Copy / paste audio attributes
- CapCut: Copy a clip, then "Paste attributes" (desktop) applies its audio settings to other clips.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: No paste-attributes code (grep found nothing).
- Approach: Add a "Paste attributes…" context-menu item with checkboxes (Audio: volume, fades, EQ, denoise, enhance, normalize, voice effect, keys) that copies `AudioProps` from the clipboard clip. Share it with the visual paste-attributes feature from the other category.
- Deps: AU-017 | Complexity: S | Priority: P2
- Acceptance: Pasting audio attributes copies the EQ and denoise settings to the target, in one undo step.

### AU-019 Reset audio settings
- CapCut: A reset icon on each audio section restores the defaults.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: No reset in AudioProperties.
- Approach: Add a reset button per section title that restores the default `AudioProps` fields (keeping `speech` and `duck` flags as needed).
- Deps: — | Complexity: S | Priority: P3
- Acceptance: Clicking Reset on Enhance turns off denoise, enhance and normalize in one undo step.

### AU-020 Isolate voice / remove vocals (vocal isolation, stem separation)
- CapCut: Audio > "Isolate voice" / "Vocal isolation". It keeps the voice only or removes the vocals (karaoke), as a background job.
- Sources: [S2], https://www.capcut.com/resource/background-voice-remover
- Status: EXTERNAL
- CreatorLand: Nothing found (grep for vocal, isolate and demucs found nothing). Noise reduction is not source separation.
- Approach: Local open models exist: HTDemucs (Demucs v4) and MDX-Net/UVR ONNX. Run them through `main/ai/jobs.ts` like the voice changer, rendering a FLAC (vocals or accompaniment) into `Generated/Stems`. Swap the media like `applyVoiceEffect`, or add a non-destructive `audio.stem: 'vocals'|'music'|null` that selects a cached processed variant. Download the model on demand (`models.ts`).
- Deps: AI model manager | Complexity: L | Priority: P1
- Acceptance: On a song, "Remove vocals" lowers energy in the voice band at least 15 dB relative to the original, and undo restores the original.

### AU-021 Auto ducking (lower music under speech)
- CapCut: A Ducking toggle on music lowers it automatically when speech is detected on other tracks.
- Sources: [S3]
- Status: FULL
- CreatorLand: Voice-over tracks plus clips with `audio.speech` (detected speech spans) duck clips that have `duckUnderVoice` on (`core/audio/ducking.ts`, `speech.ts`). Depth is set in the Mixer. Tested in unit and e2e (synthetic speech only).
- Deps: — | Complexity: S | Priority: P1
- Acceptance: Music is -12 dB during speech and at full level in a 1.2 s pause.

### AU-022 Ducking attack / release and per-clip amount
- CapCut: The mobile version has a ducking strength setting. Pro editors also expose fade timing.
- Sources: [S3]
- Status: PARTIAL
- CreatorLand: `DuckingSettings.attack/release` exist in the model (`types.ts`), but the Mixer UI exposes only `amountDb`. There is no per-clip depth.
- Approach: Add attack and release sliders under the Mixer "Ducking depth" control. Optionally add a per-clip `audio.duckDb` override used by `resolveAudio`.
- Deps: AU-021 | Complexity: S | Priority: P3
- Acceptance: Changing release to 1 s lengthens the ramp-up in the export envelope.

### AU-023 Voice changer: voice filters (effects)
- CapCut: Audio > Voice changer > Voice filters, about 30-40 presets (e.g. Chipmunk, Deep, Robot, Vinyl, Lo-fi, Big house, Megaphone, Low battery, Echo, Tremble, Electronic, Distorted). Applying one is a live, reversible setting.
- Sources: [S5], https://www.capcut.com/tools/voice-changer
- Status: PARTIAL
- CreatorLand: 11 FFmpeg presets in `main/ai/voice.ts` (chipmunk, deep, monster, robot, alien, echo, hall, telephone, megaphone, whisper, shaky), in the AI tab. Rendering is destructive: it writes a new FLAC and swaps the media, which undo reverses. Re-picking another preset or removing it means undo. There is no preview before applying and no "None" option.
- Approach: Add about 15 more FFmpeg recipes (vinyl, lo-fi, underwater/muffled, radio, cave, stadium, low battery, distorted, synth/vocoder-like, tremble, high pitch, low pitch). Store `audio.voiceEffect {id, params}` on the clip and bake it into a processed PCM variant like denoise (`audioPcm` cache key), instead of swapping the media. That makes it non-destructive, re-pickable and removable. Show the effect in the Audio properties.
- Deps: audioPcm processed variants | Complexity: M | Priority: P1
- Acceptance: Choosing a preset, then "None", restores the original audio without undo. Switching presets re-renders. The export mix matches the preview.

### AU-024 Voice changer parameters (pitch / timbre / intensity sliders)
- CapCut: Many voice filters have adjustable parameters, e.g. Pitch and Timbre sliders (0-100) or Strength.
- Sources: [S5]
- Status: MISSING
- CreatorLand: The presets are fixed. There is a separate pitch semitone field in Speed (AU-029).
- Approach: Give the presets in `voiceFilter` parameter schemas (pitch st, formant/timbre via `rubberband` if the FFmpeg build has it, otherwise asetrate tricks; and a wet/dry mix via `amix`). The UI shows sliders, and changes re-bake the cached variant (debounced).
- Deps: AU-023 | Complexity: M | Priority: P2
- Acceptance: Changing the Robot intensity from 100 to 50 produces an audibly different render (spectral difference > threshold). The value is saved with the project.

### AU-025 Voice characters (AI voice conversion)
- CapCut: Voice changer > Voice characters: converts the speaker into AI personas (e.g. female, male, elderly, cartoon characters).
- Sources: [S5], https://www.capcut.com/resource/ai-character-voice
- Status: EXTERNAL
- CreatorLand: Not present.
- Approach: Local open models exist: RVC v2, Seed-VC and OpenVoice (tone color converter), each a few hundred MB. Run them as an AI job like the voice changer, with a small set of bundled or royalty-free target voices. Watch the licensing of the target-voice timbres.
- Deps: AI model manager, AU-023 | Complexity: L | Priority: P3
- Acceptance: Converting a 10 s clip produces same-length audio in the target timbre, and words stay aligned (onsets within 20 ms).

### AU-026 Speech to song / AI singing
- CapCut: The "Speech to song" voice effect turns spoken lines into a sung melody.
- Sources: general knowledge (CapCut voice effects)
- Status: EXTERNAL
- CreatorLand: Not present.
- Approach: Use a local SVC model (e.g. RVC over an auto-tuned pitch contour, or DiffSinger). This is heavy, niche and low priority.
- Deps: AU-025 | Complexity: L | Priority: P3
- Acceptance: The output follows a target melody (the pitch contour matches the notes within 50 cents).

### AU-027 Text to speech
- CapCut: Text > Text to speech offers many neural voices in many languages, with speed and pitch. It reads text clips or captions into an audio track.
- Sources: https://www.capcut.com/tools/ai-voice-generator-pc
- Status: PARTIAL
- CreatorLand: macOS `say` (`main/ai/tts.ts`) in the AI tab, with voice and rate. It reads typed text or selected text/captions. e2e uses a fake `say`. Real voices are untested, the voices are not neural, and there is no pitch control.
- Approach: Add a local neural engine (Kokoro-82M or Piper ONNX, both permissive and offline) as an optional model through the AI model manager. Add a pitch slider. When reading captions, keep each TTS clip aligned with its caption.
- Deps: AI model manager | Complexity: M | Priority: P2
- Acceptance: TTS on 3 selected captions produces 3 audio clips starting at the captions' start times. A neural voice works offline after the model download.

### AU-028 Voice clone / custom voice
- CapCut: "Clone voice" records a short sample, which then becomes a TTS voice.
- Sources: general knowledge (CapCut 2025 TTS)
- Status: EXTERNAL
- CreatorLand: Not present.
- Approach: Use local zero-shot TTS (F5-TTS, XTTS-v2 with a non-commercial license, or OpenVoice v2 with an MIT license) as an optional model. Store voice profiles in Library.
- Deps: AU-027 | Complexity: L | Priority: P3
- Acceptance: A 10 s reference produces speech that a speaker-similarity model scores above a threshold.

### AU-029 Speed change with keep-pitch / pitch shift
- CapCut: Speed > Normal speed with a "Pitch" toggle (keep the original pitch), plus speed curves.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `SpeedSection.tsx` has a "Keep audio pitch" toggle (`preservePitch`) and a pitch field in semitones (±12). WSOLA stretch (`core/audio/timeStretch.ts`). Ramps and curves are supported. Tested in unit and e2e.
- Deps: — | Complexity: S | Priority: P0
- Acceptance: At 2x with keep-pitch on, 440 Hz stays 440 Hz.

### AU-030 Reverse audio
- CapCut: Reversing a clip reverses its audio.
- Sources: general knowledge
- Status: FULL
- CreatorLand: The `reverse` checkbox for audio clips and the video reverse. Tested in e2e.
- Deps: — | Complexity: S | Priority: P2
- Acceptance: In a silence-then-tone file, the tone plays first after reversing.

### AU-031 Equalizer
- CapCut: Not a standard CapCut desktop feature. CapCut offers voice-type presets instead. Pro editors have it.
- Sources: general knowledge
- Status: FULL
- CreatorLand: A 5-band EQ plus presets (`core/audio/eq.ts`, AudioProperties). Tested in e2e.
- Deps: — | Complexity: S | Priority: P2
- Acceptance: A 1 kHz band at -12 dB gives -12 dB in the mix.

### AU-032 Record voiceover
- CapCut: The microphone button in the timeline toolbar records at the playhead onto a new audio track. Options: input device, countdown, and mute other audio while recording.
- Sources: general knowledge, https://www.capcut.com/resource/edit-voice-recording
- Status: FULL
- CreatorLand: `VoiceoverRecorder.tsx` (Audio tab) has mic selection, count-in, play-along, WAV saving and placement on a voice-over track. Tested in e2e with a fake mic. The macOS permission prompt still needs checking on a Mac.
- Deps: — | Complexity: S | Priority: P1
- Acceptance: A 2 s recording lands at the playhead on a voice-over track and has signal.

### AU-033 Recording latency compensation and timeline-toolbar record button
- CapCut: The record button sits in the timeline toolbar. The recording lines up with the picture.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Input latency (tens of ms) is not compensated (CHECKLIST 🟡). The recorder sits only in the Audio tab, not in the timeline toolbar, and has no shortcut.
- Approach: Measure `AudioContext.baseLatency + outputLatency` and the MediaRecorder start offset, then shift the clip start or trim `sourceIn` by that amount. Add a timeline-toolbar mic button and an R shortcut that open the recorder.
- Deps: AU-032 | Complexity: S | Priority: P2
- Acceptance: Recording a click played by the project in a loopback test lands within 1 frame of the original.

### AU-034 Punch-in / record over range, auto-stop
- CapCut: Not in CapCut. Common in pro editors: recording stops at the end of the project or at the out point.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Recording stops only when the user stops it.
- Approach: Add an option to stop at the project end or at the next clip on the voice-over track, and to record over the in/out range (marked from markers).
- Deps: AU-032 | Complexity: S | Priority: P3
- Acceptance: With auto-stop on, recording stops at the project end.

### AU-035 Beat detection (auto beat)
- CapCut: Right-click music > "Beat" / auto beat marks beats on the audio clip, as dots under the clip.
- Sources: [S6]
- Status: FULL
- CreatorLand: `core/audio/beats.ts` (spectral flux, tempo, DP) and `BeatSection.tsx` (detect, BPM). Tested in unit, main and e2e.
- Deps: — | Complexity: S | Priority: P1
- Acceptance: A 100 BPM click track reads about 100 BPM.

### AU-036 Beat marks drawn on the audio clip
- CapCut: Beat points appear as yellow dots along the bottom of the music clip in the timeline.
- Sources: [S6]
- Status: MISSING
- CreatorLand: The CHECKLIST marks it ⬜. Beats show only as ruler markers after "Mark beats".
- Approach: In `ClipView`, draw ticks at `clipBeats(project, clip)` (already mapped through trim, speed and reverse) along the bottom of audible clips, with downbeats taller.
- Deps: AU-035 | Complexity: S | Priority: P2
- Acceptance: After detection, the ticks render at the beat x-positions and follow trim and speed.

### AU-037 Manual beat points (add/remove while playing)
- CapCut: Manual mode: "Add beat" at the playhead (tap while playing), and remove individual points.
- Sources: [S6]
- Status: PARTIAL
- CreatorLand: Generic markers (`addMarker`, M key) can be dropped while playing and are snap points. Per-clip beat points cannot be edited, and removing one detected beat isn't possible except by deleting its marker.
- Approach: Store `clip.beatEdits {added[], removed[]}` (timeline-relative to source) merged by `clipBeats`. Add "Add beat" and "Remove beat" buttons and a shortcut in BeatSection.
- Deps: AU-035, AU-036 | Complexity: S | Priority: P2
- Acceptance: Pressing the add-beat key during playback adds a beat at that time. It snaps clips and survives a save and reload.

### AU-038 Beat detection modes (beats vs melody, sensitivity)
- CapCut: Auto beat has "Beat 1 / Beat 2" (strong beats vs denser rhythm/melody).
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: "Mark beats" and "Mark bars" (downbeats only) exist. There is no sensitivity or density control, and no half/double tempo.
- Approach: Add half, normal and double density (beat subdivision or bars) plus an onset-strength threshold option to `addBeatMarkers` and `cutToBeats`.
- Deps: AU-035 | Complexity: S | Priority: P3
- Acceptance: "Double" yields about 2x the beat count of "Normal".

### AU-039 Snap to beats
- CapCut: Clips snap to beat points when dragged.
- Sources: [S6]
- Status: PARTIAL
- CreatorLand: Beats are in the snap points (unit test). Dragging is not covered by e2e (CHECKLIST 🟡).
- Approach: Add an e2e test that drags a clip near a beat and checks it snaps.
- Deps: AU-035 | Complexity: S | Priority: P2
- Acceptance: A clip dropped within the snap threshold of a beat starts exactly on it.

### AU-040 Cut / sync clips to the beat
- CapCut: "AI beat sync" / "Match cut" cuts or places clips on beats automatically.
- Sources: [S6]
- Status: FULL
- CreatorLand: `cutToBeats` (1/2/4/8 beats per clip) in BeatSection. Tested in unit and e2e.
- Deps: AU-035 | Complexity: S | Priority: P1
- Acceptance: With 2 beats per clip, the clip boundaries land on every second beat.

### AU-041 Audio waveform display on clips
- CapCut: Audio clips and video clips show waveforms, which update with the volume.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `ClipView.tsx` `WaveformCanvas` draws on a 48 dB scale, scaled by the static volume. Waveforms show under video clips too. Cached (`clipVisuals.ts`). CHECKLIST line 171 (⬜ "Display waveforms on clips") is stale: line 91 says ✅.
- Deps: — | Complexity: S | Priority: P0
- Acceptance: The waveform canvas draws for audio and video clips.

### AU-042 Waveform follows the volume envelope (keys, fades, ducking)
- CapCut: The waveform height follows volume changes. Fades show as ramps.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: `WaveformCanvas` multiplies by the static `clip.audio.volume` only. Keyframes, fades, normalization and ducking don't show.
- Approach: In `WaveformCanvas`, per column, multiply the peak by `clipGainAt(segment, t)`, or a lighter evaluation (volume keys × fades × normalizeGain). Optionally show ducking as a shaded overlay.
- Deps: AU-005 | Complexity: S | Priority: P2
- Acceptance: A clip with a 2 s fade-in shows a waveform rising from zero.

### AU-043 Audio track height / waveform zoom
- CapCut: Tracks can be resized (drag the track border, or use the timeline height setting), so the waveform gets taller.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Fixed `TRACK_H` (audio 52 px) in `geometry.ts`.
- Approach: Add a per-track `height` (UI state or project field) with a drag handle on the header bottom edge. Add a "waveform scale" toggle (48 dB vs linear).
- Deps: — | Complexity: M | Priority: P2
- Acceptance: Dragging the track border to 100 px doubles the waveform height and persists across reloads.

### AU-044 Audio scrubbing (hear audio while dragging the playhead)
- CapCut: Dragging the playhead or skimming plays short audio snippets. There is a toggle for audio while skimming.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Ruler scrubbing (`TimelinePanel.tsx`) seeks video only. No audio code in the scrub path.
- Approach: During a scrub, play about 60 ms grains from the PCM cache at the new position through the `AudioEngine` (mixGraph with the same gains), rate-limited. Add a toggle in the timeline toolbar.
- Deps: audioEngine, pcmStore | Complexity: M | Priority: P2
- Acceptance: With the toggle on, scrubbing over a tone produces output in the meters. With it off, there is silence.

### AU-045 CapCut music library (licensed, by mood/genre, trending)
- CapCut: The Audio > Music tab has thousands of licensed tracks by genre and mood, TikTok trending songs, and favorites.
- Sources: general knowledge
- Status: INFEASIBLE
- CreatorLand: Not possible offline without licensing. There are 6 locally synthesized loops (`core/audio/synth.ts`, CHECKLIST 🟡: not listened to).
- Approach: Bundle CC0 or royalty-free packs (e.g. from Pixabay-licensed or self-produced tracks) through the existing sound-pack import format. Grow the synthesized loops and get a listening pass.
- Deps: AU-047 | Complexity: M | Priority: P2
- Acceptance: n/a (licensing). For the local alternative: at least 20 bundled tracks with mood tags that play and add at the playhead.

### AU-046 Sound effects library
- CapCut: Audio > Sound effects: thousands of SFX by category (whoosh, transition, laugh, game, etc.), searchable, with a preview.
- Sources: [S1]
- Status: PARTIAL
- CreatorLand: 12 bundled sounds in 4 categories (`SoundsTab.tsx`, `main/library/sfx.ts`, `resources/sfx`) with search, hover preview, drag and +. Sound packs can be imported. The CapCut catalogue itself is INFEASIBLE. The gap is catalogue size.
- Approach: Add CC0 SFX (e.g. Kenney, freesound CC0 subsets) with `scripts/sfx/add_sounds.py`, aiming at 150+ across transition, UI, cartoon, impact, ambience and nature.
- Deps: — | Complexity: M | Priority: P2
- Acceptance: At least 150 sounds, all decoding and loudness-normalized (`tests/main/sfx.test.ts`).

### AU-047 Import your own music / sound packs
- CapCut: Import local audio files, which appear under the Audio tab's "Your sounds"/"Imported".
- Sources: general knowledge
- Status: FULL
- CreatorLand: Audio files import into the media library (the Audio tab lists them). Sound packs (WAV/MP3/M4A/AIFF/FLAC/OGG) import to Library. Tested in e2e.
- Deps: — | Complexity: S | Priority: P0
- Acceptance: An imported MP3 appears in the Audio tab and can be added to the timeline.

### AU-048 Favorites / recently used sounds and music
- CapCut: A star marks sounds or music as favorites, and there is a "Favorites" tab.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: No favorite or recent code (grep found none) in `SoundsTab.tsx`.
- Approach: Store favorite ids in preferences (main persistence). Add a "Favorites" and a "Recent" chip in `CategoryChips`.
- Deps: AU-046 | Complexity: S | Priority: P3
- Acceptance: A starred sound shows under Favorites after a restart.

### AU-049 Add music by link / TikTok-linked sounds
- CapCut: Paste a TikTok or other link to extract its audio. TikTok account sounds sync in.
- Sources: [S7], https://www.capcut.com/resource/extract-audio-from-youtube
- Status: INFEASIBLE
- CreatorLand: Not present (offline, with legal concerns).
- Deps: — | Complexity: — | Priority: P3
- Acceptance: n/a

### AU-050 Music copyright check
- CapCut: The desktop "Copyright check" scans the timeline for music that may be blocked on TikTok/YouTube.
- Sources: general knowledge
- Status: INFEASIBLE
- CreatorLand: Not present. It needs online fingerprint databases.
- Deps: — | Complexity: — | Priority: P3
- Acceptance: n/a

### AU-051 AI music generation
- CapCut: AI music: generate a royalty-free track from a prompt or mood with a set length.
- Sources: general knowledge (CapCut AI music, 2025)
- Status: EXTERNAL
- CreatorLand: Only the deterministic synth loops (`core/audio/synth.ts`).
- Approach: A local open model exists: MusicGen-small (Meta, CC-BY-NC weights) or Stable Audio Open (with a license check). It is heavy (GBs) and slow on CPU, so offer it as an optional download. A cheaper path is to extend `synth.ts` with mood/tempo/length parameters.
- Deps: AI model manager | Complexity: L | Priority: P3
- Acceptance: "Upbeat, 30 s" produces a 30 s loudness-normalized clip at the playhead.

### AU-052 Fit music to video length (smart trim / loop / remix duration)
- CapCut: The music "Adjust duration"/"AI remix" smartly shortens or extends a track to match the video, cutting on musical boundaries.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Not present. Beat and bar analysis (`media.beats`) exists and could drive it.
- Approach: Add `fitMusicToLength(p, clipId, target)` in `core/beats`. It chooses bar-aligned cut points (detected downbeats with similar spectra), splits and removes the middle sections or repeats loops, and adds short crossfades (needs AU-006 style crossfade) plus a final fade-out. The UI is a "Fit to video" button in BeatSection.
- Deps: AU-035, AU-006 | Complexity: M | Priority: P2
- Acceptance: A 3-minute song fit to 45 s ends within one bar of 45 s, all cuts land on downbeats, and the cuts produce no clicks (no RMS spike).

### AU-053 Remove silences / auto-cut pauses
- CapCut: "Auto cut" / "Remove silences" detects pauses in speech and deletes them (with a gap threshold), rippling the timeline.
- Sources: [S8], https://www.capcut.com/help/how-to-use-auto-cut
- Status: MISSING
- CreatorLand: No silence-removal operation exists. Speech detection exists (`core/audio/speech.ts`, `media.speech`, mapped to the timeline by `clipSpeechSpans`), and so do ripple delete and split ops.
- Approach: Add `removeSilences(p, clipIds, {minGap, padding})` in `core/audio`. It inverts the speech spans in timeline time, splits the clip (with separated or linked audio) at the gap edges, and ripple-deletes the gaps in one undo step. The UI has threshold and padding sliders plus a preview of the gaps shaded on the clip.
- Deps: speech detection, ripple delete | Complexity: M | Priority: P1
- Acceptance: A clip with three 1.5 s pauses (min gap 0.5 s) loses about 4.5 s minus padding, words stay intact, and one undo restores it.

### AU-054 Remove filler words
- CapCut: The Auto cut / captions view finds "um" and "uh" (and repeated words) and deletes them in one click.
- Sources: [S8]
- Status: MISSING
- CreatorLand: Whisper with word timestamps exists for captions (`core/ai/captions.ts`). No filler detection or deletion.
- Approach: Run Whisper word timing, match fillers against a word list (per language), then use the same split and ripple-delete path as AU-053. Show the list for review before deleting.
- Deps: AU-053, AI captions | Complexity: M | Priority: P2
- Acceptance: With a fake recognizer returning "um" at 2.0-2.3 s, removal cuts exactly that span.

### AU-055 Stereo pan / balance and channel selection
- CapCut: CapCut has no pan. Pro editors and creator needs include: picking the left or right mic channel (lav on L), mono downmix, and panning.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: No pan or channel controls (`AudioProps` has none). The mixer has none.
- Approach: Add `audio.pan` (-1..1, keyframable) and `audio.channels: 'stereo'|'left'|'right'|'mono'` to `AudioProps`. In `mixGraph`, add a `StereoPannerNode` plus a ChannelSplitter/Merger per piece, shared by live and offline playback. Add the UI to AudioProperties.
- Deps: mixGraph | Complexity: S | Priority: P2
- Acceptance: "Left only" on an L-tone/R-silence file gives equal L and R in the mix. Pan at -1 silences R.

### AU-056 Audio-only export (MP3/WAV) and audio export settings
- CapCut: Export > Audio (MP3/WAV/AAC/FLAC). Video export has audio bitrate and sample rate options.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `ExportDialog.tsx` offers audio kind MP3 and WAV (16/24-bit, mono or stereo), codec, bitrate, sample rate and an include-audio toggle. Tested in e2e. AAC/M4A and FLAC audio-only are not offered.
- Deps: — | Complexity: S | Priority: P1
- Acceptance: A 44.1 kHz MP3 export probes as 44.1 kHz and has the mix's level.

### AU-057 Master loudness target on export
- CapCut: Not explicit in CapCut. A common need is a whole-mix -14 LUFS target for YouTube or TikTok.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Normalization is per clip only. There is no master loudness option in `shared/export.ts`.
- Approach: Add an export option "Normalize mix to -14/-16 LUFS". Measure the rendered f32le mix with `loudnorm` (main has `audio:analyze`), then apply the gain plus the true-peak limiter before encoding.
- Deps: AU-016 | Complexity: S | Priority: P2
- Acceptance: The exported file measures -14 ±0.5 LUFS integrated with true peak ≤ -1 dBTP.

### AU-058 One-click "Clean up voice"
- CapCut: A combination of Enhance voice, Reduce noise and Normalize (CapCut offers them separately).
- Sources: [S2]
- Status: FULL
- CreatorLand: `core/audio/cleanup.ts` `cleanUpSpeech` (denoise, enhance, -14 LUFS, speech ducking of music). Tested in e2e.
- Deps: AU-014, AU-015, AU-016, AU-021 | Complexity: S | Priority: P1
- Acceptance: One click marks speech, measures loudness and ducks overlapping music.

### AU-059 Multi-track audio playback in sync with video
- CapCut: The basic engine.
- Sources: general knowledge
- Status: FULL
- CreatorLand: The Web Audio clock is the master, with a PCM cache and timestamp-corrected decode (`audioTiming.ts`). Tested in e2e (avsync).
- Deps: — | Complexity: S | Priority: P0
- Acceptance: The frame shown stays within 3 frames of the audio clock.

### AU-060 Sync external audio to video by waveform
- CapCut: CapCut has no dedicated feature. Creators with an external mic use other editors' "synchronize clips".
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Audio cross-correlation sync exists for multicam (`core/audio/sync.ts`, tested to 30 ms), but there is no "sync this audio clip to that video clip" action for a single camera plus mic.
- Approach: Add a context-menu action "Sync audio to video" on 2 selected clips. It computes the offset with `core/audio/sync.ts`, moves the audio clip, and optionally mutes or detaches the camera audio.
- Deps: multicam sync | Complexity: S | Priority: P2
- Acceptance: A WAV recorded 2.5 s before the camera's AAC is aligned within 30 ms.

### AU-061 Audio effects on music (low-pass/"muffled", radio, reverb) with keyframes
- CapCut: The voice effects/filters can be applied to any audio, including music. A common edit is the "muffled music" transition built with a low-pass filter.
- Sources: [S5]
- Status: PARTIAL
- CreatorLand: The voice changer works on any audible clip but bakes the result and has no muffled/low-pass preset. The live EQ (BiquadFilter in mixGraph) has no low-pass type in its UI and no keyframes.
- Approach: Add a live "Filter" audio effect (lowpass/highpass cutoff, keyframable as `audio.filter.cutoff`) in `mixGraph`, evaluated per block for both live and offline playback. Add a reverb (ConvolverNode with a generated IR) with a wet amount.
- Deps: mixGraph, keyframes | Complexity: M | Priority: P2
- Acceptance: A low-pass keyed from 20 kHz down to 400 Hz over 1 s reduces 4 kHz content more than 20 dB at the end, the same in preview and export.
