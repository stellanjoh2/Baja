// The race HUD as a pane hung loosely in front of the lens (hud.js setMotion draws it). It trails out of
// turns, floats over jumps, comes closer on nitro, and rattles when the truck hits something.
// Everything goes through springs, as the chase camera does, so nothing jumps from one place to another.
import { damp } from '../cameras/spring.js'
import { settings } from '../settings.js'
import { clamp } from '../track/math.js'
import { game } from './state.js'

// How far it goes at full lock and speed: pixels at the 1600×900 baseline, and degrees.
// Together they must stay inside --edge-x and --edge-y (hud.css), or the corners leave the screen.
const TURN_X = 17.2
const TURN_YAW = 2.5
const TURN_ROLL = 1.1
// In the air: rising holds it down, falling lets it float up. AIR_SPEED is the climb (m/s) that gives it all.
const AIR_Y = 16
const AIR_PITCH = 1.6
const AIR_SPEED = 8
// How much of the nitro zoom a big jump or landing takes back, which is the room it moves in.
const AIR_ZOOM = 0.7
// The same for a turn at full lock.
const TURN_ZOOM = 0.35
// Pixels per unit of the chase camera's landing thump, so the two drop and settle as one.
const THUMP_Y = 45
// A hard hit: first swing in pixels and degrees, then a rattle that is gone in about half a second.
const HIT_X = 5
const HIT_Y = 3
const HIT_ROLL = 0.22
const HIT_RATE = 36
const HIT_DAMP = 0.18
// Touching down after a jump: the driver's head when rammed (cameras/fps.js), on the HUD. A lurch that swings
// a couple of times, and a rattle of uneven waves on top that dies out (LAND_FADE, 1/s). Pixels and degrees.
const LAND_X = 6.5
const LAND_Y = 9
const LAND_ROLL = 0.4
const LAND_PITCH = 0.5
const LURCH_ROLL = 0.6
const LURCH_RATE = 10
const LURCH_DAMP = 0.28
const LAND_FADE = 5
// Shorter hops than this (seconds) don't count. The smallest jump gets LAND_LEAST of the shake, and one that
// comes down at LAND_HARD m/s gets all of it.
const JUMP_AIR = 0.15
const LAND_LEAST = 0.35
const LAND_HARD = 10
// Nitro zoom: quick up for the punch, slower back.
const BOOST_UP = 6.25
const BOOST_DOWN = 5
// The springs are stepped this finely, so they behave the same at any frame rate.
const STEP = 1 / 120

