"""Builds public/models/fish.glb: three low-poly fish that gather round a sunk truck (src/curiousFish.js).

Clown, Tang and Idol, each one closed, flat-shaded mesh about 1 m long, colored per corner from src/palette.js.
No textures. In the game the nose is +Z, up is +Y and the left side is +X.

The swim is two shape keys a quarter of a beat apart. Weighted by the cosine and sine of one angle they add up
to a wave that runs from head to tail, so the game can beat each fish at its own pace from that angle alone.
A third key, Turn, bends the fish to its left (negative: right). The clip in the file is one beat of the swim.

Run headless, from prototype/:
    Blender -b --factory-startup --python scripts/fish_blender.py
Set FISH_PREVIEW=/some/file.png to render a picture of them too.
"""
import math
import os
import re

import bmesh
import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'public', 'models', 'fish.glb')
BLEND = os.path.join(HERE, '..', 'originals', 'fish.blend')
SIDES = 8
MIDDLE = 0.42  # how far back from the nose the origin sits
FPS, BEAT = 30, 24  # frames in one beat of the tail

palette = open(os.path.join(HERE, '..', 'src', 'palette.js')).read()


def shade(name):
    value = int(re.search(rf'const {name} = 0x([0-9a-f]+)', palette).group(1), 16)
    srgb = [(value >> s & 255) / 255 for s in (16, 8, 0)]
    return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in srgb) + (1.0,)


ORANGE, BLUE, DEEP, CREAM, BLACK = (shade(n) for n in ('ORANGE', 'BLUE', 'BLUE_DEEP', 'CREAM', 'CHARCOAL'))


def at(side, back, up):
    """side: out to its left. back: from the nose. up: from the middle line."""
    return Vector((side, back - MIDDLE, up))


