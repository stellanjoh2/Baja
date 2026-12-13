"""Packs each ground layer's normal (R, G) and roughness (B) into one <name>_nr.jpg.

The ground shader rebuilds the normal's Z from X and Y, which keeps it under WebGPU's
16 sampled textures per fragment stage. Run from prototype/: python3 scripts/pack_ground_maps.py
"""
import os

from PIL import Image

GROUND = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public', 'textures', 'ground')

for name in ['desert', 'dirt', 'sand', 'cleansand', 'asphalt', 'gravel', 'roadgravel']:
    normal_path = os.path.join(GROUND, f'{name}_normal.jpg')
    rough_path = os.path.join(GROUND, f'{name}_rough.jpg')
    if not (os.path.exists(normal_path) and os.path.exists(rough_path)):
        continue
    normal = Image.open(normal_path).convert('RGB')
    rough = Image.open(rough_path).convert('L').resize(normal.size)
    r, g, _ = normal.split()
    Image.merge('RGB', (r, g, rough)).save(os.path.join(GROUND, f'{name}_nr.jpg'), quality=95)
