"""Pulls the straight palms out of TankU's vegetation pack into public/models/palms.glb.

Each palm becomes a root node (Palm_01, Palm_03, Palm_04) with its trunk foot at the origin
and two meshes, trunk and leaves. Palm_02 is skipped: its trunk bends ~51 degrees.

Run headless:
    Blender -b --factory-startup --python prototype/scripts/palms_from_tanku_blender.py
"""
import os

import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.expanduser('~/Cursor/Blender-Test01/proto/public/models/vegetation.glb')
OUT = os.path.join(HERE, '..', 'public', 'models', 'palms.glb')
KEEP = ['Palm_01', 'Palm_03', 'Palm_04']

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

for name, parts in palms.items():
    bpy.ops.object.select_all(action='DESELECT')
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Trunk foot: centroid of the trunk's lowest 30 cm.
    trunk = next(p for p in parts if 'Trunk' in p.name)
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
    height = max(v.co.z for p in parts for v in p.data.vertices)
    tris = sum(len(p.data.polygons) for p in parts)
    print(f'PALM {name} height {height:.2f} m, {tris} faces')

bpy.ops.export_scene.gltf(
    filepath=OUT,
    export_format='GLB',
    export_image_format='AUTO',
    export_texcoords=True,
    export_normals=True,
    export_tangents=False,
)
print(f'PALMS file {os.path.getsize(OUT) / 1e6:.2f} MB')
