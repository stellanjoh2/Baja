import * as THREE from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import {
  abs,
  cross,
  attribute,
  clamp as clampNode,
  dFdx,
  dFdy,
  dot,
  float,
  fract,
  max,
  min,
  mix,
  normalize,
  normalMap,
  positionWorld,
  reflectVector,
  Fn,
  If,
  Loop,
  sin,
  smoothstep as smoothstepNode,
  sqrt,
  storage,
  texture,
  uniform,
  uniformArray,
  uv,
  vec2,
  vec3,
} from 'three/tsl'
import { PROP_GROUPS, WORLD_GROUPS } from './vehicle.js'
import { BEACHFRONT, BEACH_PROFILE, LOTS, STREET, TERRACE, onBeachfront, onTerrace } from './neighbourhood.js'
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

// Center chicane on the desert mesa. The old south-east corner (t CHICANE.from to
// CHICANE.to) is replaced by a detour through the middle of the loop: a tight
// right hairpin, a long climb north, a wide left hairpin over the top, a run
// south, then an S that sweeps back onto the south straight before the jump.
// Points keep monotonic t, spread by arc length, so everything placed by t
// elsewhere on the lap stays where it was.
export const CHICANE = { from: 0.355, to: 0.437 }
const CHICANE_STEP = 3.5

export function inChicane(t) {
  return t > CHICANE.from - 0.003 && t < CHICANE.to + 0.003
}

function arcPoints(cx, cz, r, a0, a1, count) {
  const out = []
  for (let i = 0; i <= count; i++) {
    const a = ((a0 + ((a1 - a0) * i) / count) * Math.PI) / 180
    out.push({ x: cx + Math.cos(a) * r, z: cz + Math.sin(a) * r })
  }
  return out
}

// Centerline samples of the chicane and the ocean drive, for the contested-ground check in heightFrom.
let chicaneSamples = null

function chicaneContest(x, z, dist) {
  if (dist < 8 || x < -85 || x > 180 || z < -100 || z > 195) return 1
  if (!chicaneSamples) {
    chicaneSamples = line.filter((p) => inChicane(p.t) || inCoast(p.t)).filter((_, i) => i % 2 === 0)
  }
  let best = Infinity
  for (const p of chicaneSamples) {
    const d = (p.x - x) ** 2 + (p.z - z) ** 2
    if (d < best) best = d
  }
  return smoothstep((Math.sqrt(best) - dist) / 18)
}

function spliceChicane(pts) {
  const c0 = pts.findIndex((p) => p.t >= CHICANE.from)
  const c1 = pts.findIndex((p) => p.t > CHICANE.to) - 1
  const a = pts[c0 - 1]
  const b = pts[c1 + 1]
  const guides = [
    pts[c0 - 2],
    a,
    // Bottom hairpin, right-hander from south-west to north, 17 m radius.
    // The center sits so the approach from the east road meets the arc on its tangent.
    ...arcPoints(112, 68, 17, 50, 180, 8),
    // The climb north onto the mesa.
    { x: 95, z: 48 },
    { x: 95.5, z: 25 },
    { x: 95, z: -2 },
    // Top hairpin, left-hander from north to south, 31.5 m radius.
    ...arcPoints(63.5, -8, 31.5, 0, -180, 10),
    // The run south down the middle.
    { x: 32, z: 10 },
    { x: 33, z: 30 },
    { x: 36.5, z: 46 },
    { x: 40.5, z: 58 },
    { x: 46, z: 66.5 },
    // Right-hander back onto the south straight, 16 m radius.
    ...arcPoints(44.5, 87, 16, -40, 80, 6),
    b,
    pts[c1 + 2],
  ]
  respline(pts, guides, a, b, c0, c1)
}

// Replaces pts[c0..c1] with the curve through the guides, every CHICANE_STEP meters.
function respline(pts, guides, a, b, c0, c1) {
  const fine = []
  for (let i = 1; i < guides.length - 2; i++) {
    fine.push(...centripetal(guides[i - 1], guides[i], guides[i + 1], guides[i + 2], 16))
  }
  fine.push({ x: b.x, z: b.z })
  const along = [0]
  for (let i = 1; i < fine.length; i++) {
    along.push(along[i - 1] + Math.hypot(fine[i].x - fine[i - 1].x, fine[i].z - fine[i - 1].z))
  }
  const total = along[along.length - 1]
  const count = Math.max(2, Math.round(total / CHICANE_STEP))
  const out = []
  let j = 0
  for (let k = 1; k < count; k++) {
    const target = (k / count) * total
    while (j < along.length - 2 && along[j + 1] < target) j++
    const w = clamp((target - along[j]) / (along[j + 1] - along[j] || 1), 0, 1)
    out.push({
      x: lerp(fine[j].x, fine[j + 1].x, w),
      z: lerp(fine[j].z, fine[j + 1].z, w),
      t: a.t + (b.t - a.t) * (k / count),
    })
  }
  pts.splice(c0, c1 - c0 + 1, ...out)
}

// Ocean drive. Past the second billboard (t COAST.from) the road no longer swings onto
// the south straight: it drops off the hill to the sea, follows the waterline west, turns
// up the bluff and comes back through a left hairpin onto the straight before the jump.
// Same deal as the chicane: t stays monotonic and spread by arc length.
export const COAST = { from: 0.4275, to: 0.4965 }

export function inCoast(t) {
  return t > COAST.from && t < COAST.to
}

function spliceCoast(pts) {
  const c0 = pts.findIndex((p) => p.t >= COAST.from)
  const c1 = pts.findIndex((p) => p.t > COAST.to) - 1
  const a = pts[c0 - 1]
  const b = pts[c1 + 1]
  const guides = [
    pts[c0 - 2],
    a,
    // Down the hill, bending right toward the water.
    { x: 53.5, z: 78 },
    { x: 58, z: 96 },
    { x: 57.5, z: 116 },
    { x: 52, z: 136 },
    { x: 41, z: 152.5 },
    // Along the sea, easing into the line of the turn at the far end.
    { x: 25, z: 163 },
    { x: 6, z: 167.5 },
    { x: -14, z: 169.3 },
    // Right-hander off the beach and up the bluff, 19 m radius. It starts on its westward
    // tangent, so the waterfront runs straight into it.
    ...arcPoints(-33, 150.5, 19, 90, 270, 8),
    { x: -18, z: 131 },
    // Left hairpin at the top, 12 m radius.
    ...arcPoints(-5, 119, 12, 85, -85, 8),
    b,
    pts[c1 + 2],
  ]
  respline(pts, guides, a, b, c0, c1)
}

// The bridge and the road up to it. It bends gently left, the way the beach loop goes on, so the
// two read as one sweep down to the sand. The radius is the model's (scripts/bridge_blender.py),
// and BRIDGE_T has to land in the middle of the arc.
const BRIDGE_T = 0.78
const CROSSING_FROM = 0.724
const CROSSING = { cx: -275.5, cz: -34.4, r: 131, entry: 17.2, mid: 5 }

function spliceCrossing(pts) {
  const c0 = pts.findIndex((p) => p.t >= CROSSING_FROM)
  const end = pts.findIndex((p) => p.t >= BAY.from) - 1
  const { cx, cz, r, entry, mid } = CROSSING
  const on = (deg) => arcPoints(cx, cz, r, deg, deg, 1)[0]
  const a = pts[c0 - 1]
  const b = pts[end]
  // t runs evenly along the splice, so where it ends follows from how far in the middle is.
  const start = on(entry)
  const perDeg = (r * Math.PI) / 180
  const half = Math.hypot(start.x - a.x, start.z - a.z) + (entry - mid) * perDeg
  const exit = mid - (half * (b.t - BRIDGE_T)) / (BRIDGE_T - a.t) / perDeg
  Object.assign(b, on(exit))
  const guides = [pts[c0 - 2], a, ...arcPoints(cx, cz, r, entry, exit, 8), on(exit - 3)]
  respline(pts, guides, a, b, c0, end - 1)
}

// River gorge. Past the jump the road runs straight onto a tall bridge over the river between the
// lake and the sea, bending gently right all the way across and on into the climb behind the
// billboard. Same deal as the chicane: t stays monotonic and spread by arc length. The radius is
// the model's (scripts/bridge_blender.py, BRIDGE=gorge); angles are where the bend starts, the
// middle of the bridge and where the road leaves the arc.
const GORGE = { from: 0.505, to: 0.64, cx: -45.9, cz: -28.1, r: 131, entry: 96.5, mid: 109.25, exit: 122 }

function spliceGorge(pts) {
  const c0 = pts.findIndex((p) => p.t >= GORGE.from)
  const c1 = pts.findIndex((p) => p.t > GORGE.to) - 1
  const a = pts[c0 - 1]
  const b = pts[c1 + 1]
  const { cx, cz, r, entry, exit } = GORGE
  respline(pts, [pts[c0 - 2], a, ...arcPoints(cx, cz, r, entry, exit, 8), b, pts[c1 + 2]], a, b, c0, c1)
}

// Beach loop. Off the bridge (t BAY.from) the road keeps bending left, runs down to the sand, goes
// round the bay in one long right-hander and climbs back onto the finish straight, with the
// park inside it. Same deal as the chicane: t stays monotonic and spread by arc length.
export const BAY = { from: 0.818, to: 0.918 }

export function inBay(t) {
  return t > BAY.from && t < BAY.to
}

function spliceBay(pts) {
  const c0 = pts.findIndex((p) => p.t >= BAY.from)
  const c1 = pts.findIndex((p) => p.t > BAY.to) - 1
  const a = pts[c0 - 1]
  const b = pts[c1 + 1]
  const guides = [
    pts[c0 - 2],
    a,
    // Down to the sand, carrying on the bridge's bend.
    { x: -147.9, z: -64 },
    { x: -151.6, z: -78 },
    { x: -156.2, z: -93 },
    // Round the bay, 20.5 m radius.
    ...arcPoints(-142.3, -118.5, 20.5, 162, 355, 9),
    // Up the hill, bending left onto the straight, 20 m radius. It keeps a rock's width away
    // from the villas' road, which is narrower than it looks from here.
    ...arcPoints(-99.5, -110.5, 20, 176, 108, 4),
    { x: -91, z: -88.9 },
    { x: -77, z: -87 },
    b,
    pts[c1 + 2],
  ]
  respline(pts, guides, a, b, c0, c1)
}

// Corner-cut twice, and turned so the lap starts at the first point past the line.
function smoothLap(pts) {
  const smooth = chaikinClosed(chaikinClosed(pts))
  while (smooth[smooth.length - 1].t >= 1) {
    const p = smooth.pop()
    p.t -= 1
    smooth.unshift(p)
  }
  return smooth
}

function lapLength(pts) {
  const lap = smoothLap(pts)
  return lap.reduce((sum, p, i) => {
    const q = lap[(i + 1) % lap.length]
    return sum + Math.hypot(q.x - p.x, q.z - p.z)
  }, 0)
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

  spliceChicane(pts)
  spliceCoast(pts)
  // What the lap measured before the gorge and the beach loop, and where the two went in. See scatterS.
  const old = smoothLap(pts)
  const before = { length: 0, gorge: { from: 0, to: 0 }, bay: { from: 0, to: 0 } }
  old.forEach((p, i) => {
    if (p.t < GORGE.from - 0.003) before.gorge.from = before.length
    if (p.t < GORGE.to + 0.006) before.gorge.to = before.length
    if (p.t < CROSSING_FROM) before.bay.from = before.length
    if (p.t < BAY.to) before.bay.to = before.length
    const q = old[(i + 1) % old.length]
    before.length += Math.hypot(q.x - p.x, q.z - p.z)
  })
  const beforeGorge = lapLength(pts)
  spliceGorge(pts)
  before.gorge.added = lapLength(pts) - beforeGorge
  spliceCrossing(pts)
  spliceBay(pts)

  const smooth = smoothLap(pts)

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
  return { line: smooth, length, before }
}

const { line, length: LENGTH, before: BEFORE_BAY } = buildLine()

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

// Segment i runs from line[i].s to SEG_END[i]; SEG_LEN is its straight length. Both are sorted
// by s, so pointAtS finds its segment by bisection instead of walking the lap.
const SEG_END = new Float64Array(line.length)
const SEG_LEN = new Float64Array(line.length)
for (let i = 0; i < line.length; i++) {
  const a = line[i]
  const b = line[(i + 1) % line.length]
  SEG_LEN[i] = Math.hypot(b.x - a.x, b.z - a.z)
  SEG_END[i] = i === line.length - 1 ? LENGTH : b.s
}

function pointAtS(s) {
  s = ((s % LENGTH) + LENGTH) % LENGTH
  // First segment whose end reaches s: the same one a walk from the start would stop at.
  let lo = 0
  let hi = line.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (s <= SEG_END[mid] + 1e-6) hi = mid
    else lo = mid + 1
  }
  if (s + 1e-6 >= line[lo].s && s <= SEG_END[lo] + 1e-6) {
    return pointOn(lo, clamp((s - line[lo].s) / (SEG_LEN[lo] || 1), 0, 1))
  }
  return pointOn(0, 0)
}

const SEG_N = line.length
const segAx = new Float32Array(SEG_N)
const segAz = new Float32Array(SEG_N)
const segEx = new Float32Array(SEG_N)
const segEz = new Float32Array(SEG_N)
const segL2 = new Float32Array(SEG_N)
// Segments binned on a flat grid of CELL-sized cells; cellStart/cellSegs is a CSR list per cell.
const CELL = 20
let gx0 = Infinity
let gz0 = Infinity
let gx1 = -Infinity
let gz1 = -Infinity
for (let i = 0; i < SEG_N; i++) {
  const a = line[i]
  const b = line[(i + 1) % SEG_N]
  segAx[i] = a.x
  segAz[i] = a.z
  segEx[i] = b.x - a.x
  segEz[i] = b.z - a.z
  segL2[i] = segEx[i] * segEx[i] + segEz[i] * segEz[i]
  gx0 = Math.min(gx0, Math.floor(Math.min(a.x, b.x) / CELL))
  gx1 = Math.max(gx1, Math.floor(Math.max(a.x, b.x) / CELL))
  gz0 = Math.min(gz0, Math.floor(Math.min(a.z, b.z) / CELL))
  gz1 = Math.max(gz1, Math.floor(Math.max(a.z, b.z) / CELL))
}
const GW = gx1 - gx0 + 1
const GH = gz1 - gz0 + 1
const cellStart = new Int32Array(GW * GH + 1)
const segCells = (i, visit) => {
  const ax = segAx[i]
  const az = segAz[i]
  const bx = ax + segEx[i]
  const bz = az + segEz[i]
  const ix0 = Math.floor(Math.min(ax, bx) / CELL)
  const ix1 = Math.floor(Math.max(ax, bx) / CELL)
  const iz0 = Math.floor(Math.min(az, bz) / CELL)
  const iz1 = Math.floor(Math.max(az, bz) / CELL)
  for (let ix = ix0; ix <= ix1; ix++) for (let iz = iz0; iz <= iz1; iz++) visit((iz - gz0) * GW + (ix - gx0))
}
for (let i = 0; i < SEG_N; i++) segCells(i, (c) => cellStart[c + 1]++)
for (let c = 0; c < GW * GH; c++) cellStart[c + 1] += cellStart[c]
const cellSegs = new Int32Array(cellStart[GW * GH])
{
  const fill = cellStart.slice(0, GW * GH)
  for (let i = 0; i < SEG_N; i++) segCells(i, (c) => (cellSegs[fill[c]++] = i))
}
// Rings past this many cells cover the whole grid from anywhere in the world.
const MAX_RING = Math.ceil(700 / CELL)
const seenSeg = new Uint16Array(SEG_N)
let segStamp = 1
let qBest = Infinity
let qI = 0
let qU = 0
let qDx = 0
let qDz = 0

