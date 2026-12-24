// The step between the two legs of the last hairpin before the tall bridge. The upper leg's ground runs level out to a
// brink, and a rock face drops from there to level ground beside the lower leg, so nobody can climb across.
// The brink starts in the hairpin, goes round the palms and ends at the bridge's own bank (bridgeBanks.js).
// hairpinWall.js holds trucks off the face; src/cliffEdge.js lays its edge.
import { pointAtS } from './centerline.js'
import { lerp, smoothstep } from './math.js'

// The brink, seen from above, from the hairpin to the bridge.
const CORNERS = [[-1.5, 117.5], [-7, 118.2], [-14, 118.2], [-24, 117.6], [-34, 117], [-42, 117.6], [-50, 121], [-57, 126], [-64, 129.8], [-69.5, 130], [-72.4, 126], [-72.2, 121.5], [-70, 118]]
const SPACING = 0.5
// It grows out of the slope over this many meters in the hairpin, and joins the bridge's bank over this many.
const GROW = { from: 6, to: 4 }
// The river side past the corner behind the palms keeps its own bank below.
const RIVER = { x: -69, z: 130, ease: 5 }
// How far the face runs out on its way down: one ground cell's diagonal, or its edge would step along the mesh.
const RUN = 2.8
// The legs, and how far from their middles the ground is left alone.
const UPPER = { s0: 862, s1: 948 }
const LOWER = { s0: 797, s1: 858 }
const ROAD = 7
const EASE = 2.5
// Fall per meter on top and rise per meter at the foot, away from the road.
const TILT = 0.025
// The level ground at the foot is this wide where the road is further off, then goes back to what it was.
const FOOT = { wide: 7, ease: 7 }
const AREA = { x0: -84, x1: 2, z0: 104, z1: 148 }

// Points along the brink: [{ x, z, nx, nz, share, river, top, foot }]. nx, nz faces out over the drop.
const brink = (() => {
  const line = []
  const at = (i) => CORNERS[Math.max(0, Math.min(CORNERS.length - 1, i))]
  for (let i = 0; i + 1 < CORNERS.length; i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)]
    const cuts = Math.round(Math.hypot(c[0] - b[0], c[1] - b[1]) / SPACING)
    for (let k = 0; k < cuts; k++) {
      const t = k / cuts
      const on = (n) => 0.5 * (2 * b[n] + (c[n] - a[n]) * t + (2 * a[n] - 5 * b[n] + 4 * c[n] - d[n]) * t * t + (3 * b[n] - a[n] - 3 * c[n] + d[n]) * t * t * t)
      line.push({ x: on(0), z: on(1) })
    }
  }
  const last = CORNERS.at(-1)
  line.push({ x: last[0], z: last[1] })
  let past = false
  return line.map((p, i) => {
    const a = line[Math.max(0, i - 2)]
    const b = line[Math.min(line.length - 1, i + 2)]
    const d = Math.hypot(b.x - a.x, b.z - a.z)
    past ||= p.x < RIVER.x
    return {
      ...p,
      nx: (b.z - a.z) / d,
      nz: -(b.x - a.x) / d,
      share: smoothstep((i * SPACING) / GROW.from) * smoothstep(((line.length - 1 - i) * SPACING) / GROW.to),
      river: past ? smoothstep(Math.hypot(p.x - RIVER.x, p.z - RIVER.z) / RIVER.ease) : 0,
    }
  })
})()

const legOf = ({ s0, s1 }) => Array.from({ length: s1 - s0 + 1 }, (_, i) => pointAtS(s0 + i))
const legs = { upper: legOf(UPPER), lower: legOf(LOWER) }
let edges = null

function nearest(points, x, z) {
  let best = 0
  let near = Infinity
  for (let i = 0; i < points.length; i++) {
    const d = (x - points[i].x) ** 2 + (z - points[i].z) ** 2
    if (d < near) {
      near = d
      best = i
    }
  }
  return { i: best, dist: Math.sqrt(near) }
}

// The height of the road's edge on the side of the step, along a leg. Both legs have it on their right.
function edgeHeights(leg, ground) {
  const raw = leg.map((p) => ground(p.x + p.fz * (ROAD - 1), p.z - p.fx * (ROAD - 1)))
  return raw.map((_, i) => {
    const some = raw.slice(Math.max(0, i - 3), i + 4)
    return some.reduce((sum, h) => sum + h, 0) / some.length
  })
}

const inArea = (x, z) => x > AREA.x0 && x < AREA.x1 && z > AREA.z0 && z < AREA.z1
const levelOf = (name, x, z, tilt) => {
  const { i, dist } = nearest(legs[name], x, z)
  return { y: edges[name][i] + Math.max(0, dist - ROAD) * tilt, dist }
}

// Meters behind the brink (negative: out over the drop), and the point of it that is nearest.
function behind(x, z) {
  const { i } = nearest(brink, x, z)
  const p = brink[i]
  return { p, back: -((x - p.x) * p.nx + (z - p.z) * p.nz), dist: Math.hypot(x - p.x, z - p.z) }
}

// h: the ground so far. ground(x, z): the ground's height, for the roads' edges.
export function hairpinStep(h, x, z, q, ground) {
  if (q.dist <= ROAD || !inArea(x, z)) return h
  if (!edges) edges = { upper: edgeHeights(legs.upper, ground), lower: edgeHeights(legs.lower, ground) }
  const { p, back, dist } = behind(x, z)
  if (p.share === 0) return h
  const up = levelOf('upper', x, z, -TILT)
  const right = legs.upper[nearest(legs.upper, x, z).i]
  // The other side of the upper leg is none of its business.
  if ((x - right.x) * right.fz - (z - right.z) * right.fx < 0) return h
  const top = Math.max(h, lerp(h, up.y, p.share * smoothstep((up.dist - ROAD) / EASE)))
  if (back >= 0) return top
  const low = levelOf('lower', x, z, TILT)
  const out = dist
  const keep = Math.max(1 - p.share, p.river, smoothstep((out - FOOT.wide) / FOOT.ease), 1 - smoothstep((low.dist - ROAD) / EASE))
  return lerp(top, lerp(Math.min(h, low.y), h, keep), Math.min(1, out / RUN))
}

// Within `room` meters of the brink.
export const byHairpinStep = (x, z, room) => inArea(x, z) && behind(x, z).dist < room

// The brink with the heights above and below it.
export function hairpinBrink() {
  return brink.map((p) => ({ ...p, run: RUN, top: levelOf('upper', p.x, p.z, -TILT).y, foot: levelOf('lower', p.x + p.nx * RUN, p.z + p.nz * RUN, TILT).y }))
}
