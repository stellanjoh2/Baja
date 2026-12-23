"""Builds the TV helicopter, with its camera rig, into public/models/helicopter.glb.

Starts from originals/models/low_poly_helicopter.glb (hull, fin, fan ring and rotor hub), swaps its
texture for flat paints from src/palette.js, and adds glass seals, door seams, skids, aerials, lamps
and a stabilized camera under the nose.

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python scripts/helicopter_blender.py

Also writes originals/helicopter.blend. With `-- <folder>` it renders check pictures there too.

The file is in meters, centered as src/helicopter.js flies it. Blender: nose -X, up Z, port side -Y.
Nodes the game looks for:
  Body         everything that stays put
  MainRotor    where the spinning discs go
  TailRotor
  GimbalPan    turns about its own up axis
  GimbalTilt   child of it; pitches about the side to side axis. The lens looks along -X
  GimbalLens   child of that, at the front glass
"""
import math
import os
import re
import sys

import bpy
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, '..')
SRC = os.path.join(ROOT, 'originals', 'models', 'low_poly_helicopter.glb')
OUT = os.path.join(ROOT, 'public', 'models', 'helicopter.glb')
BLEND = os.path.join(ROOT, 'originals', 'helicopter.blend')

# Source units to meters, and the middle of the source's box: the point the game flies.
SCALE = 0.0038
# The camera ball: where its middle hangs, and its radius.
BALL = Vector((-4.0, 0, -2.13))
BALL_R = 0.45

palette = open(os.path.join(ROOT, 'src', 'palette.js')).read()


def shade(name):
    if isinstance(name, int):
        value = name
    else:
        value = int(re.search(rf'export const {name} = 0x([0-9a-f]{{6}})', palette).group(1), 16)
    rgb = [(value >> s & 255) / 255 for s in (16, 8, 0)]
    return (*(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb), 1.0)


# name: color, roughness, metalness, and how much of each of red, green and blue is kept. The palette's red
# turns orange in the low sun on something this big and close, so it goes on deeper here.
PAINTS = {
    'Red': ('RED', 0.36, 0.0, (0.62, 0.45, 0.6)),
    'White': (0xe9e6de, 0.4, 0.0),
    # Any smoother and the low sun's glint blooms over the whole door.
    'Glass': (0x323c46, 0.24, 0.0),
    'Seal': (0x17181a, 0.75, 0.0),
    'Black': (0x1d1e20, 0.42, 0.1),
    'Steel': (0x8b8f94, 0.38, 0.6),
    'Burnt': (0x3a3532, 0.55, 0.5),
    'Lens': (0x0c1a33, 0.03, 0.0),
    'LampRed': (0xff2a20, 0.2, 0.0),
    'LampGreen': (0x2fd36a, 0.2, 0.0),
    'LampWhite': (0xfdfaf0, 0.15, 0.0),
}

bpy.ops.wm.read_homefile(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
scene = bpy.context.scene
scene.frame_set(1)
bpy.context.view_layer.update()

MATS = {}
for name, (color, rough, metal, *keep) in PAINTS.items():
    tone = [c * k for c, k in zip(shade(color), (*(keep[0] if keep else (1, 1, 1)), 1))]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.use_backface_culling = True
    bsdf = m.node_tree.nodes['Principled BSDF']
    bsdf.inputs['Base Color'].default_value = tone
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metal
    m.diffuse_color = tone
    MATS[name] = m

# ---------------------------------------------------------------- the source, in meters, repainted

lo, hi = Vector((1e9,) * 3), Vector((-1e9,) * 3)
meshes = [o for o in scene.objects if o.type == 'MESH']
for o in meshes:
    for c in o.bound_box:
        w = o.matrix_world @ Vector(c)
        lo = Vector(map(min, lo, w))
        hi = Vector(map(max, hi, w))
TO_METERS = Matrix.Scale(SCALE, 4) @ Matrix.Translation(-(lo + hi) / 2)

placed = {o.name: TO_METERS @ o.matrix_world for o in meshes}
for o in meshes:
    o.parent = None
    o.animation_data_clear()
    o.matrix_world = placed[o.name]
for o in [o for o in scene.objects if o.type != 'MESH']:
    bpy.data.objects.remove(o)
bpy.context.view_layer.update()

image = next(i for i in bpy.data.images if i.size[0] > 8)
W, H = image.size
pixels = image.pixels[:]


def texel(mesh, poly):
    uv = mesh.uv_layers.active.data
    u = sum(uv[i].uv[0] for i in poly.loop_indices) / poly.loop_total % 1
    v = sum(uv[i].uv[1] for i in poly.loop_indices) / poly.loop_total % 1
    at = (int(v * H) * W + int(u * W)) * 4
    return pixels[at:at + 3]


def repaint(o, pick):
    mesh = o.data
    names = [pick(texel(mesh, p), o.matrix_world @ p.center) for p in mesh.polygons]
    mesh.materials.clear()
    used = sorted(set(n for n in names if n))
    for n in used:
        mesh.materials.append(MATS[n])
    for p, n in zip(mesh.polygons, names):
        p.material_index = used.index(n) if n else 0
    return names


def drop_faces(o, doomed):
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bm.faces.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.faces[i] for i in doomed], context='FACES')
    bm.to_mesh(o.data)
    bm.free()


