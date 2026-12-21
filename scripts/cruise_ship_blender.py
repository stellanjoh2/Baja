"""Builds a low-poly cruise ship for the horizon and writes public/models/cruise_ship.glb.

A backdrop prop: seen from far off, so the striped look comes from geometry alone, with no texture.
White decks alternate with dark glass bands, stepped back into terraces at the stern, two tapered
funnels on top and a row of lit windows along the hull. Colors come from src/palette.js.

Units are meters, bow toward +X in Blender (+X in three.js), origin at the waterline amidships, so
it sits on the sea at y = 0. About 200 m long; scale it down where it is placed if needed.

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python scripts/cruise_ship_blender.py

Also writes originals/cruise_ship.blend. Pass --preview DIR after -- to render two test shots there.
"""
import math
import os
import re
import sys

import bmesh
import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, '..')
OUT = os.path.join(ROOT, 'public', 'models', 'cruise_ship.glb')
BLEND = os.path.join(ROOT, 'originals', 'cruise_ship.blend')
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
PREVIEW = argv[argv.index('--preview') + 1] if '--preview' in argv else None

bpy.ops.wm.read_homefile(use_empty=True)
palette = open(os.path.join(ROOT, 'src', 'palette.js')).read()


def color(name):
    value = int(re.search(rf'export const {name} = 0x([0-9a-f]{{6}})', palette).group(1), 16)
    srgb = [(value >> s & 255) / 255 for s in (16, 8, 0)]
    return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in srgb) + (1.0,)


