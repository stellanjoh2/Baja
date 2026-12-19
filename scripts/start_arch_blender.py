"""Builds the inflatable start arch, its ballast, guy ropes and three feather flags, then exports GLB.

Run inside Blender (replaces the open file with an empty one, saves start_arch.blend in originals/):
    exec(open('/path/to/prototype/scripts/start_arch_blender.py').read())
Paint the atlas first with start_arch_texture.py.
"""
import math
import os
import sys

import bmesh
import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__)) if '__file__' in globals() else '/Users/stellanjohansson/Cursor/Baja/prototype/scripts'
sys.path.insert(0, HERE)
import importlib
import start_arch_texture as T
importlib.reload(T)

PUBLIC = os.path.join(HERE, '..', 'public', 'models')
DEPTH = 1.25
PUFF = 0.34

bpy.ops.wm.read_homefile(use_empty=True)
scene = bpy.context.scene


def material(name, color=None, image=None, rough=0.6, double=False):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Roughness'].default_value = rough
    if color:
        bsdf.inputs['Base Color'].default_value = (*color, 1)
    if image:
        tex = mat.node_tree.nodes.new('ShaderNodeTexImage')
        tex.image = image
        mat.node_tree.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
    mat.use_backface_culling = not double
    return mat


def srgb(c):
    return tuple(((v / 255 + 0.055) / 1.055) ** 2.4 for v in c)


def arch_uv(x, z, back):
    if back:
        x = -x
    u = (x - T.ARCH_X0) / (T.ARCH_X1 - T.ARCH_X0)
    row = (T.ARCH_TOP - z) * T.ARCH_PPM
    return u, 1 - row / T.SIZE[1]


def build_arch(mat):
    bm = bmesh.new()
    outer = T.ARCH_OUTER
    inner = T.ARCH_INNER[::-1]
    y = -DEPTH / 2
    vo = [bm.verts.new((x, y, z)) for x, z in outer]
    vi = [bm.verts.new((x, y, z)) for x, z in inner]
    for i in range(len(outer) - 1):
        bm.faces.new((vo[i], vi[i], vi[i + 1], vo[i + 1]))
    bm.normal_update()
    bm.faces.ensure_lookup_table()
    if bm.faces[0].normal.y > 0:
        bmesh.ops.reverse_faces(bm, faces=list(bm.faces))
    front = list(bm.faces)
    ext = bmesh.ops.extrude_face_region(bm, geom=front)
    bmesh.ops.translate(bm, vec=(0, DEPTH, 0), verts=[v for v in ext['geom'] if isinstance(v, bmesh.types.BMVert)])
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))

    def is_foot(e):
        return all(v.co.z < 1e-4 for v in e.verts)

    def is_rim(e):
        if is_foot(e):
            return False
        ys = [v.co.y for v in e.verts]
        flat = abs(ys[0] - ys[1]) < 1e-4
        on_face = flat and abs(abs(ys[0]) - DEPTH / 2) < 1e-4
        # Only perimeter edges of the front/back faces, not the seams between beam segments.
        boundary = on_face and any(abs(f.normal.y) < 0.5 for f in e.link_faces)
        corner = not flat and all(v.co.z > 1e-4 for v in e.verts)
        return boundary or corner

    edges = [e for e in bm.edges if is_rim(e)]
    bmesh.ops.bevel(bm, geom=edges, offset=PUFF, offset_type='OFFSET', segments=6, profile=0.5, affect='EDGES', clamp_overlap=True)
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, 0), plane_no=(0, 1, 0))
    bm.normal_update()

    uv = bm.loops.layers.uv.new('UVMap')
    for f in bm.faces:
        back = f.calc_center_median().y > 0
        for loop in f.loops:
            loop[uv].uv = arch_uv(loop.vert.co.x, loop.vert.co.z, back)
        f.smooth = True

    mesh = bpy.data.meshes.new('StartArch')
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(mat)
    obj = bpy.data.objects.new('StartArch', mesh)
    scene.collection.objects.link(obj)
    return obj


