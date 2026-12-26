// The cut in the middle of the opening flight, first made for the trailer, in three shots. The helicopter from ahead of his
// left side as he brakes in the air and settles, the pilot in the window, and the camera under the nose waking up. Close on that camera as it looks around and finds us.
// Then the view through its lens, which finds the grid and zooms in on it. Buzz's lines are timed to it (game/talkCues.js).
// He hangs behind the grid for it, low and nearly still, instead of on his line over it.
// Times are in seconds from the cut.
import * as THREE from 'three/webgpu'
import { LENS_CUT } from '../race.js'
import { clamp } from '../track/math.js'
import { gridPose } from '../track.js'
import { settings } from '../settings.js'
import { motionShare, smooth01 } from './spring.js'

// How long each of the first two shots is, and both. The rest of LENS_CUT is the view through the lens.
export const WAKE_FOR = 3
const LOOK_FOR = 2.5
export const WATCH_FOR = WAKE_FOR + LOOK_FOR
const LENS_FOR = LENS_CUT - WATCH_FOR

// Where he hangs: meters behind the middle of the grid and above it, and how fast he creeps up on it.
const BACK = 27
const UP = 15.3
const CREEP = 1.2
// How far he is past BACK when he has stopped, which is where the second shot finds him.
const REST = 2.2
// He rocks from side to side by this much, in radians, and is otherwise level.
const ROCK = 0.02
// He comes out of the flight banking to the left, and rolls up level over the first shot: radians, and from when to when.
const BANKED = 0.22
const LEVEL_OUT = [0.15, 1.7]
// The air brake, from trailer v16 (eHW3) but a fifth faster: he arrives nose down, tips back once to shed his speed, dips
// forward once and hangs. Heavy and slow, never a wobble. Degrees nose up over seconds; his speed follows from the tilt,
// as it does for real at the trailer's pace, with this drag (1/s) and this little speed left at the end (m/s).
const BRAKE_PACE = 1.2
const DRAG = 0.95
const LAST_SPEED = 0.22
// He sinks this far on the way in, in meters.
const SINK = 1.9
const DT = 1 / 120
const G = 9.81
// Where his camera turns, from his middle: ahead and down. From the model, GimbalPan and GimbalTilt.
const PIVOT_AHEAD = 5.15
const PIVOT_DOWN = 2.52
// How far ahead of that the front glass is, and where the lens looks: meters above the middle of the grid, and short of
// it, so the trucks at the back stay in the picture.
const GLASS = 0.85
const GRID_UP = 0.6
const GRID_SHORT = 2.4

