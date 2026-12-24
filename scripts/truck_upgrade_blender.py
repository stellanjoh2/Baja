"""Second version of the truck: working suspension, closed roof lamps, clamped mirrors, loose cargo.

    /Applications/Blender.app/Contents/MacOS/Blender -b originals/baja_truck.blend -P scripts/truck_upgrade_blender.py

Starts from originals/baja_truck.blend (never saved over), writes originals/baja_truck_v2.blend, the
atlas originals/textures/baja_basecolor_ao_4k_v2.png and public/baja_truck.glb. Then run
compress_textures.py baja_truck and shrink_textures.py, as the notes in those files say.

Wheels, hubs, body, rear bumper and cage are not touched: the physics is measured from them. The front bumper
is for looks only (the truck's collision box does not come from it). The flares only get narrower; run scripts/clearance.mjs after changing them.

Blender space: the nose is -Y, up is +Z, the driver's side (L) is +X, the ground is Z = 0.

Moving parts are called Link_*. A link hangs between two points and truck.js aims it every frame:
its origin is the first point, local +Z (+Y in the game) runs to the second. Its custom properties say
  from_on, to_on  the part each end is bolted to: Chassis, a Hub_*, a Cargo_* or another Link_*
  len             distance between the ends as modelled
  stretch         1 for springs, straps and arms, which reach both ends exactly
Cargo_* parts lie loose in the bed: cargo.js shakes them about. Their origin is where they stand.
"""
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
V2 = os.path.join(ROOT, 'originals', 'baja_truck_v2.blend')
ATLAS = os.path.join(ROOT, 'originals', 'textures', 'baja_basecolor_ao_4k_v2.png')
O = bpy.data.objects
CHASSIS = O['Chassis']
FRONT, REAR, HUB_Z = -1.45, 1.55, 0.564

# ---------- out with the old ----------
OLD = ('Arm', 'Radius', 'Shock', 'Shaft', 'Mount', 'Axle', 'Knuckle', 'Frame', 'LightPod', 'Mirror', 'Case_',
       'JerryCan', 'Shackle', 'SpareTire', 'SpareStrap', 'StrapBuckle')
for o in [o for o in O if o.name.startswith(OLD)]:
    O.remove(o)

# ---------- flares: narrower, so the tires stand proud of them as in the concept art ----------
# The tires reach x = 1.244. The arch keeps its height and length, and with them the room for the tire.
FLARE_X, FLARE_OUT, FLARE_BODY = 1.258, 1.185, 0.93
bpy.context.view_layer.update()
narrowed = set()
for c in ('FL', 'FR', 'RL', 'RR'):
    o = O[f'Flare_{c}']
    if o.data in narrowed:
        continue
    narrowed.add(o.data)
    back = o.matrix_world.inverted()
    for v in o.data.vertices:
        at = o.matrix_world @ v.co
        if abs(at.x) > FLARE_BODY:
            x = FLARE_BODY + (abs(at.x) - FLARE_BODY) * (FLARE_OUT - FLARE_BODY) / (FLARE_X - FLARE_BODY)
            at.x = math.copysign(x, at.x)
            v.co = back @ at
    o.data.update()

# ---------- colors: flat swatches in a free corner of the atlas ----------
# One swatch is 64 px, 4 px in the 256 px texture the game ships: one compressed block, so it stays clean.
SHADES = (1.0, 0.74, 0.5, 0.3)
COLORS = {
    'metal': (112, 112, 117), 'black': (46, 46, 48), 'red': (214, 28, 38), 'steel': (196, 196, 200),
    'white': (252, 250, 242), 'orange': (236, 128, 28), 'olive': (104, 108, 68), 'sand': (196, 164, 118),
    'pink': (226, 22, 120), 'yellow': (250, 222, 32),
}
CELL = 64


def free_cells(count, size=4096):
    """Cells no remaining UV touches. They need not lie together."""
    n = size // CELL
    used = np.zeros((n, n), bool)
    for o in O:
        if o.type != 'MESH' or not o.data.uv_layers:
            continue
        uv = np.empty(len(o.data.loops) * 2)
        o.data.uv_layers.active.data.foreach_get('uv', uv)
        uv = uv.reshape(-1, 2) * n
        for p in o.data.polygons:
            c = uv[p.loop_start:p.loop_start + p.loop_total]
            a, b = np.floor(c.min(0) - 0.15).astype(int), np.floor(c.max(0) + 0.15).astype(int)
            used[max(0, a[1]):b[1] + 1, max(0, a[0]):b[0] + 1] = True
    free = [(x, y) for y, x in np.argwhere(~used)]
    if len(free) < count:
        raise SystemExit(f'only {len(free)} free cells in the atlas')
    return free[:count]


CELLS = free_cells(len(COLORS) * len(SHADES))
image = bpy.data.images['Baja_BaseColor_AO']


# Rubber: this much brighter, and never darker than this. The baked shade was pure black on half the tire.
RUBBER_GAIN, RUBBER_MIN = 1.25, 40 / 255


def rubber_cells(n=256):
    """Cells of the atlas (one texel of the shipped texture each) that only tires use."""
    tire, other = np.zeros((n, n), bool), np.zeros((n, n), bool)
    for me in {o.data for o in O if o.type == 'MESH' and o.data.uv_layers}:
        uv = np.empty(len(me.loops) * 2)
        me.uv_layers.active.data.foreach_get('uv', uv)
        uv = uv.reshape(-1, 2) * n
        for p in me.polygons:
            c = uv[p.loop_start:p.loop_start + p.loop_total]
            a, b = np.floor(c.min(0)).astype(int), np.floor(c.max(0)).astype(int)
            rubber = me.materials and me.materials[p.material_index].name == 'M_Tire'
            (tire if rubber else other)[max(0, a[1]):b[1] + 1, max(0, a[0]):b[0] + 1] = True
    return tire & ~other


RUBBER = rubber_cells()


def lift_old_shadows(px):
    """The bake holds the shade of the old bumper blocks, round headlights and mirrors on the paint.

    Gives the corners of the nose and the top of the doors a floor of clean paint, which only darkens
    towards the underside.
    """
    h, w = px.shape[:2]
    o = O['Body']
    me = o.data
    me.calc_loop_triangles()
    uv = me.uv_layers.active.data
    at = [o.matrix_world @ v.co for v in me.vertices]
    paint = np.array((1.0, 0.84, 0.16))
    edge = 3  # texels past the seam, for filtering
    for t in me.loop_triangles:
        pos = np.array([at[i] for i in t.vertices])
        nose = pos[:, 1].min() < -1.95 and np.abs(pos[:, 0]).max() > 0.48 and pos[:, 2].min() < 1.66
        door = np.abs(pos[:, 0]).min() > 0.825 and pos[:, 1].max() > -0.80 and pos[:, 1].min() < 0.05 and pos[:, 2].max() > 1.38
        if t.material_index or not (nose or door):
            continue
        a, b, c = (np.array(uv[i].uv) * (w, h) for i in t.loops)
        area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
        if abs(area) < 1e-6:
            continue
        lo = np.maximum(np.floor(np.minimum(np.minimum(a, b), c)).astype(int) - edge, 0)
        hi = np.minimum(np.ceil(np.maximum(np.maximum(a, b), c)).astype(int) + edge, (w - 1, h - 1))
        x, y = np.meshgrid(np.arange(lo[0], hi[0] + 1), np.arange(lo[1], hi[1] + 1))
        q = np.stack([(b[0] - x - 0.5) * (c[1] - y - 0.5) - (b[1] - y - 0.5) * (c[0] - x - 0.5),
                      (c[0] - x - 0.5) * (a[1] - y - 0.5) - (c[1] - y - 0.5) * (a[0] - x - 0.5),
                      (a[0] - x - 0.5) * (b[1] - y - 0.5) - (a[1] - y - 0.5) * (b[0] - x - 0.5)], -1) / area
        sides = np.array([np.linalg.norm(c - b), np.linalg.norm(a - c), np.linalg.norm(b - a)])
        inside = (q * abs(area) / sides > -edge).all(-1)
        p = np.clip(q, 0, 1) @ pos
        level = np.interp(p[..., 1], (-0.80, -0.72, -0.05, 0.03), (0, 1, 1, 0)) * np.interp(p[..., 2], (1.38, 1.50), (0, 1))
        if nose:
            level = np.interp(p[..., 2], (1.06, 1.24, 1.40), (0.35, 0.72, 1.0))
            level *= np.interp(np.abs(p[..., 0]), (0.50, 0.58), (0, 1)) * np.interp(p[..., 1], (-2.08, -1.98), (1, 0)) * np.interp(p[..., 2], (1.60, 1.66), (1, 0))
        cell = px[lo[1]:hi[1] + 1, lo[0]:hi[0] + 1, :3]
        cell[inside] = np.maximum(cell[inside], (level[..., None] * paint)[inside])


def paint_swatches():
    w, h = image.size
    px = np.empty(w * h * 4, np.float32)
    image.pixels.foreach_get(px)
    px = px.reshape(h, w, 4)
    k = h // len(RUBBER)
    for y, x in np.argwhere(RUBBER):
        cell = px[y * k:(y + 1) * k, x * k:(x + 1) * k, :3]
        np.maximum(cell * RUBBER_GAIN, RUBBER_MIN, out=cell)
    lift_old_shadows(px)
    for i, rgb in enumerate(COLORS.values()):
        for j, s in enumerate(SHADES):
            x, y = (int(c) * CELL for c in CELLS[i * len(SHADES) + j])
            px[y:y + CELL, x:x + CELL, :3] = np.array(rgb) / 255 * s
    new = bpy.data.images.new('Baja_BaseColor_AO_v2', w, h)
    new.pixels.foreach_set(px.ravel())
    new.filepath_raw = ATLAS
    new.file_format = 'PNG'
    new.save()
    new.source = 'FILE'
    for m in bpy.data.materials:
        for node in m.node_tree.nodes if m.node_tree else ():
            if node.type == 'TEX_IMAGE' and node.image == image:
                node.image = new


