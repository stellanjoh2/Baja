"""Low-poly roadside power line: a wood pole, a pole with a transformer, and one wire span.

Modeled Z-up. The glTF export turns that into Y-up, with Blender -Y becoming glTF +Z,
so the crossarm stays on X and the wires run down the road.

Blender -b --factory-startup --python prototype/scripts/power_line_blender.py
"""
import math
import os

import bmesh
import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'public', 'models', 'power_line.glb')
BLEND = os.path.join(HERE, '..', 'originals', 'power_line.blend')

# Meters. The game places wires from these same attachment heights.
POLE_H = 10.45
BASE_R = 0.17
TOP_R = 0.078
SIDES = 8
ARM_CX = 0.0
ARM_HALF = 1.18
ARM_Z = 9.18
ARM_W = 0.13   # along the road
ARM_H = 0.16
OUTER_X = 0.94
INS_GROOVE = 0.255
PIN_H = 0.065
SPAN = 32.0
SAG = 0.88
WIRE_R = 0.04
WIRE_SIDES = 4
WIRE_SEGS = 12

ARM_TOP = ARM_Z + ARM_H * 0.5
OUTER_WIRE_Z = ARM_TOP + INS_GROOVE
TOP_WIRE_Z = POLE_H + PIN_H + INS_GROOVE


def principled(name, color, rough, metal=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Base Color'].default_value = (*color, 1)
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metal
    return mat


WOOD = None
ARM = None
IRON = None
CERAMIC = None
CONCRETE = None
CAN = None
BAND = None
WIRE = None


def make_materials():
    global WOOD, ARM, IRON, CERAMIC, CONCRETE, CAN, BAND, WIRE
    WOOD = principled('Wood', (0.36, 0.24, 0.16), 0.86)
    ARM = principled('Arm', (0.48, 0.33, 0.20), 0.8)
    IRON = principled('Iron', (0.22, 0.21, 0.20), 0.46, 0.72)
    CERAMIC = principled('Ceramic', (0.93, 0.90, 0.84), 0.28)
    CONCRETE = principled('Concrete', (0.68, 0.62, 0.52), 0.94)
    CAN = principled('Can', (0.52, 0.55, 0.50), 0.52, 0.18)
    BAND = principled('Band', (0.16, 0.17, 0.18), 0.4, 0.55)
    # Dark line, not a chrome hose. A little metal so the sun still ticks along it.
    WIRE = principled('Wire', (0.07, 0.075, 0.08), 0.58, 0.22)


def mesh_object(name, bm, mat, smooth=False):
    me = bpy.data.meshes.new(name)
    bm.normal_update()
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces:
        f.smooth = smooth
        f.material_index = 0
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def lathe(name, profile, sides, mat, smooth=False):
    """profile is (z, radius) pairs, axis on Z."""
    bm = bmesh.new()
    rings = []
    for z, r in profile:
        ring = []
        for i in range(sides):
            a = (i / sides) * math.tau
            ring.append(bm.verts.new((math.cos(a) * r, math.sin(a) * r, z)))
        rings.append(ring)
    for i in range(len(rings) - 1):
        for s in range(sides):
            bm.faces.new((
                rings[i][s],
                rings[i][(s + 1) % sides],
                rings[i + 1][(s + 1) % sides],
                rings[i + 1][s],
            ))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    return mesh_object(name, bm, mat, smooth)


def pole_radius(z):
    t = max(0.0, min(1.0, z / POLE_H))
    # Ease the taper so the base stays stout and the top thins late.
    t = t ** 0.85
    return BASE_R + (TOP_R - BASE_R) * t


def chamfer_box(name, x0, x1, y, z, w, h, chamfer, mat):
    """Box along X. w is Y size, h is Z size, centered on (y, z)."""
    hy, hz = w * 0.5, h * 0.5
    c = min(chamfer, hy * 0.45, hz * 0.45)
    section = [
        (-hy, -hz + c),
        (-hy + c, -hz),
        (hy - c, -hz),
        (hy, -hz + c),
        (hy, hz - c),
        (hy - c, hz),
        (-hy + c, hz),
        (-hy, hz - c),
    ]
    bm = bmesh.new()
    rings = []
    for x in (x0, x1):
        ring = [bm.verts.new((x, y + sy, z + sz)) for sy, sz in section]
        rings.append(ring)
    n = len(section)
    for s in range(n):
        bm.faces.new((
            rings[0][s],
            rings[0][(s + 1) % n],
            rings[1][(s + 1) % n],
            rings[1][s],
        ))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[1])
    return mesh_object(name, bm, mat)


