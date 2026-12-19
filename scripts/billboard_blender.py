"""Low-poly roadside billboard: a 16:9 art face on a steel lattice column.

The art face is its own mesh ('Billboard_Art', material 'BillboardArt') with UVs 0..1
over the whole 16:9 face, so the game swaps the picture per billboard.

Modeled Z-up, art facing Blender -Y. The glTF export turns that into Y-up with the
art facing glTF +Z. Ground is z = 0 at the column center. The concrete footings and
the posts run down to FOOT_Z so the column reads as driven into the dirt on a slope.

Blender -b --factory-startup --python prototype/scripts/billboard_blender.py
"""
import math
import os

import bmesh
import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'public', 'models', 'billboard.glb')
BLEND = os.path.join(HERE, '..', 'originals', 'billboard.blend')

# Meters. 16:9 face.
ART_W = 9.6
ART_H = ART_W * 9 / 16
RIM = 0.18
PANEL_D = 0.32
PANEL_Z = 6.3            # bottom of the art
FOOT_Z = -1.6            # footings go this far into the ground
POST_X = 0.75            # lattice column half-width (across the face)
POST_Y = 0.55            # lattice column half-depth
POST_T = 0.13
BRACE_T = 0.06
HEADER_Z = PANEL_Z - RIM - 0.2
RINGS = [0.9, 2.5, 4.1, HEADER_Z - 0.1]
LADDER_Y = POST_Y + 0.38

PANEL_BOTTOM = PANEL_Z - RIM
PANEL_TOP = PANEL_Z + ART_H + RIM
FACE_Y = -PANEL_D / 2   # front skin of the panel box


# ambientCG Metal022 (CC0) color map, cut to 128x128: the steel is far from the cab.
RUST_TEX = os.path.join(HERE, '..', 'originals', 'textures', 'billboard_rust_128.jpg')
# Meters of steel per texture repeat.
RUST_TILE = 1.6
RUSTY = {'Billboard_Steel', 'Billboard_Grate', 'Billboard_Panel'}


def rusty(name, tint):
    mat = principled(name, tint, 0.78, 0.35)
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    img = nt.nodes.new('ShaderNodeTexImage')
    img.image = bpy.data.images.load(os.path.abspath(RUST_TEX))
    if tint == (1, 1, 1):
        nt.links.new(img.outputs['Color'], bsdf.inputs['Base Color'])
    else:
        mix = nt.nodes.new('ShaderNodeMix')
        mix.data_type = 'RGBA'
        mix.blend_type = 'MULTIPLY'
        mix.inputs['Factor'].default_value = 1.0
        nt.links.new(img.outputs['Color'], mix.inputs['A'])
        mix.inputs['B'].default_value = (*tint, 1)
        nt.links.new(mix.outputs['Result'], bsdf.inputs['Base Color'])
    return mat


def box_uv(obj):
    """Cube projection in object space: each face maps the plane of its dominant normal axis."""
    me = obj.data
    uv = me.uv_layers.new(name='UVMap')
    for poly in me.polygons:
        n = poly.normal
        ax = max(range(3), key=lambda i: abs(n[i]))
        for li in poly.loop_indices:
            co = me.vertices[me.loops[li].vertex_index].co
            if ax == 0:
                u, v = co.y, co.z
            elif ax == 1:
                u, v = co.x, co.z
            else:
                u, v = co.x, co.y
            uv.data[li].uv = (u / RUST_TILE, v / RUST_TILE)


def principled(name, color, rough, metal=0.0, emit=None):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Base Color'].default_value = (*color, 1)
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metal
    if emit:
        key = 'Emission Color' if 'Emission Color' in bsdf.inputs else 'Emission'
        bsdf.inputs[key].default_value = (*emit, 1)
        if 'Emission Strength' in bsdf.inputs:
            bsdf.inputs['Emission Strength'].default_value = 1.0
    return mat


# Parts by material; each group joins into one exported mesh.
PARTS = {}


def add(group, obj):
    PARTS.setdefault(group, []).append(obj)
    return obj


def mesh_obj(name, bm):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(obj)
    return obj


def box(group, center, size, rot=None):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    if rot is not None:
        bmesh.ops.transform(bm, matrix=rot, verts=bm.verts)
    bmesh.ops.translate(bm, vec=Vector(center), verts=bm.verts)
    return add(group, mesh_obj(group, bm))


def beam(group, a, b, t, t2=None):
    """Square bar from a to b."""
    a = Vector(a)
    b = Vector(b)
    d = b - a
    rot = d.to_track_quat('Z', 'Y').to_matrix().to_4x4()
    return box(group, (a + b) / 2, (t, t2 or t, d.length), rot)


