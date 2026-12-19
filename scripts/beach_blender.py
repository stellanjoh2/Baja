"""Builds the lighthouse-beach kit: lounge chairs, a sun umbrella, and the toon NPCs in shorts.

People are the Sketchfab demo character with the shirt, shoes, socks and cap removed.
Two lie on chairs, one stands in the shallows, two float in a swim pose.
Each piece sits on the origin. Chairs and the standing person have their feet on z = 0
and local -Y toward the sea (glTF +Z after export). Swimmers have the waterline at z = 0,
head toward -Y.

Run headless:
    Blender -b --factory-startup --python prototype/scripts/beach_blender.py
"""
import math
import os

import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, '..', 'originals', 'models', 'lowpoly_toon_characters_free_demo_animations.glb')
OUT = os.path.join(HERE, '..', 'public', 'models', 'beach_kit.glb')
BLEND = os.path.join(HERE, '..', 'originals', 'beach_kit.blend')
PREVIEW = os.path.join(HERE, '_beach_preview.png')
PREVIEW_SIDE = os.path.join(HERE, '_beach_side.png')

# Cloth columns on the 16-wide palette, picked for shorts that read at a distance.
# Skin stays on the bottom-row skin columns the crowd shader uses.
SHORTS = {
    'ChairA': 2,
    'ChairB': 6,
    'Wader': 9,
    'SwimmerA': 4,
    'SwimmerB': 1,
}
SKIN = {
    'ChairA': 13,
    'ChairB': 12,
    'Wader': 14,
    'SwimmerA': 15,
    'SwimmerB': 13,
}


def principal(mat_name, color, rough=0.72):
    mat = bpy.data.materials.new(mat_name)
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Base Color'].default_value = (*color, 1)
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = 0.0
    return mat


def link(obj, col=None):
    (col or bpy.context.scene.collection).objects.link(obj)
    return obj


def new_mesh(name, bm, mat):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    me.materials.append(mat)
    for poly in me.polygons:
        poly.use_smooth = False
    link(obj)
    return obj


def cube(bm, center, size, rot_x=0.0):
    import bmesh
    m = Matrix.Translation(center) @ Matrix.Rotation(rot_x, 4, 'X') @ Matrix.Diagonal((*size, 1))
    bmesh.ops.create_cube(bm, size=1, matrix=m)


def palette_column(obj):
    uvs = [l.uv for l in obj.data.uv_layers.active.data]
    u = sum(c.x for c in uvs) / len(uvs)
    return int(u * 16)


def shift_column(obj, column):
    if not obj.data.uv_layers.active:
        return
    current = palette_column(obj)
    du = (column - current) / 16
    for loop in obj.data.uv_layers.active.data:
        loop.uv.x += du


def aim(arm, bone, direction):
    pb = arm.pose.bones[bone]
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


def character_parts():
    arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
    meshes = []
    for o in bpy.data.objects:
        if o.type != 'MESH':
            continue
        if not any(mod.type == 'ARMATURE' for mod in o.modifiers):
            continue
        meshes.append(o)
    return arm, meshes


def part_kind(obj):
    name = obj.data.name.lower()
    if 'body' in name:
        return 'body'
    if 'short' in name:
        return 'shorts'
    return None


def duplicate_character():
    arm, meshes = character_parts()
    bpy.ops.object.select_all(action='DESELECT')
    arm.select_set(True)
    for m in meshes:
        m.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.duplicate()
    copies = list(bpy.context.selected_objects)
    arm_copy = next(o for o in copies if o.type == 'ARMATURE')
    mesh_copies = [o for o in copies if o.type == 'MESH']
    return arm_copy, mesh_copies


def bake_person(pose, label):
    arm, meshes = duplicate_character()
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode='POSE')
    pose(arm)
    bpy.ops.object.mode_set(mode='OBJECT')

    keep = []
    for m in meshes:
        kind = part_kind(m)
        if kind is None:
            bpy.data.objects.remove(m, do_unlink=True)
            continue
        shift_column(m, SKIN[label] if kind == 'body' else SHORTS[label])
        bpy.context.view_layer.objects.active = m
        for mod in list(m.modifiers):
            if mod.type == 'ARMATURE':
                bpy.ops.object.modifier_apply(modifier=mod.name)
        keep.append(m)
    bpy.data.objects.remove(arm, do_unlink=True)

    bpy.ops.object.select_all(action='DESELECT')
    for m in keep:
        m.select_set(True)
    bpy.context.view_layer.objects.active = keep[0]
    if len(keep) > 1:
        bpy.ops.object.join()
    person = bpy.context.view_layer.objects.active
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    person.name = person.data.name = label
    return person


