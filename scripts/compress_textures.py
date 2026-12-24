"""Turns textures into KTX2, which stays compressed in graphics memory.

    KTX=/path/to/ktx python3 scripts/compress_textures.py

ktx comes with Khronos' KTX-Software: https://github.com/KhronosGroup/KTX-Software/releases
Python needs Pillow. Run it after changing any texture or model listed here.

A plain texture takes 4 bytes per pixel in graphics memory however small its file is: 89 MB at
4096 px with mipmaps, 5.6 MB at 1024 px. Compressed it takes a quarter. UASTC is the larger of the
two KTX2 modes; the small one (ETC1S) visibly smears the normal maps.

Models: the versions with their first textures are in originals/models/full_size_textures. A model
in public/models without KTX2 inside is a new build, so it is copied there first.
Run scripts/shrink_textures.py afterwards: it makes the 256 px versions the game ships with.
Loose textures: the .ktx2 goes next to the .jpg, and the game loads the .ktx2 (src/loaders.js).
"""
import io
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from glob import glob

from PIL import Image

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
PUBLIC = os.path.join(ROOT, 'public')
SOURCE = os.path.join(ROOT, 'originals', 'models', 'full_size_textures')
KTX = os.environ.get('KTX', 'ktx')
JOBS = 4

# Model, and the longest side its textures may have in pixels.
# Left out on purpose: the plane (its picture changes too much) and the parked cars, which are recolored by matching exact
# texture colors and share one set of pictures (src/parkedCars.js).
MODELS = {
    'baja_truck.glb': 4096,
    'models/start_arch.glb': 4096,
    'models/stone_bridge.glb': 1024,
    'models/game_ready_free_inflatable_rings.glb': 512,
    'models/stylized_food_truck.glb': 1024,
    'models/tv_van.glb': 1024,
    'models/jetski_red_low_poly_cel_shaded.glb': 2048,
    'models/cacti.glb': 1024,
    'models/canyon_boulder.glb': 1024,
    'models/fishing_boat2.glb': 1024,
    'models/yacht.glb': 1024,
    'models/rocks_small.glb': 1024,
    'models/tanku_rocks.glb': 1024,
    'models/lighthouse.glb': 1024,
    'models/butterflies.glb': 1024,
    'models/palms.glb': 1024,
    'models/plants.glb': 1024,
    'models/seagulls_animated.glb': 1024,
    'models/beach_kit.glb': 1024,
    'models/hot_air_balloon_low_poly.glb': 1024,
}
# Images in them that stay plain, by number: the leaf cut-outs, whose edges and colors suffer, and the leaves' normals.
PLAIN = {'models/palms.glb': {1}, 'models/plants.glb': {0, 1, 4}}
# Averaged down as shrink_textures.py does it, so they look as they did before they were compressed.
BOX = {'models/palms.glb', 'models/plants.glb', 'models/seagulls_animated.glb', 'models/beach_kit.glb',
       'models/hot_air_balloon_low_poly.glb'}
LOOSE = ['ground/*.jpg', 'mission/*.jpg', 'roof/*.jpg', 'wood_color.jpg', 'water/waternormals.jpg']


def encode(picture, srgb, box=False):
    if any(s % 4 for s in picture.size):
        raise SystemExit(f'{picture.size}: sides must be multiples of 4')
    with tempfile.TemporaryDirectory() as tmp:
        png, ktx = os.path.join(tmp, 'a.png'), os.path.join(tmp, 'a.ktx2')
        picture.convert('RGB').save(png, compress_level=1)
        subprocess.run([
            KTX, 'create', '--format', 'R8G8B8_SRGB' if srgb else 'R8G8B8_UNORM',
            '--assign-tf', 'srgb' if srgb else 'linear', '--assign-primaries', 'bt709' if srgb else 'none',
            '--generate-mipmap', '--mipmap-wrap', 'wrap', *(['--mipmap-filter', 'box'] if box else []),
            '--encode', 'uastc', '--uastc-quality', '2', '--zstd', '19', png, ktx,
        ], check=True)
        return open(ktx, 'rb').read()


def read(path):
    data = open(path, 'rb').read()
    size = struct.unpack('<I', data[12:16])[0]
    return json.loads(data[20:20 + size]), data[28 + size:]


