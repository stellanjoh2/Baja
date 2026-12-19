// The finished centerline, and points on it by lap fraction (t) or meters (s).
import { clamp, lerp, lerpT, smoothstep, unit2 } from './math.js'
import { basePoint, centripetal, lapLength, smoothLap, sOffset } from './curves.js'
import {
  BAY,
  CROSSING_FROM,
  GORGE,
  inChicane,
  inCoast,
  spliceBay,
  spliceChicane,
  spliceCoast,
  spliceCrossing,
  spliceGorge,
} from './detours.js'

const SAMPLES = 240

// Centerline samples of the chicane and the ocean drive, for the contested-ground check in heightFrom.
let chicaneSamples = null

export function chicaneContest(x, z, dist) {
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

export const { line, length: LENGTH, before: BEFORE_BAY } = buildLine()

export function pointOn(i, w) {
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

export function pointAtT(t) {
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

export function pointAtS(s) {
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

// Centerline length ≈ 1480 m
