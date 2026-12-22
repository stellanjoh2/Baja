"""TV broadcast van, built on the stylized food truck.

Strips the truck's roof railing, serving hatches, counters and kitchen, swaps in the
plain cream atlas, then adds livery side panels, drilled roof rails, a cab platform,
equipment and two satellite dishes. Two materials: the truck's own and 'TvVanLivery'.

Blender Z-up, cab toward -Y (glTF +Z), wheels on z = 0, same size as the food truck's source.
Run tv_van_texture.py first.

Blender -b --factory-startup --python prototype/scripts/tv_van_blender.py
"""
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import uv_safe_decimate  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
MODELS = os.path.join(HERE, '..', 'public', 'models')
TEX = os.path.abspath(os.path.join(HERE, '..', 'originals', 'textures'))
OUT = os.environ.get('TV_VAN_OUT', os.path.join(MODELS, 'tv_van.glb'))
BLEND = os.environ.get('TV_VAN_BLEND', os.path.join(HERE, '..', 'originals', 'tv_van.blend'))
# The food truck as bought: the game's copy has KTX2 textures, which Blender can't import.
TRUCK = os.path.join(HERE, '..', 'originals', 'models', 'stylized_food_truck.glb')

SWATCH = {n: i for i, n in enumerate(['charcoal', 'steel', 'body', 'dish', 'red', 'orange', 'teal'])}
ROOF = 2.38
# Body thinning (uv_safe_decimate.py), meters and degrees: the same limits as the food truck's in
# glb_uv_safe_decimate_blender.py. The livery is left whole: its print must not move at all.
THIN_TOL, THIN_TURN = 0.02, 12.0
# Side panel: covers the hatch opening, stops behind the cab door and before the rear corner.
SIDE = {'y0': -0.66, 'y1': 2.68, 'z0': 0.50, 'z1': 2.22, 'x0': 0.80, 'x1': 0.85}


def px(x, y):
    return (x / 1024, 1 - y / 1024)


def load_body():
    bpy.ops.import_scene.gltf(filepath=TRUCK, merge_vertices=True)
    obj = next(o for o in bpy.data.objects if o.type == 'MESH')
    world = obj.matrix_world.copy()
    obj.parent = None
    obj.matrix_world = world
    for o in [o for o in bpy.data.objects if o is not obj]:
        bpy.data.objects.remove(o)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    strip(obj.data)
    thin(obj)
    mat = obj.data.materials[0]
    mat.name = 'TvVanBody'
    bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    link = bsdf.inputs['Base Color'].links[0]
    link.from_node.image = bpy.data.images.load(os.path.join(TEX, 'tv_van_body.webp'))
    return obj


def strip(me):
    """Drop whole pieces by their bounds. Pieces are split at UV seams, so weld by position to find them."""
    root = {}

    def find(a):
        while root[a] != a:
            root[a] = root[root[a]]
            a = root[a]
        return a

    key = [tuple(round(c * 2000) for c in v.co) for v in me.vertices]
    for k in key:
        root[k] = k
    for p in me.polygons:
        a = find(key[p.vertices[0]])
        for v in p.vertices[1:]:
            root[find(key[v])] = a
    bounds = {}
    for v, k in zip(me.vertices, key):
        lo, hi = bounds.setdefault(find(k), (Vector(v.co), Vector(v.co)))
        for i in range(3):
            lo[i] = min(lo[i], v.co[i])
            hi[i] = max(hi[i], v.co[i])

    def unwanted(lo, hi):
        railing = lo.z > 2.34
        hatch = abs(lo.x + hi.x) > 1.6 and lo.y > -0.3 and hi.y < 1.9 and lo.z > 1.1
        kitchen = lo.x > -0.78 and hi.x < 0.78 and lo.y > -0.8 and hi.y < 2.2 and lo.z > 0.4
        return railing or hatch or kitchen

    gone = {r for r, (lo, hi) in bounds.items() if unwanted(lo, hi)}
    print('pieces', len(bounds), 'removed', len(gone))
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.verts[i] for i, k in enumerate(key) if find(k) in gone], context='VERTS')
    bm.to_mesh(me)
    bm.free()