def rounded_box(name, size, at, mat, radius=0.12):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=radius, segments=3, profile=0.5, affect='EDGES')
    for f in bm.faces:
        f.smooth = True
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(mat)
    obj = bpy.data.objects.new(name, mesh)
    obj.location = at
    scene.collection.objects.link(obj)
    return obj


def rod(bm, a, b, radius, sides=6):
    a, b = Vector(a), Vector(b)
    axis = b - a
    res = bmesh.ops.create_cone(bm, cap_ends=False, segments=sides, radius1=radius, radius2=radius, depth=axis.length)
    rot = Vector((0, 0, 1)).rotation_difference(axis.normalized()).to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=rot, verts=res['verts'])
    bmesh.ops.translate(bm, vec=(a + b) / 2, verts=res['verts'])


def build_ropes(mat_rope, mat_peg):
    bm_rope = bmesh.new()
    bm_peg = bmesh.new()
    peg_z = -0.12
    for sx in (-1, 1):
        for sy in (-1, 1):
            # From the top corner and the shoulder, fanning out and away from the arch plane.
            for anchor, peg in (((7.7, DEPTH / 2 - 0.15, 8.75), (11.6, 5.2, peg_z)), ((9.2, DEPTH / 2 - 0.15, 5.6), (12.4, 3.4, peg_z))):
                a = (sx * anchor[0], sy * anchor[1], anchor[2])
                b = (sx * peg[0], sy * peg[1], peg[2])
                rod(bm_rope, a, b, 0.014)
                bmesh.ops.create_cube(bm_peg, size=1, matrix=__import__('mathutils').Matrix.LocRotScale(Vector(b) + Vector((0, 0, 0.08)), None, Vector((0.07, 0.07, 0.22))))
    out = []
    for name, bm, mat in (('Ropes', bm_rope, mat_rope), ('Pegs', bm_peg, mat_peg)):
        mesh = bpy.data.meshes.new(name)
        bm.to_mesh(mesh)
        bm.free()
        mesh.materials.append(mat)
        obj = bpy.data.objects.new(name, mesh)
        scene.collection.objects.link(obj)
        out.append(obj)
    return out


def build_flag(index, mat_sail, mat_pole):
    """Feather flag at the origin: pole up +Z, sail toward +X, gentle billow in Y."""
    root = bpy.data.objects.new(f'Flag_{index}', None)
    scene.collection.objects.link(root)

    bm = bmesh.new()
    rod(bm, (0, 0, -0.3), (0, 0, 4.45), 0.028, sides=8)
    mesh = bpy.data.meshes.new(f'FlagPole_{index}')
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(mat_pole)
    pole = bpy.data.objects.new(f'FlagPole_{index}', mesh)
    pole.parent = root
    scene.collection.objects.link(pole)

    bm = bmesh.new()
    uv = bm.loops.layers.uv.new('UVMap')
    rows, cols = 24, 6
    z0 = 0.62
    grid = []
    for r in range(rows + 1):
        t = r / rows
        # Feather outline: slight taper at the foot, rolls over into the pole at the top.
        width = T.FLAG_WIDE * (0.82 + 0.18 * min(1, t / 0.15))
        if t > 0.72:
            k = (t - 0.72) / 0.28
            width *= math.sqrt(max(0.0, 1 - k * k))
        row = []
        for c in range(cols + 1):
            f = c / cols
            d = width * f
            z = z0 + t * T.FLAG_LEN
            billow = 0.07 * math.sin(math.pi * f) * (0.6 + 0.4 * math.sin(t * 5.0 + index))
            v = bm.verts.new((d + 0.03, billow, z))
            u_px = index * T.FLAG_STEP + t * T.FLAG_LEN * T.FLAG_PPM
            v_px = d * T.FLAG_PPM
            row.append((v, (u_px / T.SIZE[0], v_px / T.SIZE[1])))
        grid.append(row)
    for r in range(rows):
        for c in range(cols):
            quad = (grid[r][c], grid[r][c + 1], grid[r + 1][c + 1], grid[r + 1][c])
            if len({q[0].co.to_tuple(4) for q in quad}) < 3:
                continue
            try:
                face = bm.faces.new([q[0] for q in quad])
            except ValueError:
                continue
            face.smooth = True
            for loop, q in zip(face.loops, quad):
                loop[uv].uv = q[1]
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=1e-4)
    mesh = bpy.data.meshes.new(f'FlagSail_{index}')
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(mat_sail)
    sail = bpy.data.objects.new(f'FlagSail_{index}', mesh)
    sail.parent = root
    scene.collection.objects.link(sail)
    return root


