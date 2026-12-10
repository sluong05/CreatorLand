## AI-powered editing tools

### AI-001 Auto captions (speech to caption track)
- CapCut: Text > Auto captions: pick the spoken language (or auto-detect), choose the source (all clips, selected clip, voice-over track), and optionally filter filler words. The result is an editable caption track with one text clip per phrase.
- Sources: https://capcut.com/desktop/captions-for-video , https://www.capcut.com/tools/desktop-ai-power
- Status: FULL
- CreatorLand: The AI tab runs Whisper tiny/base/small (MIT, 75/140/510 MB, optional download) in a utility-process worker: `src/main/ai/worker.ts`, `src/main/ai/tasks.ts`, `src/core/ai/captions.ts` (`segmentsToCues`, `cuesForClip`, `insertCaptionTrack`), UI in `src/renderer/src/features/ai/AiPanel.tsx`. Cues become subtitle text clips, so SRT export and styling apply. The pipeline is e2e-tested with a stand-in model only. Whisper's real accuracy and the model download are MAC-TEST items.
- Deps: Whisper model download (AI-040) | Complexity: S | Priority: P0
- Acceptance: On a Mac with whisper-base installed, a 60 s talking clip gives a caption track whose cue times are within 0.3 s of the speech. The track exports to SRT.

### AI-002 Animated word-by-word caption styles (karaoke / highlight)
- CapCut: Caption presets highlight the current word, pop or bounce it, or show one word at a time. Hundreds of caption templates; styles apply to the whole caption track.
- Sources: https://capcut.com/desktop/captions-for-video
- Status: PARTIAL
- CreatorLand: 7 styles (highlight, pop, boxed word, karaoke, word by word, bounce, one word) driven by Whisper `_timestamped` word times (`src/core/ai/captions.ts`, `src/renderer/src/features/text/drawText.ts`), and an editable per-word In/Out list. Missing: a larger preset library (fonts + colours + animation bundles), emoji/keyword emphasis, and per-word colour overrides. Real Whisper word timing is not verified yet.
- Approach: Add a preset catalog to `core/text` that bundles the text style, the caption animation id and the highlight colour (data only). Show it as a grid in the Captions section, reusing the live-preview hover from the Effects tab.
- Deps: AI-001, text system | Complexity: M | Priority: P1
- Acceptance: At least 30 caption presets. Hovering previews the style on the selected caption track with no undo step, and clicking applies it to every cue in one undo step.

### AI-003 Caption translation / bilingual captions
- CapCut: Auto captions offers "Bilingual captions": it translates into a second language and stacks both lines. Captions can also be translated into many target languages.
- Sources: https://capcut.com/desktop/captions-for-video
- Status: PARTIAL
- CreatorLand: Whisper's built-in translate-to-English only (`translate` flag in `src/shared/ai.ts` captions job). There is no other target language and no bilingual layout.
- Approach: Add an optional local MT model to `src/main/ai/models.ts`: opus-mt Marian per language pair (CC-BY-4.0, ~75–300 MB each, transformers.js supported) or M2M100-418M (MIT, ~1 GB, many-to-many). NLLB-200-distilled-600M is CC-BY-NC, so avoid it for a commercial build. Translate cue text in the worker, then insert a second subtitle track styled below the first.
- Deps: AI-001, AI-040 | Complexity: M | Priority: P2
- Acceptance: An English caption track translated to Spanish produces a second track with the same cue times. Both tracks show and export.

### AI-004 Auto lyrics (song lyric recognition)
- CapCut: Text > Auto lyrics transcribes sung lyrics from music into timed lyric captions.
- Sources: general knowledge (CapCut desktop Text panel "Auto lyrics")
- Status: EXTERNAL
- CreatorLand: None. Whisper on full mixes is unreliable.
- Approach: Separate the vocals first (AI-012, Demucs, MIT), then run Whisper on the vocal stem and reuse the caption insertion path with a "Lyrics" track name and a lyric style.
- Deps: AI-012, AI-001 | Complexity: M | Priority: P3
- Acceptance: A song with clear vocals yields a lyric track whose lines start within 0.5 s of the sung line.

### AI-005 Remove silences / pauses (auto jump-cut)
- CapCut: "Remove pauses" / smart cut detects silent gaps in talking-head footage and ripple-deletes them, with a threshold and padding. It can be reviewed before applying.
- Sources: https://www.capcut.com/tools/filler-words , https://www.capcut.com/tools/desktop-ai-power
- Status: MISSING
- CreatorLand: The speech/pause detector already exists for speech-driven ducking (`src/core/audio/speech.ts`, `src/main/media/audioTools.ts`). Ripple delete exists in timeline ops. Nothing turns pauses into cuts.
- Approach: Add a core op `removePauses(project, clipId, spans, {minPause, padding})`. It maps source-time pauses through `sourceTimeAt`, splits the clip and ripple-deletes the gaps on the clip's track, plus linked separated audio and followers, in one undo step. UI: AI tab button with threshold sliders and a preview list of the cuts. Optional: Silero VAD (MIT, ~2 MB ONNX) for robustness on noisy audio.
- Deps: TL ripple ops, speech detector | Complexity: M | Priority: P0
- Acceptance: A clip with three 2 s silences becomes 6 s shorter (± padding), with no cut inside speech. One undo restores it.

### AI-006 Remove filler words ("um", "uh", repeated words)
- CapCut: One click finds filler words and repeated words in the transcript, lists them, and removes them from the video.
- Sources: https://www.capcut.com/tools/filler-words
- Status: MISSING
- CreatorLand: Word timestamps exist (Whisper `_timestamped`, `src/main/ai/tasks.ts`), but standard Whisper tends to drop disfluencies from its transcript.
- Approach: Run Whisper with a prompt that keeps fillers ("Umm, let me think like, hmm…") and match words against a filler list plus immediate repeats. Feed the spans into AI-005's cut op. A verbatim model (CrisperWhisper) is CC-BY-NC, so prefer prompting.
- Deps: AI-005, AI-007 | Complexity: M | Priority: P1
- Acceptance: In a test recording with 5 spoken "um"s, at least 4 are found, listed with times, and removed in one undo step without clipping neighbouring words (≥ 60 ms padding).

### AI-007 Transcript-based editing (edit video by editing text)
- CapCut: A transcript panel shows the speech as text. Selecting and deleting words or sentences cuts the matching video; clicking a word seeks.
- Sources: https://www.capcut.com/resource/edit-video-with-text , https://www.capcut.com/resource/ai-video-editor-guide
- Status: MISSING
- CreatorLand: Word times are stored on caption clips (`src/core/ai/captions.ts`). There is no transcript store bound to media source time and no text-to-cut UI.
- Approach: Store the transcript per media asset (source-time words, cached like waveforms). Build a Transcript panel that maps the selection to source ranges and then to timeline ranges through `cuesForClip`'s inverse, and calls the AI-005 cut op. Highlight the word under the playhead.
- Deps: AI-001, AI-005 | Complexity: L | Priority: P1
- Acceptance: Deleting a sentence in the transcript removes exactly that span from the timeline (±1 frame). Undo restores it, and clicking a word seeks to it.

### AI-008 Long video to shorts (auto highlights)
- CapCut: Upload a long video and the AI picks the most engaging segments, then creates several 9:16 shorts with reframe, captions and a virality score.
- Sources: https://capcut.com/desktop/long-video-to-shorts
- Status: EXTERNAL
- CreatorLand: Building blocks exist: captions, auto reframe/follow-cam (`src/core/ai/reframe.ts`, `followCam.ts`) and edit templates. Highlight selection is missing.
- Approach: Transcribe, then score windows (30–60 s) with a local LLM via llama.cpp / node-llama-cpp. Qwen3-4B (Apache-2.0, ~2.5 GB Q4) or Phi-3.5-mini (MIT, ~2.2 GB Q4) work; Qwen2.5-3B is non-commercial. A heuristic fallback can use loudness/motion/beat energy. Create one new project per pick: 9:16 canvas, reframe, caption preset.
- Deps: AI-001, AI-017, PM-001 | Complexity: L | Priority: P2
- Acceptance: A 20 min talk yields 3–5 candidate shorts of 20–60 s, each starting and ending on sentence boundaries, each openable as a 9:16 project.

### AI-009 Auto reframe
- CapCut: Auto reframe to 9:16 / 1:1 / 4:3 / 16:9 with a camera-movement speed option. The subject is tracked and the crop animates.
- Sources: https://www.capcut.com/tools/desktop-ai-power
- Status: PARTIAL
- CreatorLand: `src/core/ai/reframe.ts` (`planReframe`) plus follow-cam (`src/core/ai/followCam.ts`) write editable `visual.transform` keyframes, and preview/export follow them (export keeps the fast-path crop). It uses the MODNet person path if that is installed, otherwise frame-difference motion. Person tracking with the real MODNet model is untested. There is no face/object choice and no per-clip "re-run on trimmed footage" prompt.
- Approach: Verify with MODNet on a Mac. Add a "Motion speed: slow/default/fast" option mapped to the smoothing in `planReframe`, and an optional face detector (MediaPipe BlazeFace, Apache-2.0, <1 MB) for talking heads.
- Deps: AI-040 | Complexity: S | Priority: P1
- Acceptance: A 16:9 talking-head clip reframed to 9:16 keeps the face inside the centre third on ≥ 95 % of sampled frames.

### AI-010 Remove background (auto cutout)
- CapCut: Video > Remove BG > Auto removal for any subject (people and objects), plus chroma key and custom removal.
- Sources: https://www.capcut.com/tools/desktop-ai-power
- Status: PARTIAL
- CreatorLand: People only, via MODNet (Apache-2.0, 26 MB) with person-focused crops for small subjects (`src/main/ai/personMatte.ts`). Output is a VP9-alpha WebM / PNG swapped into the clip. Known misses: dark hair on dark backgrounds, far players. There is no general-object mode.
- Approach: Add an optional general salient-object model: BiRefNet-lite (MIT, ~200 MB fp16 ONNX) or ISNet/u2net (Apache-2.0, ~170 MB). RMBG-1.4/2.0 are non-commercial and RVM is GPL-3.0, so avoid them. Add a "Subject: person / any object" choice in the AI tab that feeds the same cutout task.
- Deps: AI-040 | Complexity: M | Priority: P1
- Acceptance: A product shot (no person) gets a clean alpha with IoU ≥ 0.9 against a hand mask. Video cutouts stay flicker-stabilized.