def cyl(group, center, r, h, sides=8, axis='Z'):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=sides, radius1=r, radius2=r, depth=h)
    if axis == 'X':
        bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 2, 3, 'Y'), verts=bm.verts)
    elif axis == 'Y':
        bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 2, 3, 'X'), verts=bm.verts)
    bmesh.ops.translate(bm, vec=Vector(center), verts=bm.verts)
    return add(group, mesh_obj(group, bm))


def build_art():
    # One quad, UV 0..1. Blender v=0 at the bottom; the exporter flips to glTF v.
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new('UVMap')
    y = FACE_Y - 0.012
    x0, x1 = -ART_W / 2, ART_W / 2
    z0, z1 = PANEL_Z, PANEL_Z + ART_H
    vs = [bm.verts.new(p) for p in ((x0, y, z0), (x1, y, z0), (x1, y, z1), (x0, y, z1))]
    f = bm.faces.new(vs)
    for loop, (u, v) in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
        loop[uv].uv = (u, v)
    bm.normal_update()
    if f.normal.y > 0:
        f.normal_flip()
    obj = mesh_obj('Billboard_Art', bm)
    PARTS['Billboard_Art'] = [obj]


def build_panel():
    cz = (PANEL_BOTTOM + PANEL_TOP) / 2
    w = ART_W + RIM * 2
    h = PANEL_TOP - PANEL_BOTTOM
    # Back box of the sign.
    box('Billboard_Panel', (0, 0.02, cz), (w - 0.06, PANEL_D - 0.04, h - 0.06))
    # Raised rim around the art.
    rim_y = FACE_Y - 0.03
    box('Billboard_Rim', (0, rim_y, PANEL_BOTTOM + RIM / 2), (w, 0.12, RIM))
    box('Billboard_Rim', (0, rim_y, PANEL_TOP - RIM / 2), (w, 0.12, RIM))
    box('Billboard_Rim', (-w / 2 + RIM / 2, rim_y, cz), (RIM, 0.12, h - RIM * 2))
    box('Billboard_Rim', (w / 2 - RIM / 2, rim_y, cz), (RIM, 0.12, h - RIM * 2))
    # Back stiffeners: verticals and two horizontals.
    back = PANEL_D / 2 + 0.08
    for x in (-3.9, -1.3, 1.3, 3.9):
        box('Billboard_Steel', (x, back, cz), (0.14, 0.16, h - 0.1))
    for z in (PANEL_BOTTOM + h * 0.3, PANEL_BOTTOM + h * 0.72):
        box('Billboard_Steel', (0, back + 0.14, z), (w - 0.4, 0.12, 0.14))


