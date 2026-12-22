"""Pulls bushes and low plants out of TankU's vegetation pack into public/models/plants.glb.

Each plant becomes a root node (Bush_01–04, Plant_01–08, Dry_Plant_01–04) with its
footprint centered on the origin and its base at z = 0. Palms and rocks stay out.

Before export, uv_safe_decimate.py drops the triangles that can go without moving the surface more
than 1 cm (or turning a normal more than 8 degrees); see PLANT_TOL. The bushes' leaf clusters are
folded five-triangle fans, so none of them can go; the long-leaved plants lose about half.

Run headless:
    Blender -b --factory-startup --python prototype/scripts/plants_from_tanku_blender.py
"""
import os

import sys

import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import uv_safe_decimate  # noqa: E402
SRC = os.path.expanduser('~/Cursor/Blender-Test01/proto/public/models/vegetation.glb')
OUT = os.environ.get('PLANTS_OUT', os.path.join(HERE, '..', 'public', 'models', 'plants.glb'))
# Largest move of the surface (source meters) and turn of a normal (degrees) the triangle cut may make.
PLANT_TOL = 0.01
PLANT_TURN = 8.0
KEEP = [
    'Bush_01', 'Bush_02', 'Bush_03', 'Bush_04',
    'Plant_01', 'Plant_02', 'Plant_03', 'Plant_04',
    'Plant_05', 'Plant_06', 'Plant_07', 'Plant_08',
    'Dry_Plant_01', 'Dry_Plant_02', 'Dry_Plant_03', 'Dry_Plant_04',
]

bpy.ops.wm.read_homefile(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)

plants = {}
for name in KEEP:
    root = bpy.data.objects[name]
    parts = [c for c in root.children_recursive if c.type == 'MESH']
    for p in parts:
        world = p.matrix_world.copy()
        p.parent = None
        p.matrix_world = world
    plants[name] = parts

keep = {p for parts in plants.values() for p in parts}
for o in list(bpy.data.objects):
    if o not in keep:
        bpy.data.objects.remove(o)

for name, parts in plants.items():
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
    raw = sum(len(p.data.polygons) for p in parts)
    for p in parts:
        p.parent = root
        p.name = name
        uv_safe_decimate.decimate(p, PLANT_TOL, PLANT_TURN)
    size = hi - lo
    radius = max(size.x, size.y) / 2
    tris = sum(len(p.data.polygons) for p in parts)
    print(f'PLANT {name} {size.x:.2f} x {size.y:.2f} m, {size.z:.2f} m tall, radius {radius:.2f}, {raw} -> {tris} faces')

bpy.ops.export_scene.gltf(
    filepath=OUT,
    export_format='GLB',
    export_image_format='AUTO',
    export_texcoords=True,
    export_normals=True,
    export_tangents=False,
)
print(f'PLANTS file {os.path.getsize(OUT) / 1e6:.2f} MB')
