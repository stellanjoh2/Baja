"""Builds public/models/heli_pilot.glb: the helicopter's pilot, seated, in two parts so his head can turn.

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python scripts/heli_pilot_blender.py [-- body head size file]

The source is a 12,800 triangle aviator holding a grip with no stick under it. He is sized and placed so that the grip
ends on the stick in the cabin of helicopter.glb (scripts/helicopter_blender.py). His shins are lengthened to reach the
floor. He is only ever seen through the windows, so he is remeshed, thinned hard and given one small picture, where every
point takes its color from the nearest one on the source. The result is in the space of the ship's PilotSeat, looking along +Z; src/heliPilot.js seats him.

In the source the nose points to -Y, up is +Z and his left is +X.
"""
import glob
import math
import os
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import barycentric_transform

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
SOURCE = glob.glob(os.path.join(ROOT, 'originals', '3d models', 'Meshy_AI_Island_Aviator_*.glb'))[0]
args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
BODY, HEAD, PICTURE = (int(a) for a in args[:3]) if args else (200, 200, 256)
TARGET = args[3] if len(args) > 3 else os.path.join(ROOT, 'public', 'models', 'heli_pilot.glb')

# The point of him that goes on PilotSeat (the middle of the cushion's top), and his size there.
SEAT = Vector((-0.09, 0.30, -0.56))
SCALE = 1.05
# The feet go this much further ahead and down, in his own units.
FEET = Vector((0, 0, -0.15))
# The cut through the neck, in front and behind (y, z), and the joint the head turns on.
CUT = ((0.40, 0.40), (0.70, 0.43))
OVERLAP = 0.03
GLASSES = (0.60, 0.76)  # from and to this height
JOINT = Vector((-0.09, 0.56, 0.38))


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def cut_z(y):
    (y0, z0), (y1, z1) = CUT
    return z0 + (y - y0) * (z1 - z0) / (y1 - y0)


def load():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=SOURCE)
    o = next(o for o in bpy.data.objects if o.type == 'MESH')
    pick(o)
    o.parent = None
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.remove_doubles(threshold=1e-5)
    bpy.ops.object.mode_set(mode='OBJECT')
    return o


def pick(*objects):
    for o in bpy.data.objects:
        o.select_set(o in objects)
    bpy.context.view_layer.objects.active = objects[0]


def pose(o):
    p = np.array([v.co[:] for v in o.data.vertices])
    # The shins: everything ahead of the seat and below the knees.
    shin = smooth(-0.30, -0.70, p[:, 2]) * smooth(0.16, 0.04, p[:, 1])
    for v, k in zip(o.data.vertices, shin):
        v.co += FEET * float(k)


def part(o, head):
    made = o.copy()
    made.data = o.data.copy()
    made.name = 'PilotHead' if head else 'PilotBody'
    bpy.context.collection.objects.link(made)
    bm = bmesh.new()
    bm.from_mesh(made.data)
    normal = Vector((0, -(CUT[1][1] - CUT[0][1]), CUT[1][0] - CUT[0][0])).normalized()
    at = Vector((0, CUT[0][0], CUT[0][1])) - (normal * OVERLAP if head else Vector())
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=at, plane_no=normal,
                           clear_inner=head, clear_outer=not head)
    if head:
        # The shoulders and the collar reach above the cut too, but only the neck hangs together with the head there.
        near = [f for f in bm.faces if (c := f.calc_center_median()).z < cut_z(c.y) + 0.03
                and math.hypot(c.x - JOINT.x, c.y - JOINT.y) > 0.17]
        bmesh.ops.delete(bm, geom=near, context='FACES')
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.to_mesh(made.data)
    bm.free()
    return made


