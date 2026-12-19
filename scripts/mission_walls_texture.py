"""The mission church's main walls: ambientCG's Bricks008 (CC0), with its occlusion baked into the color.

Brought to a bright, neutral average, so src/mission.js can tint it. Run from prototype/:
uv run --with pillow --with numpy python scripts/mission_walls_texture.py
"""
import os

import numpy as np
from PIL import Image

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SRC = os.path.join(ROOT, 'originals', 'textures', 'mission', 'Bricks008_1K-JPG_')
OUT = os.path.join(ROOT, 'public', 'textures', 'mission')
# Average color to land on, linear.
MEAN = 0.6
# How hard the joints darken.
OCCLUSION = 1.3

srgb = np.asarray(Image.open(SRC + 'Color.jpg').convert('RGB'), dtype=np.float64) / 255
lin = np.where(srgb <= 0.04045, srgb / 12.92, ((srgb + 0.055) / 1.055) ** 2.4)
ao = np.asarray(Image.open(SRC + 'AmbientOcclusion.jpg').convert('L'), dtype=np.float64) / 255
lin *= ao[..., None] ** OCCLUSION
lin = np.clip(lin * (MEAN / lin.mean(axis=(0, 1))), 0, 1)
out = np.where(lin <= 0.0031308, lin * 12.92, 1.055 * lin ** (1 / 2.4) - 0.055)
Image.fromarray((out * 255 + 0.5).astype(np.uint8)).save(os.path.join(OUT, 'walls_color.jpg'), quality=82)
Image.open(SRC + 'NormalGL.jpg').convert('RGB').save(os.path.join(OUT, 'walls_normal.jpg'), quality=80)
for name in ('walls_color.jpg', 'walls_normal.jpg'):
    print(f'MISSION {name} {os.path.getsize(os.path.join(OUT, name)) / 1e3:.0f} KB')
