"""The villas' clay tiles: ambientCG's RoofingTiles014A (CC0), with its occlusion baked into the color.

src/roofs.js lays it out and gives every tile its own shade. Run from prototype/:
uv run --with pillow --with numpy python scripts/roof_texture.py
"""
import os

import numpy as np
from PIL import Image

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SRC = os.path.join(ROOT, 'originals', 'textures', 'roof', 'RoofingTiles014A_1K-JPG_')
OUT = os.path.join(ROOT, 'public', 'textures', 'roof')
# Average color to land on, linear.
MEAN = np.array([0.40, 0.17, 0.095])
# How hard the gaps between the tiles darken.
OCCLUSION = 1.3

srgb = np.asarray(Image.open(SRC + 'Color.jpg').convert('RGB'), dtype=np.float64) / 255
lin = np.where(srgb <= 0.04045, srgb / 12.92, ((srgb + 0.055) / 1.055) ** 2.4)
ao = np.asarray(Image.open(SRC + 'AmbientOcclusion.jpg').convert('L'), dtype=np.float64) / 255
lin *= ao[..., None] ** OCCLUSION
lin = np.clip(lin * (MEAN / lin.mean(axis=(0, 1))), 0, 1)
out = np.where(lin <= 0.0031308, lin * 12.92, 1.055 * lin ** (1 / 2.4) - 0.055)
os.makedirs(OUT, exist_ok=True)
Image.fromarray((out * 255 + 0.5).astype(np.uint8)).save(os.path.join(OUT, 'tiles_color.jpg'), quality=82)
Image.open(SRC + 'NormalGL.jpg').convert('RGB').save(os.path.join(OUT, 'tiles_normal.jpg'), quality=85)
for name in ('tiles_color.jpg', 'tiles_normal.jpg'):
    print(f'ROOF {name} {os.path.getsize(os.path.join(OUT, name)) / 1e3:.0f} KB')
print('ao', ao.min(), ao.mean())
