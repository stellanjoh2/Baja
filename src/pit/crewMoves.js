// The moves of a pit crew: running out with a new wheel, changing it, and a high five. One list of numbers drives both the
// body (sampled into the crowd's clips by crowd.js) and what is in its hands (crew.js), so the two always meet.
// In the person's own space, as bodyPose.js: +z ahead, +x to their left. They keep their backs straight and stay at arm's
// length from the truck: on one knee for the gun, which brings it up to the chest, and on their feet for the wheel.
import { WHEEL_OFF, WHEEL_ON } from '../wheelGunSound.js'

// Every crew member is this size, so that hands and wheels fit. World meters for one model meter.
export const CREW_SCALE = 1.08
// The middle of a wheel over the ground, in model meters.
const HUB = 0.565 / CREW_SCALE
// A new wheel stands on their right until it is needed, and the old one lands on their left. World meters.
export const NEW_AT = { x: -0.98, z: 0.05 }
export const OLD_AT = { x: 1.5, z: -0.2 }

// Seconds into the stop: when the extinguisher runs, and when the fire is out and the other four start on the wheels.
export const SPRAY = { from: 0.35, until: 1.85 }
export const DOUSE = 2

// Then the one with the extinguisher runs over to plug the nitro hose in: when it flows, and when they pull it out.
// go: when they set off for the truck's nose. With no fire they stand by until the other four are down at the wheels, so
// one thing happens after the other.
export const FUEL = { go: DOUSE, from: DOUSE + 0.95, until: DOUSE + 4.1 }
export const FUEL_ONLY = { go: DOUSE + 0.95, from: DOUSE + 1.55, until: FUEL.until }
// The tank is full just before that, and a wave of light runs over the truck (truckSweep.js). Timed for the cuts in
// drama.js: it lights the nose in the close shot and crosses the rest in the wide one.
export const FULL = FUEL.until - 0.15

// Seconds into one person's change. They put the new wheel down first (until LAID). The gun runs from OFF and from ON.
export const LAID = 0.42
export const OFF = 0.75
const LOOSE = OFF + WHEEL_OFF.length
export const PULL = LOOSE + 0.26
export const DROP = PULL + 0.4
export const GRAB = DROP + 0.24
export const SEAT = GRAB + 0.52
export const ON = SEAT + 0.23
const TIGHT = ON + WHEEL_ON.length
export const LENGTH = TIGHT + 0.32

const KNEEL = 0.25
export const FAR = 1.12
// Where they wait with the new wheel in their arms, clear of a truck that swings in.
export const WAITING = 1.95
// How far (world meters) they stand from the wheel's middle. Closest while their hands are on it.
const NEAR = 0.76
const near = NEAR / CREW_SCALE

// Moments on the way: the old wheel clear of the truck, the new one lifted, and in front of them.
const CLEAR = PULL + 0.21
const LIFTED = GRAB + 0.16
const READY = GRAB + 0.33

const smooth = (t) => t * t * (3 - 2 * t)
// Rows of [time, ...values], eased from one to the next.
function track(rows) {
  return (t) => {
    let i = 0
    while (i < rows.length - 1 && rows[i + 1][0] <= t) i++
    const a = rows[i]
    const b = rows[Math.min(i + 1, rows.length - 1)]
    const u = b === a ? 0 : smooth(Math.max(0, Math.min(1, (t - a[0]) / (b[0] - a[0]))))
    return a.slice(1).map((v, k) => v + (b[k + 1] - v) * u)
  }
}

