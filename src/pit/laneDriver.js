// Drives a rival off the road to its bay and back out again. ai.js knows only the lap; the pit lane is not on it.
import { applyDrag, steerLock } from '../vehicle.js'
import { observe } from '../ai.js'
import { clamp } from '../track/math.js'
import { backOnRoad, wayIn, wayOut } from './bays.js'

const WHEELBASE = 3
// Leaving the road, along the tents, and back out (m/s).
const ENTER = 15
const APRON = 9.5
const EXIT = 19
// Waits for a truck this close ahead (m) and this near its path, but never longer than this (s).
const GAP = 9
const SIDE = 2.4
const PATIENCE = 2.5

export function createLaneDriver(racer) {
  const { body, vehicle, input, me } = racer
  let path = null
  let next = 0
  let out = false
  let waited = 0

  function go(way, leaving) {
    path = way
    next = 0
    out = leaving
    waited = 0
  }

  // The point `look` meters down the path from the truck.
  function aim(look) {
    while (next < path.length - 1) {
      const a = path[next]
      const b = path[next + 1]
      const dx = b.x - a.x
      const dz = b.z - a.z
      if ((me.x - a.x) * dx + (me.z - a.z) * dz < 0) break
      next++
    }
    let from = { x: me.x, z: me.z }
    let left = look
    for (let i = next; i < path.length; i++) {
      const far = Math.hypot(path[i].x - from.x, path[i].z - from.z)
      if (far >= left) {
        const u = left / far
        return { x: from.x + (path[i].x - from.x) * u, z: from.z + (path[i].z - from.z) * u }
      }
      left -= far
      from = path[i]
    }
    return path[path.length - 1]
  }

  function blocked(others) {
    return others.some((o) => {
      const dx = o.x - me.x
      const dz = o.z - me.z
      const along = dx * me.fwd.x + dz * me.fwd.z
      return along > 0 && along < GAP && Math.abs(dx * me.left.x + dz * me.left.z) < SIDE
    })
  }

  return {
    enter: (bay) => go(wayIn(bay), false),
    leave: (bay) => go(wayOut(bay), true),
    stop() { path = null },
    get on() { return path !== null },
    get leaving() { return path !== null && out },
    // One physics step, before world.step().
    drive(dt, others) {
      observe(body, vehicle, me)
      const v = Math.max(me.speed, 0)
      const at = aim(clamp(3.5 + v * 0.42, 4.5, 12))
      const dx = at.x - me.x
      const dz = at.z - me.z
      const reach = Math.max(Math.hypot(dx, dz), 3)
      const bend = Math.atan2(dx * me.left.x + dz * me.left.z, dx * me.fwd.x + dz * me.fwd.z)
      const wheel = Math.atan((2 * WHEELBASE * Math.sin(bend)) / reach)
      const left = path.length - next
      let target = out ? (next < 2 ? 11 : EXIT) : left > 4 ? ENTER : APRON
      target = Math.min(target, Math.max(6, 20 - Math.abs(bend) * 22))
      waited = blocked(others) ? waited + dt : 0
      if (waited > 0 && waited < PATIENCE) target = Math.min(target, 2)
      const err = target - v
      input.steer = clamp(-wheel / steerLock(v), -1, 1)
      input.throttle = err > 0 ? clamp(0.35 + err * 0.25, 0, 1) : 0
      input.brake = err < -1 && v > 2.5 ? clamp(-err * 0.2, 0.1, 1) : 0
      input.handbrake = target <= 2 && v < 2.5
      input.nitro = 0
      input.pitch = 0
      input.drift = false
      vehicle.step(dt, input)
      applyDrag(body, dt)
      body.setGravityScale(1, true)
      if (out && backOnRoad(me.x, me.z)) path = null
    },
  }
}
