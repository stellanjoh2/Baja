"""Builds public/models/driver_body.glb: the race drivers' body from the collar down, seated and holding the wheel.

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python scripts/driver_body_blender.py

The source is a 15,000 triangle racer in a driving pose. His own head goes, since src/raceDriver.js puts a head from
driver_head_blender.py in the collar. The collar is widened to fit it, the arms are shortened and bent so the fists land
on the wheel, whatever is under the seat or the dash is dropped, and the rest is thinned and baked to one small picture.
Everything below the chest is nearly out of sight, so it is only three rough blocks, which get little of the picture.
The picture's alpha marks the suit's paint, which takes the truck's color. The result is in the chassis' own space.

In the source the nose points to -Y, up is +Z and his left is +X.
"""
import glob
import heapq
import math
import os

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
SOURCE = glob.glob(os.path.join(ROOT, 'originals', '3d models', 'Meshy_AI_Yellow_Racer_*.glb'))[0]
TARGET = os.path.join(ROOT, 'public', 'models', 'driver_body.glb')
TRIANGLES = 800  # chest, arms and gloves
BLOCK_TRIANGLES = {'belly': 24, 'left leg': 16, 'right leg': 16}
BLOCK_PICTURE = 0.4  # how sharp the blocks' colors are, next to the rest
PICTURE = 512

# The truck, in its chassis' space (x to his left, y up, z ahead): the middle of the collar, and where the fists go,
# on the wheel's rim at a quarter to three. The wheel is 0.37 across around (0.4, 1.84, 0.33).
SCALE = 0.66
COLLAR = (0.4, 1.935, -0.045)
FIST = (0.172, 1.862, 0.325)  # from the middle of the seat to his left, up, ahead

# The source.
NECK = Vector((0, 0.66, 0.40))
COLLAR_TOP = 0.425
COLLAR_WIDER = 1.5
FLOOR = -0.30  # nothing below this shows
SHOULDER = Vector((0.30, 0.56, 0.23))
ELBOW = Vector((0.40, 0.30, 0.095))
WRIST = Vector((0.31, -0.08, 0.20))
FIST_AT = Vector((0.25, -0.215, 0.22))
ARM_LENGTH = 0.86  # share of it that is left
ELBOW_OUT = 0.5  # the elbows point down (0) or out (1)
# Where the arm bends, as the way along the surface from the knuckles: from, to.
BENDS = {'wrist': (0.17, 0.30), 'elbow': (0.60, 0.88), 'shoulder': (0.92, 1.12)}


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def to_source(x, y, z):
    """From the chassis' space (x counted from the middle of the seat) to the source's."""
    return Vector((x / SCALE, NECK.y - (z - COLLAR[2]) / SCALE, NECK.z + (y - COLLAR[1]) / SCALE))


def load():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=SOURCE)
    o = next(o for o in bpy.data.objects if o.type == 'MESH')
    bpy.context.view_layer.objects.active = o
    o.select_set(True)
    o.parent = None
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.remove_doubles(threshold=1e-5)
    bpy.ops.object.mode_set(mode='OBJECT')
    return o


def along_arm(mesh, side):
    """How far every point is from the knuckles, along the surface."""
    points = np.array([v.co[:] for v in mesh.vertices])
    near = [[] for _ in points]
    for e in mesh.edges:
        a, b = e.vertices
        d = float(np.linalg.norm(points[a] - points[b]))
        near[a].append((b, d))
        near[b].append((a, d))
    hand = np.nonzero((points[:, 0] * side > 0.1) & (points[:, 2] > 0.08) & (points[:, 2] < 0.4))[0]
    start = hand[np.argmin(points[hand, 1])]
    far = np.full(len(points), 9.0)
    far[start] = 0
    todo = [(0.0, start)]
    while todo:
        d, i = heapq.heappop(todo)
        if d > far[i] or d > 1.2:
            continue
        for j, step in near[i]:
            if d + step < far[j]:
                far[j] = d + step
                heapq.heappush(todo, (d + step, j))
    return far


def bone(a, b, a2, b2):
    """Moves the line a-b onto a2-b2, stretching only along it."""
    old, new = b - a, b2 - a2
    turn = old.rotation_difference(new)
    axis = new.normalized()
    stretch = Matrix.Scale(new.length / old.length, 4, axis)
    return Matrix.Translation(a2) @ stretch @ turn.to_matrix().to_4x4() @ Matrix.Translation(-a), turn


