"""Modular low-poly wooden farm fence for the center chicane (the farm zone).

Same wood as the harbor walkbridges: the dock kit's procedural plank and post
textures (dock_blender.wood_plank_image / wood_post_image) multiplied by a
per-plank vertex tint, so fences and piers read as one material family.

Every section is SEG long, starts at x = 0 and ends at x = SEG along +X, with
the ground at z = 0. Sections carry no posts: the game puts a shared Fence_Post
on every joint, so rails butt end to end on the post's face and a run of any
length reads as one fence. Rails and nail heads sit on the front face (-Y in
Blender, +Z in three.js after the glTF Y-up conversion), which the game turns
toward the road.

Pieces
    Fence_Rail_A, Fence_Rail_B   two nailed split rails, different wobble
    Fence_Rail_Broken            top rail intact, lower rail fallen off one end
    Fence_Cross                  X-braced section
    Fence_Picket                 pointed pickets on two stringers
    Fence_Post                   rail post with a slanted cut top
    Fence_Post_Picket            taller picket-run post with a pointed top

Run headless (writes fence.blend in originals/ and public/models/fence_kit.glb):
    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup \
        --python prototype/scripts/fence_blender.py
"""
import math
import os
import random
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__)) if "__file__" in globals() else "/Users/stellanjohansson/Cursor/Baja/prototype/scripts"
sys.path.insert(0, HERE)
import dock_blender as dock  # noqa: E402  (shared wood textures and material)

ROOT = os.path.abspath(os.path.join(HERE, ".."))
ORIGINALS = os.path.join(ROOT, "originals")
GLB = os.path.join(ROOT, "public", "models", "fence_kit.glb")
BLEND = os.path.join(ORIGINALS, "fence.blend")

# Must match src/fences.js.
SEG = 3.0
POST_W = 0.17
POST_TOP = 1.22
PICKET_POST_TOP = 1.34
BURY = -0.55

RAIL_W = 0.17     # rail height (board width)
RAIL_T = 0.055    # rail thickness
FRONT = -POST_W / 2  # front face of the posts
RAIL_Y = FRONT - RAIL_T / 2
TOP_RAIL = 0.92
LOW_RAIL = 0.46
NAIL = 0.026
NAIL_TINT = 0.28
UV_LEN = 2.2      # metres of plank per texture repeat


def tint_of(rng):
    tint = 0.9 + rng.random() * 0.14
    if rng.random() < 0.15:
        tint *= 0.88
    return tint


def ground_shade(z):
    # Contact darkening where the wood meets the ground.
    return 0.62 + 0.38 * max(0.0, min(1.0, (z + 0.05) / 0.5))


