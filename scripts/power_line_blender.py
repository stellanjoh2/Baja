"""Low-poly roadside power line: a chunky wood pole, a pole with a transformer, and one wire span.

The timber is the game's one wood (scripts/wood_texture.py) times a vertex tint. The GLB ships only its
UVs; src/wood.js brings the texture. The poles may be reshaped freely as long as the printed wire heights stay the same:
src/powerline.js hangs the wires, the road clearance and the helicopter's hop from them.

Modeled Z-up. The glTF export turns that into Y-up, with Blender -Y becoming glTF +Z,
so the crossarm stays on X and the wires run down the road.

Blender -b --factory-startup --python prototype/scripts/power_line_blender.py
"""
import math
import os
import sys

import bmesh
import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import dock_blender as dock  # noqa: E402  (shared wood material)

OUT = os.path.join(HERE, '..', 'public', 'models', 'power_line.glb')
WOOD_TEX = os.path.join(HERE, '..', 'public', 'textures', 'wood_color.jpg')
BLEND = os.path.join(HERE, '..', 'originals', 'power_line.blend')

# Meters. The game places wires from these same attachment heights.
POLE_H = 11.97
# (height, radius) up the shaft. It runs below the ground so a slope never shows the foot.
SHAFT = [(-0.5, 0.335), (0.9, 0.29), (3.6, 0.262), (6.4, 0.24), (8.5, 0.222), (POLE_H - 0.07, 0.205), (POLE_H, 0.16)]
SIDES = 8
ARM_HALF = 1.8
ARM_Z = 10.475
ARM_W = 0.27   # along the road
ARM_H = 0.27
OUTER_X = 1.45
PIN_H = 0.09
# Metres per texture repeat, along and across the grain, as in src/wood.js.
UV_ALONG = 2.0
UV_ACROSS = 1.3
SPAN = 32.0
SAG = 0.88
WIRE_R = 0.04
WIRE_SIDES = 4
WIRE_SEGS = 12

ARM_TOP = ARM_Z + ARM_H * 0.5
# The wires end on spools on the faces of the arm and the pole, not on the bells.
OUTER_WIRE_Z = ARM_Z + 0.04
TOP_WIRE_Z = 11.77
SPOOL = 0.19  # how far a spool stands off its face
TOP_FACE = 0.18