function scanCell(ix, iz, x, z) {
  const gx = ix - gx0
  const gz = iz - gz0
  if (gx < 0 || gz < 0 || gx >= GW || gz >= GH) return
  const c = gz * GW + gx
  for (let k = cellStart[c], end = cellStart[c + 1]; k < end; k++) {
    const i = cellSegs[k]
    if (seenSeg[i] === segStamp) continue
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
    if (d2 < qBest) {
      qBest = d2
      qI = i
      qU = u
      qDx = dx
      qDz = dz
    }
  }
}

function closest(x, z) {
  const ix = Math.floor(x / CELL)
  const iz = Math.floor(z / CELL)
  qBest = Infinity
  qI = 0
  qU = 0
  qDx = 0
  qDz = 0
  segStamp = (segStamp + 1) & 65535
  if (segStamp === 0) {
    seenSeg.fill(0)
    segStamp = 1
  }
  for (let ring = 0; ring < MAX_RING; ring++) {
    if (ring === 0) {
      scanCell(ix, iz, x, z)
    } else {
      for (let dx = -ring; dx <= ring; dx++) {
        scanCell(ix + dx, iz - ring, x, z)
        scanCell(ix + dx, iz + ring, x, z)
      }
      for (let dz = -ring + 1; dz <= ring - 1; dz++) {
        scanCell(ix - ring, iz + dz, x, z)
        scanCell(ix + ring, iz + dz, x, z)
      }
    }
    const bound = Math.min(
      x - (ix - ring) * CELL,
      (ix + ring + 1) * CELL - x,
      z - (iz - ring) * CELL,
      (iz + ring + 1) * CELL - z,
    )
    if (qBest <= bound * bound) break
  }
  const best = qBest
  const bi = qI
  const bu = qU
  const bdx = qDx
  const bdz = qDz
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

const ROLLER_LEAD = 21.84
// The west rollers are phased from their own start, so lap length changes
// upstream (the chicane) do not slide the bumps along the road.
const ROLLER_S = pointAtT(GORGE.to).s - ROLLER_LEAD
const ROLLER_PHASE = 0.8 + 554.425 * 0.25

// The jump sits on the downhill straight that runs onto the tall bridge. The ocean drive's hairpin
// spits trucks out slowly, so the ramp sits JUMP_RUN m down the straight from where it used to be:
// far enough to get up some speed, and with room to land and settle before the walls.
const JUMP_RUN = 12
const JUMP_LAND = 10
const jumpPeak = pointAtS(pointAtT(COAST.to).s + JUMP_RUN + 27.13)

export const CENTERLINE = line.map((p) => ({ x: p.x, z: p.z, yaw: p.yaw }))

// Dirt strip is 11.5 m, and the posts, tape, and bridge follow it.
const ROAD_HALF = 5.75
const ROAD_CORE = 3.8
const SHOULDER = 11.5
// Worn into a shallow trough: the middle sits RUT_DEPTH below the edges,
// which roll up into a low lip of loose dirt just past the road.
// Driven-in line on the inside of turns (Ground089 in the shader). Signed curvature,
// positive toward +lateral, Gaussian-smoothed along s so the stripe eases in well before
// each turn and out after it. A chicane's opposite bends partly cancel, as the line does.
const WEAR_SIGMA = 14
const WEAR_CURVE = [0.006, 0.032]
const lineCurve = (() => {
  const n = line.length
  const raw = new Float32Array(n)
  const len = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const a = line[(i - 1 + n) % n]
    const b = line[(i + 1) % n]
    let turn = b.yaw - a.yaw
    turn -= Math.round(turn / (2 * Math.PI)) * 2 * Math.PI
    len[i] = Math.hypot(b.x - a.x, b.z - a.z) / 2
    raw[i] = turn / (2 * len[i] || 1)
  }
  const out = new Float32Array(n)
  const reach = WEAR_SIGMA * 3
  for (let i = 0; i < n; i++) {
    let sum = 0
    let wsum = 0
    for (let j = 0; j < n; j++) {
      let d = Math.abs(line[j].s - line[i].s)
      d = Math.min(d, LENGTH - d)
      if (d > reach) continue
      const w = Math.exp(-0.5 * (d / WEAR_SIGMA) ** 2) * len[j]
      sum += raw[j] * w
      wsum += w
    }
    out[i] = sum / wsum
  }
  return out
})()

function curveAtS(s) {
  let lo = 0
  let hi = line.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (line[mid].s <= s) lo = mid
    else hi = mid - 1
  }
  const a = line[lo]
  const next = (lo + 1) % line.length
  const s1 = next === 0 ? LENGTH : line[next].s
  const w = clamp((s - a.s) / (s1 - a.s || 1), 0, 1)
  return lerp(lineCurve[lo], lineCurve[next], w)
}

// 0..1 weight of the worn stripe. Its inner rim stays inside the road and it never
// spans more than half of the 11.5 m strip; tighter turns get the wider, darker line.
// The ramp is soft because the 2 m grid stair-steps a narrow band; the shader cuts the
// visible edge at about half weight, frayed by noise.
function turnWear(x, z, q, h) {
  const k = curveAtS(q.s)
  const strength = smoothstep((Math.abs(k) - WEAR_CURVE[0]) / (WEAR_CURVE[1] - WEAR_CURVE[0]))
  if (strength <= 0) return 0
  const inside = q.lateral * Math.sign(k)
  const wobble = Math.sin(q.s * 0.07 + 1.1) * 0.35 + Math.sin(x * 0.19 - z * 0.23) * 0.2
  const center = lerp(1.4, 2.5, strength) + wobble
  const half = lerp(0.6, 1.5, strength)
  const band = 1 - smoothstep((Math.abs(inside - center) - half) / 1.5)
  const sunk = smoothstep((bridgeOf(q).h - 1 - h) / 2) * (1 - smoothstep((bridgeAlong(q) - BRIDGE_END) / 6))
  return band * strength * (1 - sunk)
}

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
  { from: 0.3, to: 0.352, drop: 4.2 },
  { from: 0.515, to: 0.54, drop: 3.6 },
  { from: 0.665, to: 0.72, wall: 4.2, floor: 0 },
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
// The beach loop pulls it in: along the park fence, so nobody cuts through, and on the outside,
// to leave room for the beach and for the rocks by the villas.
const PARK_REACH = 9.5
const SHORE_REACH = 11.8

