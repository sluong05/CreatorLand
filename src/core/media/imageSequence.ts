/**
 * Image sequences and Live Photos at import (PH-023).
 *
 *  - Numbered stills (`shot_0001.png` … `shot_0120.png`): files in one folder
 *    with the same name around a run of consecutive frame numbers. The import
 *    offers to turn each run into ONE video clip (main/media/imageSequence.ts
 *    encodes it with FFmpeg at the project frame rate).
 *  - Live Photos: an iPhone still (`IMG_1234.HEIC` / `.JPG`) with a sibling
 *    `IMG_1234.MOV`. The still's MediaAsset records the movie
 *    (`livePhotoMotion`) and a photo clip can switch to it.
 *
 * Pure (no fs): works on path strings.
 */

/** Extensions a still sequence may use. */
export const SEQUENCE_EXTENSIONS: readonly string[] = ['png', 'jpg', 'jpeg', 'tif', 'tiff', 'bmp', 'webp']
/** Fewest numbered stills that count as a sequence. */
export const MIN_SEQUENCE_FRAMES = 10

export interface ImageSequence {
  /** Files in frame order. */
  paths: string[]
  /** Folder (with trailing separator), name before and after the number. */
  dir: string
  prefix: string
  suffix: string
  /** First frame number and the zero-padded width ('%04d'), 0 = not padded. */
  start: number
  digits: number
  /** Display name, e.g. "shot_####.png". */
  name: string
}

const splitPath = (p: string) => {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'))
  return { dir: p.slice(0, i + 1), file: p.slice(i + 1) }
}

/**
 * Split `paths` into numbered image sequences (≥ MIN_SEQUENCE_FRAMES consecutive
 * frames, same folder / name / extension / padding) and the other files, in order.
 */
export function detectImageSequences(paths: readonly string[], minFrames = MIN_SEQUENCE_FRAMES): { sequences: ImageSequence[]; rest: string[] } {
  const groups = new Map<string, { n: number; path: string; dir: string; prefix: string; suffix: string; text: string }[]>()
  for (const path of paths) {
    const { dir, file } = splitPath(path)
    // The LAST run of digits before the extension is the frame number.
    const m = /^(.*?)(\d+)(\.([A-Za-z0-9]+))$/.exec(file)
    if (!m || !SEQUENCE_EXTENSIONS.includes(m[4].toLowerCase())) continue
    const key = `${dir}\u0000${m[1]}\u0000${m[3].toLowerCase()}`
    const g = groups.get(key) ?? []
    g.push({ n: Number(m[2]), path, dir, prefix: m[1], suffix: m[3], text: m[2] })
    groups.set(key, g)
  }
  const sequences: ImageSequence[] = []
  const used = new Set<string>()
  for (const g of groups.values()) {
    g.sort((a, b) => a.n - b.n)
    let run: typeof g = []
    const flush = () => {
      if (run.length >= minFrames) {
        const f0 = run[0]
        const width = f0.text.length
        // Padded: every number written with the same width. Unpadded: no leading zeros (lengths may grow).
        const padded = run.every((f) => f.text.length === width) && (f0.text.startsWith('0') || String(run[run.length - 1].n).length === width)
        const plain = run.every((f) => String(f.n) === f.text)
        if (padded || plain) {
          sequences.push({
            paths: run.map((f) => f.path),
            dir: f0.dir,
            prefix: f0.prefix,
            suffix: f0.suffix,
            start: f0.n,
            digits: padded && f0.text.startsWith('0') ? width : 0,
            name: `${f0.prefix}${'#'.repeat(width)}${f0.suffix}`
          })
          for (const f of run) used.add(f.path)
        }
      }
      run = []
    }
    // Consecutive runs only: a gap (or a repeated number) starts a new run.
    for (const f of g) {
      const prev = run[run.length - 1]
      if (prev && f.n !== prev.n + 1) flush()
      run.push(f)
    }
    flush()
  }
  return { sequences, rest: paths.filter((p) => !used.has(p)) }
}

/** FFmpeg image2 input pattern of a sequence ('%' in names escaped). */
export function sequencePattern(s: ImageSequence): string {
  const esc = (t: string) => t.replace(/%/g, '%%')
  return `${s.dir}${esc(s.prefix)}${s.digits ? `%0${s.digits}d` : '%d'}${esc(s.suffix)}`
}

/** Candidate Live Photo movie paths for a still (same folder and name, .MOV / .mov), or [] for non-stills. */
export function livePhotoCandidates(stillPath: string): string[] {
  const { dir, file } = splitPath(stillPath)
  const m = /^(.*)\.(heic|heif|jpe?g)$/i.exec(file)
  if (!m) return []
  return [`${dir}${m[1]}.MOV`, `${dir}${m[1]}.mov`]
}
