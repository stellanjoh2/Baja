import * as THREE from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import {
  abs,
  attribute,
  clamp as clampNode,
  dot,
  float,
  max,
  min,
  mix,
  normalMap,
  positionWorld,
  reflectVector,
  smoothstep as smoothstepNode,
  sqrt,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
} from 'three/tsl'
import { WORLD_GROUPS } from './vehicle.js'
import { LOTS, PAD_BLEND, PATH_W, WALL_T, pathLinkZ } from './neighbourhood.js'
import { dressSail } from './flagWind.js'

const SAMPLES = 240

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v))
}

function smoothstep(t) {
  t = clamp(t, 0, 1)
  return t * t * (3 - 2 * t)
}

// Berm/wall ramps: pull 25% toward linear so the mid-slope is less cliff-like.
function softBank(t) {
  t = clamp(t, 0, 1)
  const s = t * t * (3 - 2 * t)
  return 0.25 * t + 0.75 * s
}

function lerp(a, b, t) {
  return a + (b - a) * t
}

function lerpT(a, b, w) {
  let d = b - a
  if (d > 0.5) d -= 1
  if (d < -0.5) d += 1
  return a + d * w
}

function unit2(x, z) {
  const len = Math.hypot(x, z) || 1
  return { x: x / len, z: z / len }
}

function basePoint(t) {
  const angle = t * Math.PI * 2 - Math.PI / 2
  return {
    t,
    x: Math.cos(angle) * 150 + Math.sin(angle * 2) * 16,
    z: Math.sin(angle) * 100 + Math.sin(angle * 3) * 10,
  }
}

function centripetal(p0, p1, p2, p3, samples) {
  const span = (pi, pj, ti) => Math.hypot(pj.x - pi.x, pj.z - pi.z) ** 0.5 + ti
  const mix = (a, b, t) => ({ x: lerp(a.x, b.x, t), z: lerp(a.z, b.z, t) })
  const t0 = 0
  const t1 = span(p0, p1, t0)
  const t2 = span(p1, p2, t1)
  const t3 = span(p2, p3, t2)
  const out = []
  for (let i = 0; i < samples; i++) {
    const t = t1 + (t2 - t1) * (i / samples)
    const a1 = mix(p0, p1, (t - t0) / (t1 - t0 || 1))
    const a2 = mix(p1, p2, (t - t1) / (t2 - t1 || 1))
    const a3 = mix(p2, p3, (t - t2) / (t3 - t2 || 1))
    const b1 = mix(a1, a2, (t - t0) / (t2 - t0 || 1))
    const b2 = mix(a2, a3, (t - t1) / (t3 - t1 || 1))
    out.push(mix(b1, b2, (t - t1) / (t2 - t1 || 1)))
  }
  return out
}

function chaikinClosed(pts) {
  const out = []
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % pts.length]
    out.push({
      x: 0.75 * a.x + 0.25 * b.x,
      z: 0.75 * a.z + 0.25 * b.z,
      t: lerpT(a.t, b.t, 0.25),
    })
    out.push({
      x: 0.25 * a.x + 0.75 * b.x,
      z: 0.25 * a.z + 0.75 * b.z,
      t: lerpT(a.t, b.t, 0.75),
    })
  }
  return out
}

// One S: +12 m then -12 m along X, flat at both ends so the join does not kink.
function sOffset(u) {
  if (u >= 0.86) return 0
  const v = u / 0.86
  const bump = (x) => Math.sin(Math.PI * x) ** 2
  return (v < 0.5 ? bump(v * 2) : -bump((v - 0.5) * 2)) * 12
}

function buildLine() {
  const pts = []
  for (let i = 0; i < SAMPLES; i++) pts.push(basePoint(i / SAMPLES))

  let i0 = pts.findIndex((p) => p.z > 70)
  let i1 = i0
  while (pts[i1 + 1] && pts[i1 + 1].z > 70) i1++
  const prev = pts[i0 - 1]
  const next = pts[i1 + 1]
  const entry = pts[i0]
  const exit = pts[i1]
  const inDir = unit2(entry.x - prev.x, entry.z - prev.z)
  const outDir = unit2(next.x - exit.x, next.z - exit.z)
  const along = (p, dir, dist) => ({ x: p.x + dir.x * dist, z: p.z + dir.z * dist })

  // North hairpin: points with z > 70 are pulled onto a U of radius 18 m
  // centered near (0, 92), the north of the loop. Leads keep the incoming tangent.
  const radius = 18
  const cz = 92
  const phi0 = 1.15
  const phi1 = 2.15
  const arc = []
  for (let i = 0; i <= 8; i++) {
    const phi = phi0 + ((phi1 - phi0) * i) / 8
    arc.push({ x: Math.cos(phi) * radius, z: cz + Math.sin(phi) * radius })
  }
  const guides = [
    prev,
    entry,
    along(entry, inDir, 20),
    along(entry, inDir, 48),
    { x: 70, z: 96 },
    { x: 40, z: 104 },
    ...arc,
    { x: -40, z: 104 },
    { x: -74, z: 96 },
    along(exit, outDir, -48),
    along(exit, outDir, -20),
    exit,
    next,
  ]
  const fine = []
  for (let i = 0; i < guides.length - 1; i++) {
    const count = i === guides.length - 2 ? 13 : 12
    fine.push(
      ...centripetal(
        guides[Math.max(0, i - 1)],
        guides[i],
        guides[i + 1],
        guides[Math.min(guides.length - 1, i + 2)],
        count,
      ),
    )
  }
  const mid = []
  let started = false
  for (const p of fine) {
    if (!started) {
      if (Math.hypot(p.x - entry.x, p.z - entry.z) < 1.4) {
        started = true
        mid.push({ x: entry.x, z: entry.z })
      }
      continue
    }
    if (mid.length > 6 && Math.hypot(p.x - exit.x, p.z - exit.z) < 1.6) {
      mid.push({ x: exit.x, z: exit.z })
      break
    }
    mid.push(p)
  }
  if (Math.hypot(mid[mid.length - 1].x - exit.x, mid[mid.length - 1].z - exit.z) > 0.2) {
    mid.push({ x: exit.x, z: exit.z })
  }
  const alongArc = [0]
  for (let i = 1; i < mid.length; i++) {
    alongArc.push(alongArc[i - 1] + Math.hypot(mid[i].x - mid[i - 1].x, mid[i].z - mid[i - 1].z))
  }
  const count = i1 - i0 + 1
  for (let k = 0; k < count; k++) {
    const u = (k / (count - 1)) ** 0.84
    const target = u * alongArc[alongArc.length - 1]
    let i = 0
    while (i < alongArc.length - 2 && alongArc[i + 1] < target) i++
    const span = alongArc[i + 1] - alongArc[i] || 1
    const w = clamp((target - alongArc[i]) / span, 0, 1)
    const q = mid[Math.min(mid.length - 1, i + 1)]
    pts[i0 + k].x = lerp(mid[i].x, q.x, w)
    pts[i0 + k].z = lerp(mid[i].z, q.z, w)
  }

  // East S: one snake, about ±12 m on X, for x > 90 and z in (-20, 60).
  const east = []
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]
    if (p.x > 90 && p.z > -20 && p.z < 60) east.push(i)
  }
  for (let k = 0; k < east.length; k++) {
    pts[east[k]].x += sOffset(k / (east.length - 1))
  }

  let smooth = chaikinClosed(chaikinClosed(pts))
  while (smooth[smooth.length - 1].t >= 1) {
    const p = smooth.pop()
    p.t -= 1
    smooth.unshift(p)
  }

  let length = 0
  smooth[0].s = 0
  for (let i = 1; i < smooth.length; i++) {
    length += Math.hypot(smooth[i].x - smooth[i - 1].x, smooth[i].z - smooth[i - 1].z)
    smooth[i].s = length
  }
  length += Math.hypot(smooth[0].x - smooth[smooth.length - 1].x, smooth[0].z - smooth[smooth.length - 1].z)

  for (let i = 0; i < smooth.length; i++) {
    const a = smooth[(i - 1 + smooth.length) % smooth.length]
    const b = smooth[(i + 1) % smooth.length]
    const tx = b.x - a.x
    const tz = b.z - a.z
    const tangent = unit2(tx, tz)
    smooth[i].fx = tangent.x
    smooth[i].fz = tangent.z
    smooth[i].yaw = Math.atan2(tangent.x, tangent.z)
  }
  return { line: smooth, length }
}

