"""Packs the drivers' pictures tighter without changing a pixel: PNG to lossless WebP inside the models.

    python3 scripts/pack_driver_textures.py

Run it after driver_body_blender.py or driver_head_blender.py. They stay 512 px, as the faces are seen close up in the pits.
Needs Pillow and numpy. A model whose pictures are WebP already is left alone.
"""
import io
import json
import os
import struct
from glob import glob

import numpy as np
from PIL import Image

MODELS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public', 'models')


def pack(data):
    size = struct.unpack('<I', data[12:16])[0]
    gltf, body = json.loads(data[20:20 + size]), data[28 + size:]
    views = [body[v.get('byteOffset', 0):][:v['byteLength']] for v in gltf['bufferViews']]
    done = set()
    for i, image in enumerate(gltf.get('images', [])):
        if image['mimeType'] != 'image/png':
            continue
        picture = Image.open(io.BytesIO(views[image['bufferView']]))
        out = io.BytesIO()
        # exact: the alpha marks paint, so the color under it counts.
        picture.save(out, 'WEBP', lossless=True, exact=True, quality=100, method=6)
        if not np.array_equal(np.asarray(picture), np.asarray(Image.open(io.BytesIO(out.getvalue())))):
            raise SystemExit('the packed picture differs, stopped')
        views[image['bufferView']] = out.getvalue()
        image['mimeType'] = 'image/webp'
        done.add(i)
    if not done:
        return None
    for texture in gltf['textures']:
        if texture.get('source') in done:
            texture['extensions'] = {**texture.get('extensions', {}), 'EXT_texture_webp': {'source': texture.pop('source')}}
    for key in ('extensionsUsed', 'extensionsRequired'):
        gltf[key] = sorted({*gltf.get(key, []), 'EXT_texture_webp'})
    packed = bytearray()
    for view, chunk in zip(gltf['bufferViews'], views):
        packed += b'\0' * (-len(packed) % 4)
        view['byteOffset'], view['byteLength'] = len(packed), len(chunk)
        packed += chunk
    packed += b'\0' * (-len(packed) % 4)
    gltf['buffers'] = [{'byteLength': len(packed)}]
    head = json.dumps(gltf, separators=(',', ':')).encode()
    head += b' ' * (-len(head) % 4)
    return (struct.pack('<4sII', b'glTF', 2, 28 + len(head) + len(packed)) + struct.pack('<I4s', len(head), b'JSON')
            + head + struct.pack('<I4s', len(packed), b'BIN\0') + bytes(packed))


for path in sorted(glob(os.path.join(MODELS, 'driver_*.glb'))):
    with open(path, 'rb') as f:
        before = f.read()
    after = pack(before)
    if after:
        with open(path, 'wb') as f:
            f.write(after)
        print(f'{os.path.basename(path)}: {len(before) // 1000} -> {len(after) // 1000} KB')
