import * as THREE from 'three/webgpu'
import { float, smoothstep, uv, vec3 } from 'three/tsl'
import { GLTFLoader } from './loaders.js'
import { addRider } from './driver.js'
import { BRIDGE_S, WATER_LEVEL, pointAtS } from './track.js'
import { markAfloat } from './seaLight.js'
import { swellAt } from './water.js'
import { SPOT, YAW } from './yacht.js'
import { BLUE, CREAM, GREEN, MAGENTA, ORANGE, RED } from './palette.js'
import { recolor } from './recolor.js'
import { aoVeil } from './aoMarks.js'
import { mergeProp } from './mergeProp.js'

const MODEL_URL = '/models/jetski_red_low_poly_cel_shaded.glb'
// Unbent bridge frame, bent left like the road (CROSSING in track.js). Along is meters
// on the road (arch centers at -14, -7, 0, 7, 14); side is across it, positive
// toward the sea. Points that share an along value are a straight shot through
// that arch, clear of the piers. Then the pond, then back out the next gap.
const BEND_R = 131
const LOOP = [
  [0, 26],
  [0, 16],
  [0, 8],
  [0, 0],
  [0, -8],
  [0, -18],
  [8, -28],
  [7, -44],
  [7, -62],
  [4, -76],
  [-4, -74],
  [-3, -56],
  [-4, -38],
  [-6, -26],
  [-7, -18],
  [-7, -8],
  [-7, 0],
  [-7, 8],
  [-7, 16],
  [-2, 17],
  [8, 18],
  [16, 24],
  [22, 38],
  [22, 54],
  [16, 66],
  [12, 46],
  [4, 30],
]
const SPEED = 11
// Keel is near local y = 0. This puts the waterline about a quarter up the hull.
const DRAFT = 0.24
// Nose is model -X. Mixamo faces +Z, so the rider yaws onto the bars.
// Cushion top is ~0.75. The rig origin is the feet, so this puts the shorts on it.
const SEAT = { x: 0.42, y: 0.4, z: 0, yaw: -Math.PI / 2, scale: 0.86 }
const WAKE_STEPS = 20
const WAKE_GAP = 1.05
const WAKE_START = 1.7

const BRIDGE_RIDERS = [
  { color: ORANGE, skin: 29, phase: 0 },
  { color: BLUE, skin: 31, phase: 0.5 },
]
// Around the lighthouse yacht. Along is the keel, side is to starboard.
// The beach pinches the port bow, so that corner stays just off the hull.
const YACHT_LOOP = [
  [-54, -2],
  [-48, 14],
  [-20, 26],
  [8, 26],
  [30, 24],
  [44, 16],
  [52, 6],
  [50, -2],
  [44, -6],
  [36, -14],
  [22, -18],
  [4, -22],
  [-16, -24],
  [-36, -18],
  [-50, -8],
]
const YACHT_RIDERS = [
  { color: CREAM, skin: 28, phase: 0 },
  { color: GREEN, skin: 30, phase: 0.5 },
]
// Inland lake. East and north, meters from the basin center in track.js.
// The bridge patrol already runs the south-west channel, so this lap stays
// in the open water: north and east shores, then across the middle.
const LAKE = { x: -90, z: 5 }
const LAKE_LOOP = [
  [50, 0],
  [52, 14],
  [46, 28],
  [32, 36],
  [16, 40],
  [0, 36],
  [-12, 28],
  [-18, 16],
  [-14, 8],
  [0, 12],
  [16, 14],
  [30, 8],
  [40, -2],
  [46, -14],
  [50, -8],
]
const LAKE_RIDERS = [{ color: MAGENTA, skin: 27, phase: 0 }]

// [bone, pitch, swing] in degrees. Thighs straddle the side decks, arms reach the bars.
const RIDE = [
  ['LeftUpLeg_019', 74, 50],
  ['RightUpLeg_024', 74, -50],
  ['LeftLeg_020', -98, 6],
  ['RightLeg_025', -98, -6],
  ['LeftFoot_021', 16, 0],
  ['RightFoot_026', 16, 0],
  ['Spine_02', 26, 0],
  ['Spine1_03', 12, 0],
  ['Head_06', -16, 0],
  ['LeftArm_09', 8, 102],
  ['RightArm_014', 8, -102],
  ['LeftForeArm_010', 0, 42],
  ['RightForeArm_015', 0, -42],
  ['LeftHand_011', 18, 10],
  ['RightHand_016', 18, -10],
]

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v))
}