class Fish:
    def __init__(self, name, profile):
        self.name = name
        self.profile = profile
        self.bm = bmesh.new()
        self.color = self.bm.loops.layers.float_color.new('Color')
        self.paddle = {}  # vertex -> how far out on a side fin, signed by side

    def size(self, back):
        """Top, bottom and half width there."""
        p = self.profile
        for a, b in zip(p, p[1:]):
            if back <= b[0]:
                f = max(0, (back - a[0]) / (b[0] - a[0]))
                return [a[i] + (b[i] - a[i]) * f for i in (1, 2, 3)]
        return list(p[-1][1:])

    def face(self, verts, color):
        f = self.bm.faces.new(verts)
        for loop in f.loops:
            loop[self.color] = color
        return f

    def body(self, bands, curve=0.0, paint=None):
        """bands: (where it ends, color), from the nose. curve: how far their middles bow back."""
        stops = {self.profile[0][0]: None}
        for end, _ in bands:
            stops[end] = None
        for p in self.profile:  # shape rings too, unless a band edge is there already
            if all(abs(p[0] - s) > 0.03 for s in stops):
                stops[p[0]] = None
        stops = sorted(stops)
        rings = []
        for back in stops:
            top, bottom, wide = self.size(back)
            mid, tall = (top + bottom) / 2, (top - bottom) / 2
            bow = curve * min(1, back / 0.15) * min(1, (stops[-1] - back) / 0.15)
            ring = []
            for i in range(SIDES):
                a = 2 * math.pi * i / SIDES
                ring.append(self.bm.verts.new(at(wide * math.sin(a), back + bow * abs(math.sin(a)), mid + tall * math.cos(a))))
            rings.append(ring)
        for k in range(len(rings) - 1):
            centre = (stops[k] + stops[k + 1]) / 2
            color = next(c for end, c in bands if centre <= end)
            for i in range(SIDES):
                j = (i + 1) % SIDES
                row = min(i, SIDES - 1 - i)  # 0 along the back, 3 along the belly
                c = paint(centre, row, color) if paint else color
                self.face((rings[k][i], rings[k][j], rings[k + 1][j], rings[k + 1][i]), c)
        self.face(list(reversed(rings[0])), BLACK)  # the mouth
        self.face(rings[-1], bands[-1][1])

    def plate(self, outline, color, edge=None, rim=0.016, thick=0.009, place=None):
        """A fin: an outline of (back, up) points, thickest inside its rim, which can have its own color."""
        n = len(outline)
        pts = [Vector(p) for p in outline]
        area = sum(pts[i].x * pts[(i + 1) % n].y - pts[(i + 1) % n].x * pts[i].y for i in range(n))
        if area < 0:
            pts.reverse()
        inner = []
        for i in range(n):
            a = (pts[i] - pts[i - 1]).normalized()
            b = (pts[(i + 1) % n] - pts[i]).normalized()
            inward = Vector((-a.y - b.y, a.x + b.x)).normalized()
            inner.append(pts[i] + inward * rim / max(0.45, inward.dot(Vector((-a.y, a.x)))))
        place = place or (lambda side, p: at(side, p.x, p.y))
        new = self.bm.verts.new
        outer = [new(place(0, p)) for p in pts]
        made = list(outer)
        for s in (1, -1):
            flat = [new(place(s * thick, p)) for p in inner]
            made += flat
            for i in range(n):
                j = (i + 1) % n
                quad = (outer[i], outer[j], flat[j], flat[i])
                self.face(quad if s > 0 else quad[::-1], edge or color)
            self.face(flat if s > 0 else flat[::-1], color)
        return made

    def side_fins(self, back, up, long, tall, color, edge=None):
        wide = self.surface(back, up)
        shape = [(0, 0.3 * tall), (0.55 * long, 0.55 * tall), (long, 0.15 * tall), (0.8 * long, -0.45 * tall), (0.1 * long, -0.35 * tall)]
        for s in (1, -1):
            # Swept back, standing well off the body.
            def place(thick, p, s=s):
                return at(s * (wide - 0.012 + p.x * 0.62 + thick * 0.8), back + p.x * 0.78 - thick * 0.6, up + p.y - p.x * 0.25)
            for v in self.plate(shape, color, edge, rim=0.012, thick=0.006, place=place):
                self.paddle[v] = s * max(0, abs(v.co.x) - wide) / long

    def surface(self, back, up):
        top, bottom, wide = self.size(back)
        h = (up - (top + bottom) / 2) / ((top - bottom) / 2)
        return wide * math.sqrt(max(0, 1 - h * h))

    def eyes(self, back, up, r):
        e = 0.02
        w = self.surface(back, up)
        tilt = Vector((1, -(self.surface(back + e, up) - self.surface(back - e, up)) / (2 * e),
                       -(self.surface(back, up + e) - self.surface(back, up - e)) / (2 * e))).normalized()
        for s in (1, -1):
            n = Vector((s * tilt.x, tilt.y, tilt.z))
            across = n.cross(Vector((0, 0, 1))).normalized()
            over = across.cross(n)
            centre = at(s * w, back, up)

            def ring(radius, out, count=8, shift=(0, 0)):
                return [self.bm.verts.new(centre + n * out + across * (radius * math.cos(a) + shift[0]) + over * (radius * math.sin(a) + shift[1]))
                        for a in (2 * math.pi * (i + 0.5) / count for i in range(count))]

            def wall(low, high, color):
                m = len(low)
                for i in range(m):
                    self.face((low[i], high[i], high[(i + 1) % m], low[(i + 1) % m]), color)

            white = [ring(r * 1.05, -0.02), ring(r, 0.006), ring(r * 0.74, 0.010)]
            wall(white[0], white[1], CREAM)
            wall(white[1], white[2], CREAM)
            dark = ring(r * 0.4, 0.018)
            wall(white[2], dark, BLACK)
            self.face(dark[::-1], BLACK)
            glint = ring(r * 0.2, 0.0195, 4, (-s * r * 0.24, r * 0.3))
            self.face(glint[::-1], CREAM)

    def finish(self):
        bm = self.bm
        bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
        # Which way a face points decides whether it is seen: check every loose piece on its own.
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.verts.index_update()
        paddle = {v.index: d for v, d in self.paddle.items()}
        mesh = bpy.data.meshes.new(self.name)
        bm.to_mesh(mesh)
        bm.free()
        mesh.color_attributes.active_color_index = 0
        mesh.materials.append(material)
        obj = bpy.data.objects.new(self.name, mesh)
        bpy.context.collection.objects.link(obj)

        obj.shape_key_add(name='Basis')
        a, b, turn = (obj.shape_key_add(name=n, from_mix=False) for n in ('SwimA', 'SwimB', 'Turn'))
        for key in (a, b, turn):
            key.slider_min, key.value = -1, 0
        for v in mesh.vertices:
            back = v.co.y + MIDDLE
            # The head barely moves; the tail swings widest.
            reach = 0.014 + 0.115 * max(0, back - 0.15) ** 1.7
            wave = back * 4.6
            a.data[v.index].co.x += reach * math.sin(wave)
            b.data[v.index].co.x -= reach * math.cos(wave)
            turn.data[v.index].co.x += 0.42 * (back - 0.4) ** 2
            out = paddle.get(v.index, 0)
            a.data[v.index].co.z += abs(out) * 0.07
            b.data[v.index].co.y += abs(out) * 0.045
        for frame in range(BEAT + 1):
            p = 2 * math.pi * frame / BEAT
            a.value, b.value = math.cos(p), math.sin(p)
            a.keyframe_insert('value', frame=frame)
            b.keyframe_insert('value', frame=frame)
        mesh.shape_keys.animation_data.action.name = f'{self.name}Swim'
        print(self.name, len(mesh.vertices), 'vertices', sum(len(p.vertices) - 2 for p in mesh.polygons), 'triangles')
        return obj


