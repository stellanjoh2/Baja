// The road's cross-section and what varies along the lap: rollers, the jump, banks, gates.
import { band } from './math.js'
import { COAST, GORGE } from './detours.js'
import { line, pointAtS, pointAtT } from './centerline.js'

const ROLLER_LEAD = 21.84
// The west rollers are phased from their own start, so lap length changes
// upstream (the chicane) do not slide the bumps along the road.
export const ROLLER_S = pointAtT(GORGE.to).s - ROLLER_LEAD
export const ROLLER_PHASE = 0.8 + 554.425 * 0.25

// The jump sits on the downhill straight that runs onto the tall bridge. The ocean drive's hairpin
// spits trucks out slowly, so the ramp sits JUMP_RUN m down the straight from where it used to be:
// far enough to get up some speed, and with room to land and settle before the walls.
const JUMP_RUN = 12
export const JUMP_LAND = 10
export const jumpPeak = pointAtS(pointAtT(COAST.to).s + JUMP_RUN + 27.13)

export const CENTERLINE = line.map((p) => ({ x: p.x, z: p.z, yaw: p.yaw }))

// Dirt strip is 11.5 m, and the posts, tape, and bridge follow it.
export const ROAD_HALF = 5.75
export const ROAD_CORE = 3.8
export const SHOULDER = 11.5

// Worn into a shallow trough: the middle sits RUT_DEPTH below the edges,
// which roll up into a low lip of loose dirt just past the road.
export const RUT_DEPTH = 0.32
export const LIP_HEIGHT = 0.14
export const LIP_WIDTH = 2.6
// The road rides a low berm: past the lip the ground falls DESERT_DROP down a
// bank, and the desert below is scrubby enough that cutting across costs time.
export const BANK_START = ROAD_HALF + 1.2
export const BANK_WIDTH = 7
export const DESERT_DROP = 1.8
export const SCRUB_HEIGHT = 0.28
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
export const RIDGE_BANK = 14
export const WALL_BANK = 15
export const OFF_LIMITS = 17

export function sectionAt(t) {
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