def texture_source(texture):
    for extension in texture.get('extensions', {}).values():
        if 'source' in extension:
            return extension['source']
    return texture['source']


# Images that hold colors. The rest are normals, roughness and other plain numbers.
def color_images(gltf):
    found = set()
    for material in gltf['materials']:
        for slot in (material.get('pbrMetallicRoughness', {}).get('baseColorTexture'), material.get('emissiveTexture')):
            if slot:
                found.add(texture_source(gltf['textures'][slot['index']]))
    return found


def model(pool, name, limit):
    target = os.path.join(PUBLIC, name)
    source = os.path.join(SOURCE, os.path.basename(name))
    if not any(i['mimeType'] == 'image/ktx2' for i in read(target)[0].get('images', [])):
        shutil.copy2(target, source)
    gltf, body = read(source)
    views = [body[v.get('byteOffset', 0):][:v['byteLength']] for v in gltf['bufferViews']]
    colors = color_images(gltf)

    def convert(i, image):
        picture = Image.open(io.BytesIO(views[image['bufferView']]))
        if max(picture.size) > limit:
            scale = limit / max(picture.size)
            picture = picture.convert('RGB').resize([round(s * scale) for s in picture.size], Image.LANCZOS)
        return encode(picture, i in colors, name in BOX)

    plain = PLAIN.get(name, set())
    results = {i: pool.submit(convert, i, image) for i, image in enumerate(gltf['images']) if i not in plain}

    def finish():
        for i, result in results.items():
            views[gltf['images'][i]['bufferView']] = result.result()
            gltf['images'][i]['mimeType'] = 'image/ktx2'
        for texture in gltf['textures']:
            index = texture_source(texture)
            if index in plain:
                continue
            texture.pop('source', None)
            texture['extensions'] = {'KHR_texture_basisu': {'source': index}}
        webp = any('EXT_texture_webp' in t.get('extensions', {}) for t in gltf['textures'])
        for key in ('extensionsUsed', 'extensionsRequired'):
            gltf[key] = [e for e in gltf.get(key, []) if webp or e != 'EXT_texture_webp'] + ['KHR_texture_basisu']
        packed = bytearray()
        for view, chunk in zip(gltf['bufferViews'], views):
            packed += b'\0' * (-len(packed) % 4)
            view['byteOffset'], view['byteLength'] = len(packed), len(chunk)
            packed += chunk
        packed += b'\0' * (-len(packed) % 4)
        gltf['buffers'] = [{'byteLength': len(packed)}]
        head = json.dumps(gltf, separators=(',', ':')).encode()
        head += b' ' * (-len(head) % 4)
        with open(target, 'wb') as out:
            out.write(struct.pack('<4sII', b'glTF', 2, 28 + len(head) + len(packed)))
            out.write(struct.pack('<I4s', len(head), b'JSON') + head)
            out.write(struct.pack('<I4s', len(packed), b'BIN\0') + packed)
        print(name, os.path.getsize(source) // 1000, '->', os.path.getsize(target) // 1000, 'KB', flush=True)

    return finish


def loose(path):
    target = os.path.splitext(path)[0] + '.ktx2'
    if os.path.exists(target) and os.path.getmtime(target) > os.path.getmtime(path):
        return
    # three.js turns a .jpg upside down while uploading it, and can't do that to compressed data.
    flipped = Image.open(path).transpose(Image.FLIP_TOP_BOTTOM)
    data = encode(flipped, os.path.basename(path).endswith('_color.jpg'))
    with open(target, 'wb') as out:
        out.write(data)
    print(os.path.relpath(path, PUBLIC), os.path.getsize(path) // 1000, '->', len(data) // 1000, 'KB', flush=True)


# Name some models or textures to convert only those.
wanted = sys.argv[1:]
with ThreadPoolExecutor(JOBS) as pool:
    chosen = [(n, l) for n, l in MODELS.items() if not wanted or any(w in n for w in wanted)]
    finishers = [model(pool, n, l) for n, l in chosen]
    paths = [p for g in LOOSE for p in sorted(glob(os.path.join(PUBLIC, 'textures', g)))]
    jobs = [pool.submit(loose, p) for p in paths if not wanted or any(w in p for w in wanted)]
    for finish in finishers:
        finish()
    for job in jobs:
        job.result()
