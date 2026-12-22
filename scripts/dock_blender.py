"""Modular stylized wooden dock for bays and residential shores.

Pieces snap on a 4 m run. The walking surface is z = 0, the module starts at the
origin and leaves along +Y. Pilings are a separate piece so joints share one post:
each post stands 0.9 m above the deck (about waist height on our 1.72 m NPCs) and
continues to z = -16 so a deep bay does not show the end of the leg.

Clear walk between posts is about 2.4 m, wide enough for two people to pass.
Deck freeboard in the preview is 1.05 m above the water.

Run headless (writes dock.blend and public/models/dock_kit.glb):
    Blender -b --factory-startup --python prototype/scripts/dock_blender.py

The open Blender file is left alone when DOCK_KEEP_SCENE is set; the kit is
built into collections DockKit and DockPreview.
"""
import math
import os

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__)) if "__file__" in globals() else "/Users/stellanjohansson/Cursor/Baja/prototype/scripts"
ROOT = os.path.abspath(os.path.join(HERE, ".."))
ORIGINALS = os.path.join(ROOT, "originals")
CHAR = os.path.join(ORIGINALS, "models", "lowpoly_toon_characters_free_demo_animations.glb")
GLB = os.environ.get("DOCK_GLB", os.path.join(ROOT, "public", "models", "dock_kit.glb"))
BLEND = os.environ.get("DOCK_BLEND", os.path.join(ORIGINALS, "dock.blend"))

LENGTH = 4.0
PLANK_H = 1.12
POST = 1.36
POST_R = 0.165
POST_TOP = 0.90
POST_BOT = -16.0
THICK = 0.12
RISE = 0.90
WATER_Z = -1.05
BEND_ANG = math.pi / 6
BEND_R = LENGTH / BEND_ANG
CORNER_ANG = math.pi / 2
CORNER_R = LENGTH / CORNER_ANG
BERTH_H = 2.02
FLARE = 1.15
BRANCH = 4.0

NPC_SCALE = 1.08


def srgb(r, g, b):
    def c(u):
        return u / 12.92 if u <= 0.04045 else ((u + 0.055) / 1.055) ** 2.4
    return (c(r), c(g), c(b))


def wood_tone(rgb):
    """Final grade on both wood textures: 10% less saturated, 10% lighter."""
    luma = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]
    return tuple(min(1.0, (luma + (c - luma) * 0.9) * 1.1) for c in rgb)


def cleanup():
    for obj in list(bpy.data.objects):
        if obj.name == "Icosphere" or obj.name.startswith("Sketchfab_model"):
            data = obj.data
            bpy.data.objects.remove(obj, do_unlink=True)
            if data and getattr(data, "users", 1) == 0 and isinstance(data, bpy.types.Mesh):
                bpy.data.meshes.remove(data)
    # glTF import leaves its own collection; drop it on rebuild.
    for col_name in ("DockKit", "DockPreview", "Collection", "glTF_not_exported"):
        col = bpy.data.collections.get(col_name)
        if not col:
            continue
        for obj in list(col.objects):
            data = obj.data
            bpy.data.objects.remove(obj, do_unlink=True)
            if data and getattr(data, "users", 1) == 0:
                if isinstance(data, bpy.types.Mesh):
                    bpy.data.meshes.remove(data)
                elif isinstance(data, bpy.types.Armature):
                    bpy.data.armatures.remove(data)
                elif isinstance(data, bpy.types.Light):
                    bpy.data.lights.remove(data)
                elif isinstance(data, bpy.types.Camera):
                    bpy.data.cameras.remove(data)
        bpy.data.collections.remove(col)
    for mat in list(bpy.data.materials):
        if mat.name.startswith("Dock") and mat.users == 0:
            bpy.data.materials.remove(mat)
    for img in list(bpy.data.images):
        if img.name.startswith("Dock") and img.users == 0:
            bpy.data.images.remove(img)


def wood_plank_image():
    w, h = 512, 256
    img = bpy.data.images.new("DockPlankTex", w, h, alpha=False)
    img.colorspace_settings.name = "sRGB"
    px = [0.0] * (w * h * 4)
    light = (0.84, 0.66, 0.49)
    dark = (0.46, 0.32, 0.22)
    for y in range(h):
        v = y / (h - 1)
        rim = min(v, 1.0 - v) / 0.07
        rim = max(0.0, min(1.0, rim))
        for x in range(w):
            u = x / (w - 1)
            grain = math.sin((v * 11.0 + math.sin(u * math.tau * 3.0) * 0.55) * math.tau)
            fine = math.sin((v * 23.0 + u * 2.0) * math.tau)
            line = max(0.0, (grain - 0.72) / 0.28)
            fine_line = max(0.0, (fine - 0.88) / 0.12) * 0.45
            swirl = 0.0
            for cx, cy, turns in ((0.30, 0.50, 2.2), (0.68, 0.48, 2.6)):
                dx = u - cx
                dy = (v - cy) * 1.15
                ang = math.atan2(dy, dx)
                rad = math.hypot(dx, dy)
                spiral_r = 0.04 + (ang + math.pi) / math.tau * 0.20
                dist = abs(rad - spiral_r)
                swirl = max(swirl, math.exp(-dist * dist * 2800.0) * max(0.0, 1.0 - rad * 3.2))
            t = min(1.0, line * 0.72 + fine_line + swirl * 0.9)
            if rim < 1.0:
                t = min(1.0, t + (1.0 - rim) * 0.28)
            col = (
                light[0] + (dark[0] - light[0]) * t,
                light[1] + (dark[1] - light[1]) * t,
                light[2] + (dark[2] - light[2]) * t,
            )
            i = (y * w + x) * 4
            lin = wood_tone(srgb(*col))
            px[i] = lin[0]
            px[i + 1] = lin[1]
            px[i + 2] = lin[2]
            px[i + 3] = 1.0
    img.pixels.foreach_set(px)
    img.pack()
    return img


def wood_post_image():
    w, h = 128, 512
    img = bpy.data.images.new("DockPostTex", w, h, alpha=False)
    img.colorspace_settings.name = "sRGB"
    px = [0.0] * (w * h * 4)
    light = (0.70, 0.50, 0.37)
    dark = (0.38, 0.25, 0.18)
    for y in range(h):
        v = y / (h - 1)
        for x in range(w):
            u = x / (w - 1)
            stripe = math.sin((u * 8.0 + math.sin(v * math.tau * 2.0) * 0.03) * math.tau)
            fine = math.sin((u * 17.0 + v) * math.tau)
            t = max(0.0, (stripe - 0.55) / 0.45) * 0.55 + max(0.0, (fine - 0.9) / 0.1) * 0.2
            col = (
                light[0] + (dark[0] - light[0]) * t,
                light[1] + (dark[1] - light[1]) * t,
                light[2] + (dark[2] - light[2]) * t,
            )
            i = (y * w + x) * 4
            lin = wood_tone(srgb(*col))
            px[i] = lin[0]
            px[i + 1] = lin[1]
            px[i + 2] = lin[2]
            px[i + 3] = 1.0
    img.pixels.foreach_set(px)
    img.pack()
    return img