### AI-011 Custom cutout (click or brush to select an object)
- CapCut: Remove BG > Custom removal: brush over or click the object, and the mask propagates through the video.
- Sources: general knowledge (CapCut desktop Remove BG panel)
- Status: EXTERNAL
- CreatorLand: None. The pen-mask tool exists but is not AI-driven (`src/core/mask`).
- Approach: SAM 2 tiny/small (Apache-2.0, ~150–180 MB ONNX) gives image segmentation from clicks, and its video predictor propagates the mask. Render to the same alpha WebM as AI-010. EfficientTAM (Apache-2.0) is a lighter option.
- Deps: AI-010 | Complexity: L | Priority: P2
- Acceptance: Two positive clicks on a dog in a 5 s clip yield a cutout that follows the dog on every frame (IoU ≥ 0.85 against a reference).

### AI-012 Vocal isolation / remove vocals
- CapCut: Audio > "Vocal isolation" (keep voice / remove voice) separates speech or vocals from music and noise.
- Sources: general knowledge (CapCut desktop audio panel), https://www.capcut.com/tools/desktop-ai-power
- Status: EXTERNAL
- CreatorLand: None. The denoiser is FFT-based (`src/main/media/audioTools.ts`) and does not separate sources.
- Approach: Demucs htdemucs (MIT, ~80 MB, ONNX ports exist) run in the AI worker on the clip span. It writes vocals/accompaniment FLAC as generated media, and the clip swaps to it like the voice changer does (`src/main/ai/voice.ts` flow).
- Deps: AI-040 | Complexity: M | Priority: P2
- Acceptance: On a mix of a voice plus music, "remove vocals" lowers the voice band energy by ≥ 15 dB while the music RMS stays within 3 dB.

### AI-013 Enhance voice (AI speech enhancement)
- CapCut: Audio > Enhance voice cleans and brightens speech toward studio quality, with a strength slider.
- Sources: https://www.capcut.com/tools/desktop-ai-power
- Status: PARTIAL
- CreatorLand: DSP chain voice enhance plus the one-click "Clean up voice" (noise reduction + EQ/compression + -14 LUFS + ducking) in `src/main/media/audioTools.ts` and `src/core/audio/cleanup.ts`. Nobody has listened to it on a real voice, and no neural model is used.
- Approach: Optionally add DeepFilterNet3 (MIT/Apache-2.0, ~8 MB ONNX, real time on CPU) as the "AI" denoise stage before the existing chain, keeping afftdn as fallback.
- Deps: AU denoise | Complexity: M | Priority: P2
- Acceptance: On a noisy speech sample (SNR 5 dB) the output SNR improves by ≥ 10 dB with no onset shift over 5 ms.

### AI-014 Reduce noise (audio)
- CapCut: Audio > Reduce noise toggle.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Local FFT denoiser with latency compensation (`src/main/media/audioTools.ts`, Audio properties).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by existing tests (noise -31 dB at full strength).

### AI-015 Text to speech
- CapCut: Text > Text to speech with dozens of character voices, languages and emotions. It can also read every caption and update when the text changes.
- Sources: https://www.capcut.com/tools/text-to-speech
- Status: PARTIAL
- CreatorLand: macOS `say` voices (`src/main/ai/tts.ts`): at the playhead, or reading selected text/caption clips. It is untested with real voices, sounds robotic compared with CapCut, has no emotion choice, and does not re-generate when the text is edited.
- Approach: Add optional neural TTS: Kokoro-82M (Apache-2.0, ~90 MB q8 / 330 MB fp32, ONNX, many English voices plus some other languages) or Piper (the voices carry their own licenses; the newest Piper runtime is GPL-3.0, the older rhasspy/piper is MIT). Keep `say` as the zero-download default. Add a "linked TTS" flag on the audio clip so editing the text re-generates it.
- Deps: AI-040 | Complexity: M | Priority: P1
- Acceptance: With Kokoro installed, reading 10 caption clips makes 10 audio clips aligned to each caption start. Editing one caption's text and clicking Update re-generates only that clip.

### AI-016 Voice clone / custom voice
- CapCut: "Custom voice": record or upload ~10 s of your voice, then TTS speaks in that voice.
- Sources: https://www.capcut.com/tools/custom-ai-voice , https://www.capcut.com/resource/can-capcut-clone-my-voice-how-to-make-a-custom-voice
- Status: EXTERNAL
- CreatorLand: None.
- Approach: Zero-shot cloning TTS, local: OpenVoice v2 (MIT, ~200 MB plus a base TTS) or Chatterbox (MIT, ~0.5B params, ~1–2 GB). XTTS-v2 (Coqui Public Model License) and F5-TTS weights (CC-BY-NC) are non-commercial. Add a consent checkbox ("this is my voice") and store the speaker embedding in the app data, not in the project.
- Deps: AI-015 | Complexity: L | Priority: P3
- Acceptance: From a 15 s reference, generated speech is rated "same speaker" by a speaker-verification model (cosine ≥ 0.6) and is intelligible (Whisper WER < 10 %).

### AI-017 Voice changer / AI voice characters
- CapCut: Voice changer with effect presets (chipmunk, robot, echo…) and AI "voice characters" that convert your voice into another timbre.
- Sources: general knowledge (CapCut desktop Audio > Voice changer)
- Status: PARTIAL
- CreatorLand: 11 FFmpeg filter presets (`src/main/ai/voice.ts`), applied as generated media, with undo. There is no neural voice conversion.
- Approach: For AI characters, use RVC-style conversion (code MIT; ship only voices whose licenses allow it) or OpenVoice's tone-color converter (MIT). Both are optional downloads in the AI worker.
- Deps: AI-040 | Complexity: L | Priority: P3
- Acceptance: Converting a 10 s line to a "female narrator" voice keeps timing (length within 1 %) and words (WER < 10 %).

### AI-018 Script to video
- CapCut: Enter a topic or script and it generates a video: AI-written script, stock footage, TTS voice-over, captions and music.
- Sources: https://www.capcut.com/tools/desktop-ai-power
- Status: INFEASIBLE
- CreatorLand: None. The checklist marks it out of scope.
- Approach: Fully offline, the stock footage library is not available (licensing). A reduced "script to rough cut" is possible: a local LLM (AI-019) splits the script into scenes, TTS (AI-015) voices them, caption clips are added, and the user's own imported media is placed per scene, optionally matched by CLIP (AI-024).
- Deps: AI-015, AI-019, AI-024 | Complexity: L | Priority: P3
- Acceptance: A 5-paragraph script makes a timeline with 5 voice-over clips, matching captions and a placeholder or best-match clip per paragraph.

### AI-019 AI writer (script / title / caption copy generation)
- CapCut: AI writer produces scripts, hooks, titles and descriptions from a prompt.
- Sources: https://www.capcut.com/tools/desktop-ai-power
- Status: EXTERNAL
- CreatorLand: None.
- Approach: Optional local LLM through node-llama-cpp (MIT) with Qwen3-4B (Apache-2.0, ~2.5 GB Q4_K_M) or Phi-3.5-mini (MIT). Use it in a small "Write" panel that inserts text clips. Reuse the AI job queue and model manager.
- Deps: AI-040 | Complexity: M | Priority: P3
- Acceptance: Offline on an M1, a prompt returns 3 title ideas in under 20 s, and clicking one inserts it as a text clip.

### AI-020 AutoCut (auto-edit clips to music with a style)
- CapCut: AutoCut / "Auto edit": pick clips and a style template, and it cuts them to the beat of a track with transitions and effects.
- Sources: https://www.capcut.com/help/auto-cut-in-capcut
- Status: PARTIAL
- CreatorLand: Beat detection plus "Cut clips to the beat (n beats each)" (`src/core/beats`, `src/renderer/src/features/motion/BeatSection.tsx`), and edit templates with placeholders (`src/core/templates/editTemplates.ts`). There is no one-click style: no automatic transitions/effects on beats, and no best-moment selection inside clips.
- Approach: An "Auto edit" dialog: choose clips, a music clip and a style (a preset list of transition id, effect id and beats per cut). Run the beat cut, apply the transitions at the cuts and add a zoom-pulse effect on downbeats. Optionally choose in-points by motion energy (frame difference, already used by reframe).
- Deps: beat sync, transitions, effects | Complexity: M | Priority: P2
- Acceptance: 6 clips plus a 120 BPM track with the "Energetic" style give cuts on every 2nd beat (±1 frame) with a transition on each cut, in one undo step.

### AI-021 Scene detection / split by scene
- CapCut: Right-click a clip > "Split scene" (scene detection) cuts a long clip at shot changes automatically.
- Sources: general knowledge (CapCut desktop clip context menu)
- Status: MISSING
- CreatorLand: Stabilization notices scene cuts internally (`src/core/stabilize/motion.ts`), but nothing splits clips.
- Approach: Main-process job: FFmpeg `scdet` (or `select='gt(scene,0.3)'`) on the clip span returns cut times, cached per media. The renderer splits the clip at those times (existing split op) in one undo step. No model needed; TransNetV2 (MIT, ~30 MB) is an optional upgrade.
- Deps: media job queue | Complexity: S | Priority: P1
- Acceptance: A file made of 4 concatenated different shots splits into 4 clips at the right frames (±1).

