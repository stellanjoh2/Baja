"""Packs each ground layer's normal (R, G) and roughness (B) into one <name>_nr.jpg.

The ground shader rebuilds the normal's Z from X and Y, which keeps it under WebGPU's
16 sampled textures per fragment stage. Run from prototype/: python3 scripts/pack_ground_maps.py
"""
import os

from PIL import Image

GROUND = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public', 'textures', 'ground')

for name in ['desert', 'dirt', 'sand', 'cleansand', 'asphalt']:
    normal = Image.open(os.path.join(GROUND, f'{name}_normal.jpg')).convert('RGB')
    rough = Image.open(os.path.join(GROUND, f'{name}_rough.jpg')).convert('L').resize(normal.size)
    r, g, _ = normal.split()
    Image.merge('RGB', (r, g, rough)).save(os.path.join(GROUND, f'{name}_nr.jpg'), quality=95)
