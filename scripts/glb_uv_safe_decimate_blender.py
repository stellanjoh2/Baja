"""Thins bought models that have no build script (food truck, yacht) with uv_safe_decimate.py.

Geometry is read straight from the untouched source in originals/models, thinned, and written into
the full-size game file, so every byte that is not geometry (KTX2 textures, materials, nodes, names)
stays as it was. Each kept corner is one of the source's own vertices, copied byte for byte with
its position, normal, tangent and UV: nothing is re-made, only fewer of them are used. Vertices on
the bounding box are kept, so the game's Box3-based sizing and placement do not move.

Run headless (names default to all in MODELS):
    Blender -b --factory-startup --python prototype/scripts/glb_uv_safe_decimate_blender.py -- [name ...] [--out DIR]
then `python3 scripts/shrink_textures.py`, which stores the new full-size file and ships 256 px.
Without --out the result goes to public/models/<name>.glb.
"""
import json
import os
import struct
import sys

import bmesh
import bpy
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import uv_safe_decimate  # noqa: E402

ROOT = os.path.normpath(os.path.join(HERE, '..'))
# tol: how far (source units, centimeters here) the surface may move at any point of the original,
# turn: how far a normal may turn, degrees. Both models are in centimeters under a 0.01 node.
MODELS = {
    # Parked roadside at 1.44x (foodTruck.js SCALE): 2 cm here is under 3 cm in the game. 13,816 -> 10,068
    # tris; renders at 2 and 3 cm matched the source close up (2026-12-22). tv_van_blender.py uses the same.
    'stylized_food_truck': dict(src='originals/models/stylized_food_truck.glb', tol=2.0, turn=12.0),
    # Moored offshore at 1.75x (yacht.js LENGTH 70 m from 40 m): 3 cm here is about 5 cm in the game.
    # 8,534 -> 7,782 tris. Almost every vertex sits on a UV seam of the baked normal map, so little can go.
    'yacht': dict(src='originals/models/yacht.glb', tol=3.0, turn=15.0),
}

CT = {5126: np.float32, 5123: np.uint16, 5125: np.uint32, 5121: np.uint8, 5122: np.int16}
NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}


def parse(path):
    with open(path, 'rb') as f:
        data = f.read()
    n = struct.unpack('<I', data[12:16])[0]
    return json.loads(data[20:20 + n]), data[28 + n:]


def accessor(gltf, body, i):
    a = gltf['accessors'][i]
    v = gltf['bufferViews'][a['bufferView']]
    dt = np.dtype(CT[a['componentType']])
    k = NC[a['type']]
    off = v.get('byteOffset', 0) + a.get('byteOffset', 0)
    stride = v.get('byteStride', dt.itemsize * k)
    rows = np.frombuffer(body, np.uint8, count=stride * (a['count'] - 1) + dt.itemsize * k, offset=off)
    rows = np.lib.stride_tricks.as_strided(rows, (a['count'], dt.itemsize * k), (stride, 1)).copy()
    return rows.view(dt).reshape(a['count'], k)


def thin(name, prim_attrs, tri, tol, turn):
    """Returns the new triangles as indices into the source vertex arrays."""
    pos, nor, uv = prim_attrs['POSITION'], prim_attrs['NORMAL'], prim_attrs['TEXCOORD_0']
    tan = prim_attrs.get('TANGENT')
    weld, at = np.unique(pos, axis=0, return_inverse=True)
    at = at.reshape(-1)
    corners = at[tri]
    flat = (corners[:, 0] == corners[:, 1]) | (corners[:, 1] == corners[:, 2]) | (corners[:, 0] == corners[:, 2])
    # Corners that match in position, UV and normal but not in tangent (a mirrored-UV seam) would let
    # the cut hand one side's tangent to the other: those points are held.
    held = set()
    if tan is not None:
        seen = {}
        for i in range(len(pos)):
            key = (at[i], *uv[i].tolist(), *nor[i].tolist())
            if key in seen and not np.array_equal(tan[seen[key]], tan[i]):
                held.add(int(at[i]))
            seen.setdefault(key, i)
    lo, hi = weld.min(0), weld.max(0)
    span = (hi - lo).max()

    bm = bmesh.new()
    verts = [bm.verts.new(p.tolist()) for p in weld]
    src = bm.loops.layers.int.new('src')
    uvl = bm.loops.layers.uv.new('UVMap')
    kept_aside = []
    for t, (a, b, c) in enumerate(corners):
        if flat[t]:
            continue
        try:
            f = bm.faces.new((verts[a], verts[b], verts[c]))
        except ValueError:
            # A second face over the same three points: left as it is, its points held.
            kept_aside.append(tri[t])
            held.update((int(a), int(b), int(c)))
            continue
        for loop, s in zip(f.loops, tri[t]):
            loop[src] = int(s)
            loop[uvl].uv = (float(uv[s][0]), float(uv[s][1]))
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    sources = np.zeros(len(me.loops), np.int64)
    me.attributes['src'].data.foreach_get('value', sources)
    me.normals_split_custom_set([nor[s].tolist() for s in sources])
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)

    eps = span * 1e-5

    def keep(v):
        return v.index in held or any(abs(v.co[i] - lo[i]) < eps or abs(v.co[i] - hi[i]) < eps for i in range(3))

    before, after = uv_safe_decimate.decimate(obj, tol, turn, keep=keep)
    sources = np.zeros(len(me.loops), np.int64)
    me.attributes['src'].data.foreach_get('value', sources)
    out = []
    for p in me.polygons:
        assert p.loop_total == 3
        out.append(sources[p.loop_start:p.loop_start + 3])
    out = np.array(out + kept_aside, np.int64).reshape(-1, 3)
    print(f'THIN {name}: {len(tri)} tris ({int(flat.sum())} flat dropped, {len(kept_aside)} doubled kept, '
          f'{len(held)} points held) -> {len(out)}')
    return out