function reachAt(q) {
  const { w, sec } = sectionAt(q.t)
  const reach = OFF_LIMITS + (sec?.floor ?? 0) * w
  if (!inBay(q.t)) return reach
  const u = bayAlong(q)
  if (q.lateral < 0) return lerp(reach, PARK_REACH, band(u, 0.17, 0.94, 0.03))
  return lerp(reach, SHORE_REACH, band(u, 0.14, 0.97, 0.04))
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

// CP2 sits at the top of the chicane's big hairpin, so cutting across the
// mesa between its legs costs the lap. CP3 is down on the ocean drive for the same reason.
export const GATES = [
  gateAt('Start', 0),
  gateAt('CP1', 0.22),
  gateAt('CP2', 0.3965),
  gateAt('CP3', 0.463),
  gateAt('CP4', 0.5),
  gateAt('CP5', 0.74),
  gateAt('CP6', 0.862),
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
  return y + mesa(x, z)
}

// The desert in the middle of the loop stands a few meters proud of its
// surroundings, so the chicane climbs onto it from the east side and drops
// off it onto the south straight. Flat-topped (a superellipse) with a soft
// shoulder that is gone before the east road and the lake bank.
const MESA = { x: 64, z: 8, rx: 52, rz: 62, top: 0.7, edge: 0.6, rise: 4.5, north: -60, east: 116 }

function mesa(x, z) {
  const dx = (x - MESA.x) / MESA.rx
  const dz = (z - MESA.z) / MESA.rz
  const r = (dx ** 4 + dz ** 4) ** 0.25
  // The north shoulder stops short of the paddock and the start straight.
  const north = smoothstep((z - MESA.north) / 16)
  // ...and the east one stops short of the inside of the east road.
  const east = smoothstep((MESA.east - x) / 14)
  return MESA.rise * (1 - smoothstep((r - MESA.top) / MESA.edge)) * north * east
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

// The ocean drive carries its own grade, because the land under it runs from a 20 m hill
// to open water. Ground height is the road's height near the road and eases into the land
// around it: a bluff on the inland side, a short drop to the sea on the other.
const COAST_ROAD = 3.1
// Meters from the centerline where the ground leaves the road's height, and how far it takes to
// reach natural ground: the bluff on land, the drop where that ground is sea. The water
// meets the bank under 3 m past the edge of the road.
const COAST_SHOULDER = { land: 7.4, sea: 6.5 }
const COAST_BANK = { land: 13, sea: 5 }
// Share of the stretch spent going down and climbing back up.
const COAST_DOWN = 0.36
const COAST_UP = 0.56
const COAST_BOX = { x0: -80, x1: 88, z0: 52, z1: 200 }
const coastStart = pointAtT(COAST.from)
const coastEnd = pointAtT(COAST.to)

// 0 to 1 at a steady grade, rounded over the first and last fifth.
function steadyRamp(t) {
  const e = 0.2
  const k = 1 / (1 - e)
  if (t <= 0) return 0
  if (t >= 1) return 1
  if (t < e) return (k * t * t) / (2 * e)
  if (t > 1 - e) return 1 - (k * (1 - t) * (1 - t)) / (2 * e)
  return k * (t - e / 2)
}

const coastRoad = line
  .filter(
    (p, i) =>
      i % 2 === 0 &&
      p.x > COAST_BOX.x0 - 30 && p.x < COAST_BOX.x1 + 30 && p.z > COAST_BOX.z0 - 30 && p.z < COAST_BOX.z1,
  )
  .map((p) => {
    const u = (p.s - coastStart.s) / (coastEnd.s - coastStart.s)
    const natural = landform(p.x, p.z)
    if (u <= 0 || u >= 1) return { x: p.x, z: p.z, y: natural, on: 0 }
    const y =
      u < COAST_UP
        ? lerp(landform(coastStart.x, coastStart.z), COAST_ROAD, steadyRamp(u / COAST_DOWN))
        : lerp(COAST_ROAD, landform(coastEnd.x, coastEnd.z), steadyRamp((u - COAST_UP) / (1 - COAST_UP)))
    return { x: p.x, z: p.z, y, on: smoothstep(u / 0.06) * smoothstep((1 - u) / 0.04) }
  })

// Road height around a point and how strongly its points claim it, averaged over every leg
// nearby so the ground between two legs has no step.
function legHeight(points, x, z) {
  let sum = 0
  let y = 0
  let on = 0
  for (const p of points) {
    const w = 1 / ((p.x - x) ** 2 + (p.z - z) ** 2 + 8) ** 3
    sum += w
    y += p.y * w
    on += p.on * w
  }
  return { y: y / sum, on: on / sum }
}

// How strongly the ground follows the ocean drive (0 to 1). Null away from the stretch.
function coastGrade(x, z, q) {
  if (x < COAST_BOX.x0 || x > COAST_BOX.x1 || z < COAST_BOX.z0 || z > COAST_BOX.z1) return null
  const natural = smoothstep((islandMask(x, z) - 0.25) / 0.5)
  const bank = lerp(COAST_BANK.sea, COAST_BANK.land, natural)
  const shoulder = lerp(COAST_SHOULDER.sea, COAST_SHOULDER.land, natural)
  const near = 1 - softBank((q.dist - shoulder) / bank)
  if (near <= 0) return null
  const leg = legHeight(coastRoad, x, z)
  return { y: leg.y, w: near * leg.on }
}

// 1 beside the ocean drive, 0 where the rest of the island's shore rules apply.
function coastShore(q) {
  return band(q.t, COAST.from, COAST.to, 0.008) * (1 - smoothstep((q.dist - 30) / 14))
}

// The beach loop's grade, the same way: down from the bridge to the sand, level round the bay,
// and a long climb that carries on past the join so the straight has no crest to hop over.
const BAY_ROAD = 3.2
const BAY_DOWN = 0.34
const BAY_UP = 0.5
// The grade starts where the bridge's own flat ends, this far past its center, and tops out this
// far before the line.
const BAY_HEAD = 25
const BAY_TOP = 40
// Where the ground leaves the road's height, meters from the centerline. The park takes all of
// the inside.
const BAY_SHOULDER = { out: 8, park: 26 }
const BAY_BANK = 16
// The sand slopes from the shoulder to the water, and nothing natural stands above it.
const BAY_BEACH = { slope: 0.14, full: 74, fade: 14 }
const BAY_BOX = { x0: -215, x1: 0, z0: -190, z1: -20 }
const bayStart = pointAtT(BAY.from)
const bayEnd = pointAtT(BAY.to)
const bayTop = pointAtS(LENGTH - BAY_TOP)
const bayDeck = pointAtT(BRIDGE_T)
const bayHead = pointAtS(bayDeck.s + BAY_HEAD)

// 0 at the bridge, 1 where the loop meets the straight.
function bayAlong(q) {
  return (q.s - bayStart.s) / (bayEnd.s - bayStart.s)
}

const bayRoad = line
  .filter((p, i) => i % 2 === 0 && p.x < BAY_BOX.x1 && p.z < BAY_BOX.z1 && p.s > LENGTH / 2)
  .map((p) => {
    const u = (p.s - bayHead.s) / (bayTop.s - bayHead.s)
    const natural = landform(p.x, p.z)
    if (u <= 0 || u >= 1) return { x: p.x, z: p.z, y: natural, on: 0 }
    const y =
      u < BAY_UP
        ? lerp(landform(bayDeck.x, bayDeck.z), BAY_ROAD, steadyRamp(u / BAY_DOWN))
        : lerp(BAY_ROAD, landform(bayTop.x, bayTop.z), steadyRamp((u - BAY_UP) / (1 - BAY_UP)))
    return { x: p.x, z: p.z, y, on: smoothstep(u / 0.03) * smoothstep((1 - u) / 0.12) }
  })

// Road height, how strongly the ground follows it, and how far the beach is opened up (0 to 1).
function bayGrade(x, z, q) {
  if (q.s < bayHead.s || q.s > bayTop.s || x < BAY_BOX.x0 || x > BAY_BOX.x1 || z < BAY_BOX.z0 || z > BAY_BOX.z1) return null
  const u = bayAlong(q)
  const inside = q.lateral < 0 ? band(u, 0.12, 1, 0.1) : 0
  const near = 1 - softBank((q.dist - lerp(BAY_SHOULDER.out, BAY_SHOULDER.park, inside)) / BAY_BANK)
  const open =
    q.lateral > 0 ? band(u, 0.16, 0.74, 0.12) * (1 - smoothstep((q.dist - BAY_BEACH.full) / BAY_BEACH.fade)) : 0
  if (near <= 0 && open <= 0) return null
  const leg = legHeight(bayRoad, x, z)
  return { y: leg.y, w: near * leg.on, open: open * leg.on }
}

// 1 in the park inside the beach loop, where the ground is soil for the lawn instead of sand.
function parkSoil(q) {
  if (q.lateral >= 0 || !inBay(q.t)) return 0
  return band(bayAlong(q), 0.1, 0.98, 0.08) * smoothstep((q.dist - 6.2) / 2) * (1 - smoothstep((q.dist - 30) / 8))
}

// The same on the sea side, from the bridge to where the beach narrows: soil for a lawn (flora.js
// SEA_LAWNS) down to a strip of sand along the water. h is the ground height.
function seaSoil(q, h) {
  if (q.lateral <= 0 || !inBay(q.t)) return 0
  const along = band(bayAlong(q), 0.01, 0.32, 0.06)
  return along * smoothstep((q.dist - 6.5) / 2) * (1 - smoothstep((q.dist - 36) / 8)) * smoothstep((h - WATER_LEVEL - 0.6) / 1.1)
}

// On the loop, in the park or on its beach: dressed by hand in flora.js, so the scatter skips it.
export function onBay(x, z) {
  const q = closest(x, z)
  return inBay(q.t) && q.dist < (q.lateral > 0 ? 44 : 34)
}

export { bayStart as BAY_START, bayEnd as BAY_END }

// Lap position for a scatter draw r (0 to 1). The gorge and the beach loop get no more draws than
// the stretches they replaced, so adding them left the scatter on the rest of the island where it was.
export const SCATTER_LENGTH = BEFORE_BAY.length
export function scatterS(r) {
  const s = r * SCATTER_LENGTH
  const { gorge, bay } = BEFORE_BAY
  const all = LENGTH - SCATTER_LENGTH
  if (s < gorge.from) return s
  if (s < gorge.to) return lerp(gorge.from, gorge.to + gorge.added, (s - gorge.from) / (gorge.to - gorge.from))
  if (s < bay.from) return s + gorge.added
  if (s > bay.to) return s + all
  return lerp(bay.from + gorge.added, bay.to + all, (s - bay.from) / (bay.to - bay.from))
}

const GRID_S = 36
const startPt = pointAtT(0)
const START_H = landform(startPt.x, startPt.z)
const bridgePt = pointAtT(BRIDGE_T)
const BRIDGE_H = landform(bridgePt.x, bridgePt.z)
const gorgeMid = arcPoints(GORGE.cx, GORGE.cz, GORGE.r, GORGE.mid, GORGE.mid, 1)[0]
const gorgePt = pointAtS(closest(gorgeMid.x, gorgeMid.z).s)
// A little over the land, so the jump comes down level and the climb on the far side is shorter.
const GORGE_H = landform(gorgePt.x, gorgePt.z) + 1
// The road eases from a deck to the land over BRIDGE_EASE m, longer either side of the tall one:
// level from the jump's landing, or trucks hop again off the lip of the deck, and up the hill past it.
const BRIDGE_EASE = 10
const GORGE_EASE = [26, 32]
// Stone bridges from scripts/bridge_blender.py: decks run ±BRIDGE_END along the road, parapets
// stand inside BRIDGE_HALF, and the paving sits DECK_LIFT above the flattened road, at h. Both
// models bend right; mirrored, one follows a bend to the left. hidden is how far in from the deck's
// end the ground may run under it without showing in the last arch.
const BRIDGES = [
  { name: 'StoneBridge', url: '/models/stone_bridge.glb', pt: bridgePt, h: BRIDGE_H, mirror: true, hidden: 5.5 },
  { name: 'TallBridge', url: '/models/tall_bridge.glb', pt: gorgePt, h: GORGE_H, mirror: false, hidden: 2.7 },
]
const BRIDGE_END = 22.5
const WING_END = 28
const WING_X = 10.5
const BRIDGE_INNER = 5.9
const BRIDGE_HALF = 6.4
const DECK_LIFT = 0.04
// The ground laps over each deck end like blown sand, so there is no step or slot where they meet.
// It crosses the deck about LAP_IN m from the end, stands LAP_RISE above it at the end, and fills
// the mouth out to LAP_SIDE past the wing walls, so the 2 m grid can't sag at the foot of a post.
// Further in it runs under the deck, inside the solid abutment (BRIDGES.hidden), to keep the
// crossing shallow.
const LAP_IN = 2.5
const LAP_RISE = 0.05
const LAP_SIDE = 2
// The deck sand that has to hide the crossing, and where tires on the deck start to count as paved.
const DECK_SAND = 4
const RIVER_BED = -2.8
// Asphalt from halfway round the beach loop through the finish: PAVE_BEFORE m before the line to
// PAVE_AFTER past it. The loop's first half, off the bridge, is dirt. Road008A's
// edge lines sit at ±PAVE_HALF, the same width as the bridge deck.
const PAVE_BEFORE = LENGTH - lerp(bayStart.s, bayEnd.s, 0.5)
const PAVE_AFTER = 110
const PAVE_HALF = BRIDGE_INNER
// The waterfront of the ocean drive, from the foot of the hill to the turn up the bluff.
const coastPave = [0.27, 0.62].map((u) => lerp(coastStart.s, coastEnd.s, u))
// Matches the deck's ROAD_GAIN (1.2 on sRGB values) in bridge_blender.py.
const ASPHALT_GAIN = 1.5
const ASPHALT_AVG = [0.0667, 0.0628, 0.0536]
// Clearcoat in the sun's reflection. look.js sun (elevation 38, azimuth 66) until the live light copies in.
// Shine is a bit above the old 0.15 because asphaltGloss sits near 0.7 on typical tar,
// so that tar still lands on the tuned coat. The paint goes brighter and the stones fall off.
const ASPHALT_SHINE = 0.2
const ASPHALT_SHEEN = 0.22
// Road008A's normal is only a few degrees. Without a lift the sun coat is one smooth disk.
const ASPHALT_NORMAL = 2.4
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

// Road008A roughness barely leaves 0.65–0.82, except the paint near 0.4, so a constant
// coat reads as one flat shine. These follow that map: paint glints, stones stay dull.
function asphaltWear(rough) {
  return smoothstepNode(0.42, 0.86, rough)
}

function asphaltRoughness(rough) {
  return mix(float(0.48), float(0.9), asphaltWear(rough))
}

function asphaltGloss(rough) {
  return mix(float(1.55), float(0.3), asphaltWear(rough))
}

function amplifyNormal(n, scale) {
  const xy = n.xy.mul(2).sub(1).mul(scale)
  const z = sqrt(max(float(1).sub(dot(xy, xy)), 0))
  return vec3(xy, z).mul(0.5).add(0.5)
}

// The bridge nearest along the lap.
function bridgeOf(q) {
  return Math.abs(q.s - gorgePt.s) < Math.abs(q.s - bridgePt.s) ? BRIDGES[1] : BRIDGES[0]
}

// Meters along the lap from the middle of the nearest bridge.
function bridgeAlong(q) {
  const d = Math.abs(q.s - bridgeOf(q).pt.s)
  return d > LENGTH / 2 ? LENGTH - d : d
}

// Within `pad` meters of either bridge, wing walls included, at s meters into the lap.
export function nearBridge(s, pad = 0) {
  return bridgeAlong({ s: ((s % LENGTH) + LENGTH) % LENGTH }) < WING_END + pad
}

// Ground at the ends of the bridge, lifted to meet the deck. See LAP_IN.
function bridgeMouth(h, q, along) {
  const bridge = bridgeOf(q)
  if (along < BRIDGE_END - bridge.hidden || along > WING_END + 5) return h
  const side = Math.abs(q.lateral)
  const past = along - BRIDGE_END
  const deckTop = bridge.h + DECK_LIFT
  if (past < -LAP_IN) {
    // Only inside the abutment, where nothing shows.
    if (side > BRIDGE_HALF - 0.3) return h
    return lerp(deckTop - 0.1, deckTop, (past + bridge.hidden) / (bridge.hidden - LAP_IN))
  }
  const top = deckTop + LAP_RISE * Math.min(1, (past + LAP_IN) / LAP_IN)
  const wing = BRIDGE_INNER + 0.25 + (WING_X - BRIDGE_INNER - 0.25) * clamp(past / (WING_END - BRIDGE_END), 0, 1)
  const w = (1 - smoothstep((side - wing - LAP_SIDE) / 4)) * (1 - smoothstep((along - WING_END) / 5))
  return lerp(h, Math.max(h, top), w)
}

// Signed meters from the finish line, continuous across it.
function fromFinish(q) {
  return q.s > LENGTH / 2 ? q.s - LENGTH : q.s
}

// Pit paddock on the open side of the finish (negative lateral: driver's left,
// the desert opposite the villas, screen-right of the finish aerial).
// Two slip lanes leave the shoulder outside the grandstand and widen into the lot.
// They stay off the racing line: narrow where they meet the road, broad at the tents.
const PAD_LOT = { fwd0: -19, fwd1: 19, lat0: -34, lat1: -20 }
const PAD_ENTRY = {
  p0: { f: -56, l: -7.6 },
  p1: { f: -42, l: -7.6 },
  p2: { f: -30, l: -16 },
  p3: { f: -19, l: -22 },
  r0: 2.6,
  r1: 5.2,
}
const PAD_EXIT = {
  p0: { f: 19, l: -22 },
  p1: { f: 30, l: -16 },
  p2: { f: 42, l: -7.6 },
  p3: { f: 56, l: -7.6 },
  r0: 5.2,
  r1: 2.6,
}
const PADDOCK_BLEND = 8

function finishFrame(x, z) {
  const dx = x - startPt.x
  const dz = z - startPt.z
  return {
    fwd: dx * startPt.fx + dz * startPt.fz,
    lat: dx * startPt.fz - dz * startPt.fx,
  }
}

// Meters inside the lot or either connector. Negative outside the paint.
function paddockInside(x, z) {
  const { fwd, lat } = finishFrame(x, z)
  if (lat > 12 || lat < -78 || fwd < -78 || fwd > 78) return -1e6
  const dx = Math.max(PAD_LOT.fwd0 - fwd, fwd - PAD_LOT.fwd1, 0)
  const dy = Math.max(PAD_LOT.lat0 - lat, lat - PAD_LOT.lat1, 0)
  const ox = Math.max(fwd - PAD_LOT.fwd1, PAD_LOT.fwd0 - fwd)
  const oy = Math.max(lat - PAD_LOT.lat1, PAD_LOT.lat0 - lat)
  const rect = -(Math.hypot(dx, dy) + Math.min(Math.max(ox, oy), 0))
  return Math.max(rect, curveInside(fwd, lat, PAD_ENTRY), curveInside(fwd, lat, PAD_EXIT))
}

// Cubic slip lane. The ends run with the road; the radius grows from the road (r0) to the lot (r1).
const spurPoints = new Map()

// The curve's sample points, worked out once per spur.
function spurCurve(spur, n) {
  let pts = spurPoints.get(spur)
  if (pts) return pts
  pts = new Float64Array(n * 2)
  for (let i = 1; i <= n; i++) {
    const t = i / n
    const u = 1 - t
    pts[(i - 1) * 2] =
      u * u * u * spur.p0.f + 3 * u * u * t * spur.p1.f + 3 * u * t * t * spur.p2.f + t * t * t * spur.p3.f
    pts[(i - 1) * 2 + 1] =
      u * u * u * spur.p0.l + 3 * u * u * t * spur.p1.l + 3 * u * t * t * spur.p2.l + t * t * t * spur.p3.l
  }
  spurPoints.set(spur, pts)
  return pts
}

function curveInside(fwd, lat, spur) {
  const n = 18
  const pts = spurCurve(spur, n)
  let best = -1e6
  let ax = spur.p0.f
  let ay = spur.p0.l
  for (let i = 1; i <= n; i++) {
    const bx = pts[(i - 1) * 2]
    const by = pts[(i - 1) * 2 + 1]
    const abF = bx - ax
    const abL = by - ay
    const len2 = abF * abF + abL * abL || 1
    let s = ((fwd - ax) * abF + (lat - ay) * abL) / len2
    s = s < 0 ? 0 : s > 1 ? 1 : s
    const d = Math.hypot(fwd - (ax + abF * s), lat - (ay + abL * s))
    const r = spur.r0 + (spur.r1 - spur.r0) * ((i - 1 + s) / n)
    const inside = r - d
    if (inside > best) best = inside
    ax = bx
    ay = by
  }
  return best
}

export function nearPaddock(x, z, pad = 0) {
  return paddockInside(x, z) > -pad
}

// Finish-frame point. yaw matches the arch; local +X of that yaw faces the road.
export function framePoint(fwd, lat) {
  return {
    x: startPt.x + startPt.fx * fwd + startPt.fz * lat,
    z: startPt.z + startPt.fz * fwd - startPt.fx * lat,
    yaw: startPt.yaw,
  }
}

function paddockGrade(x, z, h, q) {
  const inside = paddockInside(x, z)
  if (inside < -PADDOCK_BLEND) return h
  const cover = smoothstep(inside >= 0 ? 1 : 1 + inside / PADDOCK_BLEND)
  // The racing line keeps its own grade. The slip lane only settles once it has left the lane.
  const offLane = smoothstep((q.dist - (PAVE_HALF + 0.4)) / 8)
  const flat = cover * offLane
  // The road climbs away from the finish. The slip was pinned to the finish
  // height, which cut a step. Lift the vertices beside that climb a little.
  const along = Math.abs(fromFinish(q))
  const mouth = smoothstep((along - 18) / 24)
  const nearLane = 1 - smoothstep((q.dist - 6.4) / 8)
  const rise = Math.max(0, h - START_H)
  const target = START_H + rise * mouth * (0.9 + 0.08 * nearLane)
  return lerp(h, target, flat)
}

// Meters inside the paved stretch from its nearer end, and from its edge line.
function paveInside(q) {
  const s = fromFinish(q)
  const finish = Math.min(s + PAVE_BEFORE, PAVE_AFTER - s)
  const coast = Math.min(q.s - coastPave[0], coastPave[1] - q.s)
  return [Math.max(finish, coast), PAVE_HALF - q.dist]
}

// River crossing under the bridge: u along the road through its middle, v to the left of the
// bridge, bending with it so the banks meet the abutments. Below the deck the banks climb steeply into the abutments; away from it they ease into
// the country. It fans out to the left into the sea and narrows inland on the right.
function riverFloor(x, z) {
  const dx = x - bridgePt.x
  const dz = z - bridgePt.z
  const u = dx * bridgePt.fx + dz * bridgePt.fz
  const out = Math.abs(u)
  const bend = Math.min(out, WING_END + 4) ** 2 / (2 * CROSSING.r)
  // The wing walls flare, so past the parapets the ground has to carry on out to them.
  const flare = 5.5 * smoothstep((out - BRIDGE_END + 3) / 7)
  const v = dx * bridgePt.fz - dz * bridgePt.fx - bend - flare
  // Ease off before the footprint edge. A hard stop left single grid vertices
  // standing in the sea, a few meters above the bed.
  const sea = 1 - smoothstep((v - 58) / 24)
  const inlandFade = 1 - smoothstep((-v - 48) / 22)
  const side = 1 - smoothstep((Math.abs(u) - 52) / 24)
  const w = sea * inlandFade * side
  if (w <= 0) return null
  const inland = smoothstep((-v - 10) / 25)
  const meander = Math.sin((v + 10) * 0.07) * 5 * inland
  const half = 12.5 + 8 * smoothstep((v - 6.4) / 4) + Math.max(0, v - 7) * 0.6 - 3 * inland
  const d = Math.abs(u - meander) - half
  // Left of the bridge the ground falls away at its outer wall so the whole span shows;
  // on the right the bank stays up beside the abutments to catch cars that miss the deck.
  const slope = lerp(0.45, 3, 1 - (v > 0 ? smoothstep((v - 5.8) / 1.2) : smoothstep((-v - 7) / 5)))
  const bed = RIVER_BED + Math.sin(x * 0.09 + z * 0.05) * 0.4
  const floor = d < 4.2 ? lerp(bed, 2.2, smoothstep(d / 4.2)) : 2.2 + (d - 4.2) * slope
  return { y: floor + Math.max(0, -v - 55) * 0.6, w }
}

// The river through the gorge, from the lake under the tall bridge to the sea: u along the road
// through the middle of the bridge, v to its left, toward the sea, bending with the road so the
// banks meet the abutments. Returns the floor, how strongly it cuts, and meters past the bed.
const GORGE_BED = { half: 11.5, away: 9 }
const GORGE_SLOPE = { deck: 1.6, away: 0.95 }
// Where bank meets plain the rim is rounded over this many meters of height.
const GORGE_RIM = 2.4

function gorgeFloor(x, z) {
  const dx = x - gorgePt.x
  const dz = z - gorgePt.z
  const along = dx * gorgePt.fx + dz * gorgePt.fz
  if (Math.abs(along) > 75) return null
  const v = dx * gorgePt.fz - dz * gorgePt.fx + Math.min(Math.abs(along), WING_END + 4) ** 2 / (2 * GORGE.r)
  if (v < -50 || v > 98) return null
  const out = smoothstep((Math.abs(v) - 8) / 14)
  // Straightens toward due south below the bridge, with a slight wander.
  const u = along + 0.2 * Math.max(0, v - 8) - Math.sin(v * 0.085) * 2.6 * out
  // It opens out into the lake and the sea, where the west bank swings away the most.
  const half = lerp(GORGE_BED.half, GORGE_BED.away, out) + Math.max(0, -v - 14) * 0.55 + Math.max(0, v - 40) * (u > 0 ? 0.7 : 0.25)
  const d = Math.abs(u) - half
  const slope = lerp(GORGE_SLOPE.deck, GORGE_SLOPE.away, smoothstep((Math.abs(v) - 9) / 10))
  const bed = RIVER_BED + Math.sin(x * 0.09 + z * 0.05) * 0.4
  const rough = Math.sin(x * 0.31 + z * 0.17) * 0.5 + Math.sin(z * 0.43 - x * 0.21) * 0.35
  const y = d < 4.2 ? lerp(bed, 2.2, smoothstep(d / 4.2)) : 2.2 + (d - 4.2) * slope + rough * out * smoothstep((d - 4.2) / 4)
  const w = (1 - smoothstep((v - 78) / 20)) * (1 - smoothstep((-v - 34) / 16)) * (1 - smoothstep((Math.abs(u) - 50) / 20))
  return w > 0 ? { y, w, d } : null
}

function gorgeCut(x, z, h, q, fromBridge) {
  const gorge = gorgeFloor(x, z)
  if (!gorge) return h
  // Smooth minimum, so the rim is worn round instead of a knife edge.
  const k = Math.max(GORGE_RIM - Math.abs(h - gorge.y), 0) / GORGE_RIM
  const cut = Math.min(h, gorge.y) - k * k * GORGE_RIM * 0.25
  // Roads that only pass by keep their ground.
  const onSpan = bridgeOf(q) === BRIDGES[1] ? 1 - smoothstep((fromBridge - 26) / 8) : 0
  return lerp(h, cut, gorge.w * Math.max(onSpan, smoothstep((q.dist - 9) / 9)))
}

function heightFrom(x, z, q) {
  let h = landform(x, z)
  const coast = coastGrade(x, z, q)
  const bay = coast ? null : bayGrade(x, z, q)
  const graded = coast ?? bay
  const coastW = graded ? graded.w : 0
  if (graded) h = lerp(h, graded.y, coastW)
  const fromStart = Math.min(q.s, LENGTH - q.s)
  const grid = (1 - smoothstep(fromStart / GRID_S)) * (1 - smoothstep(q.dist / 22))
  h += (START_H - h) * grid

  const fromBridge = bridgeAlong(q)
  const deckFade = fromBridge <= BRIDGE_END ? 0 : smoothstep((fromBridge - BRIDGE_END) / BRIDGE_EASE)
  const ease = bridgeOf(q) === BRIDGES[1] ? GORGE_EASE[q.s > gorgePt.s ? 1 : 0] : BRIDGE_EASE
  const held = 1 - smoothstep((fromBridge - BRIDGE_END) / ease)
  const deck = held * (1 - smoothstep(Math.max(0, q.dist - ROAD_HALF) / 8))
  h += (bridgeOf(q).h - h) * deck

  const pit = smoothstep(fromStart / 30)
  const onRoad = 1 - smoothstep(Math.max(0, q.dist - ROAD_HALF) / (SHOULDER - ROAD_HALF))
  const mask = onRoad * pit
  const jumpWindow = band(q.t, jumpPeak.t - 0.04, jumpPeak.t + 0.04, 0.012)
  let jump = 0
  const ds = q.s - jumpPeak.s
  if (ds >= -16 && ds <= 0) jump = smoothstep((ds + 16) / 16)
  else if (ds > 0 && ds <= JUMP_LAND) jump = 1 - smoothstep(ds / JUMP_LAND)
  jump *= jumpWindow * 2.25

  const rollers =
    Math.sin(q.s * 0.29) * 0.9 * band(q.t, 0.118, 0.158, 0.01) +
    Math.sin((q.s - ROLLER_S) * 0.25 + ROLLER_PHASE) * 0.85 * band(q.t, 0.632, 0.665, 0.012)
  const camber = q.lateral * 0.12 * band(q.t, 0.612, 0.72, 0.02)
  h += (rollers + jump + camber) * mask

  const trough = -RUT_DEPTH * (1 - smoothstep(q.dist / ROAD_HALF))
  const lip = LIP_HEIGHT * (1 - smoothstep(Math.abs(q.dist - ROAD_HALF - LIP_WIDTH * 0.4) / LIP_WIDTH))
  // Asphalt is laid flat, so the ruts ease out with the sand→asphalt blend.
  const paved = smoothstep(paveInside(q)[0] / 14)
  // Onto the tall bridge they ease out with the land, so the road is level from the jump to the deck.
  h += (trough * (1 - paved) * (1 - held) + lip) * deckFade

  const { w: sectionW, sec } = sectionAt(q.t)
  // Walls and ridges ease back to the plain berm where a chicane leg is about as
  // close as this road, so the ground meets the chicane's plain bank without a step.
  const steep = sectionW * (sectionW > 0 && !inChicane(q.t) && !inCoast(q.t) ? chicaneContest(x, z, q.dist) : 1)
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
  h += (scrub - drop) * below * (1 - coastW) + wall

  const canyon = hump(q.t, 0.78, 0.04) * smoothstep((q.lateral - ROAD_HALF) / 18)
  h += (-12 - h) * canyon

  // Roll the far desert into natural country, then drop the island rim into the sea.
  const away = smoothstep((q.dist - 12) / 28)
  h += country(x, z) * away * (1 - coastW)
  // Other stretches of road keep their ground even if the river's footprint reaches them.
  const river = riverFloor(x, z)
  if (river && inBay(q.t)) {
    // The beach loop sets off down the river's old bank, so the cut lets go of it gradually.
    const cut = Math.max(1 - smoothstep((fromBridge - 30) / 14), smoothstep((q.dist - 12) / 14))
    h = lerp(h, Math.min(h, river.y), river.w * cut * (1 - coastW))
  } else if (river && (fromBridge < 34 || q.dist > 20)) h = lerp(h, Math.min(h, river.y), river.w)
  h = gorgeCut(x, z, h, q, fromBridge)
  h = bridgeMouth(h, q, fromBridge)
  h = paddockGrade(x, z, h, q)
  if (!skipLake) h = centerLake(x, z, h, q)
  const seabed = -7.5 + Math.sin(x * 0.038 + 0.5) * 1.5 + Math.cos(z * 0.044) * 1.2
  h = lerp(seabed, h, Math.max(islandMask(x, z), coastW))
  if (bay?.open) {
    const sand = bay.y - Math.max(0, q.dist - BAY_SHOULDER.out) * BAY_BEACH.slope
    h = lerp(h, Math.min(h, sand), bay.open)
  }
  // After the coast falloff, so the sea side of the terrace stays as level as the rest.
  h = villaTerrace(x, z, h, q)
  h = villaBeach(x, z, h)
  return laneGrade(x, z, h, q)
}

// Inland lake east of the bridge. Radii are the old waterline, meters from
// LAKE_AT, every 15° from east. Twice that radius is the new shore. The
// south-west wedge is the outlet under the bridge, so it stays put. Where the
// shoulder is far enough, a low apron runs out from the rim so the waterline
// can hold a beach. Tight shores still climb back before the road, but the
// toe of that bank is softer than the old sand-angle wall.
const LAKE_AT = { x: -90, z: 5 }
const LAKE_SCALE = 2
const LAKE_BED = -3.8
const LAKE_RIM = 0.32
const LAKE_BEACH_SLOPE = 0.11
const LAKE_BEACH_MAX = 28
const LAKE_HILL_SOFT = 0.3
const LAKE_HILL_STEEP = 0.62
const LAKE_SHORE = [
  38, 40, 46, 40, 32, 30, 32, 32, 30, 26, 20, 16, 28, 0, 0, 0, 20, 18, 20, 22, 24, 28, 32, 36,
]

function lakeShore(dx, dz) {
  let ang = Math.atan2(dz, dx)
  if (ang < 0) ang += Math.PI * 2
  const u = (ang / (Math.PI * 2)) * LAKE_SHORE.length
  const i = Math.floor(u) % LAKE_SHORE.length
  const f = u - Math.floor(u)
  const a = LAKE_SHORE[i]
  const b = LAKE_SHORE[(i + 1) % LAKE_SHORE.length]
  return lerp(a, b, f) * LAKE_SCALE
}

// Meters from the shore radius out to where the shoulder must stay up.
// Measured once per shore sample; the bank uses it so a beach is only laid
// where the climb back still fits before the road.
let lakeGap = null

function lakeBankGap(dx, dz) {
  if (!lakeGap) {
    lakeGap = LAKE_SHORE.map((radius, i) => {
      const shore = radius * LAKE_SCALE
      if (shore < 8) return 0
      const ang = ((i + 0.5) / LAKE_SHORE.length) * Math.PI * 2
      const c = Math.cos(ang)
      const s = Math.sin(ang)
      for (let r = 2; r <= 150; r += 2) {
        const q = closest(LAKE_AT.x + c * (shore + r), LAKE_AT.z + s * (shore + r))
        // The chicane runs well up the bank on the mesa; the shore keeps the beach it had.
        if (q.dist <= 24 && !inChicane(q.t)) return r
      }
      return 150
    })
  }
  let ang = Math.atan2(dz, dx)
  if (ang < 0) ang += Math.PI * 2
  const u = (ang / (Math.PI * 2)) * lakeGap.length
  const i = Math.floor(u) % lakeGap.length
  const f = u - Math.floor(u)
  return lerp(lakeGap[i], lakeGap[(i + 1) % lakeGap.length], f)
}

// Set while sampling the pre-lake height under the center rocks, so that
// sample does not recurse back into the bowl.
let skipLake = false
let rockShelf = null

function lakeBowl(x, z, h, q) {
  const dx = x - LAKE_AT.x
  const dz = z - LAKE_AT.z
  const dist = Math.hypot(dx, dz)
  const shore = lakeShore(dx, dz)
  if (shore < 8) return h
  const rise = Math.max(0, h - LAKE_RIM)
  const gap = lakeBankGap(dx, dz)
  // Where the shoulder is close, the old rim was the wall. Pull that rim in
  // so the same climb has a beach in front of it instead of starting at the road.
  const inset = gap >= 44 ? 0 : Math.min(16, Math.max(0, 40 - gap))
  const rim = Math.max(shore * 0.72, shore - inset)
  const open = gap + (shore - rim)
  const beachRun = Math.min(LAKE_BEACH_MAX, Math.max(10, open * 0.4))
  const beachRise = Math.min(rise, beachRun * LAKE_BEACH_SLOPE)
  const beachLen = beachRise > 0 ? beachRise / LAKE_BEACH_SLOPE : 0
  const hill = rise - beachRise
  const room = Math.max(open - beachLen, 8)
  const slope = clamp(hill / room, LAKE_HILL_SOFT, LAKE_HILL_STEEP)
  const hillRun = hill > 0.05 ? hill / slope : 0
  const bankEnd = rim + beachLen + hillRun
  if (dist >= bankEnd && dist > rim) return h

  let target
  if (dist <= rim) {
    const t = dist / rim
    const u = t * t * (3 - 2 * t)
    target = lerp(LAKE_BED, LAKE_RIM, u * u * u)
  } else {
    const out = dist - rim
    if (out <= beachLen || hillRun <= 0) target = LAKE_RIM + Math.min(rise, out * LAKE_BEACH_SLOPE)
    else target = lerp(LAKE_RIM + beachRise, h, softBank((out - beachLen) / hillRun))
  }
  const lowered = Math.min(h, target)
  // Full depth once the point is clear of the shoulder. The asphalt stays up.
  // The chicane's run south sits high on the mesa, so its bank to the lake eases over a longer run.
  const roadKeep = smoothstep((q.dist - 13) / (inChicane(q.t) ? 18 : 10))
  if (roadKeep <= 0) return h
  return lerp(h, lowered, roadKeep)
}

// The center rocks sit on the new bank. A flat shelf keeps the stack from
// straddling the slope; the hillside picks up again a few meters out.
function centerLake(x, z, h, q) {
  const carved = lakeBowl(x, z, h, q)
  const od = Math.hypot(x, z)
  let y = carved
  if (od < 11) {
    if (rockShelf == null) {
      const q0 = closest(0, 0)
      skipLake = true
      const h0 = heightFrom(0, 0, q0)
      skipLake = false
      rockShelf = lakeBowl(0, 0, h0, q0)
    }
    const pad = smoothstep((od - 3.2) / 6)
    y = lerp(rockShelf, carved, pad)
  }
  // The bowl's bank reaches the finish apron and was cutting the graded pit
  // back into a slope, so the tents sat above the mesh. Hold the pad and its
  // blend, then let the hillside fall toward the lake over the next run.
  const pit = paddockInside(x, z)
  const hold = PADDOCK_BLEND + 24
  if (pit > -hold) {
    const keep = pit >= -PADDOCK_BLEND ? 1 : 1 - smoothstep((-pit - PADDOCK_BLEND) / 24)
    y = lerp(y, h, keep)
  }
  return y
}

// One level terrace under the whole neighbourhood (neighbourhood.js). Each side eases
// back to the land over its own run: the east end is cut into the hill, so it gets the
// longest. The road and its shoulder keep their own ground.
const TERRACE_RUN = { west: 22, east: 28, sea: 15, road: 17 }

function villaTerrace(x, z, h, q) {
  const dx = x < TERRACE.x0 ? (TERRACE.x0 - x) / TERRACE_RUN.west : Math.max(x - TERRACE.x1, 0) / TERRACE_RUN.east
  const dz = z < TERRACE.z0 ? (TERRACE.z0 - z) / TERRACE_RUN.sea : Math.max(z - TERRACE.z1, 0) / TERRACE_RUN.road
  const d = Math.hypot(dx, dz)
  if (d >= 1) return h
  return lerp(h, TERRACE.y, smoothstep(1 - d) * smoothstep((q.dist - OFF_LIMITS) / 8))
}

// A gentle sand beach below the villas, instead of the bare bank into deep water. It eases
// back to the natural shore past each end, and to the sea floor beyond the boardwalk.
const BEACH_ENDS = 22
const BEACH_SEAWARD = 15

function beachProfile(z) {
  const p = BEACH_PROFILE
  if (z >= p[0][0]) return p[0][1]
  for (let i = 1; i < p.length; i++) {
    if (z >= p[i][0]) return lerp(p[i][1], p[i - 1][1], (z - p[i][0]) / (p[i - 1][0] - p[i][0]))
  }
  return p[p.length - 1][1]
}

function villaBeach(x, z, h) {
  if (z >= TERRACE.z0 || z <= BEACHFRONT.walkZ - BEACH_SEAWARD) return h
  const ends = Math.max(BEACHFRONT.x0 - x, x - BEACHFRONT.x1, 0) / BEACH_ENDS
  if (ends >= 1) return h
  // The waterline wanders a little. The wander is nil at the spurs, so they stay flush.
  const loose = smoothstep((BEACHFRONT.spurZ - z) / 8)
  const at = z + (Math.sin(x * 0.09) + Math.sin(x * 0.21 + 1) * 0.5) * loose
  // Averaged over a few metres, so the bank has no hard crease top or bottom.
  const sand = (beachProfile(at - 1.5) + beachProfile(at) + beachProfile(Math.min(at + 1.5, TERRACE.z0))) / 3
  const out = smoothstep((z - (BEACHFRONT.walkZ - BEACH_SEAWARD)) / BEACH_SEAWARD)
  return lerp(h, sand, smoothstep(1 - ends) * out)
}

// Thin sand lane from the asphalt edge down to the street gate nearest the finish.
// That slope is already a steady descent, so the lane stays on the surface.
// The flat is one ground vertex wide; the banks ease back into the hillside.
const LANE_HALF = 1.15
const LANE_BLEND = 4.2
const LANE_SAND = 1.15
let laneMemo = null
let laneLock = false

function laneSpan() {
  if (laneMemo) return laneMemo
  const finish = pointAtT(0)
  const z = STREET.z
  let gate = null
  for (const lot of LOTS) {
    const x = lot.x + lot.drive.x
    const away = Math.hypot(x - finish.x, z - finish.z)
    if (!gate || away < gate.away) gate = { x, z, q: closest(x, z), away }
  }
  const dx = gate.x - gate.q.x
  const dz = gate.z - gate.q.z
  const len = Math.hypot(dx, dz) || 1
  const startAt = PAVE_HALF + 2.2
  const start = { x: gate.q.x + (dx / len) * startAt, z: gate.q.z + (dz / len) * startAt }
  const end = { x: gate.x, z: gate.z }
  laneLock = true
  const h0 = heightFrom(start.x, start.z, closest(start.x, start.z))
  const h1 = heightFrom(end.x, end.z, closest(end.x, end.z))
  laneLock = false
  laneMemo = { start, end, h0, h1, len: Math.hypot(end.x - start.x, end.z - start.z) || 1 }
  return laneMemo
}

function laneQuery(x, z) {
  const { start, end, h0, h1, len } = laneSpan()
  const abx = end.x - start.x
  const abz = end.z - start.z
  const along = ((x - start.x) * abx + (z - start.z) * abz) / (len * len)
  const s = clamp(along, 0, 1)
  const px = start.x + abx * s
  const pz = start.z + abz * s
  return { along, d: Math.hypot(x - px, z - pz), h0, h1, len }
}

// Flora stays off the walking surface. `pad` grows the exclusion.
export function nearVillaLane(x, z, pad = 0) {
  if (laneLock) return false
  const { along, d, len } = laneQuery(x, z)
  if (along < -2 / len || along > 1 + 2 / len) return false
  return d < LANE_HALF + pad
}

function laneGrade(x, z, h, q) {
  if (laneLock || onTerrace(x, z) || q.dist < ROAD_HALF + 0.4) return h
  const { along, d, h0, h1 } = laneQuery(x, z)
  if (along < 0 || along > 1 || d >= LANE_HALF + LANE_BLEND) return h
  const u = along * along * (3 - 2 * along)
  const target = lerp(h0, h1, u)
  const inf = d <= LANE_HALF ? 1 : 1 - (d - LANE_HALF) / LANE_BLEND
  return lerp(h, target, smoothstep(inf))
}

// The terrace is sand. A short feather keeps the cut from ringing it.
function yardSand(x, z) {
  const dx = Math.max(TERRACE.x0 - x, x - TERRACE.x1, 0)
  const dz = Math.max(TERRACE.z0 - z, z - TERRACE.z1, 0)
  return 1 - smoothstep(Math.hypot(dx, dz) / 4)
}

function laneSand(x, z) {
  if (laneLock) return 0
  const { along, d, len } = laneQuery(x, z)
  if (along < -2.6 / len || along > 1.05) return 0
  const wobble = Math.sin(x * 0.41 + z * 0.27) * 0.35
  return 1 - smoothstep((d + wobble - LANE_HALF) / LANE_SAND)
}

// Drivable surface: the ground, or the bridge deck where it spans the river.
export function terrainHeight(x, z) {
  const q = closest(x, z)
  const h = heightFrom(x, z, q)
  if (bridgeAlong(q) < BRIDGE_END && Math.abs(q.lateral) < BRIDGE_HALF) return Math.max(h, bridgeOf(q).h + DECK_LIFT)
  return h
}

// Asphalt on the bridge deck and through the finish; tires there throw no dust. The deck's sandy
// ends don't count. The height check
// keeps the riverbed below the bridge out.
export function onPavement(x, y, z) {
  const q = closest(x, z)
  const [end, edge] = paveInside(q)
  if (end > 3 && edge > 1.5) return true
  return bridgeAlong(q) < BRIDGE_END - DECK_SAND && Math.abs(q.lateral) < BRIDGE_INNER && y > bridgeOf(q).h - 1
}

export function isOffLimits(x, y, z) {
  const q = closest(x, z)
  const inPad = paddockInside(x, z) >= -2
  if (!inPad && q.dist > reachAt(q)) return true
  if (!inPad && Math.hypot(x, z) < 52 && q.dist > 10) return true
  if (y < heightFrom(x, z, q) - 8) return true
  if (y < WATER_LEVEL - 0.5) return true
  return false
}

// Meters past the reset line; negative inside the drivable band.
export function pastReach(x, z) {
  const q = closest(x, z)
  return Math.min(q.dist - reachAt(q), -paddockInside(x, z))
}

// Meters from the centerline.
export function roadDistance(x, z) {
  return closest(x, z).dist
}

// Water fills the low basins and bridge canyon. Kept under the lowest road
// surface so shoreline shows without flooding the track. The ocean drive and the beach loop are
// left out: they are built to the sea, not the other way round. Lifted a metre and
// a half; docks, hulls, skis, swimmers and wakes read this and sit on it.
const WATER_CLEARANCE = 3.25
const SEA_LIFT = 1.5
function lowestRoad() {
  let low = Infinity
  for (const p of line) {
    if (inCoast(p.t) || inBay(p.t)) continue
    for (const side of [-ROAD_HALF, 0, ROAD_HALF]) {
      const x = p.x + p.fz * side
      const z = p.z - p.fx * side
      low = Math.min(low, terrainHeight(x, z))
    }
  }
  return low
}
export const WATER_LEVEL = lowestRoad() - WATER_CLEARANCE + SEA_LIFT

export const TRACK_LENGTH = LENGTH
export const TRACK_HALF = ROAD_HALF
export const JUMP_S = jumpPeak.s
export const BRIDGE_S = bridgePt.s
export const GORGE_S = gorgePt.s
export { BRIDGE_END, WING_END }
export { closest as nearestOnTrack, pointAtS, pointAtT }

// Debug starts partway round the lap, picked in the main menu. Nothing marks them on the map.
// Each needs about 20 m of fairly level road before it for the grid.
export const START_POINTS = [
  { name: 'Chicane', t: 0.378 },
  { name: 'Ocean drive', t: 0.4155 },
  { name: 'Waterfront', t: 0.461 },
  // Far enough back for the trucks to string out before the narrow deck.
  { name: 'Bridge', t: 0.7125 },
  { name: 'Beach loop', t: 0.825 },
].map((p) => ({ ...p, s: pointAtT(p.t).s }))

// Two columns behind the start line, or behind `lineS` metres into the lap. Slot 0 is pole.
export function gridPose(slot, lineS = LENGTH) {
  const row = Math.floor(slot / 2)
  const side = slot % 2 === 0 ? -1 : 1
  const p = pointAtS(lineS - 6 - row * 9 - (side > 0 ? 3 : 0))
  const x = p.x + p.fz * side * 2.9
  const z = p.z - p.fx * side * 2.9
  return { x, y: terrainHeight(x, z) + 0.05, z, yaw: p.yaw }
}

function mixColor(a, b, t) {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]
}

// Multiplies the blended ground textures: large-scale shading and regional tint.
export function groundTint(x, z, h) {
  let col = [1, 1, 1]
  if (h < -5) col = mixColor(col, [1.1, 0.82, 0.72], smoothstep((-5 - h) / 3))
  const shore = smoothstep((4.2 - h) / 3.5) * (1 - smoothstep((-1.5 - h) / 2.5))
  if (shore > 0) col = mixColor(col, [1.12, 0.95, 0.78], shore * 0.5)
  const od = Math.hypot(x, z)
  if (od < 62) col = mixColor(col, [0.82, 0.86, 0.9], smoothstep((62 - od) / 8))
  const shade = clamp(0.86 + h * 0.008, 0.72, 1.08)
  return [col[0] * shade, col[1] * shade, col[2] * shade]
}

// Distance to the nearest water, in meters. One chamfer pass over the terrain,
// so every shoreline — coast and river — can pick up sand without a search per vertex.
const SHORE_STEP = 4
let shoreField = null

function shoreDistance(x, z) {
  if (!shoreField) shoreField = buildShoreField()
  const { dist, cols, rows, x0, z0 } = shoreField
  const u = (x - x0) / SHORE_STEP
  const v = (z - z0) / SHORE_STEP
  if (u < 0 || v < 0 || u > cols - 1 || v > rows - 1) return 0
  const i = Math.floor(u)
  const j = Math.floor(v)
  const tx = u - i
  const ty = v - j
  const at = (ii, jj) => dist[Math.min(jj, rows - 1) * cols + Math.min(ii, cols - 1)]
  const cell =
    at(i, j) * (1 - tx) * (1 - ty) +
    at(i + 1, j) * tx * (1 - ty) +
    at(i, j + 1) * (1 - tx) * ty +
    at(i + 1, j + 1) * tx * ty
  return cell * SHORE_STEP
}

function buildShoreField() {
  const x0 = -272
  const z0 = -212
  const cols = 136
  const rows = 106
  const dist = new Float32Array(cols * rows)
  dist.fill(1e6)
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      if (terrainHeight(x0 + i * SHORE_STEP, z0 + j * SHORE_STEP) < WATER_LEVEL + 0.2) dist[j * cols + i] = 0
    }
  }
  const ortho = 1
  const diag = Math.SQRT2
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const n = j * cols + i
      let d = dist[n]
      if (i > 0) d = Math.min(d, dist[n - 1] + ortho)
      if (j > 0) d = Math.min(d, dist[n - cols] + ortho)
      if (i > 0 && j > 0) d = Math.min(d, dist[n - cols - 1] + diag)
      if (i + 1 < cols && j > 0) d = Math.min(d, dist[n - cols + 1] + diag)
      dist[n] = d
    }
  }
  for (let j = rows - 1; j >= 0; j--) {
    for (let i = cols - 1; i >= 0; i--) {
      const n = j * cols + i
      let d = dist[n]
      if (i + 1 < cols) d = Math.min(d, dist[n + 1] + ortho)
      if (j + 1 < rows) d = Math.min(d, dist[n + cols] + ortho)
      if (i + 1 < cols && j + 1 < rows) d = Math.min(d, dist[n + cols + 1] + diag)
      if (i > 0 && j + 1 < rows) d = Math.min(d, dist[n + cols - 1] + diag)
      dist[n] = d
    }
  }
  return { dist, cols, rows, x0, z0 }
}