def material(name, base, rough, metal=0.0, emit=None, strength=1.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Base Color'].default_value = color(base)
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metal
    if emit:
        bsdf.inputs['Emission Color'].default_value = color(emit)
        bsdf.inputs['Emission Strength'].default_value = strength
    return m


MATS = [
    material('ShipWhite', 'CREAM', 0.55),
    material('ShipDeck', 'STUCCO', 0.8),
    material('ShipGlass', 'CHARCOAL', 0.18, 0.35),
    material('ShipLights', 'ORANGE_FADED', 0.6, emit='ORANGE', strength=1.6),
]
WHITE, DECK, GLASS, LIGHTS = range(4)

bm = bmesh.new()


# --- Plan outlines ------------------------------------------------------------------------------
def outline(stern, bow, hw, bow_len, stern_len, pointed, kb=7, ks=3):
    """Closed plan shape, counter-clockwise from the stern's centerline. Every call returns the same
    vertex count, so outlines can be lofted into each other. A pointed bow is a parabola meeting at a
    tip; a round one is a quarter ellipse."""
    half = []
    for i in range(ks + 1):  # stern: quarter ellipse from centerline out to the side
        a = (i / ks) * math.pi / 2
        half.append((stern + stern_len * (1 - math.cos(a)), -hw * math.sin(a)))
    for i in range(kb):  # bow: from the end of the straight side toward the tip
        t = i / kb
        y = hw * (1 - t * t) if pointed else hw * math.sqrt(1 - t * t)
        half.append((bow - bow_len + bow_len * t, -y))
    tip = [(bow, 0.0)]
    mirror = [(x, -y) for x, y in reversed(half[1:])]
    return half + tip + mirror


def ring(points, z):
    return [bm.verts.new((x, y, z)) for x, y in points]


def side(a, b, mat):
    n = len(a)
    for i in range(n):
        j = (i + 1) % n
        f = bm.faces.new((a[i], a[j], b[j], b[i]))
        f.material_index = mat


def cap(r, mat, up=True):
    f = bm.faces.new(r if up else list(reversed(r)))
    f.material_index = mat


def loft(levels, mats, top=None, bottom=None):
    """levels: [(outline, z)], bottom to top. mats: one per band between levels."""
    rings = [ring(p, z) for p, z in levels]
    for k in range(len(rings) - 1):
        side(rings[k], rings[k + 1], mats[k])
    if top is not None:
        cap(rings[-1], top)
    if bottom is not None:
        cap(rings[0], bottom, up=False)


def slab(points, z0, z1, mat, top=None):
    loft([(points, z0), (points, z1)], [mat], top=top)


def quad(x0, x1, z0, z1, y, mat):
    """Flat panel on the hull's side, facing out on both sides of the ship."""
    for s in (1, -1):
        v = [bm.verts.new((x, s * y, z)) for x, z in ((x0, z0), (x1, z0), (x1, z1), (x0, z1))]
        f = bm.faces.new(v if s > 0 else list(reversed(v)))
        f.material_index = mat


# --- Hull ---------------------------------------------------------------------------------------
HW = 14.0
HULL_TOP = 16.0
loft([
    (outline(-95, 86, 10.5, 40, 6, True), -6.0),   # keel: narrower, bow drawn back
    (outline(-99, 96, HW, 46, 4, True), 6.0),      # waterline belt: full beam
    (outline(-100, 101, HW, 48, 3, True), HULL_TOP),  # deck edge: bow raked forward
], [WHITE, WHITE], top=DECK, bottom=WHITE)

# Portholes and the lit lounge windows: panels just proud of the vertical hull sides.
for x in range(-88, 46, 4):
    quad(x, x + 1.0, 7.4, 8.4, HW + 0.04, GLASS)
for x in range(-86, 40, 9):
    quad(x, x + 7.4, 10.6, 13.2, HW + 0.04, LIGHTS)
for x in range(52, 74, 5):  # dark slots near the bow
    quad(x, x + 2.6, 13.4, 14.0, HW + 0.04 - (x - 50) * 0.025, GLASS)

# --- Superstructure: white deck bands and dark glass, stepping back into stern terraces ----------
SW = 13.0
DECK_H, FLOOR_H = 3.2, 0.9
fronts = [58.0, 57.6, 57.2, 56.8, 56.4, 56.0]
sterns = [-94.0, -92.0, -89.0, -85.0, -80.0, -74.0]
z = HULL_TOP
for front, stern in zip(fronts, sterns):
    slab(outline(stern, front, SW, 11, 3, False), z, z + FLOOR_H, WHITE, top=DECK)
    slab(outline(stern + 0.4, front - 0.4, SW - 0.4, 10.6, 3, False), z + FLOOR_H, z + DECK_H, GLASS)
    z += DECK_H
SUN = z  # 35.2: the sun deck floor
slab(outline(-70, 55.6, SW, 11, 3, False), SUN, SUN + 1.0, WHITE, top=DECK)
SUN += 1.0

# Bridge up front, its roof a visor that overhangs the glass.
slab(outline(28, 54.5, SW - 0.3, 10, 2, False, kb=6), SUN, SUN + 0.8, WHITE)
slab(outline(28.4, 54.1, SW - 0.7, 9.6, 2, False, kb=6), SUN + 0.8, SUN + 3.4, GLASS)
slab(outline(27, 56.5, SW + 0.6, 11, 2, False, kb=6), SUN + 3.4, SUN + 4.4, WHITE, top=WHITE)

# Glass pavilion along the top deck, with the funnels on its roof.
PAV = SUN + 2.8
slab(outline(-62, 22, 10.5, 4, 2, False, kb=3, ks=2), SUN, PAV, GLASS)
slab(outline(-63, 23, 11.0, 4, 2, False, kb=3, ks=2), PAV, PAV + 0.6, WHITE, top=DECK)
PAV += 0.6


def rounded_rect(cx, cy, hx, hy, n=4):
    pts = []
    for q in range(4):
        for i in range(n):
            a = (q + i / n) * math.pi / 2
            c, s = math.cos(a), math.sin(a)
            # superellipse: boxy with soft corners
            pts.append((cx + hx * math.copysign(abs(c) ** 0.5, c), cy + hy * math.copysign(abs(s) ** 0.5, s)))
    return pts


def funnel(cx):
    lean = -2.2  # tops swept back
    levels = [(5.8, 4.6, 0), (5.6, 4.4, 6.0), (4.6, 3.6, 11.0), (3.8, 3.0, 13.6), (3.8, 3.0, 14.6)]
    loft([(rounded_rect(cx + lean * (h / 14.6), 0, hx, hy), PAV + h) for hx, hy, h in levels],
         [WHITE, WHITE, WHITE, GLASS], top=GLASS)


funnel(-8)
funnel(-38)

# Radar dome behind the aft funnel and a mast on the bridge roof.
dome = bmesh.ops.create_uvsphere(bm, u_segments=8, v_segments=4, radius=2.4)['verts']
bmesh.ops.translate(bm, verts=dome, vec=Vector((-52, 6.5, PAV + 1.2)))
mast = bmesh.ops.create_cube(bm, size=1.0)['verts']
bmesh.ops.scale(bm, vec=Vector((0.8, 0.8, 6.0)), verts=mast)
bmesh.ops.translate(bm, verts=mast, vec=Vector((40, 0, SUN + 4.4 + 3.0)))
for f in bm.faces:
    if all(v in dome or v in mast for v in f.verts):
        f.material_index = WHITE

# --- Object, export -----------------------------------------------------------------------------
bmesh.ops.triangulate(bm, faces=bm.faces[:])
bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
for m in MATS:
    m.use_backface_culling = True
mesh = bpy.data.meshes.new('CruiseShip')
bm.to_mesh(mesh)
bm.free()
for m in MATS:
    mesh.materials.append(m)
ship = bpy.data.objects.new('CruiseShip', mesh)
bpy.context.scene.collection.objects.link(ship)
bpy.context.view_layer.objects.active = ship
ship.select_set(True)
bpy.ops.object.shade_auto_smooth(angle=math.radians(35))
bpy.ops.object.modifier_apply(modifier=ship.modifiers[-1].name)

tris = len(mesh.polygons)
dims = ship.dimensions
print(f'SHIP {tris} triangles, {len(mesh.vertices)} vertices, {dims.x:.0f} x {dims.y:.0f} x {dims.z:.0f} m')

os.makedirs(os.path.dirname(os.path.abspath(BLEND)), exist_ok=True)
bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(BLEND))
bpy.ops.export_scene.gltf(
    filepath=OUT, export_format='GLB', export_texcoords=False, export_normals=True,
    export_tangents=False, export_lights=False, export_cameras=False, use_selection=True,
)
print(f'SHIP wrote {OUT} {os.path.getsize(OUT) / 1e3:.0f} kB')

