import * as THREE from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { pointAtS, terrainHeight } from './track.js'
import { PROP_GROUPS } from './vehicle.js'
import { aoOff } from './aoMarks.js'

// Wooden farm fences around the center chicane's mesa (the farm zone), from
// fence_kit.glb (scripts/fence_blender.py). Same wood as the harbor docks.
//
// Every section is SEG long along its local +X with the ground at y = 0 and
// carries no posts; a shared post stands on every joint so the rails butt on
// its face and a run of any length reads as one fence. Sections hop along an
// offset of the centerline in straight SEG chords, so curves turn at the posts.
// Each section is sheared, not tilted, to follow the ground: posts stay plumb.
const URL = '/models/fence_kit.glb'
// The kit is authored at 3 m sections; in the world it stands 20% larger.
const SCALE = 1.2
const SEG = 3 * SCALE
const HEIGHT = 1.25 * SCALE
// Collider half thickness: thick enough that a fast hull can't slip into it.
const HALF_T = 0.22

// Ramming. The rails give way when the visible truck meets them at this many m/s
// square to the fence; anything gentler still bumps the solid wall.
const RAM_SPEED = 3
// Share of the truck's speed each broken section costs.
const RAM_LOSS = 0.06
// The visible truck, tires included: where the ground falls away from the road the rails
// meet the wheels, not the bumper. Must reach below the hull, or the wall stops it first.
const TRUCK_HALF = { x: 1.3, y: 0.88, z: 2.6 }
const TRUCK_CENTER = new THREE.Vector3(0, 0.98, 0)
// Centre line of the rails in front of the posts, and the heights of the two rails.
const RAIL_Z = 0.12 * SCALE
const RAIL_HEIGHTS = [0.46 * SCALE, 0.93 * SCALE]
const PLANK_MASS = 12
// Loose planks only meet the ground and cones: no truck, wheel ray, post or standing rail
// touches them, so a board on the road can't trip anyone.
const LOOSE_GROUPS = (0x10 << 16) | 0x1

// side +1 is the right of travel; lateral is metres from the centerline.
// Rails face the road. Only the split-rail farm fence is used in the world.
// The climb north is fenced both sides, the top hairpin on its inside; on the
// run south the fence is on the lake side.
const RUNS = [
  { s0: 338, s1: 416, side: 1, lateral: 9, seed: 1 },
  { s0: 344, s1: 404, side: -1, lateral: 8.5, seed: 2 },
  { s0: 426, s1: 488, side: 1, lateral: 9.5, seed: 3 },
  { s0: 500, s1: 564, side: -1, lateral: 9, seed: 4 },
]

// Rail runs mostly alternate the two intact sections; now and then a broken or
// X-braced one. Seeded so a run looks the same every load.
function railPiece(rand) {
  const r = rand()
  if (r < 0.1) return 'Fence_Rail_Broken'
  if (r < 0.2) return 'Fence_Cross'
  return r < 0.6 ? 'Fence_Rail_A' : 'Fence_Rail_B'
}

function mulberry(seed) {
  let a = seed * 0x9e3779b9
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function offsetAt(s, run) {
  const p = pointAtS(s)
  const lat = run.side * run.lateral
  return { x: p.x + p.fz * lat, z: p.z - p.fx * lat, cx: p.x, cz: p.z }
}

// Posts along the offset line, SEG apart as the crow flies.
function postsOf(run) {
  const pts = [offsetAt(run.s0, run)]
  let s = run.s0
  while (s < run.s1) {
    const prev = pts[pts.length - 1]
    let lo = s
    let hi = s + SEG * 2
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2
      const q = offsetAt(mid, run)
      if (Math.hypot(q.x - prev.x, q.z - prev.z) < SEG) lo = mid
      else hi = mid
    }
    s = hi
    if (s > run.s1 + SEG * 0.5) break
    pts.push(offsetAt(s, run))
  }
  return pts
}

let cache = null

