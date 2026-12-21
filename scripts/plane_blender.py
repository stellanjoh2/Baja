"""Bakes light into the plane's paint and writes public/models/plane.glb.

The source has five flat paints and no texture. This gives it one unwrapped mesh with one
texture: the paints from src/palette.js multiplied by a lightmap baked in Cycles.

The lightmap is wide ambient occlusion only. The plane flies in circles, so nothing here may depend
on its heading: sun, sky and sea light stay with the game. Run it again after
changing PAINTS or one of those palette colors.

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python scripts/plane_blender.py

Also writes originals/plane.blend and, for hand edits, originals/textures/plane_{lightmap,paint,color}.png
"""
import math
import os
import re

import bpy
import numpy as np
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, '..')
SRC = os.path.join(ROOT, 'originals', 'models', 'plane.glb')
OUT = os.path.join(ROOT, 'public', 'models', 'plane.glb')
BLEND = os.path.join(ROOT, 'originals', 'plane.blend')
MAPS = os.path.join(ROOT, 'originals', 'textures')

SIZE = 512
MARGIN = 6
SAMPLES = 256
# How far the occlusion reaches, in wingspans. 0.05 is a tight line in the corners; past 0.4 it
# stops growing, since the plane has nothing farther away to shade itself with.
AO_DISTANCE = 0.4
# Raises the occlusion to this power: higher is darker and carries the soft end farther out.
AO_POWER = 3
# How much of the lightmap goes into the color: 0 is flat paint, 1 the full bake.
# Halved from 0.85 on 2026-12-21: the user found the occlusion too dark on the paint.
BLEND_STRENGTH = 0.425
# Source material -> palette name.
PAINTS = {'White': 'CREAM', 'material': 'RED', 'Green_Gras': 'GREEN', 'Black': 'CHARCOAL', 'ND-SOB': 'BLUE_DEEP'}

palette = open(os.path.join(ROOT, 'src', 'palette.js')).read()


def to_linear(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def to_srgb(c):
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.maximum(c, 0) ** (1 / 2.4) - 0.055)


def paint(name):
    value = int(re.search(rf'export const {name} = 0x([0-9a-f]{{6}})', palette).group(1), 16)
    rgb = np.array([(value >> s & 255) / 255 for s in (16, 8, 0)])
    return (*to_linear(rgb), 1.0)


bpy.ops.wm.read_homefile(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC, merge_vertices=True)
scene = bpy.context.scene

body = bpy.data.objects['Plane_0']
parts = [o for o in body.children if o.type == 'MESH']
before = sum(len(o.data.polygons) for o in parts)
bpy.ops.object.select_all(action='DESELECT')
for o in parts:
    o.select_set(True)
bpy.context.view_layer.objects.active = parts[0]
bpy.ops.object.join()
plane = bpy.context.view_layer.objects.active
plane.name = plane.data.name = 'PlaneBody'

# The struts and a few small parts are inside out. The game draws both sides and never showed it,
# but a bake lights the front only, so faces that see the sky from behind and not in front turn round.
DIRS = []
for k in range(96):
    z = 1 - 2 * (k + 0.5) / 96
    DIRS.append(Vector((math.sqrt(1 - z * z) * math.cos(k * 2.39996), math.sqrt(1 - z * z) * math.sin(k * 2.39996), z)))


def open_sky(face, side):
    n = face.normal * side
    start = face.center + n * 1e-4
    return sum(not plane.ray_cast(start, d)[0] for d in DIRS if d.dot(n) > 0)


turned = [open_sky(f, -1) > open_sky(f, 1) + 6 for f in plane.data.polygons]
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_mode(type='FACE')
bpy.ops.mesh.select_all(action='DESELECT')
bpy.ops.object.mode_set(mode='OBJECT')
plane.data.polygons.foreach_set('select', turned)
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.flip_normals()
bpy.ops.object.mode_set(mode='OBJECT')
print('PLANE turned', sum(turned), 'inside-out faces')

# The game never draws the blades, so they must not shade the nose.
for o in bpy.data.objects['Plane-Propeller_1'].children_recursive:
    o.hide_render = True

while plane.data.uv_layers:
    plane.data.uv_layers.remove(plane.data.uv_layers[0])
plane.data.uv_layers.new(name='UVMap')
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.006, area_weight=0.2,
                         correct_aspect=True, scale_to_bounds=False)
bpy.ops.uv.pack_islands(rotate=True, margin=0.008)
bpy.ops.object.mode_set(mode='OBJECT')