def spin(obj, angle, pivot):
    obj.data.transform(
        Matrix.Translation(pivot) @ Matrix.Rotation(angle, 4, 'X') @ Matrix.Translation(-pivot)
    )
    obj.data.update()


def grounding(obj):
    vs = [v.co for v in obj.data.vertices]
    return Vector((
        (min(v.x for v in vs) + max(v.x for v in vs)) / 2,
        (min(v.y for v in vs) + max(v.y for v in vs)) / 2,
        min(v.z for v in vs),
    ))


def move_verts(obj, delta):
    obj.data.transform(Matrix.Translation(delta))
    obj.data.update()


def pose_arms_down(arm):
    aim(arm, 'LeftArm_09', Vector((0.22, -0.08, -1)))
    aim(arm, 'LeftForeArm_010', Vector((0.12, -0.05, -1)))
    aim(arm, 'RightArm_014', Vector((-0.22, -0.08, -1)))
    aim(arm, 'RightForeArm_015', Vector((-0.12, -0.05, -1)))


def pose_swim(arm, lead='left'):
    # The bind pose faces +Y. Crawl: one arm reaches that way, the other recovers.
    if lead == 'left':
        aim(arm, 'LeftArm_09', Vector((0.2, 1, 0.05)))
        aim(arm, 'LeftForeArm_010', Vector((0.05, 1, -0.05)))
        aim(arm, 'RightArm_014', Vector((-0.45, -0.15, -0.55)))
        aim(arm, 'RightForeArm_015', Vector((-0.15, 0.05, -1)))
    else:
        aim(arm, 'RightArm_014', Vector((-0.2, 1, 0.05)))
        aim(arm, 'RightForeArm_015', Vector((-0.05, 1, -0.05)))
        aim(arm, 'LeftArm_09', Vector((0.45, -0.15, -0.55)))
        aim(arm, 'LeftForeArm_010', Vector((0.15, 0.05, -1)))
    pb = arm.pose.bones['Head_06']
    pb.rotation_mode = 'XYZ'
    pb.rotation_euler.x = math.radians(24)


def pose_sun(arm, knee=False):
    # Arms a little out from the ribs so they rest on the sling, not inside the chest.
    aim(arm, 'LeftArm_09', Vector((0.85, 0.25, -0.7)))
    aim(arm, 'LeftForeArm_010', Vector((0.35, 0.15, -1)))
    aim(arm, 'RightArm_014', Vector((-0.85, 0.25, -0.7)))
    aim(arm, 'RightForeArm_015', Vector((-0.35, 0.15, -1)))
    if knee:
        pb = arm.pose.bones['LeftLeg_020']
        pb.rotation_mode = 'XYZ'
        pb.rotation_euler.x = math.radians(-32)


def lay(obj, angle_deg):
    zs = [v.co.z for v in obj.data.vertices]
    pivot = Vector((0, 0, (min(zs) + max(zs)) * 0.52))
    spin(obj, math.radians(angle_deg), pivot)
    return pivot


def seat_height(y):
    # Foot at y=-0.82 sits low; the head end at y=+0.72 is propped up.
    t = (y - (-0.82)) / (0.72 - (-0.82))
    t = max(0.0, min(1.0, t))
    return 0.22 + t * 0.36


