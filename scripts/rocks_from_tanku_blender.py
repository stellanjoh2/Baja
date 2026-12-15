"""Pulls the low rocks out of TankU's vegetation pack into public/models/tanku_rocks.glb.

Each rock becomes a root mesh (RockLow_01–05) with its footprint centered on the origin and
its base at z = 0, ready to instance beside the road.

Run headless:
    Blender -b --factory-startup --python prototype/scripts/rocks_from_tanku_blender.py
"""
import os

import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.expanduser('~/Cursor/Blender-Test01/proto/public/models/vegetation.glb')
OUT = os.path.join(HERE, '..', 'public', 'models', 'tanku_rocks.glb')
KEEP = [
    ('Rocks_low', 'RockLow_01'),
    ('Rocks_low.001', 'RockLow_02'),
    ('Rocks_low.002', 'RockLow_03'),
    ('Rocks_low.003', 'RockLow_04'),
    ('Rocks_low.004', 'RockLow_05'),
]

bpy.ops.wm.read_homefile(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)

rocks = {}
for src, name in KEEP:
    root = bpy.data.objects[src]
    parts = [c for c in root.children_recursive if c.type == 'MESH']
    for p in parts:
        world = p.matrix_world.copy()
        p.parent = None
        p.matrix_world = world
    rocks[name] = parts

keep = {p for parts in rocks.values() for p in parts}
for o in list(bpy.data.objects):
    if o not in keep:
        bpy.data.objects.remove(o)

for name, parts in rocks.items():
    bpy.ops.object.select_all(action='DESELECT')
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    vs = [v.co for p in parts for v in p.data.vertices]
    lo = Vector((min(v.x for v in vs), min(v.y for v in vs), min(v.z for v in vs)))
    hi = Vector((max(v.x for v in vs), max(v.y for v in vs), max(v.z for v in vs)))
    offset = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
    for p in parts:
        for v in p.data.vertices:
            v.co -= offset
        p.data.update()
        while len(p.data.uv_layers) > 1:
            p.data.uv_layers.remove(p.data.uv_layers[-1])

    root = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(root)
    for p in parts:
        p.parent = root
        p.name = name
    size = hi - lo
    print(f'ROCK {name} {size.x:.2f} x {size.y:.2f} m, {size.z:.2f} m tall, {sum(len(p.data.polygons) for p in parts)} faces')

bpy.ops.export_scene.gltf(
    filepath=OUT,
    export_format='GLB',
    export_image_format='AUTO',
    export_texcoords=True,
    export_normals=True,
    export_tangents=False,
)
print(f'ROCKS file {os.path.getsize(OUT) / 1e6:.2f} MB')
