// The opening flight: the TV helicopter comes in low off the sea, runs west along the boardwalk, wheels left
// over the end villas, passes over the start grid and flies on up the road, where he waits for the trucks.
// The camera goes with him at first, then brakes, lets him go, and settles on the grid.
// Times are in seconds from the start of the flight. He is still flying through the countdown after it.
import * as THREE from 'three/webgpu'
import { clamp } from '../track/math.js'
import { MAP_INTRO } from '../race.js'
import { smooth01 } from './spring.js'

// His line, over the grid and away. The camera needs a little of it before START.
const LINE = new THREE.CatmullRomCurve3([
  [74, 14.5, -225],
  [40, 15, -225],
  [6, 16, -224.5],
  [-28, 18, -222],
  [-61, 21.5, -212],
  [-85, 25, -190],
  [-94, 27.5, -158],
  [-86, 29, -125],
  [-62, 29.5, -101],
  [-30, 29.5, -88],
  [8, 30, -83],
  [50, 34, -82],
  [92, 41, -76],
  [112, 45, -70],
].map((p) => new THREE.Vector3(...p)), false, 'centripetal')
LINE.arcLengthDivisions = 600
const LENGTH = LINE.getLength()
const START = 90
// He holds his speed until he is past the grid, then slows to a drift by the green light.
const SLOW_FROM = MAP_INTRO - 0.5
const SLOW_FOR = 5.5
const DRIFT = 3
const CRUISE = (LENGTH - START - (DRIFT * SLOW_FOR) / 2) / (SLOW_FROM + SLOW_FOR / 2)
// The camera flies the same line at its own, slower pace, so he draws past it and away the whole time. It brakes over
// the last seconds, level with the place on the line next to its first view of the grid.
const BRAKE_FROM = 8.5
const BRAKE_FOR = MAP_INTRO - BRAKE_FROM
const CAM_START = START + 6
const CAM_END = LENGTH * nearest(-44, -90)
const CAM_PACE = (CAM_END - CAM_START) / (BRAKE_FROM + BRAKE_FOR / 2)
// Seconds the operator is behind him, so he moves around in the frame.
const AIM_LATE = 0.3

// How far down the line, 0 to 1, it passes a place on the map.
function nearest(x, z) {
  let best = 0
  let gap = Infinity
  const at = new THREE.Vector3()
  for (let u = 0; u <= 1; u += 0.002) {
    LINE.getPointAt(u, at)
    const d = Math.hypot(at.x - x, at.z - z)
    if (d < gap) [best, gap] = [u, d]
  }
  return best
}

// Meters covered while easing from full speed to none, per meter a second, over `span` seconds.
const eased = (t, span) => {
  const w = clamp(t / span, 0, 1)
  return span * (w ** 3 - w ** 4 / 2) + Math.max(0, t - span)
}

const reach = (t) => clamp(START + CRUISE * t - (CRUISE - DRIFT) * eased(t - SLOW_FROM, SLOW_FOR), 0, LENGTH)

const heli = { x: 0, y: 0, z: 0, yaw: 0, speed: 0 }
const p = new THREE.Vector3()
const way = new THREE.Vector3()
const aim = new THREE.Vector3()

export function introHeli(t) {
  const u = reach(t) / LENGTH
  LINE.getPointAt(u, p)
  LINE.getTangentAt(u, way)
  heli.x = p.x
  heli.y = p.y + Math.sin(t * 0.85) * 0.35
  heli.z = p.z
  heli.yaw = Math.atan2(way.x, way.z)
  heli.speed = (reach(t + 0.05) - reach(t - 0.05)) / 0.1
  return heli
}

// Where the camera is and what it looks at. `grid` is the first view of the grid after the flight: it ends on that,
// so there is no cut between them.
export function introChase(t, grid) {
  const seen = introHeli(t - AIM_LATE)
  aim.set(seen.x, seen.y - 0.5, seen.z)
  const u = clamp((CAM_START + CAM_PACE * (t - eased(t - BRAKE_FROM, BRAKE_FOR))) / LENGTH, 0, 1)
  LINE.getPointAt(u, p)
  LINE.getTangentAt(u, way)
  const drop = smooth01(t / 6)
  // Positive is out to his right: the sea side on the run in, the outside of the turn after it.
  const side = 16 - drop * 9
  const flat = Math.hypot(way.x, way.z)
  const settle = smooth01((t - 7) / (MAP_INTRO - 7))
  // The look leaves him before the camera has stopped.
  const turn = smooth01((t - 6) / 5.5)
  // Hand-flown: a slow float that dies away, so it lands level.
  const loose = 1 - settle
  const mix = (a, b, k) => a + (b - a) * k
  return {
    x: mix(p.x - (way.z / flat) * side, grid.x, settle),
    y: mix(p.y + 1.2 + Math.sin(t * 0.7) * 0.5, grid.y, settle),
    z: mix(p.z + (way.x / flat) * side, grid.z, settle),
    lx: mix(aim.x, grid.lx, turn),
    ly: mix(aim.y, grid.ly, turn),
    lz: mix(aim.z, grid.lz, turn),
    fov: mix(50, grid.fov, settle),
    // Banks with him through the turn, less than he does.
    roll: 0.14 * Math.sin(Math.PI * smooth01((t - 1.5) / 9)) * loose + Math.sin(t) * 0.016 * loose + grid.roll * settle,
    tilt: Math.sin(t * 0.77 + 1) * 0.012 * loose + grid.tilt * settle,
  }
}