def bend_arm(o, side):
    flip = Vector((side, 1, 1))
    mirror = lambda v: Vector(a * b for a, b in zip(v, flip))
    shoulder, elbow, wrist, fist = map(mirror, (SHOULDER, ELBOW, WRIST, FIST_AT))
    goal = mirror(to_source(*FIST))
    upper = (elbow - shoulder).length * ARM_LENGTH
    fore = (wrist - elbow).length * ARM_LENGTH
    down = Vector((side * ELBOW_OUT, 0, ELBOW_OUT - 1)).normalized()
    half = Quaternion()
    for _ in range(12):  # the hand turns with half the forearm's turn, which moves the wrist, and so on
        wrist2 = goal + half @ (wrist - fist)
        reach = wrist2 - shoulder
        d = min(reach.length, (upper + fore) * 0.999)
        x = (upper ** 2 - fore ** 2 + d ** 2) / (2 * d)
        side_way = (down - reach.normalized() * down.dot(reach.normalized())).normalized()
        elbow2 = shoulder + reach.normalized() * x + side_way * math.sqrt(max(upper ** 2 - x ** 2, 0))
        m_upper, _ = bone(shoulder, elbow, shoulder, elbow2)
        m_fore, turn = bone(elbow, wrist, elbow2, wrist2)
        half = Quaternion().slerp(turn, 0.5)
    m_hand = Matrix.Translation(goal) @ half.to_matrix().to_4x4() @ Matrix.Translation(-fist)
    print('elbow', side, [round(c, 2) for c in elbow2])

    far = along_arm(o.data, side)
    w_wrist, w_elbow, w_shoulder = (smooth(*BENDS[k], far) for k in ('wrist', 'elbow', 'shoulder'))
    for v, a, b, c in zip(o.data.vertices, w_wrist, w_elbow, w_shoulder):
        if c >= 1:
            continue
        p = v.co.copy()
        v.co = ((m_hand @ p) * (1 - a) + (m_fore @ p) * (a * (1 - b)) + (m_upper @ p) * (a * b * (1 - c)) + p * (a * b * c))


def widen_collar(o):
    p = np.array([v.co[:] for v in o.data.vertices])
    r = np.hypot(p[:, 0], p[:, 1] - NECK.y)
    k = 1 + (COLLAR_WIDER - 1) * smooth(0.27, 0.37, p[:, 2]) * (1 - smooth(0.13, 0.27, r))
    for v, f in zip(o.data.vertices, k):
        v.co = (v.co.x * f, NECK.y + (v.co.y - NECK.y) * f, v.co.z)


def drop_hidden(o):
    bm = bmesh.new()
    bm.from_mesh(o.data)
    for at, up in ((COLLAR_TOP, 1), (FLOOR, -1)):
        bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, NECK.y, at),
                               plane_no=(0, -0.12 * (up > 0), up), clear_outer=True)
    # His back and what he sits on are against the seat.
    bm.normal_update()
    trunk = [f for f in bm.faces if abs(f.calc_center_median().x) < 0.27 and f.calc_center_median().z < 0.27]
    bmesh.ops.delete(bm, geom=[f for f in trunk if f.normal.y > 0.55 or (f.normal.z < -0.45 and f.calc_center_median().z < -0.05)],
                     context='FACES')
    # Scraps that leaves behind.
    bm.faces.ensure_lookup_table()
    bm.faces.index_update()
    left = set(bm.faces)
    while left:
        piece, todo = set(), [left.pop()]
        while todo:
            f = todo.pop()
            piece.add(f)
            for g in (g for e in f.edges for g in e.link_faces if g in left):
                left.discard(g)
                todo.append(g)
        if sum(f.calc_area() for f in piece) < 0.01:
            bmesh.ops.delete(bm, geom=list(piece), context='FACES')
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.to_mesh(o.data)
    bm.free()