const { line, length: LENGTH } = buildLine()

function pointOn(i, w) {
  const n = line.length
  const a = line[i]
  const b = line[(i + 1) % n]
  const seg = Math.hypot(b.x - a.x, b.z - a.z)
  const closing = i === n - 1
  const s = closing ? a.s + seg * w : a.s + (b.s - a.s) * w
  const fx = lerp(a.fx, b.fx, w)
  const fz = lerp(a.fz, b.fz, w)
  const tangent = unit2(fx, fz)
  let t = lerpT(a.t, b.t, w)
  t = ((t % 1) + 1) % 1
  return {
    x: lerp(a.x, b.x, w),
    z: lerp(a.z, b.z, w),
    s: s >= LENGTH ? s - LENGTH : s,
    t,
    fx: tangent.x,
    fz: tangent.z,
    yaw: Math.atan2(tangent.x, tangent.z),
  }
}

function pointAtT(t) {
  t = ((t % 1) + 1) % 1
  const n = line.length
  for (let i = 0; i < n; i++) {
    const t0 = line[i].t
    let t1 = line[(i + 1) % n].t
    if (t1 <= t0) t1 += 1
    let tt = t
    if (tt < t0) tt += 1
    if (tt + 1e-8 >= t0 && tt <= t1 + 1e-8) {
      return pointOn(i, clamp((tt - t0) / (t1 - t0 || 1), 0, 1))
    }
  }
  return pointOn(0, 0)
}

function pointAtS(s) {
  s = ((s % LENGTH) + LENGTH) % LENGTH
  const n = line.length
  for (let i = 0; i < n; i++) {
    const a = line[i]
    const b = line[(i + 1) % n]
    const seg = Math.hypot(b.x - a.x, b.z - a.z)
    const s1 = i === n - 1 ? LENGTH : b.s
    if (s + 1e-6 >= a.s && s <= s1 + 1e-6) {
      return pointOn(i, clamp((s - a.s) / (seg || 1), 0, 1))
    }
  }
  return pointOn(0, 0)
}

const SEG_N = line.length
const segAx = new Float32Array(SEG_N)
const segAz = new Float32Array(SEG_N)
const segEx = new Float32Array(SEG_N)
const segEz = new Float32Array(SEG_N)
const segL2 = new Float32Array(SEG_N)
const CELL = 40
const buckets = new Map()
for (let i = 0; i < SEG_N; i++) {
  const a = line[i]
  const b = line[(i + 1) % SEG_N]
  segAx[i] = a.x
  segAz[i] = a.z
  segEx[i] = b.x - a.x
  segEz[i] = b.z - a.z
  segL2[i] = segEx[i] * segEx[i] + segEz[i] * segEz[i]
  const ix0 = Math.floor(Math.min(a.x, b.x) / CELL)
  const ix1 = Math.floor(Math.max(a.x, b.x) / CELL)
  const iz0 = Math.floor(Math.min(a.z, b.z) / CELL)
  const iz1 = Math.floor(Math.max(a.z, b.z) / CELL)
  for (let ix = ix0; ix <= ix1; ix++) {
    for (let iz = iz0; iz <= iz1; iz++) {
      const key = ix * 10007 + iz
      let list = buckets.get(key)
      if (!list) {
        list = []
        buckets.set(key, list)
      }
      list.push(i)
    }
  }
}
const seenSeg = new Uint16Array(SEG_N)
let segStamp = 1

function closest(x, z) {
  const ix = Math.floor(x / CELL)
  const iz = Math.floor(z / CELL)
  let best = Infinity
  let bi = 0
  let bu = 0
  let bdx = 0
  let bdz = 0
  segStamp = (segStamp + 1) & 65535
  if (segStamp === 0) {
    seenSeg.fill(0)
    segStamp = 1
  }
  const consider = (i) => {
    if (seenSeg[i] === segStamp) return
    seenSeg[i] = segStamp
    const ex = segEx[i]
    const ez = segEz[i]
    const len2 = segL2[i]
    let u = len2 > 1e-8 ? ((x - segAx[i]) * ex + (z - segAz[i]) * ez) / len2 : 0
    if (u < 0) u = 0
    else if (u > 1) u = 1
    const dx = x - (segAx[i] + ex * u)
    const dz = z - (segAz[i] + ez * u)
    const d2 = dx * dx + dz * dz
    if (d2 < best) {
      best = d2
      bi = i
      bu = u
      bdx = dx
      bdz = dz
    }
  }
  for (let ring = 0; ring < 24; ring++) {
    if (ring === 0) {
      const list = buckets.get(ix * 10007 + iz)
      if (list) for (let k = 0; k < list.length; k++) consider(list[k])
    } else {
      for (let dx = -ring; dx <= ring; dx++) {
        const row0 = buckets.get((ix + dx) * 10007 + (iz - ring))
        const row1 = buckets.get((ix + dx) * 10007 + (iz + ring))
        if (row0) for (let k = 0; k < row0.length; k++) consider(row0[k])
        if (row1) for (let k = 0; k < row1.length; k++) consider(row1[k])
      }
      for (let dz = -ring + 1; dz <= ring - 1; dz++) {
        const col0 = buckets.get((ix - ring) * 10007 + (iz + dz))
        const col1 = buckets.get((ix + ring) * 10007 + (iz + dz))
        if (col0) for (let k = 0; k < col0.length; k++) consider(col0[k])
        if (col1) for (let k = 0; k < col1.length; k++) consider(col1[k])
      }
    }
    const bound = Math.min(
      x - (ix - ring) * CELL,
      (ix + ring + 1) * CELL - x,
      z - (iz - ring) * CELL,
      (iz + ring + 1) * CELL - z,
    )
    if (best <= bound * bound) break
  }
  const ex = segEx[bi]
  const ez = segEz[bi]
  const fl = Math.hypot(ex, ez) || 1
  const fx = ex / fl
  const fz = ez / fl
  const hit = pointOn(bi, bu)
  hit.dist = Math.sqrt(best)
  hit.lateral = bdx * fz - bdz * fx
  hit.fx = fx
  hit.fz = fz
  hit.yaw = Math.atan2(fx, fz)
  return hit
}

function band(t, a, b, fade) {
  return smoothstep((t - a) / fade) * smoothstep((b - t) / fade)
}

function hump(t, center, width) {
  let d = Math.abs(t - center)
  if (d > 0.5) d = 1 - d
  return 1 - smoothstep(d / width)
}

// Leave the bend before takeoff so the landing is on the straight.
const jumpPeak = pointAtT(0.445)

export const CENTERLINE = line.map((p) => ({ x: p.x, z: p.z, yaw: p.yaw }))