def build_column():
    corners = [(sx * POST_X, sy * POST_Y) for sx in (-1, 1) for sy in (-1, 1)]
    top = HEADER_Z + 0.1
    for x, y in corners:
        # Concrete footing: buried well below grade, a lip above it.
        box('Billboard_Concrete', (x, y, (FOOT_Z + 0.32) / 2), (0.62, 0.62, 0.32 - FOOT_Z))
        # Chamfer cap on the footing.
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, segments=4, radius1=0.44, radius2=0.3, depth=0.1)
        bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 4, 3, 'Z'), verts=bm.verts)
        bmesh.ops.translate(bm, vec=Vector((x, y, 0.37)), verts=bm.verts)
        add('Billboard_Concrete', mesh_obj('cap', bm))
        # Base plate and four anchor nuts.
        box('Billboard_Steel', (x, y, 0.44), (0.38, 0.38, 0.04))
        for nx in (-1, 1):
            for ny in (-1, 1):
                box('Billboard_Dark', (x + nx * 0.13, y + ny * 0.13, 0.49), (0.06, 0.06, 0.07))
        # Gusset fins at the post foot.
        box('Billboard_Steel', (x, y, 0.62), (0.34, 0.02, 0.32))
        box('Billboard_Steel', (x, y, 0.62), (0.02, 0.34, 0.32))
        # Post (in case the ground dips under the footing it still reads as buried).
        box('Billboard_Steel', (x, y, (0.46 + top) / 2), (POST_T, POST_T, top - 0.46))

    # Rings and X bracing on all four faces.
    faces = [
        ((-POST_X, -POST_Y), (POST_X, -POST_Y)),
        ((-POST_X, POST_Y), (POST_X, POST_Y)),
        ((-POST_X, -POST_Y), (-POST_X, POST_Y)),
        ((POST_X, -POST_Y), (POST_X, POST_Y)),
    ]
    for a, b in faces:
        for z in RINGS:
            beam('Billboard_Steel', (*a, z), (*b, z), 0.08)
        for z0, z1 in zip(RINGS[:-1], RINGS[1:]):
            beam('Billboard_Steel', (*a, z0), (*b, z1), BRACE_T)
            beam('Billboard_Steel', (*b, z0), (*a, z1), BRACE_T)
    # Low ring just above the plates, ties the feet.
    for a, b in faces:
        beam('Billboard_Steel', (*a, 0.9), (*b, 0.9), 0.1)

    # Header beams under the sign: an I-ish pair running the full width.
    hw = ART_W / 2 + RIM
    for y in (-0.12, 0.12):
        box('Billboard_Steel', (0, y, HEADER_Z), (hw * 2 - 0.2, 0.1, 0.26))
    box('Billboard_Steel', (0, 0, HEADER_Z + 0.15), (hw * 2 - 0.2, 0.36, 0.05))
    # Header struts up into the panel bottom.
    for x in (-3.9, -1.3, 1.3, 3.9):
        box('Billboard_Steel', (x, 0, (HEADER_Z + PANEL_BOTTOM) / 2 + 0.05), (0.12, 0.3, PANEL_BOTTOM - HEADER_Z))
    # Knee braces from the column out under the header, front and back.
    for sx in (-1, 1):
        for y in (-POST_Y, POST_Y):
            beam('Billboard_Steel', (sx * POST_X, y, RINGS[2]), (sx * 3.6, y * 0.25, HEADER_Z - 0.12), 0.1)
            beam('Billboard_Steel', (sx * POST_X, y, RINGS[1] + 0.6), (sx * 2.0, y * 0.4, HEADER_Z - 0.12), 0.07)


def build_ladder():
    top = HEADER_Z + 0.2
    for x in (-0.22, 0.22):
        box('Billboard_Steel', (x, LADDER_Y, (1.0 + top) / 2), (0.05, 0.05, top - 1.0))
    z = 1.2
    while z < top - 0.1:
        box('Billboard_Steel', (0, LADDER_Y, z), (0.44, 0.03, 0.03))
        z += 0.34
    # Standoffs to the back face of the column.
    for z in RINGS:
        for x in (-0.22, 0.22):
            beam('Billboard_Steel', (x, POST_Y, z), (x, LADDER_Y, z), 0.045)
    # Safety cage: three hoops (8-sided, half round) and two straps, from 2.6 m up.
    cage_r = 0.38
    hoops = [2.6, 3.8, 5.0]
    for z in hoops:
        pts = []
        for i in range(7):
            a = math.pi * i / 6
            pts.append((math.cos(a) * cage_r, LADDER_Y + math.sin(a) * cage_r * 1.1, z))
        for p, q in zip(pts[:-1], pts[1:]):
            beam('Billboard_Steel', p, q, 0.035)
    for a in (math.pi * 0.3, math.pi * 0.7):
        x = math.cos(a) * cage_r
        y = LADDER_Y + math.sin(a) * cage_r * 1.1
        beam('Billboard_Steel', (x, y, hoops[0]), (x, y, top), 0.035)