def swatch(color, shade=0):
    x, y = CELLS[list(COLORS).index(color) * len(SHADES) + shade]
    return (x + 0.5) * CELL / 4096, (y + 0.5) * CELL / 4096


MATERIAL = {
    'metal': 'M_Metal_Dark', 'black': 'M_Plastic_Black', 'red': 'M_Red', 'steel': 'M_Bolt', 'white': 'M_LightBar',
    'orange': 'M_Strap_Orange', 'olive': 'M_Case_Olive', 'sand': 'M_Case_Olive', 'glass': 'M_Glass',
    'pink': 'M_Red', 'yellow': 'M_Paint_Yellow',
}


# ---------- a small mesh kit, all in truck space ----------
class Part:
    def __init__(self):
        self.verts, self.faces, self.look = [], [], []

    def add(self, verts, faces, color, shade=0, mat=None):
        base = len(self.verts)
        self.verts += [Vector(v) for v in verts]
        self.faces += [tuple(base + i for i in f) for f in faces]
        self.look += [(mat or MATERIAL[color], swatch(color if color in COLORS else 'steel', shade))] * len(faces)
        return self

    def loft(self, rings, color, shade=0, caps=(True, True), mat=None):
        """Skin over rings with the same number of points. A cap is a fan-free n-gon."""
        n = len(rings[0])
        verts = [v for r in rings for v in r]
        faces = [(a * n + i, a * n + (i + 1) % n, (a + 1) * n + (i + 1) % n, (a + 1) * n + i)
                 for a in range(len(rings) - 1) for i in range(n)]
        if caps[0]:
            faces.append(tuple(reversed(range(n))))
        if caps[1]:
            faces.append(tuple((len(rings) - 1) * n + i for i in range(n)))
        return self.add(verts, faces, color, shade, mat)

    def lathe(self, start, axis, profile, sides, color, shade=0, caps=(True, True), turn=0.0, mat=None):
        """profile: (distance along the axis, radius)."""
        axis = Vector(axis).normalized()
        side, up = frame(axis)
        rings = [[Vector(start) + axis * d + (side * math.cos(a) + up * math.sin(a)) * r
                  for a in (turn + math.tau * i / sides for i in range(sides))] for d, r in profile]
        return self.loft(rings, color, shade, caps, mat)

    def rod(self, a, b, r, sides, color, shade=0, caps=(False, False)):
        d = Vector(b) - Vector(a)
        return self.lathe(a, d, [(0, r), (d.length, r)], sides, color, shade, caps)

    def beam(self, points, sizes, color, shade=0, side=None):
        """Square tube through points. sizes: (width, height) at each; width runs along `side`."""
        pts = [Vector(p) for p in points]
        rings = []
        for i, p in enumerate(pts):
            d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
            s = Vector(side) if side else frame(d)[0]
            s = (s - d * s.dot(d)).normalized()
            u = s.cross(d)
            w, h = sizes[i] if isinstance(sizes, list) else sizes
            rings.append([p + s * x * w / 2 + u * y * h / 2 for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1))])
        return self.loft(rings, color, shade)

    def box(self, center, size, color, shade=0, bevel=0.0, turn=None, mat=None):
        """bevel cuts the four upright edges and the rim of the lid."""
        x, y, z = (s / 2 for s in size)
        c = Vector(center)

        def ring(z, inset=0.0):
            a, b = x - inset, y - inset
            if not bevel:
                return [(-a, -b, z), (a, -b, z), (a, b, z), (-a, b, z)]
            k = bevel
            return [(-a + k, -b, z), (a - k, -b, z), (a, -b + k, z), (a, b - k, z),
                    (a - k, b, z), (-a + k, b, z), (-a, b - k, z), (-a, -b + k, z)]
        rings = [ring(-z), ring(z)] if not bevel else [ring(-z), ring(z - bevel * 0.7), ring(z, bevel * 0.7)]
        m = turn or Matrix()
        return self.loft([[c + m.to_3x3() @ Vector(v) for v in r] for r in rings], color, shade, mat=mat)

    def coil(self, a, b, radius, wire, turns, per_turn, color, shade=0):
        a, b = Vector(a), Vector(b)
        axis = (b - a).normalized()
        side, up = frame(axis)
        steps = int(turns * per_turn)
        rings = []
        for i in range(steps + 1):
            t = i / steps
            ang = math.tau * turns * t
            out = side * math.cos(ang) + up * math.sin(ang)
            p = a + (b - a) * t + out * radius
            rings.append([p + out * wire, p + axis * wire, p - out * wire, p - axis * wire])
        return self.loft(rings, color, shade, caps=(False, False))

    def build(self, name, origin=(0, 0, 0), z_to=None, parent=CHASSIS, sharp=40, **props):
        origin = Vector(origin)
        m = Matrix.Translation(origin)
        if z_to is not None:
            m = m @ aim(Vector(z_to) - origin).to_4x4()
            props['len'] = (Vector(z_to) - origin).length
        inv = m.inverted()
        me = bpy.data.meshes.new(name)
        me.from_pydata([inv @ v for v in self.verts], [], self.faces)
        slots = list(dict.fromkeys(mat for mat, _ in self.look))
        for s in slots:
            me.materials.append(bpy.data.materials[s])
        uv = me.uv_layers.new(name='UVMap')
        for p, (mat, at) in zip(me.polygons, self.look):
            p.material_index = slots.index(mat)
            for i in p.loop_indices:
                uv.data[i].uv = at
        tidy(me, sharp)
        o = O.new(name, me)
        bpy.context.scene.collection.objects.link(o)
        bpy.context.view_layer.update()
        o.parent = parent
        o.matrix_parent_inverse = Matrix()
        o.matrix_basis = parent.matrix_world.inverted() @ m
        for k, v in props.items():
            o[k] = v
        return o


def tidy(me, sharp):
    """Normals outward, creases by angle."""
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    me.shade_smooth()
    me.set_sharp_from_angle(angle=math.radians(sharp))


def frame(axis):
    ref = Vector((0, 0, 1)) if abs(axis.z) < 0.9 else Vector((0, 1, 0))
    side = axis.cross(ref).normalized()
    return side, side.cross(axis).normalized()


def aim(d):
    """Rotation with local Z along d."""
    z = d.normalized()
    x = (Vector((0, 1, 0)) if abs(z.y) < 0.9 else Vector((1, 0, 0))).cross(z).normalized()
    y = z.cross(x)
    return Matrix((x, y, z)).transposed()


def V(x, y, z):
    return Vector((x, y, z))


# ---------- suspension ----------
def coilover(corner, top, bottom, arm):
    """Body and shaft slide in each other, the spring is held between their two seats."""
    top, bottom = Vector(top), Vector(bottom)
    d = (bottom - top).normalized()
    s = 1 if top.x > 0 else -1
    body = Part()
    body.lathe(top - V(0, 0.032, 0), (0, 1, 0), [(0, 0.03), (0.064, 0.03)], 6, 'steel', 1)
    body.lathe(top, d, [(0.02, 0.026), (0.05, 0.037), (0.47, 0.037), (0.485, 0.026)], 8, 'steel', 0, (False, True))
    body.lathe(top, d, [(0.085, 0.042), (0.09, 0.06), (0.115, 0.06), (0.12, 0.042)], 8, 'metal', 0, (False, False))
    # The gas bottle beside it, on a short bridge.
    can = top + (V(0, 0.115, -0.03) if corner[0] == 'R' else V(-s * 0.045, -0.108, -0.03))
    body.lathe(can, d, [(0, 0.024), (0.015, 0.034), (0.25, 0.034), (0.265, 0.024)], 7, 'metal', 0)
    body.lathe(can, d, [(0.17, 0.037), (0.2, 0.037)], 7, 'red', 0, (False, False))
    body.beam([top + d * 0.045, can + d * 0.03], (0.03, 0.03), 'steel', 1)
    body.build(f'Link_{corner}_ShockBody', top, bottom, from_on='Chassis', to_on=arm, stretch=0)

    shaft = Part()
    shaft.lathe(bottom - V(0, 0.035, 0), (0, 1, 0), [(0, 0.03), (0.07, 0.03)], 6, 'steel', 1)
    shaft.lathe(bottom, -d, [(0, 0.017), (0.58, 0.017)], 6, 'steel', 0, (False, True))
    shaft.lathe(bottom, -d, [(0.07, 0.028), (0.085, 0.06), (0.105, 0.06), (0.11, 0.028)], 8, 'metal', 0, (False, False))
    shaft.build(f'Link_{corner}_ShockShaft', bottom, top, from_on=arm, to_on='Chassis', stretch=0)

    a, b = top + d * 0.12, bottom - d * 0.11
    Part().coil(a, b, 0.0475, 0.0135, 6, 7, 'red').build(
        f'Link_{corner}_Spring', a, b, sharp=80,
        from_on=f'Link_{corner}_ShockBody', to_on=f'Link_{corner}_ShockShaft', stretch=1)


# How far out along the lower front arm the shock stands.
SHOCK_FOOT = 0.5