def principled(name, color, rough, metal=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Base Color'].default_value = (*color, 1)
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metal
    return mat


WOOD = None
IRON = None
CERAMIC = None
CAN = None
BAND = None
WIRE = None


def make_materials():
    global WOOD, IRON, CERAMIC, CAN, BAND, WIRE
    WOOD = dock.wood_material('PoleWood', bpy.data.images.load(WOOD_TEX))
    IRON = principled('Iron', (0.22, 0.21, 0.20), 0.46, 0.72)
    CERAMIC = principled('Ceramic', (0.93, 0.90, 0.84), 0.28)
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


def lathe(name, profile, sides, mat, smooth=False, caps=(True, True), turn=0.0):
    """profile is (z, radius) pairs, axis on Z. caps: close the first and the last ring."""
    bm = bmesh.new()
    rings = []
    for z, r in profile:
        ring = []
        for i in range(sides):
            a = (i / sides) * math.tau + turn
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
    # Caps get their own verts, so smooth sides don't bend their normals and the rim stays crisp.
    def cap(ring):
        return [bm.verts.new(v.co) for v in ring] if smooth else ring
    if caps[0]:
        bm.faces.new(list(reversed(cap(rings[0]))))
    if caps[1]:
        bm.faces.new(cap(rings[-1]))
    return mesh_object(name, bm, mat, smooth)


def pole_radius(z):
    for (z0, r0), (z1, r1) in zip(SHAFT, SHAFT[1:]):
        if z <= z1:
            return r0 + (r1 - r0) * max(0.0, (z - z0) / (z1 - z0))
    return SHAFT[-1][1]


def grain(obj, axis, tint=1.0, phase=0.0, around=False):
    """Wood UVs and tint: grain (U) along `axis`. around: wrap a round shaft."""
    me = obj.data
    axis = Vector(axis).normalized()
    uv = me.uv_layers.new(name='UVMap')
    col = me.color_attributes.new('Col', 'BYTE_COLOR', 'CORNER')
    for f in me.polygons:
        n = f.normal
        end = abs(n.dot(axis)) > 0.9
        across = axis.orthogonal().normalized() if end else n.cross(axis).normalized()
        along = axis.cross(across) if end else axis
        mid = math.atan2(f.center.y, f.center.x)
        for li in f.loop_indices:
            p = me.vertices[me.loops[li].vertex_index].co
            if around and not end:
                a = math.atan2(p.y, p.x)
                a = mid + (a - mid + math.pi) % math.tau - math.pi
                v = a / math.tau  # one whole repeat, so the wrap has no seam
            else:
                v = p.dot(across) / UV_ACROSS
            uv.data[li].uv = (p.dot(along) / UV_ALONG + phase, v + phase)
            # Sawn ends are paler, and the foot darkens where it meets the ground.
            shade = tint * (1.12 if end else 1.0)
            if around:
                shade *= 0.62 + 0.38 * max(0.0, min(1.0, (p.z + 0.1) / 1.0))
            shade = min(1.0, shade)
            col.data[li].color = (shade, shade, shade, 1.0)
    me.color_attributes.active_color = col
    return obj


def staple(name, z):
    """Climbing iron: a square bar bent into a U, legs sunk into the shaft's flat -Y face."""
    half, h = 0.12, 0.022
    face = -pole_radius(z) * math.cos(math.pi / SIDES)
    root, out = face + 0.04, face - 0.12
    # Outer and inner edge of the bar at each end and bend.
    path = [
        ((-half - h, root), (-half + h, root)),
        ((-half - h, out - h), (-half + h, out + h)),
        ((half + h, out - h), (half - h, out + h)),
        ((half + h, root), (half - h, root)),
    ]
    bm = bmesh.new()
    rings = [[bm.verts.new((x, y, z + dz)) for (x, y), dz in ((o, -h), (o, h), (i, h), (i, -h))] for o, i in path]
    for a, b in zip(rings, rings[1:]):
        for k in range(4):
            bm.faces.new((a[k], a[(k + 1) % 4], b[(k + 1) % 4], b[k]))
    return mesh_object(name, bm, IRON)


def off_face(obj, x, z, face):
    """Tip a lathe from Z onto Y so it stands off a face. face: the signed Y it sits on."""
    sign = 1 if face > 0 else -1
    for v in obj.data.vertices:
        px, py, pz = v.co
        v.co = (x + px * sign, face + sign * pz, z - py)
    return obj


def bolt(name, x, z, face, radius, depth):
    return off_face(lathe(name, [(0, radius), (depth, radius * 0.8)], 6, IRON, caps=(False, True)), x, z, face)


def spool(name, x, z, face):
    profile = [(0, 0.125), (0.07, 0.08), (0.14, 0.125), (SPOOL, 0.06)]
    return off_face(lathe(name, profile, 6, CERAMIC, smooth=True, caps=(False, True)), x, z, face)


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
    # Three fat rolls running into a cap.
    profile = [
        (0.000, 0.110),
        (0.045, 0.150),
        (0.095, 0.105),
        (0.150, 0.150),
        (0.200, 0.100),
        (0.255, 0.140),
        (0.330, 0.110),
        (0.375, 0.055),
    ]
    obj = lathe(name, [(oz + z, r) for z, r in profile], SIDES, CERAMIC, smooth=True, caps=(False, True))
    for v in obj.data.vertices:
        v.co.x += ox
        v.co.y += oy
    return obj


def build_pole_parts():
    # A flat facet faces each way along the road, for the arm, the plate and the climbing irons.
    turn = math.pi / SIDES
    pole = grain(lathe('Shaft', SHAFT, SIDES, WOOD, smooth=True, caps=(False, True), turn=turn), (0, 0, 1), around=True)
    arm = grain(
        chamfer_box('Arm', -ARM_HALF, ARM_HALF, 0, ARM_Z, ARM_W, ARM_H, 0.035, WOOD),
        (1, 0, 0), tint=0.94, phase=0.37,
    )
    parts = [pole, arm]
    for sign in (-1, 1):
        a = (sign * 0.14, 0, ARM_Z - 0.82)
        b = (sign * 0.98, 0, ARM_Z - ARM_H * 0.5 + 0.03)
        brace = strut(f'Brace{sign}', a, b, 0.15, 0.13, WOOD)
        parts.append(grain(brace, Vector(b) - Vector(a), tint=0.86, phase=0.2 + sign * 0.1))

    # One block through the shaft shows as a bolted plate on both faces.
    plate = 0.235
    parts.append(strut('Plate', (0, -plate, ARM_Z), (0, plate, ARM_Z), 0.27, 0.33, IRON))
    for side in (-1, 1):
        parts.append(bolt(f'PlateBolt{side}', 0, ARM_Z, side * plate, 0.07, 0.05))
        for x in (-OUTER_X, OUTER_X):
            parts.append(spool(f'Spool{side}{x}', x, OUTER_WIRE_Z, side * ARM_W * 0.5))
        parts.append(spool(f'SpoolTop{side}', 0, TOP_WIRE_Z, side * TOP_FACE))
    for z in (2.2, 9.0):
        r = pole_radius(z) + 0.028
        parts.append(lathe(f'Hoop{z}', [(z - 0.085, r), (z + 0.085, r)], SIDES, IRON, smooth=True, turn=turn))
    for i in range(5):
        parts.append(staple(f'Staple{i}', 2.9 + i * 1.3))

    for x, z in ((-OUTER_X, ARM_TOP), (OUTER_X, ARM_TOP), (0, POLE_H)):
        # The outer pins sink a little into the arm.
        base = z - 0.01 if x else z
        pin = lathe(f'Pin{x}', [(base, 0.085), (base + PIN_H, 0.07)], 6, IRON, smooth=True, caps=(False, False))
        for v in pin.data.vertices:
            v.co.x += x
        parts += [pin, insulator(f'Bell{x}', (x, 0, base + PIN_H))]
    return parts


def join(objects, name):
    bpy.ops.object.select_all(action='DESELECT')
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.join()
    objects[0].name = name
    objects[0].data.name = name
    return objects[0]


def assemble(parts, name):
    """Timber as the named object, the painted hardware as its child. Joined into one mesh, the
    wood's tint layer would land on the plain paints too and keep mergeProp.js from merging them."""
    wood = [o for o in parts if o.data.materials[0] == WOOD]
    rest = [o for o in parts if o.data.materials[0] != WOOD]
    pole = join(wood, name)
    join(rest, f'{name}Hardware').parent = pole
    return pole


def transformer_parts():
    # Hung on +X, the side that faces the road once the pole is yawed.
    cx, cz, r = 0.63, 8.3, 0.31
    can = lathe('Can', [(cz - 0.42, r), (cz + 0.40, r)], SIDES, CAN, smooth=True)
    for v in can.data.vertices:
        v.co.x += cx
    bands = []
    for dz in (-0.27, 0.17):
        band = lathe(f'CanBand{dz}', [(cz + dz, r + 0.022), (cz + dz + 0.085, r + 0.022)], SIDES, BAND, smooth=True)
        for v in band.data.vertices:
            v.co.x += cx
        bands.append(band)
    bush = lathe('Bushing', [(cz + 0.40, 0.085), (cz + 0.55, 0.11), (cz + 0.63, 0.06)], 6, CERAMIC, smooth=True)
    for v in bush.data.vertices:
        v.co.x += cx
    bracket = chamfer_box('Bracket', 0.16, cx - 0.16, 0, cz, 0.16, 0.2, 0.02, IRON)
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
    for child in obj.children:
        duplicate(child, f'{name}Hardware', (0, 0, 0)).parent = copy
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
    return len(me.loop_triangles) + sum(tri_count(c) for c in obj.children)


def main():
    clear_scene()
    make_materials()
    pole = assemble(build_pole_parts(), 'Pole')
    feed = assemble([*build_pole_parts(), *transformer_parts()], 'PoleFeed')
    wire = build_wire()

    # Linked copies make the row we look at. Masters stay at the origin for the glTF.
    duplicate(pole, 'PreviewPole', (0, 0, 0))
    duplicate(feed, 'PreviewFeed', (0, -SPAN, 0))
    duplicate(pole, 'PreviewPoleB', (0, -SPAN * 2, 0))
    for i in range(2):
        for x, z in ((-OUTER_X, OUTER_WIRE_Z), (0.0, TOP_WIRE_Z), (OUTER_X, OUTER_WIRE_Z)):
            off = ARM_W / 2 + SPOOL if x else TOP_FACE + SPOOL
            duplicate(wire, 'PreviewWire', (x, -SPAN * i - off, z)).scale.y = 1 - 2 * off / SPAN

    dress_world()

    for obj in (pole, feed, wire):
        print(f'POWER {obj.name}: {tri_count(obj)} tris')
    print(f'POWER outer wire Z {OUTER_WIRE_Z:.3f}  top wire Z {TOP_WIRE_Z:.3f}  x {OUTER_X:.3f}')
    print(f'POWER wire ends off the axis: arm {ARM_W / 2 + SPOOL:.3f}  top {TOP_FACE + SPOOL:.3f}')
    print(f'POWER span {SPAN:.1f}  sag {SAG:.2f}')

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    bpy.ops.object.select_all(action='DESELECT')
    for obj in (pole, feed, wire):
        for part in (obj, *obj.children):
            part.select_set(True)
    bpy.context.view_layer.objects.active = pole
    bpy.ops.export_scene.gltf(
        filepath=OUT,
        export_format='GLB',
        use_selection=True,
        export_yup=True,
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_materials='EXPORT',
        export_image_format='NONE',
        export_vertex_color='ACTIVE',
        export_all_vertex_colors=False,
    )
    # Park the masters beside the row so they don't sit inside the first pole.
    for obj in (pole, feed, wire):
        obj.location.x = 14
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)
    print(f'POWER file {os.path.getsize(OUT) / 1e3:.1f} KB')


if __name__ == '__main__':
    main()
