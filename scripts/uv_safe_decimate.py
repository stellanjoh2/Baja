"""Removes triangles from a mesh without moving what the player sees.

Used by plants_from_tanku_blender.py and palms_from_tanku_blender.py before export.

Each step merges one vertex into a neighbour (a half-edge collapse), so no new positions, UVs or
normals are made: every kept corner keeps its own. A step is taken only if the result still matches
the original mesh at sample points spread over every original triangle (its corners, edge midpoints
and middle), looked up by UV:

- the point with the same UV lies within `tol` meters of where it was, so the texture neither slides
  nor stretches and the shape stays the same;
- its normal turns by at most `max_turn` degrees, so the shading does not facet;
- a cut-out edge (an open border) only moves along itself, within `uv_tol` in UV, so no leaf is cropped;
- UV seams and hard edges stay where they are, and no triangle flips in 3D or in UV.

Errors are always measured against the original mesh, so they never add up past the limits.
"""
import heapq
import itertools
import math

import bmesh
from mathutils import Vector

EPS = 1e-6


def _same(a, b, eps=1e-5):
    return (a - b).length <= eps


def _bary(p, a, b, c):
    """Barycentric weights of 2D point p in triangle abc, or None if degenerate."""
    v0, v1, v2 = b - a, c - a, p - a
    d = v0.x * v1.y - v1.x * v0.y
    if abs(d) < 1e-12:
        return None
    w1 = (v2.x * v1.y - v1.x * v2.y) / d
    w2 = (v0.x * v2.y - v2.x * v0.y) / d
    return 1 - w1 - w2, w1, w2


def _seg_dist2(p, a, b):
    ab = b - a
    t = 0.0 if ab.length_squared < 1e-16 else max(0.0, min(1.0, (p - a).dot(ab) / ab.length_squared))
    return (p - (a + ab * t)).length, t


def _key(co):
    return (round(co.x, 4), round(co.y, 4), round(co.z, 4))


def border_points(objs):
    """Positions of open-border vertices, for pinning edges shared between meshes (stripe borders)."""
    out = []
    for obj in objs:
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        out.append({_key(v.co) for v in bm.verts if v.is_boundary})
        bm.free()
    return out


