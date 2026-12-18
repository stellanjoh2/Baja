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
function addColliders(world, RAPIER, sections) {
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
  for (const { a, b } of sections) {
    const yaw = Math.atan2(-(b.z - a.z), b.x - a.x)
    _q.setFromEuler(_e.set(0, yaw, 0))
    const y0 = Math.min(a.y, b.y) - 0.4
    const y1 = Math.max(a.y, b.y) + HEIGHT
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(SEG / 2, (y1 - y0) / 2, HALF_T)
        .setCollisionGroups(PROP_GROUPS)
        .setFriction(0.2)
        .setTranslation((a.x + b.x) / 2, (y0 + y1) / 2, (a.z + b.z) / 2)
        .setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w }),
      body,
    )
  }
}

function instance(group, src, items, toMatrix) {
  if (!src || items.length === 0) return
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
}

// Colliders go in now; the meshes follow when the glb arrives.
export function addFences(world, scene, RAPIER) {
  const { posts, sections } = fenceLayout()
  addColliders(world, RAPIER, sections)
  const group = new THREE.Group()
  group.name = 'Fences'
  scene.add(group)
  return new GLTFLoader().loadAsync(URL).then((gltf) => {
    const byName = {}
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return
      byName[o.name] = o
      if (!o.material.outputNode) aoOff(o.material)
    })
    const kinds = new Set([...posts.map((p) => p.kind), ...sections.map((s) => s.kind)])
    for (const kind of kinds) {
      instance(group, byName[kind], posts.filter((p) => p.kind === kind), postMatrix)
      instance(group, byName[kind], sections.filter((s) => s.kind === kind), sectionMatrix)
    }
    return group
  })
}
