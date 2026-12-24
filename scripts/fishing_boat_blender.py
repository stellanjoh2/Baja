"""Slims the fishing boat from Fab down to what the game needs.

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P scripts/fishing_boat_blender.py
    KTX=originals/tools/ktx-4.4.2/ktx python3 scripts/compress_textures.py fishing_boat2

Source: originals/models/fishing_boat2.glb, 121 MB. Nine 4096 px PNG textures are 117 MB of that,
and three of them repeat the first set for a few window panes. It also has 86,000 triangles in 84 parts.

Out: public/models/fishing_boat2.glb, in meters, 24.8 m long, bow at +Z, keel at y = 0, in three
meshes (hull, fittings, glass). src/fishingBoat.js places it.
"""
import math
import os

import bpy
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
SOURCE = os.path.join(ROOT, 'originals', 'models', 'fishing_boat2.glb')
TARGET = os.path.join(ROOT, 'public', 'models', 'fishing_boat2.glb')

LENGTH = 24.8
# How far a surface may move when triangles are removed, in meters at game size.
TOLERANCE = 0.03
RATIOS = (0.04, 0.07, 0.1, 0.14, 0.19, 0.25, 0.33, 0.42, 0.52, 0.65, 0.8)
SMOOTH_ANGLE = math.radians(40)
HULL, FITTINGS, GLASS = 'Material.002', 'Material.001', 'glass'
# Longest side in pixels. The fittings' normal map is almost flat, so it is left out.
SIZES = {HULL: {'color': 1024, 'finish': 512, 'normal': 512}, FITTINGS: {'color': 512, 'finish': 256}}


def triangles(mesh):
    return sum(len(p.vertices) - 2 for p in mesh.polygons)


def tree_of(mesh):
    return BVHTree.FromPolygons([v.co for v in mesh.vertices], [p.vertices for p in mesh.polygons])


def samples(mesh):
    return [v.co.copy() for v in mesh.vertices] + [p.center.copy() for p in mesh.polygons]


def error(points, tree):
    return max((tree.find_nearest(p)[3] or 0) for p in points)


def slim(obj):
    """Keeps the fewest triangles that stay within TOLERANCE of the original, measured both ways."""
    source = obj.data
    source_tree, source_points = tree_of(source), samples(source)
    modifier = obj.modifiers.new('slim', 'DECIMATE')
    for ratio in RATIOS:
        modifier.ratio = ratio
        depsgraph = bpy.context.evaluated_depsgraph_get()
        mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(depsgraph))
        if len(mesh.polygons) >= 4 and error(source_points, tree_of(mesh)) < TOLERANCE \
                and error(samples(mesh), source_tree) < TOLERANCE:
            obj.modifiers.clear()
            obj.data = mesh
            return
        bpy.data.meshes.remove(mesh)
    obj.modifiers.clear()


def image_behind(socket):
    node = socket.links[0].from_node
    while node.type != 'TEX_IMAGE':
        node = next(i for i in node.inputs if i.is_linked).links[0].from_node
    return node.image


def shrink(image, size):
    image.scale(size, size)
    image.pack()


bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SOURCE)
parts = [o for o in bpy.context.scene.objects if o.type == 'MESH']

corners = [o.matrix_world @ v.co for o in parts for v in o.data.vertices]
low = Vector([min(c[i] for c in corners) for i in range(3)])
high = Vector([max(c[i] for c in corners) for i in range(3)])
scale = LENGTH / (high.y - low.y)
# The bow is at +Y here. Blender's -Y becomes +Z in the file, so turn the boat around.
fit = (Matrix.Rotation(math.pi, 4, 'Z') @ Matrix.Scale(scale, 4)
       @ Matrix.Translation(-Vector(((low.x + high.x) / 2, (low.y + high.y) / 2, low.z))))

before = after = 0
for part in parts:
    world = part.matrix_world.copy()
    part.parent = None
    part.data = part.data.copy()
    part.data.transform(fit @ world)
    part.matrix_world = Matrix.Identity(4)
    before += triangles(part.data)
    # The file splits corners at every seam; weld them or the parts tear open when slimmed.
    bpy.context.view_layer.objects.active = part
    bpy.ops.object.select_all(action='DESELECT')
    part.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.customdata_custom_splitnormals_clear()
    bpy.ops.mesh.remove_doubles(threshold=0.0005)
    bpy.ops.object.mode_set(mode='OBJECT')
    bpy.context.view_layer.update()
    if triangles(part.data) > 60:
        slim(part)
    bpy.ops.object.shade_smooth_by_angle(angle=SMOOTH_ANGLE)
    after += triangles(part.data)
    print('PART', part.name, triangles(part.data))

for name, sizes in SIZES.items():
    material = bpy.data.materials[name]
    bsdf = next(n for n in material.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    shrink(image_behind(bsdf.inputs['Base Color']), sizes['color'])
    shrink(image_behind(bsdf.inputs['Roughness']), sizes['finish'])
    if 'normal' in sizes:
        shrink(image_behind(bsdf.inputs['Normal']), sizes['normal'])
    else:
        material.node_tree.links.remove(bsdf.inputs['Normal'].links[0])

# Plain tinted panes instead of three textures.
old = bpy.data.materials[GLASS]
glass = bpy.data.materials.new('BoatGlass')
glass.use_nodes = True
bsdf = next(n for n in glass.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
bsdf.inputs['Base Color'].default_value = (0.01, 0.015, 0.02, 1)
bsdf.inputs['Roughness'].default_value = 0.15
bsdf.inputs['Metallic'].default_value = 0
bsdf.inputs['Alpha'].default_value = 0.4
if hasattr(glass, 'surface_render_method'):
    glass.surface_render_method = 'BLENDED'
else:
    glass.blend_method = 'BLEND'

groups = {name: [p for p in parts if p.data.materials[0].name == name] for name in (HULL, FITTINGS, GLASS)}
for name, title in ((HULL, 'BoatHull'), (FITTINGS, 'BoatFittings'), (GLASS, 'BoatGlass')):
    group = groups[name]
    bpy.ops.object.select_all(action='DESELECT')
    for part in group:
        part.select_set(True)
        # One UV set with one name, or joining keeps a set for each name.
        layers = part.data.uv_layers
        while len(layers) > 1:
            layers.remove(layers[-1])
        layers[0].name = 'UVMap'
    bpy.context.view_layer.objects.active = group[0]
    bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = joined.data.name = title
    if name == GLASS:
        joined.data.materials[0] = glass
    else:
        joined.data.materials[0].name = title

for obj in list(bpy.context.scene.objects):
    if obj.type != 'MESH':
        bpy.data.objects.remove(obj)

bpy.ops.export_scene.gltf(filepath=TARGET, export_format='GLB', export_yup=True, export_animations=False,
                          export_tangents=False, export_image_format='AUTO', export_apply=True)
print('TRIANGLES', before, '->', after, 'BYTES', os.path.getsize(TARGET))
