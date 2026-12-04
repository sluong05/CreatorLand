#!/usr/bin/env python3
"""
Build the bundled sound-effects library in resources/sfx from CC0 sources.

Maintainer tool, not part of the app build or CI. It downloads the pinned
sources below, picks the sounds, encodes each to Opus (.ogg), and writes:

  resources/sfx/<category>/<id>.ogg   the sounds
  resources/sfx/catalog.json          what the Sounds panel lists and searches
  resources/sfx/LICENSES.md           source + licence for every single file

Every source is CC0 1.0 (public domain dedication). Nothing here needs credit,
but LICENSES.md records where each file came from anyway.

Usage (needs git, curl and network access to github.com):

  python3 scripts/sfx/build_sfx_library.py \
      --work /tmp/sfxwork --out resources/sfx \
      --ffmpeg node_modules/ffmpeg-static/ffmpeg \
      --ffprobe node_modules/@ffprobe-installer/linux-x64/ffprobe
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.parse
from dataclasses import dataclass, field

CATALOG_VERSION = 1

CATEGORIES = [
    ('whoosh', 'Whooshes & transitions'),
    ('impact', 'Hits & impacts'),
    ('boom', 'Booms & cinematic'),
    ('riser', 'Risers & fallers'),
    ('pop', 'Pops & bubbles'),
    ('ui', 'UI & clicks'),
    ('notification', 'Notifications & dings'),
    ('cartoon', 'Comedic & cartoon'),
    ('crowd', 'Crowd & applause'),
    ('sports', 'Sports'),
    ('ambience', 'Ambience & nature'),
    ('foley', 'Foley & household'),
    ('typing', 'Typing & writing'),
    ('tech', 'Glitch & digital'),
    ('magic', 'Magic & sparkle'),
    ('money', 'Money'),
    ('jingle', 'Stings & jingles'),
    ('game', 'Retro & game'),
    ('horror', 'Horror & suspense'),
    ('animals', 'Animals'),
    ('voice', 'Voice clips'),
]
CAT_IDS = {c for c, _ in CATEGORIES}

CC0 = 'CC0 1.0'
CC0_URL = 'https://creativecommons.org/publicdomain/zero/1.0/'

# ---------------------------------------------------------------- sources --

GIT_SOURCES = {
    'wyzowl': ('https://github.com/wyzowl/sfx-kit', '92780e7ab0cdfb557497a988089c47f46e8c7412'),
    'adbertiser': ('https://github.com/Reodelbasalan/adbertiser-sfx', 'ed6482ebd9c1283db4ee11b69dba3426c7dd5046'),
    'kenney-oga': ('https://github.com/zuujis-cc0/opengameart-kenney-sound-effect', '675577412f226513294863c9a4ef8271f46cd7f2'),
    'kenney-impact': ('https://github.com/Boyquotes/kenney-impact-sounds-for-godot', '999dd1684873f8b020a3aa5b26e713da21688924'),
}

# OpenGameArt CC0 mirrors (files fetched one by one from MANIFEST.tsv).
OGA_REPOS = {
    'opengameart-sound-effect': 'ab006b44403a6a01cd85bfe149f324e6bd4c8a3f',
    'opengameart-sound-effect-3': '3b62423ed6c29b2a5e173209edb3686f8dff6c18',
    'opengameart-sound-effect-4': '6df21033da2d1ed12c6fcfc7e11adf124f33dbb5',
    'opengameart-sound-effect-5': '4609618aef77a472b64e5036a92f2b8cdb23bc7b',
    'opengameart-sound-effect-6': 'b76336673acf60555705512a96937609958984ed',
    'opengameart-sound-effect-8': 'f6a6985c6e6afd51e6219e77f01a789f82cc0c66',
    'opengameart-sound-effect-9': '4c8ca812745b12d1bc4322097e7869a861de629e',
}

# OpenGameArt entries we take, by entry slug -> category ('auto' = classify each
# file by name). Picked for video editing; voice packs with slurs/profanity, guns
# and multi-hundred-MB ambience recordings are left out on purpose.
OGA_PICK = {
    # ambience & nature
    'amb-outside-1': 'ambience', 'amb-rain-loop-1': 'ambience', 'amb-rain-loop-2': 'ambience',
    'rain-on-window-loop': 'ambience', 'storm-arwen-2022': 'ambience', 'rain-long-thunder': 'ambience',
    'crickets-ambient-noise-loopable': 'ambience', 'amb-morning-sounds-perfect-loop': 'ambience',
    'mild-wind-background-noise': 'ambience', 'windy-ambient-noise': 'ambience', 'fireplace-sound-loop': 'ambience',
    'waterflow-sound': 'ambience', 'ocean-splash': 'ambience', 'airvent-loop': 'ambience', 'fridge-loop-1': 'ambience',
    'cicada-sounds': 'ambience', 'insect-sounds': 'animals',
    # crowd
    'crowd-shoutingspeaking-ambience': 'crowd', 'cheers-0': 'crowd', 'group-giggling': 'crowd',
    'fireworks-with-applause-happy-people': 'crowd', 'children-voices': 'crowd',
    # whooshes
    'air-whoosh': 'whoosh', 'wierd-whooshes': 'whoosh', 'air-woosh-move': 'whoosh',
    # hits, booms
    '150-combat-sound-effects': 'auto', 'metal-impact-sounds': 'impact', '10-impactshield-blocks': 'impact',
    'saw-or-wood-impact': 'impact', '25-cc0-bang-firework-sfx': 'boom', 'explosion-8': 'boom', 'explosions-4': 'boom',
    'mechanical-explosion': 'boom', 'low-rumbling': 'boom', 'rumble-fx': 'boom', 'tree-chop-fall-thud': 'impact',
    'breaking-rock': 'impact', 'deep-bone-crackbreak-sfx': 'impact', '4-metal-dingsrings': 'impact',
    # foley & household
    '10-book-page-flips': 'typing', 'various-paper-sound-effects': 'typing', 'typewriter-sounds': 'typing',
    'typing-soundeffect': 'typing', 'keyboard-soundpack-1-typing-and-single-keystrokes': 'typing',
    'pencil-sounds': 'typing', 'drawing-with-chalk': 'typing',
    'light-switch-turn-on-and-off-sfx-0': 'foley', 'doorbell': 'foley', '4-door-closes': 'foley',
    'glass-bottle-open-close': 'foley', 'various-scissors': 'foley', 'fabric-rustling': 'foley', 'footsteps-0': 'foley',
    'clock-wind-sounds': 'foley', 'elevator-ding': 'notification', 'alarm-1': 'notification', 'alarm-2': 'notification',
    'crank-movie-telephone-ringtone': 'notification', 'modern-ringtone-chirptone': 'notification',
    'car-signal': 'foley', 'car-1-1': 'foley', 'helicopter-sfx': 'foley', 'playing-card-sounds': 'foley',
    'balloon-sounds': 'cartoon', 'bubble-sound-effects': 'pop', 'apple-bite': 'foley',
    'crunch-sounds-burnt-toast': 'foley', 'crunch-sounds-cucumber': 'foley', 'chips-bag-sounds': 'foley',
    'teapot-sounds': 'foley', 'vinyl': 'foley', 'tape-recorder-opening-and-closing-sound-effects': 'foley',
    '100-cc0-sfx-2': 'auto', 'sneeze': 'cartoon', 'opening-lock-and-door': 'foley', 'middle-mouse-click': 'ui',
    'amiga-600-floppy-drive-sounds': 'tech', 'water-splash-and-sand-footsteps': 'foley',
    'metal-footsteps-on-concrete': 'foley',
    # money
    '12-coin-sound-effects': 'money', 'sack-of-gold': 'money', 'coin-splash': 'money', 'purchasing-sound-effect': 'money',
    # cartoon & pops
    'boing': 'cartoon', 'boings': 'cartoon', 'silly-sound-effects': 'cartoon', 'squish-sounds-effects': 'cartoon',
    'pop-sounds-0': 'pop', 'pop-sounds': 'pop', 'pop-effect-sounds': 'pop', 'pop': 'pop', 'a-slide-pop-sound': 'pop',
    'bruh-sound-effect': 'cartoon', 'propeller-cartoon-loop': 'cartoon', 'slime-jump-effect': 'cartoon',
    # UI & notifications
    'alertnotification-sound': 'notification', 'ui-sound-effects-button-clicks-user-feedback-notifications': 'auto',
    'positive-sound': 'notification', 'error': 'notification', 'correct-bell': 'notification', 'achievement': 'notification',
    'new-thing-get': 'notification', 'chimey-ui-sounds': 'ui', 'twangy-ui-sounds': 'ui', 'ui-click-sounds-sci-fi': 'ui',
    'ui-sounds-0': 'ui', 'button-click-sound-effect-cc0public-domain': 'ui', 'click-0': 'ui', 'click-sound': 'ui',
    'selection-beep': 'ui', '5-blip-ui-sound-effects': 'ui', 'menu-sounds': 'ui', 'sonar-ping': 'tech',
    'fx-bings': 'notification',
    # stings & jingles
    'classic-fanfare-lick': 'jingle', 'hyper-ultra-fanfare': 'jingle', 'video-game-cheerful-ending': 'jingle',
    'win-jingle': 'jingle', 'cute-mission-complete': 'jingle', 'game-over-trumpet-sfx': 'jingle',
    'mystery-sting': 'jingle', 'level-complete-splash': 'jingle', 'victory-6': 'jingle', 'race-start-countdown': 'sports',
    '8bit-fanfare-jingle-the-lick': 'game', 'kalimba-two-notes': 'jingle', 'long-sci-fi-sting': 'jingle',
    '16bit-success-sound': 'game', 'flute-drums-music-tag': 'jingle',
    # horror
    'horror-hit-soundpack-1': 'horror', 'jumpscare-sound': 'horror', 'creaky-door-hinge-spooky': 'horror',
    'horror-breathing': 'horror', 'evil-laugh-2': 'horror', 'maniacal-laughter-pack-1': 'horror',
    # digital & magic
    'electricity-sound-effects-0': 'tech', 'electric-buzz': 'tech', 'radio-noise-1': 'tech',
    'power-up-sound-effects': 'game', 'laser-sound-effects': 'game', 'fantasy-magic-spell': 'magic',
    # animals
    'cat-purr-meow': 'animals', 'sheep-baa': 'animals', 'donkey-bray': 'animals', 'crow': 'animals',
    'frog-croaks': 'animals', 'dog-growl': 'animals', 'penguin-sounds': 'animals',
}
OGA_SKIP_PATH = re.compile(r'02_combat_ranged', re.I)
# Readable names for packs whose file names are just numbers or codes.
OGA_PREFIX = {'25-cc0-bang-firework-sfx': 'Firework bang', 'horror-hit-soundpack-1': 'Horror hit', 'pop-effect-sounds': 'Pop',
              'fx-bings': 'Bing', 'win-jingle': 'Win jingle'}
OGA_MAX_BYTES = 30_000_000

WYZOWL_CAT = {
    'whooshes': 'whoosh', 'swishes-and-zips': 'whoosh', 'swipes': 'whoosh', 'reverse-whooshes': 'whoosh',
    'risers-and-fallers': 'riser', 'bounce-spin-zoom': 'cartoon', 'impacts': 'impact', 'cinematic-hits': 'boom',
    'booms-and-bass': 'boom', 'pops': 'pop', 'appear-and-vanish': 'magic', 'shape-changes': 'cartoon',
    'interface': 'ui', 'keyboard': 'typing', 'writing-and-drawing': 'typing', 'phone': 'notification',
    'mechanical': 'foley', 'foley': 'foley', 'everyday-props': 'foley', 'notifications': 'notification',
    'tones': 'notification', 'shimmers': 'magic', 'logo-stings': 'jingle', 'celebration': 'crowd', 'time': 'foley',
    'money': 'money', 'digital': 'tech', 'data': 'tech',
}
ADBERTISER_CAT = {
    'whoosh': 'whoosh', 'swish': 'whoosh', 'transition': 'whoosh', 'riser': 'riser', 'impact': 'impact',
    'cinematic': 'boom', 'horror': 'horror', 'pop': 'pop', 'ui': 'ui', 'ding': 'notification', 'glitch': 'tech',
    'retro': 'game', 'tech': 'tech', 'magic': 'magic', 'money': 'money', 'alert': 'notification', 'drums': 'jingle',
    'nature': 'ambience', 'cartoon': 'cartoon', 'social': 'notification', 'stinger': 'jingle', 'paper': 'typing',
    'crowd': 'crowd', 'typing': 'typing', 'camera': 'foley', 'timer': 'foley', 'festive': 'crowd', 'food': 'foley',
    'foley': 'foley', 'sports': 'sports',
}
ADBERTISER_OVERRIDE = {'referee_whistle': 'sports', 'finger_whistle': 'sports'}

# Name -> category for 'auto' packs, first match wins.
AUTO_RULES = [
    (r'whoosh|woosh|swish|swing|air_0', 'whoosh'),
    (r'explos|boom|blast|destruct|debris|bang', 'boom'),
    (r'magic|spell|heal|fire_?ball|ice|arcane|holy', 'magic'),
    (r'punch|impact|hit|slash|stab|kick|knife|sword|block', 'impact'),
    (r'footstep|step', 'foley'),
    (r'door|glass|lock|items|metal|wood|paper|book', 'foley'),
    (r'ambient|loop', 'ambience'),
    (r'error|fail|wrong|negative|deny', 'notification'),
    (r'notif|alert|success|confirm|positive|correct|bell|ding|chime', 'notification'),
    (r'coin|money|cash', 'money'),
    (r'click|button|tap|toggle|switch|select|hover|menu|ui', 'ui'),
    (r'jump|power|laser|8bit|retro|pickup', 'game'),
]

# ---------------------------------------------------------------- helpers --


def run(cmd: list[str], **kw) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, check=True, capture_output=True, text=True, **kw)


def ensure_git(work: str, key: str) -> str:
    url, sha = GIT_SOURCES[key]
    dest = os.path.join(work, 'git', key)
    if not os.path.isdir(os.path.join(dest, '.git')):
        os.makedirs(dest, exist_ok=True)
        run(['git', 'init', '-q', dest])
        run(['git', '-C', dest, 'remote', 'add', 'origin', url])
    head = subprocess.run(['git', '-C', dest, 'rev-parse', 'HEAD'], capture_output=True, text=True).stdout.strip()
    if head != sha:
        run(['git', '-C', dest, 'fetch', '-q', '--depth', '1', 'origin', sha])
        run(['git', '-C', dest, 'checkout', '-q', '--force', sha])
    return dest


def fetch(url: str, out: str) -> None:
    os.makedirs(os.path.dirname(out), exist_ok=True)
    run(['curl', '-sfL', '--retry', '3', '-o', out, url])


def raw_url(repo: str, sha: str, path: str) -> str:
    return f'https://raw.githubusercontent.com/zuujis-cc0/{repo}/{sha}/{urllib.parse.quote(path)}'


def sha256(path: str) -> str:
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def slugify(s: str) -> str:
    return re.sub(r'-+', '-', re.sub(r'[^a-z0-9]+', '-', s.lower())).strip('-')


NOISE = re.compile(r'(_?\d+khz|_?\d+bit|_?\d+(\.\d+)?s(?=_|$)|_[0-9a-f]{8}(?=_|$)|_s\d\d$|^sfx100v2_)', re.I)


def pretty(stem: str) -> str:
    s = NOISE.sub('', stem)
    # Kenney numbers variations from 000; show them from 1.
    s = re.sub(r'_(\d{3})$', lambda m: f' {int(m.group(1)) + 1}', s)
    s = re.sub(r'^\d{3,}[ _-]*', '', s)
    s = re.sub(r'\s*sound\s*effect\s*', ' ', s, flags=re.I)
    s = re.sub(r'([a-z])([A-Z])', r'\1 \2', s)
    s = re.sub(r'[_\-.]+', ' ', s).strip()
    s = re.sub(r'\b0+(\d)', r'\1', s)  # 000 -> 0, 007 -> 7
    s = re.sub(r'\s+', ' ', s)
    return (s[:1].upper() + s[1:]) if s else stem


def words(*texts: str) -> list[str]:
    out: list[str] = []
    for t in texts:
        for w in re.findall(r'[a-z][a-z0-9]+', re.sub(r'([a-z])([A-Z])', r'\1 \2', t).lower()):
            if len(w) > 2 and w not in out and w not in {'the', 'and', 'for', 'with', 'sfx', 'sound', 'sounds', 'effect', 'effects', 'ogg', 'wav', 'mp3', 'cc0', 'audio', 'kenney', 'pack'}:
                out.append(w)
    return out


def auto_category(text: str, default: str) -> str:
    for rx, cat in AUTO_RULES:
        if re.search(rx, text, re.I):
            return cat
    return default


@dataclass
class Item:
    id: str
    name: str
    cat: str
    tags: list[str]
    src: str  # key into sources
    orig: str  # path inside the source
    path: str  # local source file
    desc: str = ''
    normalize: bool = True
    extra: dict = field(default_factory=dict)


# ---------------------------------------------------------------- collect --


def collect_wyzowl(work: str, sources: dict) -> list[Item]:
    root = ensure_git(work, 'wyzowl')
    meta = json.load(open(os.path.join(root, 'sounds.json')))
    url, sha = GIT_SOURCES['wyzowl']
    sources['wyzowl'] = dict(title='SFX Kit', author='Wyzowl', url=f'{url}/tree/{sha}', license=CC0, licenseUrl=CC0_URL)
    items = []
    for s in meta['sounds']:
        cat = WYZOWL_CAT[s['category']]
        items.append(Item(id='wz-' + s['id'], name=s['name'], cat=cat, tags=words(*s.get('tags', []), s['category']), src='wyzowl', orig=s['file'],
                          path=os.path.join(root, s['file']), desc=s.get('description', ''), normalize=False))
    return items


def collect_adbertiser(work: str, sources: dict) -> list[Item]:
    root = ensure_git(work, 'adbertiser')
    meta = json.load(open(os.path.join(root, 'catalog.json')))
    url, sha = GIT_SOURCES['adbertiser']
    sources['adbertiser'] = dict(title='Adbertiser SFX', author='Reodelbasalan', url=f'{url}/tree/{sha}', license=CC0, licenseUrl=CC0_URL)
    items = []
    for s in meta:
        cat = ADBERTISER_OVERRIDE.get(s['name'], ADBERTISER_CAT[s['category']])
        items.append(Item(id='ad-' + slugify(s['name']), name=pretty(s['name']), cat=cat, tags=words(*s.get('tags', []), s['category']), src='adbertiser',
                          orig=s['file'], path=os.path.join(root, s['file']), desc=s.get('description', ''), normalize=False))
    return items


def kenney_cat(pack: str, stem: str) -> str:
    s = stem.lower()
    if pack == 'kenney-impact':
        return 'foley' if s.startswith('footstep') else 'impact'
    if pack == '50-rpg-sound-effects':
        return 'money' if 'coin' in s else 'foley'
    if pack == '51-ui-sound-effects-buttons-switches-and-clicks':
        return 'ui'
    if pack == '54-casino-sound-effects-cards-dice-chips':
        return 'foley'
    if pack == '63-digital-sound-effects-lasers-phasers-space-etc':
        return 'game'
    if pack == '85-short-music-jingles':
        return 'jingle'
    if pack == 'interface-sounds':
        if re.match(r'(confirmation|error|question|bong)', s):
            return 'notification'
        return 'tech' if s.startswith('glitch') else 'ui'
    if pack == 'sci-fi-sounds':
        if 'explosion' in s:
            return 'boom'
        if 'impact' in s:
            return 'impact'
        return 'tech' if s.startswith(('computer', 'forcefield')) else 'game'
    if pack.startswith('voiceover'):
        return 'voice'
    raise KeyError(pack)


KENNEY_TAGS = {
    '50-rpg-sound-effects': ['rpg', 'foley'], '54-casino-sound-effects-cards-dice-chips': ['casino', 'cards', 'dice', 'chips'],
    '63-digital-sound-effects-lasers-phasers-space-etc': ['digital', 'laser', 'arcade'], '85-short-music-jingles': ['jingle', 'music', 'sting'],
    'interface-sounds': ['interface'], 'sci-fi-sounds': ['scifi', 'space'], 'voiceover-pack-40-lines': ['voiceover', 'announcer'],
    'voiceover-pack-fighter-40-taunts': ['voiceover', 'fighter', 'taunt'], 'kenney-impact': ['impact'],
}


def collect_kenney(work: str, sources: dict) -> list[Item]:
    items: list[Item] = []
    root = ensure_git(work, 'kenney-oga')
    url, sha = GIT_SOURCES['kenney-oga']
    readme = open(os.path.join(root, 'README.md')).read()
    meta = {h: (t, a, u) for h, t, a, u in re.findall(r'<b><a href="([^"]+)">([^<]+)</a></b><br><sub>by ([^<]+?) · <a href="([^"]+)">', readme)}
    for pack, (title, author, page) in sorted(meta.items()):
        key = 'kenney-' + pack
        sources[key] = dict(title=f'{title} (Kenney)', author=author, url=page, mirror=f'{url}/tree/{sha}/{pack}', license=CC0, licenseUrl=CC0_URL)
        files = []
        for dp, _, fs in os.walk(os.path.join(root, pack)):
            for f in fs:
                if f.lower().endswith(('.ogg', '.wav', '.mp3')) and 'preview' not in f.lower():
                    files.append(os.path.join(dp, f))
        # Prefer OGG when a pack carries several formats of the same sound.
        by_stem: dict[str, str] = {}
        for f in sorted(files):
            rel = os.path.relpath(f, root)
            stem = os.path.splitext(os.path.basename(f))[0]
            k = os.path.join(os.path.dirname(rel).replace('/WAV', '').replace('/OGG', ''), stem).lower()
            if k not in by_stem or f.lower().endswith('.ogg'):
                by_stem[k] = f
        for f in sorted(by_stem.values()):
            rel = os.path.relpath(f, root)
            stem = os.path.splitext(os.path.basename(f))[0]
            sub = os.path.basename(os.path.dirname(f))
            label = stem
            if pack == 'voiceover-pack-40-lines':
                label = f'{sub} {stem}'
            elif pack == '85-short-music-jingles':
                label = stem.replace('jingles_', 'Jingle ')
            cat = kenney_cat(pack, stem)
            name = pretty(label)
            if not re.search(r'[A-Za-z]', name):
                name = f'Number {name}'
            items.append(Item(id='kn-' + slugify(f'{pack[:12]}-{os.path.dirname(rel).split("/")[-1]}-{stem}'), name=name, cat=cat,
                              tags=words(stem, sub, *KENNEY_TAGS.get(pack, [])), src=key, orig=rel, path=f))
    iroot = ensure_git(work, 'kenney-impact')
    url, sha = GIT_SOURCES['kenney-impact']
    sources['kenney-impact'] = dict(title='Impact Sounds (Kenney)', author='Kenney', url='https://kenney.nl/assets/impact-sounds', mirror=f'{url}/tree/{sha}', license=CC0, licenseUrl=CC0_URL)
    d = os.path.join(iroot, 'addons', 'kenney impact sounds')
    for f in sorted(os.listdir(d)):
        if f.endswith('.ogg'):
            stem = f[:-4]
            items.append(Item(id='kn-impact-' + slugify(stem), name=pretty(stem), cat=kenney_cat('kenney-impact', stem), tags=words(stem, 'impact', 'hit'),
                              src='kenney-impact', orig=f'addons/kenney impact sounds/{f}', path=os.path.join(d, f)))
    return items


def collect_oga(work: str, sources: dict) -> list[Item]:
    pref = {'ogg': 0, 'mp3': 1, 'flac': 2, 'wav': 3}
    items: list[Item] = []
    jobs = []
    for repo, sha in OGA_REPOS.items():
        base = os.path.join(work, 'oga', repo)
        man = os.path.join(base, 'MANIFEST.tsv')
        rd = os.path.join(base, 'README.md')
        if not os.path.exists(man):
            fetch(raw_url(repo, sha, 'MANIFEST.tsv'), man)
            fetch(raw_url(repo, sha, 'README.md'), rd)
        readme = open(rd).read()
        meta = {h: (t, a, u) for h, t, a, u in re.findall(r'<b><a href="([^"]+)">([^<]+)</a></b><br><sub>by ([^<]+?) · <a href="([^"]+)">', readme)}
        groups: dict[tuple, list] = {}
        for line in open(man).read().splitlines()[1:]:
            p, b, digest, _md5, _src = line.split('\t')
            slug = p.split('/')[0]
            ext = p.rsplit('.', 1)[-1].lower()
            if slug not in OGA_PICK or ext not in pref or int(b) > OGA_MAX_BYTES or OGA_SKIP_PATH.search(p):
                continue
            stem = re.sub(r'[^a-z0-9]', '', os.path.basename(p).rsplit('.', 1)[0].lower())
            groups.setdefault((slug, stem), []).append((pref[ext], p, int(b), digest))
        for (slug, _), v in groups.items():
            v.sort()
            _, p, b, digest = v[0]
            title, author, page = meta[slug]
            key = 'oga-' + slug
            sources[key] = dict(title=title, author=author, url=page, mirror=f'https://github.com/zuujis-cc0/{repo}/tree/{sha}/{urllib.parse.quote(slug)}', license=CC0, licenseUrl=CC0_URL)
            local = os.path.join(base, 'files', p)
            jobs.append((raw_url(repo, sha, p), local, digest))
            stem = os.path.splitext(os.path.basename(p))[0]
            cat = OGA_PICK[slug]
            if cat == 'auto':
                cat = auto_category(p, 'foley')
            name = pretty(stem)
            prefix = OGA_PREFIX.get(slug)
            if prefix and not name.lower().startswith(prefix.split()[0].lower()):
                name = f'{prefix} {name[:1].lower() + name[1:]}'
            elif not re.search(r'[A-Za-z]{3}', name):
                name = f'{title} {name}'
            items.append(Item(id='og-' + slugify(f'{slug[:20]}-{stem}')[:60], name=name, cat=cat, tags=words(stem, title, os.path.dirname(p)),
                              src=key, orig=p, path=local))

    def get(job):
        url, local, digest = job
        if os.path.exists(local) and sha256(local) == digest:
            return None
        try:
            fetch(url, local)
        except subprocess.CalledProcessError:
            return url
        return None if sha256(local) == digest else url

    with cf.ThreadPoolExecutor(16) as ex:
        failed = [u for u in ex.map(get, jobs) if u]
    if failed:
        print(f'warning: {len(failed)} OpenGameArt files could not be downloaded, skipping them', file=sys.stderr)
    return [i for i in items if os.path.exists(i.path)]


# ----------------------------------------------------------------- encode --

AMBIENCE_MAX = 45.0
SFX_MAX = 20.0


def probe(ffprobe: str, path: str) -> tuple[float, int]:
    out = run([ffprobe, '-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=channels:format=duration', '-of', 'json', path]).stdout
    j = json.loads(out)
    ch = int(j['streams'][0].get('channels', 2)) if j.get('streams') else 2
    return float(j['format'].get('duration', 0) or 0), ch


def peak_db(ffmpeg: str, path: str, limit: float) -> float:
    r = subprocess.run([ffmpeg, '-hide_banner', '-nostats', '-t', str(limit), '-i', path, '-af', 'volumedetect', '-f', 'null', '-'], capture_output=True, text=True)
    m = re.search(r'max_volume: (-?[\d.]+) dB', r.stderr)
    return float(m.group(1)) if m else 0.0


def encode(item: Item, out_root: str, ffmpeg: str, ffprobe: str) -> dict | None:
    try:
        dur, ch = probe(ffprobe, item.path)
    except Exception as e:  # noqa: BLE001
        print(f'skip {item.orig}: {e}', file=sys.stderr)
        return None
    if dur < 0.05:
        return None
    limit = AMBIENCE_MAX if item.cat == 'ambience' else SFX_MAX
    filters = []
    if item.normalize:
        peak = peak_db(ffmpeg, item.path, limit)
        # Lift quiet files to a -3 dBFS peak and pull clipping ones back to -1 dBFS.
        gain = -3.0 - peak if peak < -6.0 else (-1.0 - peak if peak > -1.0 else 0.0)
        if abs(gain) > 0.1:
            filters.append(f'volume={gain:.2f}dB')
    out_dur = dur
    if dur > limit:
        fade = 3.0 if item.cat == 'ambience' else 1.0
        filters.append(f'afade=t=out:st={limit - fade:.3f}:d={fade:.3f}')
        out_dur = limit
    channels = 1 if ch == 1 else 2
    rel = f'{item.cat}/{item.id}.ogg'
    dst = os.path.join(out_root, rel)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    cmd = [ffmpeg, '-y', '-hide_banner', '-loglevel', 'error', '-i', item.path, '-t', f'{limit:.3f}', '-vn', '-map_metadata', '-1', '-ac', str(channels)]
    if filters:
        cmd += ['-af', ','.join(filters)]
    cmd += ['-c:a', 'libopus', '-b:a', '64k' if channels == 2 else '40k', '-vbr', 'on', '-application', 'audio', dst]
    try:
        run(cmd)
    except subprocess.CalledProcessError as e:
        print(f'skip {item.orig}: {e.stderr.strip()[:200]}', file=sys.stderr)
        return None
    entry = dict(id=item.id, name=item.name, cat=item.cat, dur=round(out_dur, 2), file=rel, src=item.src, tags=item.tags[:12])
    if item.desc:
        entry['desc'] = item.desc
    entry['orig'] = item.orig
    return entry


# ------------------------------------------------------------------- main --


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--work', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--ffmpeg', default='ffmpeg')
    ap.add_argument('--ffprobe', default='ffprobe')
    ap.add_argument('--jobs', type=int, default=os.cpu_count() or 4)
    a = ap.parse_args()

    sources: dict[str, dict] = {}
    items = collect_wyzowl(a.work, sources) + collect_adbertiser(a.work, sources) + collect_kenney(a.work, sources) + collect_oga(a.work, sources)

    # Unique ids, and drop exact-name duplicates within a category (several packs
    # re-share Kenney's impact sounds, for example). Earlier sources win.
    seen_ids: set[str] = set()
    seen_names: set[tuple[str, str]] = set()
    picked: list[Item] = []
    for it in items:
        assert it.cat in CAT_IDS, (it.cat, it.orig)
        nk = (it.cat, re.sub(r'[^a-z0-9]', '', it.name.lower()))
        if nk in seen_names:
            continue
        seen_names.add(nk)
        base, n = it.id, 2
        while it.id in seen_ids:
            it.id = f'{base}-{n}'
            n += 1
        seen_ids.add(it.id)
        picked.append(it)

    if os.path.isdir(a.out):
        for c in CAT_IDS:
            shutil.rmtree(os.path.join(a.out, c), ignore_errors=True)
    os.makedirs(a.out, exist_ok=True)
    with cf.ThreadPoolExecutor(a.jobs) as ex:
        entries = [e for e in ex.map(lambda i: encode(i, a.out, a.ffmpeg, a.ffprobe), picked) if e]

    order = {c: i for i, (c, _) in enumerate(CATEGORIES)}
    entries.sort(key=lambda e: (order[e['cat']], e['name'].lower()))
    used_sources = {e['src'] for e in entries}
    catalog = dict(
        version=CATALOG_VERSION,
        license='Every sound in this library is CC0 1.0 (public domain). See LICENSES.md for the source of each file.',
        categories=[dict(id=c, label=l) for c, l in CATEGORIES if any(e['cat'] == c for e in entries)],
        sources={k: v for k, v in sorted(sources.items()) if k in used_sources},
        sounds=[{k: v for k, v in e.items() if k != 'orig'} for e in entries],
    )
    with open(os.path.join(a.out, 'catalog.json'), 'w') as f:
        json.dump(catalog, f, separators=(',', ':'), ensure_ascii=False)

    lines = [
        '# Bundled sound effects: sources and licences',
        '',
        f'{len(entries)} sounds. Every one is released under [CC0 1.0 Universal]({CC0_URL}) (public domain dedication):',
        'free for any use, commercial included, no credit required. We list the source of each file anyway.',
        '',
        'Files were re-encoded to Opus, quiet files had their level raised, and very long recordings were',
        f'shortened ({int(AMBIENCE_MAX)} s for ambiences, {int(SFX_MAX)} s otherwise) with a fade-out. Built by `scripts/sfx/build_sfx_library.py`.',
        '',
        '## Sources',
        '',
        '| Key | Collection | Author | Licence | Original | Copy we used |',
        '| --- | --- | --- | --- | --- | --- |',
    ]
    for k, s in catalog['sources'].items():
        lines.append(f"| `{k}` | {s['title']} | {s['author']} | [{s['license']}]({s['licenseUrl']}) | {s['url']} | {s.get('mirror', s['url'])} |")
    lines += ['', '## Files', '', '| File | Name | Source | Original file |', '| --- | --- | --- | --- |']
    for e in entries:
        lines.append(f"| `{e['file']}` | {e['name'].replace('|', '/')} | `{e['src']}` | `{e['orig']}` |")
    with open(os.path.join(a.out, 'LICENSES.md'), 'w') as f:
        f.write('\n'.join(lines) + '\n')

    total = sum(os.path.getsize(os.path.join(a.out, e['file'])) for e in entries)
    by_cat: dict[str, int] = {}
    for e in entries:
        by_cat[e['cat']] = by_cat.get(e['cat'], 0) + 1
    print(f'{len(entries)} sounds, {total / 1e6:.1f} MB')
    for c, _ in CATEGORIES:
        print(f'  {c:13s} {by_cat.get(c, 0)}')


if __name__ == '__main__':
    main()