const back = track([[0, WAITING], [LAID, FAR], [LOOSE, FAR], [PULL, NEAR], [CLEAR, 1.12], [LIFTED, 1.12], [SEAT, NEAR], [ON, FAR]])
// Hips up and ahead, lean, twist, look, nod.
const body = track([
  [0, 0.4, 0, -0.04, 0, 0, 0], [LAID * 0.6, 0.36, 0, 0.08, -0.4, 0, 0], [LAID, 0.32, 0, 0.16, -0.3, 0, 0], [OFF, KNEEL, 0.06, 0.12, -0.35, 0.3, 0.06], [LOOSE, KNEEL, 0.06, 0.12, -0.35, 0.3, 0.06],
  [PULL, 0.35, 0.05, 0.12, 0, 0, 0], [CLEAR, 0.36, -0.05, -0.06, 0.1, 0, 0], [DROP, 0.4, -0.04, -0.04, 0.95, 0, 0],
  [GRAB, 0.32, 0, 0.16, -0.3, -0.1, 0], [LIFTED, 0.36, 0, 0, -0.45, 0, 0], [READY, 0.37, -0.02, -0.06, -0.1, 0, 0], [SEAT, 0.35, 0.05, 0.12, 0, 0, 0],
  [ON, KNEEL, 0.06, 0.12, -0.35, 0.3, 0.06], [TIGHT, KNEEL, 0.06, 0.12, -0.35, 0.3, 0.06], [LENGTH, 0.4, 0, 0, 0, 0, 0],
])
// Steps from their place, to the left and ahead: over to a wheel beside them, so that short arms reach it.
const step = track([
  [0, 0, 0], [LAID * 0.6, -0.4, -0.2], [LAID, -0.62, -0.34], [LAID + 0.06, -0.6, -0.34], [OFF, 0, 0], [CLEAR, 0, 0], [DROP, 0.22, -0.06],
  [GRAB, -0.62, -0.34], [LIFTED, -0.36, -0.06], [READY, 0, 0],
])
// Where the gun's grip is, and how it points: up (+) or down, and to the left.
const HOLSTER = [-0.33, 0.44, -0.06, -1.35, 0]
const AIM = [-0.13, HUB + 0.02, 0.36, 0, 0.17]
const gun = track([
  [0, ...HOLSTER], [LAID, ...HOLSTER], [OFF, ...AIM], [LOOSE, ...AIM], [PULL, ...HOLSTER], [SEAT, ...HOLSTER], [ON, ...AIM], [TIGHT, ...AIM], [LENGTH, ...HOLSTER],
])
// The wheel in their arms: its middle, and how it is turned to the left.
export const CARRIED = [0, 0.66, 0.5, 0]
const lay = track([[0, ...CARRIED], [LAID * 0.6, -0.7, 0.56, 0.36, -0.7], [LAID, NEW_AT.x / CREW_SCALE, HUB, NEW_AT.z / CREW_SCALE, 0]])
const old = track([[PULL, 0, HUB, near, 0], [CLEAR, 0, HUB + 0.05, 0.55, 0], [DROP, 0.62, HUB + 0.14, 0.38, 0.95]])
const fresh = track([
  [GRAB, NEW_AT.x / CREW_SCALE, HUB, NEW_AT.z / CREW_SCALE, 0], [LIFTED, -0.62, HUB + 0.1, 0.42, -0.45], [READY, 0, HUB + 0.05, 0.57, 0], [SEAT, 0, HUB, near, 0],
])
// 0: hands on the gun. 1: on a wheel.
const grip = track([[LAID, 1], [OFF - 0.06, 0], [LOOSE + 0.02, 0], [PULL - 0.02, 1], [SEAT, 1], [ON - 0.01, 0]])
const GRIP_WIDE = 0.36
const GRIP_BEHIND = 0.2

const mix = (a, b, u) => a.map((v, i) => v + (b[i] - v) * u)

function handsOnWheel([x, y, z, turn]) {
  const place = (side) => [x + Math.cos(turn) * side * GRIP_WIDE - Math.sin(turn) * GRIP_BEHIND, y - 0.05, z - Math.sin(turn) * side * GRIP_WIDE - Math.cos(turn) * GRIP_BEHIND]
  return { Left: place(1), Right: place(-1) }
}
function handsOnGun([x, y, z, up, turn], both = 1) {
  const ahead = [Math.sin(turn) * Math.cos(up), Math.sin(up), Math.cos(turn) * Math.cos(up)]
  return { Right: [x, y - 0.05, z], Left: mix([0.34, 0.5, 0.18], [x + ahead[0] * 0.13 + 0.05, y + ahead[1] * 0.13 - 0.03, z + ahead[2] * 0.13], both) }
}

const FEET = { Left: [0.2, 0.1, 0.17], Right: [-0.22, 0.1, -0.13] }
// Down on the right knee.
const KNELT = { Left: [0.21, 0.1, 0.24], Right: [-0.2, 0.11, -0.3] }
const down = track([[LAID * 0.8, 0], [OFF, 1], [LOOSE, 1], [PULL, 0], [SEAT, 0], [ON, 1], [TIGHT, 1], [LENGTH - 0.1, 0]])

