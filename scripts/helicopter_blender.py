"""Builds the TV helicopter, a stylized Eurocopter EC120 (H120), into public/models/helicopter.glb.

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python scripts/helicopter_blender.py

Also writes originals/helicopter.blend. With `-- <folder>` it renders check pictures there too.

The shape is traced from the user's concept art: every (x, y) pair below is a pixel in the side view, and PX is
the size of one in meters. Hull, engine cowling and fin are smooth surfaces given by a formula. Windows, door
seams and stripes are outlines drawn on them, and the mesh is cut along those outlines, so the paint needs no
texture and every edge stays sharp up close.

The file is in meters, centered as src/helicopter.js flies it. Blender: nose -X, up Z, port side -Y.
Nodes the game looks for:
  Body         everything that stays put. Its material "Glass" is see-through, and "Lamp..." ones glow
  MainRotor    the hub, turning; the blurred blades are a disc the game adds here
  TailRotor    the fan in the fin
  GimbalPan    turns about its own up axis
  GimbalTilt   child of it; pitches about the side to side axis. The lens looks along -X
  GimbalLens   child of that, at the front glass
  PilotSeat    on the cushion of the pilot's seat, where the game seats him
"""
import math
import os
import re
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import delaunay_2d_cdt

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, '..')
OUT = os.path.join(ROOT, 'public', 'models', 'helicopter.glb')
BLEND = os.path.join(ROOT, 'originals', 'helicopter.blend')

# Meters per pixel, the rotor hub in the picture, and where it sits in the game.
PX = 0.0094
HUB_PX = (788, 190)
HUB_AT = Vector((-0.615, 0, 2.6))

palette = open(os.path.join(ROOT, 'src', 'palette.js')).read()


def shade(name):
    if isinstance(name, int):
        value = name
    else:
        value = int(re.search(rf'export const {name} = 0x([0-9a-f]{{6}})', palette).group(1), 16)
    rgb = [(value >> s & 255) / 255 for s in (16, 8, 0)]
    return (*(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb), 1.0)


# name: color, roughness, metalness, and how much of each of red, green and blue is kept. The palette's red
# turns orange in the low sun on something this big and close, so it goes on deeper here.
RED_KEEP = (0.62, 0.45, 0.6)
PAINTS = {
    'Red': ('RED', 0.36, 0.0, RED_KEEP),
    'White': ('CREAM', 0.4, 0.0, (0.94, 0.9, 0.86)),
    # Panel gaps, in the shade of the paint they run through.
    'RedGap': ('RED', 0.7, 0.0, (0.2, 0.12, 0.16)),
    'WhiteGap': ('CREAM', 0.7, 0.0, (0.3, 0.25, 0.21)),
    'Glass': (0x323c46, 0.24, 0.0),
    'Tint': (0x1b2028, 0.24, 0.0),
    'Seal': (0x17181a, 0.6, 0.0),
    'Metal': (0x37363c, 0.45, 0.15),
    'Black': (0x1d1e20, 0.42, 0.1),
    'Steel': (0x8b8f94, 0.38, 0.6),
    'Burnt': (0x3a3532, 0.5, 0.5),
    'Hole': (0x0a0a0b, 0.9, 0.0),
    'Yellow': ('YELLOW', 0.45, 0.0),
    'Lining': (0x4a4744, 0.85, 0.0),
    'Floor': (0x2b2a2c, 0.9, 0.0),
    'Dash': (0x232329, 0.7, 0.0),
    'Screen': (0x2f6f8f, 0.3, 0.0),
    'Seat': ('ORANGE_FADED', 0.8, 0.0, (0.46, 0.66, 0.95)),
    'SeatDark': ('ORANGE_FADED', 0.8, 0.0, (0.3, 0.42, 0.62)),
    'Lens': (0x0c1a33, 0.03, 0.0),
    'LampRed': (0xff2a20, 0.2, 0.0),
    'LampGreen': (0x2fd36a, 0.2, 0.0),
    'LampAmber': (0xffb040, 0.2, 0.0),
    'LampWhite': (0xfdfaf0, 0.15, 0.0),
}

bpy.ops.wm.read_homefile(use_empty=True)
scene = bpy.context.scene

MATS = {}
for name, (tone, rough, metal, *keep) in PAINTS.items():
    rgba = [c * k for c, k in zip(shade(tone), (*(keep[0] if keep else (1, 1, 1)), 1))]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.use_backface_culling = True
    bsdf = m.node_tree.nodes['Principled BSDF']
    bsdf.inputs['Base Color'].default_value = rgba
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metal
    m.diffuse_color = rgba
    MATS[name] = m


def meters(p):
    """From traced pixels (x right, y to starboard, z up, so picture rows are negative) to meters."""
    return Vector(((p[0] - HUB_PX[0]) * PX + HUB_AT.x, p[1] * PX, (p[2] + HUB_PX[1]) * PX + HUB_AT.z))


def at(x, row, y=0.0):
    """A pixel of the side view, y pixels off the middle, in meters."""
    return meters((x, y, -row))


# ---------------------------------------------------------------- curves