def principled(name, color, rough=0.78):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (*color, 1)
    bsdf.inputs["Roughness"].default_value = rough
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.28
    elif "Specular" in bsdf.inputs:
        bsdf.inputs["Specular"].default_value = 0.28
    return mat, bsdf


def wood_material(name, image):
    mat, bsdf = principled(name, (1, 1, 1), 0.8)
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = image
    tex.extension = "REPEAT"
    tex.interpolation = "Linear"
    vc = nodes.new("ShaderNodeVertexColor")
    vc.layer_name = "Col"
    mix = nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.blend_type = "MULTIPLY"
    mix.inputs["Factor"].default_value = 1.0
    links.new(tex.outputs["Color"], mix.inputs["A"])
    links.new(vc.outputs["Color"], mix.inputs["B"])
    links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
    return mat


def tag(obj, kind):
    obj["dock_asset"] = kind
    return obj


def finish_mesh(name, bm, materials, smooth):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    if me.color_attributes:
        me.color_attributes.active = me.color_attributes[0]
    for poly in me.polygons:
        poly.use_smooth = smooth
    obj = bpy.data.objects.new(name, me)
    for mat in materials:
        me.materials.append(mat)
    tag(obj, name)
    return obj


def layers(bm):
    uv = bm.loops.layers.uv.new("UVMap")
    col = bm.loops.layers.color.new("Col")
    return uv, col


def unit_tint(cx, cy):
    k = round(cx * 4.0) * 13 + round(cy * 4.0) * 7
    s = math.sin(k * 12.9898) * 43758.5453
    return s - math.floor(s)


def paint(bm, uv, col):
    bm.normal_update()
    for face in bm.faces:
        cen = face.calc_center_median()
        tint = 0.94 + unit_tint(cen.x, cen.y) * 0.12
        if unit_tint(cen.x + 3.0, cen.y) < 0.12:
            tint *= 0.88
        nz = face.normal.z
        xs = [loop.vert.co.x for loop in face.loops]
        ys = [loop.vert.co.y for loop in face.loops]
        minx, maxx = min(xs), max(xs)
        miny, maxy = min(ys), max(ys)
        sx = max(maxx - minx, 1e-4)
        sy = max(maxy - miny, 1e-4)
        phase = unit_tint(cen.y, cen.x) * 0.8
        along_x = sx >= sy
        for loop in face.loops:
            co = loop.vert.co
            if along_x:
                u = (co.x - minx) / sx
                v = (co.y - miny) / sy
            else:
                u = (co.y - miny) / sy
                v = (co.x - minx) / sx
            shade = tint
            if nz > 0.6:
                loop[uv].uv = (u * 0.92 + phase, v)
            elif nz < -0.6:
                shade *= 0.7
                loop[uv].uv = (u * 0.4, v * 0.4)
            else:
                shade *= 0.9
                loop[uv].uv = (u * 0.5 + phase, 0.04)
            if cen.z < -0.16:
                shade *= 0.9
            loop[col] = (shade, shade, shade, 1.0)


def bevel(bm):
    try:
        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=0.007,
            offset_type="OFFSET",
            segments=1,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )
    except TypeError as err:
        print("bevel skipped", err)


def add_box(bm, center, size, rot=None):
    rot_m = rot.to_matrix().to_4x4() if rot else Matrix.Identity(4)
    mat = Matrix.Translation(center) @ rot_m @ Matrix.Diagonal(Vector((size[0], size[1], size[2], 1)))
    bmesh.ops.create_cube(bm, size=1, matrix=mat)


def add_cyl(bm, radius, depth, matrix, sides=10):
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        segments=sides,
        radius1=radius,
        radius2=radius,
        depth=depth,
        matrix=matrix,
    )


def add_torus(bm, major_r, minor_r, z, major_seg=12, minor_seg=5):
    rings = []
    for i in range(major_seg):
        ang = math.tau * i / major_seg
        cx, cy = math.cos(ang) * major_r, math.sin(ang) * major_r
        rx, ry = math.cos(ang), math.sin(ang)
        ring = []
        for j in range(minor_seg):
            bang = math.tau * j / minor_seg
            offset = minor_r * math.cos(bang)
            oz = minor_r * math.sin(bang)
            ring.append(bm.verts.new((cx + rx * offset, cy + ry * offset, z + oz)))
        rings.append(ring)
    faces = []
    for i in range(major_seg):
        for j in range(minor_seg):
            v00 = rings[i][j]
            v10 = rings[(i + 1) % major_seg][j]
            v11 = rings[(i + 1) % major_seg][(j + 1) % minor_seg]
            v01 = rings[i][(j + 1) % minor_seg]
            try:
                faces.append(bm.faces.new((v00, v10, v11, v01)))
            except ValueError:
                pass
    return faces


def trap(bm, top, bot):
    verts = [bm.verts.new(p) for p in list(top) + list(bot)]
    faces = (
        (0, 1, 2, 3),
        (7, 6, 5, 4),
        (0, 4, 5, 1),
        (1, 5, 6, 2),
        (2, 6, 7, 3),
        (3, 7, 4, 0),
    )
    for idx in faces:
        try:
            bm.faces.new([verts[i] for i in idx])
        except ValueError:
            pass


def plank_straight(bm, y0, y1, half, z_top=0.0):
    z0 = z_top - THICK
    x0, x1 = -half, half
    top = [Vector((x0, y0, z_top)), Vector((x1, y0, z_top)), Vector((x1, y1, z_top)), Vector((x0, y1, z_top))]
    bot = [Vector((x0, y0, z0)), Vector((x1, y0, z0)), Vector((x1, y1, z0)), Vector((x0, y1, z0))]
    trap(bm, top, bot)


def fill_straight_planks(bm, y0, y1, half_fn, z_at):
    span = y1 - y0
    n = max(3, round(span / 0.36))
    pitch = span / n
    gap = 0.03
    for i in range(n):
        a = y0 + pitch * i + gap * 0.5
        b = y0 + pitch * (i + 1) - gap * 0.5
        mid = (a + b) * 0.5
        plank_straight(bm, a, b, half_fn(mid), z_at(mid))


def spans_with_hole(y0, y1, hole):
    if not hole or hole[1] <= y0 or hole[0] >= y1:
        return [(y0, y1)]
    cuts = []
    if hole[0] > y0:
        cuts.append((y0, hole[0]))
    if hole[1] < y1:
        cuts.append((hole[1], y1))
    return cuts


