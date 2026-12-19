"""Run after bridge_blender.py: leaves one copy of the bridge textures, in stone_bridge.glb.

    uv run --with pillow python scripts/bridge_share_textures.py

Blender puts all six images in both models. buildWorld.js dresses the tall bridge in the stone
bridge's materials, so tall_bridge.glb keeps only its geometry and material names. The road's normal
map comes from ambientCG at near-lossless quality and is packed again. Safe to run twice.
"""
import io
import json
import os
import struct

from PIL import Image

MODELS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public', 'models')
NORMAL_QUALITY = 88
# Larger than this means it has not been packed yet.
NORMAL_LIMIT = 1_200_000


def read(path):
    data = open(path, 'rb').read()
    size = struct.unpack('<I', data[12:16])[0]
    return json.loads(data[20:20 + size]), data[28 + size:]


def write(path, gltf, views):
    """views: the bytes of each buffer view, or None for one that goes."""
    body = bytearray()
    moved = {}
    kept = []
    for i, (view, chunk) in enumerate(zip(gltf['bufferViews'], views)):
        if chunk is None:
            continue
        body += b'\0' * (-len(body) % 4)
        moved[i] = len(kept)
        kept.append({**view, 'byteOffset': len(body), 'byteLength': len(chunk)})
        body += chunk
    body += b'\0' * (-len(body) % 4)
    gltf['bufferViews'] = kept
    gltf['buffers'] = [{'byteLength': len(body)}]
    for item in gltf['accessors'] + gltf.get('images', []):
        item['bufferView'] = moved[item['bufferView']]
    head = json.dumps(gltf, separators=(',', ':')).encode()
    head += b' ' * (-len(head) % 4)
    with open(path, 'wb') as out:
        out.write(struct.pack('<4sII', b'glTF', 2, 28 + len(head) + len(body)))
        out.write(struct.pack('<I4s', len(head), b'JSON') + head)
        out.write(struct.pack('<I4s', len(body), b'BIN\0') + body)


def slices(gltf, body):
    return [body[v.get('byteOffset', 0):][:v['byteLength']] for v in gltf['bufferViews']]


def pack_normal(path):
    gltf, body = read(path)
    views = slices(gltf, body)
    for image in gltf['images']:
        i = image['bufferView']
        if 'Road' in image['name'] and 'Normal' in image['name'] and len(views[i]) > NORMAL_LIMIT:
            out = io.BytesIO()
            Image.open(io.BytesIO(views[i])).convert('RGB').save(out, 'JPEG', quality=NORMAL_QUALITY, subsampling=0, optimize=True)
            views[i] = out.getvalue()
    write(path, gltf, views)


def strip(path):
    gltf, body = read(path)
    views = slices(gltf, body)
    for image in gltf.pop('images', []):
        views[image['bufferView']] = None
    gltf.pop('textures', None)
    gltf.pop('samplers', None)
    gltf['materials'] = [{'name': m['name'], 'doubleSided': True} for m in gltf['materials']]
    write(path, gltf, views)


pack_normal(os.path.join(MODELS, 'stone_bridge.glb'))
strip(os.path.join(MODELS, 'tall_bridge.glb'))
for name in ('stone_bridge.glb', 'tall_bridge.glb'):
    print(name, os.path.getsize(os.path.join(MODELS, name)) // 1000, 'KB')
