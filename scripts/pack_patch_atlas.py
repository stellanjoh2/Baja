"""Packs color-only ground patches side by side into patch_atlas_color.jpg.

Left half: gravel_color (Ground062S). Right half: wear_color (Ground089, the driven-in
line on the inside of turns). One texture binding for both keeps the ground shader at
WebGPU's 16 sampled textures. Run from prototype/: python3 scripts/pack_patch_atlas.py
"""
import os

from PIL import Image

GROUND = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public', 'textures', 'ground')
SIZE = 1024

halves = [Image.open(os.path.join(GROUND, f'{name}_color.jpg')).convert('RGB').resize((SIZE, SIZE), Image.LANCZOS) for name in ['gravel', 'wear']]
atlas = Image.new('RGB', (SIZE * 2, SIZE))
for i, half in enumerate(halves):
    atlas.paste(half, (i * SIZE, 0))
atlas.save(os.path.join(GROUND, 'patch_atlas_color.jpg'), quality=92)