def a_arm(corner, which, s, pivot, joint, spread, tip, size, color_shade):
    """Two box legs from a wide base on the frame to one ball joint."""
    pivot, joint = Vector(pivot), Vector(joint)
    out = (joint - pivot).normalized()
    p = Part()
    near = joint - out * 0.05
    for k in (-1, 1):
        y = V(0, k, 0)
        p.beam([pivot + y * spread, near + y * tip], [size, (size[0] * 0.85, size[1] * 0.75)], 'metal', color_shade, side=(0, 1, 0))
        p.lathe(pivot + y * (spread - 0.045), (0, 1, 0), [(0, size[1] * 0.62), (0.09, size[1] * 0.62)], 6, 'steel', 1)
    p.lathe(joint - V(0, 0, 0.035), (0, 0, 1), [(0, 0.03), (0.02, 0.042), (0.05, 0.042), (0.075, 0.022)], 7, 'steel', 1)
    p.beam([near - out * 0.03, joint], (tip * 2 + size[0], size[1] * 0.7), 'metal', color_shade, side=(0, 1, 0))
    if which == 'Lower':
        # Boxed in between the legs, where the shock stands.
        a, b = pivot.lerp(joint, 0.38), pivot.lerp(joint, 0.80)
        wide = lambda t: spread + (tip - spread) * t
        up = V(0, 0, 0.012)
        p.loft([[a + V(0, -wide(0.38), 0) - up, a + V(0, wide(0.38), 0) - up, a + V(0, wide(0.38), 0) + up, a + V(0, -wide(0.38), 0) + up],
                [b + V(0, -wide(0.80), 0) - up, b + V(0, wide(0.80), 0) - up, b + V(0, wide(0.80), 0) + up, b + V(0, -wide(0.80), 0) + up]],
               'metal', 2)
        for k in (-1, 1):
            p.box(pivot.lerp(joint, SHOCK_FOOT) + V(0, k * 0.047, 0.035), (0.06, 0.012, 0.075), 'metal', 0)
    else:
        a = pivot.lerp(joint, 0.2)
        p.rod(a - V(0, spread * 0.82, 0), a + V(0, spread * 0.82, 0), 0.014, 5, 'metal', color_shade)
    return p.build(f'Link_{corner}_{which}', pivot, joint, from_on='Chassis', to_on=f'Hub_{corner}', stretch=1)


for s, side in ((1, 'L'), (-1, 'R')):
    # ----- front: double A-arms -----
    c = f'F{side}'
    y0 = FRONT
    low_in, low_out = V(s * 0.30, y0, 0.50), V(s * 0.90, y0, 0.405)
    up_in, up_out = V(s * 0.41, y0, 0.72), V(s * 0.84, y0, 0.625)
    a_arm(c, 'Lower', s, low_in, low_out, 0.155, 0.035, (0.05, 0.062), 0)
    a_arm(c, 'Upper', s, up_in, up_out, 0.14, 0.042, (0.028, 0.036), 0)
    coilover(c, (s * 0.65, y0, 1.365), low_in.lerp(low_out, SHOCK_FOOT) + V(0, 0, 0.05), f'Link_{c}_Lower')

    rack, steer = V(s * 0.32, y0 - 0.17, 0.60), V(s * 0.86, y0 - 0.17, 0.60)
    rod = Part().rod(rack, steer, 0.015, 5, 'steel', 0)
    rod.lathe(rack, steer - rack, [(0, 0.036), (0.05, 0.03), (0.1, 0.036), (0.15, 0.018)], 6, 'black', 0, (False, True))
    rod.lathe(steer - V(0, 0, 0.025), (0, 0, 1), [(0, 0.024), (0.05, 0.024)], 6, 'steel', 1)
    rod.build(f'Link_{c}_TieRod', rack, steer, from_on='Chassis', to_on=f'Hub_{c}', stretch=1)

    k = Part()
    k.beam([low_out + V(0, 0, 0.02), V(s * 0.905, y0, HUB_Z), up_out - V(0, 0, 0.02)], [(0.07, 0.05), (0.13, 0.06), (0.06, 0.045)], 'metal', 0, side=(0, 1, 0))
    k.lathe(V(s * 0.885, y0, HUB_Z), (s, 0, 0), [(0, 0.045), (0.02, 0.06), (0.075, 0.06)], 8, 'steel', 1, (True, False))
    k.beam([V(s * 0.90, y0 - 0.05, 0.585), steer], [(0.05, 0.035), (0.035, 0.025)], 'metal', 0, side=(0, 0, 1))
    k.box(V(s * 0.96, y0 + 0.165, HUB_Z + 0.095), (0.085, 0.09, 0.15), 'red', 0)
    k.build(f'Knuckle_{c}', (s * 1.0, y0, HUB_Z), parent=O[f'Hub_{c}'])

    # ----- rear: live axle on trailing arms -----
    c = f'R{side}'
    y0 = REAR
    pivot, seat = V(s * 0.50, 0.70, 0.66), V(s * 0.66, y0 - 0.08, 0.51)
    arm = Part()
    at = pivot.lerp
    arm.beam([pivot, at(seat, 0.3), at(seat, 0.75) - V(0, 0, 0.012), at(seat, 1.04)],
             [(0.05, 0.06), (0.055, 0.1), (0.06, 0.13), (0.05, 0.07)], 'metal', 0, side=(1, 0, 0))
    arm.lathe(pivot - V(0.05, 0, 0), (1, 0, 0), [(0, 0.045), (0.1, 0.045)], 7, 'steel', 1)
    foot = at(seat, 0.8) + V(0, 0, 0.045)
    for q in (-1, 1):
        arm.box(foot + V(0, q * 0.047, 0), (0.055, 0.012, 0.09), 'metal', 0)
    arm.build(f'Link_{c}_Trail', pivot, seat, from_on='Chassis', to_on='Link_RearAxle', stretch=1)
    coilover(c, (s * 0.66, foot.y + 0.02, 1.36), foot, f'Link_{c}_Trail')

    a, b = V(s * 0.35, 0.84, 0.86), V(s * 0.10, y0 - 0.06, 0.745)
    up = Part().rod(a, b, 0.021, 6, 'metal', 0)
    for q in (a, b):
        up.lathe(q - V(0.03, 0, 0), (1, 0, 0), [(0, 0.034), (0.06, 0.034)], 6, 'steel', 1)
    up.build(f'Link_{c}_Upper', a, b, from_on='Chassis', to_on='Link_RearAxle', stretch=1)

    k = Part()
    k.lathe(V(s * 0.84, y0, HUB_Z), (s, 0, 0), [(0, 0.075), (0.03, 0.095), (0.1, 0.095)], 8, 'metal', 0, (True, False))
    k.box(V(s * 0.96, y0 + 0.165, HUB_Z + 0.095), (0.085, 0.09, 0.15), 'red', 0)
    k.build(f'Knuckle_{c}', (s * 1.0, y0, HUB_Z), parent=O[f'Hub_{c}'])

# The axle: one beam between the rear hubs, tilting as they do.
left, right = V(0.90, REAR, HUB_Z), V(-0.90, REAR, HUB_Z)
axle = Part()
axle.rod(left, right, 0.056, 8, 'metal', 0)
axle.lathe(V(0, REAR - 0.27, HUB_Z), (0, 1, 0), [(0, 0.05), (0.05, 0.06), (0.13, 0.125), (0.2, 0.165), (0.3, 0.165)], 10, 'metal', 0, (True, False))
axle.lathe(V(0, REAR + 0.03, HUB_Z), (0, 1, 0), [(0, 0.175), (0.03, 0.175), (0.09, 0.14), (0.13, 0.07)], 10, 'metal', 0, (False, True))
axle.lathe(V(0, REAR + 0.028, HUB_Z), (0, 1, 0), [(0, 0.182), (0.024, 0.182)], 10, 'steel', 1, (False, True))
axle.beam([V(0.62, REAR, 0.615), V(0.2, REAR, 0.745), V(-0.2, REAR, 0.745), V(-0.62, REAR, 0.615)], (0.03, 0.03), 'metal', 0, side=(0, 1, 0))
for s in (1, -1):
    axle.box(V(s * 0.66, REAR - 0.06, 0.545), (0.075, 0.1, 0.12), 'metal', 1)
    axle.box(V(s * 0.10, REAR - 0.05, 0.73), (0.075, 0.06, 0.07), 'metal', 1)
axle.build('Link_RearAxle', left, right, from_on='Hub_RL', to_on='Hub_RR', stretch=1)

a, b = V(0, 0.36, 0.78), V(0, REAR - 0.27, HUB_Z + 0.01)
prop = Part().lathe(a, b - a, [(0, 0.03), (0.05, 0.05), (0.08, 0.034), ((b - a).length - 0.08, 0.034), ((b - a).length - 0.05, 0.05), ((b - a).length, 0.03)], 7, 'steel', 1)
prop.build('Link_Driveshaft', a, b, from_on='Chassis', to_on='Link_RearAxle', stretch=1)

# ----- what it all bolts to -----
frame_part = Part()
for s in (1, -1):
    x = s * 0.355
    # The rails climb over the rear axle, which rises 29 cm at full squeeze.
    frame_part.beam([V(x, -1.74, 0.755), V(x, 0.84, 0.74), V(x, 1.14, 0.985), V(x, 2.02, 0.985), V(x, 2.36, 1.09)],
                    (0.075, 0.1), 'metal', 1, side=(1, 0, 0))
    frame_part.box(V(s * 0.43, 0.70, 0.675), (0.09, 0.11, 0.13), 'metal', 1)
    # Shock towers: against the inner wall of the wheel arch, both ends.
    for y in (FRONT, REAR - 0.08 - 0.2 * 0.77 + 0.02):
        for q in (-1, 1):
            frame_part.beam([V(s * 0.585, y + q * 0.045, 1.36), V(s * 0.70, y + q * 0.045, 1.362)], [(0.012, 0.15), (0.012, 0.075)], 'metal', 0, side=(0, 1, 0))
        frame_part.lathe(V(s * (0.65 if y == FRONT else 0.66), y - 0.062, 1.365), (0, 1, 0), [(0, 0.018), (0.124, 0.018)], 6, 'steel', 0)
    for q in (-1, 1):
        frame_part.box(V(s * 0.385, FRONT + q * 0.14, 0.745), (0.07, 0.1, 0.09), 'metal', 0)
for y, z in ((-0.62, 0.745), (0.62, 0.745), (1.98, 0.985)):
    frame_part.beam([V(-0.33, y, z), V(0.33, y, z)], (0.06, 0.07), 'metal', 1, side=(0, 1, 0))
frame_part.box(V(0, -0.1, 0.83), (0.36, 0.86, 0.32), 'metal', 2, bevel=0.06)  # gearbox
# Skid plate: a wedge from under the bumper to behind the front arms, which hinge on its sides.
def rib(x):
    return [V(x, y, z) for y, z in ((-2.33, 1.05), (-2.33, 1.0), (-1.80, 0.475), (-1.16, 0.445), (-0.86, 0.68), (-0.86, 0.72), (-1.95, 0.80))]
