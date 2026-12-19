"""Builds one of the two stone arch bridges that carry the track over the rivers, then exports GLB.

BRIDGE=stone (the default) is the low one at t = 0.78, BRIDGE=gorge the tall one at t = 0.585.
Saves bridge.blend or tall_bridge.blend in originals/. From a terminal:
    BRIDGE=gorge Blender --background --python prototype/scripts/bridge_blender.py
or inside Blender (replaces the open file with an empty one):
    exec(open('/path/to/prototype/scripts/bridge_blender.py').read())
Then run scripts/bridge_share_textures.py, which leaves the textures in stone_bridge.glb only.
Stone maps are Poly Haven's castle_wall_varriation (CC0), in textures/bridge in originals/;
the deck is ambientCG's Road008A (CC0), in textures/road.

Local frame: +X is right of travel, Y runs along the road, Z is up, and the origin is the road
surface at the bridge center. Everything below the deck is built straight, then bent to the
track's radius so the parapets follow the racing line.
"""
import math
import os

import bmesh
import bpy
import numpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__)) if '__file__' in globals() else '/Users/stellanjohansson/Cursor/Baja/prototype/scripts'
ORIGINALS = os.path.abspath(os.path.join(HERE, '..', 'originals'))
PUBLIC = os.path.join(HERE, '..', 'public', 'models')
STONE_TEX = os.path.join(ORIGINALS, 'textures', 'bridge')
ROAD_TEX = os.path.join(ORIGINALS, 'textures', 'road')

# Must match track.js: bend radius of the centerline (it curves toward -X), and WATER_LEVEL - BRIDGE_H.
BEND_R = 131.0
GORGE = os.environ.get('BRIDGE', 'stone') == 'gorge'
NAME = 'tall_bridge' if GORGE else 'stone_bridge'
BLEND = 'tall_bridge.blend' if GORGE else 'bridge.blend'
WATER_Z = -14.26 if GORGE else -6.59
# The feet run well below the riverbed, which lies about 4 m under the water.
BED_Z = -22.5 if GORGE else -10.4

SPANS, SPAN, PIER = (3, 9.6, 2.6) if GORGE else (5, 5.4, 1.6)
RADIUS = SPAN / 2
RING = 0.55
SPRING_Z = -(1.0 + RING + RADIUS)
ARCHED = (SPANS * SPAN + (SPANS - 1) * PIER) / 2
END = 22.5

HALF_W = 6.4
PARAPET_T = 0.5
PARAPET_H = 0.9
INNER = HALF_W - PARAPET_T
# Wing walls flare from the parapet ends out to WING_X at WING_END, funnelling wide cars onto the deck.
WING_END = 28.0
WING_X = 10.5
DECK_Z = 0.04
ROAD_GAIN = 1.2
TILE = 3.6

bpy.ops.wm.read_homefile(use_empty=True)
scene = bpy.context.scene


def arch_centers():
    first = -ARCHED + RADIUS
    return [first + k * (SPAN + PIER) for k in range(SPANS)]


def image(path, color):
    img = bpy.data.images.load(path, check_existing=True)
    img.colorspace_settings.name = 'sRGB' if color else 'Non-Color'
    return img


def stone_material():
    mat = bpy.data.materials.new('BridgeStone')
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED')
    diff = nodes.new('ShaderNodeTexImage')
    diff.image = image(os.path.join(STONE_TEX, 'castle_wall_varriation_diff_1k.jpg'), True)
    tint = nodes.new('ShaderNodeVertexColor')
    tint.layer_name = 'Col'
    mul = nodes.new('ShaderNodeMix')
    mul.data_type = 'RGBA'
    mul.blend_type = 'MULTIPLY'
    mul.inputs['Factor'].default_value = 1.0
    links.new(diff.outputs['Color'], mul.inputs['A'])
    links.new(tint.outputs['Color'], mul.inputs['B'])
    links.new(mul.outputs['Result'], bsdf.inputs['Base Color'])
    arm = nodes.new('ShaderNodeTexImage')
    arm.image = image(os.path.join(STONE_TEX, 'castle_wall_varriation_arm_1k.jpg'), False)
    split = nodes.new('ShaderNodeSeparateColor')
    links.new(arm.outputs['Color'], split.inputs['Color'])
    links.new(split.outputs['Green'], bsdf.inputs['Roughness'])
    links.new(split.outputs['Blue'], bsdf.inputs['Metallic'])
    nor = nodes.new('ShaderNodeTexImage')
    nor.image = image(os.path.join(STONE_TEX, 'castle_wall_varriation_nor_gl_1k.jpg'), False)
    nmap = nodes.new('ShaderNodeNormalMap')
    links.new(nor.outputs['Color'], nmap.inputs['Color'])
    links.new(nmap.outputs['Normal'], bsdf.inputs['Normal'])
    return mat


