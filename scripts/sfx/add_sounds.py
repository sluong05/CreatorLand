#!/usr/bin/env python3
"""
Add sound effects handed over by the project owner to the bundled library
(resources/sfx), following the format in resources/sfx/README.md.

Maintainer tool, not part of the app build or CI. Input is a folder with one
sub-folder per category; the sub-folder name is the category label shown in
the app and each file name (without extension) is the sound's display name:

  in/
    Tennis/Tennis ball hit.wav
    Crowd/Applause.wav
    Crowd/sounds.csv          optional: file,tags,description,author,url

Each file is encoded to Opus (.ogg) into resources/sfx/<category-id>/<id>.ogg
and merged into catalog.json: sounds already in the catalog are kept, a sound
with the same category and name is replaced. LICENSES.md is rewritten from the
catalog.

Processing (same levels as the old CC0 builder):
  - leading silence (below -50 dBFS) trimmed so the sound hits on the cue,
    trailing silence (below -60 dBFS) trimmed;
  - quiet files lifted to a -3 dBFS peak, hot ones pulled back to -1 dBFS;
  - effects over 20 s (ambiences over 45 s) cut with a fade-out;
  - Opus 64k stereo / 40k mono, metadata and cover art dropped.

Usage:

  python3 scripts/sfx/add_sounds.py --in /path/to/in --out resources/sfx \
      [--source steven] [--ffmpeg ffmpeg] [--ffprobe ffprobe]
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import re
import subprocess
import sys

AUDIO_EXT = {'.wav', '.wave', '.flac', '.aif', '.aiff', '.mp3', '.m4a', '.ogg', '.opus'}
AMBIENCE_MAX = 45.0
SFX_MAX = 20.0

# Sources a handed-over pack can be credited to (key -> SfxSource).
SOURCES = {
    'steven': dict(
        title='CreatorLand sound pack',
        author='Steven Luong',
        url='https://github.com/sluong05/creatorland',
        license='Supplied by the project owner for CreatorLand',
        licenseUrl='https://github.com/sluong05/creatorland/blob/main/resources/sfx/LICENSES.md',
    ),
    # Freesound sounds published under CC0 (public domain dedication). Each sound's
    # author and page are recorded per file (sounds.csv columns author,url).
    'freesound-cc0': dict(
        title='Freesound (CC0 sounds)',
        author='Freesound contributors (credited per sound)',
        url='https://freesound.org',
        license='CC0 1.0 Universal (public domain)',
        licenseUrl='https://creativecommons.org/publicdomain/zero/1.0/',
    ),
}

# Category labels whose id should stay stable even if the label is reworded.
KNOWN_IDS = {
    'tennis': 'tennis',
    'crowd': 'crowd',
    'whooshes & risers': 'whoosh',
    'pops, clicks & dings': 'ui',
    'hits & impacts': 'impact',
    'comedy & reactions': 'comedy',
    'camera & tech': 'tech',
}


# Extra search words for sounds whose tags are generated from their name.
CAT_TAGS = {
    'tennis': ['sport', 'ball', 'racket'],
    'whoosh': ['transition', 'swoosh'],
    'impact': ['hit', 'boom', 'trailer'],
    'ui': ['notification', 'interface'],
    'comedy': ['funny', 'meme', 'cartoon'],
    'tech': ['camera', 'digital'],
    'crowd': ['audience', 'people'],
}


def slugify(s: str) -> str:
    return re.sub(r'-+', '-', re.sub(r'[^a-z0-9]+', '-', s.lower())).strip('-')


def run(cmd: list[str]) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, check=True, capture_output=True, text=True)


def probe(ffprobe: str, path: str) -> tuple[float, int]:
    j = json.loads(run([ffprobe, '-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=channels:format=duration', '-of', 'json', path]).stdout)
    if not j.get('streams'):
        raise ValueError('no audio stream')
    return float(j['format'].get('duration', 0) or 0), int(j['streams'][0].get('channels', 2))


TRIM = (
    'silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.005,'
    'areverse,silenceremove=start_periods=1:start_threshold=-60dB:start_silence=0.02,areverse'
)


def measure_peak(ffmpeg: str, path: str, limit: float) -> float:
    """Peak dBFS of the part that ends up in the library (after trimming)."""
    r = subprocess.run(
        [ffmpeg, '-hide_banner', '-nostats', '-i', path, '-vn', '-af', f'{TRIM},atrim=end={limit},volumedetect', '-f', 'null', '-'],
        capture_output=True, text=True,
    )
    m = re.search(r'max_volume: (-?[\d.]+) dB', r.stderr)
    return float(m.group(1)) if m else 0.0


def encode(ffmpeg: str, ffprobe: str, src: str, dst: str, cat: str) -> float:
    _, ch = probe(ffprobe, src)
    limit = AMBIENCE_MAX if cat == 'ambience' else SFX_MAX
    peak = measure_peak(ffmpeg, src, limit)
    gain = -3.0 - peak if peak < -6.0 else (-1.0 - peak if peak > -1.0 else 0.0)
    channels = 1 if ch == 1 else 2
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    tmp = dst + '.tmp.ogg'
    fade: float | None = None

    def once(g: float) -> float:
        filters = [TRIM]
        if abs(g) > 0.1:
            filters.append(f'volume={g:.2f}dB')
        filters.append(f'atrim=end={limit}')
        if fade:
            filters.append(f'afade=t=out:st={limit - fade:.3f}:d={fade:.3f}')
        run([ffmpeg, '-y', '-hide_banner', '-loglevel', 'error', '-i', src, '-vn', '-map', '0:a:0', '-map_metadata', '-1', '-ac', str(channels),
             '-af', ','.join(filters), '-c:a', 'libopus', '-b:a', '64k' if channels == 2 else '40k', '-vbr', 'on', '-application', 'audio', tmp])
        return probe(ffprobe, tmp)[0]

    dur = once(gain)
    if dur > limit - 0.01:
        # Long recording: cut with a fade-out.
        fade = 3.0 if cat == 'ambience' else 1.0
        dur = once(gain)
    # Opus can overshoot the source peak (a lot on clipped sources, where the decoded
    # level reads 0 dBFS) or undershoot it; correct until it lands in -6..-0.9 dBFS.
    for _ in range(4):
        out_peak = measure_peak(ffmpeg, tmp, limit + 1)
        if out_peak > -0.9:
            gain += -1.0 - out_peak - (1.0 if out_peak >= -0.05 else 0.0)
        elif out_peak < -6.0:
            gain += -3.0 - out_peak
        else:
            break
        dur = once(gain)
    os.replace(tmp, dst)
    print(f'  {os.path.basename(src)}: peak {peak:+.1f} dB, gain {gain:+.1f} dB, {dur:.2f} s')
    return dur


def tag_words(name: str, label: str) -> list[str]:
    out: list[str] = []
    for w in re.findall(r'[a-z][a-z0-9]+', f'{name} {label}'.lower()):
        if len(w) > 2 and w not in out and w not in {'the', 'and', 'sound', 'sounds', 'effect', 'effects'}:
            out.append(w)
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--in', dest='src', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--source', default='steven', choices=sorted(SOURCES))
    ap.add_argument('--ffmpeg', default='ffmpeg')
    ap.add_argument('--ffprobe', default='ffprobe')
    a = ap.parse_args()

    cat_path = os.path.join(a.out, 'catalog.json')
    with open(cat_path) as f:
        catalog = json.load(f)
    catalog.setdefault('categories', [])
    catalog.setdefault('sources', {})
    catalog.setdefault('sounds', [])
    catalog['version'] = max(1, int(catalog.get('version') or 1))
    catalog['sources'][a.source] = SOURCES[a.source]

    for label in sorted(os.listdir(a.src)):
        folder = os.path.join(a.src, label)
        if not os.path.isdir(folder):
            continue
        cat = KNOWN_IDS.get(label.lower()) or slugify(label)
        existing = next((c for c in catalog['categories'] if c['id'] == cat), None)
        if existing:
            existing['label'] = label
        else:
            catalog['categories'].append(dict(id=cat, label=label))
        extra: dict[str, dict] = {}
        csv_path = os.path.join(folder, 'sounds.csv')
        if os.path.exists(csv_path):
            with open(csv_path, newline='') as f:
                for row in csv.DictReader(f):
                    extra[row['file']] = row
        print(f'{label} ({cat})')
        for fn in sorted(os.listdir(folder)):
            stem, ext = os.path.splitext(fn)
            if ext.lower() not in AUDIO_EXT:
                continue
            name = stem.strip()
            slug = slugify(name)
            sid = slug if slug.startswith(cat) else f'{cat}-{slug}'
            rel = f'{cat}/{sid}.ogg'
            dur = encode(a.ffmpeg, a.ffprobe, os.path.join(folder, fn), os.path.join(a.out, rel), cat)
            row = extra.get(fn, {})
            tags = [t.strip().lower() for t in re.split(r'[;,]', row.get('tags', '')) if t.strip()] or tag_words(name, label) + [t for t in CAT_TAGS.get(cat, []) if t not in name.lower()]
            entry = dict(id=sid, name=name, cat=cat, dur=round(dur, 2), file=rel, src=a.source, tags=tags[:12])
            if row.get('description'):
                entry['desc'] = row['description']
            if row.get('author'):
                entry['by'] = row['author']
            if row.get('url'):
                entry['url'] = row['url']
            catalog['sounds'] = [s for s in catalog['sounds'] if s['id'] != sid and not (s['cat'] == cat and s['name'].lower() == name.lower())]
            catalog['sounds'].append(entry)

    order = {c['id']: i for i, c in enumerate(catalog['categories'])}
    catalog['sounds'].sort(key=lambda s: (order.get(s['cat'], 999), s['name'].lower()))
    used = {s['src'] for s in catalog['sounds']}
    catalog['sources'] = {k: v for k, v in sorted(catalog['sources'].items()) if k in used}
    catalog['license'] = 'Sounds supplied for CreatorLand; see LICENSES.md for the source of each file.'
    ids = [s['id'] for s in catalog['sounds']]
    assert len(ids) == len(set(ids)), 'duplicate sound ids'
    with open(cat_path, 'w') as f:
        json.dump(catalog, f, separators=(',', ':'), ensure_ascii=False)
        f.write('\n')

    lines = [
        '# Bundled sound effects: sources and licences',
        '',
        f"{len(catalog['sounds'])} sounds. Files were re-encoded to Opus, silence at the start and end was trimmed,",
        'and quiet files had their level raised. Added with `scripts/sfx/add_sounds.py`.',
        '',
        '## Sources',
        '',
        '| Key | Collection | Author | Licence |',
        '| --- | --- | --- | --- |',
    ]
    for k, s in catalog['sources'].items():
        lines.append(f"| `{k}` | {s['title']} | {s['author']} | {s['license']} |")
    lines += ['', '## Files', '', '| File | Name | Source | Author | Original |', '| --- | --- | --- | --- | --- |']
    for s in catalog['sounds']:
        lines.append(f"| `{s['file']}` | {s['name'].replace('|', '/')} | `{s['src']}` | {s.get('by', '').replace('|', '/')} | {s.get('url', '')} |")
    with open(os.path.join(a.out, 'LICENSES.md'), 'w') as f:
        f.write('\n'.join(lines) + '\n')
    print(f"{len(catalog['sounds'])} sounds in the catalog")


if __name__ == '__main__':
    sys.exit(main())
