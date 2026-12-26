// The opening flight: the TV helicopter comes in low off the sea, runs west along the boardwalk, wheels left
// over the end villas, passes over the start grid and flies on up the road, where he waits for the trucks.
// The camera goes with him at first, then brakes, lets him go, and settles on the grid.
// As he reaches the grid it cuts to the camera under his nose (introLens.js), and then goes on where it left off.
// Times are in seconds of flight, not counting that cut. He is still flying through the countdown after it.
import * as THREE from 'three/webgpu'
import { clamp } from '../track/math.js'
import { FLIGHT, LENS_CUT } from '../race.js'
import { bladeWind, closeShot, hover, lensShot, softness, WAKE_FOR, WATCH_FOR } from './introLens.js'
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
  [8, 28.2, -81],
  [50, 30, -72],
  [92, 35, -58],
  [112, 38, -49],
].map((p) => new THREE.Vector3(...p)), false, 'centripetal')
LINE.arcLengthDivisions = 600
const LENGTH = LINE.getLength()
const START = 90
// He holds his speed until he is past the grid, then slows to a drift by the green light.
const SLOW_FROM = FLIGHT - 0.5
const SLOW_FOR = 5.5
const DRIFT = 3
const CRUISE = (LENGTH - START - (DRIFT * SLOW_FOR) / 2) / (SLOW_FROM + SLOW_FOR / 2)
// The camera flies the same line at its own, slower pace, so he draws past it and away the whole time. It brakes over
// the last seconds, level with the place on the line next to its first view of the grid.
const BRAKE_FROM = 8.5
const BRAKE_FOR = FLIGHT - BRAKE_FROM
const CAM_START = START + 6
const CAM_END = LENGTH * nearest(-44, -90)
const CAM_PACE = (CAM_END - CAM_START) / (BRAKE_FROM + BRAKE_FOR / 2)
// Seconds the operator is behind him, so he moves around in the frame.
const AIM_LATE = 0.3
// When it cuts to his camera: he is coming up behind the trucks, straight along the road.
const CUT_AT = 9.5
// After it he goes on at this share of his speed, or he is over the grid and gone before we have seen him.
const ONWARD_PACE = 0.7
// He banks to the right on the way, as the road under him bends: seconds to get there, and when he levels out again and
// how long that takes, from the cut back to him.
const LEAN_IN = 1.8
const LEAN_OUT = [6, 2.5]
// The opening in parts, each a cut from the one before: the flight, him and the camera under his nose, close on that
// camera, the view through its lens, and the rest of the flight.
const CLOSE = 1
const LOOK = 2
const LENS = 3
const ONWARD = 4
// How loud his rotor is held in the close-up of his camera, as a share of the shot of him, so its motors come through.
export const LOOK_ROTOR = 0.6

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

const flown = (t) => START + CRUISE * t - (CRUISE - DRIFT) * eased(t - SLOW_FROM, SLOW_FOR)
const CUT_REACH = flown(CUT_AT)
const reach = (t) => clamp(t < CUT_AT ? flown(t) : CUT_REACH + (flown(t) - CUT_REACH) * ONWARD_PACE, 0, LENGTH)

// `part` changes where the picture cuts. `watch` is what his camera is turned to, or null when it follows the player;
// with it, he leans by `bank` and drops his nose by `nose` instead of leaning as he flies. `onLens`: seconds since the cut to it.
// `lean`: how much of his bank is the held one to the right (helicopter.js), 0 to 1, instead of the turn's own.
// `close`: how loud he is held for it, 0 to 1, or 0 for his usual.
const heli = { x: 0, y: 0, z: 0, yaw: 0, speed: 0, bank: 0, nose: 0, part: 0, watch: null, onLens: 0, close: 0, lean: 0 }
const p = new THREE.Vector3()
const way = new THREE.Vector3()
const aim = new THREE.Vector3()

// Which part of the opening second `t` of it is in.
function partAt(t) {
  if (t < CUT_AT) return 0
  if (t < CUT_AT + WAKE_FOR) return CLOSE
  if (t < CUT_AT + WATCH_FOR) return LOOK
  return t < CUT_AT + LENS_CUT ? LENS : ONWARD
}

// The picture is what his camera sees, so he must not be in it.
export const throughLens = (t) => partAt(t) === LENS
// Close on him, right in the flock over a food truck, so the gulls are out for it: a wing would fill the picture.
export const closeOn = (t) => partAt(t) === CLOSE || partAt(t) === LOOK

// Close on his camera alone: the grid shows in its lens (gridInLens.js).
export const gridInGlass = (t) => partAt(t) === LOOK

// How far out of focus the picture is.
export const introSoftness = (t) => softness(t - CUT_AT)

// Where he is, `t` seconds into the opening.
export function introHeli(t) {
  const part = partAt(t)
  if (part === CLOSE || part === LOOK || part === LENS) hover(t - CUT_AT, heli)
  else {
    fly(part === ONWARD ? t - LENS_CUT : t)
    heli.watch = null
  }
  const on = t - LENS_CUT - CUT_AT
  heli.lean = part === ONWARD ? smooth01(on / LEAN_IN) * (1 - smooth01((on - LEAN_OUT[0]) / LEAN_OUT[1])) : 0
  heli.part = part
  heli.close = part === CLOSE ? 1 : part === LOOK ? LOOK_ROTOR : 0
  return heli
}

function fly(t) {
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

// Where the camera is and what it looks at, `t` seconds into the opening. `grid` is the first view of the grid after
// the flight: it ends on that, so there is no cut between them.
export function introChase(t, grid) {
  const part = partAt(t)
  if (part === CLOSE || part === LOOK) return closeShot(t - CUT_AT)
  if (part === LENS) return lensShot(t - CUT_AT)
  return chase(part === ONWARD ? t - LENS_CUT : t, grid)
}

// Shakes the camera, once it is in place, in the shots beside him and through his lens.
export function introWind(camera, t) {
  const part = partAt(t)
  if (part === CLOSE || part === LOOK || part === LENS) bladeWind(camera, t - CUT_AT)
}

function chase(t, grid) {
  const seen = fly(t - AIM_LATE)
  aim.set(seen.x, seen.y - 0.5, seen.z)
  const u = clamp((CAM_START + CAM_PACE * (t - eased(t - BRAKE_FROM, BRAKE_FOR))) / LENGTH, 0, 1)
  LINE.getPointAt(u, p)
  LINE.getTangentAt(u, way)
  const drop = smooth01(t / 6)
  // Positive is out to his right: the sea side on the run in, the outside of the turn after it.
  const side = 16 - drop * 9
  const flat = Math.hypot(way.x, way.z)
  const settle = smooth01((t - 7) / (FLIGHT - 7))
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