def brightened(img, gain):
    """Scales the color channels in place and packs the result; glTF caps baseColorFactor at 1."""
    px = numpy.empty(len(img.pixels), dtype=numpy.float32)
    img.pixels.foreach_get(px)
    rgba = px.reshape(-1, 4)
    rgba[:, :3] = numpy.minimum(rgba[:, :3] * gain, 1.0)
    img.pixels.foreach_set(px)
    img.pack()
    return img


def deck_material():
    mat = bpy.data.materials.new('BridgeDeck')
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED')
    tex = nodes.new('ShaderNodeTexImage')
    tex.image = brightened(image(os.path.join(ROAD_TEX, 'Road008A_1K-JPG_Color.jpg'), True), ROAD_GAIN)
    links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
    rough = nodes.new('ShaderNodeTexImage')
    rough.image = image(os.path.join(ROAD_TEX, 'Road008A_1K-JPG_Roughness.jpg'), False)
    links.new(rough.outputs['Color'], bsdf.inputs['Roughness'])
    nor = nodes.new('ShaderNodeTexImage')
    nor.image = image(os.path.join(ROAD_TEX, 'Road008A_1K-JPG_NormalGL.jpg'), False)
    nmap = nodes.new('ShaderNodeNormalMap')
    links.new(nor.outputs['Color'], nmap.inputs['Color'])
    links.new(nmap.outputs['Normal'], bsdf.inputs['Normal'])
    return mat


def prism(bm, outline, x0, x1):
    """Extrudes a simple polygon in the (y, z) plane across X from x0 to x1."""
    a = [bm.verts.new((x0, y, z)) for y, z in outline]
    b = [bm.verts.new((x1, y, z)) for y, z in outline]
    n = len(outline)
    bm.faces.new(a[::-1])
    bm.faces.new(b)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((a[i], a[j], b[j], b[i]))


def box(bm, x0, x1, y0, y1, z0, z1):
    prism(bm, [(y0, z0), (y1, z0), (y1, z1), (y0, z1)], x0, x1)


def arc(c, r, steps=14):
    return [(c - r * math.cos(math.pi * i / steps), SPRING_Z + r * math.sin(math.pi * i / steps)) for i in range(steps + 1)]