def pchip(xs, ys):
    """A smooth line through the points that never overshoots them. Returns f(x) -> value, slope."""
    xs, ys = np.asarray(xs, float), np.asarray(ys, float)
    h, d = np.diff(xs), np.diff(ys) / np.diff(xs)
    m = np.zeros(len(xs))
    for i in range(1, len(xs) - 1):
        if d[i - 1] * d[i] > 0:
            a, b = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
            m[i] = (a + b) / (a / d[i - 1] + b / d[i])
    m[0], m[-1] = d[0], d[-1]

    def f(x):
        x = min(max(x, xs[0]), xs[-1])
        i = min(max(int(np.searchsorted(xs, x)) - 1, 0), len(h) - 1)
        t = (x - xs[i]) / h[i]
        t2, t3 = t * t, t * t * t
        value = ((2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h[i] * m[i]
                 + (3 * t2 - 2 * t3) * ys[i + 1] + (t3 - t2) * h[i] * m[i + 1])
        slope = ((6 * t2 - 6 * t) * (ys[i] - ys[i + 1]) / h[i] + (3 * t2 - 4 * t + 1) * m[i] + (3 * t2 - 2 * t) * m[i + 1])
        return value, slope
    return f


def spline(points, closed=False, step=3.0):
    """Catmull-Rom through 3D points. A point given as (p, True) is a sharp corner."""
    pts = [np.asarray(p[0] if isinstance(p, tuple) and len(p) == 2 else p, float) for p in points]
    sharp = [isinstance(p, tuple) and len(p) == 2 and p[1] for p in points]
    n = len(pts)
    out = []
    for i in range(n if closed else n - 1):
        j = (i + 1) % n
        p1, p2 = pts[i], pts[j]
        p0 = pts[(i - 1) % n] if (closed or i > 0) and not sharp[i] else 2 * p1 - p2
        p3 = pts[(j + 1) % n] if (closed or j < n - 1) and not sharp[j] else 2 * p2 - p1
        # Centripetal, so uneven points don't make loops.
        t1 = max(np.linalg.norm(p1 - p0), 1e-6) ** 0.5
        t2 = t1 + max(np.linalg.norm(p2 - p1), 1e-6) ** 0.5
        t3 = t2 + max(np.linalg.norm(p3 - p2), 1e-6) ** 0.5
        count = max(1, int(np.ceil(np.linalg.norm(p2 - p1) / step)))
        for k in range(count):
            t = t1 + (t2 - t1) * k / count
            a1 = (t1 - t) / t1 * p0 + t / t1 * p1
            a2 = (t2 - t) / (t2 - t1) * p1 + (t - t1) / (t2 - t1) * p2
            a3 = (t3 - t) / (t3 - t2) * p2 + (t - t2) / (t3 - t2) * p3
            b1 = (t2 - t) / t2 * a1 + t / t2 * a2
            b2 = (t3 - t) / (t3 - t1) * a2 + (t - t1) / (t3 - t1) * a3
            out.append((t2 - t) / (t2 - t1) * b1 + (t - t1) / (t2 - t1) * b2)
    if not closed:
        out.append(pts[-1])
    return out


def thin(line, closed, tolerance, longest=70.0):
    """Drops the points a curve can do without (Douglas-Peucker)."""
    pts = [np.asarray(p, float) for p in line]
    if closed:
        far = max(range(len(pts)), key=lambda i: np.linalg.norm(pts[i] - pts[0]))
        return thin(pts[:far + 1], False, tolerance, longest)[:-1] + thin(pts[far:] + pts[:1], False, tolerance, longest)[:-1]

    def cut(a, b):
        way = pts[b] - pts[a]
        length = np.linalg.norm(way)
        if b - a < 2:
            return []
        block = np.array(pts[a + 1:b]) - pts[a]
        if length > 1e-9:
            along = np.clip(block @ way / length ** 2, 0, 1)
            off = np.linalg.norm(block - along[:, None] * way, axis=1)
        else:
            off = np.linalg.norm(block, axis=1)
        k = int(np.argmax(off))
        if off[k] < tolerance:
            if length < longest:
                return []
            k = (b - a) // 2 - 1
        k += a + 1
        return cut(a, k) + [k] + cut(k, b)
    keep = [0] + cut(0, len(pts) - 1) + [len(pts) - 1]
    return [pts[i] for i in keep]


def inside(poly, pts):
    """Which of pts lie in the 2D outline."""
    poly, pts = np.asarray(poly), np.asarray(pts)
    hit = np.zeros(len(pts), bool)
    for a, b in zip(poly, np.roll(poly, -1, axis=0)):
        if a[1] == b[1]:
            continue
        cross = ((a[1] > pts[:, 1]) != (b[1] > pts[:, 1])) & (pts[:, 0] < (b[0] - a[0]) * (pts[:, 1] - a[1]) / (b[1] - a[1]) + a[0])
        hit ^= cross
    return hit


def gap_to(line, pts, closed):
    """How far each of pts is from a line."""
    line, pts = np.asarray(line, float), np.asarray(pts, float)
    a = line if closed else line[:-1]
    b = np.roll(line, -1, axis=0) if closed else line[1:]
    best = np.full(len(pts), 1e9)
    for p, q in zip(a, b):
        way = q - p
        t = np.clip((pts - p) @ way / max(way @ way, 1e-12), 0, 1)
        best = np.minimum(best, np.linalg.norm(pts - (p + t[:, None] * way), axis=1))
    return best


# ---------------------------------------------------------------- building blocks

class Shell:
    """Faces that come with their own normals."""

    def __init__(self):
        self.verts, self.faces, self.mats, self.normals = [], [], [], []

    def add(self, pts, normals, mat):
        base = len(self.verts)
        self.verts += [Vector(p) for p in pts]
        self.faces.append(tuple(range(base, base + len(pts))))
        self.normals += [Vector(n) for n in normals]
        self.mats.append(mat)

    def build(self, name):
        # Corners that agree on place and normal become one vertex.
        seen, verts, faces, normals = {}, [], [], []
        k = 0
        for f in self.faces:
            ids = []
            for i in f:
                p, n = self.verts[i], self.normals[k]
                key = (*(round(c, 5) for c in p), *(round(c, 3) for c in n))
                if key not in seen:
                    seen[key] = len(verts)
                    verts.append(p)
                ids.append(seen[key])
                normals.append(n)
                k += 1
            faces.append(ids)
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(verts, [], faces)
        used = sorted(set(self.mats))
        for m in used:
            mesh.materials.append(MATS[m])
        for p, m in zip(mesh.polygons, self.mats):
            p.material_index = used.index(m)
            p.use_smooth = True
        mesh.normals_split_custom_set([tuple(n) for n in normals])
        o = bpy.data.objects.new(name, mesh)
        scene.collection.objects.link(o)
        return o


class Part:
    """Collects shapes and becomes one object, with its origin at `at`."""

    def __init__(self, name, at=(0, 0, 0)):
        self.name, self.at = name, Vector(at)
        self.verts, self.faces, self.mats = [], [], []
        self.turn = None

    def add(self, points, faces, mat):
        base = len(self.verts)
        pts = [Vector(p) for p in points]
        self.verts += [self.turn @ p for p in pts] if self.turn else pts
        self.faces += [tuple(base + i for i in f) for f in faces]
        self.mats += [mat] * len(faces)

    def rings(self, rings, mat, caps=(True, True)):
        """Skins a row of equal rings. Points run counterclockwise seen from the far end."""
        n = len(rings[0])
        faces = [(r * n + i, r * n + (i + 1) % n, (r + 1) * n + (i + 1) % n, (r + 1) * n + i)
                 for r in range(len(rings) - 1) for i in range(n)]
        if caps[0]:
            faces.append(tuple(reversed(range(n))))
        if caps[1]:
            faces.append(tuple(range((len(rings) - 1) * n, len(rings) * n)))
        self.add([p for ring in rings for p in ring], faces, mat)

    def lathe(self, at, axis, profile, mat, sides=12, caps=(True, True), spin=0.0):
        """profile: (distance along the axis, radius), from start to end."""
        at, axis = Vector(at), Vector(axis).normalized()
        u = axis.orthogonal().normalized()
        v = axis.cross(u)
        self.rings([[at + axis * d + (u * math.cos(a) + v * math.sin(a)) * r
                     for a in (2 * math.pi * i / sides + spin for i in range(sides))] for d, r in profile], mat, caps)

    def tube(self, path, radius, mat, sides=6, caps=(True, True), round_ends=False):
        path = [Vector(p) for p in path]
        radii = list(radius) if isinstance(radius, (list, tuple)) else [radius] * len(path)
        if round_ends:
            a, b = (path[0] - path[1]).normalized(), (path[-1] - path[-2]).normalized()
            path = [path[0] + a * radii[0] * 0.8, path[0] + a * radii[0] * 0.5] + path + [path[-1] + b * radii[-1] * 0.5, path[-1] + b * radii[-1] * 0.8]
            radii = [radii[0] * 0.45, radii[0] * 0.84] + radii + [radii[-1] * 0.84, radii[-1] * 0.45]
        rings, u = [], None
        for i, p in enumerate(path):
            way = (path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).normalized()
            u = way.orthogonal().normalized() if u is None else (u - way * u.dot(way)).normalized()
            v = way.cross(u)
            rings.append([p + (u * math.cos(a) + v * math.sin(a)) * radii[i]
                          for a in (2 * math.pi * k / sides for k in range(sides))])
        self.rings(rings, mat, caps)

    def box(self, at, size, mat, turn=None, bevel=0.0):
        """A box with its edges cut off by `bevel`, so it catches light like something molded."""
        at = Vector(at)
        half = Vector(size) / 2
        if bevel <= 0:
            pts = [Vector((sx * half.x, sy * half.y, sz * half.z)) for sz in (-1, 1) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
            faces = [(3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
        else:
            bevel = min(bevel, min(half) * 0.95)
            bm = bmesh.new()
            bmesh.ops.create_cube(bm, size=1)
            for v in bm.verts:
                v.co = Vector((v.co.x * size[0], v.co.y * size[1], v.co.z * size[2]))
            bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=1, affect='EDGES')
            bm.verts.index_update()
            pts = [v.co.copy() for v in bm.verts]
            faces = [tuple(v.index for v in f.verts) for f in bm.faces]
            bm.free()
        if turn:
            pts = [turn @ p for p in pts]
        self.add([at + p for p in pts], faces, mat)

    def plate(self, outline, thick, mat):
        """A flat blade: the outline in the plane y = const, thickened sideways."""
        pts = [Vector(p) for p in outline]
        if sum(a.x * b.z - b.x * a.z for a, b in zip(pts, pts[1:] + pts[:1])) < 0:
            pts.reverse()
        half = Vector((0, thick / 2, 0))
        self.rings([[p + half for p in pts], [p - half for p in pts]], mat)

    def build(self, parent=None, sharp=40):
        mesh = bpy.data.meshes.new(self.name)
        mesh.from_pydata([v - self.at for v in self.verts], [], self.faces)
        used = sorted(set(self.mats))
        for m in used:
            mesh.materials.append(MATS[m])
        for p, m in zip(mesh.polygons, self.mats):
            p.material_index = used.index(m)
            p.use_smooth = True
        mesh.set_sharp_from_angle(angle=math.radians(sharp))
        o = bpy.data.objects.new(self.name, mesh)
        scene.collection.objects.link(o)
        # Big faces keep their own direction and only the narrow edges between them round off.
        o.modifiers.new('w', 'WEIGHTED_NORMAL').keep_sharp = True
        bpy.context.view_layer.update()
        o.data = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get()))
        o.modifiers.clear()
        o.location = self.at
        if parent:
            o.parent = parent
            o.location = self.at - parent.matrix_world.translation
        bpy.context.view_layer.update()
        return o


# How far inside the hull the cabin's lining runs, in pixels.
LINING_IN = -4.5


def cut_mesh(points, lines, tidy):
    """Triangles over 2D points that keep every line as an edge. lines: (points, closed). Loose points closer
    than `tidy` to a line are left out, or they would make slivers."""
    points = np.asarray(points, float)
    if len(lines):
        clear = np.ones(len(points), bool)
        for line, closed in lines:
            clear &= gap_to(line, points, closed) > tidy
        points = points[clear]
    verts, edges = [], []
    for line, closed in lines:
        base, n = len(verts), len(line)
        verts += [Vector(p) for p in line]
        edges += [(base + i, base + (i + 1) % n) for i in range(n if closed else n - 1)]
    verts += [Vector(p) for p in points]
    out = delaunay_2d_cdt(verts, edges, [], 0, 1e-3)
    flat_ = np.array([tuple(v) for v in out[0]])
    # Rounding leaves hair-thin triangles along the sheet's own straight edge.
    size = lambda f: abs(np.cross(np.append(flat_[f[1]] - flat_[f[0]], 0), np.append(flat_[f[2]] - flat_[f[0]], 0))[2])
    return flat_, [tuple(f) for f in out[2] if len(f) == 3 and size(f) > 1e-2]


class Skin:
    """A curved surface over a 2D sheet. surf(u, v) and normal(u, v) give pixels, for the starboard half."""

    def __init__(self, surf, normal):
        self.surf, self.normal = surf, normal

    def cover(self, shell, verts, tris, picks, both=True, inward=False, walls=True):
        """picks: for each triangle (material, height over the surface) or None to leave it open. Where the height
        changes, a small wall closes the step, in the material of `wall_mat` if the higher side has one."""
        place, direction = [], []
        for u, v in verts:
            place.append(np.asarray(self.surf(u, v), float))
            n = np.asarray(self.normal(u, v), float)
            direction.append(n / max(np.linalg.norm(n), 1e-9))
        sides = (1, -1) if both else (1,)
        lift = lambda i, h: place[i] + direction[i] * h
        borders = {}
        for tri, pick in zip(tris, picks):
            if pick is None:
                continue
            mat, height = pick[0], pick[1]
            pts = [lift(i, height) for i in tri]
            face = np.cross(pts[1] - pts[0], pts[2] - pts[0])
            if np.linalg.norm(face) < 1e-6:
                continue
            order = tri if face @ sum(direction[i] for i in tri) > 0 else tri[::-1]
            for a, b in zip(order, order[1:] + order[:1]):
                borders.setdefault((min(a, b), max(a, b)), []).append((a, b, mat, height))
            if inward:
                order = order[::-1]
            sign = -1 if inward else 1
            for s in sides:
                ids = order if s > 0 else order[::-1]
                flip = np.array((1, s, 1))
                shell.add([meters(lift(i, height) * flip) for i in ids], [direction[i] * flip * sign for i in ids], mat)
        if not walls:
            return
        for uses in borders.values():
            if len(uses) != 2 or uses[0][3] == uses[1][3]:
                continue
            low, high = sorted(uses, key=lambda e: e[3])
            a, b = high[0], high[1]
            # Round a pane the frame goes on inward, to meet the cabin's lining.
            foot = LINING_IN - 1.5 if low[2] == 'Glass' else low[3]
            quad = [lift(a, high[3]), lift(a, foot), lift(b, foot), lift(b, high[3])]
            n = np.cross(quad[1] - quad[0], quad[2] - quad[0])
            if np.linalg.norm(n) < 1e-6:
                continue
            n /= np.linalg.norm(n)
            # A gap's wall is the gap's color, a raised frame's is the frame's.
            mat = low[2] if low[2].endswith('Gap') or low[2] == 'Hole' else high[2]
            for s in sides:
                flip = np.array((1, s, 1))
                pts = quad if s > 0 else quad[::-1]
                shell.add([meters(p * flip) for p in pts], [n * flip] * 4, mat)


# ---------------------------------------------------------------- the hull's surface: cabin and tail boom

NOSE, STERN = 240.0, 1468.0
# x, top row, widest row, bottom row, half width, roundness of the top and of the bottom (2 is an ellipse)
STATIONS = [
    (240, 555, 555, 555, 0, 2.0, 2.0),
    (244, 526, 554, 579, 24, 2.0, 2.0),
    (250, 509, 551, 594, 42, 2.0, 2.0),
    (264, 484, 545, 612, 70, 2.05, 2.05),
    (285, 453, 536, 627, 103, 2.1, 2.15),
    (312, 420, 526, 639, 133, 2.2, 2.25),
    (350, 386, 514, 652, 159, 2.3, 2.35),
    (400, 356, 503, 667, 176, 2.38, 2.45),
    (450, 338, 496, 677, 184, 2.4, 2.5),
    (510, 323, 491, 684, 186, 2.4, 2.55),
    (570, 317, 489, 687, 186, 2.4, 2.55),
    (640, 316, 488, 687, 185, 2.4, 2.5),
    (720, 319, 488, 684, 182, 2.4, 2.4),
    (780, 326, 488, 676, 178, 2.35, 2.35),
    (840, 338, 487, 660, 167, 2.3, 2.3),
    (890, 353, 486, 638, 150, 2.25, 2.25),
    (940, 374, 484, 608, 126, 2.2, 2.2),
    (985, 393, 480, 574, 98, 2.15, 2.15),
    (1020, 407, 477, 548, 76, 2.1, 2.1),
    (1050, 416, 474, 533, 63, 2.0, 2.0),
    (1080, 421, 473, 526, 56, 2.0, 2.0),
    (1200, 427, 469, 513, 46, 2.0, 2.0),
    (1400, 436, 464, 493, 32, 2.0, 2.0),
    (1450, 442, 463, 485, 25, 2.0, 2.0),
    (1468, 446, 462.5, 479, 19, 2.0, 2.0),
]
# Near the nose everything grows with the square root of the distance, so the curves run along that.
_s = [math.sqrt(k[0] - NOSE) for k in STATIONS]
_top, _mid, _bot, _wide, _nt, _nb = (pchip(_s, [k[i] for k in STATIONS]) for i in range(1, 7))


def section(x):
    s = math.sqrt(max(x - NOSE, 0))
    top, mid, bot = -_top(s)[0], -_mid(s)[0], -_bot(s)[0]
    return mid, max(top - mid, 0), max(mid - bot, 0), max(_wide(s)[0], 0), _nt(s)[0], _nb(s)[0]


def on_section(x, turn):
    """turn: -90 degrees at the keel, 0 at the widest, 90 along the roof."""
    mid, up, down, wide, nt, nb = section(x)
    c, k = max(math.cos(turn), 0), math.sin(turn)
    n, reach = (nt, up) if k >= 0 else (nb, down)
    return np.array((x, wide * c ** (2 / n), mid + math.copysign(abs(k) ** (2 / n), k) * reach))


def hull_normal_at(x, turn):
    if x - NOSE < 0.02:
        return np.array((-1.0, 0, 0))
    x = max(x, NOSE + 0.05)
    _, y, z = on_section(x, turn)
    n = section(x)[4 if turn >= 0 else 5]

    def level(x_):
        mid, up, down, wide, _, _ = section(x_)
        h = (z - mid) / up if turn >= 0 else (mid - z) / down
        return (y / wide) ** n + max(h, 0) ** n
    e = min(0.4, (x - NOSE) * 0.2)
    mid, up, down, wide, _, _ = section(x)
    h = (z - mid) / up if turn >= 0 else (mid - z) / down
    fx = (level(x + e) - level(x - e)) / (2 * e)
    fy = n * (y / wide) ** (n - 1) / wide
    fz = n * max(h, 0) ** (n - 1) / (up if turn >= 0 else -down)
    if abs(turn) > math.pi / 2 - 1e-6:
        fy = 0
    return np.array((fx, fy, fz))


# The hull rolled out flat: the nose is the middle of a half disc, and x runs outward. No seam and no pole.
def ring(x):
    s = math.sqrt(max(x - NOSE, 0))
    return 12 * s + 0.45 * s * s


def unring(r):
    return NOSE + ((-12 + math.sqrt(144 + 1.8 * r)) / 0.9) ** 2


def sheet(x, turn):
    r = ring(x)
    u = r * math.cos(turn)
    return np.array((u if u > 0.02 else 0.0, r * math.sin(turn)))


def unsheet(u, v):
    return unring(math.hypot(u, v)), math.atan2(v, max(u, 0))


hull = Skin(lambda u, v: on_section(*unsheet(u, v)), lambda u, v: hull_normal_at(*unsheet(u, v)))


def to_sheet(p):
    """The nearest place on the rolled out hull to a point that is about on it."""
    x, y, z = p
    mid, up, down, wide, nt, nb = section(x)
    n, reach = (nt, up) if z >= mid else (nb, down)
    if wide < 1e-6 or reach < 1e-6:
        return sheet(x, 0)
    h, w = min(abs(z - mid) / reach, 1), min(max(y, 0) / wide, 1)
    return sheet(x, math.copysign(math.atan2(h ** (n / 2), w ** (n / 2)), z - mid))


# How a traced point is given: ('s', x, row) from the side view, ('t', x, y) looking down, ('b', x, y) from below,
# ('f', y, row) from the front.
def trace(p):
    kind, a, b = p[:3]
    if kind == 's':
        mid, up, down, wide, nt, nb = section(a)
        z = -b
        n, reach = (nt, up) if z >= mid else (nb, down)
        h = min(abs(z - mid) / reach, 1)
        return np.array((a, wide * max(1 - h ** n, 0) ** (1 / n), mid + math.copysign(h * reach, z - mid)))
    if kind in 'tb':
        mid, up, down, wide, nt, nb = section(a)
        n, reach = (nt, up) if kind == 't' else (nb, -down)
        return np.array((a, b, mid + reach * max(1 - min(b / wide, 1) ** n, 0) ** (1 / n)))
    lo, hi = NOSE, 620.0
    for _ in range(50):
        x = (lo + hi) / 2
        mid, up, down, wide, nt, nb = section(x)
        n, reach = (nt, up) if -b >= mid else (nb, down)
        out = wide < 1e-6 or reach < 1e-6 or (a / wide) ** n + (abs(-b - mid) / reach) ** n > 1
        lo, hi = (x, hi) if out else (lo, x)
    return np.array((hi, a, -b))


def relax(line, closed, fixed, passes=40):
    """Irons out the small bumps of a line traced by eye. Points within reach of a sharp corner stay."""
    pts = np.array(line)
    hold = np.zeros(len(pts))
    for q in fixed:
        hold = np.maximum(hold, np.clip(1 - np.linalg.norm(pts - q, axis=1) / 14, 0, 1))
    if not closed:
        hold[0] = hold[-1] = 1
    for _ in range(passes):
        mid = (np.roll(pts, 1, axis=0) + np.roll(pts, -1, axis=0)) / 2
        pts = pts + (mid - pts) * 0.5 * (1 - hold)[:, None]
    return list(pts)


def traced(points, closed=False, passes=40):
    """points as for trace(); a fourth entry 'x' makes the corner sharp."""
    at_ = [(trace(p), len(p) > 3) for p in points]
    line = relax(spline(at_, closed, 3.0), closed, [p for p, sharp in at_ if sharp], passes)
    return [on_section(*unsheet(*to_sheet(p))) for p in line]


def flat(line, closed, tolerance=0.3):
    """A traced line on the sheet, with only the points it needs."""
    out = [to_sheet(p) for p in thin(line, closed, tolerance)]
    return [p for i, p in enumerate(out) if np.linalg.norm(p - out[i - 1]) > 0.05 or (i == 0 and not closed)]


def beside(line, off, closed=True):
    """The line moved over the hull by `off` pixels, to the left as it runs. Loops this makes are cut out."""
    n = len(line)
    out = []
    for i, p in enumerate(line):
        a = line[(i - 1) % n if closed else max(i - 1, 0)]
        b = line[(i + 1) % n if closed else min(i + 1, n - 1)]
        way = b - a
        if np.linalg.norm(way) < 1e-9:
            continue
        up = hull_normal_at(*unsheet(*to_sheet(p)))
        side = np.cross(up, way)
        out.append(p + side / np.linalg.norm(side) * off)
    far = gap_to(line, out, closed) >= abs(off) * 0.97
    return [on_section(*unsheet(*to_sheet(p))) for p, ok in zip(out, far) if ok]


def strip(line, width):
    """An open line as a closed band this wide."""
    return beside(line, width / 2, False) + beside(line, -width / 2, False)[::-1]


def inset(line, off):
    """A closed line shrunk by `off`, whichever way round it runs."""
    a, b = beside(line, off), beside(line, -off)
    size = lambda l: sum(np.linalg.norm(p - q) for p, q in zip(l, l[1:] + l[:1]))
    return a if size(a) < size(b) else b


S = lambda *pts: [('s', *p) for p in pts]

# ---------------------------------------------------------------- outlines on the hull

# The windshield's black frame. It starts at the roof tab on the center line, runs down the center post to the nose,
# round under the chin, up the door post and back over the top.
windshield = traced([
    ('t', 446, 0, 'x'), ('f', 0, 476, 'x'), ('f', 14, 476), ('f', 27, 480), ('f', 36, 490), ('f', 42, 511), ('f', 47, 545),
    ('f', 52, 580), ('f', 59, 608), ('f', 70, 622), *S((330, 629), (352, 634), (374, 629), (395, 611), (415, 580), (432, 546),
    (455, 501), (479, 447), (498, 398), (504, 374)), ('t', 502, 116), ('t', 492, 98), ('t', 484, 76), ('t', 478, 50), ('t', 475, 24),
    ('t', 474, 14, 'x'), ('t', 452, 13), ('t', 446, 9)], True)
FRAME = 8.0
pane = inset(windshield, FRAME)
# The bar between the windshield and the chin window.
bar_top = traced(S((262, 556), (300, 553), (360, 547), (440, 537)))
bar_low = traced(S((262, 573), (300, 570), (360, 564), (440, 555)))

door_window = traced([('s', 451, 537, 'x'), *S((468, 500), (495, 441), (518, 388), (526, 376), (540, 371), (590, 364.5), (640, 362), (700, 363.5),
                      (728, 368), (742, 377), (748, 392), (747, 422), (743, 455), (738, 470), (728, 480), (712, 486), (600, 508))], True, 8)
front_pane = traced(S((476, 519), (490, 487), (512, 436), (532, 391), (540, 382), (560, 378), (618, 374), (626, 378), (627, 388), (619, 430),
                      (611, 485), (603, 496), (560, 505), (488, 521), (478, 522)), True, 8)
rear_pane = traced(S((632, 485), (639, 430), (646, 383), (652, 375), (670, 373.5), (716, 376), (730, 381), (737, 394), (737, 420), (733, 453),
                     (727, 467), (715, 474), (642, 491), (633, 491)), True, 8)
slide_bar = traced(S((500, 436), (560, 427.5), (632, 419)))
slide_post = traced(S((568, 420), (556, 462), (538, 520)))

eyebrow = traced([('t', *p) for p in ((491, 38), (495, 62), (503, 92), (511, 114), (530, 119), (560, 119), (600, 116), (622, 111), (634, 100), (635, 78),
                                      (622, 64), (560, 48), (510, 37))], True, 8)
eyebrow_pane = inset(eyebrow, 6.0)
vent = traced(S((780, 399), (784, 395), (800, 396), (811, 398), (816, 405), (816, 432), (812, 441), (788, 446), (781, 443)), True, 8)
vent_pane = inset(vent, 4.0)

GAP = 2.6
door = traced(S((521, 365), (500, 418), (470, 480), (441, 545), (419, 598), (420, 610), (430, 616), (480, 617), (680, 617), (714, 612), (731, 600), (742, 575),
                (757, 505), (766, 425), (765, 390), (758, 369), (745, 358), (700, 352.5), (640, 351), (560, 356), (531, 360)), True, 14)
seams = [traced(S((441, 545), (418, 597), (400, 625), (388, 641), (372, 650))),
         traced([*S((742, 576), (733, 612), (719, 648)), ('b', 703, 62), ('b', 700, 0)]),
         traced([('t', 930, 30), *S((934, 418), (939.5, 440), (940, 480), (938, 530), (932, 575)), ('b', 918, 55), ('b', 910, 0)]),
         traced([('t', 1062, 0), *S((1066, 440), (1068, 474), (1066, 505)), ('b', 1058, 0)])]
door_line = [door, inset(door, GAP)]
seam_lines = [strip(line, GAP) for line in seams]

# The livery. Red is everything behind and below this line, except the thin pale stripe that cuts into it.
red_edge = traced([
    ('b', 352, 0), ('b', 356, 40), *S((380, 655), (440, 651), (497, 645), (597, 634.5), (697, 622), (780, 607.5), (850, 587), (928, 557), (967, 530), (993, 497), (1006, 465), (1005, 443, 'x'),
    (997, 478), (977, 505), (940, 536), (900, 559), (850, 579), (780, 597), (730, 607.5), (693, 614, 'x'), (730, 601), (780, 579.5), (813, 560), (853, 532), (893, 492),
    (920, 452), (928, 420), (926, 402), (920, 390)), ('t', 914, 60), ('t', 912, 0)])
stripe = traced([('s', 452, 642, 'x'), *S((530, 626), (597, 608), (663, 588), (730, 560.5), (800, 526), (833, 500), (867, 470), (893, 437), (900, 410), (896, 383)),
                 ('t', 890, 60), ('t', 888, 0, 'x'), ('t', 893, 0, 'x'), ('t', 896, 60), *S((902, 385), (908, 417), (902, 443), (877, 480), (833, 522), (780, 555), (730, 578), (663, 605),
                 (597, 621), (530, 633))], True)

# ---------------------------------------------------------------- the hull's mesh

RINGS = [(241, 6), (244, 8), (250, 10), (260, 12), (274, 14), (292, 15), (314, 16), (340, 17), (370, 18), (404, 18), (440, 18), (480, 18), (524, 18), (570, 18), (620, 18),
         (670, 18), (720, 18), (765, 18), (805, 18), (845, 18), (882, 18), (916, 17), (948, 16), (980, 16), (1008, 15), (1032, 14), (1054, 12), (1085, 12), (1150, 10), (1240, 10),
         (1330, 10), (1400, 10), (1440, 10), (STERN, 10)]


def grid(rings, share=1.0, lo=0, hi=1e9):
    pts = []
    for x, n in rings:
        if not lo <= x <= hi:
            continue
        n = max(4, round(n * share))
        pts += [sheet(x, -math.pi / 2 + math.pi * i / n) for i in range(n + 1)]
    return pts


def region(line):
    """The line as an outline on the sheet, to test points against."""
    return np.array([to_sheet(p) for p in line])


CURVES = {}


def curve(name, line, closed=True, tolerance=0.3):
    CURVES[name] = (flat(line, closed, tolerance), closed)


curve('windshield', windshield)
curve('pane', pane)
curve('bar_top', bar_top, False)
curve('bar_low', bar_low, False)
curve('door_window', door_window)
curve('front_pane', front_pane)
curve('rear_pane', rear_pane)
curve('slide_bar', strip(slide_bar, 4.0))
curve('slide_post', strip(slide_post, 4.0))
curve('eyebrow', eyebrow)
curve('eyebrow_pane', eyebrow_pane)
curve('vent', vent)
curve('vent_pane', vent_pane)
curve('door_out', door_line[0])
curve('door_in', door_line[1])
for i, line in enumerate(seam_lines):
    curve(f'seam{i}', line)
curve('red', red_edge, False)
curve('stripe', stripe)

verts, tris = cut_mesh(grid(RINGS), list(CURVES.values()), 5.0)
mids = np.array([verts[list(t)].mean(axis=0) for t in tris])


def within(name):
    return inside(np.array(CURVES[name][0]), mids)


# The red line only runs from keel to roof. Closed round the back, it becomes an outline.
far = ring(STERN) * 3
red_flat = CURVES['red'][0]
is_red = inside(np.array([np.array((-50, red_flat[0][1]))] + list(red_flat) + [np.array((-50, red_flat[-1][1])), np.array((-50, far)), np.array((far, far)), np.array((far, -far)), np.array((-50, -far))]), mids)
is_red |= within('stripe')
in_shield, in_pane = within('windshield'), within('pane')
in_bar = np.zeros(len(mids), bool)
for i in np.nonzero(in_pane)[0]:
    x, turn = unsheet(*mids[i])
    row = -on_section(x, turn)[2]
    in_bar[i] = np.interp(x, [262, 300, 360, 440], [556, 553, 547, 537]) < row < np.interp(x, [262, 300, 360, 440], [573, 570, 564, 555])
in_door, in_front, in_rear = within('door_window'), within('front_pane'), within('rear_pane')
in_slide = within('slide_bar') | within('slide_post')
in_brow, in_brow_pane, in_vent, in_vent_pane = within('eyebrow'), within('eyebrow_pane'), within('vent'), within('vent_pane')
in_gap = within('door_out') & ~within('door_in')
for i in range(len(seams)):
    in_gap |= within(f'seam{i}')

GLASS_IN, FRAME_OUT, GAP_IN = -1.4, 1.3, -1.6
picks = []
for i in range(len(tris)):
    if in_shield[i]:
        picks.append(('Glass', GLASS_IN) if in_pane[i] and not in_bar[i] else ('Seal', FRAME_OUT))
    elif in_door[i]:
        glass = (in_front[i] or in_rear[i]) and not (in_front[i] and in_slide[i])
        picks.append(('Glass', GLASS_IN) if glass else ('Seal', 0.2 if in_front[i] else FRAME_OUT))
    elif in_brow[i]:
        picks.append(('Glass', GLASS_IN) if in_brow_pane[i] else ('Seal', FRAME_OUT))
    elif in_vent[i]:
        picks.append(('Tint', GLASS_IN) if in_vent_pane[i] else ('Seal', FRAME_OUT))
    else:
        paint = 'Red' if is_red[i] else 'White'
        picks.append((paint + 'Gap', GAP_IN) if in_gap[i] else (paint, 0.0))

skin = Shell()
hull.cover(skin, verts, tris, picks)

# The cabin's lining: the same shell a little further in, open where the glass is.
CABIN_END = 772
panes = ['pane', 'bar_top', 'bar_low', 'front_pane', 'rear_pane', 'eyebrow_pane']
lining_lines = [(flat(line, closed, 1.2), closed) for line, closed in
                ((pane, True), (bar_top, False), (bar_low, False), (front_pane, True), (rear_pane, True), (eyebrow_pane, True))]
lv, lt = cut_mesh(grid([r for r in RINGS if r[0] <= 720] + [(CABIN_END, 18)], 0.6), lining_lines, 9.0)
lm = np.array([lv[list(t)].mean(axis=0) for t in lt])
holes = [inside(np.array(lining_lines[i][0]), lm) for i in (0, 3, 4, 5)]
lining = Shell()
picks = []
for i in range(len(lt)):
    open_ = holes[1][i] or holes[2][i] or holes[3][i]
    if holes[0][i]:
        x, turn = unsheet(*lm[i])
        row = -on_section(x, turn)[2]
        open_ = not np.interp(x, [262, 300, 360, 440], [556, 553, 547, 537]) < row < np.interp(x, [262, 300, 360, 440], [573, 570, 564, 555])
    # The frames are black inside too.
    x, turn = unsheet(*lm[i])
    picks.append(None if open_ else ('Seal' if x < 505 and -on_section(x, turn)[2] < 575 else 'Lining', LINING_IN))
hull.cover(lining, lv, lt, picks, inward=True, walls=False)

# ---------------------------------------------------------------- engine cowling

COWL = [  # x, top row, half width at its foot, foot row
    (622, 317, 40, 332), (630, 304, 50, 337), (640, 293.5, 58, 341), (655, 281, 67, 346), (675, 270.5, 74, 351), (700, 263, 80, 357), (735, 258.5, 85, 365),
    (780, 257, 88, 377), (830, 257.5, 91, 392), (880, 261, 93, 410), (920, 266, 94, 425), (950, 272.5, 94, 438), (968, 278, 93, 446), (978, 286, 92, 450),
    (986, 302, 90, 454), (996, 326, 86, 458), (1008, 355, 78, 460), (1020, 383, 66, 460), (1032, 404, 48, 458)]
_ct, _cw, _cf = (pchip([k[0] for k in COWL], [k[i] for k in COWL]) for i in (1, 2, 3))
COWL_N = 2.75


def cowl_at(u, v):
    turn = v / 130 * math.pi / 2
    top, foot, wide = -_ct(u)[0], -_cf(u)[0], _cw(u)[0]
    return np.array((u, wide * max(math.cos(turn), 0) ** (2 / COWL_N), foot + (top - foot) * max(math.sin(turn), 0) ** (2 / COWL_N)))


def cowl_normal(u, v):
    _, y, z = cowl_at(u, v)

    def level(x, y_, z_):
        top, foot, wide = -_ct(x)[0], -_cf(x)[0], _cw(x)[0]
        return (max(y_, 0) / wide) ** COWL_N + (max(z_ - foot, 0) / (top - foot)) ** COWL_N
    e = 0.3
    x = min(max(u, 622.4), 1031.6)
    fy = 0 if v > 129.99 else (level(x, y + e, z) - level(x, y - e, z)) / (2 * e)
    return np.array(((level(x + e, y, z) - level(x - e, y, z)) / (2 * e), fy, (level(x, y, z + e) - level(x, y, z - e)) / (2 * e)))


cowling = Skin(cowl_at, cowl_normal)


def cowl_v(x, row):
    top, foot = -_ct(x)[0], -_cf(x)[0]
    h = min(max((-row - foot) / (top - foot), 0), 1)
    return math.asin(h ** (COWL_N / 2)) / (math.pi / 2) * 130


def cowl_line(points):
    """Side view points; None is the middle of the top."""
    dense = spline([np.array((x, cowl_v(x, row) if row is not None else 130.0, 0)) for x, row in points], False, 2.0)
    return [p[:2] for p in thin(dense, False, 0.2)]


cowl_red = cowl_line([(910, None), (912, 267), (917, 276), (922, 292), (925.5, 320), (925, 350), (921.5, 385), (918, 425)])
thin_red = cowl_line([(878, None), (882, 264), (888, 275), (892, 292), (895, 330), (894.5, 360), (892, 409)])
thin_red += cowl_line([(897, 411), (898.5, 360), (898.5, 330), (895.5, 292), (892, 277), (886, 265), (882, None)])
cowl_gap = cowl_line([(747, None), (752, 260.5), (758, 266), (763, 278), (766, 298), (766.5, 330), (766.5, 372)])
cowl_gap += cowl_line([(769, 372), (769, 330), (768.5, 298), (765.5, 277), (760.5, 264), (754, 260), (749.5, None)])
intake = [p[:2] for p in thin(spline([np.array((*p, 0.0)) for p in ((622.0, 75), (628, 72), (636, 71), (645, 73.5), (652, 79), (656, 88), (657.5, 108), (658, 130))], False, 2.0), False, 0.2)]
cowl_lines = [(cowl_red, False), (thin_red, True), (cowl_gap, True), (intake, False)]
pts = [np.array((x, 130 * i / 9)) for x in (622, 626, 632, 640, 650, 664, 682, 706, 735, 790, 830, 868, 905, 938, 958, 970, 978, 986, 997, 1010, 1022, 1032) for i in range(10)]
cv, ct = cut_mesh(pts, cowl_lines, 2.5)
cm = np.array([cv[list(t)].mean(axis=0) for t in ct])
c_red = inside(np.array(cowl_red + [np.array((918, -50)), np.array((1200, -50)), np.array((1200, 200)), np.array((910, 200))]), cm) | inside(np.array(thin_red), cm)
c_gap, c_in = inside(np.array(cowl_gap), cm), inside(np.array(intake + [np.array((658, 200)), np.array((600, 200)), np.array((600, 74))]), cm)
cowling.cover(skin, cv, ct, [('Hole', -11.0) if c_in[i] else ('WhiteGap', GAP_IN) if c_gap[i] else ('Red' if c_red[i] else 'White', 0.0) for i in range(len(ct))])

# ---------------------------------------------------------------- the fin, with the fan's duct through it

FAN, FAN_R = np.array((1569.5, -455.5)), 94.0
_fin = [(1392, 436, 'x'), (1408, 415), (1435, 374), (1463, 332), (1530, 224), (1566, 166), (1576, 154), (1590, 150), (1640, 149), (1692, 150), (1703, 153), (1704, 163), (1690, 203),
        (1656, 303), (1651, 316), (1653, 329), (1667, 353), (1716, 437), (1723, 450), (1722, 465), (1714, 477), (1661, 545), (1647, 563), (1638, 581), (1617, 632), (1606, 645),
        (1590, 651), (1540, 662), (1524, 662), (1513, 654), (1498, 629), (1466, 573), (1440, 537), (1410, 497), (1392, 474, 'x')]
fin_line = [p[:2] for p in spline([(np.array((p[0], -p[1], 0.0)), len(p) > 2) for p in _fin], True, 4.0)]
fin_edge = np.array(thin(fin_line, True, 0.35, 45))
# Spread evenly round the hole, starting level.
hole = np.array([FAN + FAN_R * np.array((math.cos(a), math.sin(a))) for a in (2 * math.pi * i / 44 for i in range(44))])
FIN_HALF, DUCT_HALF, LIP = 14.0, 27.0, 9.0


def smooth(t):
    t = min(max(t, 0), 1)
    return t * t * (3 - 2 * t)


def fin_y(x, z):
    p = np.array((x, z))
    d = gap_to(fin_edge, [p], True)[0]
    if d < 0.02:
        return 0.0
    r = np.linalg.norm(p - FAN)
    # Thinner toward the top, and thinner again below the duct.
    half = FIN_HALF - 3.5 * smooth((z + 330) / 180) - 3 * smooth((-z - 560) / 40)
    half += (DUCT_HALF - half) * smooth((160 - r) / 48)
    edge = min(d / (half * 1.25), 1)
    y = half * math.sqrt(max(1 - (1 - edge) ** 2, 0))
    if r < FAN_R + LIP:
        t = min((FAN_R + LIP - r) / LIP, 1)
        y -= LIP * (1 - math.sqrt(max(1 - t * t, 0)))
    return y


def fin_normal(x, z):
    p = np.array((x, z))
    d, r = gap_to(fin_edge, [p], True)[0], np.linalg.norm(p - FAN)
    if d < 0.05:
        i = int(np.argmin(np.linalg.norm(fin_edge - p, axis=1)))
        way = fin_edge[(i + 1) % len(fin_edge)] - fin_edge[i - 1]
        out = np.array((way[1], -way[0]))
        out /= np.linalg.norm(out)
        if inside(fin_edge, [p + out * 2])[0]:
            out = -out
        return np.array((out[0], 0, out[1]))
    if r < FAN_R + 0.05:
        to = (FAN - p) / r
        return np.array((to[0], 0.15, to[1]))
    e = 0.25
    return np.array((-(fin_y(x + e, z) - fin_y(x - e, z)) / (2 * e), 1, -(fin_y(x, z + e) - fin_y(x, z - e)) / (2 * e)))


fin = Skin(lambda u, v: np.array((u, fin_y(u, v), v)), fin_normal)
band_top = [np.array((x, -np.interp(x, [1500, 1530, 1690, 1720], [229, 225, 200, 195]))) for x in (1505, 1560, 1620, 1715)]
band_low = [p[:2] for p in thin(spline([np.array((x, -row, 0)) for x, row in ((1440, 341), (1463, 334), (1500, 322), (1550, 311), (1600, 306), (1675, 304))]), False, 0.3)]
low_gap = spline([np.array((x, -row, 0)) for x, row in ((1450, 562), (1464, 570), (1500, 585), (1560, 594), (1600, 590.5), (1650, 570), (1665, 560))])
low_gap = [p[:2] for p in thin(low_gap, False, 0.3)]
low_gap = [p + np.array((0, 1.3)) for p in low_gap] + [p - np.array((0, 1.3)) for p in low_gap][::-1]
fin_pts = []
for i, p in enumerate(fin_edge):
    n = fin_normal(*p)
    for off in (2.2, 7.5, 16.0):
        q = p - np.array((n[0], n[2])) * off
        if gap_to(fin_edge, [q], True)[0] > off * 0.94:
            fin_pts.append(q)
for r, n in ((95.6, 44), (98.6, 44), (103, 44), (112, 40), (121, 40), (130, 40), (139, 40), (149, 40)):
    fin_pts += [FAN + r * np.array((math.cos(a), math.sin(a))) for a in (2 * math.pi * (i + 0.5 * (r > 104)) / n for i in range(n))]
loose = [np.array((x, -y)) for x in range(1400, 1730, 34) for y in range(160, 660, 34)]
# Closer together where the duct swells out of the fin.
loose += [np.array((x + 6, -y - 6)) for x in range(1400, 1730, 13) for y in range(300, 620, 13) if 148 < math.hypot(x + 6 - FAN[0], y + 6 + FAN[1]) < 172]
fin_pts = np.array(fin_pts + loose)
r = np.linalg.norm(fin_pts - FAN, axis=1)
scattered = np.arange(len(fin_pts)) >= len(fin_pts) - len(loose)
keep = inside(fin_edge, fin_pts) & (r > FAN_R + 0.5) & (gap_to(fin_edge, fin_pts, True) > 1.8) & ~(scattered & ((r < 150) | (gap_to(fin_edge, fin_pts, True) < 20)))
fv, ft = cut_mesh(fin_pts[keep], [(list(fin_edge), True), (list(hole), True), (band_top, False), (band_low, False), (low_gap, True)], 1.5)
fm = np.array([fv[list(t)].mean(axis=0) for t in ft])
f_in = inside(fin_edge, fm) & ~inside(hole, fm)
f_gap = inside(np.array(low_gap), fm)
picks = []
for i, (x, z) in enumerate(fm):
    if not f_in[i]:
        picks.append(None)
        continue
    white = np.interp(x, [1500, 1530, 1690, 1720], [229, 225, 200, 195]) < -z < np.interp(x, [1440, 1463, 1500, 1550, 1600, 1675], [341, 334, 322, 311, 306, 304])
    picks.append(('RedGap', -1.2) if f_gap[i] else ('White' if white else 'Red', 0.0))
fin.cover(skin, fv, ft, picks)
# The inside of the duct.
depth = DUCT_HALF - LIP
for a, b in zip(hole, np.roll(hole, -1, axis=0)):
    quad = [np.array((p[0], y, p[1])) for p, y in ((a, -depth), (b, -depth), (b, depth), (a, depth))]
    ns = [np.array(((FAN - p)[0], 0, (FAN - p)[1])) / FAN_R for p in (a, b, b, a)]
    if np.cross(quad[1] - quad[0], quad[2] - quad[0]) @ ns[0] < 0:
        quad, ns = quad[::-1], ns[::-1]
    skin.add([meters(p) for p in quad], ns, 'Black')

skin_o = skin.build('Hull')
lining_o = lining.build('Lining')
TREE = BVHTree.FromPolygons([v.co.copy() for v in skin_o.data.vertices], [tuple(p.vertices) for p in skin_o.data.polygons])


def cast(origin, way):
    hit, normal, _, _ = TREE.ray_cast(Vector(origin), Vector(way).normalized())
    if hit is None:
        raise SystemExit(f'nothing on the hull from {origin} along {way}')
    return hit, normal


def belly(x, y=0):
    return cast((at(x, 0).x, y * PX, -8), (0, 0, 1))[0]


def roof(x, y=0):
    return cast((at(x, 0).x, y * PX, 8), (0, 0, -1))[0]


def on_hull(x, row, side=1, lift=0.0):
    """A spot on the flank with the way out of it, in meters."""
    p = trace(('s', x, row))
    n = hull_normal_at(*unsheet(*to_sheet(p)))
    n = Vector(n).normalized()
    flip = Vector((1, side, 1))
    return meters((p + np.array(n) * lift) * np.array((1, side, 1))), Vector(a * b for a, b in zip(n, flip))


def facing(normal, along=(1, 0, 0)):
    """Turns a box so its z points along `normal` and its x runs `along` the hull."""
    z = Vector(normal).normalized()
    x = (Vector(along) - z * Vector(along).dot(z)).normalized()
    return Matrix((x, z.cross(x), z)).transposed()


kit = Part('Details')
glow = Part('Lamps')
P = PX

# ---------------------------------------------------------------- hull fittings

for side in (-1, 1):
    # Door handle, hinges and the latch of the sliding window.
    q, n = on_hull(725, 503.5, side, 1.5)
    kit.box(q, (28 * P, 6 * P, 4 * P), 'White', facing(n, (1, 0, 0.1)), 1.4 * P)
    for x, row in ((447, 552), (487, 443)):
        q, n = on_hull(x, row, side, 0.8)
        kit.box(q, (13 * P, 8 * P, 4 * P), 'White', facing(n), 1.6 * P)
    # Rivets.
    for x, row, tone in ((432, 589, 'White'), (771, 338, 'White'), (771, 478, 'White'), (746, 492, 'White'), (753, 625, 'Red'), (940, 430, 'Red'), (940, 500, 'Red'),
                         (1078, 441, 'Red'), (1078, 473, 'Red'), (1078, 503, 'Red'), (1310, 465, 'Red'), (620, 660, 'Red'), (585, 652, 'Red'), (850, 420, 'White'), (850, 455, 'White')):
        q, n = on_hull(x, row, side)
        kit.lathe(q, n, [(-0.01, 2.6 * P), (0.6 * P, 2.6 * P), (1.4 * P, 1.4 * P)], tone, 6, (False, True))
    # Tail plane: a swept wing with a small plate on its tip.
    rings = []
    for y, front, back, thick in ((14, 1326, 1462, 17), (60, 1335, 1460, 16), (130, 1350, 1456, 14), (196, 1364, 1452, 11), (202, 1368, 1449, 6)):
        ring_ = []
        for k in range(14):
            a = 2 * math.pi * k / 14
            u = (1 - math.cos(a)) / 2
            ring_.append(at(front + (back - front) * u, 463 - math.copysign(abs(math.sin(a)) ** 0.8, math.sin(a)) * thick / 2 * (1.12 - 0.5 * u), side * y))
        rings.append(ring_ if side < 0 else ring_[::-1])
    kit.rings(rings, 'Red', (False, True))
    kit.box(at(1410, 463, side * 203), (94 * P, 5 * P, 19 * P), 'Red', None, 2.2 * P)
    glow.lathe(at(1362, 463, side * 203), (-1, 0, 0), [(-4 * P, 5 * P), (5 * P, 5 * P), (10 * P, 2.5 * P)], 'LampRed' if side < 0 else 'LampGreen', 8)

# The box that runs along the boom's back.
rings = []
for x, top, low, wide in ((1008, 392, 424, 17), (1040, 399.5, 424, 16), (1240, 408, 433, 14.5), (1405, 416.5, 441, 13), (1418, 418, 441, 12), (1424, 424, 441, 9)):
    ring_ = []
    for k in range(9):
        a = math.pi * k / 8
        c, h = math.cos(a), math.sin(a)
        ring_.append(at(x, low + (top - low) * abs(h) ** 0.5, wide * math.copysign(abs(c) ** 0.5, c)))
    rings.append(ring_)
kit.rings(rings, 'Red', (False, True))

# Exhaust: a wide pipe with a slanted mouth.
PIPE = 14 + 6
rings, tones = [], []
for x, r, slant, row in ((958, 30, 0, 333), (984, 34, 0, 334), (986, 39.5, 0, 334), (998, 39.5, 0, 335), (1001, 37, 0, 335), (1036, 38.5, 5, 336), (1056, 37.5, 11, 337), (1058, 35, 11, 337), (1050, 32.5, 10, 337), (1020, 30, 2, 336)):
    rings.append([at(x - slant * math.sin(a), row - r * math.sin(a), r * 1.04 * math.cos(a)) for a in (2 * math.pi * k / PIPE for k in range(PIPE))])
kit.rings(rings[:9], 'Burnt', (False, False))
kit.rings(rings[8:], 'Hole', (False, True))

# Aerials on the roof and boom.
for foot, tip, y, into in (((519, 321), (488, 282), 0, 4), ((551, 317), (583, 257), 0, 4), ((1270, 411), (1302, 345), 0, 3), ((1327, 499), (1360, 558), 0, -3)):
    a, b = at(*foot, y), at(*tip, y)
    way = (b - a).normalized()
    kit.lathe(a - way * into * P, way, [(0, 7 * P), (6 * P, 6 * P), (10 * P, 3.4 * P)], 'Metal', 8)
    kit.tube([a + way * 5 * P, b], [2.6 * P, 1.7 * P], 'Black', 6)
hook = [at(1530, 658), at(1537, 672), at(1546, 682), at(1564, 688)]
kit.tube(hook, 3.4 * P, 'Black', 6, round_ends=True)

# Cap and beacon on the fin's top.
kit.box(at(1646, 152), (134 * P, 24 * P, 13 * P), 'Red', None, 4 * P)
kit.lathe(at(1638, 146), (0, 0, 1), [(0, 14 * P), (5 * P, 14 * P), (6 * P, 12 * P)], 'Black', 12)
glow.lathe(at(1638, 141), (0, 0, 1), [(0, 11 * P), (12 * P, 10.5 * P), (17 * P, 7.5 * P), (19.5 * P, 3 * P)], 'LampRed', 12, (False, True))

# Wiper up the center post, and the lamp in the nose.
wipe = [Vector(on_section(x, math.pi / 2)) + Vector(hull_normal_at(x, math.pi / 2)).normalized() * up for x, up in ((284, 5), (300, 7.5), (330, 7), (365, 6), (400, 5.5), (432, 5))]
kit.tube([meters(p) for p in wipe], [5 * P, 4.5 * P, 3.6 * P, 3.2 * P, 3 * P, 2.4 * P], 'Black', 6)
kit.lathe(meters(wipe[0]), Vector(hull_normal_at(284, math.pi / 2)), [(-6 * P, 8 * P), (2 * P, 8 * P), (4 * P, 6 * P)], 'Metal', 10)
p = trace(('f', 0, 583))
n = Vector(hull_normal_at(*unsheet(*to_sheet(p)))).normalized()
q = meters(p)
kit.lathe(q, n, [(-4 * P, 19 * P), (1.5 * P, 19 * P), (3 * P, 17.5 * P), (3 * P, 14 * P), (0, 13 * P)], 'Seal', 20, (False, False))
kit.lathe(q, n, [(0.2 * P, 13.4 * P), (3 * P, 10 * P), (4.6 * P, 5 * P), (5 * P, 0.4 * P)], 'Steel', 20, (False, True))

# ---------------------------------------------------------------- skids

SKID_Y, SKID_ROW, SKID_R = 224, 783, 11.5
for side in (-1, 1):
    toe = [(446, 676, 72), (424, 683, 104), (408, 697, 140), (400, 717, 172), (402, 742, 198), (416, 765, 216), (440, 779, 223), (470, SKID_ROW, SKID_Y), (985, SKID_ROW, SKID_Y)]
    path = spline([np.array(p, float) for p in toe[:-1]], False, 1000)
    path = [np.array(p, float) for p in toe]
    smooth_path = thin(spline(path[:-1], False, 4.0), False, 0.8, 60) + [path[-1]]
    kit.tube([at(p[0], p[1], side * p[2]) for p in smooth_path], SKID_R * P, 'Metal', 10, (False, True), False)
    kit.lathe(at(985, SKID_ROW, side * SKID_Y), (1, 0, 0), [(-14 * P, 13 * P), (0, 13 * P), (3 * P, 10 * P)], 'Metal', 10)
    # Front leg, bowed out like a rib.
    leg = [(462, 672, 60), (464, 675, 98), (468, 684, 140), (474, 702, 174), (481, 728, 200), (488, 757, 217), (492, SKID_ROW, SKID_Y)]
    leg = thin(spline([np.array(p, float) for p in leg], False, 4.0), False, 0.8, 60)
    kit.tube([at(p[0], p[1], side * p[2]) for p in leg], 10.5 * P, 'Metal', 10, (False, False))
    kit.lathe(at(480, SKID_ROW, side * SKID_Y), (1, 0, 0), [(0, 13 * P), (1.5 * P, 14.5 * P), (23.5 * P, 14.5 * P), (25 * P, 13 * P)], 'Metal', 12)
    # Rear leg: a broad flat strut.
    strut = [(826, 640, 34, 44, 13), (834, 650, 72, 62, 13), (844, 660, 106, 76, 13), (850, 672, 134, 76, 12), (856, 698, 170, 70, 11), (863, 730, 197, 65, 10), (868, 760, 215, 62, 10), (870, 779, 222, 61, 10)]
    rings = []
    for i, (x, row, y, wide, thick) in enumerate(strut):
        a, b = strut[max(i - 1, 0)], strut[min(i + 1, len(strut) - 1)]
        way = Vector((0, b[2] - a[2], a[1] - b[1])).normalized()
        out = Vector((0, -way.z, way.y))
        c, r = Vector((x, y, -row)), 3.5
        corners = [(-wide / 2, -thick / 2 + r), (-wide / 2 + r, -thick / 2), (wide / 2 - r, -thick / 2), (wide / 2, -thick / 2 + r),
                   (wide / 2, thick / 2 - r), (wide / 2 - r, thick / 2), (-wide / 2 + r, thick / 2), (-wide / 2, thick / 2 - r)]
        ring_ = [c + Vector((u, 0, 0)) + out * v for u, v in corners]
        rings.append([meters((p.x, p.y * side, p.z)) for p in (ring_ if side > 0 else ring_[::-1])])
    kit.rings(rings, 'Metal', (False, False))
    kit.lathe(at(836, SKID_ROW, side * SKID_Y), (1, 0, 0), [(0, 13 * P), (1.5 * P, 14.5 * P), (66.5 * P, 14.5 * P), (68 * P, 13 * P)], 'Metal', 12)
    # The step.
    kit.tube([at(452, 711, side * 193), at(902, 711, side * 193)], 8.5 * P, 'Metal', 10, round_ends=True)
    kit.box(at(477, 711, side * 184), (18 * P, 22 * P, 14 * P), 'Metal', None, 3 * P)
    kit.box(at(860, 711, side * 184), (40 * P, 22 * P, 14 * P), 'Metal', None, 3 * P)
    # Landing lights, always on.
    lamp, way = at(412, 677, side * 66), Vector((-1, side * 0.06, -0.16)).normalized()
    kit.lathe(lamp - way * 2 * P, -way, [(0, 17 * P), (9 * P, 16 * P), (18 * P, 10 * P), (22 * P, 5 * P)], 'Metal', 14)
    kit.lathe(lamp, way, [(-3 * P, 17.5 * P), (13 * P, 18.5 * P), (15 * P, 17 * P), (13 * P, 15 * P)], 'Metal', 16, (False, False))
    glow.lathe(lamp, way, [(12.5 * P, 15.5 * P), (15.5 * P, 10 * P), (16.5 * P, 0.4 * P)], 'LampAmber', 16, (False, True))
    kit.box(at(424, 667, side * 66), (12 * P, 9 * P, 16 * P), 'Metal', None, 2 * P)
# The two frames cross under the keel.
kit.tube([at(462, 673, -66), at(462, 674, 66)], 9 * P, 'Metal', 8)

# ---------------------------------------------------------------- camera: the fixed part

BALL = at(306, 735)
kit.box(at(322, 646), (62 * P, 66 * P, 22 * P), 'Black', None, 3 * P)
kit.box(at(314, 660), (90 * P, 86 * P, 23 * P), 'Metal', None, 4.5 * P)
kit.box(at(268, 660), (4 * P, 58 * P, 12 * P), 'Black', None, 1.4 * P)
kit.box(at(265.4, 660), (1.5 * P, 7 * P, 5 * P), 'Yellow', None, 0)
for side in (-1, 1):
    for x in (286, 342):
        kit.lathe(at(x, 660, side * 42), (0, side, 0), [(0, 4 * P), (2.4 * P, 4 * P), (3 * P, 3 * P)], 'Steel', 6, (False, True))
kit.lathe(at(306, 670), (0, 0, -1), [(0, 27 * P), (5 * P, 27 * P), (6 * P, 25 * P)], 'Black', 18)

# ---------------------------------------------------------------- cockpit

FLOOR = 606
inner = lambda x, row: max(abs(trace(('s', x, row))[1]) - 6, 0)
cabin = Part('Cabin')
xs = (283, 300, 325, 360, 410, 480, 570, 670, 769)
for a, b in zip(xs, xs[1:]):
    cabin.add([at(a, FLOOR, -inner(a, FLOOR)), at(b, FLOOR, -inner(b, FLOOR)), at(b, FLOOR, inner(b, FLOOR)), at(a, FLOOR, inner(a, FLOOR))], [(0, 1, 2, 3)], 'Floor')
wall = [np.array(on_section(769, math.radians(t))) for t in range(-60, 91, 10)]
wall = [Vector((769, max(p[1] - 3, 0), p[2] - (3 if p[2] > -488 else 0))) for p in wall]
loop = [meters(p) for p in wall] + [meters((p.x, -p.y, p.z)) for p in wall[-2::-1]]
face = tuple(range(len(loop)))
if (loop[1] - loop[0]).cross(loop[2] - loop[1]).x > 0:
    face = face[::-1]
cabin.add(loop, [face], 'Lining')

# Instrument hump with its screens, and the pedestal behind it.
rings = []
for x, wide, top in ((296, 22, 540), (304, 40, 505), (318, 49, 484), (342, 54, 472), (368, 55, 468), (388, 53, 471), (393, 48, 477)):
    ring_ = [at(x, FLOOR + (top - FLOOR) * math.sin(a) ** 0.62, wide * math.copysign(abs(math.cos(a)) ** 0.62, math.cos(a))) for a in (math.pi * k / 14 for k in range(15))]
    rings.append(ring_)
cabin.rings(rings, 'Dash')
for y, w in ((-27, 30), (27, 30)):
    cabin.box(at(394, 498, y), (3 * P, w * P, 24 * P), 'Screen', None, 1 * P)
cabin.box(at(394, 530, 0), (3 * P, 34 * P, 26 * P), 'Screen', None, 1 * P)
cabin.box(at(432, 583, 0), (78 * P, 30 * P, 46 * P), 'Dash', None, 5 * P)


def seat(x, y, row, wide=50, head=True):
    """A cushion whose top is at `row`, a leaning back and a headrest."""
    lean = Matrix.Rotation(math.radians(9), 3, 'Y')
    cabin.box(at(x, row + 8, y), (54 * P, wide * P, 17 * P), 'Seat', None, 6 * P)
    cabin.box(at(x + 2, (row + 16 + FLOOR) / 2, y), (40 * P, (wide - 12) * P, (FLOOR - row - 14) * P), 'Dash', None, 3 * P)
    foot = at(x + 28, row + 6, y)
    up = lean @ Vector((0, 0, 1))
    cabin.box(foot + up * 50 * P, (15 * P, wide * P, 104 * P), 'Seat', lean, 6 * P)
    for s in (-1, 1):
        cabin.box(foot + up * 46 * P + Vector((-7 * P, s * (wide / 2 - 5) * P, 0)), (12 * P, 11 * P, 84 * P), 'SeatDark', lean, 4 * P)
    if head:
        cabin.box(foot + up * 121 * P, (14 * P, wide * 0.62 * P, 30 * P), 'Seat', lean, 5.5 * P)


SEAT_X, SEAT_ROW, SEAT_Y = 500, 548, 74
for y in (-SEAT_Y, SEAT_Y):
    seat(SEAT_X, y, SEAT_ROW)
for y in (-100, 0, 100):
    seat(704, y, 556, 72 if y else 76, True)
# The pilot sits to starboard: stick between the knees, lever at the hip, pedals ahead.
# His grip ends on this stick: if it moves, change SEAT in scripts/heli_pilot_blender.py.
cabin.tube([at(448, FLOOR, SEAT_Y), at(453, 572, SEAT_Y), at(455, 534, SEAT_Y), at(456, 508, SEAT_Y)], [2.6 * P, 2.6 * P, 3 * P, 5 * P], 'Black', 7)
cabin.tube([at(512, 584, SEAT_Y - 34), at(490, 558, SEAT_Y - 34), at(463, 536, SEAT_Y - 34)], [2.8 * P, 3 * P, 4.4 * P], 'Black', 7)
for y in (-SEAT_Y, SEAT_Y):
    for s in (-1, 1):
        cabin.box(at(382, 592, y + s * 14), (4 * P, 15 * P, 22 * P), 'Steel', Matrix.Rotation(math.radians(-25), 3, 'Y'), 1.5 * P)

# ---------------------------------------------------------------- rotor hub

HUB = HUB_AT
# What stands still: the swashplate's lower ring on the cowling.
kit.lathe(at(788, 262), (0, 0, 1), [(0, 51 * P), (15 * P, 51 * P), (19 * P, 47 * P)], 'Metal', 24)
kit.lathe(at(788, 245), (0, 0, 1), [(0, 30 * P), (5 * P, 30 * P), (7 * P, 28 * P)], 'Black', 20)

rotor = Part('MainRotor', HUB)
rotor.turn = Matrix.Translation(HUB) @ Matrix.Scale(P, 4)
UP = (0, 0, 1)
rotor.lathe((0, 0, -57), UP, [(0, 27), (6, 27), (8, 24), (9, 14.5), (44, 14.5)], 'Metal', 16, (False, False))
rotor.lathe((0, 0, -20), UP, [(0, 20), (3, 25), (36, 25), (39, 20)], 'Metal', 12, spin=math.pi / 12)
rotor.lathe((0, 0, 18), UP, [(0, 36), (3, 43), (17, 44), (19, 41)], 'Black', 20)
rotor.lathe((0, 0, 36), UP, [(0, 58), (1.5, 62.5), (4, 63), (10, 56), (17, 46), (24, 33), (29, 19), (31.5, 7), (32, 0.4)], 'White', 28)
for arm in range(3):
    # The blurred disc's first blade lies along +X too (src/helicopter.js).
    rotor.turn = Matrix.Translation(HUB) @ Matrix.Rotation(arm * 2 * math.pi / 3, 4, 'Z') @ Matrix.Scale(P, 4)
    for z in (-15.5, 15.5):
        rotor.box((44, 0, z), (58, 30, 7), 'Metal', None, 2)
    rotor.box((47, 0, 0), (30, 25, 25), 'Black', None, 3)
    for s in (-1, 1):
        rotor.box((88, s * 11, 0), (72, 6, 20), 'Metal', None, 1.8)
    rotor.tube([(58, 0, 0), (106, 0, 0)], 4, 'Steel', 8, (False, False))
    rotor.box((113, 0, 0), (26, 31, 27), 'Metal', None, 3.5)
    for x, r in ((60, 6), (113, 7)):
        rotor.lathe((x, 0, -21 if x < 100 else -16), UP, [(0, r - 1), (1.5, r), (40.5 if x < 100 else 30.5, r), (42 if x < 100 else 32, r - 1)], 'Black', 8)
    # The blade's root. It ends where the blur is dense enough to take over.
    rings = []
    for x, wide, thick in ((124, 22, 19), (136, 25, 15), (158, 37, 8), (196, 40, 5), (240, 40, 3), (243, 36, 1)):
        rings.append([Vector((x, wide / 2 * math.cos(a), thick / 2 * math.sin(a))) for a in (2 * math.pi * k / 10 for k in range(10))])
    rotor.rings(rings, 'Metal', (False, True))
    # Pitch link down to the swashplate.
    rotor.tube([(41, 20, -14), (35, 20, -52)], 2.8, 'Steel', 6)
    rotor.box((36, 17, -52), (12, 16, 7), 'Metal', None, 2)

# ---------------------------------------------------------------- the fan in the fin

FAN_AT = at(FAN[0], -FAN[1])
fan = Part('TailRotor', FAN_AT)
for blade in range(10):
    fan.turn = Matrix.Translation(FAN_AT) @ Matrix.Rotation(blade * math.pi / 5, 4, 'Y') @ Matrix.Scale(P, 4)
    rings = []
    for r, wide, twist in ((30, 14, 40), (60, 17, 30), (91.5, 20, 22)):
        a = math.radians(twist)
        along, out = Vector((math.cos(a), math.sin(a), 0)), Vector((-math.sin(a), math.cos(a), 0))
        rings.append([Vector((0, 0, r)) + along * u * wide / 2 + out * v * 2.2 for u, v in ((-1, 0), (-0.5, -1), (0.6, -1), (1, 0), (0.6, 1), (-0.5, 1))])
    fan.rings(rings, 'Metal')
fan.turn = Matrix.Translation(FAN_AT) @ Matrix.Scale(P, 4)
fan.lathe((0, -11, 0), (0, 1, 0), [(0, 34), (2, 37), (20, 37), (22, 34)], 'Black', 20)
for s in (-1, 1):
    fan.lathe((0, 0, 0), (0, s, 0), [(8, 29), (15, 29), (19, 25), (21.5, 16), (22.3, 6), (22.3, 5)], 'White', 20, (False, False))
    fan.lathe((0, 0, 0), (0, s, 0), [(22, 5.2), (24, 4.6), (25.4, 2.4)], 'Red', 10, (False, True))
# What carries it: two struts across the duct, behind the blades.
kit.turn = Matrix.Translation(FAN_AT) @ Matrix.Scale(P, 4)
for a in (30, 150, 270):
    turn = Matrix.Rotation(math.radians(a), 3, 'Y')
    kit.box(turn @ Vector((66, 0, 0)) + Vector((0, 0, 0)), (62, 4, 5), 'Black', turn, 1.2)
kit.turn = None

# ---------------------------------------------------------------- the part of the camera that pans

pan = Part('GimbalPan', at(306, 677))
pan.turn = Matrix.Translation(at(306, 677)) @ Matrix.Scale(P, 4)
pan.lathe((0, 0, 0.5), (0, 0, -1), [(0, 22), (4, 22)], 'Steel', 18, (False, False))
pan.box((0, 0, -6.5), (30, 100, 9), 'Metal', None, 2.5)
for side in (-1, 1):
    # The fork's arms, with their motors on the axle.
    pan.box((0, side * 53, -32), (27, 9, 52), 'Metal', None, 3)
    pan.box((0, side * 50, -11), (29, 16, 14), 'Metal', None, 4)
    pan.lathe((0, side * 46, -58), (0, side, 0), [(0, 20), (13, 20), (16, 17)], 'Black', 16)
    pan.lathe((0, side * 62, -58), (0, side, 0), [(0, 9), (2, 7.5)], 'Steel', 10, (False, True))
pan_node = pan.build()

# ---------------------------------------------------------------- the part that tilts, with the lens

tilt = Part('GimbalTilt', BALL)
tilt.turn = Matrix.Translation(BALL) @ Matrix.Scale(P, 4)
FORWARD, SIDES = (-1, 0, 0), 24
tilt.lathe((0, 0, 0), FORWARD, [(-34, 16), (-31, 26), (-24, 33.5), (-14, 36.5), (18, 37), (21, 34), (28, 34), (30, 36.5), (50, 36.5), (52, 34.5)], 'Metal', SIDES, (True, False))
tilt.lathe((0, 0, 0), FORWARD, [(52, 34.5), (53, 36), (64, 36), (65, 34.5)], 'Yellow', SIDES, (False, False))
tilt.lathe((0, 0, 0), FORWARD, [(65, 34.5), (67, 37), (90, 37.5), (95, 35.5), (95, 31), (84, 27.5)], 'Black', SIDES, (False, False))
tilt.lathe((0, 0, 0), FORWARD, [(84, 27.6), (88, 19), (90, 9), (90.4, 0.4)], 'Lens', SIDES, (False, True))
for side in (-1, 1):
    tilt.lathe((0, side * 30, 0), (0, side, 0), [(0, 17), (16, 17)], 'Black', 14, (False, False))
tilt.box((-2, 0, 36), (26, 24, 5), 'Black', None, 1.5)
tilt.box((22, 0, -32), (18, 30, 10), 'Black', None, 2)
tilt_node = tilt.build(parent=pan_node)

# ---------------------------------------------------------------- put together and write


def empty(name, at, parent=None):
    o = bpy.data.objects.new(name, None)
    scene.collection.objects.link(o)
    o.parent = parent
    o.location = Vector(at) - (parent.matrix_world.translation if parent else Vector())
    return o


body = empty('Body', (0, 0, 0))
parts = [skin_o, lining_o, kit.build(), glow.build(), cabin.build()]
for o in parts:
    o.parent = body
rotor_o, fan_o = rotor.build(), fan.build()
empty('GimbalLens', BALL + Vector((-90 * P, 0, 0)), tilt_node)
empty('PilotSeat', at(SEAT_X, SEAT_ROW, SEAT_Y))
bpy.context.view_layer.update()

# The camera must turn all the way round, at every tilt, without its barrel meeting the ship.
solid = []
for o in (skin_o, parts[2], parts[3]):
    base = [o.matrix_world @ v.co for v in o.data.vertices]
    solid.append(BVHTree.FromPolygons(base, [tuple(p.vertices) for p in o.data.polygons]))
tight = (9, None)
for turn in range(0, 360, 10):
    for lean in (-0.26, 0, 0.3, 0.7, 1.1, 1.52):
        for d, r in ((60, 36.5), (93, 37.5)):
            for k in range(8):
                a = k * math.pi / 4
                p = Matrix.Rotation(math.radians(turn), 3, 'Z') @ Matrix.Rotation(-lean, 3, 'Y') @ Vector((-d, r * math.cos(a), r * math.sin(a)))
                p = BALL + p * P
                for tree in solid:
                    gap = tree.find_nearest(p)[3]
                    if gap < tight[0]:
                        tight = (gap, (turn, lean, d))
print(f'camera clears the ship by {tight[0] * 100:.0f} cm at (pan, tilt, reach) {tight[1]}')

count = lambda o: sum(len(p.vertices) - 2 for p in o.data.polygons)
total = {o.name: count(o) for o in scene.objects if o.type == 'MESH'}
print('triangles', sum(total.values()), total)

bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_animations=False, export_yup=True, export_apply=False, export_texcoords=False)
bpy.ops.wm.save_as_mainfile(filepath=BLEND, compress=True)
print('wrote', os.path.normpath(OUT), os.path.getsize(OUT))