### AI-022 Smart search (find media by content)
- CapCut: Search media by objects, speech, people or environments.
- Sources: https://www.capcut.com/tools/desktop-ai-power
- Status: EXTERNAL
- CreatorLand: Library search is by name only (`src/core/media/library.ts` `queryMedia`).
- Approach: Optional CLIP ViT-B/32 (MIT, ~150 MB quantized) or SigLIP-base (Apache-2.0) image embeddings of sampled frames, plus transcripts from AI-007, indexed in the media cache. The search box matches text embeddings and returns media with time offsets.
- Deps: AI-007, AI-040 | Complexity: M | Priority: P2
- Acceptance: Searching "dog" in a library of 50 clips returns the 3 clips with dogs in the top 5, each opening at the matching moment.

### AI-023 AI video enhancer / upscale
- CapCut: "Enhance quality" / AI upscale sharpens and upscales low-resolution video (to 1080p/4K).
- Sources: https://www.capcut.com/tools/ai-video-enhancer
- Status: EXTERNAL
- CreatorLand: None (only the sharpen adjustment).
- Approach: Real-ESRGAN (BSD-3-Clause; realesr-general-x4v3 ~5 MB, x4plus ~64 MB) through onnxruntime-node in the AI worker. Write a generated, upscaled ProRes/H.264 media file and swap the clip like a cutout. Warn that it is slow on CPU; try the CoreML execution provider on Mac.
- Deps: AI-040 | Complexity: M | Priority: P2
- Acceptance: A 480p clip becomes a 1080p generated file of the same duration and frame count, replacing the clip in one undo step.

### AI-024 Video denoise ("Reduce image noise")
- CapCut: Video > "Reduce image noise" toggle with strength, for grainy low-light footage.
- Sources: general knowledge (CapCut desktop Video panel), https://www.capcut.com/tools/ai-video-enhancer
- Status: MISSING
- CreatorLand: None.
- Approach: No model needed to start: an FFmpeg `hqdn3d` (fast) or `nlmeans` (quality) pre-render to generated media, like the conversion jobs in `src/main/media/jobs.ts`. Optional AI version: FastDVDnet (MIT, ~10 MB). A live shader version (temporal denoise) would need frame history, so pre-render instead.
- Deps: media jobs | Complexity: S | Priority: P2
- Acceptance: On synthetic noise (σ = 10), the result's PSNR against clean improves by ≥ 4 dB. Export uses the denoised media.

### AI-025 Auto adjust / one-click color enhancement
- CapCut: "Auto adjust" and "Color correction" (AI) fix exposure, contrast and white balance in one click, with a strength slider.
- Sources: general knowledge (CapCut desktop Adjust panel "Auto adjust")
- Status: MISSING
- CreatorLand: All the manual sliders exist (`src/renderer/src/features/color`). There is no automatic analysis.
- Approach: Sample frames, compute a histogram and gray-world estimate, set exposure/contrast/temperature/tint in the existing Adjust model, and add a strength value that scales them. No model needed.
- Deps: color adjustments | Complexity: S | Priority: P1
- Acceptance: A clip darkened by 1.5 EV and tinted blue gets mean luma within 10 % and a neutral gray patch within ΔE 5 after Auto adjust.

### AI-026 Color match between clips
- CapCut: "Color match" copies the look of a reference clip or image onto the selected clip.
- Sources: general knowledge (CapCut desktop Adjust > Color match)
- Status: MISSING
- CreatorLand: None.
- Approach: Reinhard-style mean/std transfer in Lab, or fit a 3D LUT from both clips' sampled frames. Store it as a per-clip generated .cube using the existing LUT import path (`core/effects/lut.ts`), with an intensity slider.
- Deps: LUT system | Complexity: M | Priority: P2
- Acceptance: After matching, the average Lab mean of clip B is within ΔE 5 of reference clip A.

### AI-027 Retouch / beauty (face smoothing, teeth, reshape, makeup)
- CapCut: Retouch: smooth skin, even tone, whiten teeth, slim face, enlarge eyes and makeup presets, tracked to faces automatically.
- Sources: https://www.capcut.com/tools/desktop-ai-power
- Status: EXTERNAL
- CreatorLand: None. The checklist calls it out of scope.
- Approach: MediaPipe Face Landmarker (Apache-2.0, ~3.7 MB) run per frame in the AI worker and cached as landmark tracks. Shader passes in the compositor: a skin mask from landmarks plus bilateral smoothing, a teeth whitening mask, and mesh-warp reshape. Keep it keyframable like the other effects.
- Deps: effects pipeline, GPU/CPU parity | Complexity: L | Priority: P2
- Acceptance: Smoothing 50 % reduces high-frequency energy inside the face mask by ≥ 30 % while the background is pixel-identical. GPU and CPU paths agree.

### AI-028 Body effects (AI-driven outline, aura, spotlight, trail)
- CapCut: Body effects that follow the person (outline, glow, clone, afterimage).
- Sources: general knowledge (CapCut Effects > Body effects)
- Status: PARTIAL
- CreatorLand: Player outline, aura, spotlight, background blur and afterimage trail built from MODNet cutouts (`src/core/effects/bodyEffects.ts`). It inherits the MODNet misses (AI-010).
- Approach: Improves automatically with a better matte (AI-010) and SAM 2 (AI-011).
- Deps: AI-010 | Complexity: S | Priority: P2
- Acceptance: With a real MODNet cutout, the outline hugs the subject on ≥ 95 % of frames of a test clip.

### AI-029 AI frame interpolation (smooth slow motion / optical flow)
- CapCut: Speed > "Smooth slow-mo" uses AI frame interpolation for fluid slow motion.
- Sources: general knowledge (CapCut desktop Speed panel)
- Status: PARTIAL
- CreatorLand: Frame blending (not optical flow), in preview and export (`src/renderer/src/features/preview/render/temporalDraw.ts`, `SmoothMotionSection.tsx`). Fast objects ghost.
- Approach: Optional RIFE v4.x (MIT, ~10–25 MB ONNX) pre-render of slowed ranges into generated media. The clip uses it where speed < 1, and the existing blend stays as the no-model fallback.
- Deps: AI-040, speed system | Complexity: L | Priority: P2
- Acceptance: At 0.25× on a moving ball, intermediate frames show one ball at interpolated positions, not two ghosted copies.

### AI-030 Object removal (video inpainting)
- CapCut: Brush over an unwanted object or person and it is erased from the video.
- Sources: https://www.capcut.com/tools/desktop-ai-power ("Auto Cutout" removes unwanted objects)
- Status: EXTERNAL
- CreatorLand: None (only the blur/pixelate region tool).
- Approach: LaMa (Apache-2.0, ~200 MB ONNX) per frame with a SAM 2-propagated mask (AI-011). Temporal flicker is acceptable for small objects. ProPainter is better but non-commercial (S-Lab license).
- Deps: AI-011 | Complexity: L | Priority: P3
- Acceptance: Removing a static logo from a 10 s clip leaves no logo edges, with low flicker (mean frame-to-frame change in the region < 3/255).

### AI-031 Relight (AI lighting)
- CapCut: "Relight" adds virtual light sources onto subjects (direction, colour, intensity).
- Sources: general knowledge (CapCut desktop Video > Relight, 2024+)
- Status: EXTERNAL
- CreatorLand: None.
- Approach: A cheap version without a model: a normal-free 2D light effect masked by the person matte (MODNet) as a new body effect. A full version would need IC-Light (Apache-2.0 but SD1.5-based, ~2 GB, slow).
- Deps: AI-010 | Complexity: M | Priority: P3
- Acceptance: A "key light left" preset brightens the left half of the subject matte by ≥ 20 % and leaves the background untouched.

### AI-032 Deflicker
- CapCut: "Remove flicker" for timelapse and LED-lit footage.
- Sources: general knowledge (CapCut desktop Video panel "Remove flicker")
- Status: MISSING
- CreatorLand: None.
- Approach: FFmpeg `deflicker` pre-render job to generated media (no model).
- Deps: media jobs | Complexity: S | Priority: P3
- Acceptance: A clip with ±10 % frame-luma oscillation shows under ±2 % after processing.

### AI-033 AI image generation (text to image, AI stickers)
- CapCut: AI image / AI stickers generate images or stickers from a prompt inside the editor.
- Sources: https://www.capcut.com/resource/capcut-ai
- Status: EXTERNAL
- CreatorLand: None.
- Approach: Optional heavy model: SD 1.5 (CreativeML OpenRAIL-M, ~2 GB fp16) via Core ML or onnxruntime, or FLUX.1-schnell (Apache-2.0, 12B, ~6–7 GB at 4-bit; heavy for 16 GB Macs). SDXL-Turbo is non-commercial. Output PNG into the library, with sticker background removal via AI-010.
- Deps: AI-040, AI-010 | Complexity: L | Priority: P3
- Acceptance: A prompt makes a 512×512 PNG in under 60 s on an M1 that imports as a sticker.

### AI-034 AI video generation (text/image to video)
- CapCut: AI video generation from a prompt or image (cloud models).
- Sources: https://www.capcut.com/resource/capcut-ai
- Status: INFEASIBLE
- CreatorLand: None.
- Approach: Local options are too heavy for a laptop editor: Wan2.1-T2V-1.3B (Apache-2.0) needs ~8 GB VRAM and minutes per clip, and LTX-Video has its own open-weights license. Revisit later.
- Deps: none | Complexity: L | Priority: P3
- Acceptance: n/a

### AI-035 AI avatars / presenter / lip-sync dubbing (video translator)
- CapCut: AI avatars read a script, and the video translator dubs speech into other languages with lip sync.
- Sources: https://www.capcut.com/tools/desktop-ai-power
- Status: INFEASIBLE
- CreatorLand: None.
- Approach: Licensed avatars are not available offline. Dubbing could chain Whisper, MT (AI-003) and TTS (AI-015). Lip sync: LatentSync (Apache-2.0, multi-GB, GPU-heavy); Wav2Lip is non-commercial. Treat it as a future optional pack.
- Deps: AI-003, AI-015, AI-016 | Complexity: L | Priority: P3
- Acceptance: n/a