// Beach sand where land meets water. A low apron stays sand well inland; a steep
// bank only gets a strip at the water, so the rock above it stays put. Underwater
// the sand stops once the bottom drops out of the shallows.
// shoreDist is meters to the nearest water; rise is meters above the waterline.
// coast (0 to 1) is the ocean drive, where the bluff runs straight into the water: rock and
// scrub reach the waterline and only a thin wet strip stays sand.
export function beachWeight(shoreDist, rise, x, z, coast = 0) {
  const reach = lerp(lerp(36, 14, smoothstep(Math.max(0, rise) / 6)), 1, coast)
  const wobble = Math.sin(x * 0.09 + z * 0.07) * 2.2 + Math.sin(z * 0.16 - x * 0.05) * 1.4
  let cover = 1 - smoothstep((shoreDist - reach + 8 + wobble) / 10)
  if (rise < 0) cover *= 1 - smoothstep((-0.6 - rise) / 2.2)
  return cover
}

function beachCover(x, z, h, q) {
  return beachWeight(shoreDistance(x, z), h - WATER_LEVEL, x, z, coastShore(q))
}

// Texture layer weights (desert, road edge, road center, racing line), in GROUND_LAYERS order.
// Edges wander so the bands do not read as parallel stripes along the centerline.
function groundLayers(x, z, q, h) {
  const wobble = Math.sin(x * 0.23 + z * 0.11) * 0.9 + Math.sin(z * 0.31 - x * 0.17 + 1.3) * 0.6
  const d = q.dist + wobble
  // The riverbed and banks under the bridge are plain ground, not road.
  const sunk = smoothstep((bridgeOf(q).h - 1 - h) / 2) * (1 - smoothstep((bridgeAlong(q) - BRIDGE_END) / 6))
  // Pure sand holds through the road core, then soft-fades into dirt / desert.
  // Along the ocean drive it is bare rock right up to the shoulder: bluff and sea bank alike.
  const bluff = coastShore(q) * smoothstep((d - (q.lateral > 0 ? 6 : 7.5)) / (q.lateral > 0 ? 1.5 : 3))
  const center = (1 - smoothstep((d - ROAD_CORE) / (ROAD_HALF + 2.5 - ROAD_CORE))) * (1 - sunk) * (1 - bluff)
  const worn = (1 - smoothstep((d - SHOULDER + 1) / 10)) * (1 - sunk) * (1 - bluff)
  const edge = worn * (1 - center)
  // Packed clean sand down the middle, with its own wander so it drifts off-center.
  const drift = Math.sin(x * 0.13 - z * 0.19 + 0.7) * 0.8 + Math.sin(z * 0.27 + x * 0.09 + 2.1) * 0.5
  const line = center * (1 - smoothstep((q.dist + drift - 1.4) / 2.4))
  const desert = 1 - center - edge
  // Beach sand replaces rock and dirt along the water. The shader height-blend
  // frays that seam, so stone still grains through where the two meet.
  // Round the beach loop a worn shoulder of dirt shows through, or the road is lost in the sand.
  const rim = inBay(q.t) && q.lateral > 0 ? band(bayAlong(q), 0.1, 0.95, 0.08) * (1 - smoothstep(Math.abs(d - 8.6) / 2.8)) : 0
  const beach = beachCover(x, z, h, q) * (1 - parkSoil(q)) * (1 - seaSoil(q, h)) * (1 - rim * 0.75)
  const taken = (desert + edge) * beach
  const weights = [desert * (1 - beach), edge * (1 - beach), center - line + taken, line]
  // Fine sand on the pit and the lanes into it. The racing line stays asphalt.
  const reach = paddockInside(x, z)
  if (reach > -2.4) {
    const cover = smoothstep(reach >= 0 ? 1 : 1 + reach / 2.4)
    const offLane = smoothstep((q.dist - PAVE_HALF) / 2)
    const t = cover * offLane
    weights[0] *= 1 - t
    weights[1] *= 1 - t
    weights[2] *= 1 - t
    weights[3] = weights[3] * (1 - t) + t
  }
  // Building pads and the lane down from the road are sand, not the rock desert.
  const sand = Math.max(yardSand(x, z), laneSand(x, z))
  if (sand > 0) {
    const rock = (weights[0] + weights[1]) * sand
    weights[0] *= 1 - sand
    weights[1] *= 1 - sand
    weights[2] += rock
  }
  return weights
}