bpy.ops.wm.read_homefile(use_empty=True)
scene = bpy.context.scene
scene.render.fps = FPS
scene.frame_start, scene.frame_end = 0, BEAT
material = bpy.data.materials.new('Fish')
material.use_nodes = True
bsdf = material.node_tree.nodes['Principled BSDF']
bsdf.inputs['Roughness'].default_value = 0.6
paint = material.node_tree.nodes.new('ShaderNodeVertexColor')
paint.layer_name = 'Color'
material.node_tree.links.new(paint.outputs['Color'], bsdf.inputs['Base Color'])

# (back from the nose, top, bottom, half width)
clown = Fish('Clown', [
    (0, 0.004, -0.030, 0.014), (0.055, 0.080, -0.078, 0.052), (0.15, 0.145, -0.130, 0.084), (0.30, 0.188, -0.172, 0.104),
    (0.45, 0.180, -0.176, 0.098), (0.60, 0.126, -0.130, 0.068), (0.71, 0.076, -0.080, 0.038), (0.79, 0.066, -0.070, 0.020)])
clown.body([(0.175, ORANGE), (0.192, BLACK), (0.268, CREAM), (0.285, BLACK), (0.415, ORANGE), (0.432, BLACK), (0.525, CREAM),
            (0.542, BLACK), (0.675, ORANGE), (0.69, BLACK), (0.735, CREAM), (0.75, BLACK), (0.79, ORANGE)], curve=0.035)
clown.plate([(0.27, 0.15), (0.26, 0.235), (0.31, 0.29), (0.38, 0.285), (0.43, 0.225), (0.45, 0.15)], ORANGE, BLACK)
clown.plate([(0.47, 0.13), (0.475, 0.215), (0.53, 0.245), (0.60, 0.22), (0.64, 0.15), (0.63, 0.08)], ORANGE, BLACK)
clown.plate([(0.48, -0.13), (0.50, -0.225), (0.56, -0.255), (0.62, -0.215), (0.64, -0.14), (0.62, -0.08)], ORANGE, BLACK)
clown.plate([(0.29, -0.14), (0.33, -0.255), (0.39, -0.265), (0.41, -0.20), (0.38, -0.14)], ORANGE, BLACK)
clown.plate([(0.76, 0.045), (0.84, 0.115), (0.93, 0.125), (0.985, 0.075), (1.0, -0.005), (0.985, -0.085), (0.93, -0.13), (0.84, -0.12), (0.76, -0.05)],
            ORANGE, BLACK)
clown.side_fins(0.335, -0.035, 0.15, 0.15, ORANGE, BLACK)
clown.eyes(0.098, 0.030, 0.030)

tang = Fish('Tang', [
    (0, 0.000, -0.034, 0.014), (0.05, 0.075, -0.085, 0.040), (0.13, 0.158, -0.148, 0.068), (0.26, 0.222, -0.208, 0.092),
    (0.42, 0.232, -0.222, 0.092), (0.57, 0.180, -0.176, 0.066), (0.69, 0.088, -0.090, 0.034), (0.78, 0.048, -0.050, 0.018)])


def tang_paint(back, row, color):
    # The dark sweep along the back, down round to the tail, and a deeper belly.
    if 0.17 < back < 0.74 and row == 0 or 0.45 < back < 0.72 and row == 1:
        return BLACK
    return DEEP if row == 3 else color


tang.body([(0.195, BLUE), (0.78, BLUE)], curve=0.02, paint=tang_paint)
tang.plate([(0.17, 0.15), (0.21, 0.245), (0.32, 0.295), (0.48, 0.290), (0.62, 0.225), (0.70, 0.13), (0.66, 0.075), (0.42, 0.18)], BLACK, DEEP)
tang.plate([(0.36, -0.18), (0.40, -0.27), (0.52, -0.275), (0.64, -0.20), (0.70, -0.12), (0.66, -0.07), (0.50, -0.16)], DEEP, BLACK)
tang.plate([(0.26, -0.17), (0.31, -0.275), (0.355, -0.27), (0.36, -0.19)], BLUE, DEEP)
tang.plate([(0.745, 0.035), (0.84, 0.095), (0.985, 0.185), (0.955, 0.07), (0.945, 0.0), (0.955, -0.07), (0.985, -0.185), (0.84, -0.10), (0.745, -0.038)],
           ORANGE, BLACK, rim=0.013)