function cr(p0, p1, p2, p3, u) {
  const u2 = u * u
  const u3 = u2 * u
  return 0.5 * ((2 * p1) + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u2 + (-p0 + 3 * p1 - 3 * p2 + p3) * u3)
}

function catmull(points, t) {
  const n = points.length
  const scaled = t * n
  const i = Math.floor(scaled) % n
  const u = scaled - Math.floor(scaled)
  const p = (k) => points[(i + k + n) % n]
  return {
    x: cr(p(-1).x, p(0).x, p(1).x, p(2).x, u),
    z: cr(p(-1).z, p(0).z, p(1).z, p(2).z, u),
  }
}

function buildPath(points) {
  const samples = 280
  const pts = []
  for (let i = 0; i <= samples; i++) pts.push(catmull(points, i / samples))
  const dist = [0]
  for (let i = 1; i < pts.length; i++) {
    dist.push(dist[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z))
  }
  const length = dist[dist.length - 1]

  function at(distance) {
    let d = distance % length
    if (d < 0) d += length
    let lo = 0
    let hi = dist.length - 1
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1
      if (dist[mid] <= d) lo = mid
      else hi = mid
    }
    const span = dist[hi] - dist[lo] || 1
    const u = (d - dist[lo]) / span
    const a = pts[lo]
    const b = pts[hi]
    const fx = b.x - a.x
    const fz = b.z - a.z
    const fl = Math.hypot(fx, fz) || 1
    return {
      x: a.x + (b.x - a.x) * u,
      z: a.z + (b.z - a.z) * u,
      fx: fx / fl,
      fz: fz / fl,
    }
  }

  return { length, at }
}

function bridgeLoop() {
  const origin = pointAtS(BRIDGE_S)
  const sin = Math.sin(origin.yaw)
  const cos = Math.cos(origin.yaw)
  return LOOP.map(([along, side]) => {
    const theta = along / BEND_R
    const bx = BEND_R - (BEND_R - side) * Math.cos(theta)
    const by = (BEND_R - side) * Math.sin(theta)
    return {
      x: origin.x + bx * cos - by * sin,
      z: origin.z - bx * sin - by * cos,
    }
  })
}

function yachtLoop() {
  const ax = Math.sin(YAW)
  const az = Math.cos(YAW)
  const sx = Math.cos(YAW)
  const sz = -Math.sin(YAW)
  return YACHT_LOOP.map(([along, side]) => ({
    x: SPOT.x + ax * along + sx * side,
    z: SPOT.z + az * along + sz * side,
  }))
}

function lakeLoop() {
  return LAKE_LOOP.map(([east, north]) => ({
    x: LAKE.x + east,
    z: LAKE.z + north,
  }))
}

function wakeMaterial() {
  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: true,
  })
  const u = uv().x
  const v = uv().y
  const band = (center) => smoothstep(float(0.18), float(0.02), u.sub(center).abs())
  const streaks = band(0.22).add(band(0.78))
  const body = smoothstep(float(0.5), float(0.02), u.sub(0.5).abs()).mul(0.28)
  const fade = smoothstep(float(1), float(0.02), v)
  mat.colorNode = vec3(0.94, 0.98, 1)
  mat.opacityNode = streaks.mul(0.85).add(body).mul(fade).mul(0.78)
  return aoVeil(mat)
}

