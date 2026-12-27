#!/usr/bin/env python3
"""Generate the PWA icons (assets/icons/) from the backgammon board design.

Outputs:
  icon-192.png / icon-512.png   rounded-square icon, any purpose
  icon-maskable-512.png         full-bleed, design inside the 80% safe zone
  apple-touch-icon.png          180x180, flattened (iOS fills transparency)

Run once (or when tweaking the design):
    python3 tools/make_icons.py   (requires Pillow: pip3 install --user pillow)
"""
import os
from PIL import Image, ImageDraw

S = 512  # master size; other sizes are downscaled from this
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'assets', 'icons')

BG = (36, 26, 18, 255)        # dark board brown
BAR = (212, 167, 76, 255)     # accent gold
POINT_A = (196, 164, 132, 255)  # tan point
POINT_B = (138, 111, 77, 255)   # darker alt point
WHITE = (245, 240, 230, 255)
WHITE_EDGE = (212, 204, 192, 255)
BLACK = (42, 42, 42, 255)
BLACK_EDGE = (10, 10, 10, 255)


def checker(draw, cx, cy, r, fill, edge):
    draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=fill, outline=edge, width=max(2, r // 8))
    hr = r // 3
    draw.ellipse([cx - r // 2 - hr, cy - r // 2 - hr, cx - r // 2 + hr, cy - r // 2 + hr],
                 fill=tuple(min(255, c + 40) for c in fill[:3]) + (255,))


def triangle(draw, x0, x1, y_base, y_tip, color):
    draw.polygon([(x0, y_base), (x1, y_base), ((x0 + x1) // 2, y_tip)], fill=color)


def master():
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([0, 0, S - 1, S - 1], radius=96, fill=BG)
    d.rounded_rectangle([10, 10, S - 11, S - 11], radius=88, outline=BAR, width=6)

    m = 56                      # board margin
    bar_w = 40                  # center bar width
    half = (S - 2 * m - bar_w) // 2
    left0, left1 = m, m + half
    right0, right1 = m + half + bar_w, S - m
    top, bottom = m, S - m
    mid_y = S // 2

    d.rectangle([m + half, top, m + half + bar_w, bottom], fill=BAR)

    n = 3
    for i in range(n):
        color = POINT_A if i % 2 == 0 else POINT_B
        x0 = left0 + i * half // n
        x1 = left0 + (i + 1) * half // n
        triangle(d, x0 + 4, x1 - 4, top, mid_y - 30, color)
        triangle(d, x0 + 4, x1 - 4, bottom, mid_y + 30, color)
        x0 = right0 + i * half // n
        x1 = right0 + (i + 1) * half // n
        triangle(d, x0 + 4, x1 - 4, top, mid_y - 30, color)
        triangle(d, x0 + 4, x1 - 4, bottom, mid_y + 30, color)

    r = 34
    cx = left0 + half // (2 * n)
    for k in range(3):
        checker(d, cx, top + r + 6 + k * (2 * r - 14), r, WHITE, WHITE_EDGE)
    cx = right0 + half - half // (2 * n)
    for k in range(2):
        checker(d, cx, bottom - r - 6 - k * (2 * r - 14), r, BLACK, BLACK_EDGE)
    return img


def full_bleed(img, scale):
    """Composite the master over a full-bleed BG square at the given scale."""
    side = int(S * scale)
    out = Image.new('RGBA', (S, S), BG)
    resized = img.resize((side, side), Image.LANCZOS)
    out.paste(resized, ((S - side) // 2, (S - side) // 2), resized)
    return out


def main():
    os.makedirs(OUT, exist_ok=True)
    img = master()
    targets = {
        'icon-192.png': img.resize((192, 192), Image.LANCZOS),
        'icon-512.png': img,
        # maskable: keep the design inside the central 80% safe zone
        'icon-maskable-512.png': full_bleed(img, 0.8),
        # apple-touch-icon: no transparency, iOS applies its own mask
        'apple-touch-icon.png': full_bleed(img, 1.0).resize((180, 180), Image.LANCZOS),
    }
    for name, im in targets.items():
        path = os.path.join(OUT, name)
        im.save(path)
        print(f'wrote {path} ({im.size[0]}x{im.size[1]})')


if __name__ == '__main__':
    main()