def main():
    image = bpy.data.images.load(os.path.abspath(os.path.join(PUBLIC, 'start_arch.png')))
    image.pack()
    fabric = material('ArchFabric', image=image, rough=0.55)
    sail = material('FlagFabric', image=image, rough=0.7, double=True)
    ballast = material('Ballast', color=srgb((26, 26, 28)), rough=0.82)
    rope = material('Rope', color=srgb((214, 206, 188)), rough=0.9)
    steel = material('Steel', color=srgb((60, 60, 64)), rough=0.5)

    build_arch(fabric)
    for sx in (-1, 1):
        rounded_box(f'Ballast_{"L" if sx < 0 else "R"}', (2.55, DEPTH + 0.35, 0.62), (sx * 9.2, 0, 0.2), ballast)
    build_ropes(rope, steel)
    flags = [build_flag(i, sail, steel) for i in range(3)]

    window = bpy.context.window_manager.windows[0]
    with bpy.context.temp_override(window=window, screen=window.screen, scene=scene, view_layer=scene.view_layers[0]):
        bpy.ops.export_scene.gltf(
            filepath=os.path.abspath(os.path.join(PUBLIC, 'start_arch.glb')),
            export_format='GLB',
            export_image_format='AUTO',
            export_apply=True,
            export_yup=True,
        )
    # Everything below is preview staging for the .blend only; the GLB is already written.
    for i, flag in enumerate(flags):
        flag.location = (-12.5 - i * 1.6, 0, 0)
    add_preview()
    blend = os.path.abspath(os.path.join(HERE, '..', 'originals', 'start_arch.blend'))
    bpy.ops.wm.save_as_mainfile(filepath=blend)
    print('built', blend)


def add_preview():
    world = bpy.data.worlds.new('Preview')
    scene.world = world
    world.use_nodes = True
    bg = next(n for n in world.node_tree.nodes if n.type == 'BACKGROUND')
    bg.inputs[0].default_value = (0.55, 0.7, 0.9, 1)
    bg.inputs[1].default_value = 0.8
    sun = bpy.data.objects.new('PreviewSun', bpy.data.lights.new('PreviewSun', 'SUN'))
    sun.data.energy = 4.5
    sun.data.color = (1, 0.9, 0.75)
    sun.rotation_euler = (math.radians(50), 0, math.radians(-35))
    scene.collection.objects.link(sun)
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=60)
    mesh = bpy.data.meshes.new('PreviewGround')
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(material('Sand', color=(0.55, 0.36, 0.2), rough=0.95))
    scene.collection.objects.link(bpy.data.objects.new('PreviewGround', mesh))
    cam = bpy.data.objects.new('PreviewCam', bpy.data.cameras.new('PreviewCam'))
    cam.data.lens = 28
    cam.location = (6, -24, 2.2)
    cam.rotation_euler = (Vector((0, 0, 4.4)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    scene.collection.objects.link(cam)
    scene.camera = cam
    scene.render.engine = 'BLENDER_EEVEE'
    scene.view_settings.view_transform = 'AgX'


main()
