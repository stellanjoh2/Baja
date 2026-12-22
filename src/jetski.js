import * as THREE from 'three/webgpu'
import { float, smoothstep, uv, vec3 } from 'three/tsl'
import { GLTFLoader } from './loaders.js'
import { addRider } from './driver.js'
import { BRIDGE_S, WATER_LEVEL, pointAtS } from './track.js'
import { markAfloat } from './seaLight.js'
import { swellAt } from './water.js'
import { createSplash } from './splash.js'
import { SPOT, YAW } from './yacht.js'
import { oceanLoop, PACE, paceFor, PATROL_SPEED } from './oceanRun.js'
import { BLUE, CREAM, GREEN, MAGENTA, ORANGE, RED, TEAL } from './palette.js'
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
// Metres per second. They ease off for a turn, down to SLOW, and open up on the straights.
const SPEED = { slow: 8, top: 17, grip: 9, gain: 4, brake: 6 }
// Side to side carving on top of the loop, in metres, one swing about every `length` metres.
const WEAVE = { width: 1.3, length: 46 }
// Hops off the chop. up: launch speed in m/s. They need room ahead (clear) and a fairly straight line.
const HOP = { minSpeed: 11.5, up: [2.6, 4.8], gravity: 9.8, rest: [0.9, 3.2], clear: 24, bend: 0.035 }
// The hull on the water: a spring that lets it dig in after a landing and bob back up.
const FLOAT = { spring: 70, damp: 8, dig: 0.42 }
// Droplets per second at top speed, and how far from the camera a ski still throws them.
const SPRAY = { rate: 120, reach: 170 }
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
// The one that races the player along the ocean drive (oceanRun.js).
const OCEAN_RIDERS = [{ color: TEAL, skin: 31, phase: 0 }]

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

const PATH_STEP = 1

// A closed lap, cut into even steps. calm(x, z): 0 where the ski must hold its line, 1 in open water.
function buildPath(points, calm = () => 1) {
  const even = (pts) => {
    const dist = [0]
    for (let i = 1; i <= pts.length; i++) {
      const a = pts[i - 1]
      const b = pts[i % pts.length]
      dist.push(dist[i - 1] + Math.hypot(b.x - a.x, b.z - a.z))
    }
    const length = dist[pts.length]
    const count = Math.round(length / PATH_STEP)
    let n = 0
    return Array.from({ length: count }, (_, i) => {
      const d = (i / count) * length
      while (dist[n + 1] <= d) n++
      const u = (d - dist[n]) / (dist[n + 1] - dist[n])
      const a = pts[n]
      const b = pts[(n + 1) % pts.length]
      return { x: a.x + (b.x - a.x) * u, z: a.z + (b.z - a.z) * u }
    })
  }
  const lerpAngle = (a, b, u) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * u

  const line = even(Array.from({ length: 560 }, (_, i) => catmull(points, i / 560)))
  // Whole swings, so the lap closes. The second, slower wave keeps them uneven.
  const swings = Math.max(2, Math.round((line.length * PATH_STEP) / WEAVE.length))
  const pts = even(line.map((p, i) => {
    const a = line[(i + line.length - 1) % line.length]
    const b = line[(i + 1) % line.length]
    const l = Math.hypot(b.x - a.x, b.z - a.z) || 1
    const turn = (i / line.length) * Math.PI * 2
    const off = WEAVE.width * calm(p.x, p.z) * (0.72 * Math.sin(turn * swings) + 0.28 * Math.sin(turn * (swings >> 1) + 1.3))
    return { x: p.x - ((b.z - a.z) / l) * off, z: p.z + ((b.x - a.x) / l) * off }
  }))
  const n = pts.length
  const wrap = (i) => ((i % n) + n) % n
  let length = 0
  for (let i = 0; i < n; i++) length += Math.hypot(pts[wrap(i + 1)].x - pts[i].x, pts[wrap(i + 1)].z - pts[i].z)
  const gap = length / n
  // Nose is model -X, so this is the yaw that points it along the path.
  const chord = (i, w) => Math.atan2(pts[wrap(i + w)].z - pts[wrap(i - w)].z, pts[wrap(i - w)].x - pts[wrap(i + w)].x)
  for (let i = 0; i < n; i++) {
    const p = pts[i]
    const turn = chord(i + 2, 2) - chord(i - 2, 2)
    p.yaw = chord(i, 2)
    p.bend = Math.atan2(Math.sin(turn), Math.cos(turn)) / (4 * gap) // 1 / radius, positive to the left
    p.calm = calm(p.x, p.z)
    p.speed = Math.min(SPEED.top, Math.max(SPEED.slow, Math.sqrt(SPEED.grip / Math.max(Math.abs(p.bend), 1e-4))))
  }
  // Brake before the turns and build speed after them. Twice round, so the lap's end meets its start.
  for (let i = 0; i < n * 2; i++) {
    const p = pts[wrap(i + 1)]
    p.speed = Math.min(p.speed, Math.sqrt(pts[wrap(i)].speed ** 2 + 2 * SPEED.gain * gap))
  }
  for (let i = n * 2; i > 0; i--) {
    const p = pts[wrap(i - 1)]
    p.speed = Math.min(p.speed, Math.sqrt(pts[wrap(i)].speed ** 2 + 2 * SPEED.brake * gap))
  }
  // Seconds from the start line. Every ski on a lap rides by this clock, so they keep their spacing.
  let lap = 0
  for (let i = 0; i < n; i++) {
    pts[i].time = lap
    lap += (2 * gap) / (pts[i].speed + pts[wrap(i + 1)].speed)
  }

  // Meters along the lap after `seconds` of riding.
  function distanceAt(seconds) {
    const t = ((seconds % lap) + lap) % lap
    let lo = 0
    let hi = n
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1
      if (pts[mid].time <= t) lo = mid
      else hi = mid
    }
    const end = lo + 1 < n ? pts[lo + 1].time : lap
    return (Math.floor(seconds / lap) * n + lo + (t - pts[lo].time) / (end - pts[lo].time)) * gap
  }

  function at(distance, out) {
    const d = distance / gap
    const i = Math.floor(d)
    const u = d - i
    const a = pts[wrap(i)]
    const b = pts[wrap(i + 1)]
    out.x = a.x + (b.x - a.x) * u
    out.z = a.z + (b.z - a.z) * u
    out.yaw = lerpAngle(a.yaw, b.yaw, u)
    out.fx = -Math.cos(out.yaw)
    out.fz = Math.sin(out.yaw)
    out.bend = a.bend + (b.bend - a.bend) * u
    out.speed = a.speed + (b.speed - a.speed) * u
    return out
  }

  // Whether the next `reach` meters are open water and fairly straight: room for a hop.
  function clearAhead(distance, reach) {
    const from = Math.floor(distance / gap)
    for (let i = 0; i <= reach / gap; i += 2) {
      const p = pts[wrap(from + i)]
      if (p.calm < 0.9 || (i < 14 && Math.abs(p.bend) > HOP.bend)) return false
    }
    return true
  }

  return { length, lap, at, distanceAt, clearAhead }
}

