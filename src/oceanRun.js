// The path and pace of the jetski that races the truck along the ocean drive (drawn by jetski.js).
import * as THREE from 'three/webgpu'
import { pointAtS } from './track.js'

// The one that races the player along the ocean drive. Its lap runs beside the waterfront, `side` meters
// from the middle of the road, then out to sea and back round to where the truck comes down to the water.
// It stays west of the dock, which runs from (55, 153) to (74, 182), and the fishing boat past it.
const OCEAN = { from: 688, to: 776, side: 18 }
const OCEAN_BACK = [
  [-80, 168], [-95, 181], [-97, 199], [-78, 213], [-40, 218], [0, 217], [34, 213], [53, 203], [59, 191], [54, 179],
]
// When the truck is `from` meters round the lap the ski rides to its mark, `wait` meters before the waterfront, and
// sits there. As the truck comes past it pulls away with it, `lead` meters ahead, where the chase camera sees it.
// Speeds in m/s, the pull-away in m/s².
export const PACE = { from: 300, wait: 40, lead: 7, top: 46, gain: 1.1, pull: 18, spray: 9 }

// m/s, for the racing one while the truck is elsewhere. The others set their own (SPEED in jetski.js).
export const PATROL_SPEED = 11

const { clamp } = THREE.MathUtils

// Also gives where on the path the stretch beside the road begins and ends.
export function oceanLoop() {
  const lane = []
  const steps = 8
  for (let i = 0; i <= steps; i++) {
    const p = pointAtS(OCEAN.from + ((OCEAN.to - OCEAN.from) * i) / steps)
    lane.push({ x: p.x + p.fz * OCEAN.side, z: p.z - p.fx * OCEAN.side })
  }
  const path = buildPath([...lane, ...OCEAN_BACK.map(([x, z]) => ({ x, z }))], 600)
  const beside = [0]
  // The path's first point is the lane's first; walk it to find each of the others.
  for (let i = 1, d = 0; i <= steps; i++) {
    let best = Infinity
    let at = d
    for (let q = d; q < d + 30; q += 0.25) {
      const p = path.at(q)
      const off = Math.hypot(p.x - lane[i].x, p.z - lane[i].z)
      if (off < best) {
        best = off
        at = q
      }
    }
    beside.push(d = at)
  }
  // Meters along the path for a truck at s, and path meters per road meter there.
  const match = (s) => {
    const u = ((s - OCEAN.from) / (OCEAN.to - OCEAN.from)) * steps
    if (u <= 0) return { at: s - OCEAN.from, rate: 1 }
    const i = Math.min(steps - 1, Math.floor(u))
    const span = beside[i + 1] - beside[i]
    return { at: beside[i] + span * (u - i), rate: (span * steps) / (OCEAN.to - OCEAN.from) }
  }
  return { path, match }
}

// Moves the ski on: with the truck while it is near, on its own patrol otherwise.
// ski: { along, speed }. truck: { s, speed }, meters along the lap and m/s. match: from oceanLoop.
export function paceFor(ski, step, truck, length, match) {
  let want = PATROL_SPEED
  if (truck && truck.s > PACE.from && truck.s < OCEAN.to) {
    const mark = OCEAN.from - PACE.wait
    // It needs a head start to get up to the truck's speed, and gives that back over the first stretch.
    const start = truck.speed ** 2 / (2 * PACE.pull)
    const waiting = truck.s < mark - start
    const beside = match(waiting ? mark : truck.s + start * clamp((OCEAN.from + 10 - truck.s) / (PACE.wait + 10 + start), 0, 1))
    let gap = (beside.at + PACE.lead - ski.along) % length
    if (gap < 0) gap += length
    // Ahead of its place: ease off and be caught, rather than go all the way round.
    if (gap > length * (waiting ? 0.94 : 0.65)) gap -= length
    if (waiting) {
      // No faster than it takes to be there in time.
      const left = (mark - start - truck.s) / Math.max(truck.speed, 1)
      want = clamp(gap * PACE.gain, 0, clamp((gap / Math.max(left, 0.1)) * 1.4, PATROL_SPEED, PACE.top))
    } else want = clamp(truck.speed * beside.rate + gap * PACE.gain, 0, PACE.top)
  }
  ski.speed += clamp(want - ski.speed, -PACE.pull * step, PACE.pull * step)
  ski.along = (ski.along + ski.speed * step) % length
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

function buildPath(points, samples = 280) {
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