// Every post and section of every run, with ground heights.
export function fenceLayout() {
  if (cache) return cache
  const posts = []
  const sections = []
  for (const run of RUNS) {
    const rand = mulberry(run.seed)
    const pts = postsOf(run)
    for (const p of pts) p.y = terrainHeight(p.x, p.z)
    for (const p of pts) {
      posts.push({
        x: p.x,
        y: p.y,
        z: p.z,
        yaw: (rand() - 0.5) * 0.16,
        kind: 'Fence_Post',
      })
    }
    for (let i = 0; i + 1 < pts.length; i++) {
      let a = pts[i]
      let b = pts[i + 1]
      // Local +Z (the nailed face) must point at the road.
      const ux = (b.x - a.x) / SEG
      const uz = (b.z - a.z) / SEG
      const mx = (a.x + b.x) / 2
      const mz = (a.z + b.z) / 2
      const toRoad = (a.cx - mx) * -uz + (a.cz - mz) * ux
      if (toRoad < 0) [a, b] = [b, a]
      sections.push({
        a,
        b,
        kind: railPiece(rand),
      })
    }
  }
  cache = { posts, sections }
  return cache
}

// For scatter that should keep clear of the fence line.
let fenceBox = null

export function nearFence(x, z, pad = 0) {
  const r = 0.6 + pad
  const { sections } = fenceLayout()
  if (!fenceBox) {
    fenceBox = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity }
    for (const { a, b } of sections) {
      fenceBox.x0 = Math.min(fenceBox.x0, a.x, b.x)
      fenceBox.z0 = Math.min(fenceBox.z0, a.z, b.z)
      fenceBox.x1 = Math.max(fenceBox.x1, a.x, b.x)
      fenceBox.z1 = Math.max(fenceBox.z1, a.z, b.z)
    }
  }
  if (x < fenceBox.x0 - r || x > fenceBox.x1 + r || z < fenceBox.z0 - r || z > fenceBox.z1 + r) return false
  for (const { a, b } of sections) {
    const dx = b.x - a.x
    const dz = b.z - a.z
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (SEG * SEG)))
    if (Math.hypot(a.x + dx * t - x, a.z + dz * t - z) < r) return true
  }
  return false
}

const _m = new THREE.Matrix4()
const _q = new THREE.Quaternion()
const _e = new THREE.Euler()

function sectionMatrix({ a, b }, out) {
  const ux = (b.x - a.x) / SEG
  const uz = (b.z - a.z) / SEG
  const slope = (b.y - a.y) / SEG
  // Columns: along (with the rise per metre), up, and the road-facing side.
  const k = SCALE
  return out.set(
    ux * k, 0, -uz * k, a.x,
    slope * k, k, 0, a.y,
    uz * k, 0, ux * k, a.z,
    0, 0, 0, 1,
  )
}

function postMatrix(p, out) {
  _q.setFromEuler(_e.set(0, p.yaw, 0))
  return out.compose(new THREE.Vector3(p.x, p.y, p.z), _q, new THREE.Vector3(SCALE, SCALE, SCALE))
}

// One upright box per section, turned only about Y: no pitch, so neighbours
// meet flush at the post instead of leaving a lip on a slope. It spans from
// below the lower post foot to above the higher rail top. Fences are in their
// own collision group: the hull hits them, the wheel rays don't, so a truck
// that runs into a fence bounces off instead of climbing onto the rails.
//
// Each post has its own collider, asleep until a section beside it is gone.
function addColliders(world, RAPIER, posts, sections) {
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
  const walls = sections.map(({ a, b }) => {
    const yaw = Math.atan2(-(b.z - a.z), b.x - a.x)
    _q.setFromEuler(_e.set(0, yaw, 0))
    const y0 = Math.min(a.y, b.y) - 0.4
    const y1 = Math.max(a.y, b.y) + HEIGHT
    return world.createCollider(
      RAPIER.ColliderDesc.cuboid(SEG / 2, (y1 - y0) / 2, HALF_T)
        .setCollisionGroups(PROP_GROUPS)
        .setFriction(0.2)
        .setTranslation((a.x + b.x) / 2, (y0 + y1) / 2, (a.z + b.z) / 2)
        .setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w }),
      body,
    )
  })
  const poles = posts.map((p) => {
    const pole = world.createCollider(
      RAPIER.ColliderDesc.cylinder((HEIGHT + 0.4) / 2, HALF_T)
        .setCollisionGroups(PROP_GROUPS)
        .setFriction(0.2)
        .setTranslation(p.x, p.y + (HEIGHT - 0.4) / 2, p.z),
      body,
    )
    pole.setEnabled(false)
    return pole
  })
  return { walls, poles }
}

