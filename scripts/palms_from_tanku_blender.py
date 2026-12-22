"""Pulls palms out of TankU's vegetation pack into public/models/palms.glb.

Each palm becomes a root node (Palm_01–04) with its trunk foot at the origin and two meshes,
trunk and leaves. Palm_02 ships bent about 49 degrees, nearly lying down. The bend is unrolled,
then the whole trunk is tipped until its foot is flat on the ground again, which leaves it leaning
about 28 degrees. flora.js aims that lean at the water or out of the grove.

Before export, uv_safe_decimate.py thins the trunks (fronds are left alone): the shaft and crown may
move at most 1.5 cm and turn a normal 12 degrees, the flared foot, mostly buried, 4 cm and 25 degrees.
Nothing below ground is deleted, since flora.js buries each palm by a different amount on slopes.

Run headless:
    Blender -b --factory-startup --python prototype/scripts/palms_from_tanku_blender.py
"""
import math
import os

import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import uv_safe_decimate  # noqa: E402
SRC = os.path.expanduser('~/Cursor/Blender-Test01/proto/public/models/vegetation.glb')
OUT = os.environ.get('PALMS_OUT', os.path.join(HERE, '..', 'public', 'models', 'palms.glb'))
# Trunk triangle cut: largest surface move (source meters) and normal turn (degrees), and the
# height below which the foot flare gets the looser pair.
TRUNK_TOL, TRUNK_TURN = 0.015, 12.0
FOOT_TOP, FOOT_TOL, FOOT_TURN = 0.35, 0.04, 25.0
KEEP = ['Palm_01', 'Palm_02', 'Palm_03', 'Palm_04']

bpy.ops.wm.read_homefile(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)

palms = {}
for name in KEEP:
    root = bpy.data.objects[name]
    parts = [c for c in root.children_recursive if c.type == 'MESH']
    for p in parts:
        world = p.matrix_world.copy()
        p.parent = None
        p.matrix_world = world
    palms[name] = parts

keep = {p for parts in palms.values() for p in parts}
for o in list(bpy.data.objects):
    if o not in keep:
        bpy.data.objects.remove(o)


def lean_of(trunk):
    vs = [v.co for v in trunk.data.vertices]
    low = min(v.z for v in vs)
    hi = max(v.z for v in vs)
    foot = [v for v in vs if v.z < low + 0.3]
    top = [v for v in vs if v.z > hi - 0.4]
    fc = sum(foot, Vector()) / len(foot)
    tc = sum(top, Vector()) / len(top)
    lean = Vector((tc.x - fc.x, tc.y - fc.y, 0)).length
    height = hi - low
    return height, lean, math.degrees(math.atan2(lean, max(height, 1e-4)))


def frame(tangent):
    up = Vector((0, 0, 1))
    axis = tangent.cross(up)
    if axis.length < 1e-5:
        return Matrix.Identity(3) if tangent.z > 0 else Matrix.Rotation(math.pi, 3, 'X')
    return Matrix.Rotation(tangent.angle(up), 3, axis)


def circumcenter(a, b, c):
    ab = b - a
    ac = c - a
    abxac = ab.cross(ac)
    denom = 2 * abxac.length_squared
    if denom < 1e-8:
        return None
    return a + (ac.length_squared * (abxac.cross(ab)) + ab.length_squared * (ac.cross(abxac))) / denom


def clear_custom_normals(me):
    for key in ('custom_normal', 'normals'):
        attr = me.attributes.get(key) if hasattr(me, 'attributes') else None
        if attr:
            me.attributes.remove(attr)
    if hasattr(me, 'free_normals_split'):
        try:
            me.free_normals_split()
        except RuntimeError:
            pass