def thin(o, triangles, voxel):
    pick(o)
    # One closed, even skin first: the source's own triangles tear when they are thinned this far.
    bm = bmesh.new()
    bm.from_mesh(o.data)
    print('open edges', sum(e.is_boundary for e in bm.edges), end=' ')
    bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary], sides=0)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    print('left', sum(not e.is_manifold for e in bm.edges))
    bm.to_mesh(o.data)
    bm.free()
    q = o.modifiers.new('skin', 'REMESH')
    q.mode, q.voxel_size, q.adaptivity = 'VOXEL', voxel, 0
    bpy.ops.object.modifier_apply(modifier='skin')
    print('skin', len(o.data.polygons))
    while len(o.data.polygons) > triangles * 1.02:
        before = len(o.data.polygons)
        q = o.modifiers.new('thin', 'DECIMATE')
        q.ratio = triangles / before
        q.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier='thin')
        if len(o.data.polygons) >= before:
            break
    # The lid on the neck, which never shows.
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bm.normal_update()
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if abs(f.normal.z) > 0.9 and all(abs(v.co.z - cut_z(v.co.y)) < 0.05
                     and math.hypot(v.co.x - JOINT.x, v.co.y - JOINT.y) < 0.2 for v in f.verts)], context='FACES')
    bm.to_mesh(o.data)
    bm.free()
    print(o.name, len(o.data.polygons))


def unwrap(parts):
    pick(*parts)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(75), island_margin=0.004)
    bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.average_islands_scale()
    bpy.ops.object.mode_set(mode='OBJECT')
    # His face and helmet are what you look at, his trousers and shoes hardly show.
    for o in parts:
        for f in o.data.polygons:
            k = 1.35 if o.name.startswith('PilotHead') else 0.5 if f.center.z < SEAT.z + 0.28 and f.center.y < 0.2 else 1
            for l in f.loop_indices:
                o.data.uv_layers.active.data[l].uv *= k
    pick(*parts)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.pack_islands(rotate=True, margin=0.006)
    bpy.ops.object.mode_set(mode='OBJECT')
    for o in parts:
        o.data.shade_smooth()


def nearest(tree, triangles, point, normal):
    """The source's triangle this point of the thin mesh stands for: near, facing the same way, and
    rather outside than inside. His glasses stand off his face, so there it is whatever you see from the front."""
    if GLASSES[0] < point.z < GLASSES[1] and abs(point.x - JOINT.x) < 0.14 and point.y < JOINT.y and normal.y < -0.25:
        spot, _, i, _ = tree.ray_cast(point + Vector((0, -0.3, 0)), Vector((0, 1, 0)))
        if spot:
            return spot, i
    best, least = None, 9
    for spot, face_normal, i, d in tree.find_nearest_range(point, 0.09) or [tree.find_nearest(point)]:
        cost = d + 0.05 * (1 - face_normal.dot(normal)) - 0.7 * max((spot - point).dot(normal), 0)
        if cost < least:
            best, least = (spot, i), cost
    return best


def paint(source, low, picture, filled):
    size = len(picture)
    mesh = source.data
    corners = [[mesh.vertices[i].co for i in f.vertices] for f in mesh.polygons]
    tree = BVHTree.FromPolygons([v.co for v in mesh.vertices], [tuple(f.vertices) for f in mesh.polygons])
    uv = mesh.uv_layers[0].data
    coords = [[uv[l].uv.to_3d() for l in f.loop_indices] for f in mesh.polygons]
    h, w = COLORS.shape[:2]
    for f in low.data.polygons:
        t = np.array([low.data.uv_layers.active.data[l].uv[:] for l in f.loop_indices]) * size
        p = [low.data.vertices[i].co for i in f.vertices]
        n = [low.data.vertices[i].normal for i in f.vertices]
        area = (t[1][0] - t[0][0]) * (t[2][1] - t[0][1]) - (t[2][0] - t[0][0]) * (t[1][1] - t[0][1])
        if abs(area) < 1e-9:
            continue
        for y in range(max(int(t[:, 1].min()), 0), min(int(t[:, 1].max()) + 1, size)):
            for x in range(max(int(t[:, 0].min()), 0), min(int(t[:, 0].max()) + 1, size)):
                u, v = x + 0.5, y + 0.5
                b = ((u - t[0][0]) * (t[2][1] - t[0][1]) - (t[2][0] - t[0][0]) * (v - t[0][1])) / area
                c = ((t[1][0] - t[0][0]) * (v - t[0][1]) - (u - t[0][0]) * (t[1][1] - t[0][1])) / area
                a = 1 - b - c
                if min(a, b, c) < -0.02:
                    continue
                filled[y, x] = True
                spot, i = nearest(tree, corners, p[0] * a + p[1] * b + p[2] * c, (n[0] * a + n[1] * b + n[2] * c).normalized())
                q = barycentric_transform(spot, *corners[i], *coords[i])
                picture[y, x] = COLORS[int(q.y * h) % h, int(q.x * w) % w, :3]


