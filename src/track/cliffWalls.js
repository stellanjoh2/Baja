// Banks beside the road made into sheer walls: level ground out to a brink, a cliff face, and a beach at its foot.
// What lies within EDGE of the road's middle is as it was. Past that the ground is only raised up to the brink,
// so a truck that runs wide has more to stand on, and only lowered beyond it.
import { gorgePt } from './bridges.js'
import { clamp, lerp, smoothstep } from './math.js'
import { pointAtS } from './centerline.js'
import { closest } from './nearest.js'

// s0, s1: where along the lap, eased in and out over `ease` meters. side: of travel. shelf: whether the bank
// used to round off from the road's edge, and has to be filled up to the brink first. wander: how many meters the
// brink swings out and back along the way.
const WALLS = [
  // The headland's lagoon side, from the tall bridge to the stone one.
  { s0: gorgePt.s + 20, s1: gorgePt.s + 118, side: -1, ease: 12, shelf: true },
  // The lagoon below the church.
  { s0: 500, s1: 590, side: -1, ease: 12, shelf: true, wander: 5 },
]
// Where the level ground starts, in meters from the road's middle: the fences' line. And its fall per meter.
const EDGE = 9
const FALL = 0.05
// The brink, in meters past the reach line, and how far the face runs out on its way down: one ground cell's
// diagonal, or its edge would step along the mesh.
const BRINK = 0.8
const RUN = 2.8
// The beach: heights at the wall's foot and where it meets the water (WATER_LEVEL is 1.32, but terrain.js can't
// hand it over: it is worked out from the ground), and the meters between.
const BEACH = { foot: 2.8, shore: 1.3, wide: 10, ease: 4 }

// Meters the brink stands further out here. Only out, so the road keeps its room: rounded bulges of all sizes with
// sharp bays between them, as water leaves them.
function wanderAt(q, wall) {
  if (!wall?.wander) return 0
  const big = Math.abs(Math.sin(q.s * 0.098 + 0.7))
  const mid = Math.abs(Math.sin(q.s * 0.213 + 1.9 + Math.sin(q.s * 0.06)))
  const small = Math.abs(Math.sin(q.s * 0.47 + 0.4))
  return wall.wander * (big * 0.55 + mid * 0.33 + small * 0.12)
}

function wallOf(q) {
  return WALLS.find((w) => q.lateral * w.side > 0 && q.s > w.s0 && q.s < w.s1)
}

// 0..1, how much of a wall there is along this stretch of road.
export function wallAt(q) {
  const wall = wallOf(q)
  return wall ? smoothstep((q.s - wall.s0) / wall.ease) * smoothstep((wall.s1 - q.s) / wall.ease) : 0
}

// 0..1, how much of the ground here is the beach at the wall's foot. Rock is laid on from the side and would smear on
// it. It starts a cell past the face, whose lowest corners are rock too, or the face itself would fade to sand halfway down.
export function wallFoot(q, reach) {
  return wallAt(q) * smoothstep((q.dist - reach - BRINK - wanderAt(q, wallOf(q)) - RUN - 2) / 1.5)
}

// h: the ground so far. reach: reachAt(q). ground(x, z, q): the ground's height, for the road's edge.
export function cutWall(h, q, reach, ground) {
  if (q.dist <= EDGE) return h
  const brink = reach + BRINK + wanderAt(q, wallOf(q))
  const out = q.dist - brink
  if (out > RUN + BEACH.wide) return h
  const share = wallAt(q)
  if (share === 0) return h
  let top = h
  if (wallOf(q).shelf) {
    const p = pointAtS(q.s)
    const lateral = Math.sign(q.lateral) * EDGE
    const x = p.x + p.fz * lateral
    const z = p.z - p.fx * lateral
    const level = ground(x, z, { ...closest(x, z), dist: EDGE }) - (Math.min(q.dist, brink) - EDGE) * FALL
    top = Math.max(h, lerp(h, level, share * smoothstep((q.dist - EDGE) / 1.5)))
  }
  if (out <= 0) return top
  const beach = lerp(BEACH.foot, BEACH.shore, clamp((out - RUN) / BEACH.wide, 0, 1))
  const down = clamp(out / RUN, 0, 1)
  // Back to the ground as it was at the beach's far end, and at the wall's ends.
  const keep = Math.max(1 - share, smoothstep((out - RUN - BEACH.wide + BEACH.ease) / BEACH.ease))
  return lerp(top, lerp(Math.min(h, beach), h, keep), down)
}