// Cuts a section's mesh into its planks, each with its own nails. Returns index lists.
function splitPlanks(geometry) {
  const pos = geometry.getAttribute('position')
  const index = geometry.index.array
  const ids = new Map()
  const weld = []
  for (let i = 0; i < pos.count; i++) {
    const key = [pos.getX(i), pos.getY(i), pos.getZ(i)].map((v) => Math.round(v * 1e4)).join()
    if (!ids.has(key)) ids.set(key, ids.size)
    weld.push(ids.get(key))
  }
  const parent = [...ids.values()]
  const find = (i) => {
    while (parent[i] !== i) i = parent[i]
    return i
  }
  for (let t = 0; t < index.length; t += 3) {
    parent[find(weld[index[t + 1]])] = find(weld[index[t]])
    parent[find(weld[index[t + 2]])] = find(weld[index[t]])
  }
  const parts = new Map()
  for (let t = 0; t < index.length; t += 3) {
    const root = find(weld[index[t]])
    if (!parts.has(root)) parts.set(root, [])
    parts.get(root).push(index[t], index[t + 1], index[t + 2])
  }
  const planks = []
  const nails = []
  const v = new THREE.Vector3()
  for (const tris of parts.values()) {
    const box = new THREE.Box3()
    for (const i of tris) box.expandByPoint(v.fromBufferAttribute(pos, i))
    if (box.max.x - box.min.x < 0.2) {
      nails.push({ tris, at: box.getCenter(new THREE.Vector3()) })
      continue
    }
    // Ends of the board's centre line.
    const ends = [box.min.x, box.max.x].map((x) => {
      const near = new Set(tris.filter((i) => Math.abs(pos.getX(i) - x) < 0.12))
      const end = new THREE.Vector3()
      for (const i of near) end.add(v.fromBufferAttribute(pos, i))
      return end.divideScalar(near.size)
    })
    planks.push({ tris, ends })
  }
  const line = new THREE.Line3()
  for (const nail of nails) {
    let best = null
    let bestD = Infinity
    for (const plank of planks) {
      line.set(plank.ends[0], plank.ends[1]).closestPointToPoint(nail.at, true, v)
      const d = v.distanceTo(nail.at)
      if (d < bestD) {
        bestD = d
        best = plank
      }
    }
    best.nails = (best.nails ?? []).concat(nail.tris)
  }
  return planks.map(({ tris, ends, nails: own = [] }) => ({ tris, ends, all: tris.concat(own) }))
}

function instance(group, src, items, toMatrix) {
  if (!src || items.length === 0) return null
  const mesh = new THREE.InstancedMesh(src.geometry, src.material, items.length)
  mesh.name = `${src.name}_x${items.length}`
  mesh.castShadow = true
  mesh.receiveShadow = true
  if (src.geometry.getAttribute('color')) src.material.vertexColors = true
  if (src.material.map) src.material.map.anisotropy = 8
  items.forEach((item, i) => mesh.setMatrixAt(i, toMatrix(item, _m)))
  mesh.instanceMatrix.needsUpdate = true
  mesh.computeBoundingSphere()
  group.add(mesh)
  return mesh
}

const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0)

// One instanced mesh per plank shape, with a slot for every section of that kind.
// Not drawn at all until the first of them breaks loose.
function loosePlanks(group, src, count) {
  return splitPlanks(src.geometry).map(({ tris, ends, all }) => {
    const geometry = new THREE.BufferGeometry()
    for (const [name, attribute] of Object.entries(src.geometry.attributes)) geometry.setAttribute(name, attribute)
    geometry.setIndex(all)
    const mesh = new THREE.InstancedMesh(geometry, src.material, count)
    mesh.name = `${src.name}_Loose`
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.frustumCulled = false
    mesh.visible = false
    for (let i = 0; i < count; i++) mesh.setMatrixAt(i, HIDDEN)
    group.add(mesh)
    const pos = geometry.getAttribute('position')
    const points = [...new Set(tris)].map((i) => new THREE.Vector3().fromBufferAttribute(pos, i))
    return { mesh, ends, points }
  })
}