def plank(bm, uv, col, length, width, thick, matrix, rng, mode="plank",
          segs=4, wobble=0.018, bow=0.0, point=0.0, slant=0.0):
    """A board along local +X from 0 to length, thickness on Y, width on Z.

    mode "plank": grain runs along X on the plank texture (v across the board).
    mode "post": the post texture, grain along X, u across.
    point: length of a pointed tip at the far end (pickets, picket posts).
    slant: drop of the far end on one side (cut top of a rail post).
    """
    tint = tint_of(rng)
    phase = rng.random()
    xs = [length * i / segs for i in range(segs + 1)]
    if point > 0:
        xs = [(length - point) * i / segs for i in range(segs + 1)]
    offs = [0.0] + [rng.uniform(-wobble, wobble) for _ in range(segs - 1)] + [0.0]
    widths = [width * (1 + rng.uniform(-0.08, 0.08)) for _ in range(segs + 1)]
    rings = []
    for i, x in enumerate(xs):
        b = bow * math.sin(math.pi * i / segs)
        zc = offs[i] + b
        hw = widths[i] / 2
        ring = []
        for (yy, zz) in ((-thick / 2, -hw), (thick / 2, -hw), (thick / 2, hw), (-thick / 2, hw)):
            xx = x
            if i == segs and slant:
                xx -= slant * (zz + hw) / (2 * hw)
            ring.append(Vector((xx, yy, zz + zc)))
        rings.append(ring)

    def world(p):
        return matrix @ p

    def face(pts, uvs):
        verts = [bm.verts.new(world(p)) for p in pts]
        f = bm.faces.new(verts)
        for loop, (u, v), p in zip(f.loops, uvs, verts):
            loop[uv].uv = (u, v)
            s = tint * ground_shade(p.co.z)
            loop[col] = (s, s, s, 1.0)
        return f

    def side_uv(p, k):
        # k: which long side. Front/back carry the full board pattern.
        if mode == "post":
            return ((p.z + width / 2) / width * 0.6 + phase, p.x / UV_LEN)
        if k in (0, 2):  # front/back
            return (p.x / UV_LEN + phase, (p.z + width / 2) / width)
        return (p.x / UV_LEN + phase, 0.03 + (p.y + thick / 2) / thick * 0.06)

    # Long sides: 0 front(-Y), 1 bottom(-Z), 2 back(+Y), 3 top(+Z).
    sides = ((0, 3, 0), (1, 0, 1), (2, 1, 2), (3, 2, 3))
    for i in range(segs):
        a, b = rings[i], rings[i + 1]
        for (j0, j1, k) in sides:
            local = [a[j0], b[j0], b[j1], a[j1]] if k != 0 else [a[j0], a[j1], b[j1], b[j0]]
            if k in (1, 2):
                local = [a[j0], b[j0], b[j1], a[j1]]
            face(local, [side_uv(p, k) for p in local])
    # Fix winding: recalc later with normal_update + recalc_face_normals.
    a = rings[0]
    face([a[0], a[3], a[2], a[1]], [(0.0, 0.0), (0.0, 0.1), (0.05, 0.1), (0.05, 0.0)])
    e = rings[-1]
    if point > 0:
        tip_x = length
        tip = [Vector((tip_x, -thick / 2, offs[-1])), Vector((tip_x, thick / 2, offs[-1]))]
        # Two sloped faces and two triangles on front/back.
        face([e[0], tip[0], e[3]], [side_uv(p, 0) for p in (e[0], tip[0], e[3])])
        face([e[1], e[2], tip[1]], [side_uv(p, 2) for p in (e[1], e[2], tip[1])])
        face([e[0], e[1], tip[1], tip[0]], [side_uv(p, 1) for p in (e[0], e[1], tip[1], tip[0])])
        face([e[3], tip[0], tip[1], e[2]], [side_uv(p, 3) for p in (e[3], tip[0], tip[1], e[2])])
    else:
        face([e[0], e[1], e[2], e[3]], [(0.0, 0.0), (0.05, 0.0), (0.05, 0.1), (0.0, 0.1)])


def nail(bm, uv, col, center):
    s = NAIL / 2
    p = center
    pts = [
        Vector((p.x - s, p.y, p.z - s)), Vector((p.x + s, p.y, p.z - s)),
        Vector((p.x + s, p.y, p.z + s)), Vector((p.x - s, p.y, p.z + s)),
    ]
    top = [Vector((q.x * 0.6 + p.x * 0.4, p.y - 0.012, q.z * 0.6 + p.z * 0.4)) for q in pts]
    verts_b = [bm.verts.new(q) for q in pts]
    verts_t = [bm.verts.new(q) for q in top]
    faces = [verts_t[::-1]]
    for i in range(4):
        j = (i + 1) % 4
        faces.append([verts_b[i], verts_b[j], verts_t[j], verts_t[i]])
    for vs in faces:
        f = bm.faces.new(vs)
        for loop in f.loops:
            loop[uv].uv = (0.5, 0.5)
            loop[col] = (NAIL_TINT, NAIL_TINT, NAIL_TINT, 1.0)


def rail_matrix(x0, z0, x1, z1, y=RAIL_Y):
    """Board from (x0, z0) to (x1, z1) in the fence plane at depth y."""
    ang = math.atan2(z1 - z0, x1 - x0)
    return Matrix.Translation((x0, y, z0)) @ Matrix.Rotation(ang, 4, "Y").inverted()


def board(bm, uv, col, rng, x0, z0, x1, z1, y=RAIL_Y, nails=True, **kw):
    length = math.hypot(x1 - x0, z1 - z0)
    m = rail_matrix(x0, z0, x1, z1, y)
    plank(bm, uv, col, length, RAIL_W, RAIL_T, m, rng, **kw)
    if not nails:
        return
    front = y - RAIL_T / 2
    for t in (0.04, 0.96):
        if (t < 0.5 and x0 > 0.2) or (t > 0.5 and x1 < SEG - 0.2):
            continue
        cx = x0 + (x1 - x0) * t
        cz = z0 + (z1 - z0) * t
        for dz in (-0.04, 0.04):
            nail(bm, uv, col, Vector((cx + rng.uniform(-0.01, 0.01), front, cz + dz)))


def new_bm():
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    col = bm.loops.layers.color.new("Col")
    return bm, uv, col


