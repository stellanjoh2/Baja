// The truck in water: what lets it get there past the reset line, how water holds it, and what happens then.
// Shallow: a splash, a moment to see it, and back on the road. Deep enough to go under: the sinking scene
// (cameras/sink.js), which says when it is over.
import { groundFace, SEABED_Y } from '../track/groundMesh.js'
import { closest } from '../track/nearest.js'
import { heightFrom, isOffLimits, WATER_LEVEL } from '../track/terrain.js'
import { clamp } from '../track/math.js'
import { setShellSolid } from '../vehicle.js'
import { swellAt } from '../water.js'

// The roof stands 2.65 m over the body's foot, which rests half a meter off the bed: in this much water the
// whole truck goes under.
export const UNDER_DEPTH = 3.2
// The tires are this far down when it counts as in the water, and there is this much of it.
const TOUCH = 0.3
const WET_DEPTH = 0.6
// Within the drivable band shallower water than this is only waded through.
const WADE_DEPTH = 1
// Seconds a splash is shown before the truck is put back.
const SPLASH_SECONDS = 1.5
// Past the reset line the truck may go on while it is this many seconds from water, and for this long.
const HEADED_SECONDS = 2.6
const HEADED_REACH = 48
const HEADED_LIMIT = 4
const HEADED_SPEED = 5
// How hard water holds the truck (per second): along, up and down, and turning. And how much of its weight it carries.
const HOLD = 1.7
// Over the deep it holds harder, or a fast truck would cross a narrow river and climb out on the far bank.
const HOLD_DEEP = 5
const HOLD_BANK = 14
// Knocked back into the shallows while going under, it is dragged out again this hard (m/s²).
const UNDERTOW = 7
// Seconds into the scene before the whole visible truck meets the ground: by then it is clear of the bank.
const SOLID_AFTER = 0.3
const HOLD_Y = 2.6
const HOLD_TURN = 1.4
const FLOAT = 0.74
// Going under, the engine pulls the nose down and it rolls a little (rad/s²).
const NOSE_DOWN = 0.75
const ROLL = 0.3

// The bed, or the ground, without the bridge decks that stand over it.
export function bedAt(x, z) {
  return heightFrom(x, z, closest(x, z))
}
// The bed as it is drawn and as the truck lands on it: its large flat faces stand off the smooth shape.
export function floorAt(x, z) {
  return groundFace(x, z)?.y ?? SEABED_Y
}
export function depthAt(x, z) {
  return WATER_LEVEL - bedAt(x, z)
}
export function seaAt(x, z) {
  return WATER_LEVEL + swellAt(x, z)
}

// Past the reset line with water ahead, before any stretch of road: let it go on and hit it.
export function headedForWater(p, v) {
  if (p.y < bedAt(p.x, p.z) - 4) return false
  if (depthAt(p.x, p.z) > WET_DEPTH) return true
  const speed = Math.hypot(v.x, v.z)
  if (speed < HEADED_SPEED) return false
  const reach = Math.min(HEADED_REACH, speed * HEADED_SECONDS)
  for (let d = 2; d <= reach; d += 2) {
    const x = p.x + (v.x / speed) * d
    const z = p.z + (v.z / speed) * d
    const bed = bedAt(x, z)
    if (WATER_LEVEL - bed > WET_DEPTH) return true
    if (!isOffLimits(x, bed, z)) return false
  }
  return false
}

