import * as THREE from 'three/webgpu'
import { GLTFLoader } from './loaders.js'
import { pointAtS, terrainHeight } from './track.js'
import { PROP_GROUPS } from './vehicle.js'
import { markWood } from './softProps.js'
import { aoOff } from './aoMarks.js'
import { dressWood } from './wood.js'
import { makeStepBlend } from './stepBlend.js'
import { WAVE, throwBody, waveAt } from './blastWave.js'

// Wooden farm fences around the center chicane's mesa (the farm zone) and the park
// inside the beach loop, from fence_kit.glb (scripts/fence_blender.py). The wood is wood.js.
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
const POST_MASS = 24
// Share of the truck's speed each post it rips out costs.
const POST_LOSS = 0.04
// Driving along the fence line, a post is only in the way if the hull would run into it.
const END_ON_HALF_X = 0.8
// A post the truck misses is still yanked by its rails: a damped spring at the ground,
// back to upright while a rail holds it, left leaning once both sides are gone.
const LEAN_SPRING = 130
const LEAN_DAMP = 6
const LEAN_HELD = 0.05
// Loose planks and posts only meet the ground and cones: no truck, wheel ray, post or standing rail
// touches them, so a board on the road can't trip anyone.
const LOOSE_GROUPS = (0x10 << 16) | 0x1

