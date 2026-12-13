"""TankU's US flag, halved in triangles, with the bare shaft shortened.

The source is a 9.36 m harbor mast: 300 tris of cloth on a 16×11 grid and 786 tris
of pole, pad and rope. The cloth is resampled to 8 columns (same outline and UVs).
The steel is collapse-decimated so the whole prop lands near half the triangles.
Everything above the lower collar slides down 4 m, so the finial tops out near 5.4 m
and the flag stays hooked on its rings. The pad stays on the ground at the origin.

Run headless:
    Blender -b --factory-startup --python prototype/scripts/flag_from_tanku_blender.py
"""
import os

import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.expanduser('~/Cursor/Blender-Test01/proto/public/models/flag.glb')
OUT = os.path.join(HERE, '..', 'public', 'models', 'flag.glb')

# Bare shaft above the lower collar. Sliding this down keeps the base, the flag and the finial.
COLLAR_Z = 1.7
DROP = 4.0
# 16 columns -> 8, including both hems. 11 rows stay so the stripes still bend.
FLAG_COLS = 8

bpy.ops.wm.read_homefile(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)

flag = bpy.data.objects['Flag']
pole = bpy.data.objects['FlagPole']
before = len(flag.data.polygons) + len(pole.data.polygons)

for v in pole.data.vertices:
    if v.co.z > COLLAR_Z:
        v.co.z -= DROP
pole.data.update()
for v in flag.data.vertices:
    v.co.z -= DROP
flag.data.update()

me = flag.data
uv_layer = me.uv_layers.active.data
uvs = {}
for poly in me.polygons:
    for li in poly.loop_indices:
        vi = me.loops[li].vertex_index
        uvs[vi] = uv_layer[li].uv.copy()

cols = sorted({round(v.co.x, 4) for v in me.vertices})
rows = sorted({round(v.co.z, 4) for v in me.vertices})
lookup = {}
for v in me.vertices:
    lookup[(round(v.co.x, 4), round(v.co.z, 4))] = v

def at(x, z):
    c0 = max(c for c in cols if c <= x + 1e-4)
    c1 = min(c for c in cols if c >= x - 1e-4)
    v0 = lookup[(c0, z)]
    if abs(c1 - c0) < 1e-6:
        return v0.co.copy(), uvs[v0.index].copy()
    t = (x - c0) / (c1 - c0)
    v1 = lookup[(c1, z)]
    return v0.co.lerp(v1.co, t), uvs[v0.index].lerp(uvs[v1.index], t)

xs = [cols[0] + (cols[-1] - cols[0]) * i / (FLAG_COLS - 1) for i in range(FLAG_COLS)]
coords = []
vert_uv = []
for z in rows:
    zr = round(z, 4)
    for x in xs:
        co, uv = at(x, zr)
        coords.append(co)
        vert_uv.append(uv)

faces = []
nc = FLAG_COLS
for iz in range(len(rows) - 1):
    for ix in range(nc - 1):
        a = iz * nc + ix
        faces.append((a, a + 1, a + nc + 1, a + nc))

mesh = bpy.data.meshes.new('Flag')
mesh.from_pydata(coords, [], faces)
mesh.update()
mesh.materials.append(me.materials[0])
uv = mesh.uv_layers.new(name='UVMap')
for poly in mesh.polygons:
    for li, vi in zip(poly.loop_indices, poly.vertices):
        uv.data[li].uv = vert_uv[vi]
if mesh.polygons[0].normal.y * me.polygons[0].normal.y < 0:
    mesh.flip_normals()
old = flag.data
flag.data = mesh
bpy.data.meshes.remove(old)
mesh.name = 'Flag'

bpy.context.view_layer.objects.active = pole
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.mesh.separate(type='MATERIAL')
bpy.ops.object.mode_set(mode='OBJECT')

parts = [o for o in bpy.data.objects if o.type == 'MESH' and o != flag]
flag_tris = len(flag.data.polygons) * 2
other = 0
steel = None
for o in parts:
    name = o.data.materials[0].name if o.data.materials else ''
    tris = len(o.data.polygons)
    if 'Steel' in name:
        steel = o
        o.name = o.data.name = 'Pole'
    elif 'Concrete' in name:
        other += tris
        o.name = o.data.name = 'Base'
    elif 'Rope' in name:
        other += tris
        o.name = o.data.name = 'Rope'
    else:
        other += tris

target = round(before * 0.5)
ratio = max(0.05, min(1, (target - flag_tris - other) / len(steel.data.polygons)))
mod = steel.modifiers.new('Decimate', 'DECIMATE')
mod.decimate_type = 'COLLAPSE'
mod.ratio = ratio
mod.use_collapse_triangulate = True
bpy.context.view_layer.objects.active = steel
bpy.ops.object.modifier_apply(modifier=mod.name)

def bounds(obj):
    pts = [obj.matrix_world @ v.co for v in obj.data.vertices]
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    return lo, hi

for o in [o for o in bpy.data.objects if o.type == 'MESH']:
    lo, hi = bounds(o)
    print(f'FLAG {o.name}: {len(o.data.polygons)} polys  z {lo.z:.3f}..{hi.z:.3f}  x {lo.x:.3f}..{hi.x:.3f}')

steel_tris = len(steel.data.polygons)
total = flag_tris + steel_tris + other
top = max(bounds(o)[1].z for o in bpy.data.objects if o.type == 'MESH')
print(f'FLAG {before} -> {total} tris ({100 * total / before:.0f}%), pole top {top:.2f} m')
print(f'FLAG steel ratio {ratio:.3f}, flag tris {flag_tris}, hoist x {min(v.co.x for v in flag.data.vertices):.4f}')

bpy.ops.export_scene.gltf(
    filepath=OUT,
    export_format='GLB',
    export_image_format='AUTO',
    export_texcoords=True,
    export_normals=True,
    export_tangents=False,
)
print(f'FLAG file {os.path.getsize(OUT) / 1e3:.0f} KB')