tang.side_fins(0.27, -0.03, 0.17, 0.17, BLUE, BLACK)
tang.eyes(0.112, 0.048, 0.030)

idol = Fish('Idol', [
    (0, -0.030, -0.056, 0.010), (0.07, 0.006, -0.070, 0.026), (0.13, 0.090, -0.110, 0.046), (0.22, 0.225, -0.205, 0.066),
    (0.36, 0.300, -0.285, 0.076), (0.50, 0.262, -0.270, 0.064), (0.62, 0.130, -0.140, 0.038), (0.71, 0.052, -0.058, 0.017)])
idol.body([(0.055, ORANGE), (0.10, CREAM), (0.24, BLACK), (0.40, CREAM), (0.585, BLACK), (0.655, CREAM), (0.71, BLACK)], curve=0.03)
idol.plate([(0.25, 0.22), (0.27, 0.36), (0.34, 0.47), (0.52, 0.575), (0.78, 0.635), (1.06, 0.625), (0.78, 0.585), (0.56, 0.49), (0.47, 0.38), (0.47, 0.23)],
           CREAM, rim=0.012)
idol.plate([(0.43, 0.23), (0.45, 0.365), (0.54, 0.33), (0.63, 0.20), (0.67, 0.09), (0.60, 0.10)], BLACK, CREAM, rim=0.012)
idol.plate([(0.38, -0.24), (0.42, -0.36), (0.50, -0.42), (0.57, -0.32), (0.63, -0.18), (0.66, -0.08), (0.58, -0.12)], BLACK, CREAM, rim=0.012)
idol.plate([(0.24, -0.18), (0.29, -0.33), (0.335, -0.345), (0.35, -0.24)], BLACK)
idol.plate([(0.68, 0.035), (0.77, 0.095), (0.88, 0.155), (0.855, 0.06), (0.85, 0.0), (0.855, -0.065), (0.88, -0.16), (0.77, -0.10), (0.68, -0.04)],
           BLACK, CREAM, rim=0.013)
idol.side_fins(0.27, -0.045, 0.14, 0.14, CREAM)
idol.eyes(0.155, 0.045, 0.028)

fish = [f.finish() for f in (clown, tang, idol)]
bpy.ops.export_scene.gltf(
    filepath=OUT, export_format='GLB', export_yup=True, export_normals=False, export_texcoords=False, export_morph=True,
    export_morph_normal=False, export_vertex_color='MATERIAL', export_all_vertex_colors=False, export_animations=True, export_animation_mode='ACTIONS',
    export_optimize_animation_size=False)
print('wrote', os.path.getsize(OUT), 'bytes')
if os.path.isdir(os.path.dirname(BLEND)):
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)

preview = os.environ.get('FISH_PREVIEW')
if preview:
    for row, (frame, yaw) in enumerate(((0, 90), (0, 50), (8, 0))):
        for i, f in enumerate(fish):
            c = f.copy()
            c.data = f.data.copy()
            c.data.shape_keys.animation_data_clear()
            p = 2 * math.pi * frame / BEAT
            c.data.shape_keys.key_blocks['SwimA'].value = math.cos(p)
            c.data.shape_keys.key_blocks['SwimB'].value = math.sin(p)
            c.location = ((i - 1) * 1.35, 0, -row * 1.15)
            c.rotation_euler = (math.radians(50) if row == 2 else 0, 0, math.radians(yaw))
            scene.collection.objects.link(c)
    for f in fish:
        f.hide_render = True
    cam = bpy.data.objects.new('Cam', bpy.data.cameras.new('Cam'))
    cam.data.type, cam.data.ortho_scale = 'ORTHO', 4.4
    cam.location, cam.rotation_euler = (0, -8, -1.05), (math.radians(90), 0, 0)
    scene.collection.objects.link(cam)
    sun = bpy.data.objects.new('Sun', bpy.data.lights.new('Sun', 'SUN'))
    sun.data.energy, sun.rotation_euler = 3, (math.radians(40), 0, math.radians(25))
    scene.collection.objects.link(sun)
    scene.world = bpy.data.worlds.new('World')
    scene.world.color = (0.4, 0.45, 0.47)
    scene.camera = cam
    scene.view_settings.view_transform = 'Standard'
    scene.render.resolution_x, scene.render.resolution_y = 1300, 1060
    scene.render.filepath = preview
    bpy.ops.render.render(write_still=True)