def thin(obj):
    """Drop what can go without moving the surface or the print; the bounding box stays exact."""
    vs = [v.co for v in obj.data.vertices]
    lo = [min(v[i] for v in vs) for i in range(3)]
    hi = [max(v[i] for v in vs) for i in range(3)]

    def keep(v):
        return any(abs(v.co[i] - lo[i]) < 1e-5 or abs(v.co[i] - hi[i]) < 1e-5 for i in range(3))

    before, after = uv_safe_decimate.decimate(obj, THIN_TOL, THIN_TURN, keep=keep)
    print('thinned body', before, '->', after)


class Kit:
    """New parts, all on the livery texture."""

    def __init__(self):
        self.bm = bmesh.new()
        self.uv = self.bm.loops.layers.uv.new('UVMap')

    def paint(self, faces, color, smooth=False):
        u = px(448 + SWATCH[color] * 64 + 32, 608)
        for f in faces:
            f.smooth = smooth
            for l in f.loops:
                l[self.uv].uv = u

    def add(self, make, color, matrix, smooth=False):
        before = set(self.bm.faces)
        make(matrix)
        faces = [f for f in self.bm.faces if f not in before]
        self.paint(faces, color, smooth)
        return faces

    def box(self, lo, hi, color, matrix=Matrix(), bevel=0.0):
        lo, hi = Vector(lo), Vector(hi)
        m = matrix @ Matrix.Translation((lo + hi) / 2) @ Matrix.Diagonal((*(hi - lo), 1))
        before = set(self.bm.faces)
        made = bmesh.ops.create_cube(self.bm, size=1, matrix=m)
        if bevel:
            edges = {e for v in made['verts'] for e in v.link_edges}
            bmesh.ops.bevel(self.bm, geom=list(edges), offset=bevel, segments=2, profile=0.5, affect='EDGES')
        faces = [f for f in self.bm.faces if f not in before]
        self.paint(faces, color)
        return faces

    def tube(self, a, b, r, color, matrix=Matrix(), sides=8, r2=None):
        a, b = Vector(a), Vector(b)
        m = matrix @ Matrix.Translation((a + b) / 2) @ (b - a).to_track_quat('Z', 'Y').to_matrix().to_4x4()
        faces = self.add(lambda m: bmesh.ops.create_cone(
            self.bm, cap_ends=True, segments=sides, radius1=r, radius2=r if r2 is None else r2,
            depth=(b - a).length, matrix=m), color, m)
        for f in faces:
            f.smooth = len(f.verts) == 4
        return faces


def side_panels(kit):
    s = SIDE
    for sign in (-1, 1):
        xs = sorted((sign * s['x0'], sign * s['x1']))
        faces = kit.box((xs[0], s['y0'], s['z0']), (xs[1], s['y1'], s['z1']), 'body', bevel=0.012)
        for f in faces:
            for l in f.loops:
                co = l.vert.co
                # The art reads left to right from outside on both sides.
                u = (co.y - s['y0']) / (s['y1'] - s['y0'])
                if sign < 0:
                    u = 1 - u
                v = (s['z1'] - co.z) / (s['z1'] - s['z0'])
                l[kit.uv].uv = px(2 + u * 1020, 2 + v * 474)
        # Side markers on the dark band.
        for y in (0.0, 0.95):
            x = sorted((sign * s['x1'], sign * (s['x1'] + 0.014)))
            kit.box((x[0], y - 0.05, 0.63), (x[1], y + 0.05, 0.68), 'orange')