function placeYaw(mesh, x, z, yaw, y, lateral) {
  const rx = Math.cos(yaw)
  const rz = -Math.sin(yaw)
  mesh.position.set(x + rx * lateral, y, z + rz * lateral)
  mesh.rotation.y = yaw
}

// How many 2 m cells a quad may span. 0 drops the face (open ocean; the seabed quad shows through).
function groundCellSpan(x, z) {
  const q = closest(x, z)
  const y = heightFrom(x, z, q)
  const land = islandMask(x, z)
  const river = riverFloor(x, z)
  const gorge = gorgeFloor(x, z)
  const inRiver = (river && river.w > 0.12) || (gorge && gorge.w > 0.12)
  const ldx = x - LAKE_AT.x
  const ldz = z - LAKE_AT.z
  const lakeR = Math.hypot(ldx, ldz)
  const lakeShoreR = lakeShore(ldx, ldz)
  const inLake = lakeShoreR >= 8 && lakeR < lakeShoreR + 36
  if (y < WATER_LEVEL - 0.8 && land < 0.08 && !inRiver && !inLake && q.dist > 36) return 0
  // The terrace edge and its sand and lawns need the fine grid too.
  if (onTerrace(x, z, 6) || (z > BEACHFRONT.walkZ - 10 && onBeachfront(x, z))) return 1
  // 2 m only on the racing line, berms, canyon floor, and the pit.
  const roadside = Math.max(SHOULDER + BANK_WIDTH, reachAt(q) + 4, inCoast(q.t) ? COAST_SHOULDER.land + COAST_BANK.land + 2 : 0, inBay(q.t) ? BAY_SHOULDER.out + BAY_BANK + 2 : 0)
  if (q.dist < roadside || paddockInside(x, z) > -4) return 1
  // The gorge's banks are too steep for coarse cells.
  if (gorge && gorge.w > 0.05 && gorge.d < 18) return 1
  if (inLake || q.dist < 64 || land > 0.15) return 4
  return 8
}

