"""Models the cliff pieces: public/models/cliff_rocks.glb, two stacks of broken blocks,
and three free-standing outcrops.

They stand half buried in steep banks (src/cliffs.js) so the outline breaks up. No texture and no
UVs: src/track/cliffRock.js paints them from their place in the world, like the bank behind them.
Local axes in the game: +z points out of the bank, y up, x along it. About 1 unit wide, foot at y = 0.

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python scripts/cliff_rocks_blender.py
"""
import math
import os
import random

import bmesh
import bpy
from mathutils import Matrix, Vector, noise

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public', 'models', 'cliff_rocks.glb')

# name: blocks as (x, out, foot, wide, deep, tall, lean in degrees)
PIECES = {
    # A stepped buttress, tallest at the back.
    # Long low beds with an overhang.
    'Cliff_Ledge': [(0.0, -0.05, 0.0, 0.96, 0.46, 0.2, 2), (-0.12, 0.0, 0.17, 0.78, 0.5, 0.17, -4), (0.2, -0.08, 0.31, 0.56, 0.42, 0.14, 5)],
    # Upright slabs split apart.
    # Fallen blocks for the foot of the bank.
    'Cliff_Fallen': [(-0.22, 0.0, 0.0, 0.5, 0.46, 0.36, 12), (0.24, 0.1, 0.0, 0.42, 0.4, 0.26, -10), (0.12, -0.2, 0.0, 0.4, 0.36, 0.42, -7)],
}


def block(bm, rng, x, out, foot, wide, deep, tall, lean):
    part = bmesh.new()
    bmesh.ops.create_cube(part, size=1)
    # Narrower at the top and out of square, or they read as crates.
    for v in part.verts:
        if v.co.z > 0:
            v.co.x *= rng.uniform(0.62, 0.92)
            v.co.y *= rng.uniform(0.62, 0.92)
            v.co.z += rng.uniform(-0.16, 0.08)
        v.co.x += rng.uniform(-0.05, 0.05)
    # Chisel cuts: planes just inside the box, mostly taking off corners and upright edges.
    for i in range(9):
        a = i / 9 * 2 * math.pi + rng.uniform(-0.3, 0.3)
        up = rng.choice([-0.25, 0.1, 0.45, 0.9])
        n = Vector((math.cos(a), math.sin(a), up)).normalized()
        reach = 0.5 * (abs(n.x) + abs(n.y) + abs(n.z))
        geom = part.verts[:] + part.edges[:] + part.faces[:]
        cut = bmesh.ops.bisect_plane(part, geom=geom, plane_co=n * reach * rng.uniform(0.54, 0.78), plane_no=n, clear_outer=True)
        rim = [e for e in cut['geom_cut'] if isinstance(e, bmesh.types.BMEdge)]
        if rim:
            bmesh.ops.contextual_create(part, geom=rim)
    # Cuts leave tiny edges that cost triangles and show nothing.
    bmesh.ops.remove_doubles(part, verts=part.verts, dist=0.07)
    bmesh.ops.dissolve_degenerate(part, edges=part.edges, dist=0.01)
    hull = bmesh.ops.convex_hull(part, input=part.verts)
    loose = [g for g in hull['geom_interior'] + hull['geom_unused'] if isinstance(g, bmesh.types.BMVert) and g.is_valid]
    bmesh.ops.delete(part, geom=loose, context='VERTS')
    # Nobody sees the underside of a block standing in the ground.
    part.normal_update()
    if foot <= 0:
        bmesh.ops.delete(part, geom=[f for f in part.faces if f.normal.z < -0.8], context='FACES')
    place = (
        Matrix.Translation((x, -out, foot + tall / 2))
        @ Matrix.Rotation(math.radians(lean), 4, 'Y')
        @ Matrix.Rotation(math.radians(rng.uniform(-10, 10)), 4, 'Z')
        @ Matrix.Diagonal((wide, deep, tall, 1))
    )
    part.transform(place)
    mesh = bpy.data.meshes.new('part')
    part.to_mesh(mesh)
    part.free()
    bm.from_mesh(mesh)
    bpy.data.meshes.remove(mesh)


# name: rocks as (x, out, wide, deep, tall, lean in degrees). The first is the tallest, 1 high.
OUTCROPS = {
    'Outcrop_A': [(-0.06, -0.06, 0.62, 0.52, 1.0, 9), (0.27, 0.04, 0.44, 0.42, 0.66, -12), (-0.31, 0.12, 0.38, 0.36, 0.45, 14), (0.08, 0.27, 0.36, 0.28, 0.28, -4)],
    'Outcrop_B': [(0.12, 0.0, 0.7, 0.5, 1.0, -7), (-0.28, -0.02, 0.44, 0.46, 0.74, 10), (-0.08, 0.26, 0.44, 0.3, 0.4, 5), (0.36, 0.2, 0.26, 0.26, 0.24, -10)],
    'Outcrop_C': [(-0.14, 0.02, 0.5, 0.5, 1.0, 5), (0.16, -0.08, 0.52, 0.46, 0.84, -8), (0.33, 0.16, 0.32, 0.32, 0.4, -14), (-0.34, 0.2, 0.3, 0.28, 0.32, 12), (0.02, 0.29, 0.34, 0.24, 0.22, 0)],
}
# How far the rocks go on under the ground, so that they stand on slopes.
ROOT = 0.45
TRIANGLES = 170