def side_beams(bm, y0, y1, x, z0, z1, hole=None):
    for a, b in spans_with_hole(y0, y1, hole):
        if b - a < 0.08:
            continue
        add_box(bm, (x, (a + b) * 0.5, (z0 + z1) * 0.5), (0.12, b - a, z1 - z0))


def joists(bm, y0, y1, half, z0=-0.40, z1=-0.26):
    span = y1 - y0
    count = 3 if span > 2.2 else 2
    for i in range(count):
        y = y0 + span * (i + 1) / (count + 1)
        add_box(bm, (0, y, (z0 + z1) * 0.5), (half * 2 - 0.2, 0.11, z1 - z0))


def fascia(bm, y0, y1, x_out, half, hole=None, hole_side=1):
    for sign in (-1, 1):
        hole_here = hole if sign == hole_side else None
        for a, b in spans_with_hole(y0, y1, hole_here):
            if b - a < 0.05:
                continue
            x_in = sign * half
            x_o = sign * x_out
            top = [
                Vector((x_in, a, -0.012)),
                Vector((x_o, a, -0.012)),
                Vector((x_o, b, -0.012)),
                Vector((x_in, b, -0.012)),
            ]
            bot = [
                Vector((x_in, a, -0.15)),
                Vector((x_o, a, -0.15)),
                Vector((x_o, b, -0.15)),
                Vector((x_in, b, -0.15)),
            ]
            if sign < 0:
                top = [top[1], top[0], top[3], top[2]]
                bot = [bot[1], bot[0], bot[3], bot[2]]
            trap(bm, top, bot)


def straight_body(bm, length, half, hole=None, hole_side=1):
    fill_straight_planks(bm, 0.0, length, lambda y: half, lambda y: 0.0)
    fascia(bm, 0.04, length - 0.04, half + 0.10, half, hole=hole, hole_side=hole_side)
    for sign in (-1, 1):
        side_beams(bm, 0.1, length - 0.1, sign * (half - 0.02), -0.30, -0.12, hole=hole if sign == hole_side else None)
        side_beams(bm, POST_R + 0.04, length - POST_R - 0.04, sign * (POST - 0.04), -0.50, -0.32)
    joists(bm, 0.0, length, half)
    # Cross timbers just inboard of each joint so neighbouring modules do not double them.
    for y in (0.28, length - 0.28):
        add_box(bm, (0, y, -0.36), ((POST - POST_R) * 2 - 0.08, 0.12, 0.12))


def curve_points(radius, phi, center):
    return center + Vector((radius * math.cos(phi), radius * math.sin(phi), 0))


def build_curve_mesh(bm, radius, angle, sign):
    center = Vector((sign * radius, 0.0, 0.0))
    if sign > 0:
        phi0, phi1 = math.pi, math.pi - angle
    else:
        phi0, phi1 = 0.0, angle
    arc = radius * angle
    n = max(4, round(arc / 0.36))
    gap_ang = 0.03 / radius
    pitch = angle / n
    for i in range(n):
        a0 = phi0 + (phi1 - phi0) * (i / n) + gap_ang * (1 if phi1 > phi0 else -1) * 0.5
        a1 = phi0 + (phi1 - phi0) * ((i + 1) / n) - gap_ang * (1 if phi1 > phi0 else -1) * 0.5
        if sign > 0:
            a0, a1 = max(a0, a1), min(a0, a1)
        outer0 = curve_points(radius + PLANK_H, a0, center)
        outer1 = curve_points(radius + PLANK_H, a1, center)
        inner1 = curve_points(radius - PLANK_H, a1, center)
        inner0 = curve_points(radius - PLANK_H, a0, center)
        if sign > 0:
            ring = [inner0, outer0, outer1, inner1]
        else:
            ring = [outer0, inner0, inner1, outer1]
        top = [Vector((p.x, p.y, 0)) for p in ring]
        bot = [Vector((p.x, p.y, -THICK)) for p in ring]
        trap(bm, top, bot)

    def arc_box(rad, z0, z1, thick_rad, inset):
        steps = max(2, int(angle / math.radians(8)))
        a_start = phi0 + inset * (1 if phi1 > phi0 else -1)
        a_end = phi1 - inset * (1 if phi1 > phi0 else -1)
        for s in range(steps):
            u0 = a_start + (a_end - a_start) * s / steps
            u1 = a_start + (a_end - a_start) * (s + 1) / steps
            p00 = curve_points(rad - thick_rad, u0, center)
            p10 = curve_points(rad + thick_rad, u0, center)
            p11 = curve_points(rad + thick_rad, u1, center)
            p01 = curve_points(rad - thick_rad, u1, center)
            if sign > 0:
                ring = [p00, p10, p11, p01]
            else:
                ring = [p10, p00, p01, p11]
            top = [Vector((p.x, p.y, z1)) for p in ring]
            bot = [Vector((p.x, p.y, z0)) for p in ring]
            trap(bm, top, bot)

    inset = (POST_R + 0.05) / radius
    for delta in (-(PLANK_H - 0.05), PLANK_H - 0.05):
        arc_box(radius + delta, -0.30, -0.12, 0.06, inset * 0.3)
    for delta in (-(POST - 0.04), POST - 0.04):
        arc_box(radius + delta, -0.50, -0.32, 0.055, inset)
    # A couple of radial joists.
    for t in (0.28, 0.62):
        phi = phi0 + (phi1 - phi0) * t
        inner = curve_points(radius - PLANK_H + 0.12, phi, center)
        outer = curve_points(radius + PLANK_H - 0.12, phi, center)
        tangent = (outer - inner)
        if tangent.length < 1e-4:
            continue
        across = Vector((-tangent.y, tangent.x, 0)).normalized()
        mid = (inner + outer) * 0.5
        half_w = 0.055
        z0, z1 = -0.40, -0.26
        c0 = mid + across * half_w
        c1 = mid - across * half_w
        top = [
            Vector((c0.x, c0.y, z1)),
            Vector((c1.x, c1.y, z1)),
            Vector((outer.x, outer.y, z1)) if False else Vector(((c1 + (outer - inner) * 0.5).x, (c1 + (outer - inner) * 0.5).y, z1)),
        ]
        # Build a short radial box from inner to outer with a fixed thickness along the tangent.
        a = inner
        b = outer
        side = across * half_w
        top = [
            Vector((a.x + side.x, a.y + side.y, z1)),
            Vector((a.x - side.x, a.y - side.y, z1)),
            Vector((b.x - side.x, b.y - side.y, z1)),
            Vector((b.x + side.x, b.y + side.y, z1)),
        ]
        bot = [Vector((p.x, p.y, z0)) for p in top]
        trap(bm, top, bot)