frame_part.loft([rib(-0.285), rib(0.285)], 'metal', 1)
for y, z in ((-2.12, 0.79), (-1.95, 0.62)):
    for x in (-0.2, 0.2):
        frame_part.box(V(x, y, z - 0.004), (0.035, 0.035, 0.016), 'steel', 0, turn=Matrix.Rotation(-0.785, 4, 'X'))
frame_part.build('Frame')

# ---------- roof lamps: closed bowls with a domed lens ----------
for i in range(5):
    x = -0.6 + 0.3 * i
    face = V(x, -0.64, 2.622)
    back = V(0, 1, 0)
    p = Part()
    p.lathe(face, back, [(0.015, 0.089), (0, 0.102), (0.046, 0.109), (0.108, 0.083), (0.152, 0.03)], 12, 'black', 0, (False, True))
    p.lathe(face, back, [(0.014, 0.09), (0.001, 0.05)], 12, 'white', 0, (False, True))
    p.beam([V(x, -0.56, 2.545), V(x, -0.485, 2.52)], [(0.05, 0.03), (0.07, 0.03)], 'metal', 0, side=(1, 0, 0))
    p.build(f'LightPod_{i}')

# ---------- mirrors: two struts on a plate on the pillar ----------
PILLAR = (0.078, 0.086)  # the sheet metal round the front cage tube: across, along


def on_pillar(s, z):
    t = (z - 1.82) / 0.609
    return V(s * (0.83 - 0.051 * t), -0.8 + 0.465 * t, z)


def cut_rect(w, h, k):
    return [(-w + k, -h), (w - k, -h), (w, -h + k), (w, h - k), (w - k, h), (-w + k, h), (-w, h - k), (-w, -h + k)]


for s, side in ((1, 'L'), (-1, 'R')):
    center = V(s * 1.15, -0.30, 1.935)
    turn = Matrix.Rotation(s * 0.24, 3, 'Z')
    put = lambda x, y, z: center + turn @ V(x, y, z)
    shell = Part()
    rings = [(-0.105, 0.075, 0.045, 0.03), (-0.075, 0.125, 0.074, 0.035), (0.02, 0.152, 0.094, 0.03), (0.06, 0.156, 0.097, 0.03), (0.066, 0.143, 0.084, 0.025), (0.052, 0.139, 0.08, 0.024)]
    shell.loft([[put(x, y, z) for x, z in cut_rect(w, h, k)] for y, w, h, k in rings], 'black', 0, (True, False))
    body = shell.build(f'Mirror_{side}', center, sharp=30)
    glass = Part()
    glass.add([put(x, 0.054, z) for x, z in cut_rect(0.14, 0.081, 0.024)], [tuple(range(8))], 'glass')
    glass.build(f'MirrorGlass_{side}', center, parent=body)

    arm = Part()
    socket = put(-s * 0.10, -0.085, 0)
    top, low = on_pillar(s, 2.07), on_pillar(s, 1.94)
    pillar = (top - low).normalized()
    # A plate bolted flat on the outside of the square pillar (ConceptCab) carries both struts.
    out = V(s, 0, 0)
    out = (out - pillar * out.dot(pillar)).normalized()
    across = pillar.cross(out)
    skin_at = PILLAR[0] / 2
    face = out * (skin_at + 0.010)
    arm.beam([low + out * (skin_at + 0.004) - pillar * 0.040, top + out * (skin_at + 0.004) + pillar * 0.040], (0.066, 0.014), 'metal', 1, side=across)
    for clamp, end in ((top, socket + V(0, 0, 0.032)), (low, socket - V(0, 0, 0.032))):
        foot = clamp + face
        arm.lathe(foot, end - foot, [(0, 0.021), (0.03, 0.019), (0.038, 0.0125)], 8, 'metal', 1, (False, False))
        arm.rod(foot, end, 0.0125, 8, 'black', 0)
    for at, way in ((top, 1), (low, -1)):
        for k in (-1, 1):
            arm.lathe(at + face + pillar * way * 0.028 + across * k * 0.022, out, [(0, 0.0085), (0.007, 0.0085)], 6, 'steel', 1, (False, True))
    arm.lathe(socket - V(0, 0, 0.055), (0, 0, 1), [(0, 0.022), (0.11, 0.022)], 7, 'steel', 1)
    arm.build(f'MirrorArm_{side}')

# ---------- cab: what the driver looks at ----------
cab = Part()
bpy.context.view_layer.update()
skin = bpy.data.objects['Body']
to_skin = skin.matrix_world.inverted()


def on_skin(start, d):
    hit, at, _, _ = skin.ray_cast(to_skin @ start, to_skin.to_3x3() @ d)
    assert hit, ('no body under', tuple(start))
    return skin.matrix_world @ at


def shoulder(x):
    return max(on_skin(V(x, y, 2.2), V(0, 0, -1)).z for y in (-0.84, -0.772, -0.70))


def flank(s, z):
    return max(abs(on_skin(V(s * 1.6, y, z), V(-s, 0, 0)).x) for y in (-0.83, -0.772, -0.71))


# Closes the gaps between dash, windshield edge and doors.
cab.box(V(0, -0.79, 1.795), (1.6, 0.07, 0.035), 'black', 1)
for s in (1, -1):
    cab.box(V(s * 0.815, -0.62, 1.683), (0.045, 0.31, 0.15), 'black', 1)
    # The pillar stands on a formed plate that lies on the cowl and folds down over the body's shoulder.
    section = [(x, max(1.826, shoulder(s * x)) if x < 0.80 else shoulder(s * x)) for x in (0.735, 0.79, 0.825, 0.855, 0.88)]
    section += [(flank(s, z), z) for z in (1.69,)]
    rings = []
    for i, (x, z) in enumerate(section):
        (xa, za), (xb, zb) = section[max(i - 1, 0)], section[min(i + 1, len(section) - 1)]
        n = V(s * (za - zb), 0, xb - xa).normalized()  # square to the skin
        at, w = V(s * x, -0.772, z), 0.078 if i < 5 else 0.062
        rings.append([at - n * 0.02 + V(0, -w, 0), at - n * 0.02 + V(0, w, 0), at + n * 0.007 + V(0, w, 0),
                      at + n * 0.013 + V(0, w - 0.008, 0), at + n * 0.013 + V(0, 0.008 - w, 0), at + n * 0.007 + V(0, -w, 0)])
    if s < 0:
        rings = [list(reversed(ring)) for ring in rings]
    cab.loft(rings, 'metal', 0)
    for q in (-1, 1):
        for x in (0.752, 0.868):
            z = max(1.826, shoulder(s * x)) if x < 0.80 else shoulder(s * x)
            n = V(0, 0, 1) if x < 0.80 else V(s * 0.6, 0, 0.8)
            cab.lathe(V(s * x, -0.772 + q * 0.056, z) + n * 0.01, n, [(0, 0.0115), (0.012, 0.0115)], 6, 'steel', 1, (False, True))
cab.box(V(0, -0.785, 1.83), (0.11, 0.12, 0.016), 'metal', 0)
# The needles are parts of their own: truck.js turns them with the speed and the revs. Modelled at zero,
# lower left; a full dial is GAUGE_SWEEP clockwise as the driver sees it.
GAUGE_SWEEP = math.radians(250)
# Backlit in truck.js (lightRoof), or the dials are black in the shade of the cab.
for lit, like in (('M_Dial_Mark', 'M_Paint_Black'), ('M_Dial_Red', 'M_Red')):
    bpy.data.materials[like].copy().name = lit
dial = V(0, 1, 0.36).normalized()
dial_up = (V(0, 0, 1) - dial * dial.z).normalized()
dial_right = V(-1, 0, 0)  # the driver looks along -Y


def on_dial(at, turn, radius, lift):
    a = -GAUGE_SWEEP / 2 + GAUGE_SWEEP * turn
    return at + dial * lift + (dial_up * math.cos(a) + dial_right * math.sin(a)) * radius


def finish(name, like, rough, metal, coat=None, sheen=None):
    m = bpy.data.materials[like].copy()
    m.name = name
    node = next(q for q in m.node_tree.nodes if q.type == 'BSDF_PRINCIPLED')
    for key, value in (('Roughness', rough), ('Metallic', metal), ('Coat Weight', coat), ('Sheen Weight', sheen)):
        if value is not None:
            node.inputs[key].default_value = value
    if sheen is not None:  # the glTF exporter drops the weight and writes only the tint
        node.inputs['Sheen Weight'].default_value = 1.0
        node.inputs['Sheen Tint'].default_value = (sheen, sheen, sheen, 1.0)


finish('M_Bezel', 'M_Metal_Dark', 0.62, 0.5)  # satin: polished ones flash in the sun
# One rounded housing for both dials, standing off the front edge of the dash (y -0.47) so nothing sinks in.
POD = V(0.4, -0.452, 1.884)  # high enough to clear the bottom of the screen in first person


def pod_ring(depth, grow, drop=0.0, n=7):
    pts = []
    for end in (1, -1):
        for k in range(n + 1):
            a = -math.pi / 2 + math.pi * k / n
            pts.append((end * (0.059 + (0.056 + grow) * math.cos(a)), end * math.sin(a) * (0.056 + grow)))
    return [POD + dial * depth + dial_right * -x + dial_up * z - V(0, 0, drop) for x, z in pts]


cab.loft([pod_ring(-0.15, -0.010, 0.03), pod_ring(-0.03, 0.0), pod_ring(0.010, 0.002), pod_ring(0.013, -0.001), pod_ring(0.012, -0.0045), pod_ring(0.0, -0.0055)],
         'black', 0, (False, False))
cab.loft([pod_ring(0.0, -0.0055)] * 1 + [pod_ring(0.0002, -0.007)], 'metal', 3, (False, True), 'M_Metal_Dark')

