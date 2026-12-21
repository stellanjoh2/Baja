"""Splits the stylized cactus pack (originals/models/stylized_cactus/stylized_cactus_small.obj) into public/models/cacti.glb.

The pack's four cacti become top-level meshes Cactus_01..Cactus_04 (large prickly pear, small prickly pear,
plain barrel, barrel with buds), each with its footprint centered on the origin and its base at y = 0, in meters.

They share one material with the pack's base color, normal and roughness maps (from stylized_cactus_small.zip, also
kept in originals/models/stylized_cactus), cut from 2048 to TEX_SIZE here. Run scripts/shrink_textures.py after:
it makes the 256 px versions the game ships with.

Run headless:
    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python prototype/scripts/cacti_blender.py
"""
import os

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, '..', 'originals', 'models', 'stylized_cactus', 'stylized_cactus_small.obj')
TEX = os.path.join(HERE, '..', 'originals', 'models', 'stylized_cactus')
OUT = os.path.join(HERE, '..', 'public', 'models', 'cacti.glb')
# Max units are centimeters.
UNIT = 0.01
TEX_SIZE = 1024

bpy.ops.wm.read_homefile(use_empty=True)
bpy.ops.wm.obj_import(filepath=SRC, use_split_groups=True, global_scale=UNIT)

objs = sorted((o for o in bpy.data.objects if o.type == 'MESH'), key=lambda o: o.name)
assert len(objs) == 4, [o.name for o in objs]
bpy.ops.object.select_all(action='DESELECT')
for o in objs:
    o.select_set(True)
bpy.context.view_layer.objects.active = objs[0]
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)


def image(name, color):
    img = bpy.data.images.load(os.path.join(TEX, f'cactus_small_{name}.png'))
    img.scale(TEX_SIZE, TEX_SIZE)
    img.colorspace_settings.name = 'sRGB' if color else 'Non-Color'
    # Color as JPEG to keep the file small; data maps as PNG so the normals stay clean.
    img.file_format = 'JPEG' if color else 'PNG'
    return img


mat = bpy.data.materials.new('Cactus')
mat.use_nodes = True
nodes, links = mat.node_tree.nodes, mat.node_tree.links
bsdf = nodes['Principled BSDF']
bsdf.inputs['Metallic'].default_value = 0
base = nodes.new('ShaderNodeTexImage')
base.image = image('Base_Color', True)
links.new(base.outputs['Color'], bsdf.inputs['Base Color'])
rough = nodes.new('ShaderNodeTexImage')
rough.image = image('Roughness', False)
links.new(rough.outputs['Color'], bsdf.inputs['Roughness'])
normal = nodes.new('ShaderNodeTexImage')
normal.image = image('Normal_OpenGL', False)
normal_map = nodes.new('ShaderNodeNormalMap')
links.new(normal.outputs['Color'], normal_map.inputs['Color'])
links.new(normal_map.outputs['Normal'], bsdf.inputs['Normal'])

for i, o in enumerate(objs, 1):
    o.name = o.data.name = f'Cactus_{i:02d}'
    me = o.data
    # Foot on the ground, footprint centered.
    xs = [v.co.x for v in me.vertices]
    ys = [v.co.y for v in me.vertices]
    zs = [v.co.z for v in me.vertices]
    cx, cy, z0 = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2, min(zs)
    for v in me.vertices:
        v.co.x -= cx
        v.co.y -= cy
        v.co.z -= z0
    me.materials.clear()
    me.materials.append(mat)
    print(f'CACTUS {o.name} height {max(zs) - z0:.2f} m, {len(me.polygons)} faces')

bpy.ops.export_scene.gltf(
    filepath=OUT,
    export_format='GLB',
    export_yup=True,
    export_apply=True,
    export_vertex_color='NONE',
    export_texcoords=True,
    export_normals=True,
    export_image_format='AUTO',
)
print('WROTE', OUT)