// Dirt strip is 11.5 m, and the posts, tape, and bridge follow it.
const ROAD_HALF = 5.75
const ROAD_CORE = 3.8
const SHOULDER = 11.5
// Worn into a shallow trough: the middle sits RUT_DEPTH below the edges,
// which roll up into a low lip of loose dirt just past the road.
const RUT_DEPTH = 0.32
const LIP_HEIGHT = 0.14
const LIP_WIDTH = 2.6
// The road rides a low berm: past the lip the ground falls DESERT_DROP down a
// bank, and the desert below is scrubby enough that cutting across costs time.
const BANK_START = ROAD_HALF + 1.2
const BANK_WIDTH = 7
const DESERT_DROP = 1.8
const SCRUB_HEIGHT = 0.28
// Stretches where the berm turns dramatic. `drop` puts the road on a low ridge
// that fans out over RIDGE_BANK; `wall` runs it through a canyon whose banks
// rise over WALL_BANK past `floor`. Both use wide ramps so the desert reads as
// soft hills instead of extruded cliffs.
// Sections must not overlap in t: each blends only with the plain berm.
const SECTIONS = [
  { from: 0.045, to: 0.135, wall: 5.4, floor: 9 },
  { from: 0.17, to: 0.245, wall: 4.8, floor: 0 },
  { from: 0.3, to: 0.395, drop: 4.2 },
  { from: 0.45, to: 0.505, wall: 5.1, floor: 5 },
  { from: 0.515, to: 0.555, drop: 3.6 },
  { from: 0.665, to: 0.72, wall: 4.2, floor: 0 },
  { from: 0.835, to: 0.915, drop: 4.8 },
  { from: 0.925, to: 0.985, wall: 4.5, floor: 0 },
]
const RIDGE_BANK = 14
const WALL_BANK = 15
const OFF_LIMITS = 17

function sectionAt(t) {
  let w = 0
  let sec = null
  for (const s of SECTIONS) {
    const b = band(t, s.from, s.to, 0.012)
    if (b > w) {
      w = b
      sec = s
    }
  }
  return { w, sec }
}

// Wide canyons push the reset line out so their floor is drivable up to the walls.
function reachAt(q) {
  const { w, sec } = sectionAt(q.t)
  return OFF_LIMITS + (sec?.floor ?? 0) * w
}

function gateAt(name, t) {
  const p = pointAtT(t)
  const rx = p.fz
  const rz = -p.fx
  const half = ROAD_HALF
  return {
    name,
    t,
    x: p.x,
    z: p.z,
    yaw: p.yaw,
    ax: p.x - rx * half,
    az: p.z - rz * half,
    bx: p.x + rx * half,
    bz: p.z + rz * half,
    fx: p.fx,
    fz: p.fz,
  }
}

export const GATES = [
  gateAt('Start', 0),
  gateAt('CP1', 0.22),
  gateAt('CP2', 0.5),
  gateAt('CP3', 0.74),
]

function hill(x, z, cx, cz, amp, rx, rz) {
  const dx = (x - cx) / rx
  const dz = (z - cz) / rz
  return amp * Math.exp(-0.5 * (dx * dx + dz * dz))
}

// Broad mounds in world space. The road crosses them, so the lap closes
// without a seam and the ground off the racing line is the same land.
function landform(x, z) {
  let y = Math.sin(x * 0.011 + 0.7) * 1.6 + Math.cos(z * 0.01 + x * 0.004) * 1.3
  y += hill(x, z, 103, -71, 18, 56, 48)
  y += hill(x, z, 160, 12, -2.6, 50, 40)
  y += hill(x, z, 32, 104, 21, 80, 54)
  y += hill(x, z, -140, 72, 10.5, 38, 32)
  y += hill(x, z, -78, -86, 12, 50, 38)
  y += hill(x, z, 230, -160, 12, 80, 80)
  y += hill(x, z, -215, 160, 14, 88, 88)
  y += hill(x, z, 190, 175, -6, 72, 72)
  y += hill(x, z, -235, -60, 10, 76, 76)
  y += hill(x, z, 20, -185, 8, 70, 55)
  const od = Math.hypot(x, z)
  if (od < 58) y += smoothstep(1 - od / 58) * 8
  return y
}

// Extra ridges and bowls that only fade in away from the racing line, so the
// out-of-bounds desert stops reading as a flat machine plate.
function country(x, z) {
  let y =
    Math.sin(x * 0.021 + z * 0.015) * 3.8 +
    Math.cos(z * 0.026 - x * 0.012 + 0.9) * 3.0 +
    Math.sin(x * 0.044 - z * 0.037 + 1.7) * 1.9 +
    Math.cos(x * 0.078 + z * 0.061 + 2.4) * 1.15 +
    Math.sin(x * 0.11 - z * 0.09 + 0.3) * 0.55
  y += hill(x, z, 78, -138, 11, 38, 24)
  y += hill(x, z, -168, -18, 8.5, 32, 40)
  y += hill(x, z, 198, 88, 9.5, 36, 32)
  y += hill(x, z, -96, 138, 8, 30, 26)
  y += hill(x, z, 148, -36, -6.2, 42, 32)
  y += hill(x, z, -36, -148, 7, 34, 28)
  y += hill(x, z, -190, 40, -5, 46, 34)
  y += hill(x, z, 40, 168, 6.5, 40, 26)
  y += hill(x, z, 110, 55, -3.8, 28, 36)
  y += hill(x, z, -55, -40, 4.5, 26, 22)
  return y
}

// Irregular oval coastline elongated with the track. Returns 1 on solid land
// and 0 past the beach, so the map edge falls into open water instead of a
// rectangular shelf hanging in the void.
function islandMask(x, z) {
  const ang = Math.atan2(z, x)
  const r = Math.hypot(x, z * 1.06)
  // Keep a wide dry apron past the berms on the short axis; elongate east-west
  // with the track, then wrinkle the shoreline so it does not read as an oval.
  const coast =
    228 +
    34 * Math.cos(ang * 2) +
    15 * Math.sin(ang * 3 + 0.45) +
    10 * Math.cos(ang * 5 - 0.9) +
    6 * Math.sin(ang * 7 + 1.8)
  return smoothstep((coast + 12 - r) / 52)
}

const GRID_S = 36
const startPt = pointAtT(0)
const START_H = landform(startPt.x, startPt.z)
const bridgePt = pointAtT(0.78)
const BRIDGE_H = landform(bridgePt.x, bridgePt.z)
// Stone bridge from scripts/bridge_blender.py: deck runs ±BRIDGE_END along the road, parapets
// stand inside BRIDGE_HALF, and the paving sits DECK_LIFT above the flattened road.
const BRIDGE_END = 22.5
const WING_END = 28
const WING_X = 10.5
const BRIDGE_INNER = 5.9
const BRIDGE_HALF = 6.4
const DECK_LIFT = 0.04
const RIVER_BED = -2.8
// Asphalt through the finish, PAVE_BEFORE m before the line to PAVE_AFTER past it. Road008A's
// edge lines sit at ±PAVE_HALF, the same width as the bridge deck.
const PAVE_BEFORE = 110
const PAVE_AFTER = 110
const PAVE_HALF = BRIDGE_INNER
// Asphalt on the straight before the bridge bend (meters before bridge center).
// ~3× the original strip, grown only toward the early / far-from-bridge end.
const APPROACH_PAVE_START = 208
const APPROACH_PAVE_END = 88
// Matches the deck's ROAD_GAIN (1.2 on sRGB values) in bridge_blender.py.
const ASPHALT_GAIN = 1.5
const ASPHALT_AVG = [0.0667, 0.0628, 0.0536]
// Clearcoat in the sun's reflection. look.js sun (elevation 38, azimuth 66) until the live light copies in.
const ASPHALT_SHINE = 0.15
const ASPHALT_SHEEN = 0.22
const asphaltSun = uniform(new THREE.Vector3(0.7198, 0.6157, 0.3205))

export function setAsphaltSun(dir) {
  asphaltSun.value.copy(dir).normalize()
}