def write(gltf, body, new_geometry, path):
    """New GLB: images' bytes copied; a mesh in new_geometry gets the source's vertices it uses."""
    views, packed, accessors = [], bytearray(), []

    def add_view(data, target=None):
        packed.extend(b'\0' * (-len(packed) % 4))
        v = {'buffer': 0, 'byteOffset': len(packed), 'byteLength': len(data)}
        if target:
            v['target'] = target
        packed.extend(data)
        views.append(v)
        return len(views) - 1

    def add_accessor(arr, like, target, bounds=False):
        a = {'bufferView': add_view(arr.astype(CT[like['componentType']]).tobytes(), target),
             'componentType': like['componentType'], 'count': len(arr), 'type': like['type']}
        if like.get('normalized'):
            a['normalized'] = True
        if bounds:
            a['min'], a['max'] = arr.min(0).tolist(), arr.max(0).tolist()
        accessors.append(a)
        return len(accessors) - 1

    for image in gltf.get('images', []):
        v = gltf['bufferViews'][image['bufferView']]
        image['bufferView'] = add_view(body[v.get('byteOffset', 0):v.get('byteOffset', 0) + v['byteLength']])
    for m in gltf['meshes']:
        for k, p in enumerate(m['primitives']):
            attrs = {a: accessor(gltf, body, i) for a, i in p['attributes'].items()}
            tri = accessor(gltf, body, p['indices']).reshape(-1, 3).astype(np.int64)
            new = new_geometry.get((m['name'], k))
            if new is not None:
                src_attrs, new_tri = new
                assert set(src_attrs) == set(attrs), m['name']
                used, tri = np.unique(new_tri, return_inverse=True)
                tri = tri.reshape(-1, 3)
                attrs = {a: arr[used] for a, arr in src_attrs.items()}
            p['attributes'] = {a: add_accessor(arr, gltf['accessors'][p['attributes'][a]], 34962, a == 'POSITION')
                               for a, arr in attrs.items()}
            like = {'componentType': 5123 if tri.max() < 65535 else 5125, 'type': 'SCALAR'}
            p['indices'] = add_accessor(tri.reshape(-1), like, 34963)
    gltf['accessors'], gltf['bufferViews'] = accessors, views
    packed.extend(b'\0' * (-len(packed) % 4))
    gltf['buffers'] = [{'byteLength': len(packed)}]
    head = json.dumps(gltf, separators=(',', ':')).encode()
    head += b' ' * (-len(head) % 4)
    with open(path, 'wb') as f:
        f.write(struct.pack('<4sII', b'glTF', 2, 28 + len(head) + len(packed)) + struct.pack('<I4s', len(head), b'JSON')
                + head + struct.pack('<I4s', len(packed), b'BIN\0') + bytes(packed))


def main():
    args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    out_dir = None
    if '--out' in args:
        out_dir = args[args.index('--out') + 1]
        del args[args.index('--out'):args.index('--out') + 2]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for name in args or list(MODELS):
        cfg = MODELS[name]
        src_gltf, src_body = parse(os.path.join(ROOT, cfg['src']))
        # Full-size game file: its textures are the ones shrink_textures.py ships from. Its geometry
        # is replaced whole (from the source), so running this again starts from the source again.
        target = os.path.join(ROOT, 'originals', 'full_size_public', 'models', f'{name}.glb')
        gltf, body = parse(target)
        new = {}
        for m in src_gltf['meshes']:
            for k, p in enumerate(m['primitives']):
                attrs = {a: accessor(src_gltf, src_body, i) for a, i in p['attributes'].items()}
                tri = accessor(src_gltf, src_body, p['indices']).reshape(-1, 3).astype(np.int64)
                new[(m['name'], k)] = (attrs, thin(m['name'], attrs, tri, cfg['tol'], cfg['turn']))
        path = os.path.join(out_dir or os.path.join(ROOT, 'public', 'models'), f'{name}.glb')
        write(gltf, body, new, path)
        print(f'THIN {name}: wrote {path} {os.path.getsize(path) / 1e6:.2f} MB')


main()
