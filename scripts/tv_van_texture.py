"""Textures for the TV broadcast van (tv_van_blender.py), made from the food truck's.

  textures/tv_van_body.webp    the food truck atlas with the blue paint and its food
                               doodles replaced by plain cream
  textures/tv_van_livery.webp  side panel art, dish faces, roof rail and colour swatches

python3 prototype/scripts/tv_van_texture.py
"""
import io
import json
import os
import struct

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, '..', 'public', 'models', 'stylized_food_truck.glb')
TEX = os.path.join(HERE, '..', 'originals', 'textures')

# src/palette.js
CREAM = (0xf4, 0xef, 0xe2)
CHARCOAL = (0x2a, 0x2a, 0x28)
TEAL = (0x1c, 0x9a, 0xab)
RED = (0xff, 0x39, 0x2c)
ORANGE = (0xf2, 0x65, 0x22)
STEEL = (0x9a, 0x9d, 0x9c)
DISH = (0x3a, 0x3b, 0x3b)
# A little under full cream, so the sunlit side doesn't clip to white.
BODY = tuple(int(c * 0.93) for c in CREAM)


def atlas():
    data = open(SRC, 'rb').read()
    n = struct.unpack('<I', data[12:16])[0]
    doc = json.loads(data[20:20 + n])
    view = doc['bufferViews'][doc['images'][0]['bufferView']]
    at = 28 + n + view.get('byteOffset', 0)
    return Image.open(io.BytesIO(data[at:at + view['byteLength']])).convert('RGB')


def blur(a, r):
    # Pillow only blurs 8-bit images, so three box passes stand in for a gaussian.
    n = max(1, round(r))
    out = a.astype(np.float64)
    for axis in (0, 1) * 3:
        pad = [(n + 1, n) if i == axis else (0, 0) for i in (0, 1)]
        c = np.cumsum(np.pad(out, pad, mode='edge'), axis=axis)
        size = out.shape[axis]
        hi = np.take(c, np.arange(2 * n + 1, 2 * n + 1 + size), axis=axis)
        lo = np.take(c, np.arange(size), axis=axis)
        out = (hi - lo) / (2 * n + 1)
    return out


def body():
    rgb = np.asarray(atlas()).astype(np.float32)
    r, b = rgb[..., 0], rgb[..., 2]
    blue = (b - r > 28) & (b > r * 1.3)
    # The doodles are thin dark lines inside the blue: closing the mask swallows them,
    # and stays off the wide black trim.
    mask = Image.fromarray((blue * 255).astype(np.uint8))
    closed = mask.filter(ImageFilter.MaxFilter(17)).filter(ImageFilter.MinFilter(17))
    inside = np.asarray(closed).astype(np.float32) / 255
    # Baked light on the paint, read from the blue texels only.
    lum = rgb[..., 0] * 0.2126 + rgb[..., 1] * 0.7152 + rgb[..., 2] * 0.0722
    solid = blue & (lum > 70)
    weight = blur(solid * 1.0, 14)
    shade = blur(lum * solid, 14) / np.maximum(weight, 1e-4)
    shade = np.where(weight > 0.02, shade, 130)
    shade = np.clip((shade / 150) ** 0.3, 0.8, 1.04)[..., None]
    paint = np.array(BODY, np.float32) * shade
    soft = blur(inside, 0.8)[..., None]
    out = rgb * (1 - soft) + paint * soft
    Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)).save(
        os.path.join(TEX, 'tv_van_body.webp'), quality=92, method=6)


AVENIR = '/System/Library/Fonts/Avenir Next.ttc'
# Away from a Mac: Inter stands in for Avenir Next.
INTER = '/usr/share/fonts/opentype/inter/Inter-{}.otf'
# The game's name on the van.
NAME = 'BOUNCE CLUB'


def font(size, heavy=True):
    if not os.path.exists(AVENIR):
        return ImageFont.truetype(INTER.format('ExtraBold' if heavy else 'Medium'), size)
    return ImageFont.truetype(AVENIR, size, index=8 if heavy else 2)


def logo(d, cx, cy, size, ink, width=None):
    """The game's name, a teal slash, and a small raised TV. Shrinks to fit width."""
    if width:
        full = font(size)
        total = d.textlength(NAME, font=full) + size * 0.44 + d.textlength('TV', font=font(int(size * 0.5)))
        size = min(size, int(size * width / total))
    f, small = font(size), font(int(size * 0.5))
    w = d.textlength(NAME, font=f)
    gap, slash = size * 0.14, size * 0.3
    total = w + gap + slash + d.textlength('TV', font=small)
    x = cx - total / 2
    d.text((x, cy), NAME, font=f, fill=ink, anchor='lm')
    x += w + gap
    t = size * 0.11
    top, bot = cy - size * 0.42, cy + size * 0.42
    d.polygon([(x, top), (x + t, top), (x + slash, bot), (x + slash - t, bot)], fill=TEAL)
    d.text((x + slash * 0.75, cy - size * 0.22), 'TV', font=small, fill=ink, anchor='lm')


def livery():
    k = 2  # supersample
    im = Image.new('RGB', (1024 * k, 1024 * k), CHARCOAL)
    d = ImageDraw.Draw(im)

    def box(x0, y0, x1, y1, fill):
        d.rectangle([x0 * k, y0 * k, x1 * k - 1, y1 * k - 1], fill=fill)

    # Side panel, 1024 x 480.
    box(0, 0, 1024, 480, BODY)
    box(0, 372, 1024, 480, CHARCOAL)
    box(0, 360, 1024, 372, TEAL)
    line = tuple(int(c * 0.72) for c in BODY)
    d.rounded_rectangle([22 * k, 20 * k, 1002 * k, 336 * k], 18 * k, outline=line, width=3 * k)
    logo(d, 512 * k, 128 * k, 150 * k, CHARCOAL, width=900 * k)
    # High enough to clear the rear wheel arch.
    y = 254
    d.rounded_rectangle([236 * k, (y - 34) * k, 416 * k, (y + 34) * k], 10 * k, fill=RED)
    d.ellipse([253 * k, (y - 11) * k, 275 * k, (y + 11) * k], fill=CREAM)
    d.text((342 * k, y * k), 'LIVE', font=font(52 * k), fill=CREAM, anchor='mm')
    d.text((438 * k, y * k), 'BROADCAST', font=font(58 * k, False), fill=CHARCOAL, anchor='lm')

    # Dish face, 400 x 400 at (16, 496).
    box(0, 480, 432, 912, DISH)
    logo(d, 216 * k, 634 * k, 52 * k, CREAM, width=380 * k)

    # Drilled roof rail, 576 x 40 at (440, 496).
    box(432, 480, 1024, 552, STEEL)
    for i in range(24):
        x, y = (452 + i * 24) * k, 516 * k
        d.ellipse([x - 7 * k, y - 7 * k, x + 7 * k, y + 7 * k], fill=CHARCOAL)

    # Swatches, 64 px each from (448, 576). Order is SWATCH in tv_van_blender.py.
    for i, c in enumerate([CHARCOAL, STEEL, BODY, DISH, RED, ORANGE, TEAL]):
        box(448 + i * 64, 576, 512 + i * 64, 640, c)
    im.resize((1024, 1024), Image.LANCZOS).save(
        os.path.join(TEX, 'tv_van_livery.webp'), quality=94, method=6)


if __name__ == '__main__':
    body()
    livery()