function wakeGeometry() {
  const positions = new Float32Array(WAKE_STEPS * 2 * 3)
  const uvs = new Float32Array(WAKE_STEPS * 2 * 2)
  const indices = []
  for (let i = 0; i < WAKE_STEPS; i++) {
    const v = i / (WAKE_STEPS - 1)
    uvs[i * 4] = 0
    uvs[i * 4 + 1] = v
    uvs[i * 4 + 2] = 1
    uvs[i * 4 + 3] = v
    if (i < WAKE_STEPS - 1) {
      const a = i * 2
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3)
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  geo.setIndex(indices)
  geo.computeBoundingSphere()
  return geo
}

// The hull red in the cel texture.
const SKI_RED = 0xf5141e

function prepareSki(root) {
  // One repaint per source material, so the seven hull parts share it and mergeProp makes them one draw.
  const repainted = new Map()
  const repaint = (mat) => {
    if (!repainted.has(mat)) repainted.set(mat, recolor(mat, SKI_RED, RED))
    return repainted.get(mat)
  }
  root.traverse((object) => {
    if (!object.isMesh) return
    object.castShadow = true
    object.receiveShadow = true
    const mats = Array.isArray(object.material) ? object.material : [object.material]
    for (const mat of mats) {
      if (!mat) continue
      // The cel texture is also a full-white emissive, which blows the hull out.
      mat.emissive?.set(0, 0, 0)
      mat.emissiveMap = null
      mat.emissiveIntensity = 0
      mat.metalness = 0
      mat.roughness = 0.72
    }
    const painted = mats.map((mat) => (mat ? repaint(mat) : mat))
    object.material = Array.isArray(object.material) ? painted : painted[0]
  })
}

export async function createJetskis(scene) {
  const gltf = await new GLTFLoader().loadAsync(MODEL_URL)
  prepareSki(gltf.scene)
  mergeProp(gltf.scene)
  const foam = wakeMaterial()
  const skis = []
  const patrols = [
    { path: buildPath(bridgeLoop()), riders: BRIDGE_RIDERS },
    { path: buildPath(yachtLoop()), riders: YACHT_RIDERS },
    { path: buildPath(lakeLoop()), riders: LAKE_RIDERS },
  ]

  for (const patrol of patrols) {
    for (const spec of patrol.riders) {
      const root = new THREE.Group()
      root.name = 'Jetski'
      root.add(gltf.scene.clone(true))
      scene.add(root)

      const wake = new THREE.Mesh(wakeGeometry(), foam)
      wake.name = 'JetskiWake'
      wake.renderOrder = 2
      wake.frustumCulled = false
      scene.add(wake)

      await addRider(root, {
        color: spec.color,
        skinSlot: spec.skin,
        pose: RIDE,
        x: SEAT.x,
        y: SEAT.y,
        z: SEAT.z,
        yaw: SEAT.yaw,
        scale: SEAT.scale,
      })
      markAfloat(root)

      skis.push({ root, wake, path: patrol.path, phase: spec.phase, bank: 0 })
    }
  }

  let time = 0

  function place(ski, step) {
    const dist = ski.phase * ski.path.length + time * SPEED
    const here = ski.path.at(dist)
    const ahead = ski.path.at(dist + 8)
    const yaw0 = Math.atan2(here.fz, -here.fx)
    const yaw1 = Math.atan2(ahead.fz, -ahead.fx)
    const turn = Math.atan2(Math.sin(yaw1 - yaw0), Math.cos(yaw1 - yaw0))
    const bankT = clamp(-turn * 1.5, -0.22, 0.22)
    if (step > 0) ski.bank += (bankT - ski.bank) * (1 - Math.exp(-3.2 * step))
    else ski.bank = bankT
    const bob = Math.sin(time * 2.3 + ski.phase * 6.2) * 0.05
    const rock = Math.sin(time * 1.5 + ski.phase * 4) * 0.035
    ski.root.position.set(here.x, WATER_LEVEL + swellAt(here.x, here.z) - DRAFT + bob, here.z)
    ski.root.rotation.set(0.07 + bob, yaw0, ski.bank + rock, 'YXZ')

    const pos = ski.wake.geometry.attributes.position
    for (let i = 0; i < WAKE_STEPS; i++) {
      const back = ski.path.at(dist - WAKE_START - i * WAKE_GAP)
      const spread = 0.42 + (i / (WAKE_STEPS - 1)) ** 1.15 * 2.5
      const rx = back.fz
      const rz = -back.fx
      const y = WATER_LEVEL + swellAt(back.x, back.z) + 0.06
      const o = i * 6
      pos.array[o] = back.x - rx * spread
      pos.array[o + 1] = y
      pos.array[o + 2] = back.z - rz * spread
      pos.array[o + 3] = back.x + rx * spread
      pos.array[o + 4] = y
      pos.array[o + 5] = back.z + rz * spread
    }
    pos.needsUpdate = true
  }

  for (const ski of skis) place(ski, 0)

  return {
    update(dt) {
      const step = clamp(dt, 0, 0.05)
      time += step
      for (const ski of skis) place(ski, step)
    },
  }
}
