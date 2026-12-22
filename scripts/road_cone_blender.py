"""Rebuilds public/models/road_cone.glb as a lighter lathe of the same cone.

The first glb (originals/models/road_cone.glb, converted from models/source/RoadCone.obj) is 592
triangles: a rounded base plate with bevelled edges, a 16- and 32-sided body, a white band on a
recessed orange shell, and a hollow inside. This keeps its sizes, its two materials (taken from
that file unchanged) and its node names, and draws it with:

- a base plate 0.546 m square and 0.046 m thick, corners rounded with one extra point each;
- a 12-sided body on the same profile, with the band flush on the cone line as before;
- the open top rim, with a short funnel inside so the hole still reads dark from above.

Base at z = 0 (y = 0 in glTF), centered on the origin, 0.92 m tall; src/cones.js scales it.

Run headless:
    Blender -b --factory-startup --python prototype/scripts/road_cone_blender.py
"""
import math
import os

import bpy
import bmesh

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, '..', 'originals', 'models', 'road_cone.glb')
OUT = os.environ.get('ROAD_CONE_OUT', os.path.join(HERE, '..', 'public', 'models', 'road_cone.glb'))
SIDES = 12
PLATE_HALF, PLATE_TOP, CORNER = 0.273, 0.046, 0.048
# Body profile, (height, radius), from the source rings.
FOOT = (PLATE_TOP, 0.233)
BODY = [(0.125, 0.207), (0.331, 0.170)]
BAND = [(0.331, 0.170), (0.534, 0.134)]
TOP = [(0.534, 0.134), (0.92, 0.065)]
RIM_IN = 0.052
FUNNEL_DEPTH = 0.17

bpy.ops.wm.read_homefile(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
mats = {m.name: m for m in bpy.data.materials}


def ring(bm, z, r, phase=0.0):
    return [bm.verts.new((r * math.cos(phase + 2 * math.pi * i / SIDES), r * math.sin(phase + 2 * math.pi * i / SIDES), z))
            for i in range(SIDES)]


def band(bm, lower, upper, smooth=True):
    n = len(lower)
    for i in range(n):
        f = bm.faces.new((lower[i], lower[(i + 1) % n], upper[(i + 1) % n], upper[i]))
        f.smooth = smooth


def plate_outline(bm, z):
    """Rounded square: per corner the two tangent points and one on the arc."""
    pts = []
    inner = PLATE_HALF - CORNER
    for qx, qy in ((1, 1), (-1, 1), (-1, -1), (1, -1)):
        cx, cy = qx * inner, qy * inner
        base = math.atan2(qy, qx)
        for a in (-math.pi / 4, 0.0, math.pi / 4):
            t = base + a
            pts.append((cx + CORNER * math.cos(t), cy + CORNER * math.sin(t)))
    # Order counter-clockwise by angle so the rings line up.
    pts.sort(key=lambda p: math.atan2(p[1], p[0]) % (2 * math.pi))
    return [bm.verts.new((x, y, z)) for x, y in pts]


def stitch(bm, outer, inner):
    """Triangles between two closed loops of points in counter-clockwise angle order, facing up."""
    def ang(v):
        return math.atan2(v.co.y, v.co.x) % (2 * math.pi)
    seq = sorted([(ang(v), 0, i) for i, v in enumerate(outer)] + [(ang(v), 1, i) for i, v in enumerate(inner)])
    loops = (outer, inner)
    cur = [None, None]
    # Start from the last point of each loop (wrapping around).
    cur[0] = max(range(len(outer)), key=lambda i: ang(outer[i]))
    cur[1] = max(range(len(inner)), key=lambda i: ang(inner[i]))
    for _, which, i in seq:
        a, b = outer[cur[0]], inner[cur[1]]
        nxt = loops[which][i]
        # outer edge goes counter-clockwise; inner is nearer the middle, so (outer, next, inner) is up.
        if which == 0:
            f = bm.faces.new((a, nxt, b))
        else:
            f = bm.faces.new((a, nxt, b))
        f.smooth = False
        cur[which] = i


def orange_mesh():
    bm = bmesh.new()
    bottom = plate_outline(bm, 0.0)
    top = plate_outline(bm, PLATE_TOP)
    bm.faces.new(list(reversed(bottom))).smooth = False
    band(bm, bottom, top, smooth=False)
    foot = ring(bm, *FOOT)
    # Plate top: a strip between the square's outline and the cone's foot, both 12 points but at
    # different angles, so it is stitched by walking both loops in angle order.
    stitch(bm, top, foot)
    lower = foot
    for z, r in BODY:
        upper = ring(bm, z, r)
        band(bm, lower, upper)
        lower = upper
    # Under the white band the orange is not drawn; the band continues the surface.
    start = ring(bm, *TOP[0])
    lower = start
    for z, r in TOP[1:]:
        upper = ring(bm, z, r)
        band(bm, lower, upper)
        lower = upper
    rim_in = ring(bm, TOP[-1][0], RIM_IN)
    for i in range(SIDES):
        bm.faces.new((lower[i], lower[(i + 1) % SIDES], rim_in[(i + 1) % SIDES], rim_in[i])).smooth = False
    tip = bm.verts.new((0, 0, TOP[-1][0] - FUNNEL_DEPTH))
    for i in range(SIDES):
        bm.faces.new((rim_in[i], rim_in[(i + 1) % SIDES], tip)).smooth = True
    return bm


def white_mesh():
    bm = bmesh.new()
    lower = ring(bm, *BAND[0])
    upper = ring(bm, *BAND[1])
    band(bm, lower, upper)
    return bm


def replace(name, bm, mat):
    obj = bpy.data.objects[name]
    # Hard edges where faces meet at more than 40 degrees (plate, rim); the body stays round.
    for e in bm.edges:
        if len(e.link_faces) == 2 and e.calc_face_angle(0) > math.radians(40):
            e.smooth = False
    bmesh.ops.triangulate(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    obj.data = me
    print(f'CONE {name}: {len(me.polygons)} tris')


replace('ConeOrange', orange_mesh(), mats['ConeOrange'])
replace('ConeWhite', white_mesh(), mats['ConeWhite'])

bpy.ops.export_scene.gltf(
    filepath=OUT,
    export_format='GLB',
    export_normals=True,
    export_texcoords=False,
    export_tangents=False,
)
print(f'CONE file {os.path.getsize(OUT) / 1e3:.0f} KB')
