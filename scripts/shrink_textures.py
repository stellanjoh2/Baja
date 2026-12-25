"""Makes the small textures the game ships with, and keeps the full-size files.

    python3 scripts/shrink_textures.py          # longest side 256 px
    python3 scripts/shrink_textures.py 512      # another size, made from the full-size files again

Run it last, after changing a texture or model (and after compress_textures.py for the ones that go
through it). Needs Pillow and numpy.

Full-size files: originals/full_size_public, in the same folders as in public. Never edit those.
shrunk.json there remembers what this script wrote, so a file in public that has changed since is
taken as a new full-size file and replaces the stored one; that one is kept too, with its date.

KTX2 textures hold their own smaller versions (mipmaps), so the large ones are only dropped, with no
new encoding. Other pictures are averaged down in linear light, as the graphics card does.
"""
import hashlib
import io
import json
import os
import shutil
import struct
import sys
import time
from glob import glob

import numpy as np
from PIL import Image

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
PUBLIC = os.path.join(ROOT, 'public')
FULL = os.path.join(ROOT, 'originals', 'full_size_public')
NOTES = os.path.join(FULL, 'shrunk.json')
LIMIT = int(sys.argv[1]) if len(sys.argv) > 1 else 256
# Files that may stay larger: the arch has small print that has to be readable, and one texture
# covers the fishing boat's whole 25 m hull, name boards included. The drivers' faces are seen close up in the pits.
LARGER = {'models/start_arch.glb': 1024, 'models/fishing_boat2.glb': 1024,
          **{f'models/{os.path.basename(p)}': 512 for p in glob(os.path.join(PUBLIC, 'models', 'driver_*.glb'))}}
# Files that are always smaller, whatever the size asked for: only ever seen tiny.
SMALLER = {'models/butterflies.glb': 64}
# The .jpg files next to .ktx2 ones are sources the game doesn't load, so they are not listed.
FILES = ['*.glb', 'models/*.glb', 'textures/**/*.ktx2', 'textures/billboards/*.jpg',
         'textures/lens-flare/*.png', 'textures/vfx/*.*', 'textures/vista/*.png']


def drops(width, height, limit, block=1):
    """How many times to halve."""
    n = 0
    while max(width, height) > limit:
        if (width >> 1) % block or (height >> 1) % block:
            raise SystemExit(f'{width}x{height}: can not be halved further')
        width, height, n = max(1, width >> 1), max(1, height >> 1), n + 1
    return n


def shrink_ktx2(data, limit):
    head = list(struct.unpack('<9I', data[12:48]))
    width, height, levels = head[2], head[3], head[7]
    n = drops(width, height, limit, 4)
    if not n:
        return None
    if n >= levels:
        raise SystemExit('KTX2 without enough mipmaps')
    head[2], head[3], head[7] = width >> n, height >> n, levels - n
    dfd_at, dfd_size, kvd_at, kvd_size, sgd_at, sgd_size = struct.unpack('<4I2Q', data[48:80])
    if sgd_size or head[8] != 2:
        raise SystemExit('only KTX2 with zstd is handled')
    index = [struct.unpack('<3Q', data[80 + 24 * i:104 + 24 * i]) for i in range(levels)][n:]
    start = 80 + 24 * len(index)
    tail = data[dfd_at:dfd_at + dfd_size] + data[kvd_at:kvd_at + kvd_size]
    body, at, places = b'', start + len(tail), [None] * len(index)
    for i in reversed(range(len(index))):  # smallest first, as the format asks
        offset, size, unpacked = index[i]
        places[i] = struct.pack('<3Q', at + len(body), size, unpacked)
        body += data[offset:offset + size]
    return (data[:12] + struct.pack('<9I', *head)
            + struct.pack('<4I2Q', start, dfd_size, start + dfd_size if kvd_size else 0, kvd_size, 0, 0)
            + b''.join(places) + tail + body)


