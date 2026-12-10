#!/usr/bin/env python3
"""
Build the bundled emoji stickers (src/renderer/src/assets/emoji) from Google's
Noto Color Emoji artwork (Apache-2.0), as packaged in the @svgmoji/noto sprite,
with names from unicode-emoji-json (MIT).

Maintainer tool, not part of the app build or CI:

  mkdir /tmp/em && cd /tmp/em && npm pack @svgmoji/noto unicode-emoji-json
  for t in *.tgz; do mkdir -p ${t%.tgz}; tar xzf $t -C ${t%.tgz}; done
  python3 scripts/stickers/build_emoji.py --sprite /tmp/em/svgmoji-noto-*/package/sprites/all.svg \
      --data /tmp/em/unicode-emoji-json-*/package/data-by-group.json --out src/renderer/src/assets/emoji

Writes one SVG per emoji (<hex codepoints>.svg) and src/core/library/emoji.json
[{id, char, name, cat}] in the order shown in the Stickers tab.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import xml.etree.ElementTree as ET

HANDS = re.compile(r'\b(hand|hands|thumbs|clapping|fist|waving|victory|ok hand|pinch|fingers|call me|index pointing|backhand|raised|folded|flexed|writing hand|palm|handshake|love-you|sign of the horns)\b')
EXTRA = {
    # name -> sticker category
    'fire': 'symbols', 'high voltage': 'symbols', 'star': 'symbols', 'glowing star': 'symbols', 'dizzy': 'symbols',
    'rainbow': 'symbols', 'sun': 'symbols', 'rocket': 'symbols', 'droplet': 'symbols', 'water wave': 'symbols',
    'check mark button': 'symbols', 'check mark': 'symbols', 'cross mark': 'symbols', 'red exclamation mark': 'symbols',
    'red question mark': 'symbols', 'double exclamation mark': 'symbols', 'exclamation question mark': 'symbols',
    'warning': 'symbols', 'no entry': 'symbols', 'prohibited': 'symbols', 'red circle': 'symbols', 'green circle': 'symbols',
    'up arrow': 'symbols', 'down arrow': 'symbols', 'left arrow': 'symbols', 'right arrow': 'symbols', 'counterclockwise arrows button': 'symbols',
    'NEW button': 'symbols', 'COOL button': 'symbols', 'FREE button': 'symbols', 'UP! button': 'symbols', 'SOS button': 'symbols', 'TOP arrow': 'symbols',
    'megaphone': 'objects', 'loudspeaker': 'objects', 'bell': 'objects', 'microphone': 'objects', 'money bag': 'objects', 'camera with flash': 'objects',
    'stopwatch': 'objects', 'alarm clock': 'objects', 'hourglass done': 'objects', 'clapper board': 'objects', 'movie camera': 'objects', 'light bulb': 'objects',
    'crown': 'objects', 'sunglasses': 'objects', 'running shoe': 'objects', 'billed cap': 'objects', 'gem stone': 'objects', 'dollar banknote': 'objects',
    'mobile phone': 'objects', 'television': 'objects', 'video game': 'objects', 'pushpin': 'objects', 'calendar': 'objects', 'magnifying glass tilted left': 'objects',
    'bomb': 'objects', 'party popper': 'activities', 'strawberry': 'food', 'popcorn': 'food', 'bottle with popping cork': 'food', 'clinking glasses': 'food',
    'cup with straw': 'food', 'banana': 'food', 'pizza': 'food', 'hot beverage': 'food', 'goat': 'animals', 'lion': 'animals', 'eagle': 'animals',
    'honeybee': 'animals', 'turtle': 'animals', 'snail': 'animals', 'rabbit face': 'animals', 'dog face': 'animals', 'cat face': 'animals', 'monkey face': 'animals',
    'see-no-evil monkey': 'faces', 'hear-no-evil monkey': 'faces', 'speak-no-evil monkey': 'faces', 'rose': 'animals', 'four leaf clover': 'animals',
    'butterfly': 'animals', 'unicorn': 'animals', 'shark': 'animals', 'chicken': 'animals', 'flexed biceps': 'hands', 'eyes': 'faces', 'brain': 'faces',
    'person running': 'people', 'person lifting weights': 'people', 'person cartwheeling': 'people', 'person shrugging': 'people', 'person facepalming': 'people',
    'person bowing': 'people', 'person raising hand': 'people', 'person tipping hand': 'people', 'woman dancing': 'people', 'man dancing': 'people',
    'person gesturing OK': 'people', 'person gesturing NO': 'people', 'man walking': 'people', 'speaking head': 'people',
}
SKIP_ACTIVITIES = {
    'jack-o-lantern', 'christmas tree', 'tanabata tree', 'pine decoration', 'japanese dolls', 'carp streamer', 'wind chime',
    'moon viewing ceremony', 'red envelope', 'reminder ribbon', 'fishing pole', 'diving mask', 'sled', 'yo-yo', 'kite',
    'water pistol', 'crystal ball', 'magic wand', 'slot machine', 'puzzle piece', 'teddy bear', 'piñata', 'nesting dolls',
    'spade suit', 'heart suit', 'diamond suit', 'club suit', 'chess pawn', 'joker', 'mahjong red dragon', 'flower playing cards',
    'performing arts', 'framed picture', 'artist palette', 'thread', 'sewing needle', 'yarn', 'knot', 'admission tickets', 'ticket',
}
SKIP_SMILEYS = re.compile(r'^(kiss mark|love letter|speech balloon|thought balloon|right anger bubble|left speech bubble|hole|zzz)$')


def code(ch: str) -> str:
    return '-'.join(f'{ord(c):04X}' for c in ch)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--sprite', required=True)
    ap.add_argument('--data', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--manifest', default='src/core/library/emoji.json')
    a = ap.parse_args()
    ET.register_namespace('', 'http://www.w3.org/2000/svg')
    ET.register_namespace('xlink', 'http://www.w3.org/1999/xlink')
    root = ET.parse(a.sprite).getroot()
    art: dict[str, str] = {}
    for el in root:
        key = el.get('id')
        if not el.tag.endswith('}svg') or not key:
            continue
        for k in ('style', 'id', '{http://www.w3.org/XML/1998/namespace}space'):
            el.attrib.pop(k, None)
        art[key] = ET.tostring(el, encoding='unicode')
    groups = json.load(open(a.data))
    picked: list[dict] = []
    seen = set()

    def add(e: dict, cat: str) -> None:
        ch = e['emoji']
        key = code(ch)
        svg = art.get(key) or art.get(key.replace('-FE0F', ''))
        if not svg or key in seen:
            return
        seen.add(key)
        picked.append(dict(id=key.lower(), char=ch, name=e['name'][:1].upper() + e['name'][1:], cat=cat, svg=svg))

    for g in groups:
        for e in g['emojis']:
            n = e['name']
            if g['name'] == 'Smileys & Emotion' and not SKIP_SMILEYS.match(n):
                add(e, 'hearts' if 'heart' in n else 'faces')
            elif g['name'] == 'People & Body' and HANDS.search(n) and not n.startswith(('person', 'man', 'woman', 'people')):
                add(e, 'hands')
            elif g['name'] == 'Activities' and n.lower() not in SKIP_ACTIVITIES:
                add(e, 'sports')
            if n in EXTRA:
                add(e, EXTRA[n])
    if os.path.isdir(a.out):
        shutil.rmtree(a.out)
    os.makedirs(a.out)
    for p in picked:
        with open(os.path.join(a.out, f"{p['id']}.svg"), 'w', encoding='utf8') as f:
            f.write(p.pop('svg'))
    # The manifest lives in core so the main process can validate sticker ids too.
    json.dump(picked, open(a.manifest, 'w', encoding='utf8'), ensure_ascii=False, separators=(',', ':'))
    size = sum(os.path.getsize(os.path.join(a.out, f)) for f in os.listdir(a.out))
    cats: dict[str, int] = {}
    for p in picked:
        cats[p['cat']] = cats.get(p['cat'], 0) + 1
    print(f'{len(picked)} emoji, {size / 1e6:.2f} MB', cats)
    missing = [n for n in EXTRA if not any(p['name'].lower() == n.lower() for p in picked)]
    if missing:
        print('not found:', missing)


if __name__ == '__main__':
    main()