def middle(o):
    pts = [o.matrix_world @ v.co for v in o.data.vertices]
    return Vector([(min(p[k] for p in pts) + max(p[k] for p in pts)) / 2 for k in range(3)])


hull = bpy.data.objects['Copter_Palette_0']
fan = bpy.data.objects['Propeller_Palette_0']
rotor = bpy.data.objects['Propeller_2_Palette_0']
MAIN_AT = rotor.matrix_world.translation.copy()
TAIL_AT = middle(fan)


def hull_paint(c, at):
    if c[0] > 0.7 and c[1] < 0.4:
        return 'Red'
    if c[0] > 0.6:
        return 'White'
    return 'Burnt' if at.z > 1.2 else 'Glass'


repaint(hull, hull_paint)
for name in ('Tail_part_Palette_0', 'Cylinder_Palette_0'):
    repaint(bpy.data.objects[name], lambda c, at: 'Red')
# The discs stand in for the blades. The hub stays, and it is round enough not to need spinning.
blades = [i for i, n in enumerate(repaint(rotor, lambda c, at: 'Black' if c[1] > 0.2 and c[0] < 0.6 else 'Red')) if n == 'Black']
drop_faces(rotor, blades)
bpy.data.objects.remove(fan)
bpy.data.objects.remove(bpy.data.objects['Legs_Palette_0'])

verts = [hull.matrix_world @ v.co for v in hull.data.vertices]
TREE = BVHTree.FromPolygons(verts, [tuple(p.vertices) for p in hull.data.polygons])


def cast(origin, way):
    hit, normal, _, _ = TREE.ray_cast(Vector(origin), Vector(way).normalized())
    if hit is None:
        raise SystemExit(f'nothing on the hull from {origin} along {way}')
    if normal.dot(Vector(way)) > 0:
        normal = -normal
    return hit, normal


def flank(x, z, side):
    return cast((x, side * 6, z), (0, -side, 0))


def belly(x, y=0):
    return cast((x, y, -6), (0, 0, 1))


def roof(x, y=0):
    return cast((x, y, 6), (0, 0, -1))


# ---------------------------------------------------------------- building blocks