const shake = (t, from, length) => (t > from && t < from + length ? 1 : 0)
const hammers = (t) => Math.max(shake(t, OFF, WHEEL_OFF.length), shake(t, ON, WHEEL_ON.length))

// One moment of the change. back: world meters from the wheel's middle. wheel: the one held, [x, y, z, turned], or null.
export function change(t) {
  const [back_] = back(t)
  const g = gun(t)
  // They only step while the gun is on the hip, so it goes along.
  const [aside, on] = step(t)
  g[0] += aside
  g[2] += on
  const jolt = hammers(t) * Math.sin(t * 95)
  g[2] += jolt * 0.012
  g[1] += jolt * 0.008
  const [holding] = grip(t)
  // From LAID to OFF the hands leave the wheel they just put down.
  const wheel = t < OFF ? lay(t) : t < GRAB ? old(t) : fresh(t)
  const onGun = handsOnGun(g, 1 - smooth(Math.max(0, Math.min(1, (t - TIGHT) / 0.2))))
  let onWheel = handsOnWheel(wheel)
  // Empty-handed from the old wheel over to the new one.
  if (t >= DROP && t < GRAB) {
    const next = handsOnWheel(fresh(GRAB))
    const u = smooth((t - DROP) / (GRAB - DROP))
    onWheel = { Left: mix(onWheel.Left, next.Left, u), Right: mix(onWheel.Right, next.Right, u) }
  }
  const [up, ahead, lean, twist, look, nod] = body(t)
  const [knelt] = down(t)
  const stepped = ([x, y, z]) => [x + aside, y, z + on]
  return {
    back: back_,
    gun: g,
    wheel: t < LAID || (t >= PULL && t < DROP) || (t >= GRAB && t < SEAT) ? wheel : null,
    pose: {
      hips: stepped([0, up + jolt * 0.003, ahead]), lean: lean + jolt * 0.012, twist, look, nod,
      feet: { Left: stepped(mix(FEET.Left, KNELT.Left, knelt)), Right: stepped(mix(FEET.Right, KNELT.Right, knelt)) },
      hands: { Left: mix(onGun.Left, onWheel.Left, holding), Right: mix(onGun.Right, onWheel.Right, holding) },
    },
  }
}

// Waiting beside the box with the new wheel, on their toes.
export const HOLD = 0.6
export function hold(t) {
  const bob = Math.sin((t / HOLD) * Math.PI * 2) * 0.014
  const wheel = [CARRIED[0], CARRIED[1] + bob, CARRIED[2], CARRIED[3]]
  return { gun: HOLSTER, wheel, pose: { hips: [0, 0.4 + bob, 0], lean: -0.04, feet: FEET, hands: handsOnWheel(wheel) } }
}

// Two of them face each other and their right hands meet once, at CLAP seconds. ahead and right: from each of them to
// where the hands meet (world meters), so they stand a little to the side of each other.
export const MEET = { ahead: 0.6, right: 0.25 }
export const FIVE = 0.95
const CLAP = 0.42
const palm = track([
  [0, -0.36, 0.5, 0.05], [0.26, -0.42, 1.08, -0.02], [CLAP, -MEET.right / CREW_SCALE, 1.17, MEET.ahead / CREW_SCALE - 0.05],
  [CLAP + 0.1, -MEET.right / CREW_SCALE, 1.15, MEET.ahead / CREW_SCALE - 0.06], [FIVE, -0.33, 0.5, 0.05],
])
const lunge = track([[0, 0.4, 0, 0, 0], [0.26, 0.38, 0, -0.06, -0.3], [CLAP, 0.42, 0.1, 0.1, 0.45], [CLAP + 0.1, 0.41, 0.1, 0.09, 0.42], [FIVE, 0.4, 0, 0, 0]])
export function highFive(t) {
  const [up, ahead, lean, twist] = lunge(t)
  return { hips: [0, up, ahead], lean, twist, look: -twist * 0.8, feet: FEET, hands: { Right: palm(t), Left: [0.36, 0.5, 0.05] } }
}

// The one with the extinguisher: the can hangs from the right hand, on the camera's side, and the horn is in the left.
// can: its handle. horn: its grip, and how it points: up and to the left.
const CAN = [-0.4, 0.62, 0.1]
const withCan = (can, horn, pose) => ({ can, horn, pose: { ...pose, hands: { Right: [can[0], can[1] - 0.03, can[2]], Left: [horn[0], horn[1] - 0.05, horn[2]] } } })

