"""Splits the stylized rocks pack into public/models/rocks_small.glb.

Each of the 11 rocks becomes a top-level mesh (Rock_01..Rock_11) with its footprint centered on
the origin and its base at y = 0. Rocks over MAX_TRIS are decimated down to it: in game they are
pebbles a meter or two across, and the pack's 1438-triangle slab was costing as much as a boulder. The shared 4K color map is cut to 1K, and the script prints its
mean linear albedo (black UV padding excluded) for ROCKLET_ALBEDO in src/flora.js.

Run headless:
    Blender -b --factory-startup --python prototype/scripts/rocks_small_blender.py
"""
import os

import bpy
import numpy as np
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, '..', 'originals', 'sounds', 'free_pack_rocks_stylized.glb')
OUT = os.path.join(HERE, '..', 'public', 'models', 'rocks_small.glb')
TEX_SIZE = 1024
# Triangle budget per rock. The smaller ones (36 to 68) are left as they are.
MAX_TRIS = 120
# The slab is the largest and flattest; a few more keep its broken edge.
MAX_TRIS_BY_ROCK = {'Rock_03': 160}

bpy.ops.wm.read_homefile(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)

rocks = sorted((o for o in bpy.data.objects if o.type == 'MESH'), key=lambda o: o.name)
for o in rocks:
    world = o.matrix_world.copy()
    o.parent = None
    o.matrix_world = world
for o in list(bpy.data.objects):
    if o not in rocks:
        bpy.data.objects.remove(o)

bpy.ops.object.select_all(action='DESELECT')
for o in rocks:
    o.select_set(True)
bpy.context.view_layer.objects.active = rocks[0]
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

for i, o in enumerate(rocks, 1):
    name = f'Rock_{i:02d}'
    o.data.calc_loop_triangles()
    tris = len(o.data.loop_triangles)
    budget = MAX_TRIS_BY_ROCK.get(name, MAX_TRIS)
    if tris > budget:
        # Collapse keeps UV seams, so the color map still fits.
        mod = o.modifiers.new('Decimate', 'DECIMATE')
        mod.decimate_type = 'COLLAPSE'
        mod.ratio = budget / tris
        mod.use_collapse_triangulate = True
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.modifier_apply(modifier=mod.name)
        o.data.calc_loop_triangles()
    print(f'ROCK {name} {tris} -> {len(o.data.loop_triangles)} triangles')

    vs = [v.co for v in o.data.vertices]
    lo = Vector((min(v.x for v in vs), min(v.y for v in vs), min(v.z for v in vs)))
    hi = Vector((max(v.x for v in vs), max(v.y for v in vs), max(v.z for v in vs)))
    offset = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
    for v in o.data.vertices:
        v.co -= offset
    o.data.update()
    o.name = o.data.name = name
    size = hi - lo
    print(f'ROCK {o.name} {size.x:.2f} x {size.y:.2f} m, {size.z:.2f} m tall, {len(o.data.polygons)} faces')

mat = rocks[0].data.materials[0]
mat.name = 'RockSmall'
bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
bsdf.inputs['Roughness'].default_value = 1.0
bsdf.inputs['Metallic'].default_value = 0.0

img = next(n for n in mat.node_tree.nodes if n.type == 'TEX_IMAGE').image
img.scale(TEX_SIZE, TEX_SIZE)
px = np.array(img.pixels[:], dtype=np.float32).reshape(-1, 4)[:, :3]
lin = np.where(px <= 0.04045, px / 12.92, ((px + 0.055) / 1.055) ** 2.4)
albedo = lin[lin.max(axis=1) > 0.01].mean(axis=0)
print('ROCKLET_ALBEDO', [round(float(c), 3) for c in albedo])

bpy.ops.export_scene.gltf(
    filepath=OUT,
    export_format='GLB',
    export_image_format='JPEG',
    export_texcoords=True,
    export_normals=True,
    export_tangents=False,
)
print(f'ROCKS file {os.path.getsize(OUT) / 1e6:.2f} MB')