def roof(kit):
    for sign in (-1, 1):
        xs = sorted((sign * 0.765, sign * 0.79))
        y0, y1 = -1.72, 2.74
        faces = kit.box((xs[0], y0, 2.36), (xs[1], y1, 2.50), 'steel')
        for f in faces:
            if abs(f.normal.x) > 0.9:
                for l in f.loops:
                    u = (l.vert.co.y - y0) / (y1 - y0)
                    v = (2.50 - l.vert.co.z) / 0.14
                    l[kit.uv].uv = px(440 + u * 576, 498 + v * 36)
    for y in (-1.70, -0.55, 0.45, 2.70):
        kit.box((-0.77, y - 0.025, 2.40), (0.77, y + 0.025, 2.45), 'steel')
    # Rolled awning on both long sides.
    for sign in (-1, 1):
        kit.tube((sign * 0.85, -1.0, 2.43), (sign * 0.85, 1.35, 2.43), 0.062, 'body', sides=10)
        for y in (-1.0, 1.35):
            kit.tube((sign * 0.85, y - 0.02, 2.43), (sign * 0.85, y + 0.02, 2.43), 0.07, 'charcoal', sides=10)
    # Platform over the cab for the front dish.
    z0, z1 = 2.45, 2.66
    for x in (-0.52, 0.52):
        kit.box((x - 0.025, -1.70, z1 - 0.05), (x + 0.025, -0.55, z1), 'steel')
        for y in (-1.67, -0.58):
            kit.box((x - 0.025, y - 0.025, z0 - 0.05), (x + 0.025, y + 0.025, z1 - 0.05), 'steel')
    for y in (-1.67, -1.12, -0.58):
        kit.box((-0.52, y - 0.025, z1 - 0.05), (0.52, y + 0.025, z1), 'steel')
    kit.box((-0.40, -1.45, z1), (0.40, -0.80, z1 + 0.03), 'charcoal')
    # Flight case and air conditioner between the dishes.
    kit.box((-0.60, -0.30, ROOF), (-0.10, 0.25, ROOF + 0.26), 'body', bevel=0.03)
    kit.box((0.10, -0.32, ROOF), (0.62, 0.30, ROOF + 0.20), 'charcoal', bevel=0.03)
    # Whip antennas at the back.
    for x, h in ((-0.64, 1.35), (0.64, 1.0)):
        kit.tube((x, 2.58, 2.40), (x, 2.58, 2.52), 0.035, 'charcoal')
        kit.tube((x, 2.58, 2.52), (x, 2.58, 2.52 + h), 0.013, 'charcoal', sides=6, r2=0.007)


