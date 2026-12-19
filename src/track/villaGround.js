// The villa terrace, its beach and the sand lane down to the street.
import { BEACH_PROFILE, BEACHFRONT, LOTS, onTerrace, STREET, TERRACE } from '../neighbourhood.js'
import { clamp, lerp, smoothstep } from './math.js'
import { pointAtT } from './centerline.js'
import { closest } from './nearest.js'
import { OFF_LIMITS, ROAD_HALF } from './profile.js'
import { PAVE_HALF } from './paddockGround.js'

// One level terrace under the whole neighbourhood (neighbourhood.js). Each side eases
// back to the land over its own run: the east end is cut into the hill, so it gets the
// longest. The road and its shoulder keep their own ground.
const TERRACE_RUN = { west: 22, east: 28, sea: 15, road: 17 }

export function villaTerrace(x, z, h, q) {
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

export function villaBeach(x, z, h) {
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
// terrain.js hands over its heightFrom as it loads. Importing it here would be a loop, since that
// function also calls into this file.
let heightFrom = null
export function setLaneGround(fn) {
  heightFrom = fn
}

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

export function laneGrade(x, z, h, q) {
  if (laneLock || onTerrace(x, z) || q.dist < ROAD_HALF + 0.4) return h
  const { along, d, h0, h1 } = laneQuery(x, z)
  if (along < 0 || along > 1 || d >= LANE_HALF + LANE_BLEND) return h
  const u = along * along * (3 - 2 * along)
  const target = lerp(h0, h1, u)
  const inf = d <= LANE_HALF ? 1 : 1 - (d - LANE_HALF) / LANE_BLEND
  return lerp(h, target, smoothstep(inf))
}

export function laneSand(x, z) {
  if (laneLock) return 0
  const { along, d, len } = laneQuery(x, z)
  if (along < -2.6 / len || along > 1.05) return 0
  const wobble = Math.sin(x * 0.41 + z * 0.27) * 0.35
  return 1 - smoothstep((d + wobble - LANE_HALF) / LANE_SAND)
}