// Full coat when the view reflection points at the sun, a faint coat when it doesn't.
function asphaltCoat(mask) {
  const align = max(dot(reflectVector, asphaltSun), 0)
  const glint = mix(float(0.2), float(1), smoothstepNode(0.55, 0.94, align))
  return mask.mul(glint).mul(ASPHALT_SHINE)
}

function bridgeAlong(q) {
  const d = Math.abs(q.s - bridgePt.s)
  return d > LENGTH / 2 ? LENGTH - d : d
}

// Signed meters from the finish line, continuous across it.
function fromFinish(q) {
  return q.s > LENGTH / 2 ? q.s - LENGTH : q.s
}

// Meters inside the paved stretch from its nearer end, and from its edge line.
function paveInside(q) {
  const s = fromFinish(q)
  const finish = Math.min(s + PAVE_BEFORE, PAVE_AFTER - s)
  // Only the inbound approach (s < bridge), not the far side of the river.
  const along = q.s - bridgePt.s
  const approach = Math.min(along + APPROACH_PAVE_START, -APPROACH_PAVE_END - along)
  return [Math.max(finish, approach), PAVE_HALF - q.dist]
}

// River crossing under the bridge, in the bridge's straight frame: u along the road, v to its
// right. Below the deck the banks climb steeply into the abutments; away from it they ease into
// the country. It fans out to the right into the canyon lake and narrows inland on the left.
function riverFloor(x, z) {
  const dx = x - bridgePt.x
  const dz = z - bridgePt.z
  const u = dx * bridgePt.fx + dz * bridgePt.fz
  const v = dx * bridgePt.fz - dz * bridgePt.fx
  if (v < -70 || v > 80 || Math.abs(u) > 75) return Infinity
  const inland = smoothstep((-v - 10) / 25)
  const meander = Math.sin((v + 10) * 0.07) * 5 * inland
  const half = 12.5 + 8 * smoothstep((v - 6.4) / 4) + Math.max(0, v - 7) * 0.6 - 3 * inland
  const d = Math.abs(u - meander) - half
  // Right of the bridge the ground falls away at its outer wall so the whole span shows;
  // on the left the bank stays up beside the abutments to catch cars that miss the deck.
  const slope = lerp(0.45, 3, 1 - (v > 0 ? smoothstep((v - 5.8) / 1.2) : smoothstep((-v - 7) / 5)))
  const bed = RIVER_BED + Math.sin(x * 0.09 + z * 0.05) * 0.4
  const floor = d < 4.2 ? lerp(bed, 2.2, smoothstep(d / 4.2)) : 2.2 + (d - 4.2) * slope
  return floor + Math.max(0, -v - 55) * 0.6
}

function heightFrom(x, z, q) {
  let h = landform(x, z)
  const fromStart = Math.min(q.s, LENGTH - q.s)
  const grid = (1 - smoothstep(fromStart / GRID_S)) * (1 - smoothstep(q.dist / 22))
  h += (START_H - h) * grid

  const fromBridge = bridgeAlong(q)
  const deckFade = fromBridge <= BRIDGE_END ? 0 : smoothstep((fromBridge - BRIDGE_END) / 10)
  const deck = (1 - deckFade) * (1 - smoothstep(Math.max(0, q.dist - ROAD_HALF) / 8))
  h += (BRIDGE_H - h) * deck

  const pit = smoothstep(fromStart / 30)
  const onRoad = 1 - smoothstep(Math.max(0, q.dist - ROAD_HALF) / (SHOULDER - ROAD_HALF))
  const mask = onRoad * pit
  const jumpWindow = band(q.t, jumpPeak.t - 0.04, jumpPeak.t + 0.04, 0.012)
  let jump = 0
  const ds = q.s - jumpPeak.s
  if (ds >= -16 && ds <= 0) jump = smoothstep((ds + 16) / 16)
  else if (ds > 0 && ds <= 14) jump = 1 - smoothstep(ds / 14)
  jump *= jumpWindow * 2.25

  const rollers =
    Math.sin(q.s * 0.29) * 0.9 * band(q.t, 0.118, 0.158, 0.01) +
    Math.sin(q.s * 0.25 + 0.8) * 0.85 * band(q.t, 0.615, 0.665, 0.012)
  const camber = q.lateral * 0.12 * band(q.t, 0.56, 0.72, 0.02)
  h += (rollers + jump + camber) * mask

  const trough = -RUT_DEPTH * (1 - smoothstep(q.dist / ROAD_HALF))
  const lip = LIP_HEIGHT * (1 - smoothstep(Math.abs(q.dist - ROAD_HALF - LIP_WIDTH * 0.4) / LIP_WIDTH))
  // Asphalt is laid flat, so the ruts ease out with the sand→asphalt blend.
  const paved = smoothstep(paveInside(q)[0] / 14)
  h += (trough * (1 - paved) + lip) * deckFade

  const { w: steep, sec } = sectionAt(q.t)
  let drop = DESERT_DROP
  let bank = BANK_WIDTH
  let wall = 0
  if (sec?.drop) {
    drop = lerp(DESERT_DROP, sec.drop, steep)
    bank = lerp(BANK_WIDTH, RIDGE_BANK, steep)
  } else if (sec?.wall) {
    // Narrow canyons rise from the road; wide ones keep the low floor. Rise over
    // WALL_BANK so the rim eases into the plateau instead of a sheer face.
    if (!sec.floor) drop = lerp(DESERT_DROP, 0, steep)
    const at = BANK_START + sec.floor
    wall = sec.wall * steep * softBank((q.dist - at) / (WALL_BANK + sec.floor * 0.35))
  }
  // Far from the road the nearest section can flip between neighbors, so the
  // per-section shaping settles to the plain drop to keep the ground seamless.
  const far = smoothstep((q.dist - reachAt(q)) / 12)
  drop = lerp(drop, DESERT_DROP, far)
  wall *= (1 - far) * deckFade * pit
  const below = softBank((q.dist - BANK_START) / bank) * lerp(deckFade * pit, 1, far)
  const scrub =
    (Math.sin(x * 0.83 + z * 0.37) * 0.6 + Math.sin(z * 0.71 - x * 0.29 + 2.1) * 0.4) * SCRUB_HEIGHT
  h += (scrub - drop) * below + wall

  const canyon = hump(q.t, 0.78, 0.04) * smoothstep((q.lateral - ROAD_HALF) / 18)
  h += (-12 - h) * canyon

  // Roll the far desert into natural country, then drop the island rim into the sea.
  const away = smoothstep((q.dist - 12) / 28)
  h += country(x, z) * away
  // Other stretches of road keep their ground even if the river's footprint reaches them.
  if (fromBridge < 34 || q.dist > 20) h = Math.min(h, riverFloor(x, z))
  h = villaTerrace(x, z, h)
  h = walkwayGrade(x, z, h)
  const seabed = -7.5 + Math.sin(x * 0.038 + 0.5) * 1.5 + Math.cos(z * 0.044) * 1.2
  h = lerp(seabed, h, islandMask(x, z))
  return h
}

// Lot pads from neighbourhood.js. The nearest lot wins, so two pads never stack.
function villaTerrace(x, z, h) {
  let lot = null
  let best = Infinity
  for (const candidate of LOTS) {
    const dx = Math.max(Math.abs(x - candidate.x) - candidate.hx, 0)
    const dz = Math.max(Math.abs(z - candidate.z) - candidate.hz, 0)
    const d = Math.hypot(dx, dz)
    if (d < best) {
      best = d
      lot = candidate
    }
  }
  if (!lot || best >= PAD_BLEND) return h
  return lerp(h, lot.y, smoothstep(1 - best / PAD_BLEND))
}

// The footpath between gates is a straight grade from one pad to the next.
// The flat band covers the path and the next 2 m ground vertex, so a hillside
// triangle cannot rise through the slabs.
const WALK_FLAT = PATH_W / 2 + 2.2
const WALK_BLEND = 5
let walkLinks = null