// canSink(): whether the sinking scene may run. onSplash(at, velocity, sinks) and onSink() as each starts.
export function createSinking({ body, canSink, onSplash, onSink }) {
  // 'dry', 'splash' (shown, then reset) or 'sink' (the scene runs until finish()).
  let state = 'dry'
  let time = 0
  let headed = 0
  let over = false
  let roll = 1
  let solid = false

  // Will it go under before the water has stopped it?
  function sinksFrom(p, v) {
    let deep = 0
    for (let t = 0; t <= 0.8; t += 0.2) {
      deep = depthAt(p.x + (v.x / HOLD) * t, p.z + (v.z / HOLD) * t) >= UNDER_DEPTH ? deep + 1 : 0
      if (deep === 2) return true
    }
    return false
  }

  function reset() {
    state = 'dry'
    time = 0
    headed = 0
    over = false
    if (solid) setShellSolid(body, false)
    solid = false
  }

  // Water on the body, before the world steps.
  function hold(dt) {
    const p = body.translation()
    const under = clamp((seaAt(p.x, p.z) - p.y) / 2, 0, 1)
    const v = body.linvel()
    let grip = HOLD * under
    let pullX = 0
    let pullZ = 0
    if (state === 'sink' && depthAt(p.x, p.z) < UNDER_DEPTH + 0.3) {
      const dx = depthAt(p.x + 2, p.z) - depthAt(p.x - 2, p.z)
      const dz = depthAt(p.x, p.z + 2) - depthAt(p.x, p.z - 2)
      const slope = Math.hypot(dx, dz)
      if (slope > 0.05) {
        pullX = (dx / slope) * UNDERTOW * dt
        pullZ = (dz / slope) * UNDERTOW * dt
      }
    } else if (state === 'sink') {
      // Headed out of the deep again: stop it there.
      const leaving = depthAt(p.x + v.x * 0.35, p.z + v.z * 0.35) < UNDER_DEPTH
      grip = leaving ? HOLD_BANK : HOLD_DEEP * under
    }
    const along = Math.exp(-grip * dt)
    body.setLinvel({ x: v.x * along + pullX, y: v.y * Math.exp(-HOLD_Y * under * dt), z: v.z * along + pullZ }, true)
    body.setGravityScale(1 - FLOAT * under, true)
    const w = body.angvel()
    const turn = Math.exp(-HOLD_TURN * under * dt)
    let x = w.x * turn
    let y = w.y * turn
    let z = w.z * turn
    if (state === 'sink') {
      const q = body.rotation()
      const fx = 2 * (q.x * q.z + q.w * q.y)
      const fy = 2 * (q.y * q.z - q.w * q.x)
      const fz = 1 - 2 * (q.x * q.x + q.y * q.y)
      // Positive turn about the truck's own x is nose down. Eases off as it gets steep.
      const dive = NOSE_DOWN * under * clamp((fy + 0.6) / 0.4, 0, 1) * dt
      x += (1 - 2 * (q.y * q.y + q.z * q.z)) * dive + fx * ROLL * roll * under * dt
      y += 2 * (q.x * q.y + q.w * q.z) * dive + fy * ROLL * roll * under * dt
      z += 2 * (q.x * q.z - q.w * q.y) * dive + fz * ROLL * roll * under * dt
    }
    body.setAngvel({ x, y, z }, true)
  }

  // After the world's step. off: the truck is past the reset line.
  // Returns null to carry on, 'wait' to leave the truck alone, or why it goes back on the road.
  function step(dt, off) {
    const p = body.translation()
    if (state === 'dry') {
      const depth = depthAt(p.x, p.z)
      if (p.y < seaAt(p.x, p.z) - TOUCH && depth > (off ? WET_DEPTH : WADE_DEPTH)) {
        const v = body.linvel()
        const sinks = canSink() && sinksFrom(p, v)
        state = sinks ? 'sink' : 'splash'
        time = 0
        roll = Math.random() < 0.5 ? -1 : 1
        onSplash(p, v, sinks)
        if (sinks) onSink()
        return 'wait'
      }
      if (!off) {
        headed = 0
        return null
      }
      headed += dt
      return headed < HEADED_LIMIT && headedForWater(p, body.linvel()) ? 'wait' : 'Off the track'
    }
    time += dt
    if (state === 'sink') {
      if (!solid && time > SOLID_AFTER) {
        solid = true
        setShellSolid(body, true)
      }
      return over ? 'Sunk' : 'wait'
    }
    // It skidded on into deeper water.
    if (canSink() && depthAt(p.x, p.z) >= UNDER_DEPTH) {
      state = 'sink'
      onSink()
      return 'wait'
    }
    return time >= SPLASH_SECONDS ? 'Splashdown' : 'wait'
  }

  return {
    step,
    hold,
    reset,
    // The scene has played out.
    finish() { over = true },
    get wet() { return state !== 'dry' },
    get sinking() { return state === 'sink' },
  }
}