### AI-036 AI music / sound effect generation
- CapCut: Generate background music or SFX from a text prompt.
- Sources: general knowledge (CapCut AI music)
- Status: EXTERNAL
- CreatorLand: 6 locally synthesized music loops and a bundled SFX library. No generation.
- Approach: MusicGen-small weights are CC-BY-NC, and Stable Audio Open Small has a Stability community license with revenue limits. Check the licensing before shipping. Otherwise expand the procedural loop generator.
- Deps: AI-040 | Complexity: L | Priority: P3
- Acceptance: A prompt produces a 30 s loudness-normalized WAV added at the playhead.

### AI-037 Keyword highlight / emoji in captions
- CapCut: The auto caption option "Highlight keywords" colours important words and can add emojis.
- Sources: https://capcut.com/desktop/captions-for-video
- Status: MISSING
- CreatorLand: Per-word timing exists, but there are no per-word style overrides.
- Approach: A heuristic first (nouns/numbers via a small stopword list, or user-tapped words), then optional LLM scoring (AI-019). Store a `emphasis` flag per word and render it with the caption style's accent colour in `drawText.ts`.
- Deps: AI-002 | Complexity: M | Priority: P2
- Acceptance: Toggling emphasis on a word changes its colour in preview and export, and the flag survives text edits that keep the word.

### AI-038 Motion tracking (AI tracking of objects)
- CapCut: Tracking: draw a box, track, and attach text or stickers to the subject.
- Sources: general knowledge (CapCut desktop Video > Tracking)
- Status: FULL
- CreatorLand: `src/core/tracking`, `TrackingDialog.tsx`, follow-cam. Tested on real H.264.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by existing tests.

### AI-039 Auto beat detection
- CapCut: Audio > Beats > Auto generate marks beats on music.
- Sources: https://www.capcut.com/tools/desktop-ai-power (Auto Beat)
- Status: FULL
- CreatorLand: `src/core/beats`, beat/bar markers, snapping to beats.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by existing tests.

### AI-040 AI model manager (download, size, license, delete)
- CapCut: Cloud-based, with no model management. For an offline app this is the gate for every AI tool.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: `src/main/ai/models.ts` (Whisper tiny/base/small, MODNet), with download, cancel, delete and size/license shown. The real download from huggingface.co is untested. There is no checksum check, no resume of interrupted downloads, no "import model from file" for air-gapped Macs, and the model catalog is hard-coded to two purposes.
- Approach: Add SHA-256 verification, an import from a local folder, and generalize `purpose` so new models (AI-010/012/013/015/021…) plug in. Show disk use per model.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: A corrupted model file is detected and reported. A model folder picked from disk installs without network.

### AI-041 Auto-generate captions from imported SRT / clean existing captions
- CapCut: Import captions, and "Clear" or "Replace" existing caption tracks when re-running auto captions.
- Sources: https://capcut.com/desktop/captions-for-video
- Status: FULL
- CreatorLand: SRT import/export and caption track replace (`src/core/ai/captions.ts` `insertCaptionTrack`, text subtitle tools).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by existing tests.

## Media importing and organization

### MI-001 Import via file picker (multi-select)
- CapCut: Media > Import, or ⌘I, opens a picker that allows many files.
- Sources: https://www.capcut.com/resource/how-to-use-capcut-on-pc
- Status: FULL
- CreatorLand: `src/main/ipc/register.ts` (`dialogOpenMedia`), `src/renderer/src/features/library/importMedia.ts`, menu ⌘I.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by e2e.

### MI-002 Drag and drop import (library, preview, timeline)
- CapCut: Drag files from Finder into the media panel or straight onto the timeline.
- Sources: https://www.capcut.com/resource/how-to-use-capcut-on-pc
- Status: FULL
- CreatorLand: dropseek e2e covers drops on the library, preview and timeline. A real Finder drag is a MAC-TEST item.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by e2e.

### MI-003 Import a whole folder
- CapCut: Folders can be dropped or chosen during import, and their media is imported (CapCut desktop accepts folder drops).
- Sources: general knowledge
- Status: MISSING
- CreatorLand: The media picker is `openFile` only (`src/main/ipc/register.ts`). `registerPaths` has no directory walk. Packs (stickers/sounds/LUTs) do accept folders (`src/main/library/ipc.ts`).
- Approach: Add `openDirectory` to the media dialog. In main, walk directories (depth limit, `mediaKindForPath` filter, skip hidden files) before `registerPaths`, and optionally recreate the subfolders as media folders (`core/media/library.ts` folder ops).
- Deps: MI-014 | Complexity: S | Priority: P2
- Acceptance: Dropping a folder with 2 subfolders and 10 media files imports all 10 into matching media folders, ignoring non-media files.

### MI-004 Broad format support (AVI, MPG/MPEG-TS, MTS/AVCHD, 3GP, MXF, FLV, WMV; TIFF, SVG, PSD; Opus, WMA, AIFF)
- CapCut: Imports most common camera and web formats (MP4, MOV, AVI, MKV, FLV, MTS, WMV…).
- Sources: https://dev.to/gaokehe/how-to-export-and-share-videos-from-capcut-desktop-version-3ojb , general knowledge
- Status: PARTIAL
- CreatorLand: The extension allowlist `src/shared/mediaFormats.ts` has video mp4/mov/m4v/webm/mkv; image png/jpg/jpeg/webp/heic/heif/gif/bmp; audio mp3/wav/aac/m4a/flac/ogg/aif/aiff. An unplayable codec is converted to H.264 (`src/shared/mediaSupport.ts`). AVI, MPG, TS, MTS/M2TS, 3GP, MXF, FLV, WMV, TIFF, SVG and Opus are rejected at import even though FFmpeg could decode them.
- Approach: Extend `MEDIA_EXTENSIONS`. The existing conversion path (`conversionReason`) already handles non-Chromium codecs (MPEG-2, DV, WMV, etc.). For TIFF, use the FFmpeg-to-PNG conversion as with HEIC.
- Deps: media convert jobs | Complexity: S | Priority: P1
- Acceptance: An .mts AVCHD file and an .avi (MJPEG) import, convert in the background and play. An exported video matches the source frames.

### MI-005 HEIC / HEIF photos
- CapCut: iPhone photos import directly.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Converted to PNG with macOS `sips` during import. Unverified on a Mac (MAC-TEST).
- Approach: Run MAC-TEST. Add an FFmpeg fallback if `sips` fails.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: An iPhone HEIC imports with correct orientation and colour on a Mac.

### MI-006 Animated GIF / animated WebP as moving media
- CapCut: GIFs play as animated clips on the timeline (with trim and loop).
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: `gif` is accepted as `image` kind (`src/shared/mediaFormats.ts`). No path was found that maps GIF frames to timeline time, so it shows as a still image (or browser-driven animation not synced to the timeline/export). Imported sticker packs accept GIFs.
- Approach: Treat animated GIF/WebP as video: at import, detect frame count > 1 with ffprobe and convert to a lossless/alpha WebM (VP9 alpha) through the conversion job, with kind `video`.
- Deps: media convert jobs | Complexity: S | Priority: P2
- Acceptance: A 10-frame GIF plays frame-accurately in preview and the exported MP4 shows the same frame sequence.

### MI-007 Library thumbnails and posters
- CapCut: Grid of thumbnails with duration badges.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `src/renderer/src/features/library/posters.ts`, `src/main/media/derived.ts`, cached.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by tests.

### MI-008 Hover-scrub (skim) on media thumbnails
- CapCut: Moving the mouse across a video card scrubs through it, and you can press space to play it in the player.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: `MediaBrowser.tsx` cards show a static poster only.
- Approach: On pointermove, map x to time and show the nearest tile from the existing timeline thumbnail strip (`media.thumbnails`). No decoding needed.
- Deps: thumbnail strips | Complexity: S | Priority: P2
- Acceptance: Moving across a card shows at least 10 distinct frames left to right. Leaving restores the poster.

### MI-009 Mark a sub-range (In/Out) in the source preview and add only that part
- CapCut: In the media preview/player, set In/Out or drag the trim handles on the media thumbnail, then add the selected range to the timeline.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: `MediaPreviewDialog.tsx` plays the media and shows info, but has no In/Out. `addMediaToTimeline` always adds the whole file.
- Approach: Add I/O keys and range handles to the preview dialog, and pass `{sourceIn, duration}` to `addMediaToTimeline` / drag payload (`addMedia.ts`).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Setting In 2 s / Out 5 s on a 10 s clip and adding it creates a 3 s clip whose first frame is the source frame at 2 s.

### MI-010 Media info / metadata
- CapCut: Hover or info panel shows resolution, fps, duration and size.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Cards plus `MediaPreviewDialog.tsx` show codecs, fps, audio, size and usage.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Covered by e2e.

### MI-011 Search, sort and filter media
- CapCut: Search box, sort by name/date/duration, filter by type.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `src/core/media/library.ts` `queryMedia` (newest/name/duration/size/type; kind/missing filter).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by tests.

### MI-012 "Added" badge for media used on the timeline and a used/unused filter
- CapCut: Cards used in the project show an "Added" check mark, and the media panel can filter to show unused media.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Usage count is shown only inside the preview dialog (`MediaPreviewDialog.tsx`, "Used on timeline").
- Approach: Compute the set of used media ids once per project change (a memo over clips). Draw a badge in `MediaCard` and add `used` / `unused` to `MediaFilter`.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Adding a clip shows the badge immediately. The "Unused" filter lists only media without clips.

### MI-013 Remove all unused media
- CapCut: A cleanup option to delete unused media from the project.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Per-item "Remove from project" only (refused if used).
- Approach: A library menu action using MI-012's set, applied in one undo step.
- Deps: MI-012 | Complexity: S | Priority: P3
- Acceptance: With 5 unused and 3 used items, the action removes 5. Undo restores them.

