"""The game's one wood: ambientCG's Wood019 (CC0), cut to 512 px and lightened a little.

Its growth lines are softened so boards don't read as striped. Grain runs along U.
src/wood.js puts it on everything wooden. Run from prototype/: python3 scripts/wood_texture.py
"""
import os

import numpy as np
from PIL import Image, ImageFilter

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SRC = os.path.join(ROOT, 'originals', 'textures', 'wood', 'Wood019_1K-JPG_Color.jpg')
OUT = os.path.join(ROOT, 'public', 'textures', 'wood_color.jpg')
SIZE = 512
# Average color to land on, linear.
MEAN = np.array([0.36, 0.17, 0.07])
# Share of the fine lines to take out.
SOFTEN = 0.35

full = Image.open(SRC).convert('RGB')
w, h = full.size
# Blur a 3x3 tiling and cut the middle, so the result still tiles.
tiled = Image.new('RGB', (w * 3, h * 3))
for i in range(9):
    tiled.paste(full, (w * (i % 3), h * (i // 3)))
blurred = tiled.filter(ImageFilter.GaussianBlur(14)).crop((w, h, w * 2, h * 2))
mixed = Image.blend(full, blurred, SOFTEN).resize((SIZE, SIZE), Image.LANCZOS)
srgb = np.asarray(mixed, dtype=np.float64) / 255
lin = np.where(srgb <= 0.04045, srgb / 12.92, ((srgb + 0.055) / 1.055) ** 2.4)
lin = np.clip(lin * (MEAN / lin.mean(axis=(0, 1))), 0, 1)
out = np.where(lin <= 0.0031308, lin * 12.92, 1.055 * lin ** (1 / 2.4) - 0.055)
Image.fromarray((out * 255 + 0.5).astype(np.uint8)).save(OUT, quality=88)
print(f'WOOD {os.path.getsize(OUT) / 1e3:.0f} KB, mean sRGB', (out.mean(axis=(0, 1)) * 255).round())
