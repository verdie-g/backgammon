# Sound effect credits

All sound effects in this directory are from Kenney (Kenney Vleugels,
[kenney.nl](https://kenney.nl)), licensed **CC0 1.0 Universal (public domain
dedication)** — free for personal and commercial use, credit appreciated but
not mandatory: <https://creativecommons.org/publicdomain/zero/1.0/>

Packs used:

- [Casino Audio](https://kenney.nl/assets/casino-audio) — dice and chip sounds
- [Interface Sounds](https://kenney.nl/assets/interface-sounds) — UI clicks,
  error, notification sounds
- [Music Jingles](https://kenney.nl/assets/music-jingles) — win/end stingers

The packs ship OGG Vorbis (not playable on iOS Safari), so
`tools/fetch_sounds.py` downloads the packs, converts the selected files to
mono 22050 Hz 16-bit WAV and peak-normalizes them.

The exact source file for each sound — and any trim/fade processing — is
defined in the `MAPPING` table in `tools/fetch_sounds.py`. That table is
the single source of truth: edit it and re-run the script to swap a sound
(this file deliberately does not duplicate the mapping, so the two cannot
drift apart).