def paint_picture():
    """The source's picture with the yellow turned gray, and a mask of where that was."""
    image = max((i for i in bpy.data.images if i.colorspace_settings.name == 'sRGB'), key=lambda i: i.size[0])
    w, h = image.size
    a = np.empty(w * h * 4, np.float32)
    image.pixels.foreach_get(a)
    a = a.reshape(h, w, 4)
    c = a[:, :, :3]
    top, low = c.max(2), c.min(2)
    sat = (top - low) / np.maximum(top, 1e-4)
    # Yellow sits between orange and green: green is well above blue and a bit below red.
    hue = (c[:, :, 1] - low) / np.maximum(top - low, 1e-4)
    mask = smooth(0.55, 0.75, sat) * smooth(0.25, 0.45, top) * smooth(0.40, 0.52, hue) * (c[:, :, 0] >= c[:, :, 2])
    lum = c @ np.array([0.3, 0.59, 0.11], np.float32)
    full = float(np.median(lum[mask > 0.9]))
    print('paint', round(float((mask > 0.5).mean()), 3), 'level', round(full, 3))
    gray = np.clip(lum / full, 0.55, 1.12) * 0.8
    out = c * (1 - mask[:, :, None]) + (gray * mask)[:, :, None]
    made = []
    for name, rgb in (('Color', out), ('Mask', np.repeat(mask[:, :, None], 3, 2))):
        i = bpy.data.images.new(name, w, h, float_buffer=True)
        i.colorspace_settings.name = 'Non-Color'
        i.pixels.foreach_set(np.dstack([rgb, np.ones((h, w))]).astype(np.float32).ravel())
        i.update()
        made.append(i)
    return made


def region(p):
    if p.y < 0.30 and p.z < 0.03:
        return 'left leg' if p.x > 0 else 'right leg'
    # The elbows hang down beside the belly.
    if p.z < 0.05 and (abs(p.x) < 0.33 or p.z < -0.06):
        return 'belly'
    # What is left of his back, against the seat.
    return 'back' if p.z < 0.15 and p.y > 0.70 else 'top'


def top_part(o):
    made = o.copy()
    made.data = o.data.copy()
    bpy.context.collection.objects.link(made)
    bm = bmesh.new()
    bm.from_mesh(made.data)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if region(f.calc_center_median()) != 'top'], context='FACES')
    bm.to_mesh(made.data)
    bm.free()
    return made


def block(o, name):
    """A rough closed shape round one region, open where the seat and the floor hide it."""
    made = bpy.data.objects.new(name, bpy.data.meshes.new(name))
    bpy.context.collection.objects.link(made)
    inside = {i for f in o.data.polygons if region(f.center) == name for i in f.vertices}
    bm = bmesh.new()
    for i in inside:
        if o.data.vertices[i].co.y < 0.62:
            bm.verts.new(o.data.vertices[i].co)
    hull = bmesh.ops.convex_hull(bm, input=bm.verts[:])
    bmesh.ops.delete(bm, geom=list({*hull['geom_interior'], *hull['geom_unused']}), context='VERTS')
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.to_mesh(made.data)
    bm.free()
    thin(made, BLOCK_TRIANGLES[name])
    bm = bmesh.new()
    bm.from_mesh(made.data)
    bm.normal_update()
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.normal.z < -0.7 or f.normal.y > 0.8], context='FACES')
    bm.to_mesh(made.data)
    bm.free()
    return made


def pick(*objects):
    for o in bpy.data.objects:
        o.select_set(o in objects)
    bpy.context.view_layer.objects.active = objects[0]


def thin(o, triangles):
    pick(o)
    while len(o.data.polygons) > triangles * 1.02:
        before = len(o.data.polygons)
        q = o.modifiers.new('thin', 'DECIMATE')
        q.ratio = triangles / before
        q.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier='thin')
        if len(o.data.polygons) >= before:
            break


def unwrap(o, size):
    pick(o)
    while o.data.uv_layers:
        o.data.uv_layers.remove(o.data.uv_layers[0])
    o.data.uv_layers.new(name='UVMap')
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(70), island_margin=0.004, area_weight=0.4)
    bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.average_islands_scale()
    bpy.ops.object.mode_set(mode='OBJECT')
    # As large as the part is, so both parts start out equally sharp.
    uv = o.data.uv_layers[0].data
    flat = sum(abs((uv[b].uv - uv[a].uv).cross(uv[c].uv - uv[a].uv)) / 2 for a, b, c in (f.loop_indices for f in o.data.polygons))
    k = size * math.sqrt(sum(f.area for f in o.data.polygons) / flat)
    for l in uv:
        l.uv *= k


