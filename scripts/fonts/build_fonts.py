#!/usr/bin/env python3
"""
Build the bundled caption fonts (src/renderer/src/assets/fonts) from Fontsource
npm packages (Google Fonts, OFL-1.1 / Apache-2.0).

Maintainer tool, not part of the app build or CI:

  mkdir /tmp/fs && cd /tmp/fs && npm pack @fontsource/anton ...   (see FAMILIES)
  for t in *.tgz; do mkdir -p ex/${t%.tgz}; tar xzf $t -C ex/${t%.tgz}; done
  python3 scripts/fonts/build_fonts.py --src /tmp/fs/ex --out src/renderer/src/assets/fonts

Only the latin, latin-ext and vietnamese subsets of the weights listed below are
copied (WOFF2). Writes manifest.json (read by features/text/bundledFonts.ts) and
LICENSES.txt (copyright lines + full licence texts, shipped with the app).
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import shutil

# package -> (weights, styles, category shown in the picker)
FAMILIES: dict[str, tuple[list[int], list[str], str]] = {
    'anton': ([400], ['normal'], 'Bold & condensed'),
    'bebas-neue': ([400], ['normal'], 'Bold & condensed'),
    'oswald': ([400, 500, 600, 700], ['normal'], 'Bold & condensed'),
    'teko': ([400, 500, 600, 700], ['normal'], 'Bold & condensed'),
    'barlow-condensed': ([500, 600, 700, 800, 900], ['normal', 'italic'], 'Bold & condensed'),
    'big-shoulders-display': ([700, 800, 900], ['normal'], 'Bold & condensed'),
    'montserrat': ([400, 600, 700, 800, 900], ['normal', 'italic'], 'Clean'),
    'poppins': ([400, 600, 700, 800, 900], ['normal', 'italic'], 'Clean'),
    'inter': ([400, 500, 600, 700, 800, 900], ['normal'], 'Clean'),
    'rubik': ([400, 500, 700, 800, 900], ['normal'], 'Clean'),
    'kanit': ([400, 600, 700, 800, 900], ['normal', 'italic'], 'Sporty'),
    'russo-one': ([400], ['normal'], 'Sporty'),
    'racing-sans-one': ([400], ['normal'], 'Sporty'),
    'black-ops-one': ([400], ['normal'], 'Sporty'),
    'chakra-petch': ([500, 600, 700], ['normal', 'italic'], 'Sporty'),
    'archivo-black': ([400], ['normal'], 'Heavy'),
    'bowlby-one': ([400], ['normal'], 'Heavy'),
    'titan-one': ([400], ['normal'], 'Heavy'),
    'lilita-one': ([400], ['normal'], 'Fun'),
    'luckiest-guy': ([400], ['normal'], 'Fun'),
    'bangers': ([400], ['normal'], 'Fun'),
    'permanent-marker': ([400], ['normal'], 'Fun'),
}
SUBSETS = ['latin', 'latin-ext', 'vietnamese']


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--src', required=True, help='folder with one extracted package per family (<x>/package/...)')
    ap.add_argument('--out', required=True)
    a = ap.parse_args()
    pkgs = {}
    for meta in glob.glob(os.path.join(a.src, '*', 'package', 'metadata.json')):
        m = json.load(open(meta))
        pkgs[m['id']] = os.path.dirname(meta)
    if os.path.isdir(a.out):
        shutil.rmtree(a.out)
    os.makedirs(a.out)
    manifest = []
    licences: dict[str, str] = {}
    for pid, (weights, styles, group) in FAMILIES.items():
        d = pkgs[pid]
        m = json.load(open(os.path.join(d, 'metadata.json')))
        uni = json.load(open(os.path.join(d, 'unicode.json')))
        faces = []
        for w in weights:
            for st in styles:
                for sub in SUBSETS:
                    fn = f'{pid}-{sub}-{w}-{st}.woff2'
                    p = os.path.join(d, 'files', fn)
                    if sub not in uni or not os.path.exists(p):
                        continue
                    shutil.copy(p, os.path.join(a.out, fn))
                    faces.append(dict(file=fn, weight=w, style=st, range=uni[sub]))
        assert faces, pid
        lic = m['license']['type']
        manifest.append(dict(family=m['family'], group=group, license=lic, weights=sorted(set(f['weight'] for f in faces)),
                             italic='italic' in styles, faces=faces))
        text = open(os.path.join(d, 'LICENSE')).read().strip()
        licences[m['family']] = f"==== {m['family']} ({lic}) https://fonts.google.com/specimen/{m['family'].replace(' ', '+')} ====\n\n{text}\n"
    json.dump(manifest, open(os.path.join(a.out, 'manifest.json'), 'w'), separators=(',', ':'))
    with open(os.path.join(a.out, 'LICENSES.txt'), 'w') as f:
        f.write('Fonts bundled with CreatorLand (Google Fonts, via Fontsource). They are free to use, embed and\n')
        f.write('redistribute under the licences below; none of them may be sold on its own.\n\n')
        f.write('\n'.join(licences.values()))
    size = sum(os.path.getsize(p) for p in glob.glob(os.path.join(a.out, '*.woff2')))
    print(f'{len(manifest)} families, {sum(len(x["faces"]) for x in manifest)} files, {size / 1e6:.2f} MB')


if __name__ == '__main__':
    main()