def build_body(bm):
    centers = arch_centers()
    for c in centers:
        # Spandrel over each opening; its underside is the arch barrel.
        prism(bm, arc(c, RADIUS) + [(c + RADIUS, 0), (c - RADIUS, 0)], -HALF_W, HALF_W)
        # Voussoir ring, standing a hand proud of both faces.
        inner = arc(c, RADIUS)
        outer = arc(c, RADIUS + RING)
        for x0, x1 in ((HALF_W, HALF_W + 0.07), (-HALF_W - 0.07, -HALF_W)):
            for i in range(len(inner) - 1):
                prism(bm, [inner[i], inner[i + 1], outer[i + 1], outer[i]], x0, x1)
    for left, right in zip(centers, centers[1:]):
        y0, y1 = left + RADIUS, right - RADIUS
        box(bm, -HALF_W, HALF_W, y0, y1, BED_Z, 0)
        mid = (y0 + y1) / 2
        # On the tall piers the cutwaters stop a little above the water and the shaft carries on.
        top = WATER_Z + 2.4 if GORGE else SPRING_Z - 0.35
        if GORGE:
            build_tall_pier(bm, y0, y1)
        for side in (1, -1):
            face = side * HALF_W
            nose = side * (HALF_W + 1.1)
            # Cutwater: a pointed nose against the current with a sloped cap.
            ring = [(face, y0), (nose, mid), (face, y1)]
            if GORGE:
                # Closed and stepped, so the cap reads as laid stone next to the buttress.
                for grow, lo_z, hi_z in ((0, BED_Z, top), (0.12, top, top + 0.22), (-0.3, top + 0.22, top + 0.5)):
                    back = face - side * 0.2
                    tip = nose + side * grow
                    column(bm, [(back, y0 - grow), (face, y0 - grow), (tip, mid), (face, y1 + grow), (back, y1 + grow)][::side], lo_z, hi_z)
                continue
            lo = [bm.verts.new((x, y, BED_Z)) for x, y in ring]
            hi = [bm.verts.new((x, y, top)) for x, y in ring]
            apex = bm.verts.new((face, mid, top + 1.1))
            if side < 0:
                lo, hi = lo[::-1], hi[::-1]
            bm.faces.new(lo[::-1])
            for i in range(2):
                bm.faces.new((lo[i], lo[i + 1], hi[i + 1], hi[i]))
            bm.faces.new((hi[0], hi[1], apex))
            bm.faces.new((hi[1], hi[2], apex))
    for sign in (1, -1):
        y0, y1 = sorted((sign * ARCHED, sign * END))
        box(bm, -HALF_W, HALF_W, y0, y1, BED_Z, 0)


def build_tall_pier(bm, y0, y1):
    """Footing at the waterline, a buttress up each face, and an impost band where the arches spring."""
    mid = (y0 + y1) / 2
    box(bm, -HALF_W - 0.35, HALF_W + 0.35, y0 - 0.35, y1 + 0.35, BED_Z, WATER_Z + 0.9)
    box(bm, -HALF_W - 0.18, HALF_W + 0.18, y0 - 0.18, y1 + 0.18, WATER_Z + 0.9, WATER_Z + 1.3)
    for side in (1, -1):
        xs = sorted((side * HALF_W, side * (HALF_W + 0.45)))
        box(bm, xs[0], xs[1], mid - 0.75, mid + 0.75, WATER_Z + 1.3, -1.5)
        xs = sorted((side * HALF_W, side * (HALF_W + 0.28)))
        box(bm, xs[0], xs[1], mid - 0.55, mid + 0.55, -1.5, -0.42)
    box(bm, -HALF_W - 0.16, HALF_W + 0.16, y0 - 0.16, y1 + 0.16, SPRING_Z - 0.4, SPRING_Z)


def stations():
    ys = [-END]
    centers = arch_centers()
    for c in centers:
        ys += [c - RADIUS, c, c + RADIUS]
    ys += [-ARCHED - (END - ARCHED) / 2, ARCHED + (END - ARCHED) / 2, END]
    return sorted(set(round(y, 4) for y in ys))