// Where his camera is turned: seconds from the cut, turn to the right, tilt down, in radians. Pairs that repeat are where
// it stops. Four moves, no more: it wakes and lifts its head to the front in one go, scans to its right, scans across to
// its left, and comes back to lock on us, straight into the lens of the second shot, until the picture cuts.
const inLook = (t) => WAKE_FOR + t
const MOVES = [
  [1.4, 0, 1.25],
  [2.8, 0, 0.3],
  [inLook(0.08), 0, 0.3],
  [inLook(0.32), 0.62, 0.14],
  [inLook(0.5), 0.62, 0.14],
  [inLook(0.82), -1.3, 0.16],
  [inLook(0.98), -1.3, 0.16],
  [inLook(1.18), -0.69, 0],
]
// What is heard of that: from and to, just inside the ends of each move, where it barely turns.
const MOVE_SOUNDS = [
  [1.48, 2.73],
  [inLook(0.09), inLook(0.31)],
  [inLook(0.52), inLook(0.8)],
  [inLook(0.99), inLook(1.18)],
]
// The first shot, start and end, in meters from where his camera turns once he has stopped: the lens ahead, to the right and up, then what it
// looks at in the same way, the field of view, and the lean in radians. Any lower and the door sill hides the pilot.
// It nearly stands still and lets him come to it, so that his braking shows. What it looks at goes with him.
const WAKE_FROM = [7.6, -6.7, -0.75, -1.35, 0, 1.3, 38, -0.19]
const WAKE_TO = [6.3, -5.8, -0.25, -1.35, 0, 1.3, 40.5, -0.15]
// The operator is this late in following him, and this smooth (s).
const FOLLOW_LATE = 0.05
const FOLLOW_SOFT = 0.1
// The second, in the same way: it closes in on his camera.
const LOOK_FROM = [2.5, -2, 0.05, -0.15, 0, 0.12, 40, -0.12]
const LOOK_TO = [2.1, -1.75, 0, 0, 0, 0.02, 33, -0.05]
// Then, once it has stared at us for a moment, a snappy push in until the glass fills the picture, eased in and out like
// the replay helicopter's zoom (replay.js). It stops, holds there, and then cuts to the view through the glass.
// From and to, in seconds of the shot, which ends at LOOK_FOR.
const PUSH_TO = [1.1, -0.91, 0, 0, 0, 0, 31, 0]
const PUSH = [1.48, 1.66]
// When it centres on his camera, from and to, in seconds of the shot.
const CENTRED = [0.7, 1.18]
// The view through the lens: where it starts to the side of the grid (radians), how far it swings past, and the zoom.
const SEEK = 0.42
const SEEK_PAST = 0.05
const WIDE = 64
const TIGHT = 38
// When it swings in, when it zooms, and when it beeps that it has focus, as shares of that view.
const SWING_IN = [0, 0.34]
const ZOOM = [0.3, 0.62]
const FOCUS = [0.68, 0.74]
// That view starts this far out of focus, as the grade measures it (grade.js defocus), and eases out to sharp on the
// last beep.
const SOFT = 1.2

// How far the wind from his blades shakes the picture, as a share of its height.
const WIND = 0.006

// How much louder the motors run in the first two shots, to be heard over his rotor.
const CLOSE_LEVEL = 2.7
// What is heard of it (gimbalSound.js), in seconds from the cut: `for` how long a motor runs, none
// for a beep, and `motor` which one.
const inLens = (u) => WATCH_FOR + LENS_FOR * u
export const LENS_CUES = [
  ...MOVE_SOUNDS.map(([from, to]) => ({ at: from, for: to - from, motor: 'gimbal', level: CLOSE_LEVEL })),
  { at: inLens(SWING_IN[0]), for: LENS_FOR * (SWING_IN[1] - SWING_IN[0]), motor: 'gimbal', level: 0.6 },
  { at: inLens(ZOOM[0]), for: LENS_FOR * (ZOOM[1] - ZOOM[0]), motor: 'lens' },
  ...FOCUS.map((u) => ({ at: inLens(u) })),
]

const front = gridPose(0)
const back = gridPose(3)
const mid = { x: (front.x + back.x) / 2, y: (front.y + back.y) / 2, z: (front.z + back.z) / 2 }
const { yaw } = front
const fx = Math.sin(yaw)
const fz = Math.cos(yaw)
// To his right.
const rx = -fz
const rz = fx

const watch = new THREE.Vector3()
const ship = { x: 0, y: 0, z: 0 }
const mix = (a, b, k) => a + (b - a) * k
// Eased from 0 to 1 between two moments.
const ease = (from, to, u) => smooth01((u - from) / (to - from))
// Softer still: no jolt where it sets off or stops.
const glide = (from, to, t) => {
  const u = clamp((t - from) / (to - from), 0, 1)
  return u * u * u * (u * (6 * u - 15) + 10)
}
// Up and back to 0 between two moments.
const hump = (from, to, u) => Math.sin(Math.PI * clamp((u - from) / (to - from), 0, 1))

// Radians nose up, `t` seconds into the air brake.
function flareAt(t) {
  const b = t * BRAKE_PACE
  const flare = 15 * glide(-0.35, 1.35, b) * (1 - glide(1.25, 2.95, b))
  const dip = 3.2 * glide(2, 2.95, b) * (1 - glide(2.85, 4, b))
  return THREE.MathUtils.degToRad(flare - dip - 2.5 * (1 - glide(-0.7, 0.7, b)))
}