### MI-014 Media folders / bins
- CapCut: Folders in the media panel.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Create, nest, rename, delete, move by drag or menu, breadcrumbs (`src/core/media/library.ts`, `MediaBrowser.tsx`). Drag-to-folder is not e2e-tested.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Covered by tests.

### MI-015 Multi-select in the media library (batch add / move / delete / proxy)
- CapCut: Shift/⌘-click selects several media, then they can be dragged to the timeline together or deleted.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: `MediaBrowser.tsx` keeps a single `selected: Id | null`. Several dropped files go back to back, but library items cannot be multi-selected.
- Approach: Change the selection to a Set with shift/⌘ semantics. Context menu actions then apply to all selected items (add to timeline in order, move to folder, create proxies, remove).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: ⌘-click 3 clips and choose "Add to timeline": they land back to back in selection order in one undo step.

### MI-016 Add to timeline (+ button / at playhead)
- CapCut: The "+" on a card adds it at the playhead on the main track.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Context menu "Add to timeline at playhead" (`MediaBrowser.tsx`, `addMedia.ts`). Drag to timeline is tested in dropseek e2e.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by e2e.

### MI-017 Relink missing media
- CapCut: Missing media shows a red badge, with Relink / locate.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `src/main/media/relink.ts`, folder search, `relink.ts` in the renderer.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by e2e.

### MI-018 Replace media / replace clip
- CapCut: Right-click a clip > Replace keeps its position and effects.
- Sources: general knowledge
- Status: FULL
- CreatorLand: "Replace file…" in the library and "Replace clip…" on the timeline (`src/core/timeline/replaceMedia.ts`).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by e2e.

### MI-019 Background conversion of unsupported codecs
- CapCut: Transcodes some formats on import silently.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `src/main/media/jobs.ts`, `src/shared/mediaSupport.ts`. Conversions of real ProRes/ALAC files have not been run.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by tests.

### MI-020 Media list view and thumbnail size
- CapCut: Toggle between grid and list view, with a thumbnail size slider.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Grid only, fixed size.
- Approach: A UI-only toggle in `MediaBrowser.tsx`, persisted in `state/ui.ts`. The list view shows name, duration, resolution, fps and size columns, sortable by click.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: Switching to list view shows all metadata columns. The choice persists across restarts.

### MI-021 Favorites / starred media
- CapCut: Star items (stickers, effects, media) to find them under Favorites.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: None.
- Approach: A `favorite?: boolean` on `MediaAsset`, a star toggle on the card and a "Favorites" filter.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: A starred item appears under the Favorites filter after save and reopen.

### MI-022 Copy media into the project folder on import
- CapCut: Option to copy imported media into the draft folder so projects stay self-contained.
- Sources: general knowledge (CapCut desktop Settings > "Copy media to draft")
- Status: PARTIAL
- CreatorLand: Media is referenced in place. "Package project with media" copies everything on demand (`src/main/ipc/project.ts`).
- Approach: A setting "Copy imported media into the project's Media folder" that reuses the package-copy code per file at import time.
- Deps: PM-020 settings | Complexity: S | Priority: P2
- Acceptance: With the setting on, importing from a USB drive leaves the project working after the drive is ejected.

### MI-023 Record screen
- CapCut: Desktop "Record screen" captures the screen/window plus mic/webcam straight into the project.
- Sources: general knowledge (CapCut desktop Media > Record screen)
- Status: MISSING
- CreatorLand: Only microphone voice-over recording exists.
- Approach: Electron `desktopCapturer` plus `getDisplayMedia` → MediaRecorder (VP9/H.264) → a FFmpeg remux into the Recordings folder (same as voice-over), then import. This needs the macOS screen-recording permission string.
- Deps: voice-over recorder | Complexity: M | Priority: P2
- Acceptance: A 10 s screen recording with mic lands in the library with audio in sync (±2 frames).

### MI-024 Record from webcam
- CapCut: Record camera video directly into the project.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: None.
- Approach: `getUserMedia({video, audio})` → MediaRecorder, the same pipeline as MI-023 and voice-over. Add a camera usage string to Info.plist.
- Deps: MI-023 | Complexity: S | Priority: P3
- Acceptance: A webcam take is placed at the playhead on a new track with audio.

### MI-025 Extract audio from a video file into the library
- CapCut: Audio > "Extract audio" imports only the soundtrack of a video file as an audio asset.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Clip-level "Separate audio" exists. There is no library-level extract to a standalone audio asset.
- Approach: A library context action that runs an FFmpeg `-vn` copy/FLAC into `Generated/Audio` and imports it (reuse the voice job plumbing).
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Extracting from an MP4 adds an audio asset of equal duration that plays in sync when aligned.

### MI-026 Cloud space / phone import / sync
- CapCut: CapCut Spaces cloud storage and importing from the phone app or other devices.
- Sources: https://www.capcut.com/resource/how-to-use-capcut-on-pc
- Status: INFEASIBLE
- CreatorLand: Offline by design.
- Deps: none | Complexity: L | Priority: P3
- Acceptance: n/a

### MI-027 Stock library (videos, photos, music, GIFs)
- CapCut: A built-in licensed stock media library.
- Sources: general knowledge
- Status: INFEASIBLE
- CreatorLand: Local bundled SFX/music loops and user packs only (licensing).
- Deps: none | Complexity: L | Priority: P3
- Acceptance: n/a

### MI-028 Solid colour / blank placeholder clips (library "Basics")
- CapCut: The library offers black, white and colour backgrounds plus transparent placeholders.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Shape clips (rectangle) and the canvas background colour can stand in. There is no dedicated full-frame colour matte clip.
- Approach: A "Color" library item that inserts a full-canvas rectangle shape with a fill colour and the default photo duration.
- Deps: shapes | Complexity: S | Priority: P3
- Acceptance: Adding a colour matte makes a clip covering the full canvas at any aspect ratio.

### MI-029 Show in Finder / remove from project
- CapCut: Context menu items.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `MediaBrowser.tsx` context menu, `api.media.reveal`.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: Covered by tests.

### MI-030 Import progress and analysis status
- CapCut: The card shows a loading spinner until thumbnails and waveforms are ready.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `mediaJobs.ts` progress for conversions/proxies, and poster placeholders.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Covered by e2e.

## Exporting, rendering and encoding

### EX-001 Video export MP4 / MOV / WebM
- CapCut: Export dialog: Video checkbox, format MP4 or MOV.
- Sources: https://www.capcut.com/help/export-videos-in-capcut , https://dev.to/gaokehe/how-to-export-and-share-videos-from-capcut-desktop-version-3ojb
- Status: FULL
- CreatorLand: `src/shared/export.ts`, `src/main/export/ffmpegArgs.ts`, `ExportDialog.tsx`.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by e2e.

### EX-002 Codec choice H.264 / HEVC / ProRes / VP9
- CapCut: Codec: H.264, HEVC, AV1.
- Sources: https://www.capcut.com/help/video-quality-change-after-exporting
- Status: FULL
- CreatorLand: h264/hevc/prores (5 profiles)/vp9.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by e2e.

### EX-003 AV1 export
- CapCut: AV1 codec option in export.
- Sources: general knowledge (CapCut desktop export codec list)
- Status: MISSING
- CreatorLand: `VideoCodec` has no 'av1'.
- Approach: Add `av1` for MP4/WebM using `libsvtav1` or `libaom-av1` if the bundled FFmpeg lists it (`src/main/export/encoders.ts` already parses `-encoders`). Hide it otherwise. Apple Silicon M3+ has AV1 decode only, so encoding is software.
- Deps: encoder detection | Complexity: S | Priority: P3
- Acceptance: When the encoder exists, an AV1 MP4 export probes as `av1` with correct fps and plays in the preview.

### EX-004 Resolution presets and custom size
- CapCut: 480p, 720p, 1080p, 2K, 4K (8K on some builds).
- Sources: https://www.capcut.com/help/export-videos-in-capcut
- Status: FULL
- CreatorLand: 480p–4K plus custom with letterbox.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by e2e.

### EX-005 Frame rate (24/25/30/50/60 + exact NTSC)
- CapCut: Frame rate dropdown 24–60 fps.
- Sources: https://www.capcut.com/help/export-videos-in-capcut
- Status: FULL
- CreatorLand: Presets including 23.976/29.97/59.94, custom, and "Match source".
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by e2e.

### EX-006 Bitrate (Lower / Recommended / Higher / Custom)
- CapCut: Bitrate presets or a custom Mbps value.
- Sources: https://www.capcut.com/help/video-quality-change-after-exporting
- Status: FULL
- CreatorLand: Quality presets (CRF / -q:v) or target bitrate, plus encoder speed.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by e2e.

### EX-007 Hardware encoding (VideoToolbox)
- CapCut: Uses hardware encoding when available (setting under Performance).
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: The encoder is picked after a test encode, with software fallback mid-export (`src/main/export/encoders.ts`, `manager.ts`). The GPU export path uses WebCodecs `prefer-hardware` (`gpuEncode.ts`). Not run on a real Mac yet.
- Approach: Run MAC-TEST and log the chosen encoders in job notes (already done). No code needed if it passes.
- Deps: PF-007 | Complexity: S | Priority: P1
- Acceptance: On an M-series Mac a 1080p H.264 export shows `h264_videotoolbox` in the job summary and is faster than libx264.

### EX-008 Color space / HDR export (Rec.709 SDR, Rec.2020 HLG/PQ, 10-bit)
- CapCut: The export dialog's "Color space" offers SDR Rec.709 or HDR Rec.2020 HLG/PQ (10-bit HEVC).
- Sources: general knowledge (CapCut desktop export "Color space")
- Status: ARCH
- CreatorLand: Everything is rendered in 8-bit sRGB canvases and tagged BT.709. HLG input is tone-mapped to SDR. The only 10-bit output is ProRes (yuv422p10le), and it is still SDR.
- Approach: A float16 linear render path already exists for blur/motion (half-float GPU buffers). It would need an HDR working space (canvas `colorSpace: 'rec2100-hlg'` or float textures), HLG/PQ output transforms, 10-bit readback (rgba16f) into FFmpeg (`-pix_fmt yuv420p10le`, `-color_primaries bt2020 -color_trc arib-std-b67`), and HDR-aware effects. The direct fast path could copy HLG footage without tone mapping when there are no overlays.
- Deps: compositor, PF-019 | Complexity: L | Priority: P2
- Acceptance: An iPhone HLG clip exported as HDR HEVC probes as bt2020/arib-std-b67 10-bit and keeps highlights above SDR white.