// Feet apart, leaning into it, sweeping the horn from side to side over the hood.
export const SWEEP = 0.8
export function spray(t) {
  const side = Math.sin((t / SWEEP) * Math.PI * 2)
  const jolt = Math.sin((t / SWEEP) * Math.PI * 22) * 0.006
  return withCan([CAN[0], CAN[1] + jolt, CAN[2] - 0.04], [0.12 + side * 0.06, 0.86 + jolt, 0.44, 0.3, side * 0.24], {
    hips: [0, 0.35, -0.03], lean: 0.12, twist: side * 0.16, look: -side * 0.08, feet: { Left: [0.24, 0.1, -0.22], Right: [-0.22, 0.1, 0.26] },
  })
}
// Standing by, on their toes.
export function standBy(t) {
  const bob = Math.sin((t / HOLD) * Math.PI * 2) * 0.014
  return withCan([CAN[0], CAN[1] + bob, CAN[2]], [0.2, 0.72 + bob, 0.36, 0.1, -0.15], { hips: [0, 0.4 + bob, 0], lean: 0.02, feet: FEET })
}
// Both hands on the nozzle at arm's length, one on each side, leaning in on the truck's nose, shaken by the pump. It tilts up a
// little: the hose has to drop between the arms and in front of the belly, which reaches 0.39 ahead.
export const PLUG = 0.42
export function plug(t) {
  const beat = Math.sin((t / PLUG) * Math.PI * 2)
  const horn = [0, 1.08 + beat * 0.006, 0.68, 0.3, 0]
  return {
    horn,
    pose: {
      hips: [0, 0.41 + beat * 0.008, 0.04], lean: 0.1 + beat * 0.015, nod: -0.05, feet: { Left: [0.21, 0.1, 0.2], Right: [-0.23, 0.1, -0.24] },
      hands: { Left: [0.16, horn[1] - 0.01, 0.72], Right: [-0.16, horn[1] - 0.02, 0.71] },
    },
  }
}
// The nozzle in the left hand, out to the side, with the hose leaving away from the hip.
const NOZZLE = [0.56, 0.72, 0.3, 0.35, -0.9]
const withNozzle = (horn, pose) => ({ horn, pose: { ...pose, hands: { Left: [horn[0], horn[1] - 0.05, horn[2]], ...pose.hands } } })
export const bring = () => withNozzle(NOZZLE, { lean: 0.06 })
export function waitWithNozzle(t) {
  const bob = Math.sin((t / HOLD) * Math.PI * 2) * 0.014
  return withNozzle([NOZZLE[0], NOZZLE[1] + bob, ...NOZZLE.slice(2)], { hips: [0, 0.4 + bob, 0], lean: 0.02, feet: FEET, hands: { Right: [-0.36, 0.5 + bob, 0.05] } })
}
export const fetch = () => withCan(CAN, [0.24, 0.72, 0.32, 0.5, -0.2], { lean: 0.06 })

// Laid over the running clip: arms round a wheel, and the gun on the hip.
export const carry = () => ({ gun: HOLSTER, wheel: CARRIED, pose: { lean: -0.1, hands: handsOnWheel(CARRIED) } })
export const holstered = HOLSTER

// For crowd.js: length in seconds, and what lies under it.
export const CREW_CLIPS = [
  { name: 'Change', length: LENGTH, pose: (t) => change(t).pose },
  { name: 'Hold', length: HOLD, pose: (t) => hold(t).pose },
  { name: 'HighFive', length: FIVE, pose: highFive },
  { name: 'Spray', length: SWEEP, pose: (t) => spray(t).pose },
  { name: 'StandBy', length: HOLD, pose: (t) => standBy(t).pose },
  { name: 'Plug', length: PLUG, pose: (t) => plug(t).pose },
  { name: 'WaitNozzle', length: HOLD, pose: (t) => waitWithNozzle(t).pose },
  { name: 'Bring', over: 'Run', pose: () => bring().pose },
  { name: 'Fetch', over: 'Run', pose: () => fetch().pose },
  { name: 'Carry', over: 'Run', pose: () => carry().pose },
]