for x, name in ((0.4575, 'Speed'), (0.3425, 'Revs')):  # speed on the driver's left
    at = POD + V(x - 0.4, 0, 0)
    ring = 28
    cab.lathe(at, dial, [(0, 0.0485), (0.006, 0.048), (0.008, 0.0462), (0.0072, 0.0442), (0.002, 0.0432)], ring, 'steel', 1, (False, False), mat='M_Bezel')
    cab.lathe(at, dial, [(0.0018, 0.0436), (0.002, 0.043)], ring, 'black', 3, (False, True))
    # Marks: long ones with a short one between each. The last fifth of the revs is red.
    for i in range(19):
        t, major = i / 18, i % 2 == 0
        hot = name == 'Revs' and t > 0.8
        a, b = on_dial(at, t, 0.0325 if major else 0.0365, 0.0036), on_dial(at, t, 0.0408, 0.0036)
        w = (b - a).cross(dial).normalized() * (0.0014 if major else 0.0007)
        cab.add([a - w, a + w, b + w, b - w], [(0, 1, 2, 3)], 'red' if hot else 'white', 0, 'M_Dial_Red' if hot else 'M_Dial_Mark')
    n = Part()
    tail, end = on_dial(at, 0, -0.011, 0.0058), on_dial(at, 0, 0.0385, 0.0058)
    w = (end - tail).cross(dial).normalized()
    # A ridge down the middle catches the light.
    ridge = [tail + dial * 0.0012, end + dial * 0.0004]
    n.add([tail - w * 0.0026, end - w * 0.0007, ridge[1], ridge[0]], [(0, 1, 2, 3)], 'red', 0, 'M_Dial_Red')
    n.add([tail + w * 0.0026, end + w * 0.0007, ridge[1], ridge[0]], [(0, 1, 2, 3)], 'red', 0, 'M_Dial_Red')
    n.lathe(at + dial * 0.004, dial, [(0, 0.0068), (0.0036, 0.0064), (0.0048, 0.0045)], 14, 'steel', 2, (False, True))
    n.build(f'Gauge_{name}', at, at + dial)
for i in range(4):
    cab.box(V(-0.05 + i * 0.05, -0.55, 1.836), (0.024, 0.04, 0.018), 'red' if i == 0 else 'steel', 1)
# Grab rail for a passenger.
cab.beam([V(-0.62, -0.52, 1.82), V(-0.60, -0.50, 1.90), V(-0.24, -0.50, 1.90), V(-0.22, -0.52, 1.82)], (0.022, 0.022), 'metal', 0, side=(0, 1, 0))
cab.build('CabFittings')

# ---------- cargo ----------
RACK = 1.915
SPARE = V(0, 1.47, RACK)
rack = Part()
for y in (1.2, 1.76):
    rack.beam([V(-0.79, y, 1.80), V(-0.72, y, RACK - 0.024), V(0.72, y, RACK - 0.024), V(0.79, y, 1.80)], (0.045, 0.045), 'metal', 0, side=(0, 1, 0))
# One flat deck: the small load glides across it in turns (cargo.js).
rack.box(V(0, 0.71, 1.565), (1.46, 0.3, 0.15), 'black', 1)
rack.build('CargoRack')


def spare():
    """The road wheel itself, lying on its back, without the brake disc and the bolts nobody sees."""
    src = O['Wheel_FL']
    me = src.data.copy()
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(me)
    skip = [i for i, m in enumerate(me.materials) if m.name in ('M_Rotor', 'M_Bolt')]
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.material_index in skip], context='FACES')
    hub = O['Hub_FL'].matrix_world.translation
    lay = Matrix.Rotation(math.radians(4), 4, 'X') @ Matrix.Rotation(-math.pi / 2, 4, 'Y')
    bm.transform(Matrix.Translation((0, 0, 0.262)) @ lay @ Matrix.Translation(-hub) @ src.matrix_world)
    # Its underside lies on the rack: nobody sees it.
    bm.normal_update()
    under = [f for f in bm.faces if f.calc_center_median().z < 0.15 and (f.normal.z < -0.25 or f.calc_center_median().xy.length < 0.5)
             or f.material_index == list(me.materials).index(bpy.data.materials['M_Rim']) and f.calc_center_median().z < 0.3]
    bmesh.ops.delete(bm, geom=under, context='FACES')
    bm.to_mesh(me)
    bm.free()
    o = O.new('Cargo_Spare', me)
    bpy.context.scene.collection.objects.link(o)
    o.parent = CHASSIS
    o.matrix_basis = Matrix.Translation(SPARE)
    return o


tire = spare()
STRAP = (0.05, 0.009)
TOP = 0.262 + 0.252


def strap_over(name, points, on, side):
    bpy.context.view_layer.update()
    Part().beam(points, STRAP, 'orange', 0, side=side).build(name, on.matrix_world.translation, parent=on)


def bungee(name, rail, hook, on):
    rail, hook = Vector(rail), Vector(hook)
    p = Part().beam([rail, hook], STRAP, 'orange', 0, side=(0, 1, 0))
    p.box(rail + (hook - rail).normalized() * 0.05, (0.028, 0.065, 0.05), 'steel', 1)
    p.build(name, rail, hook, from_on='Chassis', to_on=on, stretch=1)


z = RACK + TOP
strap_over('SpareStrap', [V(-0.585, 1.47, z - 0.025), V(-0.45, 1.47, z + 0.012), V(0.45, 1.47, z + 0.012), V(0.585, 1.47, z - 0.025)], tire, (0, 1, 0))
Part().box(V(0.16, 1.47, z + 0.022), (0.09, 0.07, 0.024), 'steel', 1).build('SpareBuckle', SPARE, parent=tire)
bungee('Link_StrapSpare_L', (0.775, 1.47, 1.84), (0.583, 1.47, z - 0.024), 'Cargo_Spare')
bungee('Link_StrapSpare_R', (-0.775, 1.47, 1.84), (-0.583, 1.47, z - 0.024), 'Cargo_Spare')

# Hard case with a rolled tarp on top, a fuel can and a small ammo box, in front of the spare.
p = Part()
c = V(-0.34, 0.71, 1.64)
p.box(c + V(0, 0, 0.155), (0.6, 0.27, 0.31), 'sand', 0, bevel=0.025)
p.box(c + V(0, 0, 0.38), (0.615, 0.285, 0.13), 'sand', 1, bevel=0.03)
for x in (-0.17, 0.17):
    p.box(c + V(x, 0.146, 0.315), (0.05, 0.022, 0.08), 'steel', 0)
    p.box(c + V(x, 0, 0.225), (0.035, 0.29, 0.44), 'black', 0)
p.beam([c + V(-0.07, 0.14, 0.2), c + V(-0.06, 0.17, 0.2), c + V(0.06, 0.17, 0.2), c + V(0.07, 0.14, 0.2)], (0.02, 0.025), 'black', 0, side=(0, 0, 1))
case = p.build('Cargo_Case', c)

c = V(-0.34, 0.71, 2.087)
p = Part()
p.lathe(c + V(-0.29, 0, 0.088), (1, 0, 0), [(0, 0.055), (0.015, 0.09), (0.565, 0.09), (0.58, 0.055)], 9, 'olive', 0)
for x in (-0.18, 0.18):
    p.lathe(c + V(x - 0.022, 0, 0.088), (1, 0, 0), [(0, 0.094), (0.044, 0.094)], 9, 'orange', 0)
p.build('Cargo_Roll', c, on='Cargo_Case')

c = V(0.22, 0.71, 1.64)
p = Part()
p.box(c + V(0, 0, 0.215), (0.34, 0.17, 0.43), 'red', 0, bevel=0.03)
for k in (-1, 1):  # pressed cross on both faces
    for m in (-1, 1):
        p.beam([c + V(-0.11, k * 0.086, 0.215 - m * 0.13), c + V(0.11, k * 0.086, 0.215 + m * 0.13)], (0.028, 0.012), 'red', 1, side=(1, 0, -m))
p.beam([c + V(-0.12, 0, 0.42), c + V(-0.09, 0, 0.475), c + V(0.05, 0, 0.475), c + V(0.06, 0, 0.42)], (0.05, 0.022), 'red', 1, side=(0, 1, 0))
p.lathe(c + V(0.115, 0, 0.415), (0.25, 0, 1), [(0, 0.036), (0.05, 0.036), (0.055, 0.03)], 8, 'black', 0)
jerry = p.build('Cargo_Jerry', c)

c = V(0.565, 0.71, 1.64)
p = Part()
p.box(c + V(0, 0, 0.13), (0.25, 0.25, 0.26), 'olive', 0, bevel=0.018)
p.box(c + V(0, 0, 0.285), (0.265, 0.262, 0.06), 'olive', 1, bevel=0.018)
p.beam([c + V(-0.07, 0, 0.31), c + V(-0.06, 0, 0.35), c + V(0.06, 0, 0.35), c + V(0.07, 0, 0.31)], (0.03, 0.014), 'black', 0, side=(0, 1, 0))
p.box(c + V(0, 0.132, 0.225), (0.05, 0.02, 0.1), 'steel', 0)
p.build('Cargo_Ammo', c)

bungee('Link_StrapCase', (-0.775, 0.71, 1.80), (-0.645, 0.71, 2.04), 'Cargo_Case')
# Up the back of the can, out of the ammo box's way.
bungee('Link_StrapJerry', (0.22, 0.85, 1.645), (0.22, 0.806, 2.03), 'Cargo_Jerry')

# ---------- steering wheel: deep-dish rally wheel ----------
# Same place, tilt and size as the old one. In its own space the wheel lies in XZ, +Y points at the driver,
# who sees -X on the right.
finish('M_Suede', 'M_Seat', 0.94, 0.0, 0.0, 0.12)  # a little sheen, or it is a black hole in the shade; more looks lit
finish('M_Anodized', 'M_Metal_Dark', 0.34, 0.85)
finish('M_Gloss_Black', 'M_Plastic_Black', 0.12, 0.0)

RIM, TUBE, DISH = 0.1645, 0.0205, -0.034
wheel = Part()


def rim_at(a, b, r=TUBE):
    """a: round the wheel from the top. b: round the tube, 0 outward, 90 degrees at the driver."""
    d = V(math.sin(a), 0, math.cos(a))
    return d * (RIM + r * math.cos(b)) + V(0, 1, 0) * r * 0.94 * math.sin(b)