def finish(name, bm, mat):
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    if me.color_attributes:
        me.color_attributes.active_color = me.color_attributes[0]
    for poly in me.polygons:
        poly.use_smooth = False
    me.materials.append(mat)
    obj = bpy.data.objects.new(name, me)
    obj["fence_asset"] = name
    return obj


# Rails run post-center to post-center so neighbours butt on the shared post.
E0, E1 = 0.012, SEG - 0.012


def rail_a(rng):
    bm, uv, col = new_bm()
    board(bm, uv, col, rng, E0, TOP_RAIL, E1, TOP_RAIL + 0.02, bow=0.012)
    board(bm, uv, col, rng, E0, LOW_RAIL + 0.01, E1, LOW_RAIL - 0.01, bow=-0.01)
    return bm


def rail_b(rng):
    bm, uv, col = new_bm()
    board(bm, uv, col, rng, E0, TOP_RAIL - 0.02, E1, TOP_RAIL + 0.01, wobble=0.025)
    board(bm, uv, col, rng, E0, LOW_RAIL, E1, LOW_RAIL + 0.035, wobble=0.025, bow=0.015)
    return bm


def rail_broken(rng):
    bm, uv, col = new_bm()
    board(bm, uv, col, rng, E0, TOP_RAIL + 0.01, E1, TOP_RAIL - 0.01, bow=0.01)
    # Lower rail still nailed at the start, far end dropped to the ground.
    board(bm, uv, col, rng, E0, LOW_RAIL, SEG * 0.86, 0.06)
    # A loose bit of board in the grass, out from the fence.
    m = Matrix.Translation((SEG * 0.3, RAIL_Y - 0.25, 0.012)) @ Matrix.Rotation(math.radians(8), 4, "Z") @ Matrix.Rotation(math.pi / 2, 4, "X")
    plank(bm, uv, col, 0.9, RAIL_W * 0.9, RAIL_T, m, rng)
    return bm


def cross(rng):
    bm, uv, col = new_bm()
    lo, hi = 0.22, 1.08
    board(bm, uv, col, rng, E0, lo, E1, hi, wobble=0.012)
    board(bm, uv, col, rng, E0, hi, E1, lo, y=RAIL_Y - RAIL_T, wobble=0.012)
    return bm


PICKET_W = 0.12
PICKET_T = 0.035
PICKET_TOP = 1.12
PICKET_N = 12


def picket(rng):
    bm, uv, col = new_bm()
    # Stringers on the back sit against the post face; pickets nail onto them.
    y_str = FRONT - RAIL_T / 2
    for z in (0.3, 0.86):
        board(bm, uv, col, rng, E0, z, E1, z + rng.uniform(-0.01, 0.01), y=y_str, nails=False, wobble=0.008, segs=3)
    y_p = FRONT - RAIL_T - PICKET_T / 2
    pitch = SEG / PICKET_N
    for i in range(PICKET_N):
        x = pitch * (i + 0.5) + rng.uniform(-0.012, 0.012)
        top = PICKET_TOP + rng.uniform(-0.05, 0.04)
        lean = rng.uniform(-0.02, 0.02)
        # Board stands on local +X = world +Z.
        m = Matrix.Translation((x, y_p, 0.04)) @ Matrix.Rotation(-math.pi / 2 + lean, 4, "Y")
        plank(bm, uv, col, top - 0.04, PICKET_W, PICKET_T, m, rng, segs=2, wobble=0.0, point=0.11)
        for z in (0.3, 0.86):
            nail(bm, uv, col, Vector((x, y_p - PICKET_T / 2, z)))
    return bm


def post(rng, top, point=0.0, slant=0.0):
    bm, uv, col = new_bm()
    m = Matrix.Translation((0, 0, BURY)) @ Matrix.Rotation(-math.pi / 2, 4, "Y")
    plank(bm, uv, col, top - BURY, POST_W, POST_W, m, rng, mode="post", segs=2,
          wobble=0.0, point=point, slant=slant)
    return bm


