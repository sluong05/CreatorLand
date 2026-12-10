# Bundled sound-effects library

`catalog.json` lists what the Sounds panel shows; each sound lives at
`<category>/<id>.ogg` next to it. The 2,137 CC0 sounds that used to ship were
removed in Dec 2026; projects that used one keep their own copy under
`~/Movies/CreatorLand/Library/Sound Effects/` (or show the clip as missing media if
that copy is gone). The library now holds sounds supplied by the project owner.

## Adding sounds

Put the files in one folder per category (folder name = label in the app, file name
= sound name, optional `sounds.csv` with `file,tags,description`), then run:

    python3 scripts/sfx/add_sounds.py --in /path/to/folder --out resources/sfx

It trims silence at both ends, levels each file, encodes Opus, merges the sounds into
`catalog.json` (a sound with the same category and name is replaced) and rewrites
`LICENSES.md`.

## Format for new sound effects (what to hand over)

- **Files:** WAV (16 or 24 bit) preferred; FLAC, AIFF, MP3, M4A or OGG also work.
  44.1 kHz or 48 kHz, mono or stereo. They are converted to Opus `.ogg` for the app.
- **Loudness:** peaks between about -6 and -1 dBFS, no clipping. Quiet files are
  lifted to a -3 dBFS peak and hot ones pulled back to -1 dBFS during the build.
- **Length:** trim silence at the start so the sound hits on the cue. Effects over
  20 s (ambiences over 45 s) are cut with a fade-out.
- **Names:** the file name is the name shown in the app, e.g. `Whoosh fast.wav`.
  Unique within its folder.
- **Categories:** one folder per category, named the way it should appear
  (e.g. `Whooshes & transitions/`). Optional `sounds.csv` per library with columns
  `file,tags,description` for better search.
- **Rights:** only sounds you may redistribute in the app; note the source/licence
  in a `credits.txt` if it is not your own recording.

## Freesound CC0 sounds (Dec 2026)

107 of the sounds come from [Freesound](https://freesound.org), all published under
CC0 1.0 (public domain), picked by search with the licence filter set to CC0. The
list is `scripts/sfx/freesound_cc0.tsv` (preview file id, author, category, name).
Each was downloaded as Freesound's HQ preview
(`https://cdn.freesound.org/previews/<id ÷ 1000>/<preview>-hq.ogg`) into
`<category>/<name>.ogg` with a `sounds.csv` per folder carrying `author` and `url`
(`https://freesound.org/s/<id>/`), then added with
`--source freesound-cc0`. The author and link of every sound are kept in
`catalog.json` (`by`, `url`), in `LICENSES.md` and in the Sounds tab credits; CC0 does
not require credit, but we keep it.

Pixabay and Sonniss sounds are not bundled: their licences allow using the sounds in
videos but not redistributing the files as part of another sound library or app.