SEGS, SIDES = 36, 10
# Segment 0 sits across the top: that is the yellow center mark.
wheel.verts = [rim_at(math.tau * (i - 0.5) / SEGS, math.tau * j / SIDES) for i in range(SEGS) for j in range(SIDES)]
for i in range(SEGS):
    for j in range(SIDES):
        p, q = i * SIDES, (i + 1) % SEGS * SIDES
        wheel.faces.append((p + j, p + (j + 1) % SIDES, q + (j + 1) % SIDES, q + j))
        wheel.look.append(('M_Strap_Orange', swatch('yellow', 0)) if i == 0 else ('M_Suede', swatch('black', 0)))
# Running stitch round the inside of the rim, two to a segment so each lies flat on it.
for i in range(SEGS * 2):
    a, half_long = math.tau * (i / 2 - 0.25) / SEGS, 0.027
    b = math.radians(126)  # the middle of a flat of the tube
    n = (rim_at(a, b, 1) - rim_at(a, b, 0)).normalized()
    lift = TUBE * math.cos(math.pi / SIDES) + 0.0006
    p0, p1 = rim_at(a - half_long, b, lift), rim_at(a + half_long, b, lift)
    t = (p1 - p0).cross(n).normalized() * 0.00075
    wheel.add([p0 - t, p0 + t, p1 + t, p1 - t], [(0, 1, 2, 3)], 'steel', 1, 'M_Suede')

for turn in (90, 180, 270):
    a = math.radians(turn)
    out, side = V(math.sin(a), 0, math.cos(a)), V(math.cos(a), 0, -math.sin(a))
    # Plate from the hub to the rim, coming up out of the dish, wider at both ends.
    dish = lambda r: DISH * min(1.0, max(0.0, (0.142 - r) / 0.085))
    half = lambda r: 0.0165 + 0.55 * max(0.0, 0.062 - r) + 0.10 * max(0.0, r - 0.10)
    at = lambda r, x: out * r + side * x + V(0, dish(r), 0)
    for r0, r1, hole in ((0.040, 0.0835, 0.0), (0.0635, 0.0915, 0.0098), (0.0915, 0.1185, 0.0074)):
        if not hole:
            r1 = 0.0635
            wheel.add([at(r0, -half(r0)), at(r0, half(r0)), at(r1, half(r1)), at(r1, -half(r1))], [(0, 1, 2, 3)], 'metal', 1, 'M_Anodized')
        else:
            mid, n = (r0 + r1) / 2, 16
            edge, ring, deep = [], [], []
            for k in range(n):
                c, d = math.cos(math.tau * k / n), math.sin(math.tau * k / n)
                m = max(abs(c), abs(d))
                r = mid + c / m * (r1 - r0) / 2
                edge.append(at(r, d / m * half(r)))
                ring.append(at(mid + c * hole, d * hole))
                deep.append(ring[-1] - V(0, 0.0045, 0))
            wheel.add(edge + ring, [(k, (k + 1) % n, n + (k + 1) % n, n + k) for k in range(n)], 'metal', 1, 'M_Anodized')
            wheel.add(ring + deep, [(k, (k + 1) % n, n + (k + 1) % n, n + k) for k in range(n)], 'metal', 0, 'M_Anodized')
        for k in (-1, 1):
            e = [at(r0, k * half(r0)), at(r1, k * half(r1))]
            wheel.add(e + [v - V(0, 0.0045, 0) for v in e], [(0, 1, 3, 2)], 'metal', 0, 'M_Anodized')
    # Where the suede wraps down onto the spoke.
    rings = []
    for r, w, h in ((0.113, 0.0205, 0.0055), (0.117, 0.0225, 0.0085), (0.136, 0.026, 0.0125), (0.158, 0.040, 0.0165)):
        rings.append([out * r + side * w * x + V(0, dish(r) + h * y, 0) for x, y in
                      ((-1, -0.5), (-0.8, -1), (0.8, -1), (1, -0.5), (1, 0.5), (0.72, 1), (-0.72, 1), (-1, 0.5))])
    wheel.loft(rings, 'black', 0, (True, False), 'M_Suede')

front = V(0, 1, 0)
hub = lambda y: V(0, DISH + y, 0)


def turned(profile, sides, color, shade, mat, caps=(False, False), center=V(0, 0, 0)):
    side, up = V(1, 0, 0), V(0, 0, 1)
    wheel.loft([[hub(d) + center + (side * math.cos(math.tau * k / sides) + up * math.sin(math.tau * k / sides)) * q for k in range(sides)]
                for d, q in profile], color, shade, caps, mat)


turned([(-0.0045, 0.050), (0.0008, 0.050), (0.0016, 0.049), (0.0016, 0.036)], 20, 'metal', 1, 'M_Anodized')
turned([(0.0016, 0.0375), (0.0085, 0.0355), (0.0105, 0.032), (0.0085, 0.0285), (0.006, 0.0275)], 20, 'metal', 3, 'M_Anodized')
turned([(0.006, 0.0275), (0.0105, 0.0225), (0.0128, 0.012)], 16, 'black', 1, 'M_Gloss_Black', (False, True))
for k in range(6):
    a = math.tau * (k + 0.5) / 6
    turned([(0.0016, 0.0044), (0.0052, 0.0040), (0.0052, 0.0022), (0.003, 0.0022)], 7, 'steel', 0, 'M_Bolt', (False, True),
           V(math.sin(a), 0, math.cos(a)) * 0.0428)
# Behind it: spacer, quick release and the column into the dash.
turned([(-0.0045, 0.050), (-0.012, 0.036), (-0.040, 0.030)], 12, 'black', 1, 'M_Anodized')
turned([(-0.040, 0.034), (-0.056, 0.034), (-0.060, 0.022), (-0.266, 0.020)], 12, 'steel', 2, 'M_Anodized', (True, False))
made = wheel.build('SteeringWheelNew', sharp=42)
O['SteeringWheel'].data = made.data
O.remove(made)

# ---------- closer to the concept art ----------
def surface(names, p, d):
    """Where a ray first meets one of the named parts."""
    best = None
    for n in names:
        o = O[n]
        inv = o.matrix_world.inverted()
        hit, at, _, _ = o.ray_cast(inv @ Vector(p), (inv.to_3x3() @ Vector(d)).normalized())
        if hit:
            at = o.matrix_world @ at
            if best is None or (at - Vector(p)).length < (best - Vector(p)).length:
                best = at
    return best


def cut_doors():
    """Real doors: a gap cut into the body's thick side, right over the sill, with the door standing proud."""
    import bmesh
    body = O['Body']
    me = body.data
    me.materials.append(bpy.data.materials['M_Plastic_Black'])
    black = len(me.materials) - 1
    dark = Vector(swatch('black', 0))
    bm = bmesh.new()
    bm.from_mesh(me)
    uv = bm.loops.layers.uv.active
    to, back = body.matrix_world, body.matrix_world.inverted()
    # Seen from the side, (y, z). The rear edge carries on from the front edge of the cab's rear panel.
    line = [Vector(q) for q in ((-0.640, 1.95), (-0.600, 1.275), (-0.550, 1.215), (0.280, 1.215), (0.325, 1.265), (0.364, 1.95))]
    GAP, LIP, DEEP, PROUD = 0.022, 0.005, 0.028, 0.007

    def shifted(by):
        """The outline grown by `by`: (point, outward normal) of every stretch."""
        out = []
        for p, q in zip(line, line[1:]):
            d = (q - p).normalized()
            n = Vector((d.y, -d.x))
            n = n if n.dot(Vector((-0.13, 1.6)) - p) < 0 else -n
            out.append((p + n * by, q + n * by, n))
        return out

    def reach(p, edges):
        """How far (y, z) lies outside the outline."""
        return max((p - a).dot(n) for a, _, n in edges)

    door, rim = shifted(0), shifted(GAP)
    for s in (1, -1):
        side = lambda f: (lambda c: s * c.x > 0.824 and c.z > 1.12)(to @ f.calc_center_median())  # not the inner wall
        flat = lambda v: Vector((to @ v.co).yz)
        for edges in (door, rim):
            for a, b, n in edges:
                d = (b - a).normalized()
                near = []
                for f in bm.faces:
                    if not side(f):
                        continue
                    along = [(flat(v) - a).dot(d) for v in f.verts]
                    if max(along) > -0.03 and min(along) < (b - a).length + 0.03:
                        near.append(f)
                geom = near + list({e for f in near for e in f.edges}) + list({v for f in near for v in f.verts})
                n3 = (back.to_3x3() @ Vector((0, n.x, n.y))).normalized()
                bmesh.ops.bisect_plane(bm, geom=geom, dist=1e-5, plane_co=back @ Vector((0, a.x, a.y)), plane_no=n3)
        middle = lambda f: Vector((to @ f.calc_center_median()).yz)
        inner = {v for f in bm.faces if side(f) and reach(middle(f), door) < 0 for v in f.verts if s * (to @ v.co).x > 0.83 and (to @ v.co).z > 1.16}
        gap = [f for f in bm.faces if side(f) and reach(middle(f), door) > 0 and reach(middle(f), rim) < 0]
        for v in inner:
            v.co += back.to_3x3() @ Vector((s * PROUD, 0, 0))
        bmesh.ops.inset_region(bm, faces=gap, thickness=LIP, depth=-LIP, use_even_offset=True, use_boundary=True)
        for e in {e for f in gap for e in f.edges}:
            e.smooth = len([f for f in e.link_faces if f in set(gap)]) == 2
        before = set(bm.faces) - set(gap)
        new = bmesh.ops.extrude_face_region(bm, geom=gap)['geom']
        for v in (g for g in new if isinstance(g, bmesh.types.BMVert)):
            v.co += back.to_3x3() @ Vector((-s * DEEP, 0, 0))
        bmesh.ops.delete(bm, geom=[f for f in gap if f.is_valid], context='FACES')
        for f in bm.faces:
            if f not in before:
                f.material_index, f.smooth = black, False
                for l in f.loops:
                    l[uv].uv = dark
    print('DOORS', sum(f.material_index == black for f in bm.faces), 'faces in the gaps, open edges:', sum(not e.is_manifold for e in bm.edges))
    bm.to_mesh(me)
    bm.free()
    me.update()