function walkwayLinks() {
  if (walkLinks) return walkLinks
  const ordered = [...LOTS].sort((a, b) => a.x - b.x)
  walkLinks = []
  for (let i = 0; i < ordered.length - 1; i++) {
    const a = ordered[i]
    const b = ordered[i + 1]
    const gateA = { x: a.x + a.drive.x, z: a.z + a.hz - WALL_T }
    const gateB = { x: b.x + b.drive.x, z: b.z + b.hz - WALL_T }
    const linkZ = pathLinkZ(a, b)
    walkLinks.push({
      xa: gateA.x,
      xb: gateB.x,
      za: gateA.z,
      zb: gateB.z,
      linkZ,
      y0: a.y,
      y1: b.y,
    })
  }
  return walkLinks
}

function onLot(x, z) {
  return LOTS.some((lot) => Math.abs(x - lot.x) <= lot.hx && Math.abs(z - lot.z) <= lot.hz)
}

function walkwayGrade(x, z, h) {
  if (onLot(x, z)) return h
  let best = Infinity
  let grade = h
  for (const link of walkwayLinks()) {
    const x0 = Math.min(link.xa, link.xb) - WALK_FLAT
    const x1 = Math.max(link.xa, link.xb) + WALK_FLAT
    const z0 = Math.min(link.za, link.zb, link.linkZ)
    const z1 = link.linkZ + WALK_FLAT
    const ox = x < x0 ? x0 - x : x > x1 ? x - x1 : 0
    const oz = z < z0 ? z0 - z : z > z1 ? z - z1 : 0
    const d = Math.hypot(ox, oz)
    if (d >= best) continue
    best = d
    const span = link.xb - link.xa || 1
    const t = clamp((x - link.xa) / span, 0, 1)
    grade = link.y0 + (link.y1 - link.y0) * t
  }
  if (best >= WALK_BLEND) return h
  const influence = best <= 0 ? 1 : 1 - best / WALK_BLEND
  return lerp(h, grade, smoothstep(influence))
}

// Drivable surface: the ground, or the bridge deck where it spans the river.
export function terrainHeight(x, z) {
  const q = closest(x, z)
  const h = heightFrom(x, z, q)
  if (bridgeAlong(q) < BRIDGE_END && Math.abs(q.lateral) < BRIDGE_HALF) return Math.max(h, BRIDGE_H + DECK_LIFT)
  return h
}

// Asphalt on the bridge deck and through the finish; tires there throw no dust. The height check
// keeps the riverbed below the bridge out.
export function onPavement(x, y, z) {
  const q = closest(x, z)
  const [end, edge] = paveInside(q)
  if (end > 3 && edge > 1.5) return true
  return bridgeAlong(q) < BRIDGE_END && Math.abs(q.lateral) < BRIDGE_INNER && y > BRIDGE_H - 1
}

export function isOffLimits(x, y, z) {
  const q = closest(x, z)
  if (q.dist > reachAt(q)) return true
  if (Math.hypot(x, z) < 52 && q.dist > 10) return true
  if (y < heightFrom(x, z, q) - 8) return true
  if (y < WATER_LEVEL - 0.5) return true
  return false
}

// Meters past the reset line; negative inside the drivable band.
export function pastReach(x, z) {
  const q = closest(x, z)
  return q.dist - reachAt(q)
}

// Meters from the centerline.
export function roadDistance(x, z) {
  return closest(x, z).dist
}

// Water fills the low basins and bridge canyon. Kept under the lowest road
// surface so shoreline shows without flooding the track.
const WATER_CLEARANCE = 3.25
function lowestRoad() {
  let low = Infinity
  for (const p of line) {
    for (const side of [-ROAD_HALF, 0, ROAD_HALF]) {
      const x = p.x + p.fz * side
      const z = p.z - p.fx * side
      low = Math.min(low, terrainHeight(x, z))
    }
  }
  return low
}
export const WATER_LEVEL = lowestRoad() - WATER_CLEARANCE

export const TRACK_LENGTH = LENGTH
export const TRACK_HALF = ROAD_HALF
export const JUMP_S = jumpPeak.s
export const BRIDGE_S = bridgePt.s
export { BRIDGE_END, WING_END }
export { closest as nearestOnTrack, pointAtS, pointAtT }

// Two columns behind the start line. Slot 0 is pole.
export function gridPose(slot) {
  const row = Math.floor(slot / 2)
  const side = slot % 2 === 0 ? -1 : 1
  const p = pointAtS(LENGTH - 6 - row * 9 - (side > 0 ? 3 : 0))
  const x = p.x + p.fz * side * 2.9
  const z = p.z - p.fx * side * 2.9
  return { x, y: terrainHeight(x, z) + 0.05, z, yaw: p.yaw }
}

export function respawnPose(gateIndex) {
  return roadPose(pointAtT(GATES[gateIndex].t).s - 6)
}

// On the centerline at distance s, facing the direction of travel.
export function roadPose(s) {
  const p = pointAtS(s)
  return {
    x: p.x,
    y: terrainHeight(p.x, p.z) + 0.05,
    z: p.z,
    yaw: p.yaw,
  }
}

function mixColor(a, b, t) {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]
}

// Multiplies the blended ground textures: large-scale shading and regional tint.
function groundTint(x, z, h) {
  let col = [1, 1, 1]
  if (h < -5) col = mixColor(col, [1.1, 0.82, 0.72], smoothstep((-5 - h) / 3))
  const shore = smoothstep((4.2 - h) / 3.5) * (1 - smoothstep((-1.5 - h) / 2.5))
  if (shore > 0) col = mixColor(col, [1.12, 0.95, 0.78], shore * 0.5)
  const od = Math.hypot(x, z)
  if (od < 62) col = mixColor(col, [0.82, 0.86, 0.9], smoothstep((62 - od) / 8))
  const shade = clamp(0.86 + h * 0.008, 0.72, 1.08)
  return [col[0] * shade, col[1] * shade, col[2] * shade]
}

// Texture layer weights (desert, road edge, road center, racing line), in GROUND_LAYERS order.
// Edges wander so the bands do not read as parallel stripes along the centerline.
function groundLayers(x, z, q, h) {
  const wobble = Math.sin(x * 0.23 + z * 0.11) * 0.9 + Math.sin(z * 0.31 - x * 0.17 + 1.3) * 0.6
  const d = q.dist + wobble
  // The riverbed and banks under the bridge are plain ground, not road.
  const sunk = smoothstep((BRIDGE_H - 1 - h) / 2) * (1 - smoothstep((bridgeAlong(q) - BRIDGE_END) / 6))
  // Pure sand holds through the road core, then soft-fades into dirt / desert.
  const center = (1 - smoothstep((d - ROAD_CORE) / (ROAD_HALF + 2.5 - ROAD_CORE))) * (1 - sunk)
  const worn = (1 - smoothstep((d - SHOULDER + 1) / 10)) * (1 - sunk)
  const edge = worn * (1 - center)
  // Packed clean sand down the middle, with its own wander so it drifts off-center.
  const drift = Math.sin(x * 0.13 - z * 0.19 + 0.7) * 0.8 + Math.sin(z * 0.27 + x * 0.09 + 2.1) * 0.5
  const line = center * (1 - smoothstep((q.dist + drift - 1.4) / 2.4))
  return [1 - center - edge, edge, center - line, line]
}

function placeYaw(mesh, x, z, yaw, y, lateral) {
  const rx = Math.cos(yaw)
  const rz = -Math.sin(yaw)
  mesh.position.set(x + rx * lateral, y, z + rz * lateral)
  mesh.rotation.y = yaw
}