def shrink_picture(data, limit, color):
    picture = Image.open(io.BytesIO(data))
    n = drops(*picture.size, limit)
    if not n:
        return None
    kind = picture.format
    alpha = picture.mode in ('RGBA', 'LA') or 'transparency' in picture.info
    a = np.asarray(picture.convert('RGBA' if alpha else 'RGB')).astype(np.float64) / 255
    rgb = a[..., :3]
    if color:
        a[..., :3] = np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4)
    for _ in range(n):
        a = a[:a.shape[0] // 2 * 2, :a.shape[1] // 2 * 2]
        a = (a[::2, ::2] + a[1::2, ::2] + a[::2, 1::2] + a[1::2, 1::2]) / 4
    rgb = a[..., :3]
    if color:
        a[..., :3] = np.where(rgb <= 0.0031308, rgb * 12.92, 1.055 * rgb ** (1 / 2.4) - 0.055)
    small = Image.fromarray(np.round(a * 255).clip(0, 255).astype(np.uint8))
    out = io.BytesIO()
    # exact: keeps the color under see-through pixels, which otherwise shows as a dark rim on leaves.
    options = {'JPEG': {'quality': 95, 'subsampling': 0}, 'PNG': {'optimize': True},
               'WEBP': {'lossless': True, 'exact': True, 'method': 6}}[kind]
    small.save(out, kind, **options)
    return out.getvalue()


def shrink_image(data, limit, color):
    return shrink_ktx2(data, limit) if data[1:4] == b'KTX' else shrink_picture(data, limit, color)


def shrink_model(data, limit):
    size = struct.unpack('<I', data[12:16])[0]
    gltf, body = json.loads(data[20:20 + size]), data[28 + size:]
    images = gltf.get('images', [])
    if not images:
        return None
    views = [body[v.get('byteOffset', 0):][:v['byteLength']] for v in gltf['bufferViews']]

    colors = set()
    for material in gltf.get('materials', []):
        for slot in (material.get('pbrMetallicRoughness', {}).get('baseColorTexture'), material.get('emissiveTexture')):
            if slot:
                texture = gltf['textures'][slot['index']]
                sources = [e['source'] for e in texture.get('extensions', {}).values() if 'source' in e]
                colors.update(sources or [texture['source']])

    changed = False
    for i, image in enumerate(images):
        small = shrink_image(views[image['bufferView']], limit, i in colors)
        if small:
            views[image['bufferView']] = small
            changed = True
    if not changed:
        return None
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


def digest(data):
    return hashlib.sha256(data).hexdigest()


def read(path):
    with open(path, 'rb') as f:
        return f.read()


def main():
    os.makedirs(FULL, exist_ok=True)
    notes = json.loads(read(NOTES)) if os.path.exists(NOTES) else {}
    before = after = count = 0
    for path in sorted({p for g in FILES for p in glob(os.path.join(PUBLIC, g), recursive=True)}):
        name = os.path.relpath(path, PUBLIC)
        stored = os.path.join(FULL, name)
        current = read(path)
        ours = notes.get(name) == digest(current)
        source = read(stored) if ours else current
        limit = SMALLER.get(name) or max(LIMIT, LARGER.get(name, 0))
        small = shrink_model(source, limit) if name.endswith('.glb') else shrink_image(source, limit, not name.endswith('.ktx2'))
        if not small and not ours:
            continue
        if not ours:
            os.makedirs(os.path.dirname(stored), exist_ok=True)
            if os.path.exists(stored) and read(stored) != current:
                base, extension = os.path.splitext(stored)
                os.rename(stored, f'{base}.{time.strftime("%Y-%m-%d_%H%M%S")}{extension}')
            shutil.copy2(path, stored)
            if read(stored) != current:
                raise SystemExit(f'{name}: the stored copy differs, stopped')
        result = small or source
        with open(path, 'wb') as out:
            out.write(result)
        notes[name] = digest(result)
        with open(NOTES, 'w') as out:
            json.dump(notes, out, indent=1, sort_keys=True)
        before, after, count = before + len(source), after + len(result), count + 1
        print(f'{name}: {len(source) // 1000} -> {len(result) // 1000} KB')
    print(f'{count} files: {before / 1e6:.1f} -> {after / 1e6:.1f} MB')


main()