def bake(high, low, pictures):
    pick(low)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.pack_islands(rotate=True, margin=0.005)
    bpy.ops.object.mode_set(mode='OBJECT')
    low.data.shade_smooth()

    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 4
    scene.view_settings.view_transform = 'Raw'
    b = scene.render.bake
    b.use_selected_to_active, b.cage_extrusion, b.max_ray_distance, b.margin = True, 0.02, 0.05, 12

    def material(o):
        m = bpy.data.materials.new(o.name)
        m.use_nodes = True
        m.node_tree.nodes.clear()
        o.data.materials.clear()
        o.data.materials.append(m)
        return m.node_tree
    tree = material(high)
    source = tree.nodes.new('ShaderNodeTexImage')
    glow = tree.nodes.new('ShaderNodeEmission')
    tree.links.new(source.outputs[0], glow.inputs[0])
    tree.links.new(glow.outputs[0], tree.nodes.new('ShaderNodeOutputMaterial').inputs[0])
    tree = material(low)
    into = tree.nodes.new('ShaderNodeTexImage')
    tree.nodes.active = into
    high.select_set(True)
    size = PICTURE * 2
    layers = []
    for picture in pictures:
        source.image = picture
        into.image = bpy.data.images.new('bake', size, size, float_buffer=True)
        into.image.colorspace_settings.name = 'Non-Color'
        bpy.ops.object.bake(type='EMIT')
        a = np.empty(size * size * 4, np.float32)
        into.image.pixels.foreach_get(a)
        layers.append(a.reshape(size, size, 4))
    filled = layers[0][:, :, 3] > 0
    return np.clip(np.dstack([layers[0][:, :, :3], layers[1][:, :, 0]]), 0, 1).astype(np.float64), filled


def finish(a, filled):
    """Grows the pieces over the empty background, so mipmaps don't pull black in, then halves it in linear light."""
    hole = ~filled
    while hole.any():
        total, n = np.zeros(a.shape), np.zeros(hole.shape)
        for shift in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            known = np.roll(~hole, shift, (0, 1))
            total += np.roll(a, shift, (0, 1)) * known[:, :, None]
            n += known
        grow = hole & (n > 0)
        a[grow] = total[grow] / n[grow][:, None]
        hole &= ~grow
    c = a[:, :, :3]
    a[:, :, :3] = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    a = (a[::2, ::2] + a[1::2, ::2] + a[::2, 1::2] + a[1::2, 1::2]) / 4
    c = a[:, :, :3]
    a[:, :, :3] = np.where(c <= 0.0031308, c * 12.92, 1.055 * np.maximum(c, 0) ** (1 / 2.4) - 0.055)
    return a


def export(o, a):
    path = os.path.join(bpy.app.tempdir, 'driver_body.png')
    i = bpy.data.images.new('made', PICTURE, PICTURE, alpha=True)
    i.alpha_mode = 'CHANNEL_PACKED'
    i.pixels.foreach_set(a.astype(np.float32).ravel())
    i.update()
    i.filepath_raw, i.file_format = path, 'PNG'
    i.save()
    i = bpy.data.images.load(path)
    i.alpha_mode = 'CHANNEL_PACKED'
    m = bpy.data.materials.new('DriverBody')
    m.use_nodes = True
    n = m.node_tree.nodes.new('ShaderNodeTexImage')
    n.image = i
    m.node_tree.links.new(n.outputs[0], m.node_tree.nodes['Principled BSDF'].inputs['Base Color'])
    o.data.materials.clear()
    o.data.materials.append(m)
    for v in o.data.vertices:
        p = v.co
        v.co = (COLLAR[0] + p.x * SCALE, -COLLAR[2] + (p.y - NECK.y) * SCALE, COLLAR[1] + (p.z - NECK.z) * SCALE)
    o.name = o.data.name = 'DriverBody'
    for q in bpy.data.objects:
        q.select_set(q == o)
    bpy.ops.export_scene.gltf(filepath=TARGET, use_selection=True, export_format='GLB')


high = load()
# The arms are measured on the whole body, so nothing is cut before they are bent.
for side in (1, -1):
    bend_arm(high, side)
widen_collar(high)
drop_hidden(high)
print('high', len(high.data.polygons))
pictures = paint_picture()
low = top_part(high)
blocks = [block(high, name) for name in BLOCK_TRIANGLES]
thin(low, TRIANGLES)
print('blocks', [len(b.data.polygons) for b in blocks])
unwrap(low, 1)
for b in blocks:
    unwrap(b, BLOCK_PICTURE)
pick(low, *blocks)
bpy.ops.object.join()
picture, filled = bake(high, low, pictures)
export(low, finish(picture, filled))
print('DONE', len(low.data.polygons), 'triangles', TARGET)