def curve_meta(radius, angle, sign):
    center = Vector((sign * radius, 0.0, 0.0))
    phi1 = (math.pi - angle) if sign > 0 else angle
    exit_p = curve_points(radius, phi1, center)
    posts = []
    phi0 = math.pi if sign > 0 else 0.0
    for phi in (phi0, phi1):
        for rad in (radius - POST, radius + POST):
            p = curve_points(rad, phi, center)
            posts.append((p.x, p.y))
    yaw = -angle if sign > 0 else angle
    return posts, (exit_p.x, exit_p.y), yaw


def cleat(bm, x, y):
    add_box(bm, (x, y, 0.035), (0.10, 0.22, 0.07))
    add_box(bm, (x, y, 0.09), (0.22, 0.07, 0.05))
    add_box(bm, (x - 0.09, y, 0.12), (0.06, 0.07, 0.06))
    add_box(bm, (x + 0.09, y, 0.12), (0.06, 0.07, 0.06))


def ramp_mesh(bm):
    theta = math.atan2(RISE, LENGTH)
    slope_len = math.hypot(LENGTH, RISE)
    n = 11
    pitch = slope_len / n
    gap = 0.028
    # Downhill direction and the deck normal (leans toward the downhill side).
    down = Vector((0, math.cos(theta), -math.sin(theta)))
    up = Vector((0, math.sin(theta), math.cos(theta)))
    right = Vector((1, 0, 0))
    for i in range(n):
        s0 = pitch * i + gap * 0.5
        s1 = pitch * (i + 1) - gap * 0.5
        for s, zsign in ((s0, 0),):
            pass
        c0 = Vector((0, 0, RISE)) + down * s0
        c1 = Vector((0, 0, RISE)) + down * s1
        mid = (c0 + c1) * 0.5 - up * (THICK * 0.5)
        half_l = (s1 - s0) * 0.5
        rot = Matrix.Rotation(-theta, 4, "X")
        corners_local = [
            Vector((-PLANK_H, -half_l, THICK * 0.5)),
            Vector((PLANK_H, -half_l, THICK * 0.5)),
            Vector((PLANK_H, half_l, THICK * 0.5)),
            Vector((-PLANK_H, half_l, THICK * 0.5)),
        ]
        xform = Matrix.Translation(mid + up * (THICK * 0.5)) @ rot
        # mid is already the box center; rebuild corners from the surface line.
        surface_mid = (c0 + c1) * 0.5
        xform = Matrix.Translation(surface_mid) @ rot @ Matrix.Translation(Vector((0, 0, -THICK * 0.5)))
        top, bot = [], []
        for sx in (-PLANK_H, PLANK_H):
            pass
        pts_top = []
        pts_bot = []
        for sx, sy in ((-PLANK_H, -half_l), (PLANK_H, -half_l), (PLANK_H, half_l), (-PLANK_H, half_l)):
            pts_top.append(xform @ Vector((sx, sy, THICK)))
            pts_bot.append(xform @ Vector((sx, sy, 0)))
        trap(bm, pts_top, pts_bot)
    # Stringers along the slope, inboard of the plank edge.
    for sign in (-1, 1):
        s0, s1 = 0.12, slope_len - 0.12
        a = Vector((0, 0, RISE)) + down * s0 + right * sign * (PLANK_H - 0.06) - up * 0.20
        b = Vector((0, 0, RISE)) + down * s1 + right * sign * (PLANK_H - 0.06) - up * 0.20
        beam(bm, a, b, 0.11, 0.16, up)
    # Short shore posts. The water end uses the shared long Dock_Post.
    for sign in (-1, 1):
        x = sign * POST
        z_foot = RISE - 2.6
        z_head = RISE + POST_TOP
        add_cyl(
            bm,
            POST_R,
            z_head - z_foot,
            Matrix.Translation((x, 0.0, (z_head + z_foot) * 0.5)),
            sides=10,
        )


def beam(bm, a, b, width, depth, up):
    axis = b - a
    length = axis.length
    if length < 1e-4:
        return
    direction = axis / length
    side = direction.cross(up)
    if side.length < 1e-4:
        side = direction.cross(Vector((1, 0, 0)))
    side.normalize()
    up_n = side.cross(direction).normalized()
    hw, hd = width * 0.5, depth * 0.5
    mid = (a + b) * 0.5
    ring = []
    for su, sv in ((-hw, hd), (hw, hd), (hw, -hd), (-hw, -hd)):
        ring.append(mid - direction * (length * 0.5) + side * su + up_n * sv)
    far = []
    for su, sv in ((-hw, hd), (hw, hd), (hw, -hd), (-hw, -hd)):
        far.append(mid + direction * (length * 0.5) + side * su + up_n * sv)
    trap(bm, ring, far)


def berth_half(y):
    if y <= 0:
        return PLANK_H
    if y >= FLARE:
        return BERTH_H
    t = y / FLARE
    t = t * t * (3 - 2 * t)
    return PLANK_H + (BERTH_H - PLANK_H) * t


def berth_mesh(bm):
    span = LENGTH
    n = 11
    pitch = span / n
    gap = 0.03
    for i in range(n):
        a = pitch * i + gap * 0.5
        b = pitch * (i + 1) - gap * 0.5
        mid = (a + b) * 0.5
        ha, hb = berth_half(a), berth_half(b)
        top = [
            Vector((-ha, a, 0)),
            Vector((ha, a, 0)),
            Vector((hb, b, 0)),
            Vector((-hb, b, 0)),
        ]
        bot = [Vector((p.x, p.y, -THICK)) for p in top]
        trap(bm, top, bot)
    # Fascia follows the flared edge as short quads.
    for i in range(n):
        a = pitch * i
        b = pitch * (i + 1)
        ha, hb = berth_half(a) , berth_half(b)
        for sign in (-1, 1):
            top = [
                Vector((sign * ha, a, -0.012)),
                Vector((sign * (ha + 0.10), a, -0.012)),
                Vector((sign * (hb + 0.10), b, -0.012)),
                Vector((sign * hb, b, -0.012)),
            ]
            bot = [Vector((p.x, p.y, -0.16)) for p in top]
            if sign < 0:
                top = [top[1], top[0], top[3], top[2]]
                bot = [bot[1], bot[0], bot[3], bot[2]]
            trap(bm, top, bot)
    joists(bm, 0.2, LENGTH, BERTH_H * 0.85)
    for y in (0.34, LENGTH * 0.55, LENGTH - 0.34):
        half = berth_half(y) - 0.15
        add_box(bm, (0, y, -0.34), (half * 2, 0.12, 0.12))
    # Rub rail on the starboard side, where a boat lies alongside the wide end.
    rail_y0, rail_y1 = FLARE + 0.15, LENGTH - 0.25
    rail_x = BERTH_H + 0.16
    add_cyl(
        bm,
        0.09,
        rail_y1 - rail_y0,
        Matrix.Translation((rail_x, (rail_y0 + rail_y1) * 0.5, -0.22)) @ Matrix.Rotation(math.pi / 2, 4, "X"),
        sides=8,
    )
    for y in (rail_y0 + 0.15, (rail_y0 + rail_y1) * 0.5, rail_y1 - 0.15):
        add_box(bm, (rail_x - 0.08, y, -0.16), (0.16, 0.08, 0.16))
    cleat(bm, BERTH_H - 0.28, LENGTH * 0.62)
    cleat(bm, -0.15, LENGTH - 0.42)
    cleat(bm, BERTH_H - 0.28, FLARE + 0.45)