def build_parapets(bm):
    ys = stations()
    for y0, y1 in zip(ys, ys[1:]):
        for side in (1, -1):
            xs = sorted((side * INNER, side * HALF_W))
            box(bm, xs[0], xs[1], y0, y1, -0.05, PARAPET_H)
            xs = sorted((side * (INNER - 0.07), side * (HALF_W + 0.07)))
            box(bm, xs[0], xs[1], y0, y1, PARAPET_H, PARAPET_H + 0.16)
            # String course at deck level.
            xs = sorted((side * (HALF_W - 0.2), side * (HALF_W + 0.12)))
            box(bm, xs[0], xs[1], y0, y1, -0.42, -0.16)
    t = PARAPET_T / 2
    for side in (1, -1):
        for end in (-1, 1):
            # Wing wall: runs from the parapet end to the flared post, down into the bank.
            a = (side * (INNER + t), end * END)
            b = (side * WING_X, end * WING_END)
            dx, dy = b[0] - a[0], b[1] - a[1]
            n = math.hypot(dx, dy)
            ox, oy = -dy / n * t, dx / n * t
            wall = [(a[0] + ox, a[1] + oy), (b[0] + ox, b[1] + oy), (b[0] - ox, b[1] - oy), (a[0] - ox, a[1] - oy)]
            column(bm, wall, BED_Z, PARAPET_H)
            cap = [(a[0] + ox * 1.3, a[1] + oy * 1.3), (b[0] + ox * 1.3, b[1] + oy * 1.3), (b[0] - ox * 1.3, b[1] - oy * 1.3), (a[0] - ox * 1.3, a[1] - oy * 1.3)]
            column(bm, cap, PARAPET_H, PARAPET_H + 0.16)
            for (x, y), base in ((a, -0.05), (b, BED_Z)):
                post = [(x - 0.4, y - 0.4), (x + 0.4, y - 0.4), (x + 0.4, y + 0.4), (x - 0.4, y + 0.4)]
                column(bm, post, base, PARAPET_H + 0.45)
                top = [(x - 0.47, y - 0.47), (x + 0.47, y - 0.47), (x + 0.47, y + 0.47), (x - 0.47, y + 0.47)]
                column(bm, top, PARAPET_H + 0.45, PARAPET_H + 0.6)


def column(bm, footprint, z0, z1):
    """Extrudes a simple polygon in the (x, y) plane up from z0 to z1."""
    lo = [bm.verts.new((x, y, z0)) for x, y in footprint]
    hi = [bm.verts.new((x, y, z1)) for x, y in footprint]
    n = len(footprint)
    bm.faces.new(lo[::-1])
    bm.faces.new(hi)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((lo[i], lo[j], hi[j], hi[i]))


def slice_and_bend(bm, z_cuts, y_step):
    geom = lambda: bm.verts[:] + bm.edges[:] + bm.faces[:]
    for z in z_cuts:
        bmesh.ops.bisect_plane(bm, geom=geom(), plane_co=(0, 0, z), plane_no=(0, 0, 1))
    y = -END + y_step
    while y < END - 1e-3:
        bmesh.ops.bisect_plane(bm, geom=geom(), plane_co=(0, y, 0), plane_no=(0, 1, 0))
        y += y_step
    for v in bm.verts:
        x, y, z = v.co
        theta = y / BEND_R
        v.co = Vector((-BEND_R + (BEND_R + x) * math.cos(theta), (BEND_R + x) * math.sin(theta), z))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])


def box_uv(bm, uv):
    for f in bm.faces:
        n = f.normal
        ax = max(range(3), key=lambda i: abs(n[i]))
        for loop in f.loops:
            p = loop.vert.co
            if ax == 0:
                loop[uv].uv = (p.y / TILE, p.z / TILE)
            elif ax == 1:
                loop[uv].uv = (p.x / TILE, p.z / TILE)
            else:
                loop[uv].uv = (p.x / TILE, p.y / TILE)


def lerp3(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))


def unbent_x(co):
    return math.hypot(co.x + BEND_R, co.y) - BEND_R


def weathering(bm):
    """Damp, mossy band at the waterline and darker stone under the arches, like the reference."""
    col = bm.loops.layers.float_color.new('Col')
    dry = (1.0, 0.98, 0.95)
    damp = (0.42, 0.46, 0.33)
    soaked = (0.3, 0.32, 0.26)
    for f in bm.faces:
        shade = 0.72 if f.normal.z < -0.3 else 1.0
        # Dressed stone (arch rings, string course, coping) stands proud of the walls and reads lighter.
        if any(abs(unbent_x(v.co)) > HALF_W + 0.03 for v in f.verts):
            shade *= 1.18
        for loop in f.loops:
            z = loop.vert.co.z
            c = lerp3(dry, damp, (WATER_Z + 2.2 - z) / 1.6)
            c = lerp3(c, soaked, (WATER_Z + 0.3 - z) / 0.8)
            loop[col] = (c[0] * shade, c[1] * shade, c[2] * shade, 1.0)