export function groundGrid() {
  const x0 = -260
  const x1 = 260
  const z0 = -200
  const z1 = 200
  const spacing = 2
  const cols = Math.round((x1 - x0) / spacing)
  const rows = Math.round((z1 - z0) / spacing)
  const stride = cols + 1
  const positions = new Float32Array((rows + 1) * stride * 3)
  const colors = new Float32Array((rows + 1) * stride * 3)
  const layers = new Float32Array((rows + 1) * stride * 4)
  const uvs = new Float32Array((rows + 1) * stride * 2)
  // Asphalt UV (across the road, along it, one road width per repeat) and paveInside distances.
  const road = new Float32Array((rows + 1) * stride * 4)
  const indices = new Uint32Array(rows * cols * 6)

  let v = 0
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const x = x0 + i * spacing
      const z = z0 + j * spacing
      const q = closest(x, z)
      const y = heightFrom(x, z, q)
      positions[v * 3] = x
      positions[v * 3 + 1] = y
      positions[v * 3 + 2] = z
      const col = groundTint(x, z, y)
      colors[v * 3] = col[0]
      colors[v * 3 + 1] = col[1]
      colors[v * 3 + 2] = col[2]
      const w = groundLayers(x, z, q, y)
      layers.set(w, v * 4)
      uvs[v * 2] = x
      uvs[v * 2 + 1] = z
      const [end, edge] = paveInside(q)
      road.set([0.5 + q.lateral / (2 * PAVE_HALF), fromFinish(q) / (2 * PAVE_HALF), end, edge], v * 4)
      v++
    }
  }

  let t = 0
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = j * stride + i
      const b = a + 1
      const c = a + stride
      const d = c + 1
      indices[t++] = a
      indices[t++] = c
      indices[t++] = b
      indices[t++] = b
      indices[t++] = c
      indices[t++] = d
    }
  }
  return { positions, colors, layers, uvs, road, indices }
}

export function addGroundCollider(world, RAPIER, positions, indices) {
  const groundBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
  world.createCollider(
    RAPIER.ColliderDesc.trimesh(positions, indices, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES).setCollisionGroups(WORLD_GROUPS),
    groundBody,
  )
}

// ambientCG CC0 sets, 512 px. tile: meters per repeat. tint: linear multiplier
// that brings the sources into one palette. mean/std: linear luminance of the
// color map, used to normalize the height blend. avg: mean linear color of the map.
const GROUND_LAYERS = [
  { name: 'desert', tile: 11.5, tint: [1.1, 1.3, 1.55], mean: 0.111, std: 0.037, avg: [0.2004, 0.0909, 0.0405] },
  { name: 'dirt', tile: 8, tint: [1.0, 0.9, 0.84], mean: 0.186, std: 0.01, avg: [0.2518, 0.1734, 0.1194] },
  { name: 'sand', tile: 7.5, tint: [0.56, 0.47, 0.44], mean: 0.492, std: 0.021, avg: [0.6005, 0.4792, 0.2942] },
  { name: 'cleansand', tile: 4, tint: [0.78, 0.75, 0.78], mean: 0.342, std: 0.067, avg: [0.4648, 0.3219, 0.1766] },
]

// CPU copy of desert_color's linear luminance, for the shader's macro brightness term.
const macroLuma = { data: null, width: 0, height: 0 }
if (typeof Image !== 'undefined') {
  const img = new Image()
  img.onload = () => {
    const canvas = document.createElement('canvas')
    canvas.width = img.width
    canvas.height = img.height
    const g = canvas.getContext('2d', { willReadFrequently: true })
    g.drawImage(img, 0, 0)
    const px = g.getImageData(0, 0, img.width, img.height).data
    const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    const lut = Float32Array.from({ length: 256 }, (_, i) => toLinear(i / 255))
    const data = new Float32Array(img.width * img.height)
    for (let i = 0; i < data.length; i++) {
      data[i] = 0.2126 * lut[px[i * 4]] + 0.7152 * lut[px[i * 4 + 1]] + 0.0722 * lut[px[i * 4 + 2]]
    }
    Object.assign(macroLuma, { data, width: img.width, height: img.height })
  }
  img.src = '/textures/ground/desert_color.jpg'
}

// Same as groundMaterial's `variation`: bilinear, repeat-wrapped, flipY like TextureLoader.
function macroVariation(x, z) {
  const { data, width, height } = macroLuma
  if (!data) return 1
  const u = (x * 0.8 + z * 0.6) / 61
  const v = (z * 0.8 - x * 0.6) / 61
  const fx = (u - Math.floor(u)) * width - 0.5
  const fy = (1 - (v - Math.floor(v))) * height - 0.5
  const x0 = Math.floor(fx)
  const y0 = Math.floor(fy)
  const tx = fx - x0
  const ty = fy - y0
  const at = (i, j) => data[(((j % height) + height) % height) * width + (((i % width) + width) % width)]
  const top = at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx
  const bottom = at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx
  const macro = (top * (1 - ty) + bottom * ty) / GROUND_LAYERS[0].mean
  return 1 + (macro - 1) * 0.3
}

// Average linear albedo of the ground at a point, without texture detail.
export function groundColorAt(x, z, out = [0, 0, 0]) {
  const q = closest(x, z)
  const h = heightFrom(x, z, q)
  const w = groundLayers(x, z, q, h)
  const tint = groundTint(x, z, h)
  const variation = macroVariation(x, z)
  for (let c = 0; c < 3; c++) {
    let sum = 0
    for (let i = 0; i < GROUND_LAYERS.length; i++) sum += w[i] * GROUND_LAYERS[i].avg[c] * GROUND_LAYERS[i].tint[c]
    out[c] = sum * tint[c] * variation
  }
  const [end, edge] = paveInside(q)
  const paved = smoothstep((end - 1.5) / 6) * smoothstep((edge - 0.4) / 3)
  for (let c = 0; c < 3; c++) out[c] = lerp(out[c], ASPHALT_AVG[c] * ASPHALT_GAIN * tint[c] * variation, paved)
  return out
}

const groundTexCache = new Map()
function loadGroundTexture(file, srgb) {
  const key = `${file}:${srgb ? 1 : 0}`
  let tex = groundTexCache.get(key)
  if (tex) return tex
  tex = new THREE.TextureLoader().load(`/textures/ground/${file}.jpg`)
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.anisotropy = 8
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
  groundTexCache.set(key, tex)
  return tex
}

// Packed <name>_nr.jpg stores normal X/Y in R/G and roughness in B.
function decodePackedNormal(nr) {
  const nxy = nr.rg.mul(2).sub(1)
  const nz = sqrt(max(float(1).sub(dot(nxy, nxy)), 0))
  return vec3(nxy, nz).mul(0.5).add(0.5)
}