class Part:
    """Collects shapes and becomes one object, with its origin at `at`."""

    def __init__(self, name, at=(0, 0, 0)):
        self.name, self.at = name, Vector(at)
        self.verts, self.faces, self.mats = [], [], []

    def add(self, points, faces, mat):
        base = len(self.verts)
        self.verts += [Vector(p) for p in points]
        self.faces += [tuple(base + i for i in f) for f in faces]
        self.mats += [mat] * len(faces)

    def rings(self, rings, mat, caps=(True, True)):
        """Skins a row of equal rings. Points run counterclockwise seen from the far end."""
        n = len(rings[0])
        faces = [(r * n + i, r * n + (i + 1) % n, (r + 1) * n + (i + 1) % n, (r + 1) * n + i)
                 for r in range(len(rings) - 1) for i in range(n)]
        if caps[0]:
            faces.append(tuple(reversed(range(n))))
        if caps[1]:
            faces.append(tuple(range((len(rings) - 1) * n, len(rings) * n)))
        self.add([p for ring in rings for p in ring], faces, mat)

    def lathe(self, at, axis, profile, mat, sides=12, caps=(True, True)):
        """profile: (distance along the axis, radius), from start to end."""
        at, axis = Vector(at), Vector(axis).normalized()
        u = axis.orthogonal().normalized()
        v = axis.cross(u)
        self.rings([[at + axis * d + (u * math.cos(a) + v * math.sin(a)) * r
                     for a in (2 * math.pi * i / sides for i in range(sides))] for d, r in profile], mat, caps)

    def tube(self, path, radius, mat, sides=6):
        path = [Vector(p) for p in path]
        radii = radius if isinstance(radius, (list, tuple)) else [radius] * len(path)
        rings, u = [], None
        for i, p in enumerate(path):
            way = (path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).normalized()
            u = way.orthogonal().normalized() if u is None else (u - way * u.dot(way)).normalized()
            v = way.cross(u)
            rings.append([p + (u * math.cos(a) + v * math.sin(a)) * radii[i]
                          for a in (2 * math.pi * k / sides for k in range(sides))])
        self.rings(rings, mat)

    def box(self, at, size, mat, turn=None):
        at = Vector(at)
        pts = [Vector((sx * size[0] / 2, sy * size[1] / 2, sz * size[2] / 2))
               for sz in (-1, 1) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        if turn:
            pts = [turn @ p for p in pts]
        self.add([at + p for p in pts],
                 [(3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], mat)

    def plate(self, outline, thick, mat):
        """A flat blade: the outline in the plane y = const, thickened sideways."""
        pts = [Vector(p) for p in outline]
        area = sum(a.x * b.z - b.x * a.z for a, b in zip(pts, pts[1:] + pts[:1]))
        if area < 0:
            pts.reverse()
        half = Vector((0, thick / 2, 0))
        self.rings([[p + half for p in pts], [p - half for p in pts]], mat)

    def ribbon(self, points, width, mat, closed=False):
        """A thin strip lying on the hull. points: (position, normal)."""
        n = len(points)
        left, right = [], []
        for i, (p, normal) in enumerate(points):
            a = points[(i - 1) % n if closed else max(i - 1, 0)][0]
            b = points[(i + 1) % n if closed else min(i + 1, n - 1)][0]
            into, out = (p - a).normalized(), (b - p).normalized()
            if into.length < 0.5:
                into = out
            if out.length < 0.5:
                out = into
            way = (into + out).normalized()
            side = normal.cross(way).normalized()
            # Mitered, so the strip keeps its width round a corner.
            reach = width / 2 / max(0.5, way.dot(out))
            left.append(p + side * reach)
            right.append(p - side * reach)
        faces = []
        for i in range(n if closed else n - 1):
            k = (i + 1) % n
            faces.append((n + i, n + k, k, i))
        self.add(left + right, faces, mat)

    def build(self, parent=None, sharp=38):
        mesh = bpy.data.meshes.new(self.name)
        mesh.from_pydata([v - self.at for v in self.verts], [], self.faces)
        used = sorted(set(self.mats))
        for m in used:
            mesh.materials.append(MATS[m])
        for p, m in zip(mesh.polygons, self.mats):
            p.material_index = used.index(m)
            p.use_smooth = True
        mesh.set_sharp_from_angle(angle=math.radians(sharp))
        o = bpy.data.objects.new(self.name, mesh)
        scene.collection.objects.link(o)
        o.location = self.at
        if parent:
            o.parent = parent
            o.location = self.at - parent.matrix_world.translation
        bpy.context.view_layer.update()
        return o


LIFT = 0.012
kit = Part('Details')


def on_flank(path, side, step=0.22, lift=LIFT):
    """Follows straight lines between (x, z) corners over the hull's side."""
    out = []
    for (x0, z0), (x1, z1) in zip(path, path[1:]):
        n = max(1, round(math.hypot(x1 - x0, z1 - z0) / step))
        for i in range(n):
            hit, normal = flank(x0 + (x1 - x0) * i / n, z0 + (z1 - z0) * i / n, side)
            out.append((hit + normal * lift, normal))
    hit, normal = flank(*path[-1], side)
    out.append((hit + normal * lift, normal))
    return out


# ---------------------------------------------------------------- glass seals

# Every pane gets a black rubber edge: the outline of each patch of glass.
def pane_loops():
    mesh = hull.data
    glass = [i for i, m in enumerate(mesh.materials) if m.name == 'Glass'][0]
    key = lambda i: tuple(round(c, 3) for c in verts[i])
    edges, normals = {}, {}
    for p in mesh.polygons:
        if p.material_index != glass:
            continue
        ids = [key(i) for i in p.vertices]
        normal = (hull.matrix_world.to_3x3() @ p.normal).normalized()
        for a, b in zip(ids, ids[1:] + ids[:1]):
            edges[(a, b)] = True
            normals.setdefault(a, Vector()).__iadd__(normal)
    outer = {}
    for a, b in edges:
        if (b, a) not in edges:
            outer.setdefault(a, []).append(b)
    loops = []
    while outer:
        start = at = next(iter(outer))
        loop = []
        while at in outer:
            loop.append(at)
            nexts = outer[at]
            step = nexts.pop()
            if not nexts:
                del outer[at]
            at = step
            if at == start:
                break
        if len(loop) > 2:
            loops.append([(Vector(k), normals[k].normalized()) for k in loop])
    return loops


for loop in pane_loops():
    kit.ribbon([(p + n * LIFT, n) for p, n in loop], 0.07, 'Seal', closed=True)

# ---------------------------------------------------------------- doors, both sides

for side in (-1, 1):
    # Front door, then the sliding cabin door with its rail behind. The lines run between the panes.
    kit.ribbon(on_flank([(-3.57, -0.1), (-3.57, -1.08), (-3.42, -1.22), (-2.2, -1.22)], side), 0.03, 'Seal')
    kit.ribbon(on_flank([(-2.2, -1.22), (-2.2, 1.1), (-0.14, 1.15), (-0.14, -1.22), (-2.2, -1.22)], side), 0.03, 'Seal')
    kit.tube([p for p, _ in on_flank([(-0.14, -0.14), (1.6, -0.14)], side, step=0.4, lift=0.03)], 0.028, 'Steel', sides=4)
    hit, normal = flank(-1.95, -0.24, side)
    kit.box(hit + normal * 0.03, (0.26, 0.06, 0.06), 'Black')

# ---------------------------------------------------------------- engine deck

for side in (-1, 1):
    # Air intakes: three dark slots in the cowling.
    for i in range(3):
        a, b = -1.05 + i * 0.3, -1.05 + i * 0.3
        kit.ribbon(on_flank([(a, 1.72), (b + 0.08, 2.05)], side, step=0.4), 0.13, 'Seal')
    kit.ribbon(on_flank([(-0.1, 1.62), (0.02, 2.12)], side), 0.025, 'Seal')

# Mast and swashplate, filling the gap the blades left in the hub.
kit.lathe(MAIN_AT + Vector((0, 0, -0.35)), (0, 0, 1), [(0, 0.2), (0.2, 0.2), (0.22, 0.33), (0.7, 0.33)], 'Black', 12)

# ---------------------------------------------------------------- nose

for side in (-1, 1):
    # Wipers, parked along the windshield, and the air speed probes.
    foot, normal = cast((-6, side * 0.32, 0.12), (1, 0, 0))
    tip, tip_normal = cast((-6, side * 0.62, 0.62), (1, 0, 0))
    kit.tube([foot + normal * 0.05, tip + tip_normal * 0.05], 0.018, 'Black', sides=4)
    hit, normal = flank(-4.1, -0.55, side)
    kit.tube([hit, hit + Vector((-0.1, side * 0.14, 0)), hit + Vector((-0.5, side * 0.14, 0))], [0.03, 0.03, 0.015], 'Steel', sides=5)

# Wire cutters: a hooked blade over the cabin.
hit, _ = roof(-2.35)
kit.plate([hit + Vector(p) for p in ((0.45, 0, -0.03), (-0.1, 0, -0.06), (-0.62, 0, 0.42), (-0.5, 0, 0.44), (-0.12, 0, 0.16), (0.3, 0, 0.12))], 0.05, 'Black')

# ---------------------------------------------------------------- aerials and lamps

hit, _ = roof(-1.75, 0.3)
kit.tube([hit, hit + Vector((0.3, 0, 1.0))], [0.016, 0.007], 'Black', sides=4)
hit, _ = roof(3.4)
kit.plate([hit + Vector(p) for p in ((0, 0, -0.03), (0.34, 0, -0.03), (0.42, 0, 0.34), (0.26, 0, 0.34))], 0.04, 'White')
hit, _ = roof(4.6)
kit.tube([hit, hit + Vector((0.28, 0, 0.8))], [0.016, 0.007], 'Black', sides=4)
hit, _ = belly(2.3)
kit.plate([hit + Vector(p) for p in ((0, 0, 0.03), (0.3, 0, 0.03), (0.4, 0, -0.26), (0.26, 0, -0.26))], 0.04, 'White')

# Search light under the cabin.
hit, _ = belly(-1.9, 0.75)
kit.lathe(hit + Vector((0, 0, 0.05)), (0, 0, -1), [(0, 0.07), (0.14, 0.07)], 'Black', 8)
kit.lathe(hit + Vector((0.14, 0, -0.2)), (-1, 0, -0.35), [(0, 0.1), (0.1, 0.17), (0.3, 0.18)], 'Black', 12, (True, False))
kit.lathe(hit + Vector((0.14, 0, -0.2)) + Vector((-1, 0, -0.35)).normalized() * 0.27, (-1, 0, -0.35), [(0, 0.17), (0.02, 0.12)], 'LampWhite', 12, (False, True))

# Red to port and green to starboard, out on the tail plane's tips, and a beacon on the fin.
plane_tips = {}
for side in (-1, 1):
    pts = [p for p in verts if p.x > 4 and p.y * side > 1]
    if pts:
        edge = max(pts, key=lambda p: p.y * side)
        front = min((p for p in pts if abs(p.y - edge.y) < 0.1), key=lambda p: p.x)
        kit.lathe(front + Vector((0.04, 0, 0)), (-1, 0, 0), [(0, 0.06), (0.08, 0.06), (0.13, 0.03)],
                  'LampRed' if side < 0 else 'LampGreen', 6)
fin = [p for o in ('Tail_part_Palette_0', 'Copter_Palette_0') for p in
       (bpy.data.objects[o].matrix_world @ v.co for v in bpy.data.objects[o].data.vertices)]
top = max(p.z for p in fin)
crown = [p for p in fin if p.z > top - 0.05]
mid = sum(crown, Vector()) / len(crown)
kit.lathe((mid.x, mid.y, top - 0.02), (0, 0, 1), [(0, 0.09), (0.05, 0.09)], 'Black', 8)
kit.lathe((mid.x, mid.y, top + 0.03), (0, 0, 1), [(0, 0.07), (0.09, 0.065), (0.13, 0.03)], 'LampRed', 8, (False, True))

# ---------------------------------------------------------------- skids

SKID_Y, SKID_Z = 1.72, -2.78
LEGS = (-2.75, 0.55)
for side in (-1, 1):
    y = side * SKID_Y
    kit.tube([(-4.15, y, SKID_Z + 0.5), (-3.95, y, SKID_Z + 0.24), (-3.6, y, SKID_Z + 0.05), (-3.2, y, SKID_Z), (1.9, y, SKID_Z)],
             [0.05, 0.07, 0.08, 0.08, 0.08], 'Black', 7)
    # A step along the doors.
    kit.tube([(LEGS[0], side * 1.5, -2.28), (LEGS[1], side * 1.5, -2.28)], 0.045, 'Black', 5)
for x in LEGS:
    # Just under the keel, so the hull never swallows it.
    under = belly(x)[0].z - 0.1
    kit.tube([(x, y, z) for y, z in ((-SKID_Y, SKID_Z), (-1.55, -2.35), (-1.2, under - 0.08), (-0.8, under), (0.8, under),
                                     (1.2, under - 0.08), (1.55, -2.35), (SKID_Y, SKID_Z))], 0.075, 'Black', 7)
    for side in (-1, 1):
        hit, _ = belly(x, side * 0.6)
        kit.box((x, side * 0.6, (hit.z + under) / 2), (0.2, 0.16, hit.z - under + 0.14), 'Black')
        kit.lathe((x - 0.13, side * SKID_Y, SKID_Z), (1, 0, 0), [(0, 0.11), (0.26, 0.11)], 'Black', 8)

# Tail bumper, under the fin.
low = min((p for p in fin if p.x > 7 and abs(p.y) < 0.25), key=lambda p: p.z)
kit.tube([low + Vector((-0.5, 0, 0.1)), low + Vector((0.1, 0, -0.28)), low + Vector((0.6, 0, -0.3))], 0.035, 'Black', 5)

# ---------------------------------------------------------------- camera rig: the fixed part

PAN_Z = BALL.z + BALL_R + 0.13
hit, _ = belly(BALL.x)
kit.lathe((BALL.x, 0, hit.z + 0.15), (0, 0, -1), [(0, 0.2), (hit.z + 0.15 - PAN_Z - 0.1, 0.2)], 'Black', 10, (False, False))
# The round damper plate, and the arms that carry it back to the keel.
kit.lathe((BALL.x, 0, PAN_Z + 0.13), (0, 0, -1), [(0, 0.36), (0.03, 0.41), (0.1, 0.41), (0.13, 0.36)], 'Black', 20)
for side in (-1, 1):
    back, _ = belly(-2.95, side * 0.42)
    kit.tube([(BALL.x + 0.2, side * 0.26, PAN_Z + 0.08), (-3.4, side * 0.4, PAN_Z + 0.02), back + Vector((0, 0, 0.05))], 0.045, 'Black', 5)
    hit, _ = belly(-3.45, side * 0.3)
    kit.tube([(BALL.x + 0.33, side * 0.16, PAN_Z + 0.1), hit + Vector((0, 0, 0.05))], 0.02, 'Steel', 4)

details = kit.build()

# ---------------------------------------------------------------- the part that pans

pan = Part('GimbalPan', (BALL.x, 0, PAN_Z))
pan.lathe((BALL.x, 0, PAN_Z), (0, 0, -1), [(0, 0.3), (0.06, 0.3), (0.12, 0.24)], 'Steel', 16, (False, False))
for side in (-1, 1):
    # The fork: down from the turntable and round to the ball's axle.
    arm = []
    for a in range(0, 91, 18):
        t = math.radians(a)
        r = BALL_R + 0.095
        arm.append((side * r * math.sin(t), BALL.z + r * math.cos(t)))
    rings = []
    for k, (y, z) in enumerate(arm):
        out = Vector((0, y, z - BALL.z)).normalized()
        half = Vector((0.17 - 0.02 * k / 5, 0, 0))
        c = Vector((BALL.x, y, z))
        ring = [c - half - out * 0.045, c + half - out * 0.045, c + half + out * 0.045, c - half + out * 0.045]
        rings.append(ring if side > 0 else ring[::-1])
    pan.rings(rings, 'Black')
    pan.lathe((BALL.x, side * (BALL_R - 0.02), BALL.z), (0, side, 0), [(0, 0.2), (0.15, 0.2), (0.19, 0.15)], 'Black', 14)
    pan.lathe((BALL.x, side * (BALL_R + 0.165), BALL.z), (0, side, 0), [(0, 0.1), (0.025, 0.08)], 'Steel', 10, (False, True))
pan_node = pan.build()

# ---------------------------------------------------------------- the ball with the lens

tilt = Part('GimbalTilt', BALL)
STACKS = 10
ball = [(-BALL_R * math.cos(math.pi * i / STACKS), max(0.002, BALL_R * math.sin(math.pi * i / STACKS))) for i in range(STACKS + 1)]
tilt.lathe(BALL, (0, 1, 0), ball, 'Black', 20)
# A pale band round the back, so his turning reads from behind too.
tilt.lathe(BALL, (-1, 0, 0), [(-d, math.sqrt(BALL_R ** 2 - d * d) + 0.007) for d in (0.29, 0.255, 0.22)], 'Steel', 20, (False, False))
LENS_OUT = 0.86
tilt.lathe(BALL, (-1, 0, 0), [(0.3, 0.3), (0.5, 0.3), (0.52, 0.25), (0.7, 0.25), (0.71, 0.285), (LENS_OUT, 0.295), (LENS_OUT, 0.25), (LENS_OUT - 0.1, 0.225)],
           'Black', 20, (False, False))
tilt.lathe(BALL, (-1, 0, 0), [(0.585, 0.262), (0.63, 0.262)], 'Steel', 20, (False, False))
# The front glass is a shallow dome, so it catches the sky.
tilt.lathe(BALL, (-1, 0, 0), [(LENS_OUT - 0.1, 0.226), (LENS_OUT - 0.07, 0.16), (LENS_OUT - 0.055, 0.07), (LENS_OUT - 0.053, 0.002)], 'Lens', 20, (False, True))
# The operator's spotter lens beside it.
tilt.lathe(BALL + Vector((0, 0.1, 0.37)), (-1, 0, 0), [(0.1, 0.075), (0.36, 0.075), (0.36, 0.055), (0.33, 0.05)], 'Black', 10, (False, False))
tilt.lathe(BALL + Vector((0, 0.1, 0.37)), (-1, 0, 0), [(0.33, 0.052), (0.34, 0.002)], 'Lens', 10, (False, True))
tilt_node = tilt.build(parent=pan_node)

# ---------------------------------------------------------------- tidy up and write


def empty(name, at, parent=None):
    o = bpy.data.objects.new(name, None)
    scene.collection.objects.link(o)
    o.parent = parent
    o.location = Vector(at) - (parent.matrix_world.translation if parent else Vector())
    return o


body = empty('Body', (0, 0, 0))
for o in [hull, rotor, details] + [bpy.data.objects[n] for n in ('Tail_part_Palette_0', 'Cylinder_Palette_0')]:
    m = o.matrix_world.copy()
    o.parent = body
    o.matrix_world = m
empty('MainRotor', MAIN_AT)
empty('TailRotor', TAIL_AT)
empty('GimbalLens', BALL + Vector((-LENS_OUT, 0, 0)), tilt_node)
bpy.context.view_layer.update()

for o in scene.objects:
    if o.type == 'MESH':
        while o.data.uv_layers:
            o.data.uv_layers.remove(o.data.uv_layers[0])
        o.data.calc_loop_triangles()
        print(f'{o.name:24} {len(o.data.loop_triangles)} triangles')
for m in [m for m in bpy.data.materials if m.name not in PAINTS]:
    bpy.data.materials.remove(m)
for i in list(bpy.data.images):
    bpy.data.images.remove(i)

bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_animations=False, export_yup=True, export_apply=False)
bpy.ops.wm.save_as_mainfile(filepath=BLEND, compress=True)
print('wrote', os.path.normpath(OUT), os.path.getsize(OUT))

# ---------------------------------------------------------------- check pictures

if '--' in sys.argv:
    folder = sys.argv[sys.argv.index('--') + 1]
    scene.render.engine = 'BLENDER_EEVEE'
    scene.render.resolution_x, scene.render.resolution_y = 1400, 800
    scene.view_settings.view_transform = 'Standard'
    world = bpy.data.worlds.new('w')
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs[0].default_value = (0.45, 0.62, 0.85, 1)
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy = 3.5
    sun.rotation_euler = (0.7, -0.5, 0)
    scene.collection.objects.link(sun)
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    scene.collection.objects.link(cam)
    scene.camera = cam
    pan_node.rotation_euler.z = math.radians(-35)
    tilt_node.rotation_euler.y = math.radians(-30)
    for name, at, look, lens in (
        ('side', (0, -22, 0), (2, 0, 0), 45), ('front', (-14, -9, 1.5), (0, 0, -0.2), 45), ('under', (-9, -8, -6), (-0.5, 0, -0.5), 45),
        ('rig', (-7.6, -4.2, -1.6), (-3.8, 0, -1.7), 50), ('rear', (12, 9, 5), (1, 0, 0), 40), ('top', (-7, 7, 8), (-0.5, 0, 0.5), 45)):
        cam.location = at
        cam.data.lens = lens
        cam.rotation_euler = (Vector(look) - Vector(at)).to_track_quat('-Z', 'Y').to_euler()
        scene.render.filepath = os.path.join(folder, f'heli_{name}.png')
        bpy.ops.render.render(write_still=True)