def decimate(obj, tol, max_turn=8.0, uv_tol=0.002, keep=None, pinned=None):
    """Collapse what can go within the limits. Returns (faces before, faces after).

    `tol` and `max_turn` may also be functions of a sample's original position, for parts that are
    seen less (a palm's buried foot).

    Open borders that touch another border (a UV seam split by the glTF importer, or `pinned`
    positions from a neighbouring mesh) keep every vertex, so the two sides can never part."""
    tol_at = tol if callable(tol) else (lambda co: tol)
    turn_at = max_turn if callable(max_turn) else (lambda co: max_turn)
    me = obj.data
    corner_normals = [Vector(n.vector) for n in me.corner_normals]
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.faces.ensure_lookup_table()
    uv = bm.loops.layers.uv.active
    # Other UV sets (an AO map's, say) must keep their seams and lookups too.
    extra = [layer for layer in bm.loops.layers.uv.values() if layer.name != uv.name]

    def more(loop):
        return [Vector(loop[layer].uv) for layer in extra]
    nl = bm.loops.layers.float_vector.new('baked_normal')
    for f in bm.faces:
        for loop in f.loops:
            loop[nl] = corner_normals[loop.index]
    before = len(bm.faces)
    pinned = set(pinned or ())
    seen = {}
    for v in bm.verts:
        if v.is_boundary:
            k = _key(v.co)
            if k in seen:
                pinned.add(k)
            seen[k] = True
    held = {v for v in bm.verts if v.is_boundary and _key(v.co) in pinned}

    # Samples of the original surface: (uv, position, normal). Each sits on one face at a time.
    samples = {}
    for f in bm.faces:
        ls = list(f.loops)
        pts = [(Vector(l[uv].uv), l.vert.co.copy(), Vector(l[nl]), more(l)) for l in ls]
        mids = []
        for i in range(3):
            a, b = pts[i], pts[(i + 1) % 3]
            mids.append(((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]).normalized(),
                         [(x + y) / 2 for x, y in zip(a[3], b[3])]))
        c = (sum((p[0] for p in pts), Vector((0, 0))) / 3, sum((p[1] for p in pts), Vector()) / 3,
             sum((p[2] for p in pts), Vector()).normalized(),
             [sum(xs, Vector((0, 0))) / 3 for xs in zip(*(p[3] for p in pts))])
        samples[f] = [(s_uv, s_co, s_n, tol_at(s_co), math.cos(math.radians(turn_at(s_co))), s_more)
                      for s_uv, s_co, s_n, s_more in pts + mids + [c]]

    def loop_of(f, v):
        for loop in f.loops:
            if loop.vert is v:
                return loop
        return None

    def continuous(e):
        """True if the two faces on this edge share UV and normal at both ends."""
        if len(e.link_faces) != 2:
            return False
        f1, f2 = e.link_faces
        for v in e.verts:
            a, b = loop_of(f1, v), loop_of(f2, v)
            if not _same(Vector(a[uv].uv), Vector(b[uv].uv)) or not _same(Vector(a[nl]), Vector(b[nl]), 1e-4):
                return False
            if any(not _same(x, y) for x, y in zip(more(a), more(b))):
                return False
        return True

    def plan(u, v):
        """What collapsing u into v makes, or None if not allowed. Returns (error, edits)."""
        if u in held or (keep is not None and keep(u)):
            return None
        e = bm.edges.get((u, v))
        if e is None:
            return None
        if u.is_boundary and not e.is_boundary:
            return None
        if any(len(x.link_faces) > 2 for x in u.link_edges):
            return None
        dead = [f for f in e.link_faces]
        moved = [f for f in u.link_faces if f not in dead]
        if not moved:
            return None
        # Link condition: shared neighbours must be exactly the dead triangles' third corners.
        nu = {x.other_vert(u) for x in u.link_edges}
        nv = {x.other_vert(v) for x in v.link_edges}
        thirds = {w for f in dead for w in f.verts if w is not u and w is not v}
        if (nu & nv) != thirds:
            return None
        # For each moved face, which dead face lies on its side of any seam: walk around u.
        side = {}
        for f0 in dead:
            stack, seen = [f0], {f0}
            while stack:
                f = stack.pop()
                for x in f.edges:
                    if u not in x.verts or x is e or not continuous(x):
                        continue
                    for g in x.link_faces:
                        if g not in seen:
                            seen.add(g)
                            stack.append(g)
                            if g in moved:
                                if g in side and side[g] is not f0:
                                    a, b = loop_of(side[g], v), loop_of(f0, v)
                                    if not (_same(Vector(a[uv].uv), Vector(b[uv].uv)) and _same(Vector(a[nl]), Vector(b[nl]), 1e-4)
                                            and all(_same(x, y) for x, y in zip(more(a), more(b)))):
                                        return None
                                side.setdefault(g, f0)
        if any(f not in side for f in moved):
            return None
        # The new triangles: corners as (vert, uv, normal).
        new = []
        for f in moved:
            ref = loop_of(side[f], v)
            corners = []
            for loop in f.loops:
                if loop.vert is u:
                    corners.append((v, Vector(ref[uv].uv), Vector(ref[nl]), ref))
                else:
                    corners.append((loop.vert, Vector(loop[uv].uv), Vector(loop[nl]), loop))
            p = [c[0].co for c in corners]
            n_new = (p[1] - p[0]).cross(p[2] - p[0])
            if n_new.length < 1e-10:
                return None
            if n_new.normalized().dot(f.normal) < 0.5:
                return None
            q = [c[1] for c in corners]
            a_new = (q[1] - q[0]).x * (q[2] - q[0]).y - (q[2] - q[0]).x * (q[1] - q[0]).y
            ql = [Vector(l[uv].uv) for l in f.loops]
            a_old = (ql[1] - ql[0]).x * (ql[2] - ql[0]).y - (ql[2] - ql[0]).x * (ql[1] - ql[0]).y
            if a_new * a_old <= 0 or abs(a_new) < 1e-9:
                return None
            if bm.faces.get([c[0] for c in corners]) is not None:
                return None
            new.append((f, corners))
        # Every sample from the old fan must still be matched by the new fan.
        worst = 0.0
        for f in u.link_faces:
            for s_uv, s_co, s_n, s_tol, cos_turn, s_more in samples[f]:
                best = None
                for _, corners in new:
                    w = _bary(s_uv, corners[0][1], corners[1][1], corners[2][1])
                    if w is None:
                        continue
                    if min(w) >= -1e-4:
                        best = (0.0, w, corners)
                        break
                    # Outside: distance to this triangle's UV border, for cut-out borders.
                    d = min(_seg_dist2(s_uv, corners[i][1], corners[(i + 1) % 3][1])[0] for i in range(3))
                    if best is None or d < best[0]:
                        best = (d, w, corners)
                if best is None or best[0] > uv_tol:
                    return None
                d_uv, w, corners = best
                if d_uv > 0:
                    w = [max(0.0, x) for x in w]
                    t = sum(w)
                    w = [x / t for x in w]
                co = corners[0][0].co * w[0] + corners[1][0].co * w[1] + corners[2][0].co * w[2]
                n = (corners[0][2] * w[0] + corners[1][2] * w[1] + corners[2][2] * w[2])
                if n.length < 1e-6:
                    return None
                for k, want in enumerate(s_more):
                    got = sum((more(c[3])[k] * wk for c, wk in zip(corners, w)), Vector((0, 0)))
                    if (got - want).length > uv_tol:
                        return None
                err = (co - s_co).length
                if err > s_tol or n.normalized().dot(s_n) < cos_turn:
                    return None
                worst = max(worst, err / s_tol + (1 - n.normalized().dot(s_n)) / (1 - cos_turn) * 0.25 + d_uv / uv_tol * 0.25)
        return worst, new, dead

    def apply(u, v, new, dead):
        # Hand samples on: each to the new triangle that holds its UV (or the nearest one).
        pool = [s for f in u.link_faces for s in samples.pop(f)]
        made = []
        for f, corners in new:
            g = bm.faces.new([c[0] for c in corners], f)
            for loop, c in zip(g.loops, corners):
                loop.copy_from(c[3])
            made.append((g, corners))
        for f in list(u.link_faces):
            bm.faces.remove(f)
        bm.verts.remove(u)
        for g, _ in made:
            samples[g] = []
        for s in pool:
            best = None
            for g, corners in made:
                w = _bary(s[0], corners[0][1], corners[1][1], corners[2][1])
                d = 0.0 if w is not None and min(w) >= -1e-4 else min(
                    _seg_dist2(s[0], corners[i][1], corners[(i + 1) % 3][1])[0] for i in range(3))
                if best is None or d < best[0]:
                    best = (d, g)
                if d == 0.0:
                    break
            samples[best[1]].append(s)
        return [g for g, _ in made]

    heap = []
    stamp = {}
    order = itertools.count()

    def push(u, v):
        if not u.is_valid or not v.is_valid:
            return
        r = plan(u, v)
        key = (id(u), id(v))
        stamp[key] = stamp.get(key, 0) + 1
        if r is not None:
            heapq.heappush(heap, (r[0], stamp[key], next(order), u, v))

    for e in bm.edges:
        a, b = e.verts
        push(a, b)
        push(b, a)

    while heap:
        cost, st, _, u, v = heapq.heappop(heap)
        if not u.is_valid or not v.is_valid or stamp.get((id(u), id(v))) != st:
            continue
        r = plan(u, v)
        if r is None:
            continue
        if r[0] > cost + 1e-9:
            push(u, v)
            continue
        ring = {x.other_vert(u) for x in u.link_edges}
        apply(u, v, r[1], r[2])
        near = set(ring)
        for w in ring:
            if w.is_valid:
                near.update(x.other_vert(w) for x in w.link_edges)
        for a in near:
            if not a.is_valid:
                continue
            for x in a.link_edges:
                b = x.other_vert(a)
                push(a, b)
                push(b, a)

    after = len(bm.faces)
    normals = []
    bm.faces.ensure_lookup_table()
    bm.to_mesh(me)
    bm2 = bmesh.new()
    bm2.from_mesh(me)
    nl2 = bm2.loops.layers.float_vector['baked_normal']
    for f in bm2.faces:
        for loop in f.loops:
            normals.append((loop.index, Vector(loop[nl2])))
    bm2.free()
    bm.free()
    normals.sort(key=lambda x: x[0])
    me.normals_split_custom_set([n.normalized() for _, n in normals])
    attr = me.attributes.get('baked_normal')
    if attr:
        me.attributes.remove(attr)
    me.update()
    return before, after