// How far short of his place he is at every step of the first shot, at the trailer's pace, worked out backwards from where he hangs.
const SHORT = []
for (let i = Math.round((WAKE_FOR * BRAKE_PACE) / DT), v = LAST_SPEED, x = 0; i >= 0; i--) {
  SHORT[i] = x
  v += (G * Math.tan(flareAt((i * DT) / BRAKE_PACE)) + DRAG * v) * DT
  x -= v * DT
}

// Meters along and up from his place, during the first shot.
function brakeAt(t) {
  const b = t * BRAKE_PACE
  const at = clamp(b / DT, 0, SHORT.length - 1)
  const i = Math.min(Math.floor(at), SHORT.length - 2)
  return {
    along: mix(SHORT[i], SHORT[i + 1], at - i),
    up: SINK * (1 - glide(-1.2, 2.7, b)) - 0.1 * Math.sin(Math.PI * glide(2.3, 3.7, b)),
  }
}

// The same as the operator follows it: late and smoothed.
function followAt(t) {
  let along = 0
  let up = 0
  let sum = 0
  for (let j = -6; j <= 6; j++) {
    const weight = Math.exp(-((j / 3) ** 2) / 2)
    const at = brakeAt(t - FOLLOW_LATE + (j / 3) * FOLLOW_SOFT)
    along += at.along * weight
    up += at.up * weight
    sum += weight
  }
  return { along: along / sum, up: up / sum }
}

function shipAt(t) {
  const brake = brakeAt(t)
  const along = REST - BACK + (t < WAKE_FOR ? brake.along : CREEP * (t - WAKE_FOR))
  ship.x = mid.x + fx * along
  ship.y = mid.y + UP + (t < WAKE_FOR ? brake.up : Math.sin(t * 1.7) * 0.05)
  ship.z = mid.z + fz * along
  return ship
}

const bankAt = (t) => BANKED * (1 - ease(...LEVEL_OUT, t)) + ROCK * Math.sin(t * 1.4)

// `ahead`, `right` and `up` in meters from where his camera turns, as a place on the map.
function fromPivot(at, ahead, right, up) {
  const along = PIVOT_AHEAD + ahead
  return {
    x: at.x + fx * along + rx * right,
    y: at.y - PIVOT_DOWN + up,
    z: at.z + fz * along + rz * right,
  }
}

function turnedAt(t) {
  let i = 0
  while (i < MOVES.length - 2 && t > MOVES[i + 1][0]) i++
  const [from, turnA, tiltA] = MOVES[i]
  const [to, turnB, tiltB] = MOVES[i + 1]
  const k = ease(from, to, t)
  return { turn: mix(turnA, turnB, k), tilt: mix(tiltA, tiltB, k) }
}

// Fills `heli` (introFlight.js) with where he hangs and what his camera is turned to.
export function hover(t, heli) {
  const at = shipAt(t)
  const { turn, tilt } = turnedAt(t)
  const p = fromPivot(at, Math.cos(turn) * Math.cos(tilt) * 30, Math.sin(turn) * Math.cos(tilt) * 30, -Math.sin(tilt) * 30)
  heli.x = at.x
  heli.y = at.y
  heli.z = at.z
  heli.yaw = yaw
  heli.speed = CREEP
  heli.onLens = t
  heli.bank = bankAt(t)
  heli.nose = t < WAKE_FOR ? -flareAt(t) : 0
  heli.watch = watch.set(p.x, p.y, p.z)
}

