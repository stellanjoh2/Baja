"""Makes the small butterfly model from the 37 MB original in originals/models/butterflies.glb.

    python3 scripts/butterflies_slim.py
    KTX=originals/tools/ktx-4.4.2/ktx python3 scripts/compress_textures.py butterflies
    python3 scripts/shrink_textures.py

Needs numpy and Pillow. Out comes one shape shared by two nodes, Orange and Blue, each with its own
color texture. Wingspan at rest is 1 unit, level, centered on the origin (Blue stands 1.3 to the side
so the file can be looked at). The flap is one 1 s loop.

Thinning merges a point into a neighbor, cheapest first, so every kept point is one of the
original's. The cost is measured in all flap poses and in UV at once (quadrics in many dimensions),
so neither the flap nor the wing pattern slides.
"""
import heapq
import io
import json
import math
import multiprocessing
import os
import struct
from collections import defaultdict

import numpy as np
from PIL import Image

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
SOURCE = os.path.join(ROOT, 'originals', 'models', 'butterflies.glb')
TARGET = os.path.join(ROOT, 'public', 'models', 'butterflies.glb')
# Triangles to keep in the body (with legs and feelers), the rear and the front wings.
PARTS = [('Body', 56), ('WingsRear', 88), ('WingsFront', 72)]
# The torso, the largest piece of the body, keeps this many. The feelers stay; the legs, which nobody can see, go.
TORSO = 28
TEXTURE = 1024
# How much more the outline counts than the inside: without it a wing loses its tail.
OUTLINE = 12
CREASE = np.cos(np.radians(50))
TYPES = {5126: '<f4', 5123: '<u2', 5125: '<u4'}
SIZES = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3}

with open(SOURCE, 'rb') as f:
    data = f.read()
head = struct.unpack('<I', data[12:16])[0]
gltf, body = json.loads(data[20:20 + head]), data[28 + head:]


def read(i):
    a = gltf['accessors'][i]
    v = gltf['bufferViews'][a['bufferView']]
    kind, n = np.dtype(TYPES[a['componentType']]), SIZES[a['type']]
    at, stride = v.get('byteOffset', 0) + a.get('byteOffset', 0), v.get('byteStride', kind.itemsize * n)
    return np.array([np.frombuffer(body, kind, n, at + k * stride) for k in range(a['count'])])


def cross(p):
    # By hand: np.cross is many times slower on single triangles, and this runs millions of times.
    (ax, ay, az), (bx, by, bz), (cx, cy, cz) = p.tolist()
    ux, uy, uz, vx, vy, vz = bx - ax, by - ay, bz - az, cx - ax, cy - ay, cz - az
    return np.array((uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx))