def make_deck(name, builder, materials):
    bm = bmesh.new()
    uv, col = layers(bm)
    builder(bm)
    bevel(bm)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    paint(bm, uv, col)
    return finish_mesh(name, bm, [materials], smooth=False)


def make_post(materials):
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    col = bm.loops.layers.color.new("Col")
    depth = POST_TOP - POST_BOT
    mid = (POST_TOP + POST_BOT) * 0.5
    before = set(bm.faces)
    # radius1 is the -Z cap. Slightly wider underwater so the leg feels planted.
    leg = bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        segments=10,
        radius1=POST_R * 1.12,
        radius2=POST_R * 0.94,
        depth=depth,
        matrix=Matrix.Translation((0, 0, mid)),
    )
    # The bottom cap sits 16 m under water and is never seen.
    floor = [f for f in {f for v in leg["verts"] for f in v.link_faces}
             if len(f.verts) > 4 and all(v.co.z < POST_BOT + 0.01 for v in f.verts)]
    bmesh.ops.delete(bm, geom=floor, context="FACES_ONLY")
    cap_z = POST_TOP - 0.02
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        segments=10,
        radius1=POST_R * 1.02,
        radius2=POST_R * 1.02,
        depth=0.045,
        matrix=Matrix.Translation((0, 0, cap_z)),
    )
    wood_faces = [f for f in bm.faces if f not in before]
    rope_faces = []
    for z in (0.04, 0.115, 0.19):
        # 8 x 4 is plenty for a 4 cm rope; the 12 x 5 default made the rings most of the post.
        rope_faces.extend(add_torus(bm, POST_R * 1.02, 0.04, z, major_seg=8, minor_seg=4))
    for face in wood_faces:
        face.material_index = 0
        face.smooth = True
        for loop in face.loops:
            co = loop.vert.co
            ang = math.atan2(co.y, co.x)
            loop[uv].uv = (ang / math.tau + 0.5, (co.z - POST_BOT) / depth)
            loop[col] = (0.95, 0.95, 0.95, 1)
    for face in rope_faces:
        face.material_index = 1
        face.smooth = True
        for loop in face.loops:
            loop[uv].uv = (0.5, 0.5)
            loop[col] = (1, 1, 1, 1)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    return finish_mesh("Dock_Post", bm, materials, smooth=True)


def store(obj, posts, exit_xy, exit_yaw, branch=None):
    flat = []
    for p in posts:
        flat.extend((float(p[0]), float(p[1])))
    obj["posts"] = flat
    obj["exit_x"] = float(exit_xy[0])
    obj["exit_y"] = float(exit_xy[1])
    obj["exit_yaw"] = float(exit_yaw)
    if branch:
        obj["branch_exit_x"] = float(branch[0])
        obj["branch_exit_y"] = float(branch[1])
        obj["branch_exit_yaw"] = float(branch[2])


def posts_of(obj):
    raw = list(obj["posts"])
    return [(raw[i], raw[i + 1]) for i in range(0, len(raw), 2)]


def xform(p, origin, yaw):
    c, s = math.cos(yaw), math.sin(yaw)
    return (origin[0] + p[0] * c - p[1] * s, origin[1] + p[0] * s + p[1] * c)


def link(obj, col):
    col.objects.link(obj)
    return obj


def instance(src, col, parent, loc, yaw, name):
    obj = src.copy()
    obj.parent = parent
    obj.matrix_parent_inverse = Matrix.Identity(4)
    obj.location = (loc[0], loc[1], 0.0)
    obj.rotation_euler = Euler((0, 0, yaw))
    obj.name = name
    tag(obj, name)
    col.objects.link(obj)
    return obj


def aim(arm, bone, direction):
    pb = arm.pose.bones.get(bone)
    if pb is None:
        return
    direction = direction.normalized()
    bpy.context.view_layer.update()
    m = pb.matrix.copy()
    x_axis = m.to_3x3().col[0].copy()
    x_axis = x_axis - direction * x_axis.dot(direction)
    if x_axis.length < 1e-4:
        x_axis = Vector((1, 0, 0))
    x_axis.normalize()
    z_axis = x_axis.cross(direction).normalized()
    x_axis = direction.cross(z_axis).normalized()
    rot = Matrix((x_axis, direction, z_axis)).transposed().to_3x3()
    pb.matrix = Matrix.LocRotScale(m.to_translation(), rot, Vector((1, 1, 1)))
    bpy.context.view_layer.update()