// Corners of the ground mesh, in world meters.
const GROUND = { x0: -260, x1: 260, z0: -200, z1: 200 }

export function groundGrid() {
  const { x0, x1, z0, z1 } = GROUND
  const spacing = 2
  const cols = Math.round((x1 - x0) / spacing)
  const rows = Math.round((z1 - z0) / spacing)
  const stride = cols + 1

  const spanOf = new Uint8Array(rows * cols)
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      spanOf[j * cols + i] = groundCellSpan(x0 + (i + 0.5) * spacing, z0 + (j + 0.5) * spacing)
    }
  }

  const taken = new Uint8Array(rows * cols)
  const quads = []
  const trySize = (size) => {
    for (let j = 0; j + size <= rows; j += size) {
      for (let i = 0; i + size <= cols; i += size) {
        let ok = true
        for (let jj = j; jj < j + size && ok; jj++) {
          for (let ii = i; ii < i + size; ii++) {
            const s = spanOf[jj * cols + ii]
            if (s < size || taken[jj * cols + ii]) {
              ok = false
              break
            }
          }
        }
        if (!ok) continue
        for (let jj = j; jj < j + size; jj++) taken.fill(1, jj * cols + i, jj * cols + i + size)
        quads.push(i, j, size)
      }
    }
  }
  trySize(8)
  trySize(4)
  trySize(2)
  trySize(1)

  const used = new Uint8Array((rows + 1) * stride)
  for (let q = 0; q < quads.length; q += 3) {
    const i = quads[q]
    const j = quads[q + 1]
    const s = quads[q + 2]
    used[j * stride + i] = 1
    used[j * stride + i + s] = 1
    used[(j + s) * stride + i] = 1
    used[(j + s) * stride + i + s] = 1
  }

  const remap = new Int32Array((rows + 1) * stride)
  remap.fill(-1)
  let v = 0
  for (let n = 0; n < used.length; n++) if (used[n]) remap[n] = v++

  const at = (i, j) => remap[j * stride + i]
  const rings = []
  let extra = 0
  const collect = (ring, i0, j0, i1, j1, di, dj) => {
    let i = i0
    let j = j0
    while (i !== i1 || j !== j1) {
      const id = at(i, j)
      if (id >= 0) ring.push(id)
      i += di
      j += dj
    }
  }
  for (let q = 0; q < quads.length; q += 3) {
    const i = quads[q]
    const j = quads[q + 1]
    const s = quads[q + 2]
    const ring = []
    collect(ring, i, j, i, j + s, 0, 1)
    collect(ring, i, j + s, i + s, j + s, 1, 0)
    collect(ring, i + s, j + s, i + s, j, 0, -1)
    collect(ring, i + s, j, i, j, -1, 0)
    rings.push(ring)
    // A corner fan on an edge that finer quads have split is a vertical sliver:
    // the corner and two edge vertices share one x or one z, so the UV collapses
    // and the tangent basis streaks the ground. Those quads get an interior vertex.
    if (ring.length > 4) extra++
  }

  const count = v + extra
  const positions = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  const layers = new Float32Array(count * 4)
  const uvs = new Float32Array(count * 2)
  const road = new Float32Array(count * 4)
  const wear = new Float32Array(count)
  const paint = (dst, x, z) => {
    const q = closest(x, z)
    const y = heightFrom(x, z, q)
    positions[dst * 3] = x
    positions[dst * 3 + 1] = y
    positions[dst * 3 + 2] = z
    const col = groundTint(x, z, y)
    colors[dst * 3] = col[0]
    colors[dst * 3 + 1] = col[1]
    colors[dst * 3 + 2] = col[2]
    layers.set(groundLayers(x, z, q, y), dst * 4)
    wear[dst] = turnWear(x, z, q, y)
    uvs[dst * 2] = x
    uvs[dst * 2 + 1] = z
    const [end, edge] = paveInside(q)
    const tile = 2 * PAVE_HALF
    road.set([0.5 + q.lateral / tile, fromFinish(q) / tile, end, edge], dst * 4)
  }
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const dst = remap[j * stride + i]
      if (dst < 0) continue
      paint(dst, x0 + i * spacing, z0 + j * spacing)
    }
  }

  const centerOf = new Int32Array(rings.length)
  centerOf.fill(-1)
  let dst = v
  for (let r = 0; r < rings.length; r++) {
    if (rings[r].length <= 4) continue
    const i = quads[r * 3]
    const j = quads[r * 3 + 1]
    const s = quads[r * 3 + 2]
    paint(dst, x0 + (i + s * 0.5) * spacing, z0 + (j + s * 0.5) * spacing)
    centerOf[r] = dst++
  }

  const indices = new Uint32Array(rows * cols * 6)
  let t = 0
  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r]
    const hub = centerOf[r]
    if (hub >= 0) {
      const n = ring.length
      for (let k = 0; k < n; k++) {
        indices[t++] = hub
        indices[t++] = ring[k]
        indices[t++] = ring[(k + 1) % n]
      }
    } else {
      const a = ring[0]
      for (let k = 1; k < ring.length - 1; k++) {
        indices[t++] = a
        indices[t++] = ring[k]
        indices[t++] = ring[k + 1]
      }
    }
  }
  const index = indices.slice(0, t)
  indexGroundFaces(positions, index, { x0, z0, spacing, cols, rows })
  return { positions, colors, layers, uvs, road, wear, indices: index }
}

// Which ground triangle covers (x, z). Built with the mesh, so a palm can sit on
// the face it is drawn on rather than the smooth height under that face.
let groundFaces = null

function indexGroundFaces(positions, indices, grid) {
  const { x0, z0, spacing, cols, rows } = grid
  const heads = new Int32Array(rows * cols)
  heads.fill(-1)
  const triOf = []
  const nextOf = []
  const tris = indices.length / 3
  for (let t = 0; t < tris; t++) {
    const ia = indices[t * 3] * 3
    const ib = indices[t * 3 + 1] * 3
    const ic = indices[t * 3 + 2] * 3
    const ax = positions[ia]
    const az = positions[ia + 2]
    const bx = positions[ib]
    const bz = positions[ib + 2]
    const cx = positions[ic]
    const cz = positions[ic + 2]
    let i0 = Math.floor((Math.min(ax, bx, cx) - x0) / spacing)
    let i1 = Math.floor((Math.max(ax, bx, cx) - x0) / spacing)
    let j0 = Math.floor((Math.min(az, bz, cz) - z0) / spacing)
    let j1 = Math.floor((Math.max(az, bz, cz) - z0) / spacing)
    if (i0 < 0) i0 = 0
    if (j0 < 0) j0 = 0
    if (i1 >= cols) i1 = cols - 1
    if (j1 >= rows) j1 = rows - 1
    for (let j = j0; j <= j1; j++) {
      const row = j * cols
      for (let i = i0; i <= i1; i++) {
        triOf.push(t)
        nextOf.push(heads[row + i])
        heads[row + i] = triOf.length - 1
      }
    }
  }
  groundFaces = { positions, indices, heads, triOf, nextOf, x0, z0, spacing, cols, rows }
}

// Height and upward normal of the ground triangle under (x, z). Null off the mesh.
export function groundFace(x, z) {
  const g = groundFaces
  if (!g) return null
  const i = Math.floor((x - g.x0) / g.spacing)
  const j = Math.floor((z - g.z0) / g.spacing)
  if (i < 0 || j < 0 || i >= g.cols || j >= g.rows) return null
  const { positions, indices } = g
  for (let n = g.heads[j * g.cols + i]; n >= 0; n = g.nextOf[n]) {
    const t = g.triOf[n]
    const ia = indices[t * 3] * 3
    const ib = indices[t * 3 + 1] * 3
    const ic = indices[t * 3 + 2] * 3
    const ax = positions[ia]
    const ay = positions[ia + 1]
    const az = positions[ia + 2]
    const bx = positions[ib]
    const by = positions[ib + 1]
    const bz = positions[ib + 2]
    const cx = positions[ic]
    const cy = positions[ic + 1]
    const cz = positions[ic + 2]
    const abx = bx - ax
    const abz = bz - az
    const acx = cx - ax
    const acz = cz - az
    const denom = abx * acz - abz * acx
    if (denom > -1e-8 && denom < 1e-8) continue
    const apx = x - ax
    const apz = z - az
    const v = (apx * acz - apz * acx) / denom
    const w = (abx * apz - abz * apx) / denom
    const u = 1 - v - w
    if (u < -1e-4 || v < -1e-4 || w < -1e-4) continue
    let nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay)
    let ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az)
    let nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
    const len = Math.hypot(nx, ny, nz) || 1
    nx /= len
    ny /= len
    nz /= len
    if (ny < 0) {
      nx = -nx
      ny = -ny
      nz = -nz
    }
    return { y: u * ay + v * by + w * cy, nx, ny, nz }
  }
  return null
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
export const GROUND_LAYERS = [
  { name: 'desert', tile: 11.5, tint: [1.1, 1.3, 1.55], mean: 0.111, std: 0.037, avg: [0.2004, 0.0909, 0.0405] },
  { name: 'dirt', tile: 8, tint: [1.0, 0.9, 0.84], mean: 0.186, std: 0.01, avg: [0.2518, 0.1734, 0.1194] },
  { name: 'sand', tile: 7.5, tint: [0.56, 0.47, 0.44], mean: 0.492, std: 0.021, avg: [0.6005, 0.4792, 0.2942] },
  { name: 'cleansand', tile: 4, tint: [0.78, 0.75, 0.78], mean: 0.342, std: 0.067, avg: [0.4648, 0.3219, 0.1766] },
]

// ambientCG CC0 extras, masked in as soft patches rather than new ground bands.
// Ground062S (gravel) breaks up desert and dirt. Gravel036S (roadgravel) breaks up
// some asphalt stretches. Edge thresholds match worldGravelMask / roadGravelMask.
export const GRAVEL = {
  name: 'gravel',
  tile: 4.2,
  tint: [0.78, 0.68, 0.55],
  mean: 0.2803,
  std: 0.0339,
  avg: [0.3709, 0.2668, 0.1472],
  // Color only. The packed normal would push the ground shader over WebGPU's
  // 16 sampled textures, and the pebble color is what breaks up the soil.
  packed: false,
  atlas: 0,
  roughBias: 0.9,
}
const ROAD_GRAVEL = {
  name: 'roadgravel',
  tile: 5.2,
  tint: [0.85, 0.8, 0.72],
  mean: 0.2366,
  std: 0.0332,
  avg: [0.257, 0.2356, 0.1863],
  // Color only. Grass took the last sampled-texture slot; the pebbles still break up the asphalt.
  packed: false,
  roughBias: 0.76,
}
// Ground089, packed hard-pan sand: the line cars wear into the inside of turns (turnWear).
// Tinted about 30% darker than the sand down the middle, so the line reads at speed.
const WEAR = {
  name: 'wear',
  tile: 3.6,
  tint: [0.44, 0.46, 0.66],
  mean: 0.3549,
  std: 0.0337,
  avg: [0.5343, 0.325, 0.1225],
  packed: false,
  // Shares patch_atlas_color.jpg with the gravel (scripts/pack_patch_atlas.py): a 17th
  // texture would break the ground shader, and smaller maps would not free a slot.
  atlas: 1,
  roughBias: 0.86,
}
const WEAR_WEIGHT = 0.95
const WORLD_GRAVEL_EDGE = [0.35, 0.75]
const ROAD_GRAVEL_EDGE = [0.88, 0.97]
const WORLD_GRAVEL_WEIGHT = 0.62
const ROAD_GRAVEL_WEIGHT = 0.7
// Grass007, warmed so the lawn scan sits in the desert palette and still reads greener than the dirt.
// Color only, same as the gravel patch: a normal map would be a 17th texture sample.
export const GRASS = {
  name: 'grass',
  tile: 2.8,
  tint: [1.65, 0.82, 1.9],
  mean: 0.1816,
  std: 0.0458,
  avg: [0.1198, 0.216, 0.0233],
  packed: false,
  roughBias: 0.92,
}
const GRASS_WEIGHT = 0.72
// Squared-radius band. 1.5× the old feather, measured in meters, so the edge is 50% softer.
// Below the first value the grass is solid; plants are kept inside that.
export const GRASS_FADE = [0.46, 1.13]
// One ellipse per foliage stand or yard. Empty slots stay at radius 0.
// A negative along-radius is a yard: grass covers the sand pad, not only desert and dirt.
const FOREST_PATCHES = 96
let forestList = []