def straighten(trunk, leaves):
    """Unroll a planar bend onto +Z and stand the crown on the new tip."""
    coords = [v.co.copy() for v in trunk.data.vertices]
    low = min(v.z for v in coords)
    rim = [v.index for v in trunk.data.vertices if v.co.z < low + 0.03]
    foot = sum((v for v in coords if v.z < low + 0.25), Vector())
    foot_n = sum(1 for v in coords if v.z < low + 0.25)
    foot /= foot_n
    dists = sorted((v - foot).length for v in coords)
    cut = dists[int(len(dists) * 0.9)]
    tip_pts = [v for v in coords if (v - foot).length >= cut]
    tip = sum(tip_pts, Vector()) / len(tip_pts)
    chord = tip - foot
    chord_len2 = chord.length_squared

    def line_dist(v):
        t = (v - foot).dot(chord) / chord_len2
        return ((v - foot) - chord * t).length

    outer = sorted(coords, key=line_dist)[-max(8, len(coords) // 12):]
    bow = sum(outer, Vector()) / len(outer)
    origin = circumcenter(foot, bow, tip)
    if origin is None:
        print('PALM straighten skipped, bend is straight')
        return
    radius = (foot - origin).length
    normal = (bow - foot).cross(tip - foot)
    normal.normalize()
    foot_dir = (foot - origin).normalized()
    # Tangent at the foot, used so arc length runs toward the tip.
    spin = normal.cross(foot_dir)
    if (tip - foot).dot(spin) < 0:
        normal = -normal
        spin = -spin

    def polar(point):
        arm = point - origin
        flat = arm - normal * arm.dot(normal)
        direction = flat.normalized()
        angle = math.atan2(spin.dot(direction), foot_dir.dot(direction))
        on_arc = origin + direction * radius
        return angle, on_arc, normal.cross(direction).normalized()

    for v in trunk.data.vertices:
        angle, on_arc, tangent = polar(v.co)
        v.co = Vector((0, 0, radius * angle)) + frame(tangent) @ (v.co - on_arc)
    trunk.data.update()
    clear_custom_normals(trunk.data)

    # The crown already faces up. Carry it to the new tip without the trunk's
    # unbend, or the fronds roll onto their backs.
    angle, on_arc, tangent = polar(tip)
    new_tip = Vector((0, 0, radius * angle)) + frame(tangent) @ (tip - on_arc)
    print(f'PALM arc radius {radius:.2f} m, sweep {math.degrees(angle):.1f} deg, length {new_tip.z:.2f} m')

    # Unrolling lifts one side of the foot. Tip the trunk until the rim that rested on the
    # ground is level again; the lean this leaves is the tree's overhang.
    ring = np.array([trunk.data.vertices[i].co for i in rim])
    center = Vector(ring.mean(axis=0))
    up = Vector(np.linalg.svd(ring - ring.mean(axis=0))[2][2])
    if up.z < 0:
        up = -up
    level = frame(up)
    for v in trunk.data.vertices:
        v.co = center + level @ (v.co - center)
    trunk.data.update()
    new_tip = center + level @ (new_tip - center)
    print(f'PALM foot leveled by {math.degrees(up.angle(Vector((0, 0, 1)))):.1f} deg')
    delta = new_tip - tip
    for leaf in leaves:
        for v in leaf.data.vertices:
            v.co += delta
        leaf.data.update()
        clear_custom_normals(leaf.data)


for name, parts in palms.items():
    bpy.ops.object.select_all(action='DESELECT')
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    trunk = next(p for p in parts if 'Trunk' in p.name)
    leaves = [p for p in parts if p is not trunk]
    before = lean_of(trunk)
    if before[2] > 15:
        straighten(trunk, leaves)
        after = lean_of(trunk)
        print(f'PALM {name} lean {before[2]:.1f} deg -> {after[2]:.1f} deg, height {after[0]:.2f} m')

    # Trunk foot: centroid of the trunk's lowest 30 cm.
    low = min(v.co.z for v in trunk.data.vertices)
    foot = [v.co for v in trunk.data.vertices if v.co.z < low + 0.3]
    base = sum(foot, Vector()) / len(foot)
    offset = Vector((base.x, base.y, low))
    for p in parts:
        for v in p.data.vertices:
            v.co -= offset
        p.data.update()

    root = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(root)
    for p in parts:
        p.parent = root
        p.name = f'{name}_{"Trunk" if "Trunk" in p.name else "Leaves"}'
        while len(p.data.uv_layers) > 1:
            p.data.uv_layers.remove(p.data.uv_layers[-1])
    raw = len(trunk.data.polygons)
    uv_safe_decimate.decimate(
        trunk,
        lambda co: FOOT_TOL if co.z < FOOT_TOP else TRUNK_TOL,
        lambda co: FOOT_TURN if co.z < FOOT_TOP else TRUNK_TURN,
    )
    height = max(v.co.z for p in parts for v in p.data.vertices)
    tris = sum(len(p.data.polygons) for p in parts)
    print(f'PALM {name} height {height:.2f} m, trunk {raw} -> {len(trunk.data.polygons)}, {tris} faces')

bpy.ops.export_scene.gltf(
    filepath=OUT,
    export_format='GLB',
    export_image_format='WEBP',
    export_texcoords=True,
    export_normals=True,
    export_tangents=False,
)
print(f'PALMS file {os.path.getsize(OUT) / 1e6:.2f} MB')