# A split and layered rock: a ball cut by planes, with beds that stick out and weather back.
def outcrop_rock(bm, rng, x, out, wide, deep, tall, lean):
    part = bmesh.new()
    bmesh.ops.create_icosphere(part, subdivisions=4, radius=0.72)
    planes = []
    for i in range(13):
        a = i * 2.4 + rng.uniform(-0.4, 0.4)
        up = rng.choice([-0.1, 0.05, 0.15, 0.5, 1.0, 2.2])
        planes.append((Vector((math.cos(a), math.sin(a), up)).normalized(), rng.uniform(0.36, 0.52)))
    offset = Vector((rng.uniform(0, 90), rng.uniform(0, 90), rng.uniform(0, 90)))
    phase = rng.uniform(0, 6)
    for v in part.verts:
        for n, d in planes:
            over = v.co.dot(n) - d
            if over > 0:
                v.co -= n * over
        bed = math.sin(v.co.z * 17 + v.co.x * 3 + phase)
        push = 0.035 * max(-1, min(1, bed * 2.5)) + 0.07 * noise.noise(v.co * 3.1 + offset)
        flat = Vector((v.co.x, v.co.y, 0))
        if flat.length > 0.05:
            v.co += flat.normalized() * push
        v.co.z += 0.04 * noise.noise(v.co * 4 - offset)
    top = max(v.co.z for v in part.verts)
    low = min(v.co.z for v in part.verts)
    for v in part.verts:
        v.co.z = -ROOT / tall + (v.co.z - low) / (top - low) * (1 + ROOT / tall)
    part.transform(
        Matrix.Translation((x, -out, 0))
        @ Matrix.Rotation(math.radians(lean), 4, 'Y')
        @ Matrix.Diagonal((wide, deep, tall, 1))
    )
    mesh = bpy.data.meshes.new('part')
    part.to_mesh(mesh)
    part.free()
    ob = bpy.data.objects.new('part', mesh)
    bpy.context.collection.objects.link(ob)
    thin = ob.modifiers.new('thin', 'DECIMATE')
    thin.ratio = TRIANGLES / len(mesh.polygons)
    done = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bm.from_mesh(done)
    bpy.data.objects.remove(ob)


SEEDS = {'Cliff_Ledge': 41, 'Cliff_Fallen': 43}
bpy.ops.wm.read_homefile(use_empty=True)
for name, blocks in PIECES.items():
    rng = random.Random(SEEDS[name])
    bm = bmesh.new()
    for spec in blocks:
        block(bm, rng, *spec)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.normal_update()
    for f in bm.faces:
        f.smooth = False
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    bpy.context.collection.objects.link(bpy.data.objects.new(name, mesh))
    lo = [min(v.co[i] for v in mesh.vertices) for i in range(3)]
    hi = [max(v.co[i] for v in mesh.vertices) for i in range(3)]
    print('PIECE', name, len(mesh.polygons), 'triangles', [round(b - a, 2) for a, b in zip(lo, hi)])

for k, (name, rocks) in enumerate(OUTCROPS.items()):
    rng = random.Random(70 + k)
    bm = bmesh.new()
    for spec in rocks:
        outcrop_rock(bm, rng, *spec)
    # Nobody sees what lies deep in the ground.
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if max(v.co.z for v in f.verts) < -ROOT * 0.8], context='FACES')
    bmesh.ops.triangulate(bm, faces=bm.faces)
    # Rounded where it is weathered, sharp where it broke.
    bm.normal_update()
    for f in bm.faces:
        f.smooth = True
    for e in bm.edges:
        e.smooth = not e.is_manifold or e.calc_face_angle(0) < math.radians(38)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    bpy.context.collection.objects.link(bpy.data.objects.new(name, mesh))
    size = [round(max(v.co[i] for v in mesh.vertices) - min(v.co[i] for v in mesh.vertices), 2) for i in range(3)]
    print('PIECE', name, len(mesh.polygons), 'triangles', size, 'top', round(max(v.co.z for v in mesh.vertices), 2))

bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_yup=True, export_materials='NONE', export_texcoords=False)
print('WROTE', os.path.getsize(OUT), 'bytes')