### EX-009 Smart HDR (SDR to HDR conversion on export)
- CapCut: The "Smart HDR" toggle boosts SDR footage into an HDR output.
- Sources: general knowledge
- Status: ARCH
- CreatorLand: None.
- Approach: After EX-008, add an inverse tone map (BT.2446 method A) pass.
- Deps: EX-008 | Complexity: M | Priority: P3
- Acceptance: SDR input exported with Smart HDR is tagged HLG and its peak luminance exceeds 203 nits in a probe tool.

### EX-010 Audio-only export (MP3, WAV, AAC/M4A, FLAC)
- CapCut: "Audio" checkbox in export with format MP3 / WAV / AAC / FLAC.
- Sources: https://dev.to/gaokehe/how-to-export-and-share-videos-from-capcut-desktop-version-3ojb , general knowledge
- Status: PARTIAL
- CreatorLand: MP3 and WAV 16/24-bit, mono/stereo (`src/shared/export.ts`). No AAC/M4A or FLAC.
- Approach: Add `m4a` (aac) and `flac` formats to `EXPORT_FORMATS`, `AUDIO_CODECS_FOR` and `ffmpegArgs.ts`.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: An M4A export probes as AAC at the chosen bitrate. A FLAC export is bit-identical to the WAV export after decode.

### EX-011 Export video and audio files together in one go
- CapCut: Tick both Video and Audio in the dialog to get an MP4 plus a separate MP3/WAV from one export.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Possible only as two separate queued jobs.
- Approach: An "Also export audio as…" option that queues a second job with the same range. The audio mix is computed once if cached.
- Deps: EX-010 | Complexity: S | Priority: P3
- Acceptance: One click yields both files with equal duration.

### EX-012 GIF export
- CapCut: Export > "Export GIF" with a resolution choice (240p/320p/480p).
- Sources: general knowledge (CapCut desktop export dialog)
- Status: MISSING
- CreatorLand: No GIF format.
- Approach: A `gif` format: run the frame renderer, then FFmpeg `split[a][b];[a]palettegen[p];[b][p]paletteuse=dither=sierra2_4a` with fps/scale options (default 15 fps, 480 px wide) and no audio.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: A 3 s range exports a looping GIF at the chosen fps and width with the right number of frames.

### EX-013 Export captions file (SRT / TXT) from the export dialog
- CapCut: The "Captions" checkbox in export writes SRT or TXT next to the video.
- Sources: general knowledge (CapCut desktop export dialog)
- Status: PARTIAL
- CreatorLand: SRT export exists from the subtitle tools. It is not offered in the export dialog, and there is no TXT (plain transcript).
- Approach: An export-dialog checkbox that calls the existing SRT serializer for the caption track(s) inside the range (times rebased to range start), and a TXT variant that joins cue text.
- Deps: text SRT | Complexity: S | Priority: P2
- Acceptance: Exporting 10–20 s with captions writes `name.srt` whose first cue starts at time 0 + offset within the range.

### EX-014 Still frame export (current frame PNG/JPG)
- CapCut: Export still frame / snapshot from the player.
- Sources: general knowledge
- Status: FULL
- CreatorLand: PNG/JPG "Current frame (playhead)" plus image sequence.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by e2e.

### EX-015 Quick snapshot button in the player
- CapCut: A camera icon in the player saves the current frame without opening export.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Only through the export dialog.
- Approach: A player button that calls the export render API at the playhead and opens a save dialog. Optionally "Copy frame" to the clipboard (`clipboard.writeImage`).
- Deps: EX-014 | Complexity: S | Priority: P3
- Acceptance: Clicking saves a PNG bit-identical to the PNG export of that frame.

### EX-016 Range export: selection and In/Out marks
- CapCut: Export only selected clips or a marked range.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Whole / selection / playhead frame / custom seconds (`ExportDialog.tsx`). "Selection" is untested. There are no timeline In/Out marks (I/O keys) to define the range, and the custom range is typed in seconds rather than timecode.
- Approach: Add I/O work-area marks to the timeline (a model field `project.workArea`) shown on the ruler. The export dialog defaults to it, and the custom fields become timecode inputs.
- Deps: timeline ruler | Complexity: S | Priority: P1
- Acceptance: Pressing I at 2 s and O at 5 s and exporting gives exactly 3 s (frame-exact).

### EX-017 Export queue, progress, ETA, cancel, history
- CapCut: Progress bar plus cancel. CapCut has no real queue.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `src/main/export/manager.ts`, `history.ts`, `eta.ts`.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by e2e.

### EX-018 Keep editing during export
- CapCut: Export runs while you continue editing (newer builds), or blocks with a progress modal.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Snapshot plus a hidden worker window by design. No test edits during an export.
- Approach: Add an e2e that edits the project mid-export and asserts the output matches the snapshot.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Changing a title mid-export does not change the exported frames.

### EX-019 Export presets (saved, platform presets)
- CapCut: Save custom export settings as presets, with platform-oriented defaults (TikTok/YouTube/Instagram).
- Sources: https://dev.to/gaokehe/how-to-export-and-share-videos-from-capcut-desktop-version-3ojb
- Status: PARTIAL
- CreatorLand: The dialog remembers the last non-size settings (`ExportDialog.tsx`, localStorage). There are no named presets and no platform presets.
- Approach: A preset dropdown with built-ins (YouTube 1080p/4K, Shorts/Reels/TikTok 1080×1920 H.264 ~16 Mbps, ProRes master, Audio podcast) plus "Save current as preset…", stored in app state.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Choosing "TikTok" sets 1080×1920 / 30 fps / H.264 / AAC. A saved preset reappears after restart.

### EX-020 File size estimate
- CapCut: Shows an estimated file size in the export dialog.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Estimate shown only in bitrate mode (`estMb` in `ExportDialog.tsx`).
- Approach: For quality mode, estimate from a per-preset bits-per-pixel table times resolution, fps and duration, labelled "≈".
- Deps: none | Complexity: S | Priority: P3
- Acceptance: The estimate in quality mode is within 2× of the actual size on test exports.

### EX-021 Transparent (alpha) video / image export
- CapCut: Not core in CapCut (PNG stills only), but common for overlays. ProRes 4444 with alpha is expected by pros.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: The ProRes 4444 profile exists but uses `yuv444p10le` (no alpha) (`src/main/export/ffmpegArgs.ts`). PNG frames are written as `rgb24`. Frames are rendered over the canvas background.
- Approach: A "Transparent background" option: skip the background fill in the export renderer, pipe RGBA, and use `yuva444p10le` for ProRes 4444, `yuva420p` VP9 WebM, and `rgba` PNG. The fast path is disabled for it.
- Deps: compositor background option | Complexity: M | Priority: P2
- Acceptance: Exporting a title over an empty background as ProRes 4444 gives alpha 0 outside the text when probed and decoded.

### EX-022 Cover / thumbnail selection embedded in the file
- CapCut: "Cover" (edit cover): pick a frame or image, add text, and it is used as the video thumbnail and exported.
- Sources: general knowledge (CapCut desktop Cover button on the timeline)
- Status: MISSING
- CreatorLand: The project card cover is the first visual clip only. Exports carry no cover.
- Approach: A project `cover` (time or image path, plus an optional text overlay rendered by the compositor). Export attaches it in MP4/MOV with `-disposition:v:1 attached_pic` and can also write `name-cover.jpg`. The dashboard uses it.
- Deps: PM-002 | Complexity: M | Priority: P2
- Acceptance: The exported MP4 shows the chosen cover in Finder's Quick Look. The dashboard card shows the same image.

### EX-023 Completion notification / dock progress
- CapCut: Notifies when export completes and shows a progress indicator.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: The in-app export chip only. No `Notification`, `app.dock.setBadge` or `setProgressBar` calls found in `src/main`.
- Approach: In `ExportManager`, call `win.setProgressBar(progress)` while running and send a macOS `Notification` on done/failed (click reveals in Finder). Dock bounce if the app is unfocused.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: With the app in the background, a finished export posts a system notification. The dock icon shows progress while rendering.

### EX-024 Pre-export check for missing media / offline files
- CapCut: Warns when media is missing before exporting.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: No missing-media check in `ExportDialog.tsx`. Missing media renders silent/black.
- Approach: Before start, check `project.media` for `missing` assets used in the range, then warn with "Relink…" / "Export anyway".
- Deps: MI-017 | Complexity: S | Priority: P1
- Acceptance: Exporting with a missing clip in range shows the warning listing that file.

### EX-025 Chapters from markers / metadata
- CapCut: Not in CapCut, but useful for YouTube (chapters list in the description).
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Markers exist on the timeline. No chapter export.
- Approach: Write markers as MP4 chapters (FFmpeg ffmetadata `[CHAPTER]`) and copy a "0:00 Title" list to the clipboard. Also set the title metadata to the project name.
- Deps: markers | Complexity: S | Priority: P3
- Acceptance: The exported MP4 shows chapters in QuickTime. The copied text lists the markers with timestamps.

### EX-026 Share / upload to TikTok, YouTube, etc.
- CapCut: Export dialog "Share to" platforms with direct upload, plus "Check copyright".
- Sources: https://dev.to/gaokehe/how-to-export-and-share-videos-from-capcut-desktop-version-3ojb
- Status: INFEASIBLE
- CreatorLand: Offline by design (no network code, CSP). The macOS Share sheet would be an offline-compatible option.
- Approach: Optional: a "Share…" button using the macOS share sheet (`shell` / a native module) that only hands the file to the OS.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: n/a