def import_npc(col):
    if not os.path.isfile(CHAR):
        print("npc missing", CHAR)
        return None
    before_actions = set(bpy.data.actions)
    before_objs = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=CHAR)
    imported = [o for o in bpy.data.objects if o not in before_objs]
    arm = next((o for o in imported if o.type == "ARMATURE"), None)
    meshes = [
        o for o in imported
        if o.type == "MESH" and any(mod.type == "ARMATURE" for mod in o.modifiers)
    ]
    if arm is None or not meshes:
        print("npc import had no armature")
        for o in imported:
            bpy.data.objects.remove(o, do_unlink=True)
        return None
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="POSE")
    aim(arm, "LeftArm_09", Vector((0.22, -0.08, -1)))
    aim(arm, "LeftForeArm_010", Vector((0.12, -0.05, -1)))
    aim(arm, "RightArm_014", Vector((-0.22, -0.08, -1)))
    aim(arm, "RightForeArm_015", Vector((-0.12, -0.05, -1)))
    bpy.ops.object.mode_set(mode="OBJECT")
    for mesh in meshes:
        bpy.context.view_layer.objects.active = mesh
        for mod in list(mesh.modifiers):
            if mod.type == "ARMATURE":
                try:
                    bpy.ops.object.modifier_apply(modifier=mod.name)
                except RuntimeError as err:
                    print("npc modifier", err)
    bpy.ops.object.select_all(action="DESELECT")
    for mesh in meshes:
        mesh.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    person = bpy.context.view_layer.objects.active
    bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
    person.scale = (NPC_SCALE, NPC_SCALE, NPC_SCALE)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.data.objects.remove(arm, do_unlink=True)
    vs = [v.co for v in person.data.vertices]
    lo = Vector((min(v.x for v in vs), min(v.y for v in vs), min(v.z for v in vs)))
    hi = Vector((max(v.x for v in vs), max(v.y for v in vs), max(v.z for v in vs)))
    center_x = (lo.x + hi.x) * 0.5
    center_y = (lo.y + hi.y) * 0.5
    person.data.transform(Matrix.Translation(Vector((-center_x, -center_y, -lo.z))))
    person.data.update()
    # Face +Y, feet on z = 0, matching the dock forward axis.
    person.name = person.data.name = "DockNpc"
    tag(person, "DockNpc")

    def alive(obj):
        try:
            return obj.name in bpy.data.objects
        except ReferenceError:
            return False

    for obj in imported:
        if not alive(obj) or obj is person:
            continue
        data = obj.data
        bpy.data.objects.remove(obj, do_unlink=True)
        if data and getattr(data, "users", 1) == 0 and isinstance(data, bpy.types.Mesh):
            bpy.data.meshes.remove(data)
    for action in list(bpy.data.actions):
        if action not in before_actions and action.users == 0:
            bpy.data.actions.remove(action)
    height = hi.z - lo.z
    width = max(hi.x - lo.x, hi.y - lo.y)
    print(f"NPC height {height:.3f} m, breadth {width:.3f} m, game scale {NPC_SCALE}")
    # Unlink from the scene collection if the importer put it there; preview links it.
    for c in list(person.users_collection):
        c.objects.unlink(person)
    col.objects.link(person)
    person.hide_set(True)
    person.hide_render = True
    return person


def place_npc(src, col, parent, loc, yaw, name):
    obj = src.copy()
    obj.data = src.data.copy()
    obj.parent = parent
    obj.matrix_parent_inverse = Matrix.Identity(4)
    obj.location = (loc[0], loc[1], loc[2])
    obj.rotation_euler = Euler((0, 0, yaw))
    obj.name = name
    obj.hide_set(False)
    obj.hide_render = False
    tag(obj, name)
    col.objects.link(obj)
    return obj


def preview_water(col):
    mat, bsdf = principled("DockWater", srgb(0.16, 0.42, 0.48), 0.18)
    bsdf.inputs["Alpha"].default_value = 0.92
    if "Transmission Weight" in bsdf.inputs:
        bsdf.inputs["Transmission Weight"].default_value = 0.35
    if hasattr(mat, "surface_render_method"):
        mat.surface_render_method = "BLENDED"
    try:
        mat.blend_method = "BLEND"
    except (AttributeError, TypeError):
        pass
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=28)
    bmesh.ops.translate(bm, verts=list(bm.verts), vec=(6, 16, WATER_Z))
    obj = finish_mesh("DockPreviewWater", bm, [mat], smooth=False)
    col.objects.link(obj)
    return obj


def preview_beach(col):
    mat, _bsdf = principled("DockSand", srgb(0.76, 0.67, 0.48), 0.92)
    bm = bmesh.new()
    # Slope from the bank down through the waterline, meeting the ramp.
    far_y, far_z = -4.2, 1.35
    near_y, near_z = 1.15, -1.45
    x = 4.2
    top = [
        Vector((-x, far_y, far_z)),
        Vector((x, far_y, far_z)),
        Vector((x, near_y, near_z)),
        Vector((-x, near_y, near_z)),
    ]
    bot = [Vector((p.x, p.y, -3.2)) for p in top]
    trap(bm, top, bot)
    uv, colr = layers(bm)
    for face in bm.faces:
        for loop in face.loops:
            loop[uv].uv = (0.5, 0.5)
            loop[colr] = (1, 1, 1, 1)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    obj = finish_mesh("DockPreviewBeach", bm, [mat], smooth=False)
    col.objects.link(obj)
    return obj


def preview_skiff(col, parent, loc, yaw):
    hull_mat, _bsdf = principled("DockSkiff", srgb(0.93, 0.91, 0.84), 0.42)
    trim, _t = principled("DockSkiffTrim", srgb(0.20, 0.32, 0.40), 0.5)
    seat, _s = principled("DockSkiffWood", srgb(0.55, 0.32, 0.14), 0.7)
    bm = bmesh.new()
    # 4.6 m skiff parallel to the berth. Gunwale sits about 0.5 m under the deck.
    gun = WATER_Z + 0.50
    keel = WATER_Z - 0.16
    bow_z = gun + 0.14
    stations = (
        (-2.15, 0.62, 0.34, gun),
        (-0.7, 0.70, 0.40, gun),
        (0.8, 0.62, 0.32, gun + 0.04),
        (2.15, 0.08, 0.04, bow_z),
    )
    rings = []
    for y, half_g, half_k, gz in stations:
        rings.append((
            Vector((-half_g, y, gz)),
            Vector((half_g, y, gz)),
            Vector((half_k, y, keel)),
            Vector((-half_k, y, keel)),
        ))
    for i in range(len(rings) - 1):
        a = rings[i]
        b = rings[i + 1]
        # Deck, hull sides, and bottom between this station and the next.
        trap(bm, [a[0], a[1], b[1], b[0]], [a[3], a[2], b[2], b[3]])
    uv, colr = layers(bm)
    for face in bm.faces:
        face.material_index = 0
        for loop in face.loops:
            loop[uv].uv = (0.2, 0.2)
            loop[colr] = (1, 1, 1, 1)
    # A stripe and a seat so it reads as a boat rather than a box.
    before = len(bm.faces)
    add_box(bm, (0, -0.35, gun + 0.02), (0.85, 0.28, 0.06))
    add_box(bm, (0, 0.55, gun - 0.02), (1.15, 0.08, 0.08))
    bm.faces.ensure_lookup_table()
    for face in list(bm.faces)[before:]:
        face.material_index = 2 if face.calc_center_median().y < 0 else 1
        for loop in face.loops:
            loop[uv].uv = (0.5, 0.5)
            loop[colr] = (1, 1, 1, 1)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    obj = finish_mesh("DockPreviewSkiff", bm, [hull_mat, trim, seat], smooth=False)
    obj.parent = parent
    obj.matrix_parent_inverse = Matrix.Identity(4)
    obj.location = (loc[0], loc[1], 0)
    obj.rotation_euler = Euler((0, 0, yaw))
    col.objects.link(obj)
    return obj