cut_doors()
trim = Part()
for s in (1, -1):
    # Side steps under the doors, hung from the frame.
    x = s * 0.80
    trim.beam([V(x, -0.60, 0.985), V(x, 0.74, 0.985)], (0.15, 0.07), 'metal', 1, side=(1, 0, 0))
    trim.beam([V(x + s * 0.01, -0.54, 1.024), V(x + s * 0.01, 0.68, 1.024)], (0.10, 0.012), 'black', 0, side=(1, 0, 0))
    for y in (-0.42, 0.56):
        trim.beam([V(s * 0.36, y, 0.76), V(s * 0.76, y, 0.97)], (0.05, 0.05), 'metal', 1, side=(0, 1, 0))
    # Rivets on the flares.
    for y0, names in ((FRONT, f"Flare_F{'L' if s > 0 else 'R'}"), (REAR, f"Flare_R{'L' if s > 0 else 'R'}")):
        for ang in (35, 70, 110, 145):
            q = V(0, y0 - 0.60 * math.cos(math.radians(ang)), 0.90 + 0.585 * math.sin(math.radians(ang)))
            hit = surface([names], (s * 1.6, q.y, q.z), (-s, 0, 0))
            if hit:
                trim.lathe(hit - V(s * 0.004, 0, 0), (s, 0, 0), [(0, 0.013), (0.011, 0.009)], 5, 'steel', 2, (False, True))
    # Bow shackles with their pin, front and rear.
    for y, out in ((-2.50, -1), (2.555, 1)):
        c = V(s * 0.48, y, 1.115)
        bow = [c + V(x, out * dy, dz) for x, dy, dz in ((0.034, 0.02, 0), (0.034, 0.035, -0.035), (0.05, 0.05, -0.075), (0.035, 0.062, -0.115),
                                                        (-0.035, 0.062, -0.115), (-0.05, 0.05, -0.075), (-0.034, 0.035, -0.035), (-0.034, 0.02, 0))]
        trim.beam(bow, (0.02, 0.02), 'pink', 0, side=(0, 1, 0))
        trim.rod(c + V(-0.055, out * 0.02, 0), c + V(0.055, out * 0.02, 0), 0.013, 5, 'pink', 1, (True, True))
        trim.box(c + V(0, out * 0.008, 0.005), (0.038, 0.05, 0.055), 'metal', 0)
for i in range(3):  # grille slats behind the hoop
    trim.beam([V(-0.52, -2.392, 1.365 + i * 0.065), V(0.52, -2.392, 1.365 + i * 0.065)], (0.014, 0.022), 'metal', 1, side=(0, 1, 0))
trim.build('ConceptTrim')

# The cab shell and the square headlights, approved by the user on 2026-12-22.
# Sheet metal cab round the cage.
cabin = Part()


def trimmed(first, inner, corners=4, cap=None):
    """Black trim on the faces that look into the cab, as counted round the tube, from face number first on."""
    count = (len(cabin.faces) - first - 2) // corners * corners
    for f in range(first, len(cabin.faces)):
        k = f - first
        if (k < count and k % corners in inner) or (k >= count and k - count == cap):
            cabin.look[f] = ('M_Plastic_Black', swatch('black', 0))


ahead = V(0, -0.006, 0)
for s in (1, -1):
    inside = 3 if s > 0 else 1
    first = len(cabin.faces)
    cabin.beam([on_pillar(s, 1.735) + ahead, on_pillar(s, 2.43) + ahead, V(s * 0.777, -0.20, 2.54)], [PILLAR, PILLAR, (0.086, 0.09)], 'yellow', 0, side=(1, 0, 0))
    trimmed(first, (0, inside))
    first = len(cabin.faces)
    cabin.beam([V(s * 0.777, -0.24, 2.54), V(s * 0.777, 0.50, 2.535)], (0.092, 0.095), 'yellow', 0, side=(1, 0, 0))
    trimmed(first, (0, inside))
    side = lambda x: [V(s * (x + (0.03 if z < 2 else 0)), y, z) for y, z in ((0.37, 1.755), (0.385, 2.56), (0.60, 2.50), (1.04, 1.99), (1.10, 1.755))]
    first = len(cabin.faces)
    cabin.loft([side(0.765), side(0.815)], 'yellow', 0)
    trimmed(first, (), 5, 0)
first = len(cabin.faces)
cabin.beam([V(-0.80, -0.285, 2.528), V(0.80, -0.285, 2.528)], (0.19, 0.075), 'yellow', 0, side=(0, 1, 0))
trimmed(first, (1, 2))
cabin.build('ConceptCab')

# Square headlights with amber corners, and the light bar up in the hoop.
for o in [o for o in O if o.name.startswith(('Headlight', 'DRL'))]:
    O.remove(o)
for n in ('LEDBar', 'LEDBarHousing'):
    m = O[n].matrix_basis.copy()
    O[n].matrix_basis = Matrix.Translation((0, -0.055, 0.225)) @ m @ Matrix.Diagonal((0.86, 1, 1, 1))

# Front bumper as in the concept art: a short folded plate no wider than the grille, and slim arms that
# sweep back under the headlights to the flares. The two light bar posts are the old ones.
for n in ('BumperF', 'BumperF_Hoop', 'BumperWing_L', 'BumperWing_R'):
    O.remove(O[n])
bumper = Part()


def fold(x, back, top=1.30, low=1.05):
    """Cross-section of the plate at x, its face moved back towards the ends."""
    return [V(x, y, z) for y, z in ((-2.28, low), (-2.425 + back, low), (-2.50 + back, 1.115), (-2.50 + back, top - 0.028), (-2.472 + back, top), (-2.28, top))]


bumper.loft([fold(-0.635, 0.085, 1.30, 1.10), fold(-0.53, 0), fold(0.53, 0), fold(0.635, 0.085, 1.30, 1.10)], 'metal', 1)
for s in (1, -1):
    bumper.beam([V(s * 0.60, -2.395, 1.235), V(s * 0.755, -2.375, 1.243), V(s * 0.875, -2.235, 1.254), V(s * 0.970, -2.085, 1.262)],
                [(0.07, 0.115), (0.066, 0.095), (0.06, 0.075), (0.05, 0.06)], 'metal', 1, side=(s * 0.6, -0.8, 0))
    # Slots in the face, and the bolts that hold the plate.
    face = lambda y: [V(s * x, y, z) for x, z in ((0.06, 1.185), (0.25, 1.185), (0.285, 1.225), (0.095, 1.225))]
    bumper.loft([face(-2.49), face(-2.503)], 'black', 0)
    for z in (1.155, 1.245):
        bumper.lathe(V(s * 0.585, -2.452, z), (s * 0.6, -0.8, 0), [(0, 0.014), (0.010, 0.012)], 6, 'steel', 2, (False, True))
bumper.build('BumperF', sharp=18)
# The hoop round the light bar.
hoop = Part()
path = [V(-0.565, -2.42, 1.285), V(-0.545, -2.475, 1.40), V(-0.525, -2.505, 1.455), V(-0.485, -2.522, 1.492), V(-0.43, -2.527, 1.505)]
path += [V(-p.x, p.y, p.z) for p in reversed(path)]
rings = []
for i, p in enumerate(path):
    d = (path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).normalized()
    u = (V(0, 1, 0) - d * d.y).normalized()
    w = d.cross(u)
    rings.append([p + (u * math.cos(a) + w * math.sin(a)) * 0.031 for a in (math.tau * k / 8 for k in range(8))])
hoop.loft(rings, 'metal', 1, (False, False))
hoop.build('BumperF_Hoop', sharp=60)
# Headlights that lie on the body and wrap round its corner. Points on the body's skin, from above.
for s, side in ((1, 'L'), (-1, 'R')):
    p = Part()

    def panel(skin, half, out, color, mat=None):
        rings = []
        for i, (x, y) in enumerate(skin):
            ax, ay = skin[max(i - 1, 0)]
            bx, by = skin[min(i + 1, len(skin) - 1)]
            n = V(by - ay, ax - bx, 0).normalized()
            rings.append([V(s * (x + n.x * o), y + n.y * o, 1.507 + q * half) for o, q in ((-0.02, -1), (out, -1), (out, 1), (-0.02, 1))])
        p.loft(rings, color, 0, mat=mat)
    panel([(0.63, -2.36), (0.735, -2.36), (0.765, -2.342), (0.80, -2.289), (0.85, -2.196), (0.90, -2.092)], 0.092, 0.014, 'black')
    panel([(0.652, -2.36), (0.735, -2.36), (0.765, -2.342), (0.80, -2.289), (0.838, -2.219)], 0.068, 0.020, 'white', 'M_Headlight')
    panel([(0.849, -2.198), (0.888, -2.117)], 0.068, 0.020, 'orange')
    p.build(f'Headlight_{side}')

# ---------- tail lamps that wrap round the rear corners ----------
# A black frame and a smoked red lens that lie on the body's skin, with raised bars: tail lamps at the top and
# bottom, brake lamps between them, and the reverse lamp in the middle. truck.js lights each kind by its name.
for o in [o for o in O if o.name.startswith(('Taillight', 'BrakeLight', 'ReverseLight'))]:
    O.remove(o)
LAMP_LOW, LAMP_HIGH = 1.352, 1.688


def lamp_skin(z, count=64):
    """The body's outline round the left rear corner at height z: (x, y), evenly spaced, and its length."""
    core = V(0.70, 2.17, z)
    pts = [V(0.689, 2.30, z)]
    for i in range(40):  # rays that fan out from inside the corner
        a = math.radians(88 - 118 * i / 39)
        d = V(math.cos(a), math.sin(a), 0)
        hit = surface(['Body'], core + d * 0.6, -d)
        if hit and hit.x > pts[-1].x + 1e-4:
            pts.append(hit)
    run = [0.0]
    for a, b in zip(pts, pts[1:]):
        run.append(run[-1] + (b - a).length)
    at = np.linspace(0, run[-1], count)
    return np.interp(at, run, [p.x for p in pts]), np.interp(at, run, [p.y for p in pts]), run[-1]