// The patches never move, so the shader reads them from a 1 m grid instead of testing all of them
// per pixel. Each cell holds the smallest squared radius over the stands (x) and over the yards (y).
// The radius is stored rather than the cover: it is smooth, so it interpolates without softening
// the edge. A storage buffer, because the ground already uses all 16 texture slots. WebGL2 has no
// storage buffers, so there the shader still loops over the patches themselves.
const LAWN_FAR = 4
const LAWN_COLS = GROUND.x1 - GROUND.x0 + 1
const LAWN_ROWS = GROUND.z1 - GROUND.z0 + 1
const lawnGrid = new THREE.StorageBufferAttribute(new Float32Array(LAWN_COLS * LAWN_ROWS * 2).fill(LAWN_FAR), 2)
const lawnNode = storage(lawnGrid, 'vec2', LAWN_COLS * LAWN_ROWS).toReadOnly()
const forestSpots = Array.from({ length: FOREST_PATCHES }, () => new THREE.Vector4())
const forestAxes = Array.from({ length: FOREST_PATCHES }, () => new THREE.Vector4())
const forestSpotNodes = uniformArray(forestSpots, 'vec4')
const forestAxisNodes = uniformArray(forestAxes, 'vec4')

// Squared distance from a patch's center, 1 on its ellipse.
function patchRadius(p, x, z) {
  const dx = x - p.x
  const dz = z - p.z
  return ((dx * p.fx + dz * p.fz) / p.a) ** 2 + ((dx * p.lx + dz * p.lz) / p.b) ** 2
}

export function setForestPatches(patches) {
  forestList = patches.slice(0, FOREST_PATCHES).filter((p) => Math.abs(p.a) > 0.5)
  for (let i = 0; i < FOREST_PATCHES; i++) {
    const p = forestList[i]
    forestSpots[i].set(p?.x ?? 0, p?.z ?? 0, p?.a ?? 0, p?.b ?? 0)
    forestAxes[i].set(p?.fx ?? 0, p?.fz ?? 0, p?.lx ?? 0, p?.lz ?? 0)
  }
  const cells = lawnGrid.array.fill(LAWN_FAR)
  for (const p of forestList) {
    const reach = Math.max(Math.abs(p.a), p.b) * Math.sqrt(LAWN_FAR)
    const i0 = Math.max(0, Math.ceil(p.x - reach - GROUND.x0))
    const i1 = Math.min(LAWN_COLS - 1, Math.floor(p.x + reach - GROUND.x0))
    const j0 = Math.max(0, Math.ceil(p.z - reach - GROUND.z0))
    const j1 = Math.min(LAWN_ROWS - 1, Math.floor(p.z + reach - GROUND.z0))
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const at = (j * LAWN_COLS + i) * 2 + (p.a < 0 ? 1 : 0)
        cells[at] = Math.min(cells[at], patchRadius(p, GROUND.x0 + i, GROUND.z0 + j))
      }
    }
  }
  lawnGrid.needsUpdate = true
}

function worldGravelMask(x, z) {
  const blob = Math.sin(x * 0.041) * Math.sin(z * 0.033 + 1.7)
  const [a, b] = WORLD_GRAVEL_EDGE
  return smoothstep((blob - a) / (b - a))
}

function roadGravelMask(x, z) {
  const sec = Math.sin(x * 0.031 + z * 0.017) * 0.5 + 0.5
  const [a, b] = ROAD_GRAVEL_EDGE
  return smoothstep((sec - a) / (b - a))
}

// 1 inside a foliage or yard ellipse, falling off across the outer half. Matches forestCover.
// Yards (negative along-radius) paint sand too. Other stands stay on desert and dirt.
function forestGrassMask(x, z, soil) {
  let cover = 0
  for (const p of forestList) {
    const d = patchRadius(p, x, z)
    const m = (1 - smoothstep((d - GRASS_FADE[0]) / (GRASS_FADE[1] - GRASS_FADE[0]))) * (p.a < 0 ? 1 : soil)
    if (m > cover) cover = m
  }
  return cover
}

// How much lawn covers the ground at a point, 0..1.
export function grassCover(x, z) {
  const q = closest(x, z)
  const w = groundLayers(x, z, q, heightFrom(x, z, q))
  return forestGrassMask(x, z, w[0] + w[1])
}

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
  const gravelAmt = worldGravelMask(x, z) * (w[0] + w[1]) * (1 - paved) * 0.28
  const grassAmt = forestGrassMask(x, z, w[0] + w[1]) * (1 - paved) * 0.34
  const wearAmt = smoothstep((turnWear(x, z, q, h) - 0.3) / 0.4) * (1 - paved) * WEAR_WEIGHT
  for (let c = 0; c < 3; c++) {
    out[c] = lerp(out[c], WEAR.avg[c] * WEAR.tint[c] * tint[c] * variation, wearAmt)
    out[c] = lerp(out[c], GRAVEL.avg[c] * GRAVEL.tint[c] * tint[c] * variation, gravelAmt)
    out[c] = lerp(out[c], GRASS.avg[c] * GRASS.tint[c] * tint[c] * variation, grassAmt)
    out[c] = lerp(out[c], ASPHALT_AVG[c] * ASPHALT_GAIN * tint[c] * variation, paved)
    out[c] = lerp(out[c], ROAD_GRAVEL.avg[c] * ROAD_GRAVEL.tint[c] * tint[c] * variation, roadGravelMask(x, z) * paved * 0.32)
  }
  return out
}

// How much of the grass layer the ground shader paints at a point, 0–1, from the patches last passed
// to setForestPatches. Same terms as forestCover: the patch falloff, desert and dirt only outside
// yards, and nothing on the paved road. 1 is solid lawn.
export function grassCoverAt(x, z) {
  const q = closest(x, z)
  const w = groundLayers(x, z, q, heightFrom(x, z, q))
  const [end, edge] = paveInside(q)
  const paved = smoothstep((end - 1.5) / 6) * smoothstep((edge - 0.4) / 3)
  return forestGrassMask(x, z, w[0] + w[1]) * (1 - paved)
}

// Whether a roadside grass patch could paint here at all, 0–1: desert and dirt weight, off the
// pavement. Sand stays bare outside yards. For placing plants before the patches exist.
export function grassGroundAt(x, z) {
  const q = closest(x, z)
  const w = groundLayers(x, z, q, heightFrom(x, z, q))
  const [end, edge] = paveInside(q)
  const paved = smoothstep((end - 1.5) / 6) * smoothstep((edge - 0.4) / 3)
  return (w[0] + w[1]) * (1 - paved)
}