def drop_onto_seat(obj):
    vs = obj.data.vertices
    gaps = sorted(v.co.z - seat_height(v.co.y) for v in vs if abs(v.co.x) < 0.16)
    gap = gaps[max(0, len(gaps) // 10)]
    ys = [v.co.y for v in vs]
    mid_y = (min(ys) + max(ys)) / 2
    move_verts(obj, Vector((-sum(v.co.x for v in vs) / len(vs), 0.05 - mid_y, 0.03 - gap)))


def build_chair(name, fabric_color):
    import bmesh
    wood = principal(name + 'Wood', (0.62, 0.38, 0.18), 0.8)
    cloth = principal(name + 'Cloth', fabric_color, 0.85)
    tilt = -math.atan2(0.36, 1.54)

    frame = bmesh.new()
    for side in (-1, 1):
        x = side * 0.36
        cube(frame, Vector((x, -0.05, 0.42)), Vector((0.045, 1.62, 0.04)), tilt)
        cube(frame, Vector((x, -0.78, 0.12)), Vector((0.045, 0.045, 0.24)))
        cube(frame, Vector((x, 0.62, 0.30)), Vector((0.045, 0.045, 0.58)))
    cube(frame, Vector((0, -0.78, 0.16)), Vector((0.68, 0.04, 0.04)))
    cube(frame, Vector((0, 0.62, 0.34)), Vector((0.68, 0.04, 0.04)))
    chair = new_mesh(name + 'Frame', frame, wood)

    sling = bmesh.new()
    # A short grid so the cloth sags between the rails.
    cols, rows = 6, 14
    y0, y1 = -0.78, 0.68
    verts = []
    for j in range(rows + 1):
        vrow = []
        y = y0 + (y1 - y0) * j / rows
        z = seat_height(y)
        for i in range(cols + 1):
            x = -0.30 + 0.60 * i / cols
            sag = 0.025 * (1 - (x / 0.30) ** 2)
            vrow.append(sling.verts.new((x, y, z - sag)))
        verts.append(vrow)
    sling.verts.ensure_lookup_table()
    for j in range(rows):
        for i in range(cols):
            sling.faces.new((verts[j][i], verts[j][i + 1], verts[j + 1][i + 1], verts[j + 1][i]))
    cloth_mesh = new_mesh(name + 'Sling', sling, cloth)
    cloth_mesh.parent = chair
    return chair


def build_bar():
    """Counter, awning and three stools. Front is -Y, which exports as glTF +Z toward the sea."""
    import bmesh

    wood = principal('BarWood', (0.55, 0.32, 0.16), 0.78)
    top_mat = principal('BarTop', (0.93, 0.86, 0.72), 0.55)
    cloth = principal('BarAwning', (0.86, 0.33, 0.24), 0.72)
    seat = principal('BarStool', (0.95, 0.9, 0.82), 0.62)
    cool = principal('BarCooler', (0.9, 0.92, 0.9), 0.45)
    lid = principal('BarCoolerLid', (0.18, 0.55, 0.52), 0.5)
    glass = principal('BarBottle', (0.22, 0.55, 0.42), 0.22)

    body = bmesh.new()
    cube(body, Vector((0, 0.12, 0.52)), Vector((2.5, 0.55, 1.0)))
    bar = new_mesh('BeachBar', body, wood)

    top = bmesh.new()
    cube(top, Vector((0, 0.08, 1.06)), Vector((2.7, 0.72, 0.06)))
    top_mesh = new_mesh('BarTop', top, top_mat)
    top_mesh.parent = bar

    roof = bmesh.new()
    for x, y in ((-1.2, 0.32), (1.2, 0.32), (-1.2, -0.55), (1.2, -0.55)):
        cube(roof, Vector((x, y, 1.05)), Vector((0.06, 0.06, 2.1)))
    cube(roof, Vector((0, -0.12, 2.12)), Vector((2.9, 1.4, 0.05)))
    awning = new_mesh('BarAwning', roof, cloth)
    awning.parent = bar

    for i, x in enumerate((-0.85, 0.0, 0.85)):
        stool_bm = bmesh.new()
        bmesh.ops.create_cone(
            stool_bm, cap_ends=True, segments=8,
            radius1=0.16, radius2=0.16, depth=0.06,
            matrix=Matrix.Translation((x, -0.72, 0.68)),
        )
        bmesh.ops.create_cone(
            stool_bm, cap_ends=True, segments=6,
            radius1=0.035, radius2=0.035, depth=0.65,
            matrix=Matrix.Translation((x, -0.72, 0.32)),
        )
        stool = new_mesh(f'BarStool{i}', stool_bm, seat)
        stool.parent = bar

    box = bmesh.new()
    cube(box, Vector((1.55, 0.12, 0.28)), Vector((0.48, 0.4, 0.52)))
    cooler = new_mesh('BarCooler', box, cool)
    cooler.parent = bar
    cap = bmesh.new()
    cube(cap, Vector((1.55, 0.12, 0.56)), Vector((0.5, 0.42, 0.06)))
    cooler_lid = new_mesh('BarCoolerLid', cap, lid)
    cooler_lid.parent = bar

    for i, x in enumerate((-0.4, -0.22, 0.48)):
        bottle_bm = bmesh.new()
        bmesh.ops.create_cone(
            bottle_bm, cap_ends=True, segments=6,
            radius1=0.035, radius2=0.028, depth=0.22,
            matrix=Matrix.Translation((x, -0.02, 1.2)),
        )
        bottle = new_mesh(f'BarBottle{i}', bottle_bm, glass)
        bottle.parent = bar
    return bar


def build_umbrella():
    import bmesh
    pole_mat = principal('UmbrellaPole', (0.93, 0.91, 0.86), 0.45)
    canopy_mat = principal('Canopy', (0.86, 0.29, 0.22), 0.6)
    cap_mat = principal('UmbrellaCap', (0.95, 0.93, 0.88), 0.4)

    pole_bm = bmesh.new()
    bmesh.ops.create_cone(
        pole_bm, cap_ends=True, segments=8,
        radius1=0.022, radius2=0.018, depth=1.78,
        matrix=Matrix.Translation((0, 0, 0.89)),
    )
    pole = new_mesh('Umbrella', pole_bm, pole_mat)

    canopy_bm = bmesh.new()
    rim_z, peak_z, radius = 1.78, 2.08, 1.05
    peak = canopy_bm.verts.new((0, 0, peak_z))
    rim = []
    for i in range(8):
        a = i / 8 * math.tau
        rim.append(canopy_bm.verts.new((math.cos(a) * radius, math.sin(a) * radius, rim_z)))
    canopy_bm.verts.ensure_lookup_table()
    for i in range(8):
        canopy_bm.faces.new((peak, rim[i], rim[(i + 1) % 8]))
    canopy = new_mesh('Canopy', canopy_bm, canopy_mat)
    canopy.parent = pole

    cap_bm = bmesh.new()
    bmesh.ops.create_cone(
        cap_bm, cap_ends=True, segments=8,
        radius1=0.05, radius2=0.0, depth=0.09,
        matrix=Matrix.Translation((0, 0, peak_z + 0.02)),
    )
    cap = new_mesh('UmbrellaCap', cap_bm, cap_mat)
    cap.parent = pole
    return pole


def bounds(obj):
    pts = []
    for o in [obj, *obj.children_recursive]:
        if o.type != 'MESH':
            continue
        for v in o.data.vertices:
            pts.append(o.matrix_world @ v.co)
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    return lo, hi


def turn_around(obj):
    obj.data.transform(Matrix.Rotation(math.pi, 4, 'Z'))
    obj.data.update()


def show_only(roots, shown):
    for root in roots:
        hide = root is not shown
        root.hide_render = hide
        for child in root.children_recursive:
            child.hide_render = hide


def render_to(path, eye, target, samples=24, ortho=None):
    scene = bpy.context.scene
    cam = scene.camera
    cam.location = eye
    cam.rotation_euler = (target - eye).to_track_quat('-Z', 'Y').to_euler()
    cam.data.type = 'ORTHO' if ortho else 'PERSP'
    if ortho:
        cam.data.ortho_scale = ortho
    scene.render.filepath = path
    scene.render.resolution_x = 1100
    scene.render.resolution_y = 620
    engines = [i.identifier for i in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items]
    for eng in ('BLENDER_EEVEE', 'BLENDER_EEVEE_NEXT'):
        if eng in engines:
            try:
                scene.render.engine = eng
            except TypeError as err:
                print('ENGINE', err)
                continue
            if hasattr(scene, 'eevee'):
                scene.eevee.taa_render_samples = samples
            break
    else:
        scene.render.engine = 'BLENDER_WORKBENCH'
    bpy.ops.render.render(write_still=True)
    print('PREVIEW', path)


def main():
    import bmesh  # noqa: F401  (used by helpers)

    bpy.ops.wm.read_homefile(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=SRC)

    for o in list(bpy.data.objects):
        if o.type == 'MESH' and not any(mod.type == 'ARMATURE' for mod in o.modifiers):
            bpy.data.objects.remove(o, do_unlink=True)

    arm0, meshes0 = character_parts()
    print('PARTS')
    for m in meshes0:
        print(f'  {part_kind(m)} {m.data.name} verts={len(m.data.vertices)} col={palette_column(m)}')
    print('ARM', tuple(round(c, 3) for c in arm0.matrix_world.to_scale()))

    # Bind pose faces +Y. A positive X spin lays them face-up with the head toward -Y;
    # the half turn puts the feet on -Y, which becomes glTF +Z (toward the sea).
    sun_a = bake_person(lambda arm: pose_sun(arm, knee=False), 'ChairA')
    lay(sun_a, 70)
    turn_around(sun_a)
    drop_onto_seat(sun_a)
    chair_a = build_chair('ChairA', (0.93, 0.45, 0.32))
    sun_a.parent = chair_a

    sun_b = bake_person(lambda arm: pose_sun(arm, knee=True), 'ChairB')
    lay(sun_b, 76)
    turn_around(sun_b)
    drop_onto_seat(sun_b)
    chair_b = build_chair('ChairB', (0.95, 0.86, 0.42))
    sun_b.parent = chair_b

    wader = bake_person(pose_arms_down, 'Wader')
    # Toes already point -Y, which is glTF +Z, the same way the chairs face the sea.
    foot = grounding(wader)
    move_verts(wader, Vector((-foot.x, -foot.y, -foot.z)))

    swim_a = bake_person(lambda arm: pose_swim(arm, 'left'), 'SwimmerA')
    lay(swim_a, -86)
    turn_around(swim_a)
    settle_swimmer(swim_a)

    swim_b = bake_person(lambda arm: pose_swim(arm, 'right'), 'SwimmerB')
    lay(swim_b, -84)
    turn_around(swim_b)
    settle_swimmer(swim_b)

    umbrella = build_umbrella()
    bar = build_bar()

    # Hide the imported source so the preview is only the kit.
    for o in (arm0, *meshes0):
        if o.name in bpy.data.objects:
            o.hide_render = True
            o.hide_set(True)

    scene = bpy.context.scene
    world = bpy.data.worlds.new('BeachPreview')
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes['Background']
    bg.inputs[0].default_value = (0.62, 0.72, 0.78, 1)
    bg.inputs[1].default_value = 1.0
    light = bpy.data.lights.new('Sun', 'SUN')
    light.energy = 3.2
    light_obj = bpy.data.objects.new('Sun', light)
    link(light_obj)
    light_obj.rotation_euler = (math.radians(48), math.radians(8), math.radians(36))
    cam_data = bpy.data.cameras.new('Cam')
    cam_data.lens = 42
    cam = bpy.data.objects.new('Cam', cam_data)
    link(cam)
    scene.camera = cam

    roots = [chair_a, chair_b, wader, swim_a, swim_b, umbrella, bar]
    show_only(roots, chair_a)
    render_to(PREVIEW_SIDE, Vector((3.2, 0, 0.55)), Vector((0, 0, 0.45)), samples=16, ortho=3.1)
    show_only(roots, swim_a)
    render_to(PREVIEW.replace('.png', '_swim.png'), Vector((3.2, 0, 0.3)), Vector((0, 0, 0.1)), samples=16, ortho=2.6)
    for root in roots:
        root.hide_render = False
        for child in root.children_recursive:
            child.hide_render = False
    lineup = [Vector((i * 2.6, 0, 0)) for i in range(len(roots))]
    for root, loc in zip(roots, lineup):
        root.location = loc
    render_to(PREVIEW, Vector((6.5, -8.5, 2.6)), Vector((6.5, 0, 0.6)), ortho=16)
    for root in roots:
        root.location = Vector((0, 0, 0))

    for root in roots:
        lo, hi = bounds(root)
        size = hi - lo
        print(f'PIECE {root.name} {size.x:.2f} x {size.y:.2f} x {size.z:.2f} lo={tuple(round(c, 2) for c in lo)}')

    bpy.ops.object.select_all(action='DESELECT')
    for root in roots:
        root.select_set(True)
        for child in root.children_recursive:
            child.select_set(True)
    bpy.context.view_layer.objects.active = roots[0]
    bpy.ops.export_scene.gltf(
        filepath=OUT,
        use_selection=True,
        export_format='GLB',
        export_apply=True,
        export_image_format='JPEG',
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_animations=False,
    )
    print(f'BEACH file {os.path.getsize(OUT) / 1e6:.2f} MB')
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)


def settle_swimmer(obj):
    """Chest on z = 0, body centered. Head stays toward -Y so glTF +Z is the way they swim."""
    vs = list(obj.data.vertices)
    zs = sorted(v.co.z for v in vs)
    # Back is the high side on a face-down float; the waterline crosses the ribs.
    water = zs[int(len(zs) * 0.62)]
    cx = sum(v.co.x for v in vs) / len(vs)
    cy = sum(v.co.y for v in vs) / len(vs)
    move_verts(obj, Vector((-cx, -cy, -water)))


if __name__ == '__main__':
    main()