function groundMaterial() {
  const luma = vec3(0.2126, 0.7152, 0.0722)
  const weights = attribute('layers', 'vec4')
  const world = uv()
  const samples = GROUND_LAYERS.map((layer) => {
    const at = world.div(layer.tile)
    const color = texture(loadGroundTexture(`${layer.name}_color`, true), at).rgb
    const nr = texture(loadGroundTexture(`${layer.name}_nr`, false), at).rgb
    return {
      color: color.mul(vec3(...layer.tint)),
      normal: decodePackedNormal(nr),
      rough: nr.b,
      height: dot(color, luma).sub(layer.mean).div(layer.std).mul(0.02),
    }
  })

  // Soft mix: vertex weights do most of the work so bands fade; a deep height
  // cutoff only slightly frays the seam instead of hard-cutting materials.
  const b = [weights.x, weights.y, weights.z, weights.w].map((w, i) => w.add(samples[i].height))
  const cut = b.reduce((a, v) => max(a, v)).sub(0.72)
  const c = b.map((v) => max(v.sub(cut), 0))
  const sum = c.reduce((a, v) => a.add(v))
  const w = c.map((v) => v.div(sum))
  const blend = (key) => samples.map((s, i) => s[key].mul(w[i])).reduce((a, v) => a.add(v))

  // Low-frequency brightness from a rotated, stretched desert lookup breaks up tiling.
  const desert = loadGroundTexture('desert_color', true)
  const macroUv = vec2(world.x.mul(0.8).add(world.y.mul(0.6)), world.y.mul(0.8).sub(world.x.mul(0.6))).div(61)
  const macro = dot(texture(desert, macroUv).rgb, luma).div(0.111)
  const variation = mix(float(1), macro, 0.3)

  // Finish-stretch asphalt under blown sand, as on the bridge deck: long frayed tongues from each
  // end, sand drifting over the edge lines, and a faint dust haze further in.
  const road = attribute('road', 'vec4')
  const asphaltNr = texture(loadGroundTexture('asphalt_nr', false), road.xy).rgb
  const asphalt = {
    color: texture(loadGroundTexture('asphalt_color', true), road.xy).rgb.mul(ASPHALT_GAIN),
    normal: decodePackedNormal(asphaltNr),
    rough: asphaltNr.b,
  }
  const lobes = dot(texture(desert, world.div(17)).rgb, luma).div(0.111).sub(1)
  const grain = blend('height').div(0.02)
  const endReach = road.z.add(lobes.mul(-5.5)).add(grain.mul(0.35))
  const sideReach = road.w.add(lobes.mul(-2.8)).add(grain.mul(0.2))
  const tongue = float(1).sub(smoothstepNode(0, 8, endReach))
  const drift = float(1).sub(smoothstepNode(0.3, 4.2, sideReach))
  const dust = float(1).sub(smoothstepNode(3, 16, min(endReach, sideReach))).mul(0.22)
  const cover = clampNode(max(max(tongue, drift), dust), 0, 1)
  // Soft fade at the rim so asphalt does not hard-cut into sand; past the edge line sand wins.
  const paved = float(1).sub(cover).mul(smoothstepNode(0, 1.4, road.w)).mul(smoothstepNode(0, 1.4, road.z))

  const material = new THREE.MeshPhysicalNodeMaterial({ metalness: 0 })
  material.colorNode = mix(blend('color'), asphalt.color, paved).mul(attribute('color', 'vec3')).mul(variation)
  material.normalNode = normalMap(mix(blend('normal'), asphalt.normal, paved))
  material.roughnessNode = mix(blend('rough').mul(0.15).add(0.83), asphalt.rough, paved)
  material.clearcoatNode = asphaltCoat(paved)
  material.clearcoatRoughnessNode = float(ASPHALT_SHEEN)
  return material
}

// Deck asphalt with the approach sand blown onto it: full cover at each end so it meets the ground
// without a seam, frayed tongues reaching a few meters in, and a faint drift along the parapets.
// Deck UVs (bridge_blender.py): u spans parapet to parapet, v is 1 at the center and one deck width per unit.
function bridgeDeckMaterial(src) {
  const luma = vec3(0.2126, 0.7152, 0.0722)
  const width = 2 * BRIDGE_INNER
  const st = uv()
  const fromEnd = float(BRIDGE_END).sub(abs(float(1).sub(st.y)).mul(width))
  const fromWall = min(st.x, float(1).sub(st.x)).mul(width)
  const lateral = abs(st.x.sub(0.5)).mul(width)

  const world = positionWorld.xz
  const [sand, clean] = [GROUND_LAYERS[2], GROUND_LAYERS[3]].map((layer) => {
    const at = world.div(layer.tile)
    const color = texture(loadGroundTexture(`${layer.name}_color`, true), at).rgb
    return {
      color: color.mul(vec3(...layer.tint)),
      normal: texture(loadGroundTexture(`${layer.name}_normal`, false), at).rgb,
      rough: texture(loadGroundTexture(`${layer.name}_rough`, false), at).r,
      height: dot(color, luma).sub(layer.mean).div(layer.std),
    }
  })
  // Same split as groundLayers: clean sand down the middle, coarser sand toward the edges.
  const line = float(1).sub(smoothstepNode(1.4, 3.8, lateral))
  const ends = [-1, 1].map((e) => pointAtS(bridgePt.s + e * BRIDGE_END))
  const tint = [0, 1, 2].map((c) => ends.reduce((a, p) => a + groundTint(p.x, p.z, BRIDGE_H)[c], 0) / ends.length)
  const macroUv = vec2(world.x.mul(0.8).add(world.y.mul(0.6)), world.y.mul(0.8).sub(world.x.mul(0.6))).div(61)
  const desert = loadGroundTexture('desert_color', true)
  const macro = dot(texture(desert, macroUv).rgb, luma).div(0.111)
  const sandColor = mix(sand.color, clean.color, line).mul(vec3(...tint)).mul(mix(float(1), macro, 0.3))

  // Broad lobes from a coarse desert lookup push tongues in and out; the sand's own grain frays the rim.
  const lobes = dot(texture(desert, world.div(17)).rgb, luma).div(0.111).sub(1)
  const grain = mix(sand.height, clean.height, line)
  const reach = fromEnd.add(lobes.mul(-3.2)).add(grain.mul(0.25))
  const tongue = float(1).sub(smoothstepNode(0, 3.6, reach))
  const dust = float(1).sub(smoothstepNode(1.5, 10, reach)).mul(0.18)
  const drift = float(1).sub(smoothstepNode(0.1, 1.3, fromWall.add(lobes.mul(-0.9)).add(grain.mul(0.08)))).mul(0.45)
  const cover = clampNode(max(max(tongue, dust), drift), 0, 1)

  const material = new THREE.MeshPhysicalNodeMaterial({ metalness: 0, side: src.side })
  material.name = src.name
  material.colorNode = mix(texture(src.map).rgb.mul(src.color), sandColor, cover)
  material.normalNode = normalMap(
    mix(texture(src.normalMap).rgb, mix(sand.normal, clean.normal, line), cover),
    vec2(src.normalScale.x, src.normalScale.y),
  )
  material.roughnessNode = mix(
    texture(src.roughnessMap).g.mul(src.roughness),
    mix(sand.rough, clean.rough, line).mul(0.15).add(0.83),
    cover,
  )
  material.clearcoatNode = asphaltCoat(float(1).sub(cover))
  material.clearcoatRoughnessNode = float(ASPHALT_SHEEN)
  return material
}

// Built by scripts/start_arch_blender.py. Arch feet sit on the berm, just below the paved centerline.
const ARCH_URL = '/models/start_arch.glb'
const ARCH_LIFT = 0.25 - RUT_DEPTH
const ARCH_FLAGS = [
  { design: 0, lateral: -13, fwd: -3 },
  { design: 1, lateral: -13.4, fwd: -5.4 },
  { design: 2, lateral: -13.8, fwd: -7.8 },
  { design: 2, lateral: 13, fwd: -3 },
  { design: 1, lateral: 13.4, fwd: -5.4 },
  { design: 0, lateral: 13.8, fwd: -7.8 },
]
// Poles shipped at 4.5 m. This lifts them beside the arch; the sail still clears the guy ropes.
const ARCH_FLAG_SCALE = 1.6
// Sail in the GLB: hoist at x = 0.03, free edge at 0.88. Same flat-XY layout as the US flag.
const SAIL_X0 = 0.03
const SAIL_W = 0.85

// Keeps spectators out of the arch legs, guy ropes and flags. `pad` grows the box.
export function nearStartArch(x, z, pad = 0) {
  const dx = x - startPt.x
  const dz = z - startPt.z
  const fwd = dx * startPt.fx + dz * startPt.fz
  const lateral = dx * startPt.fz - dz * startPt.fx
  return fwd > -9.5 - pad && fwd < 6 + pad && Math.abs(lateral) < 16.5 + pad
}