### EX-027 Copyright check
- CapCut: Scans music against a licensed catalog before posting.
- Sources: general knowledge
- Status: INFEASIBLE
- CreatorLand: n/a (offline, no catalog).
- Deps: none | Complexity: L | Priority: P3
- Acceptance: n/a

### EX-028 No watermark / no ending clip
- CapCut: The free tier adds an ending clip / watermark on some templates.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Nothing is added. PNG export is bit-identical to the render.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by e2e.

### EX-029 Export render speed (smart render / fast path / GPU encode)
- CapCut: Fast hardware-accelerated export.
- Sources: https://www.capcut.com/help/video-quality-change-after-exporting
- Status: PARTIAL
- CreatorLand: The FFmpeg direct path with spliced rendered windows (`src/core/export/directPlan.ts`, `src/main/export/direct.ts`), the GPU WebCodecs path (`gpuEncode.ts`), and a sequential decode frame renderer. Neither is measured on the target Mac yet.
- Approach: Benchmark on the Mac (MAC-TEST). Consider removing the remaining fallbacks (speed changes on the fast path through FFmpeg `setpts` for constant speeds).
- Deps: PF-007 | Complexity: M | Priority: P1
- Acceptance: A 1080p60 1-minute cuts-plus-titles timeline exports faster than real time on an M1.

### EX-030 Export safety (never overwrite originals, user-chosen paths)
- CapCut: n/a (implicit).
- Sources: general knowledge
- Status: FULL
- CreatorLand: `src/main/export/manager.ts` path checks. Partial files are deleted on cancel.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by e2e.

### EX-031 Export single clips / batch export of multiple ranges
- CapCut: Not standard in CapCut, but often requested: export each selected clip or each marker range as a separate file.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: The queue supports many jobs, but the dialog makes one range per job.
- Approach: "Export each selected clip separately" queues one job per clip with name suffixes.
- Deps: EX-016 | Complexity: S | Priority: P3
- Acceptance: 3 selected clips give 3 files, each with the right duration.

## Project management and autosaving

### PM-001 New project with aspect presets
- CapCut: "Create project". The ratio is set in the player (16:9, 9:16, 1:1, 4:3, 3:4, 2.35:1, 2:1, 1.85:1, 4:5, custom).
- Sources: https://www.capcut.com/resource/how-to-use-capcut-on-pc
- Status: FULL
- CreatorLand: `HomeScreen.tsx` presets (Landscape/Portrait/Square/Classic/Cinema).
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by e2e.

### PM-002 Project dashboard (covers, search, recent)
- CapCut: The home screen lists drafts with cover, duration, size and modified date, plus search.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `HomeScreen.tsx` with grid, covers, search and a templates tab.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by e2e.

### PM-003 Dashboard sort, list view and details (duration, size, modified)
- CapCut: Drafts show duration and size, and can be sorted or switched to a list view.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: The grid has no sort control or list view. Card details are minimal.
- Approach: Add sort (modified/name/created) and grid/list toggles. Project file summaries (`src/main/persistence/projectFiles.ts`) can carry duration and media size.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: Sorting by name orders the cards alphabetically. List view shows duration and modified date.

### PM-004 Batch manage drafts (multi-select delete/duplicate)
- CapCut: "Manage" mode to select several drafts and delete them.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Per-card menu only.
- Approach: Multi-select cards and a "Move to Trash" action that reuses the existing IPC per item.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: Selecting 3 projects and trashing them removes all three (recoverable from Trash).

### PM-005 Save / Save As / open
- CapCut: Drafts save automatically. There is no Save As, but "Export draft" exists.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Atomic write plus .bak (`src/main/persistence/projectFiles.ts`). The Save As dialog is not e2e-tested.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by tests.

### PM-006 Auto-save (on by default, toggle)
- CapCut: Continuous auto-save of drafts.
- Sources: general knowledge
- Status: FULL
- CreatorLand: 30 s plus on leave/close (`src/renderer/src/state/session.ts` `AUTOSAVE_FILE_MS`), and a toggle on the dashboard.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by e2e.

### PM-007 Auto-save interval setting
- CapCut: No interval setting (always on). Pro editors offer one.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: The interval is fixed at 30 s.
- Approach: A preferences field (PM-020) feeding `AUTOSAVE_FILE_MS`.
- Deps: PM-020 | Complexity: S | Priority: P3
- Acceptance: Setting 10 s makes the file save within 10 s of an edit.

### PM-008 Crash recovery
- CapCut: Reopens the last draft state after a crash.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `src/main/persistence/autosave.ts` snapshots plus the dashboard Recover banner.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by e2e (SIGKILL test).

### PM-009 Version history / restore earlier versions
- CapCut: Cloud drafts keep previous versions. Desktop drafts can be duplicated.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: A single `.bak` of the previous save only.
- Approach: Keep rolling snapshots (`<project>.cland.history/<timestamp>.json`, e.g. every 10 min of editing, keep 20, gzip). A "Versions…" dialog previews the timeline summary and restores (as a copy or in place, undoable).
- Deps: PM-005 | Complexity: M | Priority: P2
- Acceptance: After 3 sessions, three versions are listed. Restoring one brings back its clips exactly.

### PM-010 Rename / duplicate / move to Trash
- CapCut: Draft context menu: rename, duplicate, delete.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `HomeScreen.tsx`, `src/main/ipc/project.ts` (Trash, never a hard delete).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by e2e.

### PM-011 Project templates and edit templates
- CapCut: Templates (online) plus "Save as template" on some builds.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Save as template, new from template, placeholder edit templates (`src/core/templates/editTemplates.ts`).
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Covered by e2e.

### PM-012 Package project with media (move to another Mac)
- CapCut: "Export draft" / import draft with media.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Package with media (dedupe, missing skipped).
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Covered by e2e.

### PM-013 Undo/redo
- CapCut: ⌘Z/⇧⌘Z with deep history.
- Sources: general knowledge
- Status: FULL
- CreatorLand: zustand/immer store, 300 steps, one step per gesture.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by tests.

### PM-014 Undo history panel
- CapCut: None. A history list is a common QoL feature in pro editors.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Undo labels exist (each `apply` has a label). There is no list UI.
- Approach: A popover from the undo button listing past/future labels. Clicking jumps N steps.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: Clicking the 5th entry undoes 5 steps. Redo works after that.

### PM-015 Dirty indicator and unsaved-changes prompt
- CapCut: Not needed (auto-save).
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: The dirty dot plus `setDocumentEdited`, and `UnsavedDialog.tsx` when auto-save is off. Neither is e2e-tested.
- Approach: Add e2e coverage: auto-save off, edit, close, and the prompt appears.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: With auto-save off, closing an edited project shows Save / Don't Save / Cancel, and each behaves correctly.

### PM-016 Project resolution: custom size and more aspect presets
- CapCut: Ratio menu includes 16:9, 4:3, 2.35:1, 2:1, 1.85:1, 9:16, 3:4, 5.8-inch, 1:1, 4:5 and Custom (any W×H). Project settings set the resolution.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: 5 aspect presets. The Project panel shows resolution read-only (`PropertiesPanel.tsx` `ProjectProperties`). The checklist lists custom resolution as ⬜.
- Approach: Make resolution editable (W/H fields plus a preset list including 4:5, 3:4, 2.35:1, 2:1, 1.85:1). Normalized coordinates already make layouts survive aspect changes (`ARCHITECTURE.md` §3).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Setting 1080×1350 (4:5) updates preview and export defaults, and existing layers stay in place relative to the canvas.

### PM-017 Project frame rate
- CapCut: Project settings frame rate.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Frame rate select plus "Use N fps (footage)".
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by tests.

### PM-018 Open recent (File menu) and open from Finder
- CapCut: The home screen lists recent drafts. Mac apps also have File > Open Recent.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: `.cland` files open from Finder/argv (Finder double-click needs MAC-TEST). `RecentList` exists in `src/main/persistence/autosave.ts`, but `src/main/menu.ts` has no Open Recent submenu.
- Approach: Build the menu's Open Recent submenu from `RecentList` and call `app.addRecentDocument` for the Dock menu.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: After opening two projects, File > Open Recent lists both and opens each.

### PM-019 Default project location setting
- CapCut: Settings > Draft location.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Fixed `~/Movies/CreatorLand` (`src/main/services/appPaths.ts`). Only an env var overrides it.
- Approach: A preference (PM-020) stored in the app state dir. `projectsDir()` reads it. Validate that it is writable.
- Deps: PM-020 | Complexity: S | Priority: P2
- Acceptance: Changing the location to an external drive makes new projects save there and the dashboard list them.

### PM-020 Preferences / settings window (general, editing defaults)
- CapCut: Settings tabs: General (draft location, import options), Edit (default photo duration, transition duration, frame rate, "free layer"), Performance (proxy, hardware acceleration, cache), plus shortcuts.
- Sources: https://capcutguide.com/capcut-proxy-editing/ , general knowledge
- Status: PARTIAL
- CreatorLand: Only the shortcuts editor exists (`src/renderer/src/features/settings/ShortcutsDialog.tsx`). The checklist notes the toolbar Settings button "still shows a phase notice". The autosave toggle lives on the dashboard.
- Approach: A Settings window with tabs General / Editing / Performance / Shortcuts. Fields: projects folder, auto-save and interval, copy media on import, default photo/text duration, default transition length, auto-proxy rules, cache location/size/clear, hardware encode default. Persist in main state JSON.
- Deps: none | Complexity: M | Priority: P1
- Acceptance: Each setting persists across restarts and changes the behaviour it names (e.g. a 3 s default photo duration makes a dropped photo 3 s).

### PM-021 Cloud drafts / collaboration / team spaces
- CapCut: Cloud space, team collaboration and comments.
- Sources: https://www.capcut.com/resource/how-to-use-capcut-on-pc
- Status: INFEASIBLE
- CreatorLand: Offline app. The user can store `.cland` plus media in their own synced folder.
- Deps: none | Complexity: L | Priority: P3
- Acceptance: n/a