def finish(picture, filled):
    """Grows the pieces over the empty background, so mipmaps don't pull black in, and halves it."""
    hole = ~filled
    while hole.any():
        total, n = np.zeros(picture.shape), np.zeros(hole.shape)
        for shift in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            known = np.roll(~hole, shift, (0, 1))
            total += np.roll(picture, shift, (0, 1)) * known[:, :, None]
            n += known
        grow = hole & (n > 0)
        picture[grow] = total[grow] / n[grow][:, None]
        hole &= ~grow
    a = (picture[::2, ::2] + picture[1::2, ::2] + picture[::2, 1::2] + picture[1::2, 1::2]) / 4
    path = os.path.join(bpy.app.tempdir, 'heli_pilot.png')
    made = bpy.data.images.new('made', PICTURE, PICTURE)
    made.pixels.foreach_set(np.dstack([a, np.ones(a.shape[:2])]).astype(np.float32).ravel())
    made.update()
    made.filepath_raw, made.file_format = path, 'PNG'
    made.save()
    m = bpy.data.materials.new('HeliPilot')
    m.use_nodes = True
    node = m.node_tree.nodes.new('ShaderNodeTexImage')
    node.image = bpy.data.images.load(path)
    m.node_tree.links.new(node.outputs[0], m.node_tree.nodes['Principled BSDF'].inputs['Base Color'])
    return m


def export(parts):
    def place(p):
        return Vector(((p.x - SEAT.x) * SCALE, (p.y - SEAT.y) * SCALE, (p.z - SEAT.z) * SCALE))
    for o in parts:
        origin = place(JOINT) if o.name.startswith('PilotHead') else Vector()
        for v in o.data.vertices:
            v.co = place(v.co) - origin
        o.location = origin
    pick(*parts)
    bpy.ops.export_scene.gltf(filepath=TARGET, use_selection=True, export_format='GLB', export_image_format='JPEG', export_jpeg_quality=88)


whole = load()
image = max((i for i in bpy.data.images if i.colorspace_settings.name == 'sRGB'), key=lambda i: i.size[0])
COLORS = np.empty(image.size[0] * image.size[1] * 4, np.float32)
image.pixels.foreach_get(COLORS)
COLORS = COLORS.reshape(image.size[1], image.size[0], 4)
pose(whole)
sources = [part(whole, False), part(whole, True)]
parts = []
for source, triangles, voxel in zip(sources, (BODY, HEAD), (0.012, 0.008)):
    low = source.copy()
    low.data = source.data.copy()
    low.name = source.name + 'Low'
    bpy.context.collection.objects.link(low)
    thin(low, triangles, voxel)
    while low.data.uv_layers:
        low.data.uv_layers.remove(low.data.uv_layers[0])
    parts.append(low)
for low in parts:
    low.data.uv_layers.new(name='UVMap')
unwrap(parts)
picture, filled = np.zeros((PICTURE * 2, PICTURE * 2, 3)), np.zeros((PICTURE * 2, PICTURE * 2), bool)
for source, low in zip(sources, parts):
    paint(source, low, picture, filled)
look = finish(picture, filled)
for source in sources:
    source.name = 'Old' + source.name
for low in parts:
    low.data.materials.clear()
    low.data.materials.append(look)
for low in parts:
    low.name = low.data.name = low.name.replace('Low', '')
export(parts)
print('DONE', sum(len(o.data.polygons) for o in parts), 'triangles', os.path.getsize(TARGET), 'bytes', TARGET)