def finish(bm, name, mat, uv_tile=True):
    uv = bm.loops.layers.uv.new('UVMap')
    if uv_tile:
        box_uv(bm, uv)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(mat)
    for poly in mesh.polygons:
        poly.use_smooth = False
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    return obj


def build_deck(mat):
    bm = bmesh.new()
    ys = stations()
    rows = []
    for y in ys:
        rows.append([bm.verts.new((x, y, DECK_Z)) for x in (-INNER, 0, INNER)])
    for a, b in zip(rows, rows[1:]):
        for i in range(2):
            bm.faces.new((a[i], a[i + 1], b[i + 1], b[i]))
    slice_and_bend(bm, [], 1.5)
    # Road008A has its edge lines at u = 0 and 1 and the dashed centerline at 0.5, so the
    # texture spans parapet to parapet and repeats along the curve at the same scale.
    uv = bm.loops.layers.uv.new('UVMap')
    width = 2 * INNER
    for f in bm.faces:
        for loop in f.loops:
            p = loop.vert.co
            along = BEND_R * math.atan2(p.y, p.x + BEND_R)
            loop[uv].uv = ((unbent_x(p) + INNER) / width, along / width)
    mesh = bpy.data.meshes.new('BridgeDeck')
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(mat)
    obj = bpy.data.objects.new('BridgeDeck', mesh)
    scene.collection.objects.link(obj)
    return obj


def main():
    stone = stone_material()
    bm = bmesh.new()
    build_body(bm)
    build_parapets(bm)
    slice_and_bend(bm, [WATER_Z - 0.5, WATER_Z + 0.3, WATER_Z + 1.1, WATER_Z + 2.2], 1.5)
    weathering(bm)
    body = finish(bm, 'BridgeStone', stone)
    deck = build_deck(deck_material())

    os.makedirs(PUBLIC, exist_ok=True)
    out = os.path.abspath(os.path.join(PUBLIC, NAME + '.glb'))
    window = bpy.context.window_manager.windows[0]
    with bpy.context.temp_override(window=window, screen=window.screen, scene=scene, view_layer=scene.view_layers[0]):
        bpy.ops.export_scene.gltf(
            filepath=out,
            export_format='GLB',
            export_image_format='JPEG',
            export_apply=True,
            export_yup=True,
        )
    print('exported', out)
    add_preview()
    blend = os.path.join(ORIGINALS, BLEND)
    bpy.ops.wm.save_as_mainfile(filepath=blend)
    print('built', blend)


def add_preview():
    # Staging for the .blend only; the GLB is already written.
    world = bpy.data.worlds.new('Preview')
    scene.world = world
    world.use_nodes = True
    bg = next(n for n in world.node_tree.nodes if n.type == 'BACKGROUND')
    bg.inputs[0].default_value = (0.55, 0.7, 0.9, 1)
    bg.inputs[1].default_value = 0.8
    sun = bpy.data.objects.new('PreviewSun', bpy.data.lights.new('PreviewSun', 'SUN'))
    sun.data.energy = 4.5
    sun.data.color = (1, 0.92, 0.8)
    sun.rotation_euler = (math.radians(50), 0, math.radians(-35))
    scene.collection.objects.link(sun)
    water = bpy.data.materials.new('PreviewWater')
    water.use_nodes = True
    bsdf = next(n for n in water.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Base Color'].default_value = (0.02, 0.12, 0.15, 1)
    bsdf.inputs['Roughness'].default_value = 0.05
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=60)
    bmesh.ops.translate(bm, verts=bm.verts, vec=(0, 0, WATER_Z))
    mesh = bpy.data.meshes.new('PreviewWater')
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(water)
    scene.collection.objects.link(bpy.data.objects.new('PreviewWater', mesh))
    cam = bpy.data.objects.new('PreviewCam', bpy.data.cameras.new('PreviewCam'))
    cam.data.lens = 32
    cam.location = (38, -24, 4)
    cam.rotation_euler = (Vector((0, 2, -4)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    scene.collection.objects.link(cam)
    scene.camera = cam
    scene.render.engine = 'BLENDER_EEVEE'
    scene.view_settings.view_transform = 'AgX'


main()