def build_catwalk():
    # Grated walkway on the art side, at the bottom of the face.
    hw = ART_W / 2 + RIM
    deck_z = HEADER_Z + 0.2
    depth = 0.9
    y0 = FACE_Y - 0.08
    yc = y0 - depth / 2
    box('Billboard_Grate', (0, yc, deck_z), (hw * 2, depth, 0.05))
    # Edge angles.
    box('Billboard_Steel', (0, y0 - depth, deck_z), (hw * 2, 0.05, 0.12))
    # Brackets back to the header.
    for x in (-4.2, -2.1, 0.0, 2.1, 4.2):
        beam('Billboard_Steel', (x, y0 - depth + 0.05, deck_z - 0.04), (x, -0.12, HEADER_Z - 0.32), 0.06)
        box('Billboard_Steel', (x, yc, deck_z - 0.05), (0.06, depth, 0.08))
    # Railing: posts with a top and mid rail.
    ry = y0 - depth + 0.03
    for x in (-hw + 0.05, -2.4, 0.0, 2.4, hw - 0.05):
        box('Billboard_Steel', (x, ry, deck_z + 0.55), (0.05, 0.05, 1.05))
    for z in (deck_z + 0.55, deck_z + 1.05):
        box('Billboard_Steel', (0, ry, z), (hw * 2 - 0.1, 0.045, 0.045))
    # Floodlights on gooseneck arms off the railing, aimed up at the face.
    for x in (-3.2, 0.0, 3.2):
        arm_a = (x, ry, deck_z + 1.05)
        arm_b = (x, ry - 0.55, deck_z + 1.45)
        beam('Billboard_Dark', arm_a, arm_b, 0.06)
        # Lamp hood: a short tapered box tipped toward the art.
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, segments=4, radius1=0.22, radius2=0.3, depth=0.3)
        bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 4, 3, 'Z'), verts=bm.verts)
        bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(-40), 3, 'X'), verts=bm.verts)
        bmesh.ops.translate(bm, vec=Vector((x, ry - 0.5, deck_z + 1.6)), verts=bm.verts)
        add('Billboard_Dark', mesh_obj('lamp', bm))
        # Lens.
        bm = bmesh.new()
        bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=0.19)
        bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(-40), 3, 'X'), verts=bm.verts)
        bmesh.ops.translate(bm, vec=Vector((x, ry - 0.5, deck_z + 1.6)) + Matrix.Rotation(math.radians(-40), 3, 'X') @ Vector((0, 0, 0.152)), verts=bm.verts)
        add('Billboard_Lens', mesh_obj('lens', bm))


def build_service():
    # Electrical box on the front-left post, conduit down into the dirt.
    x = -POST_X - 0.2
    y = -POST_Y + 0.1
    box('Billboard_Dark', (x, y, 1.75), (0.3, 0.22, 0.42))
    box('Billboard_Steel', (x, y - 0.12, 1.75), (0.24, 0.02, 0.34))
    box('Billboard_Dark', (x + 0.1, y, 1.98), (0.36, 0.26, 0.04))
    beam('Billboard_Dark', (x, y, 1.54), (x, y, FOOT_Z + 0.4), 0.05)
    # Conduit up the post to the catwalk lamps.
    beam('Billboard_Dark', (-POST_X - 0.08, -POST_Y - 0.08, 1.96), (-POST_X - 0.08, -POST_Y - 0.08, HEADER_Z - 0.15), 0.04)


def join_groups():
    out = []
    for group, objs in PARTS.items():
        if len(objs) > 1:
            bpy.ops.object.select_all(action='DESELECT')
            for o in objs:
                o.select_set(True)
            bpy.context.view_layer.objects.active = objs[0]
            bpy.ops.object.join()
        obj = objs[0]
        obj.name = group
        obj.data.name = group
        out.append(obj)
    return out


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mats = {
        'Billboard_Art': principled('BillboardArt', (1, 1, 1), 0.55),
        'Billboard_Panel': rusty('BillboardPanel', (0.45, 0.45, 0.46)),
        'Billboard_Rim': principled('BillboardRim', (0.08, 0.08, 0.09), 0.5, 0.3),
        'Billboard_Steel': rusty('BillboardSteel', (1, 1, 1)),
        'Billboard_Dark': principled('BillboardDark', (0.11, 0.11, 0.12), 0.55, 0.3),
        'Billboard_Grate': rusty('BillboardGrate', (0.6, 0.58, 0.56)),
        'Billboard_Concrete': principled('BillboardConcrete', (0.58, 0.55, 0.5), 0.92),
        'Billboard_Lens': principled('BillboardLens', (0.95, 0.93, 0.85), 0.2, 0.0, emit=(0.6, 0.58, 0.5)),
    }
    build_art()
    build_panel()
    build_column()
    build_ladder()
    build_catwalk()
    build_service()
    objs = join_groups()
    tris = 0
    for obj in objs:
        obj.data.materials.clear()
        obj.data.materials.append(mats[obj.name])
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
        bm.to_mesh(obj.data)
        bm.free()
        for p in obj.data.polygons:
            p.use_smooth = False
        if obj.name in RUSTY:
            box_uv(obj)
        tris += sum(len(p.vertices) - 2 for p in obj.data.polygons)
    print('billboard tris', tris)

    root = bpy.data.objects.new('Billboard', None)
    bpy.context.collection.objects.link(root)
    for obj in objs:
        obj.parent = root

    bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(BLEND))
    bpy.ops.object.select_all(action='DESELECT')
    bpy.ops.export_scene.gltf(
        filepath=os.path.abspath(OUT),
        export_format='GLB',
        export_yup=True,
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_materials='EXPORT',
        export_apply=True,
    )
    print('wrote', os.path.abspath(OUT))


main()