def strut(name, a, b, width, thick, mat):
    a = Vector(a)
    b = Vector(b)
    d = b - a
    length = d.length
    d /= length
    up = Vector((0, 0, 1))
    side = d.cross(up)
    if side.length < 1e-5:
        side = Vector((1, 0, 0))
    side.normalize()
    normal = side.cross(d).normalized()
    hw, ht = width * 0.5, thick * 0.5
    bm = bmesh.new()

    def ring4(p):
        return [
            bm.verts.new(p - side * hw - normal * ht),
            bm.verts.new(p + side * hw - normal * ht),
            bm.verts.new(p + side * hw + normal * ht),
            bm.verts.new(p - side * hw + normal * ht),
        ]

    r0, r1 = ring4(a), ring4(b)
    for i in range(4):
        bm.faces.new((r0[i], r0[(i + 1) % 4], r1[(i + 1) % 4], r1[i]))
    bm.faces.new(list(reversed(r0)))
    bm.faces.new(r1)
    return mesh_object(name, bm, mat)


def insulator(name, origin):
    ox, oy, oz = origin
    profile = [
        (0.000, 0.042),
        (0.028, 0.050),
        (0.062, 0.108),
        (0.098, 0.052),
        (0.132, 0.092),
        (0.168, 0.046),
        (0.205, 0.062),
        (INS_GROOVE, 0.034),
        (0.292, 0.044),
    ]
    obj = lathe(name, [(oz + z, r) for z, r in profile], SIDES, CERAMIC, smooth=True)
    for v in obj.data.vertices:
        v.co.x += ox
        v.co.y += oy
    return obj


def build_pole_parts():
    rings = [0.0, 2.4, 5.2, 7.8, 9.15, POLE_H]
    pole = lathe('Shaft', [(z, pole_radius(z)) for z in rings], SIDES, WOOD)
    collar = lathe(
        'Collar',
        [(0.0, 0.36), (0.05, 0.40), (0.16, 0.36), (0.22, 0.30)],
        SIDES,
        CONCRETE,
    )
    arm = chamfer_box('Arm', -ARM_HALF, ARM_HALF, 0, ARM_Z, ARM_W, ARM_H, 0.022, ARM)
    # Gain block so the arm sits on a flat face of the shaft.
    gain = chamfer_box('Gain', -0.11, 0.11, 0, ARM_Z - 0.02, 0.10, ARM_H + 0.06, 0.012, ARM)
    strap_z = ARM_Z - 0.02
    strap = lathe(
        'Strap',
        [(strap_z - 0.05, pole_radius(strap_z) + 0.012), (strap_z + 0.05, pole_radius(strap_z) + 0.012)],
        SIDES,
        IRON,
    )
    r = pole_radius(8.25)
    braces = []
    for sign in (-1, 1):
        braces.append(strut(
            f'Brace{sign}',
            (sign * (r + 0.01), 0, 8.22),
            (sign * 0.62, 0, ARM_Z - ARM_H * 0.5),
            0.045,
            0.018,
            IRON,
        ))
    bolts = []
    for sign in (-1, 1):
        bolts.append(lathe(
            f'Bolt{sign}',
            [(0, 0.03), (0.022, 0.03)],
            6,
            IRON,
        ))
        # Lathe comes out along Z. Tip it onto Y so the head stands off the arm's near face.
        for v in bolts[-1].data.vertices:
            y, z = v.co.y, v.co.z
            v.co.y = z + ARM_W * 0.5
            v.co.z = -y + ARM_Z
            v.co.x += sign * 0.16
    pin = lathe('Pin', [(POLE_H, 0.046), (POLE_H + PIN_H, 0.040)], SIDES, WOOD)
    washers = []
    bells = []
    for x in (-OUTER_X, OUTER_X):
        washers.append(chamfer_box(
            f'Washer{x}',
            x - 0.07, x + 0.07,
            0, ARM_TOP + 0.012,
            0.14, 0.024,
            0.008,
            IRON,
        ))
        bells.append(insulator(f'Bell{x}', (x, 0, ARM_TOP)))
    top = insulator('BellTop', (0, 0, POLE_H + PIN_H))
    return [pole, collar, arm, gain, strap, pin, top, *braces, *bolts, *washers, *bells]


