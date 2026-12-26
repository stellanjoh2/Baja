// The truck in water: what lets it get there past the reset line, how water holds it, and what happens then.
// Shallow: a splash, a moment to see it, and back on the road. Deep enough to go under: the sinking scene
// (cameras/sink.js), which says when it is over.
import { SEABED_Y } from '../track/deeps.js'
import { groundFace } from '../track/groundMesh.js'
import { closest } from '../track/nearest.js'
import { heightFrom, isOffLimits, WATER_LEVEL } from '../track/terrain.js'
import { clamp } from '../track/math.js'
import { setShellSolid } from '../vehicle.js'
import { swellAt } from '../water.js'

const smooth01 = (t) => {
  const k = clamp(t, 0, 1)
  return k * k * (3 - 2 * k)
}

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
// Over the last of them water rises over the glass, and stands over all of it this long before the truck is moved.
const COVER = 0.34
const COVERED = 0.05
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
// Two tons in water, after tests that sank real cars (reviewed by McDonald and Giesbrecht, Aviat Space Environ Med
// 2013): the engine end goes down and the angle only grows, one that came in on its side or roof rights itself, air
// leaves through the trunk, and it meets the bed nose first and settles on its wheels. So: slow to start turning,
// slow to stop, never back and forth, and the pitch the one thing that keeps moving. The roof leans a little toward
// the lens, so the scene never shows its belly. Radians and seconds; the dampings are high enough to stop any rebound.
const LEAN = 0.12
const RIGHTING = 40
const RIGHTING_HOLD = 12.6
const NOSE_FROM = 0.05
const NOSE_MOST = 0.72
const NOSE_TIME = 3.8
const AIR_OUT = 2.1
const PITCHING = 7
const PITCHING_HOLD = 5.6
const TURN_HOLD = 2.5
const MOST_SPIN = 12
// It sinks this fast on the screen (m/s), and takes about 1 / SINK_GRIP seconds to get there. Both in real time, so it
// goes down at one steady speed through slow motion and out of it again. Its pose keeps time the same way.
const SINK_SPEED = 0.95
// Rolled over it has its broad side to the water and the cab still full of air, and goes down at this share of that.
const SINK_ROLLED = 0.3
// Nose down it also slides forward, the way it points: this fast at 45 degrees.
const GLIDE = 1.1
// Tires spinning at full pull it forward no faster than this (m/s on the screen): all show, hardly any go.
const PADDLE = 0.45
const SINK_GRIP = 3.5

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