// side +1 is the right of travel; lateral is metres from the centerline.
// Rails face the road. Only the split-rail farm fence is used in the world.
// The climb north is fenced both sides, the top hairpin on its inside; on the
// run south both sides are fenced too. The long run at the beach wraps the park.
const RUNS = [
  { s0: 338, s1: 416, side: 1, lateral: 9, seed: 1 },
  { s0: 344, s1: 404, side: -1, lateral: 8.5, seed: 2 },
  { s0: 426, s1: 488, side: 1, lateral: 9.5, seed: 3 },
  { s0: 500, s1: 564, side: -1, lateral: 9, seed: 4 },
  { s0: 1178, s1: 1291, side: -1, lateral: 8.2, seed: 5 },
  // The other side of the run south, where the reset line is only 10 m out.
  { s0: 498, s1: 562, side: 1, lateral: 9, seed: 6 },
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
const _lean = new THREE.Quaternion()
const _axis = new THREE.Vector3()
const _foot = new THREE.Vector3()
const _at = new THREE.Vector3()
const _pickBody = (plank) => plank.body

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

// lean: radians the top tips toward +X and +Z, about the foot at ground level.
function postRotation(p, lean, out) {
  out.setFromEuler(_e.set(0, p.yaw, 0))
  const angle = lean ? Math.hypot(lean.x, lean.z) : 0
  if (angle > 1e-5) out.premultiply(_lean.setFromAxisAngle(_axis.set(lean.z / angle, 0, -lean.x / angle), angle))
  return out
}

function postMatrix(p, out, lean = null) {
  postRotation(p, lean, _q)
  return out.compose(new THREE.Vector3(p.x, p.y, p.z), _q, new THREE.Vector3(SCALE, SCALE, SCALE))
}

// One upright box per section, turned only about Y: no pitch, so neighbours
// meet flush at the post instead of leaving a lip on a slope. It spans from
// below the lower post foot to above the higher rail top. Fences are in their
// own collision group: the hull hits them, the wheel rays don't, so a truck
// that runs into a fence bounces off instead of climbing onto the rails.
//
// Each post has its own collider, off until a section beside it is gone, and off again
// once the post itself is ripped out.
function addColliders(world, RAPIER, posts, sections) {
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
  const walls = sections.map(({ a, b }) => {
    const yaw = Math.atan2(-(b.z - a.z), b.x - a.x)
    _q.setFromEuler(_e.set(0, yaw, 0))
    const y0 = Math.min(a.y, b.y) - 0.4
    const y1 = Math.max(a.y, b.y) + HEIGHT
    const wall = world.createCollider(
      RAPIER.ColliderDesc.cuboid(SEG / 2, (y1 - y0) / 2, HALF_T)
        .setCollisionGroups(PROP_GROUPS)
        .setFriction(0.2)
        .setTranslation((a.x + b.x) / 2, (y0 + y1) / 2, (a.z + b.z) / 2)
        .setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w }),
      body,
    )
    return markWood(wall)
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
    return markWood(pole)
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
// solver can stop the truck on it; sync() after it; reset() puts everything back up.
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
      x: (a.x + b.x) / 2,
      z: (a.z + b.z) / 2,
      nx: -(b.z - a.z) / SEG,
      nz: (b.x - a.x) / SEG,
      broken: false,
    }
  })
  // Every post, standing until a truck takes it, with the one or two sections nailed to it.
  const stakes = posts.map((post, slot) => ({
    post,
    slot,
    pole: poles[slot],
    sections: states.filter(({ section: { a, b } }) => [a, b].some((e) => e.x === post.x && e.z === post.z)),
    standing: true,
    moving: false,
    lean: { x: 0, z: 0 },
    vel: { x: 0, z: 0 },
    rest: { x: 0, z: 0 },
  }))
  for (const state of states) state.stakes = stakes.filter((stake) => stake.sections.includes(state))
  const meshes = {}
  const pieces = {}
  const loose = []
  const loosePosts = []
  const knocks = { sections: [], posts: [] }
  const pending = []
  let echoing = false
  // Boards knocked loose by the truck hit() is on.
  let planks = 0
  let postMesh = null
  // The post's box in metres, foot below ground (y < 0) to top.
  const postBox = new THREE.Box3()
  let ready = false

  const inv = new THREE.Quaternion()
  const p0 = new THREE.Vector3()
  const p1 = new THREE.Vector3()

  // How far along the rail (0..1) the truck's box meets it, or -1. ahead is seconds of travel.
  function railHit(state, height, t, v, ahead) {
    const { a, b } = state.section
    const ox = state.nx * RAIL_Z
    const oz = state.nz * RAIL_Z
    p0.set(a.x + ox, a.y + height, a.z + oz)
    p1.set(b.x + ox, b.y + height, b.z + oz)
    return boxHit(t, v, ahead, TRUCK_HALF.x + 0.03, 0.09)
  }

  function postHit({ post, lean }, t, v, ahead, halfX) {
    p0.set(post.x, post.y, post.z)
    p1.set(post.x + Math.sin(lean.x) * HEIGHT, post.y + postBox.max.y, post.z + Math.sin(lean.z) * HEIGHT)
    return boxHit(t, v, ahead, halfX, 0) >= 0
  }

  // Where the world segment p0-p1 (overwritten) crosses the truck's box. inv must be set.
  function boxHit(t, v, ahead, halfX, padY) {
    for (const p of [p0, p1]) {
      p.x -= t.x + v.x * ahead
      p.y -= t.y + v.y * ahead
      p.z -= t.z + v.z * ahead
      p.applyQuaternion(inv).sub(TRUCK_CENTER)
    }
    let lo = 0
    let hi = 1
    for (const k of ['x', 'y', 'z']) {
      const half = k === 'x' ? halfX : TRUCK_HALF[k] + (k === 'y' ? padY : 0.03)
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
    const plank = world.createCollider(
      RAPIER.ColliderDesc.cuboid(half.x, half.y, half.z)
        .setMass(PLANK_MASS)
        .setFriction(0.7)
        .setRestitution(0.25)
        .setCollisionGroups(LOOSE_GROUPS),
      body,
    )
    markWood(plank)
    // The section is sheared to its slope and a rigid body can't be, so the mesh keeps that
    // baked in and rides the body: no jump on the frame it breaks.
    loose.push({ body, mesh: piece.mesh, slot: state.slot, rest: frame.invert().multiply(M), placed: false })
    piece.mesh.visible = true
  }

  function breakSection(state, v, at) {
    state.broken = true
    state.wall.setEnabled(false)
    for (const stake of state.stakes) if (stake.standing) yank(stake, state, v)
    const { kind } = state.section
    meshes[kind].setMatrixAt(state.slot, HIDDEN)
    meshes[kind].instanceMatrix.needsUpdate = true
    for (const piece of pieces[kind]) throwPlank(state, piece, v, at)
    planks += pieces[kind].length
  }

  // A rail has been torn off this post: it rocks the way the truck went.
  function yank(stake, state, v) {
    stake.pole.setEnabled(true)
    const across = v.x * state.nx + v.z * state.nz
    const push = Math.sign(across) * Math.min(1, 0.35 + Math.abs(across) / 25)
    const held = stake.sections.some((s) => !s.broken)
    const kick = push * (held ? LEAN_HELD : 0.3) * Math.sqrt(LEAN_SPRING)
    stake.vel.x += state.nx * kick
    stake.vel.z += state.nz * kick
    if (!held) {
      const angle = push * (0.14 + Math.random() * 0.16)
      // A little along the fence too, so a row of them doesn't lean in step.
      const along = (Math.random() - 0.5) * 0.16
      stake.rest.x = state.nx * angle + state.nz * along
      stake.rest.z = state.nz * angle - state.nx * along
      setPole(stake)
    }
    stake.moving = true
  }

  // Stands the collider where the post comes to rest.
  function setPole({ post, pole, rest }) {
    const q = postRotation(post, rest, new THREE.Quaternion())
    const c = new THREE.Vector3(0, (HEIGHT - 0.4) / 2, 0).applyQuaternion(q)
    pole.setTranslationWrtParent({ x: post.x + c.x, y: post.y + c.y, z: post.z + c.z })
    pole.setRotationWrtParent({ x: q.x, y: q.y, z: q.z, w: q.w })
  }

  function rockPosts(dt) {
    for (const stake of stakes) {
      if (!stake.moving) continue
      const { lean, vel, rest } = stake
      let still = true
      for (const k of ['x', 'z']) {
        vel[k] += ((rest[k] - lean[k]) * LEAN_SPRING - vel[k] * LEAN_DAMP) * dt
        lean[k] += vel[k] * dt
        if (Math.abs(vel[k]) > 0.004 || Math.abs(rest[k] - lean[k]) > 0.0005) still = false
      }
      if (still) {
        lean.x = rest.x
        lean.z = rest.z
        stake.moving = false
      }
      postMesh.setMatrixAt(stake.slot, postMatrix(stake.post, _m, lean))
      postMesh.instanceMatrix.needsUpdate = true
    }
  }

  // Rips a post out of the ground, foot and all. t is the truck's position.
  function throwPost(stake, v, t) {
    const { post } = stake
    stake.standing = false
    stake.moving = false
    stake.pole.setEnabled(false)
    // Nothing is left to hold the rails.
    for (const state of stake.sections) {
      if (!state.broken) breakSection(state, v, state.section.a.x === post.x && state.section.a.z === post.z ? 0 : 1)
    }
    const size = postBox.getSize(new THREE.Vector3())
    const mid = (postBox.min.y + postBox.max.y) / 2
    const q = postRotation(post, stake.lean, new THREE.Quaternion())
    const c = new THREE.Vector3(0, mid, 0).applyQuaternion(q)

    const speed = Math.hypot(v.x, v.z)
    const dx = v.x / speed
    const dz = v.z / speed
    // Thrown ahead of the truck and out to the side of it that the post was on.
    const carry = 1 + Math.random() * 0.1
    const off = (post.x - t.x) * dz - (post.z - t.z) * dx
    const aside = (Math.sign(off) || 1) * (1.5 + speed * (0.1 + Math.random() * 0.12))
    // The bumper meets it above its middle, so the top goes first.
    const topple = 2 + speed * (0.15 + Math.random() * 0.2)
    const twist = (Math.random() - 0.5) * (3 + speed * 0.3)
    const sway = (Math.random() - 0.5) * (2 + speed * 0.2)
    const long = (POST_MASS / 12) * (size.y ** 2 + size.x ** 2)
    const round = (POST_MASS / 6) * size.x ** 2
    // Mass goes on the body, not the collider, so growing the collider doesn't shift it.
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(post.x + c.x, post.y + c.y, post.z + c.z)
        .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
        .setLinvel(v.x * carry + dz * aside, 2.6 + speed * (0.1 + Math.random() * 0.12), v.z * carry - dx * aside)
        .setAngvel({ x: dz * topple + dx * sway, y: twist, z: -dx * topple + dz * sway })
        .setAdditionalMassProperties(POST_MASS, { x: 0, y: 0, z: 0 }, { x: long, y: round, z: long }, { x: 0, y: 0, z: 0, w: 1 })
        .setLinearDamping(0.7)
        .setAngularDamping(0.6)
        .setCcdEnabled(true),
    )
    // The foot starts inside the ground: only the part above it collides until it is out.
    const collider = world.createCollider(
      RAPIER.ColliderDesc.cuboid(size.x / 2, postBox.max.y / 2, size.z / 2)
        .setTranslation(0, postBox.max.y / 2 - mid, 0)
        .setDensity(0)
        .setFriction(0.8)
        .setRestitution(0.15)
        .setCollisionGroups(LOOSE_GROUPS),
      body,
    )
    markWood(collider)
    const rest = new THREE.Matrix4().makeScale(SCALE, SCALE, SCALE).setPosition(0, -mid, 0)
    loosePosts.push({ body, collider, half: size.multiplyScalar(0.5), buried: true, mesh: postMesh, slot: stake.slot, rest, placed: false })
  }

  // onBreak(who, speed, x, z, { planks, posts }) fires once per truck per step that broke something.
  function hit(trucks, dt, onBreak) {
    if (!ready) return
    rockPosts(dt)
    trucks.forEach((truck, who) => {
      const t = truck.translation()
      const v = truck.linvel()
      const speed = Math.hypot(v.x, v.z)
      if (speed < RAM_SPEED) return
      let turned = false
      let count = 0
      let pulled = 0
      planks = 0
      const aim = () => {
        if (turned) return
        const r = truck.rotation()
        inv.set(r.x, r.y, r.z, r.w).invert()
        turned = true
      }
      for (const state of states) {
        if (state.broken || Math.abs(state.x - t.x) > 7 || Math.abs(state.z - t.z) > 7) continue
        if (Math.abs(v.x * state.nx + v.z * state.nz) < RAM_SPEED) continue
        aim()
        let at = -1
        for (const h of RAIL_HEIGHTS) at = Math.max(at, railHit(state, h, t, v, dt))
        if (at < 0) continue
        breakSection(state, v, at)
        if (!echoing && who === 0) knocks.sections.push({ i: states.indexOf(state), at, vx: v.x, vz: v.z })
        count++
      }
      for (let s = 0; s < stakes.length; s++) {
        const stake = stakes[s]
        if (!stake.standing || Math.abs(stake.post.x - t.x) > 5 || Math.abs(stake.post.z - t.z) > 5) continue
        // Square to the fence anything the truck touches goes. Along it, the rails shield
        // a post unless it is the end of a run or of a gap.
        const square = stake.sections.some((s) => Math.abs(v.x * s.nx + v.z * s.nz) >= RAM_SPEED)
        if (!square && stake.sections.length > 1 && stake.sections.every((s) => !s.broken)) continue
        aim()
        if (!postHit(stake, t, v, dt, square ? TRUCK_HALF.x + postBox.max.x : END_ON_HALF_X)) continue
        count += stake.sections.filter((s) => !s.broken).length
        throwPost(stake, v, t)
        if (!echoing && who === 0) knocks.posts.push({ i: s, vx: v.x, vz: v.z, x: t.x, z: t.z })
        pulled++
      }
      if (count + pulled === 0) return
      const keep = (1 - RAM_LOSS) ** count * (1 - POST_LOSS) ** pulled
      truck.setLinvel({ x: v.x * keep, y: v.y, z: v.z * keep }, true)
      onBreak?.(who, speed, t.x, t.z, { planks, posts: pulled })
    })
  }

  // An explosion pulls up every post near it, tears off the rails, and throws what already lies about.
  function blast(at) {
    if (!ready) return
    for (const list of [loose, loosePosts]) {
      for (const { body } of list) {
        const wave = waveAt(at, body.translation(), WAVE.fences)
        if (wave) throwBody(body, wave, 8)
      }
    }
    for (const stake of stakes) {
      if (!stake.standing) continue
      const wave = waveAt(at, stake.post, WAVE.fences)
      if (wave) throwPost(stake, wave, at)
    }
    // A rail whose posts are both just out of reach.
    for (const state of states) {
      if (state.broken) continue
      const wave = waveAt(at, { x: state.x, y: state.section.a.y, z: state.z }, WAVE.fences)
      if (wave) breakSection(state, wave, 0.5)
    }
  }

  const blend = makeStepBlend()
  // Before each physics step in slow motion, so sync(alpha) can blend.
  function rememberStep() {
    blend.remember(loose, _pickBody)
    blend.remember(loosePosts, _pickBody)
  }

  // alpha: how far the frame is between the last two steps; null at full speed.
  function sync(alpha = null) {
    blend.frame(alpha)
    for (const post of loosePosts) {
      if (!post.buried) continue
      const t = post.body.translation()
      const r = post.body.rotation()
      _foot.set(0, -post.half.y, 0).applyQuaternion(_q.set(r.x, r.y, r.z, r.w))
      if (t.y + _foot.y < terrainHeight(t.x + _foot.x, t.z + _foot.z) + 0.03) continue
      post.buried = false
      post.collider.setHalfExtents(post.half)
      post.collider.setTranslationWrtParent({ x: 0, y: 0, z: 0 })
    }
    for (const list of [loose, loosePosts]) drawLoose(list, alpha)
  }

  function drawLoose(list, alpha) {
    for (const plank of list) {
      // Asleep and already drawn where it lies: nothing to upload.
      if (plank.placed && plank.body.isSleeping()) continue
      const blended = blend.pose(plank.body, alpha, _at, _q)
      _m.makeRotationFromQuaternion(_q).setPosition(_at).multiply(plank.rest)
      plank.mesh.setMatrixAt(plank.slot, _m)
      plank.mesh.instanceMatrix.needsUpdate = true
      // A blended pose is not where it lies yet: draw it again next frame.
      plank.placed = !blended || alpha >= 1
    }
  }

  function applyRemote(msg) {
    if (!ready) {
      pending.push(msg)
      return
    }
    echoing = true
    const v = { x: msg.vx ?? 0, y: 0, z: msg.vz ?? 0 }
    for (const section of msg.sections ?? []) {
      const state = states[section.i]
      if (!state || state.broken) continue
      breakSection(state, { x: section.vx ?? v.x, y: 0, z: section.vz ?? v.z }, section.at ?? 0.5)
    }
    for (const post of msg.posts ?? []) {
      const stake = stakes[post.i]
      if (!stake || !stake.standing) continue
      throwPost(stake, { x: post.vx ?? v.x, y: 0, z: post.vz ?? v.z }, { x: post.x ?? stake.post.x, y: stake.post.y, z: post.z ?? stake.post.z })
    }
    echoing = false
  }

  function takeKnocks() {
    const out = { sections: knocks.sections.splice(0), posts: knocks.posts.splice(0) }
    return out
  }

  function reset() {
    knocks.sections.length = 0
    knocks.posts.length = 0
    pending.length = 0
    for (const { body, mesh, slot } of loose) {
      world.removeRigidBody(body)
      mesh.setMatrixAt(slot, HIDDEN)
      mesh.instanceMatrix.needsUpdate = true
      mesh.visible = false
    }
    loose.length = 0
    for (const { body } of loosePosts) world.removeRigidBody(body)
    loosePosts.length = 0
    for (const stake of stakes) {
      for (const v of [stake.lean, stake.vel, stake.rest]) v.x = v.z = 0
      stake.standing = true
      stake.moving = false
      stake.pole.setEnabled(false)
      setPole(stake)
      postMesh?.setMatrixAt(stake.slot, postMatrix(stake.post, _m))
    }
    if (postMesh) postMesh.instanceMatrix.needsUpdate = true
    for (const state of states) {
      if (!state.broken) continue
      state.broken = false
      state.wall.setEnabled(true)
      const mesh = meshes[state.section.kind]
      mesh.setMatrixAt(state.slot, sectionMatrix(state.section, _m))
      mesh.instanceMatrix.needsUpdate = true
    }
  }

  new GLTFLoader().loadAsync(URL).then((gltf) => {
    // A variant of its own: aoOff below must not reach the rest of the wood.
    dressWood(gltf.scene, { scale: SCALE, variant: 'Fence' })
    const byName = {}
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return
      byName[o.name] = o
      if (!o.material.outputNode) aoOff(o.material)
    })
    postMesh = instance(group, byName.Fence_Post, posts, (p, out) => postMatrix(p, out))
    // Room for posts thrown clear of the line before the whole lot is culled.
    postMesh.boundingSphere.radius += 40
    postBox.setFromBufferAttribute(byName.Fence_Post.geometry.getAttribute('position'))
    postBox.min.multiplyScalar(SCALE)
    postBox.max.multiplyScalar(SCALE)
    for (const kind of Object.keys(perKind)) {
      meshes[kind] = instance(group, byName[kind], sections.filter((s) => s.kind === kind), sectionMatrix)
      pieces[kind] = loosePlanks(group, byName[kind], perKind[kind])
    }
    ready = true
    for (const msg of pending.splice(0)) applyRemote(msg)
  })
  return { hit, blast, sync, rememberStep, reset, applyRemote, takeKnocks }
}