def join(objects, name):
    bpy.ops.object.select_all(action='DESELECT')
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.join()
    objects[0].name = name
    objects[0].data.name = name
    return objects[0]


def transformer_parts():
    # Hung on +X, the side that faces the road once the pole is yawed.
    cx, cz = 0.56, 8.28
    can = lathe('Can', [(cz - 0.30, 0.20), (cz + 0.28, 0.20)], SIDES, CAN)
    for v in can.data.vertices:
        v.co.x += cx
    bands = []
    for dz in (-0.16, 0.12):
        band = lathe(f'CanBand{dz}', [(cz + dz, 0.214), (cz + dz + 0.045, 0.214)], SIDES, BAND)
        for v in band.data.vertices:
            v.co.x += cx
        bands.append(band)
    bush = lathe('Bushing', [(cz + 0.28, 0.055), (cz + 0.40, 0.07), (cz + 0.46, 0.04)], 6, CERAMIC, smooth=True)
    for v in bush.data.vertices:
        v.co.x += cx
    bracket = chamfer_box('Bracket', 0.16, cx - 0.16, 0, cz, 0.06, 0.08, 0.01, IRON)
    return [can, *bands, bush, bracket]


def build_wire():
    """One conductor. Origin at the start, running along Blender -Y (glTF +Z), sagging down."""
    bm = bmesh.new()
    rings = []
    for i in range(WIRE_SEGS + 1):
        t = i / WIRE_SEGS
        y = -SPAN * t
        z = -SAG * 4 * t * (1 - t)
        ring = []
        for s in range(WIRE_SIDES):
            a = (s / WIRE_SIDES) * math.tau + math.pi / WIRE_SIDES
            ring.append(bm.verts.new((math.cos(a) * WIRE_R, y, z + math.sin(a) * WIRE_R)))
        rings.append(ring)
    for i in range(WIRE_SEGS):
        for s in range(WIRE_SIDES):
            bm.faces.new((
                rings[i][s],
                rings[i][(s + 1) % WIRE_SIDES],
                rings[i + 1][(s + 1) % WIRE_SIDES],
                rings[i + 1][s],
            ))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    return mesh_object('Wire', bm, WIRE)


def duplicate(obj, name, location):
    copy = obj.copy()
    copy.data = obj.data
    copy.name = name
    copy.location = Vector(location)
    bpy.context.scene.collection.objects.link(copy)
    return copy


def clear_scene():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete()
    for block in (bpy.data.meshes, bpy.data.materials, bpy.data.lights, bpy.data.cameras):
        for item in list(block):
            if item.users == 0:
                block.remove(item)


