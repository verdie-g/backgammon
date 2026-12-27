#!/usr/bin/env python3
"""Generate the page background texture (assets/art/bg_felt.jpg).

Original procedural image: deep green felt with fiber noise and a
vignette. The CSS darkens it with a 70% black overlay, so it stays subtle.

Run: python3 tools/make_background.py   (requires Pillow)
"""

import os
from PIL import Image, ImageChops, ImageFilter

W = H = 1024
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'assets', 'art', 'bg_felt.jpg')

BASE = (34, 62, 48)  # deep felt green


def main():
    os.makedirs(os.path.dirname(OUT), exist_ok=True)

    # Solid base + zero-mean Gaussian fiber noise.
    base = Image.new('RGB', (W, H), BASE)
    noise = Image.effect_noise((W, H), 18).convert('L')
    img = ImageChops.add(base, Image.merge('RGB', (noise, noise, noise)),
                         scale=1.0, offset=-128)

    # Vignette: darken towards the edges (radial gradient, 0 center).
    grad = Image.radial_gradient('L').resize((W, H), Image.BILINEAR)
    vig = grad.point(lambda v: int(255 - 0.45 * v))
    img = ImageChops.multiply(img, Image.merge('RGB', (vig, vig, vig)))

    img = img.filter(ImageFilter.GaussianBlur(0.4))
    img.save(OUT, 'JPEG', quality=85)
    print(f'wrote {OUT} ({W}x{H})')


if __name__ == '__main__':
    main()