LAMP_ROWS = [(z, *lamp_skin(z)) for z in np.linspace(LAMP_LOW, LAMP_HIGH, 9)]


def on_lamp(s, u, z, out):
    """The point u meters round the corner from the tailgate, at height z, `out` off the body."""
    def at(u):
        rows = [(np.interp(u, np.linspace(0, n, len(x)), x), np.interp(u, np.linspace(0, n, len(x)), y)) for _, x, y, n in LAMP_ROWS]
        return [np.interp(z, [r[0] for r in LAMP_ROWS], [q[k] for q in rows]) for k in (0, 1)]
    (x, y), (ax, ay), (bx, by) = at(u), at(max(u - 0.02, 0)), at(u + 0.02)
    n = V(ay - by, bx - ax, 0).normalized()
    n = n if n.y + n.x > 0 else -n
    return V(s * (x + n.x * out), y + n.y * out, z)


def lamp_edges(u, inset):
    """Bottom and top of the lamp: it gets a little lower towards its front end, and its corners are cut."""
    t = u / LAMP_LONG
    cut = 0.020 * max(0, 1 - (u - inset) / 0.016) + 0.026 * max(0, 1 - (LAMP_LONG - inset - u) / 0.024)
    return LAMP_LOW + 0.030 * t * t + inset + cut, LAMP_HIGH - 0.045 * t * t - inset - cut


LAMP_LONG = 0.292
# Close together round the corner itself, far apart where the body is nearly flat.
LAMP_COLUMNS = (0.016, 0.06, 0.105, 0.124, 0.143, 0.162, 0.185, 0.225, LAMP_LONG - 0.024)
for s, side in ((1, 'L'), (-1, 'R')):
    def slab(p, us, low, high, outs, color, shade=0, mat=None):
        """outs: (share of the height, distance off the body) from the bottom edge to the top one."""
        p.loft([[on_lamp(s, u, low(u) + (high(u) - low(u)) * q, o) for q, o in outs] for u in us], color, shade, mat=mat)

    def bar(p, low, high, first, last, out, color, shade=0, mat=None):
        us = [first] + [u for u in LAMP_COLUMNS if first + 0.012 < u < last - 0.012] + [last]
        # Bars lean with the lens, which gets lower towards the front.
        share = lambda z: (z - LAMP_LOW) / (LAMP_HIGH - LAMP_LOW)
        level = lambda z, u: LAMP_LOW + 0.030 * (u / LAMP_LONG) ** 2 + share(z) * (LAMP_HIGH - LAMP_LOW - 0.075 * (u / LAMP_LONG) ** 2)
        slab(p, us, lambda u: level(low, u), lambda u: level(high, u), [(0, 0.012), (0.10, out), (0.90, out), (1, 0.012)], color, shade, mat)

    p = Part()
    slab(p, (0, *LAMP_COLUMNS, LAMP_LONG), lambda u: lamp_edges(u, 0)[0], lambda u: lamp_edges(u, 0)[1],
         [(0, -0.025), (0, 0.012), (0.03, 0.018), (0.97, 0.018), (1, 0.012), (1, -0.025)], 'black', 0)
    slab(p, (0.011, *LAMP_COLUMNS, LAMP_LONG - 0.011), lambda u: lamp_edges(u, 0.011)[0], lambda u: lamp_edges(u, 0.011)[1],
         [(0, 0.010), (0.04, 0.023), (0.3, 0.027), (0.7, 0.027), (0.96, 0.023), (1, 0.010)], 'red', 3, 'M_Red')
    p.build(f'TaillightHousing_{side}')

    END = LAMP_LONG - 0.030
    p = Part()
    for low, high in ((1.632, 1.660), (1.590, 1.618), (1.422, 1.450), (1.380, 1.408)):
        bar(p, low, high, 0.024, END, 0.034, 'red', 0, 'M_TailLight')
    p.build(f'Taillight_{side}')
    p = Part()
    for low, high in ((1.548, 1.576), (1.464, 1.492)):
        bar(p, low, high, 0.024, END, 0.034, 'red', 0, 'M_Brake')
    p.build(f'BrakeLight_{side}')
    p = Part()
    bar(p, 1.504, 1.536, 0.024, 0.105, 0.034, 'white', 0, 'M_Reverse')
    p.build(f'ReverseLight_{side}')

# ---------- exhaust: one pipe a side, from the gearbox over the axle and out under the rear bumper ----------
# The origin of each part is the middle of its mouth: truck.js lights the flames there.
finish('M_Exhaust', 'M_Metal_Dark', 0.36, 0.9)
MOUTH = 0.056
for s, side in ((1, 'L'), (-1, 'R')):
    p = Part()

    def tube(points, sides, color, shade):
        """Round pipe through (place, radius)."""
        rings = []
        for i, (at, radius) in enumerate(points):
            d = (points[min(i + 1, len(points) - 1)][0] - points[max(i - 1, 0)][0]).normalized()
            a, b = frame(d)
            rings.append([at + (a * math.cos(t) + b * math.sin(t)) * radius for t in (math.tau * k / sides for k in range(sides))])
        p.loft(rings, color, shade, (False, False), 'M_Exhaust')

    # Outside the frame rail and as high as the floor allows: the axle comes up 29 cm under it.
    tube([(V(s * 0.15, 0.22, 0.87), 0.034), (V(s * 0.34, 0.42, 0.90), 0.034), (V(s * 0.47, 0.72, 0.965), 0.034), (V(s * 0.47, 0.98, 1.02), 0.034),
          (V(s * 0.475, 1.64, 1.02), 0.034), (V(s * 0.555, 1.80, 0.985), 0.034)], 6, 'steel', 1)
    silencer = V(s * 0.555, 1.78, 0.98)
    p.lathe(silencer, (0, 1, 0), [(0, 0.038), (0.025, 0.066), (0.335, 0.066), (0.36, 0.040)], 10, 'steel', 2, (False, False), mat='M_Exhaust')
    mouth = V(s * 0.62, 2.70, 0.978)
    tube([(V(s * 0.555, 2.13, 0.98), 0.036), (V(s * 0.60, 2.30, 0.976), 0.036), (V(s * 0.62, 2.42, 0.976), 0.036)], 8, 'steel', 1)
    # The tip: a wider sleeve, cut at a slant, open and sooty inside.
    slant = lambda y, radius: [mouth + V(math.cos(t) * radius, y + (0.30 * math.sin(t) * radius if y > -0.2 else 0), math.sin(t) * radius) for t in (math.tau * k / 12 for k in range(12))]
    p.loft([slant(-0.31, 0.037), slant(-0.29, MOUTH), slant(0, MOUTH)], 'steel', 0, (False, False), 'M_Exhaust')
    p.loft([slant(0, MOUTH), slant(0.004, MOUTH - 0.004), slant(0, MOUTH - 0.008)], 'steel', 3, (False, False), 'M_Exhaust')
    p.loft([slant(0, MOUTH - 0.008), slant(-0.15, MOUTH - 0.010)], 'black', 0, (False, True))
    p.build(f'Exhaust_{side}', mouth)

# ---------- antenna: at the back corner of the roof on the passenger side, as in the concept art ----------
# Four stretches, each hung on the one below, so antenna.js can bend it like a whip.
for n in ('Antenna', 'AntennaBase'):
    O.remove(O[n])
foot = V(-0.565, 0.40, 2.586)
Part().lathe(foot, (0, 0, 1), [(0, 0.034), (0.012, 0.034), (0.020, 0.022), (0.030, 0.022)], 8, 'metal', 0, (False, True)) \
    .lathe(foot, (0, 0, 1), [(0.030, 0.016), (0.075, 0.014)], 8, 'black', 0, (False, True)).build('AntennaBase')
WHIP, START = 0.80, 0.060
thick = lambda t: 0.0115 - 0.0045 * t
below = CHASSIS
for i in range(4):
    a, b = i / 4, (i + 1) / 4
    at = foot + V(0, 0, START + WHIP * a)
    p = Part()
    p.lathe(at, (0, 0, 1), [(-0.004 if i else 0, thick(a)), (WHIP / 4, thick(b))], 6, 'black', 0, (False, False))
    if i == 3:  # the knob on the tip
        p.lathe(at + V(0, 0, WHIP / 4 - 0.004), (0, 0, 1), [(0, 0.008), (0.006, 0.016), (0.022, 0.016), (0.030, 0.008)], 6, 'black', 0, (True, True))
    below = p.build(f'Whip_{i + 1}', at, parent=below)

# ---------- flat areas that carry more triangles than they show ----------
if '--fast' not in sys.argv:
    import bmesh
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from uv_safe_decimate import decimate
    for name, tol in [(f'Flare_{c}', 0.003) for c in ('FL', 'FR', 'RL', 'RR')] + [('BedRail_L', 0.003), ('BedRail_R', 0.003)]:
        bm = bmesh.new()
        bm.from_mesh(O[name].data)
        bmesh.ops.triangulate(bm, faces=bm.faces)
        bm.to_mesh(O[name].data)
        bm.free()
        decimate(O[name], tol, 12.0, uv_tol=0.001)

# ---------- save and export ----------
paint_swatches()
total = 0
for o in O:
    if o.type == 'MESH':
        o.data.calc_loop_triangles()
        total += len(o.data.loop_triangles)
print('TRIANGLES', total, 'was 42406')
if True:
    bpy.ops.wm.save_as_mainfile(filepath=V2, copy=not bpy.app.background)
    for o in O:
        o.select_set(o.type in ('MESH', 'EMPTY'))
    if '--fast' not in sys.argv:
        bpy.ops.export_scene.gltf(filepath=os.path.join(ROOT, 'public', 'baja_truck.glb'), export_format='GLB', use_selection=True,
                                  export_extras=True, export_apply=True, export_lights=False, export_cameras=False, export_animations=False)