# --- Optional preview renders -------------------------------------------------------------------
if PREVIEW:
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_EEVEE'
    scene.render.resolution_x, scene.render.resolution_y = 1400, 900
    world = bpy.data.worlds.new('Sky')
    world.use_nodes = True
    bg = world.node_tree.nodes['Background']
    bg.inputs['Color'].default_value = (0.75, 0.62, 0.5, 1)
    bg.inputs['Strength'].default_value = 0.8
    scene.world = world
    bpy.ops.mesh.primitive_plane_add(size=3000, location=(0, 0, 0))
    sea = bpy.context.active_object
    sm = bpy.data.materials.new('Sea')
    sm.use_nodes = True
    sb = next(n for n in sm.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    sb.inputs['Base Color'].default_value = (0.03, 0.06, 0.08, 1)
    sb.inputs['Roughness'].default_value = 0.25
    sea.data.materials.append(sm)
    sun = bpy.data.objects.new('Sun', bpy.data.lights.new('Sun', 'SUN'))
    sun.data.energy = 3.5
    sun.rotation_euler = (math.radians(55), 0, math.radians(-140))
    scene.collection.objects.link(sun)
    cam = bpy.data.objects.new('Cam', bpy.data.cameras.new('Cam'))
    scene.collection.objects.link(cam)
    scene.camera = cam
    cam.data.lens = 50
    for name, loc in (('three_quarter', (215, -175, 55)), ('side', (0, -330, 30)), ('stern', (-230, 150, 70))):
        cam.location = loc
        direction = Vector((0, 0, 14)) - cam.location
        cam.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
        scene.render.filepath = os.path.join(PREVIEW, f'ship_{name}.png')
        bpy.ops.render.render(write_still=True)
    print('SHIP previews in', PREVIEW)