// Colliders go in now; the meshes follow when the glb arrives.
// hit() goes before the physics step, so a rammed section is out of the way before the
// solver can stop the truck on it; sync() after it; reset() nails everything back up.
export function addFences(world, scene, RAPIER) {
  const { posts, sections } = fenceLayout()
  const { walls, poles } = addColliders(world, RAPIER, posts, sections)
  const group = new THREE.Group()
  group.name = 'Fences'
  scene.add(group)

  // Where each section sits in its kind's instanced mesh, and the posts at its ends.
  const perKind = {}
  const states = sections.map((section, i) => {
    const slot = perKind[section.kind] ?? 0
    perKind[section.kind] = slot + 1
    const { a, b } = section
    return {
      section,
      slot,
      wall: walls[i],
      poles: poles.filter((_, k) => [a, b].some((e) => e.x === posts[k].x && e.z === posts[k].z)),
      x: (a.x + b.x) / 2,
      z: (a.z + b.z) / 2,
      nx: -(b.z - a.z) / SEG,
      nz: (b.x - a.x) / SEG,
      broken: false,
    }
  })
  const meshes = {}
  const pieces = {}
  const loose = []
  let ready = false

  const inv = new THREE.Quaternion()
  const p0 = new THREE.Vector3()
  const p1 = new THREE.Vector3()

  // How far along the rail (0..1) the truck's box meets it, or -1. ahead is seconds of travel.
  function railHit(state, height, t, v, ahead) {
    const { a, b } = state.section
    const ox = state.nx * RAIL_Z - t.x - v.x * ahead
    const oy = height - t.y - v.y * ahead
    const oz = state.nz * RAIL_Z - t.z - v.z * ahead
    p0.set(a.x + ox, a.y + oy, a.z + oz).applyQuaternion(inv).sub(TRUCK_CENTER)
    p1.set(b.x + ox, b.y + oy, b.z + oz).applyQuaternion(inv).sub(TRUCK_CENTER)
    let lo = 0
    let hi = 1
    for (const k of ['x', 'y', 'z']) {
      const half = TRUCK_HALF[k] + (k === 'y' ? 0.09 : 0.03)
      const d = p1[k] - p0[k]
      if (Math.abs(d) < 1e-6) {
        if (Math.abs(p0[k]) > half) return -1
        continue
      }
      const t0 = (-half - p0[k]) / d
      const t1 = (half - p0[k]) / d
      lo = Math.max(lo, Math.min(t0, t1))
      hi = Math.min(hi, Math.max(t0, t1))
    }
    return lo <= hi ? (lo + hi) / 2 : -1
  }

  function throwPlank(state, piece, v, at) {
    const M = sectionMatrix(state.section, new THREE.Matrix4())
    const ends = piece.ends.map((e) => e.clone().applyMatrix4(M))
    // The body's own axes: along the board, across its face, and through it.
    const X = ends[1].clone().sub(ends[0]).normalize()
    const Z = new THREE.Vector3(state.nx, 0, state.nz)
    Z.addScaledVector(X, -Z.dot(X)).normalize()
    const Y = new THREE.Vector3().crossVectors(Z, X)
    const frame = new THREE.Matrix4().makeBasis(X, Y, Z)
    const toFrame = frame.clone().transpose()
    const box = new THREE.Box3()
    for (const p of piece.points) box.expandByPoint(p0.copy(p).applyMatrix4(M).applyMatrix4(toFrame))
    const half = box.getSize(new THREE.Vector3()).multiplyScalar(0.5)
    const center = box.getCenter(new THREE.Vector3()).applyMatrix4(frame)
    const q = new THREE.Quaternion().setFromRotationMatrix(frame)
    frame.setPosition(center)

    const speed = Math.hypot(v.x, v.z)
    const carry = 0.95 + Math.random() * 0.4
    const through = Math.sign(v.x * state.nx + v.z * state.nz) || 1
    const kick = through * (1 + speed * 0.12)
    // Hit off centre, the struck end leads and the board spins flat; the rest is tumble.
    const arm = (at - 0.5) * 2
    const spin = -through * arm * (2 + speed * 0.3) + (Math.random() - 0.5) * 3
    const tumble = (Math.random() - 0.5) * (3 + speed * 0.25)
    const roll = (Math.random() - 0.5) * (6 + speed * 0.5)
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(center.x, center.y, center.z)
        .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
        .setLinvel(v.x * carry + state.nx * kick, 1.5 + speed * (0.12 + Math.random() * 0.16), v.z * carry + state.nz * kick)
        .setAngvel({ x: X.x * roll + Z.x * tumble, y: spin + X.y * roll, z: X.z * roll + Z.z * tumble })
        .setLinearDamping(0.08)
        .setAngularDamping(0.35)
        .setCcdEnabled(true),
    )
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(half.x, half.y, half.z)
        .setMass(PLANK_MASS)
        .setFriction(0.7)
        .setRestitution(0.25)
        .setCollisionGroups(LOOSE_GROUPS),
      body,
    )
    // The section is sheared to its slope and a rigid body can't be, so the mesh keeps that
    // baked in and rides the body: no jump on the frame it breaks.
    loose.push({ body, mesh: piece.mesh, slot: state.slot, rest: frame.invert().multiply(M), placed: false })
    piece.mesh.visible = true
  }

  function breakSection(state, v, at) {
    state.broken = true
    state.wall.setEnabled(false)
    for (const pole of state.poles) pole.setEnabled(true)
    const { kind } = state.section
    meshes[kind].setMatrixAt(state.slot, HIDDEN)
    meshes[kind].instanceMatrix.needsUpdate = true
    for (const piece of pieces[kind]) throwPlank(state, piece, v, at)
  }

  // onBreak(who, speed, x, z) fires once per truck per step that broke something.
  function hit(trucks, dt, onBreak) {
    if (!ready) return
    trucks.forEach((truck, who) => {
      const t = truck.translation()
      const v = truck.linvel()
      const speed = Math.hypot(v.x, v.z)
      if (speed < RAM_SPEED) return
      let turned = false
      let count = 0
      for (const state of states) {
        if (state.broken || Math.abs(state.x - t.x) > 7 || Math.abs(state.z - t.z) > 7) continue
        if (Math.abs(v.x * state.nx + v.z * state.nz) < RAM_SPEED) continue
        if (!turned) {
          const r = truck.rotation()
          inv.set(r.x, r.y, r.z, r.w).invert()
          turned = true
        }
        let at = -1
        for (const h of RAIL_HEIGHTS) at = Math.max(at, railHit(state, h, t, v, dt))
        if (at < 0) continue
        breakSection(state, v, at)
        count++
      }
      if (count === 0) return
      const keep = (1 - RAM_LOSS) ** count
      truck.setLinvel({ x: v.x * keep, y: v.y, z: v.z * keep }, true)
      onBreak?.(who, speed, t.x, t.z)
    })
  }

  function sync() {
    for (const plank of loose) {
      // Asleep and already drawn where it lies: nothing to upload.
      if (plank.placed && plank.body.isSleeping()) continue
      const t = plank.body.translation()
      const r = plank.body.rotation()
      _m.makeRotationFromQuaternion(_q.set(r.x, r.y, r.z, r.w)).setPosition(t.x, t.y, t.z).multiply(plank.rest)
      plank.mesh.setMatrixAt(plank.slot, _m)
      plank.mesh.instanceMatrix.needsUpdate = true
      plank.placed = true
    }
  }

  function reset() {
    for (const { body, mesh, slot } of loose) {
      world.removeRigidBody(body)
      mesh.setMatrixAt(slot, HIDDEN)
      mesh.instanceMatrix.needsUpdate = true
      mesh.visible = false
    }
    loose.length = 0
    for (const state of states) {
      if (!state.broken) continue
      state.broken = false
      state.wall.setEnabled(true)
      for (const pole of state.poles) pole.setEnabled(false)
      const mesh = meshes[state.section.kind]
      mesh.setMatrixAt(state.slot, sectionMatrix(state.section, _m))
      mesh.instanceMatrix.needsUpdate = true
    }
  }

  new GLTFLoader().loadAsync(URL).then((gltf) => {
    const byName = {}
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return
      byName[o.name] = o
      if (!o.material.outputNode) aoOff(o.material)
    })
    instance(group, byName.Fence_Post, posts, postMatrix)
    for (const kind of Object.keys(perKind)) {
      meshes[kind] = instance(group, byName[kind], sections.filter((s) => s.kind === kind), sectionMatrix)
      pieces[kind] = loosePlanks(group, byName[kind], perKind[kind])
    }
    ready = true
  })
  return { hit, sync, reset }
}
