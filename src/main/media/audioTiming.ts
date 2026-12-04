/**
 * Keeps decoded audio on the media's own clock.
 *
 * FFmpeg writing raw PCM ignores timestamps: it just appends decoded samples.
 * Recordings often have holes in the audio (dropped frames from screen
 * recorders, phones under load, OBS, cameras), and an audio stream may start
 * later than the video. Ignoring that makes sample N of the decoded audio
 * correspond to an earlier source time than N / rate, so the audio runs
 * ahead of the video, a little more after every hole: drift that grows the
 * longer the clip plays. Chromium shows video frames by their timestamps, so
 * the audio must be laid out by timestamps too.
 *
 * `aresample=async=1` pads holes with silence and trims overlaps so sample
 * positions follow the timestamps; `min_hard_comp=0.01` makes it fix any
 * discrepancy over 10 ms (FFmpeg's default 100 ms would let one dropped AAC
 * frame, ~21 ms, slip through every time); `first_pts=0` pads the start when
 * the audio begins after the file's start (FFmpeg's time zero).
 */
export const AUDIO_TIMING_FILTER = 'aresample=async=1:min_hard_comp=0.01:first_pts=0'

/** Prepend the timing filter to an optional filter chain, as `-af` arguments. */
export function timedAudioFilter(...rest: (string | null | undefined)[]): string[] {
  return ['-af', [AUDIO_TIMING_FILTER, ...rest.filter((f): f is string => !!f)].join(',')]
}