export function createHudMotion({ car, landCam }) {
  const { body, velocity } = car
  const turn = { v: 0, vel: 0 }
  // Hangs off the turn on a softer spring: the bank leads and the slide swings out after it.
  const slide = { v: 0, vel: 0 }
  const float = { v: 0, vel: 0 }
  const boost = { v: 0, vel: 0 }
  // One rattle in units of a full hit; x, y and roll each read their own share.
  const shakeX = { v: 0, vel: 0 }
  const shakeY = { v: 0, vel: 0 }
  // 0 on the ground, 1 in the air, eased so a skip over a ripple barely counts.
  let air = 0
  // The landing shake: its lurch, its strength fading out, the same eased in so it doesn't start with a jerk,
  // and its clock. The lurch goes the other way each time.
  const lurch = { v: 0, vel: 0 }
  let rattle = 0
  let rattleIn = 0
  let rattleT = 0
  let lurchSide = 1
  // Seconds in the air and the speed downward, as of the last frame off the ground.
  let airTime = 0
  let fall = 0

  const spring = (s, target, omega, zeta, dt) => {
    ;[s.v, s.vel] = damp(s.v, s.vel, target, omega, zeta, dt)
  }

  // The truck hit a truck, a wall or a fence. intensity is 0..1.25 as for the chase camera's kick.
  function hit(intensity, side) {
    const amount = Math.sqrt(clamp(intensity, 0, 1.25)) * settings.shake / 100
    if (!(amount > 0)) return
    // A spring kicked at this speed swings out to about 1.
    const kick = HIT_RATE * 1.27 * amount
    const cap = HIT_RATE * 1.45
    shakeX.vel = clamp(shakeX.vel + side * kick, -cap, cap)
    shakeY.vel = clamp(shakeY.vel + kick, -cap, cap)
  }

  function land(speed) {
    const amount = (LAND_LEAST + (1 - LAND_LEAST) * clamp(speed / LAND_HARD, 0, 1)) * settings.shake / 100
    rattle = Math.max(rattle, amount)
    lurchSide = -lurchSide
    // A spring kicked at this speed swings out to about 1.
    lurch.vel = lurchSide * LURCH_RATE * 1.46 * amount
  }

  // dt is real time: the HUD keeps its own pace through slow motion, like the cameras.
  function update(dt) {
    const held = game.paused
    const speed01 = clamp(car.kmh / 119, 0, 1)
    const drive = clamp((car.kmh / 3.6 - 1.4) / 7, 0, 1) * (0.45 + 0.55 * speed01)
    // The same mix of wheel and rotation as the chase camera's bank. Positive is a right turn.
    const yaw = clamp(-body.angvel().y / 1.2, -1, 1)
    const turnT = held ? 0 : clamp(car.input.steer * 0.78 + yaw * 0.22, -1, 1) * drive
    const flying = !held && car.hasLanded && car.grounded === 0 ? 1 : 0
    const climb = clamp(velocity.y / AIR_SPEED, -1, 1)
    const boostT = clamp(car.nitroVisual, 0, 1)

    if (flying) {
      airTime = car.airTime
      fall = -velocity.y
    } else if (!held) {
      // hasLanded is off when the truck was just put somewhere else.
      if (airTime > JUMP_AIR && car.hasLanded) land(fall)
      airTime = 0
    }
    rattleT += dt

    const steps = Math.max(1, Math.ceil(dt / STEP))
    const h = dt / steps
    for (let i = 0; i < steps; i++) {
      air += (flying - air) * (1 - Math.exp(-9 * h))
      spring(turn, turnT, 5, 0.8, h)
      spring(slide, turn.v, 4.2, 0.65, h)
      spring(float, climb * air, 6, 0.7, h)
      spring(boost, boostT, boostT > boost.v ? BOOST_UP : BOOST_DOWN, 0.75, h)
      spring(shakeX, 0, HIT_RATE, HIT_DAMP, h)
      // A little slower than sideways, so the rattle wanders instead of running along one line.
      spring(shakeY, 0, HIT_RATE * 0.83, HIT_DAMP, h)
      spring(lurch, 0, LURCH_RATE, LURCH_DAMP, h)
      rattle *= Math.exp(-LAND_FADE * h)
      rattleIn += (rattle - rattleIn) * (1 - Math.exp(-40 * h))
    }
    // The head cam's own waves.
    const t = rattleT
    const waveX = Math.sin(t * 47 + 0.6) * rattleIn
    const waveY = (Math.sin(t * 58) * 0.6 + Math.sin(t * 37 + 1.1) * 0.4) * rattleIn
    const waveRoll = Math.sin(t * 43 + 2) * rattleIn

    game.hud.setMotion({
      x: -slide.v * TURN_X + shakeX.v * HIT_X + waveX * LAND_X,
      y: float.v * AIR_Y - landCam.y * THUMP_Y + shakeY.v * HIT_Y + waveY * LAND_Y,
      roll: -turn.v * TURN_ROLL + shakeX.v * HIT_ROLL + lurch.v * LURCH_ROLL + waveRoll * LAND_ROLL,
      yaw: turn.v * TURN_YAW,
      pitch: float.v * AIR_PITCH + waveY * LAND_PITCH,
      boost: boost.v * (1 - Math.min(1, AIR_ZOOM * Math.min(1, float.v * float.v + rattleIn) + TURN_ZOOM * turn.v * turn.v)),
    })
  }

  return { hit, update }
}