def main():
    dock.cleanup()
    for col_name in ("FenceKit", "FencePreview"):
        c = bpy.data.collections.get(col_name)
        if c:
            for o in list(c.objects):
                bpy.data.objects.remove(o, do_unlink=True)
            bpy.data.collections.remove(c)
    scene = bpy.context.scene
    for o in list(scene.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    kit = bpy.data.collections.new("FenceKit")
    preview = bpy.data.collections.new("FencePreview")
    scene.collection.children.link(kit)
    scene.collection.children.link(preview)

    plank_mat = dock.wood_material("FenceWood", dock.wood_plank_image())
    post_mat = dock.wood_material("FencePostWood", dock.wood_post_image())

    rng = random.Random(7)
    builders = [
        ("Fence_Rail_A", rail_a, plank_mat),
        ("Fence_Rail_B", rail_b, plank_mat),
        ("Fence_Rail_Broken", rail_broken, plank_mat),
        ("Fence_Cross", cross, plank_mat),
        ("Fence_Picket", picket, plank_mat),
        ("Fence_Post", lambda r: post(r, POST_TOP, slant=0.07), post_mat),
        ("Fence_Post_Picket", lambda r: post(r, PICKET_POST_TOP, point=0.1), post_mat),
    ]
    pieces = []
    for name, fn, mat in builders:
        obj = finish(name, fn(rng), mat)
        kit.objects.link(obj)
        pieces.append(obj)
        tris = sum(len(p.vertices) - 2 for p in obj.data.polygons)
        print(f"FENCE {name}: {tris} tris")

    bpy.ops.object.select_all(action="DESELECT")
    for obj in pieces:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = pieces[0]
    os.makedirs(os.path.dirname(GLB), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=GLB,
        use_selection=True,
        export_format="GLB",
        export_apply=True,
        export_yup=True,
        export_texcoords=True,
        export_normals=True,
        export_image_format="JPEG",
    )
    print(f"FENCE glb {os.path.getsize(GLB) / 1e6:.3f} MB -> {GLB}")

    # Preview: one assembled run of every section plus posts, for the blend and a render.
    by = {o.name: o for o in pieces}
    order = ["Fence_Rail_A", "Fence_Rail_B", "Fence_Rail_Broken", "Fence_Rail_A", "Fence_Cross", "Fence_Rail_B"]
    for i, name in enumerate(order):
        inst = bpy.data.objects.new(f"Prev_{i}_{name}", by[name].data)
        inst.location = (i * SEG, 0, 0)
        preview.objects.link(inst)
    for i in range(len(order) + 1):
        inst = bpy.data.objects.new(f"PrevPost_{i}", by["Fence_Post"].data)
        inst.location = (i * SEG, 0, 0)
        inst.rotation_euler = (0, 0, rng.uniform(-0.08, 0.08))
        preview.objects.link(inst)
    for i in range(3):
        inst = bpy.data.objects.new(f"PrevPicket_{i}", by["Fence_Picket"].data)
        inst.location = (i * SEG, 3.2, 0)
        preview.objects.link(inst)
    for i in range(4):
        inst = bpy.data.objects.new(f"PrevPicketPost_{i}", by["Fence_Post_Picket"].data)
        inst.location = (i * SEG, 3.2, 0)
        preview.objects.link(inst)
    # Kit pieces in a row behind.
    for i, obj in enumerate(pieces):
        obj.location = (i * 3.6 - 2, 8.0, 0)

    me = bpy.data.meshes.new("FenceGround")
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=30)
    bm.to_mesh(me)
    bm.free()
    gmat, _ = dock.principled("FenceGroundMat", dock.srgb(0.62, 0.55, 0.38), 0.95)
    me.materials.append(gmat)
    ground = bpy.data.objects.new("FenceGround", me)
    ground.location = (8, 4, 0)
    preview.objects.link(ground)

    world = bpy.data.worlds.new("FenceWorld")
    scene.world = world
    world.use_nodes = True
    bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs[0].default_value = (0.42, 0.44, 0.48, 1)
    bg.inputs[1].default_value = 0.9
    sun_data = bpy.data.lights.new("FenceSun", "SUN")
    sun_data.energy = 3.4
    sun_data.color = (1, 0.95, 0.88)
    sun = bpy.data.objects.new("FenceSun", sun_data)
    sun.rotation_euler = (math.radians(50), 0, math.radians(-35))
    preview.objects.link(sun)
    cam_data = bpy.data.cameras.new("FenceCam")
    cam_data.lens = 35
    cam = bpy.data.objects.new("FenceCam", cam_data)
    cam.location = (6.5, -9.5, 3.6)
    cam.rotation_euler = (Vector((8.5, 3.0, 0.6)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    preview.objects.link(cam)
    scene.camera = cam
    for eng in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE"):
        try:
            scene.render.engine = eng
            break
        except TypeError:
            pass
    scene.view_settings.view_transform = "AgX"
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 900
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)
    print("FENCE blend", BLEND)
    render = os.environ.get("FENCE_RENDER")
    if render:
        scene.render.filepath = render
        bpy.ops.render.render(write_still=True)
        print("FENCE render", render)


if __name__ == "__main__":
    main()