# ---------------------------------------------------------------- check pictures

if '--' in sys.argv:
    folder = sys.argv[sys.argv.index('--') + 1]
    only = sys.argv[sys.argv.index('--') + 2:]
    scene.render.engine = 'BLENDER_EEVEE'
    scene.eevee.taa_render_samples = 16
    scene.view_settings.view_transform = 'Standard'
    world = bpy.data.worlds.new('w')
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs[0].default_value = (0.62, 0.66, 0.74, 1)
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy = 2.6
    sun.rotation_euler = (0.7, -0.5, 0)
    scene.collection.objects.link(sun)
    # See-through here too, so the cockpit can be judged.
    glass = MATS['Glass'].node_tree.nodes['Principled BSDF']
    glass.inputs['Alpha'].default_value = 0.35
    MATS['Glass'].surface_render_method = 'BLENDED'
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    scene.collection.objects.link(cam)
    scene.camera = cam
    mid = at(887, 443.5)
    for name, eye, look, lens, size in (
        ('side', (mid.x, -30, mid.z), mid, 0, (1774, 887)), ('three', (-13, -11, 3), (-0.8, 0, -0.2), 42, (1600, 900)), ('front', (-24, 0, -0.4), (0, 0, -0.2), 70, (1000, 1000)),
        ('nose', (-9, -5, 1.2), (-3.6, -0.3, -0.2), 40, (1600, 900)), ('rig', (-8.6, -4.2, -1.5), (-4.3, 0, -1.9), 45, (1400, 900)), ('hub', (-4, -5, 5), (-0.6, 0, 2.3), 45, (1400, 900)),
        ('tail', (9.5, -7, 1.5), (6.2, 0, 0.2), 42, (1400, 900)), ('rear', (11, 8, 5), (1, 0, 0), 42, (1400, 900)), ('top', (1, -0.01, 30), (1, 0, 0), -16, (1600, 900)),
        ('cabin', at(395, 420, -30), at(520, 480, 40), 18, (1400, 900)), ('under', (-8, -7, -6), (-1.5, 0, -1), 42, (1400, 900))):
        if only and name not in only:
            continue
        scene.render.resolution_x, scene.render.resolution_y = size
        cam.data.type = 'PERSP' if lens > 0 else 'ORTHO'
        cam.data.ortho_scale = 1774 * PX if lens == 0 else abs(lens) or 1
        cam.data.lens = lens if lens > 0 else 50
        cam.location = eye
        cam.rotation_euler = (Vector(look) - Vector(eye)).to_track_quat('-Z', 'Y').to_euler()
        scene.render.filepath = os.path.join(folder, f'heli_{name}.png')
        bpy.ops.render.render(write_still=True)