// 1 / radius. The racing ski hops on the waterfront's long curve too, or it would never leave the water there.
const RACE_BEND = 0.05

// The racing ski's path (oceanRun.js), read the same way as the laps above. The truck sets its speed, so
// `at` leaves that out.
function racePath({ length, at: point }) {
  const yawAt = (d) => {
    const a = point(d - 2)
    const b = point(d + 2)
    return Math.atan2(b.z - a.z, a.x - b.x)
  }
  const bendAt = (d) => {
    const turn = yawAt(d + 3) - yawAt(d - 3)
    return Math.atan2(Math.sin(turn), Math.cos(turn)) / 6
  }
  return {
    length,
    at(distance, out) {
      const p = point(distance)
      out.x = p.x
      out.z = p.z
      out.yaw = yawAt(distance)
      out.fx = -Math.cos(out.yaw)
      out.fz = Math.sin(out.yaw)
      out.bend = bendAt(distance)
      return out
    },
    clearAhead(distance, reach) {
      for (let d = 0; d <= reach; d += 4) if (Math.abs(bendAt(distance + d)) > RACE_BEND) return false
      return true
    },
  }
}

// Under and beside the stone bridge the skis hold their line, so they stay clear of the piers.
function bridgeCalm() {
  const origin = pointAtS(BRIDGE_S)
  return (x, z) => THREE.MathUtils.smoothstep(Math.hypot(x - origin.x, z - origin.z), 24, 36)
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

// surf: takes the racing one's shore spray (surf.js).
export async function createJetskis(scene, surf) {
  const gltf = await new GLTFLoader().loadAsync(MODEL_URL)
  prepareSki(gltf.scene)
  mergeProp(gltf.scene)
  const foam = wakeMaterial()
  const skis = []
  const ocean = oceanLoop()
  const patrols = [
    { path: buildPath(bridgeLoop(), bridgeCalm()), riders: BRIDGE_RIDERS },
    { path: buildPath(yachtLoop()), riders: YACHT_RIDERS },
    { path: buildPath(lakeLoop()), riders: LAKE_RIDERS },
    { path: racePath(ocean.path), riders: OCEAN_RIDERS, races: true },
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

      skis.push({ root, wake, path: patrol.path, phase: spec.phase,
        roll: 0, pitch: 0,
        lift: 0, rise: 0, // meters off the ski's resting height, and how fast that changes
        flying: false, rest: 1 + Math.random() * 2,
        hopFrom: -1e6, hopTo: -1e6, // the stretch it last flew over, where it left no wake
        spray: 0,
        // Only the racing one: where on its path, how many times round, its speed, and its place in the chop.
        races: !!patrol.races, along: 0, laps: 0, speed: PATROL_SPEED, chopAt: 0, beads: 0,
      })
    }
  }

  // Two skis at most are ever close to each other, and a landing takes two rings and a column.
  const splash = createSplash(scene, { rings: 8, columns: 4, drops: 260 })
  const here = {}
  const back = {}
  let time = 0

  const between = ([a, b]) => a + Math.random() * (b - a)

  // The hull breaks the surface: ring and sheet as when a body hits the water, and a fan off each side.
  function land(at, sea, impact) {
    splash.burst(at.x + at.fx * 0.5, at.z + at.fz * 0.5, 3.5 + impact * 1.3, sea,
      { x: at.fx * at.speed * 0.5, z: at.fz * at.speed * 0.5, tall: 0.6, wide: 1.9 })
    for (let i = 0; i < 30; i++) {
      const side = i % 2 ? 1 : -1
      const out = 2.5 + Math.random() * 3
      const carry = at.speed * (0.35 + Math.random() * 0.35)
      const along = Math.random() * 2 - 0.6
      splash.drop(
        at.x + at.fx * along - at.fz * side * 0.6, sea + 0.15, at.z + at.fz * along + at.fx * side * 0.6,
        at.fx * carry - at.fz * side * out, 2.6 + Math.random() * 1.6 + impact * 0.4, at.fz * carry + at.fx * side * out,
        0.6 + Math.random() * 0.35, 0.2 + Math.random() ** 2 * 0.5, sea,
      )
    }
  }

  // At speed the bow throws a sheet to each side, more off the outside of a turn, and the jet a plume behind.
  function spray(ski, at, sea, step) {
    const pace = clamp((at.speed - 6) / (SPEED.top - 6), 0, 1)
    ski.spray += SPRAY.rate * pace * step
    const carve = clamp(at.bend * at.speed * at.speed / SPEED.grip, -1, 1)
    while (ski.spray >= 1) {
      ski.spray--
      const jet = Math.random() < 0.4
      // +1 is the right-hand side. A left turn (carve > 0) throws it to the right.
      const side = Math.random() < 0.5 + carve * 0.4 ? 1 : -1
      const along = jet ? -1.9 : 0.5 + Math.random() * 0.6
      const wide = jet ? (Math.random() - 0.5) * 0.4 : side * 0.55
      const out = jet ? (Math.random() - 0.5) * 1.6 : side * (1.8 + Math.random() * 2) * (1 + Math.abs(carve) * 0.5)
      const carry = at.speed * (jet ? 0.15 : 0.45)
      splash.drop(
        at.x + at.fx * along - at.fz * wide, sea + 0.12, at.z + at.fz * along + at.fx * wide,
        at.fx * carry - at.fz * out, jet ? 3.6 + Math.random() * 2.4 * pace : 1.8 + Math.random() * 1.8, at.fz * carry + at.fx * out,
        0.4 + Math.random() * 0.35, 0.16 + Math.random() ** 2 * 0.36, sea,
      )
    }
  }

  // The racing one also throws the surf's beads and mist: a jet off the stern and sheets off the bow.
  function raceSpray(ski, at, sea, step) {
    const push = clamp((ski.speed - PACE.spray) / 16, 0, 1)
    ski.beads += push * step * 60
    for (; ski.beads >= 1; ski.beads--) {
      const side = Math.random() < 0.5 ? -1 : 1
      const jet = Math.random() < 0.45
      const behind = jet ? 1.7 : -0.3
      const wide = side * (jet ? 0.1 : 0.55)
      const out = side * (jet ? Math.random() * 0.9 : 2 + Math.random() * 2.2)
      const carry = ski.speed * (jet ? 0.25 : 0.55)
      surf.splash(
        at.x - at.fx * behind + at.fz * wide, sea + 0.15, at.z - at.fz * behind - at.fx * wide,
        at.fx * carry + at.fz * out, (jet ? 4 : 1.8) + Math.random() * 2.2 * push, at.fz * carry - at.fx * out,
        0.5 + Math.random() * 0.6 * push, Math.random() < 0.18,
      )
    }
  }

  function place(ski, step, eye) {
    const dist = ski.races ? ski.laps * ski.path.length + ski.along : ski.path.distanceAt(ski.phase * ski.path.lap + time)
    ski.path.at(dist, here)
    if (ski.races) here.speed = ski.speed
    // The racing one can stop: 0 at rest, 1 at patrol speed. Its wake shrinks with it, and stretches flat out.
    const going = ski.races ? clamp(ski.speed / PATROL_SPEED, 0, 1) : 1
    const hurry = ski.races ? clamp((ski.speed - PATROL_SPEED) / 18, 0, 1) : 0
    const sea = WATER_LEVEL + swellAt(here.x, here.z)
    const near = eye && Math.hypot(here.x - eye.x, here.z - eye.z) < SPRAY.reach

    if (ski.flying) {
      ski.rise -= HOP.gravity * step
      ski.lift += ski.rise * step
      if (ski.lift <= 0) {
        ski.hopTo = dist
        if (near) land(here, sea, -ski.rise)
        ski.flying = false
        ski.lift = 0
        ski.rise *= FLOAT.dig
        ski.rest = between(HOP.rest) * (ski.races ? 0.5 : 1) // it is only beside the truck for a few seconds
      }
    } else {
      ski.rise += (-ski.lift * FLOAT.spring - ski.rise * FLOAT.damp) * step
      ski.lift += ski.rise * step
      ski.rest -= step
      if (ski.rest <= 0 && here.speed > HOP.minSpeed && ski.path.clearAhead(dist, Math.max(HOP.clear, here.speed))) {
        ski.flying = true
        ski.rise = between(HOP.up)
        ski.lift = Math.max(ski.lift, 0)
        ski.hopFrom = dist
        ski.hopTo = Infinity
      }
      if (near) spray(ski, here, sea, step)
      if (ski.races && surf) raceSpray(ski, here, sea, step)
    }

    // Chop under the hull: quicker and sharper the faster it goes. None in the air.
    const chop = ski.flying ? 0 : Math.min(1, here.speed / SPEED.top)
    // The racing one goes much faster, so its chop is held at the pace of the others, or it would buzz.
    if (ski.races) ski.chopAt += Math.min(here.speed, SPEED.top) * step
    const wave = (ski.races ? ski.chopAt : dist) * 0.62 + ski.phase * 6.2
    const idle = ski.races ? Math.sin(time * 2.3) * 0.05 * (1 - going) : 0
    const bob = (Math.sin(wave) * 0.045 + Math.sin(wave * 1.73) * 0.025) * chop + idle
    // Leans into a turn, nose up on the plane; in the air the nose follows the arc and drops for the landing.
    const roll = clamp(Math.atan((here.bend * here.speed * here.speed) / 9.8) * 0.75, -0.5, 0.5)
    const pitch = ski.flying ? clamp(ski.rise * 0.075, -0.2, 0.34) : 0.05 + 0.05 * chop + Math.cos(wave) * 0.05 * chop + clamp(ski.rise * 0.05, -0.1, 0.1)
    const ease = step > 0 ? 1 - Math.exp(-7 * step) : 1
    ski.roll += (roll - ski.roll) * ease
    ski.pitch += (pitch - ski.pitch) * ease
    ski.root.position.set(here.x, sea - DRAFT + ski.lift + bob, here.z)
    // Nose is model -X: x is the lean (positive to the left), and a negative z lifts the nose.
    ski.root.rotation.set(ski.roll, here.yaw, -ski.pitch, 'YXZ')

    const pos = ski.wake.geometry.attributes.position
    for (let i = 0; i < WAKE_STEPS; i++) {
      const behind = dist - WAKE_START - i * WAKE_GAP * going * (1 + hurry * 0.5)
      ski.path.at(behind, back)
      // No wake under a hop: the ribbon narrows to nothing over the last meter or so at each end.
      const inHop = Math.min(behind - ski.hopFrom + WAKE_START, ski.hopTo - WAKE_START - behind)
      const spread = (0.42 + (i / (WAKE_STEPS - 1)) ** 1.15 * 2.5 * going) * (1 - clamp(inHop / 1.5, 0, 1))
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
    // truck: the player's { s, speed }, meters along the lap and m/s.
    // eye: the camera's position. Skis far from it ride on without throwing droplets.
    update(dt, truck, eye) {
      const step = clamp(dt, 0, 0.05)
      if (step === 0) return
      time += step
      for (const ski of skis) {
        if (ski.races) {
          const was = ski.along
          paceFor(ski, step, truck, ski.path.length, ocean.match)
          if (ski.along < was) ski.laps++
        }
        place(ski, step, eye)
      }
      splash.update(step)
    },
  }
}