def thin(mesh, budget):
    prim = gltf['meshes'][mesh]['primitives'][0]
    rest = read(prim['attributes']['POSITION']).astype(float)
    moves = [read(t['POSITION']).astype(float) for t in prim['targets']]
    uv_all = read(prim['attributes']['TEXCOORD_0']).astype(float)
    tri = read(prim['indices']).reshape(-1, 3).astype(int)

    _, first, point = np.unique(np.hstack([rest] + moves).round(3), axis=0, return_index=True, return_inverse=True)
    point = point.reshape(-1)
    poses = np.stack([rest[first]] + [rest[first] + m[first] for m in moves], 1)  # point, pose, xyz
    # Faces as points and UVs, without flat and doubled ones.
    faces, seen = [], set()
    for t in tri:
        p = tuple(point[t])
        if len(set(p)) == 3 and frozenset(p) not in seen:
            seen.add(frozenset(p))
            faces.append([p, [tuple(uv_all[i].round(5)) for i in t]])
    # Closed shells: turn any inside-out one, since only front sides get drawn.
    group = list(range(len(poses)))

    def root(x):
        while group[x] != x:
            group[x] = group[group[x]]
            x = group[x]
        return x
    for p, _ in faces:
        group[root(p[0])] = root(p[1])
        group[root(p[1])] = root(p[2])
    volume = defaultdict(float)
    for p, _ in faces:
        volume[root(p[0])] += np.linalg.det(poses[list(p), 0])
    turned = 0
    for f in faces:
        if volume[root(f[0][0])] < 0:
            f[0], f[1] = f[0][::-1], f[1][::-1]
            turned += 1

    if mesh == 0:
        pieces = defaultdict(set)
        for p, _ in faces:
            pieces[root(p[0])].update(p)
        size_of = defaultdict(int)
        for p, _ in faces:
            size_of[root(p[0])] += 1
        torso = max(size_of, key=size_of.get)
        legs = {k for k, v in pieces.items() if k != torso and poses[list(v), 0][:, 1].min() < poses[list(pieces[torso]), 0][:, 1].min()}
        faces = [f for f in faces if root(f[0][0]) not in legs]
        left, floor = {torso: size_of[torso]}, TORSO
    else:
        # Half for each side, or one wing takes all the cuts.
        left, floor = defaultdict(int), budget // 2
        for p, _ in faces:
            left[root(p[0])] += 1
    span = np.ptp(rest[:, 0])
    count = poses.shape[1]
    flat = np.hstack([poses.reshape(len(poses), -1) / np.sqrt(count)])
    size = flat.shape[1] + 2

    def spot(p, uv):
        return np.concatenate([flat[p], np.array(uv) * span * 0.5])

    # Quadric (A, b, c) per point and UV.
    quad = defaultdict(lambda: [np.zeros((size, size)), np.zeros(size), 0.0])

    def add(key, origin, axes, weight):
        a = np.eye(size) - sum(np.outer(e, e) for e in axes)
        q = quad[key]
        q[0] += weight * a
        q[1] -= weight * (a @ origin)
        q[2] += weight * (origin @ a @ origin)

    around, edges = defaultdict(set), defaultdict(list)
    for i, (p, uv) in enumerate(faces):
        x = [spot(a, b) for a, b in zip(p, uv)]
        e1 = x[1] - x[0]
        area = np.linalg.norm(cross(poses[list(p), 0])) / 2
        e1 = e1 / max(np.linalg.norm(e1), 1e-12)
        e2 = x[2] - x[0] - ((x[2] - x[0]) @ e1) * e1
        e2 = e2 / max(np.linalg.norm(e2), 1e-12)
        for k in range(3):
            add((p[k], uv[k]), x[0], (e1, e2), area)
            around[p[k]].add(i)
            j = (k + 1) % 3
            edges[frozenset((p[k], p[j]))].append((i, k, j))
    normal = []
    for p, _ in faces:
        n = cross(poses[list(p), 0])
        normal.append(n / max(np.linalg.norm(n), 1e-12))
    # Outlines, folds and pattern seams keep their line.
    for sides in edges.values():
        cut = len(sides) != 2
        if not cut:
            (f, a, b), (g, c, d) = sides
            cut = normal[f] @ normal[g] < CREASE or {faces[f][1][a], faces[f][1][b]} != {faces[g][1][c], faces[g][1][d]}
        if cut:
            for f, a, b in sides:
                p, uv = faces[f]
                x, y = spot(p[a], uv[a]), spot(p[b], uv[b])
                line = (y - x) / max(np.linalg.norm(y - x), 1e-12)
                for k in (a, b):
                    add((p[k], uv[k]), x, (line,), OUTLINE * np.linalg.norm(y - x) ** 2)

    live = set(range(len(faces)))
    version = defaultdict(int)

    def plan(u, v):
        dead = around[u] & around[v]
        moved = around[u] - dead
        if len(dead) != 2 or not moved:
            return None
        near = lambda w: {q for f in around[w] for q in faces[f][0]} - {u, v}
        if len(near(u) & near(v)) != 2:
            return None
        to = {}
        for f in dead:
            p, uv = faces[f]
            to[uv[p.index(u)]] = uv[p.index(v)]
        if any(faces[f][1][faces[f][0].index(u)] not in to for f in moved):
            return None
        cost = 0.0
        for old, new in to.items():
            a, b, c = quad[(u, old)]
            x = spot(v, new)
            cost += x @ a @ x + 2 * b @ x + c
        for f in moved:
            p, uv = faces[f]
            k = p.index(u)
            q = [v if w == u else w for w in p]
            for pose in range(count):
                n0, n1 = cross(poses[list(p), pose]), cross(poses[q, pose])
                l0, l1 = math.sqrt(n0 @ n0), math.sqrt(n1 @ n1)
                if l1 < 1e-6 or n0 @ n1 < (0.3 if mesh or root(u) == torso else -0.5) * l0 * l1:
                    return None
            t0, t1 = np.array(uv), np.array(uv)
            t1[k] = to[uv[k]]
            turn = [(t[1, 0] - t[0, 0]) * (t[2, 1] - t[0, 1]) - (t[1, 1] - t[0, 1]) * (t[2, 0] - t[0, 0]) for t in (t0, t1)]
            if turn[0] * turn[1] < 0:
                return None
        return max(cost, 0.0), to, dead, moved

    heap = []

    def push(u, v):
        r = plan(u, v)
        if r:
            heapq.heappush(heap, (r[0], u, v, version[u], version[v]))
    for e in edges:
        a, b = e
        push(a, b)
        push(b, a)
    while len(live) > budget and heap:
        cost, u, v, x, y = heapq.heappop(heap)
        if version[u] != x or version[v] != y:
            continue
        piece = root(u)
        if piece in left and left[piece] <= floor:
            continue
        r = plan(u, v)
        if not r:
            continue
        if piece in left:
            left[piece] -= 2
        _, to, dead, moved = r
        for old, new in to.items():
            for k in range(3):
                quad[(v, new)][k] = quad[(v, new)][k] + quad[(u, old)][k]
        for f in dead:
            live.discard(f)
            for p in faces[f][0]:
                around[p].discard(f)
        for f in moved:
            p, uv = faces[f]
            k = p.index(u)
            faces[f] = [tuple(v if w == u else w for w in p), [to[c] if i == k else c for i, c in enumerate(uv)]]
            around[v].add(f)
        around[u] = set()
        ring = {p for f in around[v] for p in faces[f][0]}
        for p in ring | {u}:
            version[p] += 1
        for p in ring:
            for q in {q for f in around[p] for q in faces[f][0]} - {p}:
                push(p, q)
                if q not in ring:
                    push(q, p)

    faces = [faces[f] for f in sorted(live)]
    # Normals: smooth, except over folds at rest; worked out again in every pose.
    raw = np.array([[cross(poses[list(p), k]) for k in range(count)] for p, _ in faces])
    unit = raw[:, 0] / np.linalg.norm(raw[:, 0], axis=1, keepdims=True)
    touching = defaultdict(list)
    for i, (p, _) in enumerate(faces):
        for w in p:
            touching[w].append(i)
    corners, index = {}, []
    for i, (p, uv) in enumerate(faces):
        for w, t in zip(p, uv):
            n = sum(raw[g] for g in touching[w] if unit[g] @ unit[i] > CREASE)
            n = n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
            key = (w, t, tuple(n.round(2).ravel()))
            index.append(corners.setdefault(key, (len(corners), n))[0])
    points = [k[0] for k in corners]
    normals = np.array([v[1] for v in corners.values()])
    print(f'{PARTS[mesh][0]}: {len(tri)} -> {len(faces)} triangles, {len(rest)} -> {len(points)} vertices, '
          f'{turned} turned')
    return poses[points], normals, np.array([k[1] for k in corners]), np.array(index)