// The first two shots.
export function closeShot(t) {
  const wake = t < WAKE_FOR
  const [start, end] = wake ? [WAKE_FROM, WAKE_TO] : [LOOK_FROM, LOOK_TO]
  const u = clamp(wake ? t / WAKE_FOR : (t - WAKE_FOR) / LOOK_FOR, 0, 1)
  // It never quite stops, so the shot is moving when it cuts in and out.
  const k = ease(-0.1, 1.1, u)
  const at = shipAt(t)
  const push = wake ? 0 : ease(...PUSH, t - WAKE_FOR)
  const q = (i) => mix(mix(start[i], end[i], k), PUSH_TO[i], push)
  // In the second shot we hang from him: his lean swings his camera to the side, and this close that would show. By the
  // time it stares at us, it is dead centre.
  const lean = wake ? 0 : bankAt(t)
  const right = PIVOT_DOWN * Math.sin(lean)
  const up = PIVOT_DOWN * (1 - Math.cos(lean))
  const off = wake ? 1 : 1 - ease(...CENTRED, t - WAKE_FOR)
  let from = fromPivot(at, q(0), q(1) + right, q(2) + up)
  let to = fromPivot(at, q(3) * off, q(4) * off + right, q(5) * off + up)
  if (wake) {
    const rest = { x: mid.x + fx * (REST - BACK), y: mid.y + UP, z: mid.z + fz * (REST - BACK) }
    const seen = followAt(t)
    from = fromPivot(rest, q(0), q(1), q(2))
    to = fromPivot(rest, q(3) + seen.along, q(4), q(5) + seen.up * 0.9)
  }
  return {
    ...from,
    lx: to.x,
    ly: to.y,
    lz: to.z,
    fov: q(6),
    roll: q(7),
    tilt: 0,
  }
}

// For the grid mirrored in his lens (gridInLens.js): the way from the glass to us as the second shot ends, and the place
// on the grid that the view through it looks at.
export function glassView() {
  const { turn } = turnedAt(WATCH_FOR)
  const glass = fromPivot(shipAt(WATCH_FOR), Math.cos(turn) * GLASS, Math.sin(turn) * GLASS, 0)
  const us = closeShot(WATCH_FOR - 1e-3)
  return {
    axis: new THREE.Vector3(us.x - glass.x, us.y - glass.y, us.z - glass.z).normalize(),
    grid: new THREE.Vector3(mid.x - fx * GRID_SHORT, mid.y + GRID_UP, mid.z - fz * GRID_SHORT),
  }
}

// How far out of focus the view through the lens is.
export function softness(t) {
  const u = (t - WATCH_FOR) / LENS_FOR
  if (u < 0 || u >= 1) return 0
  return SOFT * (1 - clamp(u / FOCUS[1], 0, 1)) ** 2
}

// The wind from his blades shakes the camera a little in all three shots, coming and going in gusts. Turns `camera`, once
// it is in place, by a share of the picture's height, so it looks the same however far each shot is zoomed in.
export function bladeWind(camera, t) {
  const gust = 0.75 + 0.25 * Math.sin(t * 2.3 + 0.6) * Math.sin(t * 1.1 + 1)
  const size = THREE.MathUtils.degToRad(camera.fov) * WIND * gust * (settings.shake / 100) * motionShare()
  const wave = (rate, from) => Math.sin(t * rate + from)
  camera.rotateY((wave(19, 0.7) * 0.5 + wave(31, 2.1) * 0.3 + wave(47, 0.2) * 0.2) * size)
  camera.rotateX((wave(23, 1.8) * 0.5 + wave(37, 0.4) * 0.3 + wave(53, 1.3) * 0.2) * size)
  camera.rotateZ((wave(17, 2.6) * 0.6 + wave(41, 0.9) * 0.4) * size * 0.5)
}

export function lensShot(t) {
  const u = clamp((t - WATCH_FOR) / LENS_FOR, 0, 1)
  const from = fromPivot(shipAt(t), GLASS, 0, 0)
  // Swings in from the side, a little too far, and back.
  const side = SEEK * (1 - ease(...SWING_IN, u)) - SEEK_PAST * hump(0.2, 0.55, u)
  const dx = mid.x - fx * GRID_SHORT - from.x
  const dz = mid.z - fz * GRID_SHORT - from.z
  return {
    ...from,
    lx: from.x + dx * Math.cos(side) + dz * Math.sin(side),
    ly: mid.y + GRID_UP,
    lz: from.z + dz * Math.cos(side) - dx * Math.sin(side),
    fov: mix(WIDE, TIGHT, ease(...ZOOM, u) - 0.06 * hump(0.55, 0.8, u)),
    roll: mix(-0.06, 0.05, u),
    tilt: 0,
  }
}
