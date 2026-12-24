// One truck's pit stop, from rolling in to driving off: it stops in its box in front of the tent, facing the way the
// race goes. It is steered along a curve and then held in place, but it stays on its own wheels and springs all the
// time, so it always stands on the ground as it does when it drives. The same for the player and the rivals.
// Tested by scripts/pit.test.mjs.
import { framePoint } from '../track.js'
import { clamp } from '../track/math.js'
import { BOX_LAT, boxPose, toFrame } from './bays.js'
import { DOUSE } from './crewMoves.js'

// Seconds the crew has, from the truck standing still to driving off: first the fire, then the wheels. Without a fire the clock starts at DOUSE,
// so everyone goes straight to the wheels.
export const WORK = DOUSE + 5
// It leaves on its own engine, tires and springs, so it squats and gathers speed as in any standing start. The throttle
// goes from GAS_FROM to the floor in GAS_RISE seconds, and the driver has the truck back at LAUNCH m/s, or after
// LAUNCH_MOST seconds if something is in the way.
const LAUNCH = 7.5
const LAUNCH_MOST = 2.5
const GAS_FROM = 0.15
const GAS_RISE = 0.45
// Waits no longer than this (s) for a truck in the box ahead.
const PATIENCE = 5.5
// On the way in it never goes further toward the tents than this past its box (m).
const OVER = 0.5
// The most it is pulled back into line (m/s).
const PULL = 24
const ROLLING = { steer: 0, throttle: 0, brake: 0, pitch: 0, handbrake: false, nitro: 0, steady: true }
// held: hold() below moves the truck and keeps it in place, so the tires must not.
const PULLED = { ...ROLLING, held: true }
const STANDING = { ...PULLED, handbrake: true }

const smooth = (t) => {
  const u = clamp(t, 0, 1)
  return u * u * (3 - 2 * u)
}
const turnTo = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from))
const yawOf = (q) => Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y))

// on: start, work (the truck stands), done (the crew is, and it drives off), free(): whether the way ahead is, and
// steady(): whether it launches on a rival's stiffer springs. All optional.
export function createPitStop(body, vehicle, on = {}) {
  // null, 'in', 'work' or 'go'.
  let stage = null
  let time = 0
  let rollIn = 1
  let box = null
  let index = 0
  let fire = true
  let pedals = STANDING
  const from = { x: 0, z: 0, vx: 0, vz: 0, yaw: 0, l: 0 }

  function start(bay, burning = true) {
    index = bay
    fire = burning
    box = boxPose(bay)
    const p = body.translation()
    const v = body.linvel()
    from.x = p.x
    from.z = p.z
    from.l = toFrame(p.x, p.z).l
    from.yaw = yawOf(body.rotation())
    const far = Math.hypot(box.x - p.x, box.z - p.z)
    const speed = Math.hypot(v.x, v.z)
    rollIn = clamp((far * 1.7) / Math.max(speed, 7), 0.7, 1.5)
    // A fast truck would swing wide of its box before it came back.
    const calm = Math.min(rollIn, (far * 1.6) / Math.max(speed, 0.1))
    from.vx = v.x * calm
    from.vz = v.z * calm
    stage = 'in'
    time = 0
    pedals = STANDING
    on.start?.(index)
  }

  // Sends the truck to (x, z) and yaw by the end of this step. Up and down, dive and sway stay with the springs.
  function hold(dt, x, z, yaw) {
    const p = body.translation()
    const v = body.linvel()
    const w = body.angvel()
    let vx = (x - p.x) / dt
    let vz = (z - p.z) / dt
    const cut = Math.min(1, PULL / Math.max(Math.hypot(vx, vz), 1e-6))
    vx *= cut
    vz *= cut
    body.setLinvel({ x: vx, y: v.y, z: vz }, true)
    body.setAngvel({ x: w.x, y: clamp(turnTo(yawOf(body.rotation()), yaw) / dt, -5, 5), z: w.z }, true)
  }

  // Curves in from where it was, the way it was going, and ends in the box along the road.
  function stepIn(dt) {
    const u = clamp(time / rollIn, 0, 1)
    const uu = u * u
    const h1 = 2 * uu * u - 3 * uu + 1
    const h2 = uu * u - 2 * uu + u
    const h3 = 1 - h1
    const h4 = uu * u - uu
    const push = 4
    let x = from.x * h1 + from.vx * h2 + box.x * h3 + Math.sin(box.yaw) * push * h4
    let z = from.z * h1 + from.vz * h2 + box.z * h3 + Math.cos(box.yaw) * push * h4
    const at = toFrame(x, z)
    const most = Math.min(BOX_LAT - OVER, from.l)
    if (at.l < most) ({ x, z } = framePoint(at.f, most))
    hold(dt, x, z, from.yaw + turnTo(from.yaw, box.yaw) * smooth(u * 1.15))
    if (u < 1) return
    stage = 'work'
    time = fire ? 0 : DOUSE
    on.work?.(index)
  }

  function stepWork(dt) {
    hold(dt, box.x, box.z, box.yaw)
    if (time < WORK || (time < WORK + PATIENCE && on.free && !on.free())) return
    stage = 'go'
    time = 0
    on.done?.(index)
  }

  function stepGo(dt, steer) {
    const throttle = Math.min(1, GAS_FROM + ((1 - GAS_FROM) * time) / GAS_RISE)
    pedals = { ...ROLLING, steer, throttle, steady: on.steady?.() ?? false }
    vehicle.step(dt, pedals)
    const v = body.linvel()
    if (Math.hypot(v.x, v.z) >= LAUNCH || time > LAUNCH_MOST) stage = null
  }

  return {
    start,
    // Before world.step(). Nothing to do unless a stop is on. steer: the driver's, for driving off.
    step(dt, steer = 0) {
      if (!stage) return
      time += dt
      if (stage === 'go') return stepGo(dt, steer)
      vehicle.step(dt, stage === 'in' ? PULLED : STANDING)
      if (stage === 'in') stepIn(dt)
      else stepWork(dt)
    },
    // Broken off: a new race, or the truck put back on the road.
    cancel() { stage = null },
    get on() { return stage !== null },
    get stage() { return stage },
    // What the driver's feet do, for the engine's sound and the skidmarks.
    get pedals() { return pedals },
    get bay() { return index },
    // Whether there is a fire to put out.
    get fire() { return fire },
    // Seconds into the stage, and the work done from 0 to 1.
    get time() { return time },
    get done() { return stage === 'work' ? clamp(fire ? time / WORK : (time - DOUSE) / (WORK - DOUSE), 0, 1) : 0 },
  }
}