const groundTexCache = new Map()
export function loadGroundTexture(file, srgb) {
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
export function decodePackedNormal(nr) {
  const nxy = nr.rg.mul(2).sub(1)
  const nz = sqrt(max(float(1).sub(dot(nxy, nxy)), 0))
  return vec3(nxy, nz).mul(0.5).add(0.5)
}

// Seen from straight above, a texture smears down a steep bank. Where the ground is steeper than
// SLOPE (cosines: none of it to all of it) it is projected from the side as well, along world x and
// z, mixed by which way the bank faces. Same textures, and the extra reads only run on steep pixels.
const SLOPE = [0.86, 0.68]
// The same for the drawn face itself. Vertex normals are shared, so flat sand beside a drop (the
// laps over the bridge decks) counts as steep by them alone, and would smear along the ground.
const SLOPE_FACE = [0.97, 0.9]

// Ground normal from the vertices, as it was before levelMouthNormals.
function slopeNormal() {
  const flat = attribute('wear', 'vec3').yz
  return vec3(flat.x, sqrt(max(float(1).sub(dot(flat, flat)), 0)), flat.y)
}

// `read(at, dx, dy, axis, normal)` samples one side projection, at in meters. Gradients come from outside the
// branch, where derivatives are not allowed. weight skips layers that are not painted here.
function onSlope(flat, weight, read) {
  return Fn(() => {
    const out = flat.toVar()
    const n = normalize(slopeNormal()).toVar()
    const p = positionWorld.toVar()
    const dx = dFdx(positionWorld).toVar()
    const dy = dFdy(positionWorld).toVar()
    const face = abs(normalize(cross(dx, dy)).y)
    const side = float(1)
      .sub(smoothstepNode(SLOPE[1], SLOPE[0], n.y))
      .mul(float(1).sub(smoothstepNode(SLOPE_FACE[1], SLOPE_FACE[0], face)))
      .toVar()
    If(side.greaterThan(0.004).and(weight.greaterThan(0.004)), () => {
      const x4 = n.x.pow2().pow2()
      const z4 = n.z.pow2().pow2()
      const alongX = read(p.zy, dx.zy, dy.zy, 'x', n)
      const alongZ = read(p.xy, dx.xy, dy.xy, 'z', n)
      out.assign(mix(out, mix(alongZ, alongX, x4.div(max(x4.add(z4), 1e-5))), side))
    })
    return out
  })()
}

function slopeColor(tex, flat, tile, weight) {
  return onSlope(flat, weight, (at, dx, dy) => texture(tex, at.div(tile)).grad(dx.div(tile), dy.div(tile)).rgb)
}

// Packed normal and roughness. The bump is turned from the side plane into the ground's own
// tangent frame (u along x, v along z), so the light falls on it the right way round.
function slopeNr(tex, flat, tile, weight) {
  return onSlope(flat, weight, (at, dx, dy, axis, n) => {
    const nr = texture(tex, at.div(tile)).grad(dx.div(tile), dy.div(tile)).rgb
    const bump = nr.rg.mul(2).sub(1)
    const offset = axis === 'x' ? vec3(0, bump.y, bump.x) : vec3(bump.x, bump.y, 0)
    const tangent = normalize(vec3(1, 0, 0).sub(n.mul(n.x)))
    const bitangent = cross(tangent, n)
    return vec3(vec2(dot(offset, tangent), dot(offset, bitangent)).mul(0.5).add(0.5), nr.b)
  })
}

// Half `slot` of the two-tile patch atlas. Repeat is done by hand, so the mip level
// comes from the unwrapped coordinate; a half-texel inset keeps bilinear off the seam.
function sampleAtlas(at, slot, dx = null, dy = null) {
  const inset = 0.5 / 2048
  const u = fract(at.x).mul(0.5 - 2 * inset).add(slot * 0.5 + inset)
  const half = vec2(0.5, 1)
  const scaled = at.mul(half)
  return texture(loadGroundTexture('patch_atlas_color', true), vec2(u, fract(at.y))).grad(
    dx ? dx.mul(half) : dFdx(scaled),
    dy ? dy.mul(half) : dFdy(scaled),
  )
}

// With `slope`, the weight of the ground it can lie on, the color follows steep banks too.
function samplePacked(world, spec, luma, slope = null) {
  const at = world.div(spec.tile)
  const map = spec.atlas === undefined ? loadGroundTexture(`${spec.name}_color`, true) : null
  let color = (map ? texture(map, at) : sampleAtlas(at, spec.atlas)).rgb
  if (slope) {
    color = map
      ? slopeColor(map, color, spec.tile, slope)
      : onSlope(color, slope, (p, dx, dy) => sampleAtlas(p.div(spec.tile), spec.atlas, dx.div(spec.tile), dy.div(spec.tile)).rgb)
  }
  const sample = {
    color: color.mul(vec3(...spec.tint)),
    height: dot(color, luma).sub(spec.mean).div(spec.std).mul(0.02),
  }
  if (spec.packed) {
    const nr = texture(loadGroundTexture(`${spec.name}_nr`, false), at).rgb
    sample.normal = amplifyNormal(decodePackedNormal(nr), spec.normal)
    sample.rough = nr.b.mul(spec.roughScale).add(spec.roughBias)
  } else {
    sample.rough = float(spec.roughBias)
  }
  return sample
}

// Same deep height cutoff as the layer blend. The patch opens a region; the grain
// frays the mix so stones and the ground underneath trade off instead of a hard edge.
function fray(patch, over, under, soften = 0.35) {
  const a = patch.add(over)
  const b = float(1).sub(patch).add(under)
  const cut = max(a, b).sub(soften)
  const g = max(a.sub(cut), 0)
  const o = max(b.sub(cut), 0)
  return g.div(g.add(o))
}

function worldGravelPatch(world, lobes) {
  const blob = sin(world.x.mul(0.041)).mul(sin(world.y.mul(0.033).add(1.7))).add(lobes.mul(0.18))
  return smoothstepNode(WORLD_GRAVEL_EDGE[0], WORLD_GRAVEL_EDGE[1], blob)
}

function roadGravelPatch(world, lobes) {
  const sec = sin(world.x.mul(0.031).add(world.y.mul(0.017))).mul(0.5).add(0.5)
  return smoothstepNode(ROAD_GRAVEL_EDGE[0], ROAD_GRAVEL_EDGE[1], sec.add(lobes.mul(0.12)))
}

// Same falloff as forestGrassMask. Stands only cover desert and dirt, yards cover sand too.
const forestCover = Fn(([world, soil], builder) => {
  const radius = builder.renderer.backend.isWebGPUBackend ? lawnFromGrid(world) : lawnFromPatches(world)
  const cover = vec2(1).sub(smoothstepNode(GRASS_FADE[0], GRASS_FADE[1], radius))
  return max(cover.x.mul(soil), cover.y)
})

// Smallest squared radius over the stands (x) and the yards (y), bilinear from setForestPatches' grid.
function lawnFromGrid(world) {
  const at = clampNode(world.sub(vec2(GROUND.x0, GROUND.z0)), vec2(0), vec2(LAWN_COLS - 1.001, LAWN_ROWS - 1.001))
  const cell = at.floor()
  const f = at.sub(cell)
  const index = cell.y.mul(LAWN_COLS).add(cell.x).toInt().toVar()
  const near = mix(lawnNode.element(index), lawnNode.element(index.add(1)), f.x)
  const next = mix(lawnNode.element(index.add(LAWN_COLS)), lawnNode.element(index.add(LAWN_COLS + 1)), f.x)
  return mix(near, next, f.y)
}

// The same, from every patch. Empty slots have radius 0 and are skipped.
function lawnFromPatches(world) {
  const radius = vec2(LAWN_FAR).toVar()
  Loop(FOREST_PATCHES, ({ i }) => {
    const spot = forestSpotNodes.element(i)
    const axis = forestAxisNodes.element(i)
    const d = world.sub(spot.xy)
    const along = dot(d, axis.xy).div(max(abs(spot.z), 1e-3))
    const across = dot(d, axis.zw).div(max(spot.w, 1e-3))
    const r = along.mul(along).add(across.mul(across))
    radius.x.assign(min(radius.x, spot.z.greaterThan(0.5).select(r, LAWN_FAR)))
    radius.y.assign(min(radius.y, spot.z.lessThan(-0.5).select(r, LAWN_FAR)))
  })
  return radius
}

function groundMaterial() {
  const luma = vec3(0.2126, 0.7152, 0.0722)
  const weights = attribute('layers', 'vec4')
  const world = uv()
  const painted = [weights.x, weights.y, weights.z, weights.w]
  const samples = GROUND_LAYERS.map((layer, i) => {
    const at = world.div(layer.tile)
    const colorMap = loadGroundTexture(`${layer.name}_color`, true)
    const nrMap = loadGroundTexture(`${layer.name}_nr`, false)
    const color = slopeColor(colorMap, texture(colorMap, at).rgb, layer.tile, painted[i])
    const nr = slopeNr(nrMap, texture(nrMap, at).rgb, layer.tile, painted[i])
    return {
      color: color.mul(vec3(...layer.tint)),
      normal: decodePackedNormal(nr),
      rough: nr.b,
      height: dot(color, luma).sub(layer.mean).div(layer.std).mul(0.02),
    }
  })

  // Soft mix: vertex weights do most of the work so bands fade; a deep height
  // cutoff only slightly frays the seam instead of hard-cutting materials.
  const b = painted.map((w, i) => w.add(samples[i].height))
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
  const roadUv = road.xy
  const asphaltNr = texture(loadGroundTexture('asphalt_nr', false), roadUv).rgb
  const asphaltRoughSample = asphaltNr.b
  const asphaltColor = texture(loadGroundTexture('asphalt_color', true), roadUv).rgb
  const asphalt = {
    color: asphaltColor.mul(ASPHALT_GAIN),
    normal: amplifyNormal(decodePackedNormal(asphaltNr), ASPHALT_NORMAL),
    rough: asphaltRoughness(asphaltRoughSample),
    gloss: asphaltGloss(asphaltRoughSample),
    height: dot(asphaltColor, luma).sub(0.0625).div(0.0165).mul(0.02),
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

  const soil = w[0].add(w[1])
  const gravel = samplePacked(world, GRAVEL, luma, soil)
  const worn = samplePacked(world, WEAR, luma)
  const grass = samplePacked(world, GRASS, luma, soil)
  const roadRocks = samplePacked(world, ROAD_GRAVEL, luma)
  // Re-sharpen the soft vertex ramp around half weight; broad lobes and the stripe's own
  // grain push the rim in and out so it does not trace the ground grid.
  const wearRamp = attribute('wear', 'vec3').x
  const wearEdge = smoothstepNode(0.3, 0.7, wearRamp.add(lobes.mul(0.3)).add(worn.height.mul(6)))
    .mul(smoothstepNode(0, 0.2, wearRamp))
  const wearAmt = fray(
    wearEdge.mul(float(1).sub(paved)).mul(WEAR_WEIGHT),
    worn.height,
    blend('height'),
    0.45,
  )
  const gravelAmt = fray(
    worldGravelPatch(world, lobes).mul(soil).mul(float(1).sub(paved)).mul(WORLD_GRAVEL_WEIGHT),
    gravel.height,
    blend('height'),
  )
  const grassAmt = fray(
    forestCover(world, soil).mul(float(1).sub(paved)).mul(GRASS_WEIGHT),
    grass.height,
    blend('height'),
    0.525,
  )
  const roadAmt = fray(
    roadGravelPatch(world, lobes).mul(paved).mul(ROAD_GRAVEL_WEIGHT),
    roadRocks.height,
    asphalt.height,
  )
  const soilColor = mix(mix(mix(blend('color'), worn.color, wearAmt), gravel.color, gravelAmt), grass.color, grassAmt)
  const soilNormal = blend('normal')
  const baseRough = mix(blend('rough').mul(0.15).add(0.83), worn.rough, wearAmt)
  const soilRough = mix(mix(baseRough, gravel.rough, gravelAmt), grass.rough, grassAmt)

  const material = new THREE.MeshPhysicalNodeMaterial({ metalness: 0 })
  material.colorNode = mix(mix(soilColor, asphalt.color, paved), roadRocks.color, roadAmt)
    .mul(attribute('color', 'vec3'))
    .mul(variation)
  material.normalNode = normalMap(mix(soilNormal, asphalt.normal, paved))
  material.roughnessNode = mix(mix(soilRough, asphalt.rough, paved), roadRocks.rough, roadAmt)
  material.clearcoatNode = asphaltCoat(paved.mul(asphalt.gloss).mul(float(1).sub(roadAmt)))
  material.clearcoatRoughnessNode = float(ASPHALT_SHEEN)
  return material
}

let sharedTerrain = null
export function terrainMaterial() {
  if (!sharedTerrain) sharedTerrain = groundMaterial()
  return sharedTerrain
}

// Deck asphalt with the approach sand blown onto it: full cover at each end so it meets the ground
// without a seam, frayed tongues reaching well in, and a faint drift along the parapets.
// Deck UVs (bridge_blender.py): u spans parapet to parapet, v is 1 at the center and one deck width per unit.
function bridgeDeckMaterial(src, bridge) {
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
  const ends = [-1, 1].map((e) => pointAtS(bridge.pt.s + e * BRIDGE_END))
  const tint = [0, 1, 2].map((c) => ends.reduce((a, p) => a + groundTint(p.x, p.z, bridge.h)[c], 0) / ends.length)
  const macroUv = vec2(world.x.mul(0.8).add(world.y.mul(0.6)), world.y.mul(0.8).sub(world.x.mul(0.6))).div(61)
  const desert = loadGroundTexture('desert_color', true)
  const macro = dot(texture(desert, macroUv).rgb, luma).div(0.111)
  const sandColor = mix(sand.color, clean.color, line).mul(vec3(...tint)).mul(mix(float(1), macro, 0.3))

  // Broad lobes from a coarse desert lookup push tongues in and out; the sand's own grain frays the rim.
  const lobes = dot(texture(desert, world.div(17)).rgb, luma).div(0.111).sub(1)
  const grain = mix(sand.height, clean.height, line)
  // A second, finer set of lobes keeps the rim from reading as a straight line across the road.
  const fingers = dot(texture(desert, world.div(5.3)).rgb, luma).div(0.111).sub(1)
  const reach = fromEnd.sub(DECK_SAND).add(lobes.mul(-5)).add(fingers.mul(-3.5)).add(grain.mul(0.35))
  // The ground laps over the deck's last meters, so those stay sand whatever the lobes do.
  const lap = float(1).sub(smoothstepNode(LAP_IN + 0.5, LAP_IN + 1.8, fromEnd.add(grain.mul(0.15))))
  const tongue = max(float(1).sub(smoothstepNode(-1, 4.6, reach)), lap)
  const dust = float(1).sub(smoothstepNode(1.5, 11, reach)).mul(0.2)
  const drift = float(1).sub(smoothstepNode(0.1, 1.3, fromWall.add(lobes.mul(-0.9)).add(grain.mul(0.08)))).mul(0.45)
  const cover = clampNode(max(max(tongue, dust), drift), 0, 1)

  const deckRough = texture(src.roughnessMap).g.mul(src.roughness)
  const material = new THREE.MeshPhysicalNodeMaterial({ metalness: 0, side: src.side })
  material.name = src.name
  material.colorNode = mix(texture(src.map).rgb.mul(src.color), sandColor, cover)
  material.normalNode = normalMap(
    mix(
      amplifyNormal(texture(src.normalMap).rgb, ASPHALT_NORMAL),
      mix(sand.normal, clean.normal, line),
      cover,
    ),
    vec2(src.normalScale.x, src.normalScale.y),
  )
  material.roughnessNode = mix(
    asphaltRoughness(deckRough),
    mix(sand.rough, clean.rough, line).mul(0.15).add(0.83),
    cover,
  )
  material.clearcoatNode = asphaltCoat(float(1).sub(cover).mul(asphaltGloss(deckRough)))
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

function fixedBox(world, RAPIER, obj, half, groups = WORLD_GROUPS, slick = false) {
  obj.updateMatrixWorld()
  const q = obj.quaternion
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
  const desc = RAPIER.ColliderDesc.cuboid(...half)
  // A slick wall has no grip: a truck that rubs it slides along instead of being spun out.
  if (slick) desc.setFriction(0).setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min).setRestitution(0)
  world.createCollider(
    desc
      .setCollisionGroups(groups)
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

    root.name = 'StartArch'
    root.userData.placeable = true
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
  // The first two (t 0.06, 0.072) stood inside the t 0.06 spectator cluster: hidden by
  // the people and solid, they stopped the truck dead. The row starts past the crowd.
  // 7 and 8 (t 0.144, 0.156) sat inside the two cars parked at s 104 and 111 (parkedCars.js).
  // 2–4 (t 0.084–0.108, left of the road up the first hill) were removed on request.
  // 5 (s 87, the crest of that hill) caught trucks in auto-race: hidden and not solid, but still
  // listed so the scatter around it does not re-roll.
  for (let i = 5; i < 10; i++) {
    if (i === 7 || i === 8) continue
    const specT = 0.06 + i * 0.012
    const lateral = ROAD_HALF + 3 + (i % 5) * 0.45
    const scale = 1.05 + (i % 4) * 0.22
    const pose = pointAtT(specT)
    const x = pose.x + pose.fz * lateral
    const z = pose.z - pose.fx * lateral
    spots.push({
      x,
      z,
      hidden: i === 5,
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

// The truck's hull (vehicle.js) is 0.72 m half-wide but the visible wheels and flares reach 1.25 m,
// so against the stone face alone the truck sank half a meter into the wall. Bumpers stand
// BUMPER_INSET in front of every wall face, tall enough that a tilted hull can't ride over. They
// are in the prop group: the hull hits them, the wheel rays don't, so no wheel perches on them.
const BUMPER_INSET = 0.53
const BUMPER_HALF_T = 0.4
const BUMPER_HALF_H = 1.3

// Deck and parapets as boxes laid along the centerline, so the curved bridge holds cars
// without waiting on the model (the headless AI test never loads it).
export function addBridgeCollider(world, RAPIER) {
  for (const bridge of BRIDGES) addDeckCollider(world, RAPIER, bridge)
}

function addDeckCollider(world, RAPIER, bridge) {
  const probe = new THREE.Object3D()
  const step = 2.5
  const deckTop = bridge.h + DECK_LIFT
  const bumperAt = BRIDGE_INNER - BUMPER_INSET + BUMPER_HALF_T
  for (let along = -BRIDGE_END + step / 2; along < BRIDGE_END; along += step) {
    const p = pointAtS(bridge.pt.s + along)
    placeYaw(probe, p.x, p.z, p.yaw, deckTop - 0.4, 0)
    fixedBox(world, RAPIER, probe, [BRIDGE_INNER, 0.4, step / 2 + 0.1])
    for (const side of [-1, 1]) {
      placeYaw(probe, p.x, p.z, p.yaw, deckTop + 0.5, side * (BRIDGE_INNER + 0.25))
      fixedBox(world, RAPIER, probe, [0.25, 0.55, step / 2 + 0.1])
      placeYaw(probe, p.x, p.z, p.yaw, deckTop + BUMPER_HALF_H - 0.2, side * bumperAt)
      fixedBox(world, RAPIER, probe, [BUMPER_HALF_T, BUMPER_HALF_H, step / 2 + 0.15], PROP_GROUPS, true)
    }
  }
  const at = (along, lateral) => {
    const p = pointAtS(bridge.pt.s + along)
    return { x: p.x + p.fz * lateral, z: p.z - p.fx * lateral }
  }
  for (const end of [-1, 1]) {
    for (const side of [-1, 1]) {
      const a = at(end * BRIDGE_END, side * (BRIDGE_INNER + 0.25))
      const b = at(end * WING_END, side * WING_X)
      const dx = b.x - a.x
      const dz = b.z - a.z
      const len = Math.hypot(dx, dz)
      probe.position.set((a.x + b.x) / 2, deckTop, (a.z + b.z) / 2)
      probe.rotation.set(0, Math.atan2(dx, dz), 0)
      fixedBox(world, RAPIER, probe, [0.25, 1.1, len / 2])
      // Bumper on the road side of the wing, turned the same way.
      const mid = at(end * (BRIDGE_END + WING_END) / 2, 0)
      let nx = dz / len
      let nz = -dx / len
      if (nx * (mid.x - probe.position.x) + nz * (mid.z - probe.position.z) < 0) {
        nx = -nx
        nz = -nz
      }
      const off = 0.25 + BUMPER_INSET - BUMPER_HALF_T
      probe.position.set(probe.position.x + nx * off, deckTop + BUMPER_HALF_H - 0.2, probe.position.z + nz * off)
      fixedBox(world, RAPIER, probe, [BUMPER_HALF_T, BUMPER_HALF_H, len / 2 + 0.3], PROP_GROUPS, true)
    }
  }
}

// Where the ground laps over the deck, the faces next to the road plunge down the abutment. Their
// slope would leak into the shared normals and shade the sand dark, so the lap is lit as level.
function levelMouthNormals(geometry) {
  const { position, normal } = geometry.attributes
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i)
    const z = position.getZ(i)
    if (!BRIDGES.some(({ pt }) => Math.hypot(x - pt.x, z - pt.z) <= WING_END + 4)) continue
    const q = closest(x, z)
    const along = bridgeAlong(q)
    if (along > BRIDGE_END - bridgeOf(q).hidden && along < BRIDGE_END + 2 && Math.abs(q.lateral) < BRIDGE_HALF + 1.5) normal.setXYZ(i, 0, 1, 0)
  }
}

export function buildWorld(world, scene, RAPIER) {
  const { positions, colors, layers, uvs, road, wear, indices } = groundGrid()
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  geometry.setAttribute('layers', new THREE.BufferAttribute(layers, 4))
  geometry.setAttribute('road', new THREE.BufferAttribute(road, 4))
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  geometry.setIndex(new THREE.BufferAttribute(indices, 1))
  geometry.computeVertexNormals()
  // x is the wear; y and z the ground normal's x and z, for slopeNormal. They share an attribute
  // because WebGPU only guarantees eight vertex buffers, and these are all of them.
  const { normal } = geometry.attributes
  const wearSlope = new Float32Array(wear.length * 3)
  for (let i = 0; i < wear.length; i++) wearSlope.set([wear[i], normal.getX(i), normal.getZ(i)], i * 3)
  geometry.setAttribute('wear', new THREE.BufferAttribute(wearSlope, 3))
  levelMouthNormals(geometry)
  geometry.computeTangents()
  const ground = new THREE.Mesh(geometry, terrainMaterial())
  ground.receiveShadow = true
  scene.add(ground)
  addGroundCollider(world, RAPIER, positions, indices)

  buildStartArch(world, scene, RAPIER)

  addBridgeCollider(world, RAPIER)
  for (const bridge of BRIDGES) {
    new GLTFLoader().loadAsync(bridge.url).then((gltf) => {
      const root = gltf.scene
      root.traverse((o) => {
        if (!o.isMesh) return
        o.castShadow = true
        o.receiveShadow = true
        if (o.material.map) o.material.map.anisotropy = 8
        if (o.material.name === 'BridgeDeck') o.material = bridgeDeckMaterial(o.material, bridge)
      })
      root.name = bridge.name
      root.userData.placeable = true
      placeYaw(root, bridge.pt.x, bridge.pt.z, bridge.pt.yaw, bridge.h, 0)
      if (bridge.mirror) root.scale.x = -1
      scene.add(root)
    })
  }

  // Colliders only — meshes are Megascans instances in flora.js so they share one texture.
  for (const p of firstTurnRockSpots()) {
    if (p.hidden) continue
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

// Centerline length ≈ 1480 m