### PM-022 Schema versioning and migration
- CapCut: n/a.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `src/core/model/migrations.ts`, `validate.ts`.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by tests.

### PM-023 Multiple projects open at once
- CapCut: One draft at a time.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: One project per window.
- Approach: Multi-window support would need main-process state per window (the export and AI queues are already global). Low value.
- Deps: none | Complexity: L | Priority: P3
- Acceptance: Two windows edit two projects independently and both save.

## Performance and optimization

### PF-001 Proxy generation and toggle
- CapCut: Settings > Performance > Proxy. Creates lower-resolution working copies, with "Save proxies to". Export uses the originals.
- Sources: https://capcutguide.com/capcut-proxy-editing/
- Status: FULL
- CreatorLand: ≤540p H.264 proxy job with progress/cancel (`src/main/media/jobs.ts`), library toggle (`MediaBrowser.tsx`, `state/ui.ts useProxies`) read by `previewSourcePath` (`src/core/model/mediaPaths.ts`), originals in export (`exportSourcePath`). Preview use of proxies is not e2e-tested.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by tests. Add an e2e asserting the preview `<video>` src is the proxy when toggled.

### PF-002 Automatic proxies for heavy media
- CapCut: With proxy on, proxies are created automatically for imported 4K/high-bitrate media.
- Sources: https://capcutguide.com/capcut-proxy-editing/
- Status: MISSING
- CreatorLand: Proxies are created per item by hand from the context menu.
- Approach: After probe, if width > 1920 or the codec is HEVC 10-bit/ProRes, queue a proxy job (setting in PM-020: Off / >1080p / always). Batch "Create proxies for all" in the library menu.
- Deps: PM-020, MI-015 | Complexity: S | Priority: P1
- Acceptance: Importing a 4K file with auto-proxy on starts a proxy job automatically, and the preview switches to it when done.

### PF-003 Proxy resolution and location options
- CapCut: Proxy storage location setting. Some builds allow a proxy resolution choice.
- Sources: https://capcutguide.com/capcut-proxy-editing/
- Status: MISSING
- CreatorLand: Fixed ≤540p in the cache dir.
- Approach: Settings for 540p/720p/1080p (and ProRes Proxy for smooth scrubbing) and a folder. The job args in `src/main/media/jobs.ts` take them.
- Deps: PM-020 | Complexity: S | Priority: P3
- Acceptance: Choosing 720p makes new proxies 1280 px wide.

### PF-004 Preview quality (Full / 1/2 / 1/4)
- CapCut: Player menu > preview quality ("Performance first" / "Quality first").
- Sources: https://capcutguide.com/capcut-proxy-editing/ , https://www.capcut.com/create/4k-video-editing-low-spec-computer
- Status: PARTIAL
- CreatorLand: `src/renderer/src/features/preview/previewSettings.ts` (quality 1/0.5/0.25, persisted), used in `PreviewPanel.tsx` renderScale. Untested.
- Approach: Add e2e: set 1/4 and assert the canvas backing size drops to 25 %.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: At 1/4 the canvas backing store is a quarter of full width, and export is unaffected.

### PF-005 Adaptive preview (auto-lower quality when frames drop)
- CapCut: "Smooth" preview mode keeps playback real time by lowering quality.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Fixed quality. The A/V clock is master, so frames are skipped rather than slowed.
- Approach: Measure render time per frame in the playback loop. If it exceeds the frame budget for N frames, step quality down (and back up when paused). Show a small indicator.
- Deps: PF-004 | Complexity: S | Priority: P2
- Acceptance: With heavy effects on a 4K clip, the auto mode drops to 1/2 and the dropped-frame rate falls below 5 %.

### PF-006 Render preview / render cache for heavy segments
- CapCut: Heavy sections (effects, AI) are pre-rendered in the background so playback is smooth. Settings has a render cache location.
- Sources: https://capcutguide.com/capcut-proxy-editing/ , general knowledge
- Status: ARCH
- CreatorLand: Nothing found (no render cache, prerender or frame cache in `src`). Every preview frame is composited live.
- Approach: Reuse the export frame renderer to render timeline ranges marked "heavy" (stacked effects, motion blur, smooth slow-mo) into cached intermediate files (ProRes LT or FFV1 at preview resolution), keyed by a hash of the resolved layers for those frames. Playback swaps in the cached file when the hash matches. Invalidate on edit. Mark rendered ranges green on the ruler.
- Deps: export renderer, resolver hashing | Complexity: L | Priority: P2
- Acceptance: A 10 s section with motion blur that drops frames live plays at full fps after "Render preview". Editing a clip in it turns the range red again.

### PF-007 Hardware video decoding
- CapCut: Settings > Performance > Hardware-accelerated decoding toggle.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Chromium `<video>` pool (`videoPool.ts`) and WebCodecs `VideoDecoder` (`sequentialVideo.ts`) use VideoToolbox on macOS by default. Not verified on a Mac, and there is no user toggle (for buggy GPUs).
- Approach: MAC-TEST. Add a Performance setting that sets `hardwareAcceleration: 'prefer-software'` in the WebCodecs config and the `--disable-accelerated-video-decode` switch on the next launch.
- Deps: PM-020 | Complexity: S | Priority: P2
- Acceptance: Toggling software decode changes `VideoDecoder` config. Playback still works.

### PF-008 Hardware encoding toggle
- CapCut: Settings > Performance > Hardware-accelerated encoding.
- Sources: general knowledge
- Status: FULL
- CreatorLand: The "Hardware encoding" checkbox in the export dialog, with automatic fallback.
- Deps: EX-007 | Complexity: S | Priority: P2
- Acceptance: Covered by tests.

### PF-009 Cache management (size, location, clear)
- CapCut: Settings shows cache size with a "Clear cache" button and cache location.
- Sources: https://capcutguide.com/capcut-proxy-editing/ , https://www.capcut.com/create/4k-video-editing-low-spec-computer
- Status: MISSING
- CreatorLand: Caches (thumbnails, waveforms, PCM, proxies, conversions, export temp, HLG probes) live under `cacheDir()` (`src/main/services/appPaths.ts`). There is no UI to see their size or clear them, and no size limit or LRU eviction.
- Approach: A Settings > Storage section with per-category sizes (`dirSize` like `models.ts`). "Clear" deletes regenerable caches not used by open projects (never models or generated media in use). Optional LRU cap.
- Deps: PM-020 | Complexity: S | Priority: P2
- Acceptance: The storage panel shows sizes. Clearing thumbnails frees space, and the thumbnails are regenerated on next view.

### PF-010 Thumbnail / waveform / PCM caches
- CapCut: Internal caches.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `src/main/media/cache.ts`, `audioPcm.ts`, keyed by file version.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by tests.

### PF-011 Long timeline virtualization
- CapCut: Handles long projects.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Only clips near the viewport are in the DOM. 3,072 clips over 2 h was tested.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by e2e.

### PF-012 Large-file streaming (Range)
- CapCut: n/a (native).
- Sources: general knowledge
- Status: FULL
- CreatorLand: `src/main/media/protocol.ts`, `rangeParse.ts`.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by e2e.

### PF-013 GPU compositor (WebGL2) with CPU fallback
- CapCut: GPU rendering.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: `src/renderer/src/features/preview/render/compositor.ts`, `layerProcessor.ts`, `cpuProcessor.ts`. Parity is tested on SwiftShader only, not on an Apple GPU (Metal via ANGLE).
- Approach: Run MAC-TEST on real Apple GPUs and add a startup self-test that compares GPU and CPU on a fixture and logs it.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: GPU and CPU render the effect fixtures within mean 0.5/255 on an M-series Mac.

### PF-014 Background workers for heavy analysis
- CapCut: Background processing.
- Sources: general knowledge
- Status: FULL
- CreatorLand: The AI utility process (`src/main/ai/worker.ts`), the media job queue and the export worker window. The checklist row "Workers, virtualization ⬜ Phase 8" is stale for these parts.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Covered by tests.

### PF-015 Undo memory bound (structural sharing)
- CapCut: n/a.
- Sources: general knowledge
- Status: FULL
- CreatorLand: The store bounds history at 300 steps.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Covered by tests.

### PF-016 Playback performance indicator (dropped frames / fps)
- CapCut: None visible. Pro editors show dropped frames.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: None.
- Approach: A small optional overlay in `PreviewPanel.tsx` showing render fps and dropped frames, fed from the playback loop timings (also used by PF-005).
- Deps: PF-005 | Complexity: S | Priority: P3
- Acceptance: The overlay shows ≥ 29 fps on a simple 30 fps timeline and reports drops when the preview is overloaded.

### PF-017 Optimized media for multicam / smooth scrubbing (intra-frame proxies)
- CapCut: Proxies help multi-layer playback.
- Sources: https://capcutguide.com/capcut-proxy-editing/
- Status: PARTIAL
- CreatorLand: Proxies are long-GOP H.264. Seeks on long-GOP sources are slower for scrubbing and multicam tiles (`MulticamSection.tsx` live tiles are screenshot-verified only).
- Approach: Offer an "intra-frame" proxy (`-g 1` H.264 or ProRes Proxy) via PF-003, used automatically for multicam angles.
- Deps: PF-003 | Complexity: S | Priority: P3
- Acceptance: Scrubbing a 4-angle multicam with intra proxies updates every tile within 100 ms of the playhead.

### PF-018 Low-memory / long-session robustness
- CapCut: n/a.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Video element pool and decoder reuse exist. No measured soak test of memory over long sessions was found.
- Approach: Add an e2e soak test (scrub and play for 10 min across 50 clips) asserting renderer memory growth under a threshold. Add closing of unused `VideoFrame`s and decoders.
- Deps: none | Complexity: M | Priority: P2
- Acceptance: Renderer memory after 10 min stays within 1.5× of its value after 1 min.