def picture(i):
    """The color texture without its see-through parts, which no triangle uses: filled from the nearest color."""
    v = gltf['bufferViews'][gltf['images'][i]['bufferView']]
    a = np.asarray(Image.open(io.BytesIO(body[v.get('byteOffset', 0):][:v['byteLength']]))).astype(float) / 255
    a = np.dstack([np.where(a[..., :3] <= 0.04045, a[..., :3] / 12.92, ((a[..., :3] + 0.055) / 1.055) ** 2.4), a[..., 3]])
    a[..., :3] *= a[..., 3:]

    def half(x):
        return (x[::2, ::2] + x[1::2, ::2] + x[::2, 1::2] + x[1::2, 1::2]) / 4
    while a.shape[0] > TEXTURE:
        a = half(a)
    steps = [a]
    while steps[-1].shape[0] > 1:
        steps.append(half(steps[-1]))
    fill = steps[-1][..., :3] / steps[-1][..., 3:]
    for x in reversed(steps[:-1]):
        fill = fill.repeat(2, 0).repeat(2, 1)
        fill = np.where(x[..., 3:] > 0, x[..., :3] / np.maximum(x[..., 3:], 1e-9), fill)
    rgb = np.where(fill <= 0.0031308, fill * 12.92, 1.055 * np.maximum(fill, 1e-9) ** (1 / 2.4) - 0.055)
    out = io.BytesIO()
    Image.fromarray(np.round(rgb * 255).clip(0, 255).astype(np.uint8)).save(out, 'PNG', optimize=True)
    return out.getvalue()


packed, views, accessors = bytearray(), [], []


def view(chunk, target=None):
    packed.extend(b'\0' * (-len(packed) % 4))
    views.append({'buffer': 0, 'byteOffset': len(packed), 'byteLength': len(chunk), **({'target': target} if target else {})})
    packed.extend(chunk)
    return len(views) - 1


