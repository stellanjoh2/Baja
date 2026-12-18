"""Renders the palms and two bushes the island uses into one sprite strip for the backdrop islands.

Writes public/textures/vista/plants.png: five square cells, Palm_01, Palm_03, Palm_04, Bush_02, Bush_04.
Each plant stands on the bottom edge, centered on its root, and fills its cell. The light is an even
white sky, so a sprite is the plant's albedo with its own soft occlusion and the game's sun does the rest.
The metres each cell covers are printed at the end; vistas.js repeats them in SPRITES.

Run headless:
    Blender -b --factory-startup --python prototype/scripts/vista_sprites_blender.py
"""
import math
import os
import tempfile

import bpy
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
MODELS = os.path.join(HERE, '..', 'public', 'models')
OUT = os.path.join(HERE, '..', 'public', 'textures', 'vista', 'plants.png')
CELL = 256
PLANTS = [('palms.glb', 'Palm_01'), ('palms.glb', 'Palm_03'), ('palms.glb', 'Palm_04'),
          ('plants.glb', 'Bush_02'), ('plants.glb', 'Bush_04')]

bpy.ops.wm.read_homefile(use_empty=True)
for name in ('palms.glb', 'plants.glb'):
    bpy.ops.import_scene.gltf(filepath=os.path.join(MODELS, name))

scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 48
scene.cycles.transparent_max_bounces = 32
scene.render.film_transparent = True
scene.render.resolution_x = scene.render.resolution_y = CELL
scene.render.image_settings.color_mode = 'RGBA'
scene.view_settings.view_transform = 'Standard'
world = bpy.data.worlds.new('Sky')
world.use_nodes = True
world.node_tree.nodes['Background'].inputs[0].default_value = (1, 1, 1, 1)
scene.world = world
cam = bpy.data.objects.new('Cam', bpy.data.cameras.new('Cam'))
cam.data.type = 'ORTHO'
cam.rotation_euler = (math.pi / 2, 0, 0)
scene.collection.objects.link(cam)
scene.camera = cam


def meshes(root):
    return [o for o in [root, *root.children_recursive] if o.type == 'MESH']


def bleed(px):
    """Spread leaf colour into the clear pixels, so mipmaps don't pull a dark rim in."""
    rgb, a = px[..., :3].copy(), px[..., 3] > 0.5
    rgb[~a] = 0
    for _ in range(CELL):
        if a.all():
            break
        total, n = np.zeros_like(rgb), np.zeros(a.shape)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            m = np.roll(a, (dy, dx), (0, 1))
            total += np.roll(rgb, (dy, dx), (0, 1)) * m[..., None]
            n += m
        grow = ~a & (n > 0)
        rgb[grow] = total[grow] / n[grow][:, None]
        a |= grow
    return np.dstack([rgb, px[..., 3]])


strip = np.zeros((CELL, CELL * len(PLANTS), 4), np.float32)
sizes = []
for i, (_, name) in enumerate(PLANTS):
    root = bpy.data.objects[name]
    parts = meshes(root)
    for o in bpy.data.objects:
        if o.type == 'MESH':
            o.hide_render = o not in parts
    pts = np.array([o.matrix_world @ v.co for o in parts for v in o.data.vertices])
    foot = root.matrix_world.translation
    half = np.abs(pts[:, 0] - foot.x).max()
    size = float(max(2 * half, pts[:, 2].max() - foot.z) * 1.03)
    cam.data.ortho_scale = size
    cam.location = (foot.x, foot.y - 50, foot.z + size / 2)
    path = os.path.join(tempfile.gettempdir(), f'vista_{name}.png')
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    img = bpy.data.images.load(path)
    px = np.array(img.pixels[:], np.float32).reshape(CELL, CELL, 4)
    os.remove(path)
    strip[:, i * CELL:(i + 1) * CELL] = bleed(px)
    sizes.append((name, round(size, 2), round(float(pts[:, 2].max() - foot.z), 2)))

os.makedirs(os.path.dirname(OUT), exist_ok=True)
out = bpy.data.images.new('strip', CELL * len(PLANTS), CELL, alpha=True)
out.alpha_mode = 'STRAIGHT'
out.pixels = strip.ravel()
out.filepath_raw = OUT
out.file_format = 'PNG'
out.save()
print('SIZES', sizes)