def frame_view(root):
    bpy.context.view_layer.update()
    bpy.ops.object.select_all(action="DESELECT")
    root.select_set(True)
    for child in root.children_recursive:
        child.select_set(True)
    bpy.context.view_layer.objects.active = root
    for area in bpy.context.screen.areas:
        if area.type != "VIEW_3D":
            continue
        region = next((r for r in area.regions if r.type == "WINDOW"), None)
        space = next((s for s in area.spaces if s.type == "VIEW_3D"), None)
        if region is None or space is None:
            continue
        space.shading.type = "MATERIAL"
        with bpy.context.temp_override(area=area, region=region, space_data=space):
            bpy.ops.view3d.view_selected()
        break


def build_modules(kit, wood, post_mats):
    modules = []

    def add(obj, posts, exit_xy, exit_yaw, branch=None):
        store(obj, posts, exit_xy, exit_yaw, branch)
        link(obj, kit)
        modules.append(obj)
        return obj

    straight = make_deck("Dock_Straight", lambda bm: straight_body(bm, LENGTH, PLANK_H), wood)
    add(straight, [(-POST, 0), (POST, 0), (-POST, LENGTH), (POST, LENGTH)], (0, LENGTH), 0)

    for sign, label in ((1, "R"), (-1, "L")):
        posts, exit_xy, yaw = curve_meta(BEND_R, BEND_ANG, sign)

        def bend_builder(bm, s=sign):
            build_curve_mesh(bm, BEND_R, BEND_ANG, s)

        bend = make_deck(f"Dock_Bend30_{label}", bend_builder, wood)
        add(bend, posts, exit_xy, yaw)

        posts, exit_xy, yaw = curve_meta(CORNER_R, CORNER_ANG, sign)

        def corner_builder(bm, s=sign):
            build_curve_mesh(bm, CORNER_R, CORNER_ANG, s)

        corner = make_deck(f"Dock_Corner90_{label}", corner_builder, wood)
        add(corner, posts, exit_xy, yaw)

        def tee_builder(bm, s=sign):
            hole = (LENGTH * 0.5 - PLANK_H, LENGTH * 0.5 + PLANK_H)
            straight_body(bm, LENGTH, PLANK_H, hole=hole, hole_side=s)
            tee_mesh_branch(bm, s)

        tee = make_deck(f"Dock_Tee_{label}", tee_builder, wood)
        mid = LENGTH * 0.5
        branch_posts = [
            (sign * POST, mid - POST),
            (sign * POST, mid + POST),
            (sign * BRANCH, mid - POST),
            (sign * BRANCH, mid + POST),
        ]
        main_posts = [(-POST, 0), (POST, 0), (-POST, LENGTH), (POST, LENGTH)]
        add(
            tee,
            main_posts + branch_posts,
            (0, LENGTH),
            0,
            branch=(sign * BRANCH, mid, -sign * math.pi / 2),
        )

    berth = make_deck("Dock_Berth", berth_mesh, wood)
    berth_posts = [(-POST, 0), (POST, 0)]
    for y in (FLARE, LENGTH):
        x = berth_half(y) + (POST - PLANK_H)
        berth_posts.extend([(-x, y), (x, y)])
    add(berth, berth_posts, (0, LENGTH), 0)

    ramp = make_deck("Dock_Ramp", ramp_mesh, wood)
    add(ramp, [(-POST, LENGTH), (POST, LENGTH)], (0, LENGTH), 0)

    post = make_post(post_mats)
    link(post, kit)
    return modules, post


def tee_mesh_branch(bm, sign):
    mid = LENGTH * 0.5
    x0 = PLANK_H - 0.02
    x1 = BRANCH - 0.02
    span = x1 - x0
    n = max(4, round(span / 0.36))
    pitch = span / n
    gap = 0.03
    y0 = mid - PLANK_H
    y1 = mid + PLANK_H
    for i in range(n):
        a = x0 + pitch * i + gap * 0.5
        b = x0 + pitch * (i + 1) - gap * 0.5
        aa, bb = (a, b) if sign > 0 else (-b, -a)
        top = [Vector((aa, y0, 0.002)), Vector((bb, y0, 0.002)), Vector((bb, y1, 0.002)), Vector((aa, y1, 0.002))]
        bot = [Vector((p.x, p.y, -THICK)) for p in top]
        if sign < 0:
            top = [top[1], top[0], top[3], top[2]]
            bot = [bot[1], bot[0], bot[3], bot[2]]
        trap(bm, top, bot)
    y_edge = PLANK_H - 0.06
    for y in (-y_edge, y_edge):
        add_box(bm, (sign * (x0 + x1) * 0.5, mid + y, -0.22), (span - 0.2, 0.12, 0.16))
    # End fascia of the branch.
    add_box(bm, (sign * (x1 + 0.04), mid, -0.07), (0.10, PLANK_H * 2, 0.12))
    cleat(bm, sign * (x1 - 0.45), mid + 0.55)


def layout(modules, post, kit, preview, preview_root):
    y = 0.0
    for mod in modules:
        mod.location = (0, y, 0)
        span = 8.5 if "Corner" in mod.name or "Tee" in mod.name or "Bend" in mod.name else 6.5
        if mod.name == "Dock_Berth":
            span = 7.5
        for px, py in posts_of(mod):
            inst = post.copy()
            inst.location = (px, y + py, 0)
            inst.name = f"{mod.name}_post"
            tag(inst, inst.name)
            kit.objects.link(inst)
        y += span
    # The canonical post sits at the end of the row so its full length is easy to find.
    post.location = (4.2, 0, 0)

    chain = [
        "Dock_Ramp",
        "Dock_Straight",
        "Dock_Straight",
        "Dock_Tee_R",
        "Dock_Bend30_R",
        "Dock_Straight",
        "Dock_Bend30_L",
        "Dock_Berth",
    ]
    by_name = {m.name: m for m in modules}
    cursor = (0.0, 0.0)
    yaw = 0.0
    seen = set()
    spots = {}
    n = 0
    for name in chain:
        src = by_name[name]
        inst = instance(src, preview, preview_root, cursor, yaw, f"Preview_{name}_{n}")
        spots.setdefault(name, []).append((cursor, yaw, inst))
        for p in posts_of(src):
            world = xform(p, cursor, yaw)
            key = (round(world[0], 3), round(world[1], 3))
            if key not in seen:
                seen.add(key)
                instance(post, preview, preview_root, world, 0.0, f"Preview_Post_{len(seen)}")
        if "branch_exit_x" in src.keys():
            b_local = (src["branch_exit_x"], src["branch_exit_y"])
            b_yaw = yaw + src["branch_exit_yaw"]
            b_pos = xform(b_local, cursor, yaw)
            finger = by_name["Dock_Straight"]
            instance(finger, preview, preview_root, b_pos, b_yaw, "Preview_Finger")
            spots["Finger"] = [(b_pos, b_yaw, None)]
            for p in posts_of(finger):
                world = xform(p, b_pos, b_yaw)
                key = (round(world[0], 3), round(world[1], 3))
                if key not in seen:
                    seen.add(key)
                    instance(post, preview, preview_root, world, 0.0, f"Preview_Post_{len(seen)}")
        exit_local = (src["exit_x"], src["exit_y"])
        cursor = xform(exit_local, cursor, yaw)
        yaw += src["exit_yaw"]
        n += 1
    print(f"preview posts {len(seen)}, pier end ({cursor[0]:.2f}, {cursor[1]:.2f})")
    return spots