def accessor(a, kind='<f4', target=None):
    a = np.asarray(a).astype(kind)
    flat = a.reshape(len(a), -1)
    accessors.append({'bufferView': view(a.tobytes(), target), 'componentType': 5126 if kind == '<f4' else 5123,
                      'count': len(a), 'type': {1: 'SCALAR', 2: 'VEC2', 3: 'VEC3'}[flat.shape[1]],
                      'min': flat.min(0).tolist(), 'max': flat.max(0).tolist()})
    return len(accessors) - 1


# Side by side, since each part takes up to a minute. Forked, so the parts share what was read above.
with multiprocessing.get_context('fork').Pool(len(PARTS)) as pool:
    parts = pool.starmap(thin, [(i, budget) for i, (_, budget) in enumerate(PARTS)])
low = np.min([p[0][:, 0].min(0) for p in parts], 0)
high = np.max([p[0][:, 0].max(0) for p in parts], 0)
middle, scale = (low + high) / 2, 1 / (high - low)[0]

out = {'asset': {'version': '2.0', 'generator': 'butterflies_slim.py'}, 'scene': 0, 'scenes': [{'nodes': [0, 1]}],
       'nodes': [], 'meshes': [], 'materials': [], 'textures': [], 'images': [], 'samplers': [{'wrapS': 33071, 'wrapT': 33071}]}
shared = []
for points, normals, uv, index in parts:
    points = (points - middle) * scale
    shared.append({
        'attributes': {'POSITION': accessor(points[:, 0], target=34962), 'NORMAL': accessor(normals[:, 0], target=34962),
                       'TEXCOORD_0': accessor(uv, target=34962)},
        'indices': accessor(index, '<u2', 34963),
        'targets': [{'POSITION': accessor(points[:, k] - points[:, 0], target=34962),
                     'NORMAL': accessor(normals[:, k] - normals[:, 0], target=34962)} for k in range(1, points.shape[1])],
    })
channels, samplers, times = [], [], {}
out['nodes'] = [{'name': 'Orange', 'children': [2, 3, 4]}, {'name': 'Blue', 'children': [5, 6, 7], 'translation': [1.3, 0, 0]}]
for c, color in enumerate(('Orange', 'Blue')):
    old = gltf['materials'][c]['pbrMetallicRoughness']
    source = gltf['textures'][old['baseColorTexture']['index']]['source']
    out['images'].append({'name': color, 'mimeType': 'image/png', 'bufferView': view(picture(source))})
    out['textures'].append({'sampler': 0, 'source': c})
    # The flat texture held roughness 0 and metalness 1. Zero roughness glitters on something this small.
    out['materials'].append({'name': f'Butterfly{color}', 'pbrMetallicRoughness': {
        'baseColorTexture': {'index': c}, 'metallicFactor': 0, 'roughnessFactor': 0.6}})
    for i, (name, _) in enumerate(PARTS):
        mesh = c * len(PARTS) + i
        out['meshes'].append({'name': f'{color}{name}', 'primitives': [{**shared[i], 'material': c}],
                              'weights': [0] * len(shared[i]['targets'])})
        out['nodes'].append({'name': f'{color}{name}', 'mesh': mesh})
        channel = next(x for x in gltf['animations'][0]['channels'] if gltf['nodes'][x['target']['node']].get('mesh') == mesh)
        sampler = gltf['animations'][0]['samplers'][channel['sampler']]
        t = read(sampler['input'])
        t = (t - t[0]).round(5)
        if t.tobytes() not in times:
            times[t.tobytes()] = accessor(t)
        channels.append({'sampler': len(samplers), 'target': {'node': len(out['nodes']) - 1, 'path': 'weights'}})
        samplers.append({'input': times[t.tobytes()], 'output': accessor(read(sampler['output'])), 'interpolation': 'LINEAR'})
out['animations'] = [{'name': 'Flap', 'channels': channels, 'samplers': samplers}]
packed.extend(b'\0' * (-len(packed) % 4))
out.update(accessors=accessors, bufferViews=views, buffers=[{'byteLength': len(packed)}])
text = json.dumps(out, separators=(',', ':')).encode()
text += b' ' * (-len(text) % 4)
with open(TARGET, 'wb') as f:
    f.write(struct.pack('<4sII', b'glTF', 2, 28 + len(text) + len(packed)) + struct.pack('<I4s', len(text), b'JSON') + text
            + struct.pack('<I4s', len(packed), b'BIN\0') + packed)
print(f'{os.path.getsize(SOURCE) / 1e6:.1f} -> {os.path.getsize(TARGET) / 1e6:.2f} MB, before texture compression')