function fixedBox(world, RAPIER, obj, half) {
  obj.updateMatrixWorld()
  const q = obj.quaternion
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(...half)
      .setCollisionGroups(WORLD_GROUPS)
      .setTranslation(obj.position.x, obj.position.y, obj.position.z)
      .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }),
    body,
  )
}

function buildStartArch(world, scene, RAPIER) {
  const baseY = terrainHeight(startPt.x, startPt.z) + ARCH_LIFT
  const probe = new THREE.Object3D()
  for (const sign of [-1, 1]) {
    placeYaw(probe, startPt.x, startPt.z, startPt.yaw, baseY + 3.6, sign * 8.75)
    probe.rotateZ(sign * 0.125)
    fixedBox(world, RAPIER, probe, [0.85, 3.6, 0.7])
    probe.rotation.set(0, 0, 0)
    placeYaw(probe, startPt.x, startPt.z, startPt.yaw, baseY + 0.2, sign * 9.2)
    fixedBox(world, RAPIER, probe, [1.28, 0.31, 0.8])
  }

  new GLTFLoader().loadAsync(ARCH_URL).then((gltf) => {
    const root = gltf.scene
    root.traverse((o) => {
      if (!o.isMesh) return
      o.castShadow = o.name !== 'Ropes'
      o.receiveShadow = true
      if (o.material.map) o.material.map.anisotropy = 8
    })
    const flags = [0, 1, 2].map((i) => root.getObjectByName(`Flag_${i}`))
    for (const flag of flags) {
      flag.removeFromParent()
      flag.scale.setScalar(ARCH_FLAG_SCALE)
      flag.traverse((o) => {
        if (o.isMesh && o.name.startsWith('FlagSail')) dressSail(o, SAIL_X0, SAIL_W)
      })
    }

    placeYaw(root, startPt.x, startPt.z, startPt.yaw, baseY, 0)
    scene.add(root)

    // At the track's yaw the readable side of each sail faces the oncoming grid.
    for (const spot of ARCH_FLAGS) {
      const flag = flags[spot.design].clone()
      const x = startPt.x + startPt.fx * spot.fwd + startPt.fz * spot.lateral
      const z = startPt.z + startPt.fz * spot.fwd - startPt.fx * spot.lateral
      flag.position.set(x, terrainHeight(x, z), z)
      flag.rotation.y = startPt.yaw
      scene.add(flag)
    }
  })
}

const BRIDGE_URL = '/models/stone_bridge.glb'

// Left of the first turn: footprint matches the old dodecahedron placeholders. Visuals are the
// Megascans boulder instances in flora.js (same texture); these half-extents are for colliders.
export function firstTurnRockSpots() {
  const placeholder = new THREE.DodecahedronGeometry(1)
  placeholder.computeBoundingBox()
  const pb = placeholder.boundingBox
  const phx = (pb.max.x - pb.min.x) / 2
  const phy = (pb.max.y - pb.min.y) / 2
  const phz = (pb.max.z - pb.min.z) / 2
  const spots = []
  for (let i = 0; i < 10; i++) {
    const specT = 0.06 + i * 0.012
    const lateral = ROAD_HALF + 3 + (i % 5) * 0.45
    const scale = 1.05 + (i % 4) * 0.22
    const pose = pointAtT(specT)
    const x = pose.x + pose.fz * lateral
    const z = pose.z - pose.fx * lateral
    spots.push({
      x,
      z,
      width: 2 * phx * scale,
      lift: 1,
      rx: ((i % 3) - 1) * 0.18,
      ry: i * 0.9,
      rz: ((i % 2) * 2 - 1) * 0.12,
      hx: phx * scale,
      hy: phy * scale,
      hz: phz * scale,
    })
  }
  return spots
}

// Deck and parapets as boxes laid along the centerline, so the curved bridge holds cars
// without waiting on the model (the headless AI test never loads it).
export function addBridgeCollider(world, RAPIER) {
  const probe = new THREE.Object3D()
  const step = 2.5
  const deckTop = BRIDGE_H + DECK_LIFT
  for (let along = -BRIDGE_END + step / 2; along < BRIDGE_END; along += step) {
    const p = pointAtS(bridgePt.s + along)
    placeYaw(probe, p.x, p.z, p.yaw, deckTop - 0.4, 0)
    fixedBox(world, RAPIER, probe, [BRIDGE_INNER, 0.4, step / 2 + 0.1])
    for (const side of [-1, 1]) {
      placeYaw(probe, p.x, p.z, p.yaw, deckTop + 0.5, side * (BRIDGE_INNER + 0.25))
      fixedBox(world, RAPIER, probe, [0.25, 0.55, step / 2 + 0.1])
    }
  }
  const at = (along, lateral) => {
    const p = pointAtS(bridgePt.s + along)
    return { x: p.x + p.fz * lateral, z: p.z - p.fx * lateral }
  }
  for (const end of [-1, 1]) {
    for (const side of [-1, 1]) {
      const a = at(end * BRIDGE_END, side * (BRIDGE_INNER + 0.25))
      const b = at(end * WING_END, side * WING_X)
      const dx = b.x - a.x
      const dz = b.z - a.z
      probe.position.set((a.x + b.x) / 2, deckTop, (a.z + b.z) / 2)
      probe.rotation.set(0, Math.atan2(dx, dz), 0)
      fixedBox(world, RAPIER, probe, [0.25, 1.1, Math.hypot(dx, dz) / 2])
    }
  }
}

export function buildWorld(world, scene, RAPIER) {
  const { positions, colors, layers, uvs, road, indices } = groundGrid()
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  geometry.setAttribute('layers', new THREE.BufferAttribute(layers, 4))
  geometry.setAttribute('road', new THREE.BufferAttribute(road, 4))
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  geometry.setIndex(new THREE.BufferAttribute(indices, 1))
  geometry.computeVertexNormals()
  geometry.computeTangents()
  const ground = new THREE.Mesh(geometry, groundMaterial())
  ground.receiveShadow = true
  scene.add(ground)
  addGroundCollider(world, RAPIER, positions, indices)

  const sandstone = new THREE.MeshStandardMaterial({ color: 0x7a5a46, roughness: 0.96, metalness: 0 })
  buildStartArch(world, scene, RAPIER)

  let towerY = terrainHeight(0, 0)
  for (const [wide, tall] of [[2.2, 5.5], [1.5, 4.2], [0.9, 3.4], [0.45, 2.4]]) {
    const block = new THREE.Mesh(new THREE.BoxGeometry(wide, tall, wide), sandstone)
    block.position.set(0, towerY + tall / 2, 0)
    block.castShadow = true
    block.receiveShadow = true
    scene.add(block)
    towerY += tall
  }

  addBridgeCollider(world, RAPIER)
  new GLTFLoader().loadAsync(BRIDGE_URL).then((gltf) => {
    const root = gltf.scene
    root.traverse((o) => {
      if (!o.isMesh) return
      o.castShadow = true
      o.receiveShadow = true
      if (o.material.map) o.material.map.anisotropy = 8
      if (o.material.name === 'BridgeDeck') o.material = bridgeDeckMaterial(o.material)
    })
    placeYaw(root, bridgePt.x, bridgePt.z, bridgePt.yaw, BRIDGE_H, 0)
    scene.add(root)
  })

  // Colliders only — meshes are Megascans instances in flora.js so they share one texture.
  for (const p of firstTurnRockSpots()) {
    const y = terrainHeight(p.x, p.z) + p.hy * 0.45
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(p.rx, p.ry, p.rz))
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(p.hx, p.hy, p.hz)
        .setCollisionGroups(WORLD_GROUPS)
        .setTranslation(p.x, y, p.z)
        .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }),
      body,
    )
  }

}

// Centerline length ≈ 851 m