# --- Bakes -----------------------------------------------------------------------------------
scene.render.engine = 'CYCLES'
scene.cycles.samples = SAMPLES
scene.cycles.use_adaptive_sampling = False
scene.cycles.use_denoising = False
try:
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type = 'METAL'
    prefs.get_devices()
    for d in prefs.devices:
        d.use = d.type == 'METAL'
    scene.cycles.device = 'GPU'
except Exception as e:  # any other machine: the CPU gives the same picture
    print('PLANE baking on the CPU:', e)


def image(name, is_float, colorspace):
    img = bpy.data.images.new(name, SIZE, SIZE, alpha=False, float_buffer=is_float)
    img.colorspace_settings.name = colorspace
    return img


light_img = image('plane_light_raw', True, 'Non-Color')
paint_img = image('plane_paint_raw', True, 'Non-Color')

# Measured along the plane's own axes: the file parks him at an angle.
wingspan = max(plane.dimensions)

targets, emitters = [], []
for mat in plane.data.materials:
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    nodes.clear()
    rgba = paint(PAINTS[mat.name.split('.')[0]])
    surface = nodes.new('ShaderNodeOutputMaterial')
    occlusion = nodes.new('ShaderNodeAmbientOcclusion')
    occlusion.samples = 16
    occlusion.inputs['Distance'].default_value = wingspan * AO_DISTANCE
    emit = nodes.new('ShaderNodeEmission')
    target = nodes.new('ShaderNodeTexImage')
    nodes.active = target
    links.new(occlusion.outputs['AO'], emit.inputs['Color'])
    links.new(emit.outputs[0], surface.inputs['Surface'])
    targets.append(target)
    emitters.append((links, emit, rgba))

bpy.ops.object.select_all(action='DESELECT')
plane.select_set(True)
bpy.context.view_layer.objects.active = plane


def bake(img, **kwargs):
    for t in targets:
        t.image = img
    bpy.ops.object.bake(margin=MARGIN, margin_type='EXTEND', use_clear=True, **kwargs)
    px = np.empty(SIZE * SIZE * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    return px.reshape(SIZE, SIZE, 4)[..., :3].astype(np.float64)


light = bake(light_img, type='EMIT')
for links, emit, rgba in emitters:
    links.remove(emit.inputs['Color'].links[0])
    emit.inputs['Color'].default_value = rgba
scene.cycles.samples = 16
flat = bake(paint_img, type='EMIT')

# --- Blend -----------------------------------------------------------------------------------
used = flat.sum(axis=2) > 0
lightmap = np.clip(light, 0, 1) ** AO_POWER
lightmap[~used] = 1
color = flat * (1 - BLEND_STRENGTH + BLEND_STRENGTH * lightmap)
print('PLANE wingspan', round(wingspan, 2), 'lightmap 10/50/90%:', np.round(np.percentile(lightmap[used], [10, 50, 90]), 3))


def save(name, linear):
    img = image(name, False, 'sRGB')
    px = np.ones((SIZE, SIZE, 4), dtype=np.float32)
    px[..., :3] = to_srgb(np.clip(linear, 0, 1))
    img.pixels.foreach_set(px.ravel())
    img.filepath_raw = os.path.join(MAPS, f'{name}.png')
    img.file_format = 'PNG'
    img.save()
    img.pack()
    return img


save('plane_lightmap', lightmap)
save('plane_paint', flat)
color_img = save('plane_color', color)

# --- One textured material, then export --------------------------------------------------------
final = bpy.data.materials.new('PlanePaint')
final.use_nodes = True
final.use_backface_culling = False
bsdf = next(n for n in final.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
bsdf.inputs['Roughness'].default_value = 0.6
bsdf.inputs['Metallic'].default_value = 0.0
tex = final.node_tree.nodes.new('ShaderNodeTexImage')
tex.image = color_img
final.node_tree.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
plane.data.materials.clear()
plane.data.materials.append(final)
for p in plane.data.polygons:
    p.material_index = 0
for img in (light_img, paint_img):
    bpy.data.images.remove(img)

bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(BLEND))
bpy.ops.export_scene.gltf(
    filepath=OUT, export_format='GLB', export_image_format='JPEG', export_jpeg_quality=92,
    export_texcoords=True, export_normals=True, export_tangents=False, export_lights=False,
    export_extras=True, export_copyright='"Plane" by ideehochzwei, CC-BY-4.0, modified',
)
print(f'PLANE {before} -> {len(plane.data.polygons)} faces, {os.path.getsize(OUT) / 1e3:.0f} kB')