// canSink(): whether the sinking scene may run. viewSide(): which of the truck's sides the lens is on, 1 for its own +X.
// splashSeconds: how long a splash is shown before the reset. pace(): how fast the world runs, under 1 in slow motion. onSplash(at, velocity, sinks) and onSink() as each starts.
export function createSinking({ body, canSink, viewSide = () => 1, pace = () => 1, splashSeconds = SPLASH_SECONDS, onSplash, onSink }) {
  // 'dry', 'splash' (shown, then reset) or 'sink' (the scene runs until finish()).
  let state = 'dry'
  let time = 0
  // Seconds under water as the player sees them, slow motion or not.
  let screen = 0
  let paced = 1
  let headed = 0
  let over = false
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
    screen = 0
    paced = 1
    headed = 0
    over = false
    if (solid) setShellSolid(body, false)
    solid = false
  }

  // Water on the body, before the world steps. drive: how hard the tires paddle, -1 to 1.
  function hold(dt, drive = 0) {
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
    const sinks = state === 'sink'
    const speed = pace()
    if (sinks && grip === HOLD_DEEP * under) {
      const q = body.rotation()
      const down = Math.max(0, 2 * (q.w * q.x - q.y * q.z))
      const slide = ((GLIDE * 1.41 * down + PADDLE * drive) * (1 - along)) / speed
      pullX += 2 * (q.x * q.z + q.w * q.y) * slide
      pullZ += (1 - 2 * (q.x * q.x + q.y * q.y)) * slide
    }
    // Slow motion begins or ends: the same speed and spin on the screen, or it would lunge as time picks up.
    const change = sinks ? paced / speed : 1
    paced = speed
    const turned = body.rotation()
    const upright = clamp((1 - 2 * (turned.x * turned.x + turned.z * turned.z)) / 0.75, 0, 1)
    const fall = (-SINK_SPEED * (SINK_ROLLED + (1 - SINK_ROLLED) * upright)) / speed
    let vy = sinks ? fall + (v.y * change - fall) * Math.exp((-SINK_GRIP / speed) * under * dt) : v.y * Math.exp(-HOLD_Y * under * dt)
    // Once the splash is over nothing throws it about, a knock on the bed included.
    if (sinks && screen > 0.6) vy = clamp(vy, (-2 * SINK_SPEED) / speed, SINK_SPEED / speed)
    body.setLinvel({ x: v.x * along + pullX, y: vy, z: v.z * along + pullZ }, true)
    body.setGravityScale(1 - (sinks ? 1 : FLOAT) * under, true)
    const w = body.angvel()
    const turn = Math.exp(-HOLD_TURN * under * dt) * Math.min(change, MOST_SPIN / Math.max(0.01, Math.hypot(w.x, w.y, w.z)))
    let x = w.x * turn
    let y = w.y * turn
    let z = w.z * turn
    if (sinks) {
      const q = body.rotation()
      const fx = 2 * (q.x * q.z + q.w * q.y)
      const fy = 2 * (q.y * q.z - q.w * q.x)
      const fz = 1 - 2 * (q.x * q.x + q.y * q.y)
      const rx = 1 - 2 * (q.y * q.y + q.z * q.z)
      const ry = 2 * (q.x * q.y + q.w * q.z)
      const rz = 2 * (q.x * q.z - q.w * q.y)
      const step = dt / speed
      screen += step * under
      // On the bed the tail comes down after the nose, and it lies as the bed has it once it is the right way up.
      const clear = clamp((p.y - floorAt(p.x, p.z) - 0.3) / 1.2, 0, 1)
      const free = under * Math.max(1 - upright, 0.35 + 0.65 * clear)
      const side = viewSide()
      // Turned this much by a spring and its damping in one step, as seen on the screen.
      const push = (off, rate, spring, hold) => ((spring * off) / speed - hold * rate) * step * free
      // How far it has rolled about its own length: 0 upright, positive with +X up.
      const rolled = Math.atan2(ry, 1 - 2 * (q.x * q.x + q.z * q.z))
      const roll = push(clamp(-LEAN * side - rolled, -1.2, 1.2), x * fx + y * fy + z * fz, RIGHTING, RIGHTING_HOLD)
      // Positive about the truck's own x is nose down.
      const nose = -(NOSE_FROM + (NOSE_MOST - NOSE_FROM) * smooth01(screen / NOSE_TIME)) * clear
      const dive = push(clamp(Math.asin(clamp(fy, -1, 1)) - nose, -0.9, 0.9), x * rx + y * ry + z * rz, PITCHING, PITCHING_HOLD)
      const swing = push(0, y, 0, TURN_HOLD)
      x += rx * dive + fx * roll
      y += ry * dive + fy * roll + swing
      z += rz * dive + fz * roll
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
    return time >= splashSeconds ? 'Splashdown' : 'wait'
  }

  return {
    step,
    hold,
    reset,
    // The scene has played out.
    finish() { over = true },
    // Seconds since the last big air left the cab, as seen on the screen. Negative before.
    get aired() { return state === 'sink' ? screen - AIR_OUT : -1 },
    get wet() { return state !== 'dry' },
    // How far the water has risen over the glass before a splash ends in the reset, 0 to 1.
    get covering() { return state === 'splash' ? clamp((time - splashSeconds + COVER + COVERED) / COVER, 0, 1) : 0 },
    get sinking() { return state === 'sink' },
  }
}
