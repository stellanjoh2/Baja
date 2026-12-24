// The finish area: paddock, slip lanes, and where the road is paved.
import { lerp, smoothstep } from './math.js'
import { LENGTH } from './centerline.js'
import { START_H, startPt } from './landform.js'
import { bayEnd, bayStart, coastEnd, coastStart } from './seaRoads.js'
import { BRIDGE_INNER } from './bridges.js'

// Asphalt from halfway round the beach loop through the finish: PAVE_BEFORE m before the line to
// PAVE_AFTER past it. The loop's first half, off the bridge, is dirt. Road008A's
// edge lines sit at ±PAVE_HALF, the same width as the bridge deck.
const PAVE_BEFORE = LENGTH - lerp(bayStart.s, bayEnd.s, 0.5)
const PAVE_AFTER = 110
export const PAVE_HALF = BRIDGE_INNER
// The waterfront of the ocean drive, with a dry lead-in from halfway down the hill and a way out through the
// hairpin to the straight above it. The puddles are placed by hand on the level part (puddles.js).
const coastPave = [0.14, 0.79].map((u) => lerp(coastStart.s, coastEnd.s, u))

// Signed meters from the finish line, continuous across it.
export function fromFinish(q) {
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
export const PADDOCK_BLEND = 8

function finishFrame(x, z) {
  const dx = x - startPt.x
  const dz = z - startPt.z
  return {
    fwd: dx * startPt.fx + dz * startPt.fz,
    lat: dx * startPt.fz - dz * startPt.fx,
  }
}

// Meters inside the lot or either connector. Negative outside the paint.
export function paddockInside(x, z) {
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

export function paddockGrade(x, z, h, q) {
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

// How much of the ground is asphalt, 0 to 1, from paveInside's two distances. The ends ease over the same long
// stretch as the drawn blend (ASPHALT_END in groundMaterial.js).
export function paveShare(end, edge) {
  return smoothstep((end + 6) / 21) * smoothstep((edge - 0.4) / 3)
}

// Meters inside the paved stretch from its nearer end, and from its edge line.
export function paveInside(q) {
  const s = fromFinish(q)
  const finish = Math.min(s + PAVE_BEFORE, PAVE_AFTER - s)
  const coast = Math.min(q.s - coastPave[0], coastPave[1] - q.s)
  return [Math.max(finish, coast), PAVE_HALF - q.dist]
}
