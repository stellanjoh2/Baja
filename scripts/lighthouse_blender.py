"""Turns the Sketchfab lighthouse into public/models/lighthouse.glb.

The source arrives upside down at ~158k triangles, most of it in the round railing bars and the
over-tessellated tower bands. It is flipped upright, joined per material, collapse-decimated to a
landmark budget, thinned further where that moves nothing (uv_safe_decimate.py), centered on the
origin with its base at y = 0, and its maps cut to TEX_SIZE.

Run headless:
    Blender -b --factory-startup --python prototype/scripts/lighthouse_blender.py
"""
import math
import os

import sys

import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import uv_safe_decimate  # noqa: E402
SRC = os.path.join(HERE, '..', 'originals', 'models', 'lighthouse.glb')
OUT = os.environ.get('LIGHTHOUSE_OUT', os.path.join(HERE, '..', 'public', 'models', 'lighthouse.glb'))
TEX_SIZE = 512
# Fraction of faces kept per source mesh; tiny meshes (door, windows) are left alone.
RATIOS = {
    'Lighthouse_Red_0': 0.08,
    'Lighthouse_White_0': 0.08,
    'Lighthouse_Slate_0': 0.06,
    'Lamp_Slate_0': 0.35,
    'Lamp_LampGlass_0': 0.35,
}
# After that collapse, uv_safe_decimate.py drops what else can go with the surface moving at most
# SAFE_TOL meters and normals turning at most SAFE_TURN degrees, UVs and stripe borders kept in place.
SAFE_TOL, SAFE_TURN = 0.03, 12.0

bpy.ops.wm.read_homefile(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)

meshes = [o for o in bpy.data.objects if o.type == 'MESH']
for o in meshes:
    world = o.matrix_world.copy()
    o.parent = None
    o.matrix_world = Matrix.Rotation(math.pi, 4, 'X') @ world
for o in list(bpy.data.objects):
    if o not in meshes:
        bpy.data.objects.remove(o)

bpy.ops.object.select_all(action='DESELECT')
for o in meshes:
    o.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

before = sum(len(o.data.polygons) for o in meshes)
for o in meshes:
    ratio = RATIOS.get(o.name)
    if not ratio:
        continue
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.remove_doubles(threshold=0.0005)
    bpy.ops.object.mode_set(mode='OBJECT')
    mod = o.modifiers.new('Decimate', 'DECIMATE')
    mod.decimate_type = 'COLLAPSE'
    mod.ratio = ratio
    mod.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=mod.name)
    with bpy.context.temp_override(object=o, active_object=o, selected_objects=[o], selected_editable_objects=[o]):
        bpy.ops.mesh.customdata_custom_splitnormals_clear()
        bpy.ops.object.shade_auto_smooth(angle=math.radians(40))
    for m in list(o.modifiers):
        bpy.ops.object.modifier_apply(modifier=m.name)

# Bounds before the safe cut, so the model sits exactly where it did without it.
pts = [v.co for o in meshes for v in o.data.vertices]
lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
for o in meshes:
    if RATIOS.get(o.name):
        # Open borders (the red and white stripes meet there) keep every vertex, so no seam can open.
        uv_safe_decimate.decimate(o, SAFE_TOL, SAFE_TURN, keep=lambda v: v.is_boundary)
offset = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
for o in meshes:
    for v in o.data.vertices:
        v.co -= offset
    o.data.update()
    o.name = o.data.name = o.name.removesuffix('_0')

# Painted walls ship at roughness 0 and read as chrome under the HDRI; transmission on the
# windows would cost three.js a second scene pass, so plain alpha blending stands in for it.
for mat in bpy.data.materials:
    if not mat.node_tree:
        continue
    bsdf = next((n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if not bsdf:
        continue
    bsdf.inputs['Transmission Weight'].default_value = 0.0
    bsdf.inputs['Coat Weight'].default_value = 0.0
    if mat.name in ('material', 'White', 'Slate', 'OutsideWindows'):
        bsdf.inputs['Roughness'].default_value = 0.8
        bsdf.inputs['Metallic'].default_value = 0.0
    if mat.name == 'material':
        mat.name = 'Red'

for img in bpy.data.images:
    if img.size[0] > TEX_SIZE or img.size[1] > TEX_SIZE:
        w, h = img.size
        k = TEX_SIZE / max(w, h)
        img.scale(max(1, round(w * k)), max(1, round(h * k)))

after = sum(len(o.data.polygons) for o in meshes)
size = hi - lo
for o in meshes:
    print(f'LIGHTHOUSE {o.name}: {len(o.data.polygons)} tris')
print(f'LIGHTHOUSE {before} -> {after} tris, {size.x:.2f} x {size.y:.2f} m, {size.z:.2f} m tall')

bpy.ops.export_scene.gltf(
    filepath=OUT,
    export_format='GLB',
    export_image_format='JPEG',
    export_texcoords=True,
    export_normals=True,
    export_tangents=False,
)
print(f'LIGHTHOUSE file {os.path.getsize(OUT) / 1e6:.2f} MB')