def dish(kit, base, radius, yaw, elevation, lift):
    """base: foot on the roof. yaw 0 faces the cab end (-Y), positive toward +X. lift: hub height."""
    turn = Matrix.Translation(base) @ Matrix.Rotation(yaw, 4, 'Z')
    # Turntable and yoke.
    kit.tube((0, 0, 0), (0, 0, 0.10), radius * 0.34, 'charcoal', turn, sides=14)
    kit.box((-radius * 0.22, -0.11, 0.10), (radius * 0.22, 0.17, lift * 0.55), 'charcoal', turn, bevel=0.02)
    for x in (-1, 1):
        a = x * radius * 0.25
        kit.box((a - 0.03, -0.02, 0.10), (a + 0.03, 0.14, lift + 0.07), 'dish', turn, bevel=0.01)
    # Dish frame: +Z out of the face, +Y up the face, origin at the hub.
    c, s = math.cos(elevation), math.sin(elevation)
    out, up = Vector((0, -c, s)), Vector((0, s, c))
    right = up.cross(out)
    face = Matrix((right, up, out)).transposed().to_4x4()
    hub = turn @ Matrix.Translation((0, 0.06, lift)) @ face
    kit.tube((-radius * 0.28, 0, 0), (radius * 0.28, 0, 0), 0.05, 'dish', hub)
    kit.box((-radius * 0.2, -radius * 0.2, 0.0), (radius * 0.2, radius * 0.2, 0.09), 'charcoal', hub)

    # Shell: front and back paraboloids sharing a rim.
    segs, rings, depth, thick, gap = 32, 5, radius * 0.17, 0.028, 0.10
    tall = 1.06

    def ring(r, z):
        return [kit.bm.verts.new(hub @ Vector((
            math.sin(i / segs * math.tau) * r, math.cos(i / segs * math.tau) * r * tall, z))) for i in range(segs)]

    for front in (True, False):
        made = []
        z = gap + (thick if front else 0)
        tip = kit.bm.verts.new(hub @ Vector((0, 0, z)))
        prev = None
        for k in range(1, rings + 1):
            r = k / rings
            cur = ring(r * radius, z + depth * r * r)
            for i in range(segs):
                j = (i + 1) % segs
                made.append(kit.bm.faces.new((tip, cur[i], cur[j]) if prev is None else (prev[i], cur[i], cur[j], prev[j])))
            prev = cur
        if front:
            lip = prev
            # ring() runs clockwise seen from the front.
            for f in made:
                f.normal_flip()
        else:
            for i in range(segs):
                j = (i + 1) % segs
                kit.paint([kit.bm.faces.new((prev[i], lip[i], lip[j], prev[j]))], 'steel')
        kit.paint(made, 'dish', True)
        if front:
            inv = hub.inverted()
            for f in made:
                for l in f.loops:
                    p = inv @ l.vert.co
                    l[kit.uv].uv = px(216 + p.x / radius * 198, 696 - p.y / (radius * tall) * 198)

    # Feed boom: two arms off the lower rim, meeting in front of the dish.
    tip = Vector((0, -radius * 0.62, radius * 1.18))
    for x in (-1, 1):
        root = Vector((x * radius * 0.42, -radius * 0.88, gap + depth * 0.85))
        elbow = Vector((x * radius * 0.24, -radius * 1.0, radius * 0.72))
        end = tip + Vector((x * 0.06, 0, 0))
        kit.tube(root, elbow, 0.026, 'charcoal', hub)
        kit.tube(elbow, end, 0.024, 'charcoal', hub)
        # Strut back to the yoke.
        kit.tube(root, (x * radius * 0.2, -radius * 0.15, 0.02), 0.024, 'charcoal', hub)
    kit.box(tip - Vector((0.11, 0.05, 0.05)), tip + Vector((0.11, 0.08, 0.07)), 'charcoal', hub, bevel=0.012)
    horn = (Vector((0, 0, gap)) - tip).normalized()
    kit.tube(tip, tip + horn * 0.16, 0.035, 'steel', hub, sides=10, r2=0.06)


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    body = load_body()
    kit = Kit()
    side_panels(kit)
    roof(kit)
    # Both look at the same patch of sky, off the cab end and toward the road side (-X).
    dish(kit, Vector((0, -1.12, 2.69)), 0.60, math.radians(-24), math.radians(24), 0.62)
    kit.box((-0.50, 0.75, ROOF), (0.50, 2.15, ROOF + 0.17), 'charcoal', bevel=0.06)
    dish(kit, Vector((0, 1.40, ROOF + 0.15)), 0.82, math.radians(-38), math.radians(30), 0.72)

    me = bpy.data.meshes.new('Livery')
    kit.bm.normal_update()
    kit.bm.to_mesh(me)
    mat = bpy.data.materials.new('TvVanLivery')
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    img = mat.node_tree.nodes.new('ShaderNodeTexImage')
    img.image = bpy.data.images.load(os.path.join(TEX, 'tv_van_livery.webp'))
    mat.node_tree.links.new(img.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = 0.55
    bsdf.inputs['Metallic'].default_value = 0.0
    mat.use_backface_culling = True
    me.materials.append(mat)
    extra = bpy.data.objects.new('TvVan_Livery', me)
    bpy.context.scene.collection.objects.link(extra)
    body.name = body.data.name = 'TvVan_Body'
    print('tris', [(o.name, sum(len(p.vertices) - 2 for p in o.data.polygons)) for o in (body, extra)])

    bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(BLEND))
    bpy.ops.export_scene.gltf(filepath=os.path.abspath(OUT), export_format='GLB', export_image_format='AUTO')


main()