def main(keep_scene=False):
    cleanup()
    scene = bpy.context.scene
    kit = bpy.data.collections.new("DockKit")
    preview = bpy.data.collections.new("DockPreview")
    scene.collection.children.link(kit)
    scene.collection.children.link(preview)

    plank_tex = wood_plank_image()
    post_tex = wood_post_image()
    wood = wood_material("DockWood", plank_tex)
    post_wood = wood_material("DockPostWood", post_tex)
    rope, _rope_bsdf = principled("DockRope", srgb(0.76, 0.66, 0.50), 0.9)
    modules, post = build_modules(kit, wood, [post_wood, rope])

    root = bpy.data.objects.new("DockPreview", None)
    root.empty_display_type = "PLAIN_AXES"
    root.empty_display_size = 0.6
    root.location = (-80, -6, 0) if keep_scene else (0, 0, 0)
    tag(root, "DockPreview")
    preview.objects.link(root)

    if keep_scene:
        kit_root = bpy.data.objects.new("DockKitRoot", None)
        kit_root.empty_display_type = "PLAIN_AXES"
        kit_root.location = (-80, 58, 0)
        tag(kit_root, "DockKitRoot")
        kit.objects.link(kit_root)
        for obj in list(kit.objects):
            if obj is kit_root or obj.parent:
                continue
            world = obj.matrix_world.translation.copy()
            obj.parent = kit_root
            obj.matrix_parent_inverse = Matrix.Identity(4)
            obj.location = world

    spots = layout(modules, post, kit, preview, root)
    preview_water(preview)
    beach = preview_beach(preview)
    if keep_scene:
        beach.parent = root
        beach.matrix_parent_inverse = Matrix.Identity(4)
        water = bpy.data.objects.get("DockPreviewWater")
        if water:
            water.parent = root
            water.matrix_parent_inverse = Matrix.Identity(4)

    # Re-parent water/beach in the clean file too so they sit with the pier.
    if not keep_scene:
        for name in ("DockPreviewWater", "DockPreviewBeach"):
            obj = bpy.data.objects.get(name)
            if obj:
                obj.parent = root
                obj.matrix_parent_inverse = Matrix.Identity(4)

    npc = import_npc(preview)
    if npc:
        straight = spots["Dock_Straight"][0]
        origin, yaw, _inst = straight
        # Two people passing on the first straight. Centers 0.9 m apart.
        for side, name, face in ((-0.45, "DockNpc_A", 0.15), (0.45, "DockNpc_B", math.pi - 0.15)):
            pos = xform((side, LENGTH * 0.55), origin, yaw)
            place_npc(npc, preview, root, (pos[0], pos[1], 0), yaw + face, name)
        berth = spots["Dock_Berth"][0]
        origin, yaw, _inst = berth
        pos = xform((0.2, LENGTH * 0.45), origin, yaw)
        place_npc(npc, preview, root, (pos[0], pos[1], 0), yaw + math.pi, "DockNpc_C")
        if "Finger" in spots:
            origin, yaw, _inst = spots["Finger"][0]
            pos = xform((0.35, LENGTH * 0.4), origin, yaw)
            place_npc(npc, preview, root, (pos[0], pos[1], 0), yaw + math.pi * 0.5, "DockNpc_D")

    # Skiff alongside the berth, on the rub-rail side.
    if "Dock_Berth" in spots:
        origin, yaw, _inst = spots["Dock_Berth"][0]
        # Rub rail is on +X, boat sits just outboard of it, bow toward +Y.
        pos = xform((BERTH_H + 1.25, LENGTH * 0.48), origin, yaw)
        preview_skiff(preview, root, pos, yaw)

    clear = 2 * (POST - POST_R)
    print(
        f"DOCK clear {clear:.2f} m, post {POST_BOT:.1f} to {POST_TOP:.1f} m, "
        f"module {LENGTH:.1f} m, freeboard {-WATER_Z:.2f} m"
    )

    if keep_scene:
        frame_view(root)
        print("DOCK built in the open scene (DockKit, DockPreview). power_line.blend was not saved.")
        return

    # Export the kit pieces only, from the origin, then save the staged blend.
    for obj in modules + [post]:
        obj.location = (0, 0, 0)
        obj.rotation_euler = (0, 0, 0)
        obj.parent = None
    bpy.ops.object.select_all(action="DESELECT")
    for obj in modules + [post]:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = modules[0]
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
    print(f"DOCK glb {os.path.getsize(GLB) / 1e6:.2f} MB")

    # Put the catalog back into a row inside the blend, beside the assembled pier.
    y = 0.0
    for mod in modules:
        mod.location = (14, y, 0)
        y += 7.0
    post.location = (18, 0, 0)

    world = bpy.data.worlds.new("DockWorld")
    scene.world = world
    world.use_nodes = True
    bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs[0].default_value = (0.42, 0.44, 0.48, 1)
    bg.inputs[1].default_value = 0.85
    sun_data = bpy.data.lights.new("DockSun", "SUN")
    sun_data.energy = 3.4
    sun_data.color = (1, 0.95, 0.88)
    sun_data.angle = math.radians(8)
    sun = bpy.data.objects.new("DockSun", sun_data)
    sun.rotation_euler = (math.radians(48), 0, math.radians(-28))
    tag(sun, "DockSun")
    preview.objects.link(sun)
    cam_data = bpy.data.cameras.new("DockCam")
    cam_data.lens = 38
    cam = bpy.data.objects.new("DockCam", cam_data)
    cam.location = (16, -14, 7)
    cam.rotation_euler = (Vector((2, 8, 1)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    tag(cam, "DockCam")
    preview.objects.link(cam)
    scene.camera = cam
    try:
        scene.render.engine = "BLENDER_EEVEE"
    except TypeError:
        pass
    scene.view_settings.view_transform = "AgX"
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)
    print("DOCK blend", BLEND)


if globals().get("DOCK_KEEP_SCENE"):
    main(True)
elif __name__ == "__main__":
    main(False)
