#!/usr/bin/env python3
"""Build the game's sound effects (assets/audio/*.wav) from CC0 Kenney packs.

Sources — all Creative Commons Zero (public domain) by Kenney Vleugels,
kenney.nl; credit appreciated but not mandatory:
  - Casino Audio      https://kenney.nl/assets/casino-audio
  - Interface Sounds  https://kenney.nl/assets/interface-sounds
  - Music Jingles     https://kenney.nl/assets/music-jingles

The packs ship OGG Vorbis, which iOS Safari cannot play, so each selected
file is converted to mono 22050 Hz 16-bit WAV (pair-average decimation
from 44.1 kHz) and peak-normalized. Output file names match the
SOUND_FILES map in js/audio.js.

To swap a sound, edit the MAPPING table below (one Sound per game sound)
and re-run.

Requires: pip3 install --user soundfile certifi (soundfile pulls in numpy).
Run: python3 tools/fetch_sounds.py
"""

import http.cookiejar
import io
import json
import os
import ssl
import tempfile
import urllib.request
import zipfile
from dataclasses import dataclass

import certifi
import numpy as np
import soundfile as sf

UA = ('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) '
      'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36')
BASE = 'https://kenney.nl'
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'assets', 'audio')
TARGET_SR = 22050

PACKS = {
    'casino': 'casino-audio',
    'interface': 'interface-sounds',
    'jingles': 'music-jingles',
}

@dataclass(frozen=True)
class Sound:
    """One game sound: which pack file to use and how to process it."""
    pack: str                     # key in PACKS
    member: str                   # path inside the pack zip
    level: float                  # target peak level after normalization
    trim_end: float | None = None  # seconds; cut the file here (None = keep all)
    fade: float = 0.0             # seconds of fade-out at the end


# 'shake' is trimmed to a pure rattle: game.js plays 'clack' 650 ms into
# the roll (dice landing), so the shake file must not contain its own
# landing transient.
MAPPING = {
    'shake':   Sound('casino', 'Audio/dice-shake-1.ogg', 0.70, trim_end=0.66, fade=0.09),
    'clack':   Sound('casino', 'Audio/chips-collide-1.ogg', 0.80),
    'hit':     Sound('casino', 'Audio/chips-collide-3.ogg', 0.85),
    'move':    Sound('casino', 'Audio/chip-lay-1.ogg', 0.60),
    'settle':  Sound('casino', 'Audio/chip-lay-3.ogg', 0.50),
    'bearoff': Sound('casino', 'Audio/chips-stack-1.ogg', 0.65),
    'double':  Sound('casino', 'Audio/chips-handle-2.ogg', 0.70),
    'tap':     Sound('interface', 'Audio/click_001.ogg', 0.45),
    'open':    Sound('interface', 'Audio/maximize_002.ogg', 0.50),
    'turn':    Sound('interface', 'Audio/bong_001.ogg', 0.55),
    'undo':    Sound('interface', 'Audio/back_002.ogg', 0.55),
    'hint':    Sound('interface', 'Audio/glass_002.ogg', 0.50),
    'wrong':   Sound('interface', 'Audio/error_004.ogg', 0.60),
    'win':     Sound('jingles', 'Audio/Pizzicato jingles/jingles_PIZZI04.ogg', 0.80),
    'gammon':  Sound('jingles', 'Audio/Pizzicato jingles/jingles_PIZZI12.ogg', 0.85),
    'end':     Sound('jingles', 'Audio/Hit jingles/jingles_HIT03.ogg', 0.70),
}


def download_pack(pack):
    """Download a Kenney pack zip, mimicking the site's download flow."""
    page_url = f'{BASE}/assets/{pack}'
    cj = http.cookiejar.CookieJar()
    ctx = ssl.create_default_context(cafile=certifi.where())
    opener = urllib.request.build_opener(
        urllib.request.HTTPCookieProcessor(cj),
        urllib.request.HTTPSHandler(context=ctx))
    opener.addheaders = [('User-Agent', UA)]
    opener.open(page_url, timeout=30).read()  # session cookies

    # The site's download id is the hex encoding of the asset path.
    hex_id = f'assets/{pack}'.encode().hex()
    req = urllib.request.Request(f'{BASE}/download-link/{hex_id}',
                                 headers={'Referer': page_url})
    data = json.load(opener.open(req, timeout=30))
    return opener.open(data['url'], timeout=60).read()


def convert(ogg_bytes, level, trim_end=None, fade=0.0):
    """OGG -> mono TARGET_SR float samples, peak-normalized to level."""
    samples, sr = sf.read(io.BytesIO(ogg_bytes))
    if samples.ndim > 1:
        samples = samples.mean(axis=1)
    factor = round(sr / TARGET_SR)
    if factor > 1 and sr % factor == 0:
        n = len(samples) // factor * factor
        samples = samples[:n].reshape(-1, factor).mean(axis=1)
        sr //= factor
    if trim_end is not None:
        samples = samples[:int(trim_end * sr)]
    if fade > 0:
        n_fade = min(len(samples), int(fade * sr))
        samples[-n_fade:] *= np.linspace(1.0, 0.0, n_fade)
    peak = max(1e-9, float(np.max(np.abs(samples))))
    return samples / peak * level, sr


def main():
    os.makedirs(OUT, exist_ok=True)
    zips = {}
    with tempfile.TemporaryDirectory() as tmp:
        for key, pack in PACKS.items():
            print(f'downloading {pack} ...')
            zip_path = os.path.join(tmp, f'{pack}.zip')
            with open(zip_path, 'wb') as f:
                f.write(download_pack(pack))
            zips[key] = zipfile.ZipFile(zip_path)

        for name, spec in MAPPING.items():
            data = zips[spec.pack].read(spec.member)
            samples, sr = convert(data, spec.level, spec.trim_end, spec.fade)
            path = os.path.join(OUT, name + '.wav')
            sf.write(path, samples, sr, subtype='PCM_16')
            print(f'wrote {path} ({len(samples) / sr:.2f}s, '
                  f'{sr} Hz, from {spec.pack}:{spec.member})')


if __name__ == '__main__':
    main()