def dress_world():
    world = bpy.data.worlds['World']
    world.use_nodes = True
    bg = next(n for n in world.node_tree.nodes if n.type == 'BACKGROUND')
    bg.inputs['Color'].default_value = (0.45, 0.68, 0.82, 1)
    bg.inputs['Strength'].default_value = 0.55

    light_data = bpy.data.lights.new('Sun', 'SUN')
    light_data.energy = 3.2
    light_data.angle = math.radians(2.5)
    light_data.color = (1.0, 0.93, 0.82)
    sun = bpy.data.objects.new('Sun', light_data)
    # Elevation 38°, swung so the arm and the bells take the light.
    sun.rotation_euler = (math.radians(52), 0.0, math.radians(34))
    bpy.context.scene.collection.objects.link(sun)

    ground = bpy.data.meshes.new('Ground')
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=40)
    # Grid is in XY; stretch it down the line.
    for v in bm.verts:
        v.co.y *= 2.2
        v.co.z = 0
    bm.to_mesh(ground)
    bm.free()
    sand = principled('Sand', (0.72, 0.58, 0.40), 0.95)
    ground.materials.append(sand)
    pad = bpy.data.objects.new('Ground', ground)
    bpy.context.scene.collection.objects.link(pad)

    cam_data = bpy.data.cameras.new('Camera')
    cam_data.lens = 42
    cam = bpy.data.objects.new('Camera', cam_data)
    cam.location = (7.2, 10.5, 4.2)
    bpy.context.scene.collection.objects.link(cam)
    bpy.context.scene.camera = cam
    target = bpy.data.objects.new('CamTarget', None)
    target.location = (0.4, -16, 6.2)
    bpy.context.scene.collection.objects.link(target)
    track = cam.constraints.new('TRACK_TO')
    track.target = target
    track.track_axis = 'TRACK_NEGATIVE_Z'
    track.up_axis = 'UP_Y'


def tri_count(obj):
    me = obj.data
    me.calc_loop_triangles()
    return len(me.loop_triangles)


def main():
    clear_scene()
    make_materials()
    pole = join(build_pole_parts(), 'Pole')
    feed = pole.copy()
    feed.data = pole.data.copy()
    feed.name = 'PoleFeed'
    bpy.context.scene.collection.objects.link(feed)
    cans = transformer_parts()
    feed = join([feed, *cans], 'PoleFeed')
    wire = build_wire()

    # Linked copies make the row we look at. Masters stay at the origin for the glTF.
    duplicate(pole, 'PreviewPole', (0, 0, 0))
    duplicate(feed, 'PreviewFeed', (0, -SPAN, 0))
    duplicate(pole, 'PreviewPoleB', (0, -SPAN * 2, 0))
    for i in range(2):
        for x, z in ((-OUTER_X, OUTER_WIRE_Z), (0.0, TOP_WIRE_Z), (OUTER_X, OUTER_WIRE_Z)):
            duplicate(wire, 'PreviewWire', (x, -SPAN * i, z))

    dress_world()

    for obj in (pole, feed, wire):
        print(f'POWER {obj.name}: {tri_count(obj)} tris')
    print(f'POWER outer wire Z {OUTER_WIRE_Z:.3f}  top wire Z {TOP_WIRE_Z:.3f}  x {OUTER_X:.3f}')
    print(f'POWER span {SPAN:.1f}  sag {SAG:.2f}')

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    bpy.ops.object.select_all(action='DESELECT')
    for obj in (pole, feed, wire):
        obj.select_set(True)
    bpy.context.view_layer.objects.active = pole
    bpy.ops.export_scene.gltf(
        filepath=OUT,
        export_format='GLB',
        use_selection=True,
        export_yup=True,
        export_texcoords=False,
        export_normals=True,
        export_tangents=False,
        export_materials='EXPORT',
    )
    # Park the masters beside the row so they don't sit inside the first pole.
    for obj in (pole, feed, wire):
        obj.location.x = 14
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)
    print(f'POWER file {os.path.getsize(OUT) / 1e3:.1f} KB')


if __name__ == '__main__':
    main()
