// Trucks driving through the puddles (puddles.js): water thrown up by the wheels, rings on the surface, the sound,
// and tires that stay wet for a while and print dark tracks on the road until those dry.
import { uniform } from 'three/tsl'
import { waterAt } from './puddles.js'
import { createPuddleSpray, DROPS, MIST, SHRED } from './puddleSpray.js'
import { createSkidmarks } from './skidmarks.js'

// Bits of water in the air at once, all trucks together.
const IN_AIR = 2600
const G = 9.8
// Speed (m/s) from which a wheel throws water, and where it throws as much as it can.
const SLOW = 1.5
const FAST = 24
// Bits of water per meter driven, from a front and a rear wheel, and puffs of mist.
const PER_METER = [11, 7]
const MIST_PER_METER = 1.5
// Meters a tire drives before it is about a third as wet.
const DRIES_OVER = 13
// Meters between two rings on the water, and seconds before the same truck can splash in anew.
const RING_EVERY = 0.7
const AGAIN = 0.35
// A wheel that moves further than this in one frame was put there (m).
const JUMP = 4

const clamp01 = (v) => Math.max(0, Math.min(1, v))
const rand = (a, b) => a + Math.random() * (b - a)

export function createPuddleSplash(scene, { trucks, puddles, juice }) {
  const time = uniform(0)
  const spray = createPuddleSpray(time, IN_AIR)
  scene.add(spray.mesh)
  const tracks = createSkidmarks(scene, trucks, { wet: true })
  const state = Array.from({ length: trucks }, () => ({
    splashed: -9,
    wheels: Array.from({ length: 4 }, () => ({ x: NaN, z: 0, wet: 0, ring: 0, inside: false })),
  }))
  const levels = [0, 0, 0, 0]
  let restAt = 0

  // out: the way from the middle of the truck to this wheel, across. force: 0 to 1.
  function throwWater(c, v, out, force, mist) {
    const late = Math.random() * 0.02
    // Most of it leaves as a sheet fanned out to the outside, the rest comes up off the tread behind.
    const sheet = Math.random() < 0.72
    // Low water goes far out and high water goes up, so the sheet has a clean edge.
    const slant = rand(0.2, 1.1)
    const hard = sheet ? rand(2, 5.6) : 0
    const side = sheet ? Math.cos(slant) * hard * (0.35 + force) : rand(-1.2, 1.2)
    const up = (sheet ? Math.sin(slant) * hard * 0.85 : rand(1.4, 4.4)) * (0.35 + 0.85 * force)
    const carry = sheet ? rand(0.35, 0.75) : rand(0.2, 0.5)
    const x = c.x - v.x * late + out.x * 0.16 + rand(-0.12, 0.12)
    const z = c.z - v.z * late + out.z * 0.16 + rand(-0.12, 0.12)
    const vx = v.x * carry + out.x * side
    const vz = v.z * carry + out.z * side
    if (mist) spray.add(time.value, x, c.y + 0.2, z, vx, up * 0.7, vz, rand(0.5, 0.95), 0.5 + force * 0.8, MIST, 2.4)
    else {
      // Slow wheels only shake off drops.
      const what = sheet && Math.random() < 0.6 * force ? SHRED : DROPS
      const size = rand(0.18, 0.4) + force * rand(0.1, 0.45)
      spray.add(time.value, x, c.y + 0.06, z, vx, up, vz, Math.min(1.1, (2 * up) / G + 0.08), size, what, 0.6)
    }
    restAt = time.value + 1.2
  }

  return {
    spray,
    tracks,
    // One truck for one frame. contacts: as for the skidmarks; each gets `water` (is it in a puddle, 0 or 1) and
    // `wet` (how wet the tire is), which the tire sound reads. player: whether it is the player's.
    drive(dt, truck, { contacts, velocity, heading, player }) {
      if (dt <= 0) return
      const own = state[truck]
      const speed = Math.hypot(velocity.x, velocity.z)
      const force = clamp01((speed - SLOW) / (FAST - SLOW))
      let fresh = 0
      contacts.forEach((c, i) => {
        const w = own.wheels[i]
        const gone = Math.hypot(c.x - w.x, c.z - w.z)
        const moved = gone < JUMP ? gone : 0
        if (!(gone < JUMP)) w.wet = 0
        w.x = c.x
        w.z = c.z
        const inside = c.grounded && waterAt(c.x, c.z) > 0
        if (inside && !w.inside) fresh++
        w.inside = inside
        w.wet = inside ? 1 : w.wet * Math.exp(-moved / DRIES_OVER)
        if (w.wet < 0.03) w.wet = 0
        c.water = inside ? 1 : 0
        c.wet = w.wet
        levels[i] = inside ? 1 : Math.min(1, w.wet * 1.25)
        if (!c.grounded || speed < SLOW || w.wet === 0) return
        // The wheels stand left and right of the heading in turn or not, so ask where this one is.
        const mid = contacts[i ^ 1]
        const across = (c.x - mid.x) * heading.z - (c.z - mid.z) * heading.x < 0 ? -1 : 1
        const flat = Math.hypot(heading.x, heading.z) || 1
        const out = { x: (heading.z / flat) * across, z: (-heading.x / flat) * across }
        if (inside) {
          let n = moved * PER_METER[c.front ? 0 : 1] * (0.4 + 0.6 * force) + Math.random()
          while ((n -= 1) >= 0) throwWater(c, velocity, out, force, false)
          if (Math.random() < moved * MIST_PER_METER * force) throwWater(c, velocity, out, force, true)
          w.ring += moved
          if (w.ring > RING_EVERY) {
            w.ring = 0
            puddles.stir(c.x, c.z, 0.45 + 0.55 * force)
          }
        } else if (Math.random() < moved * w.wet * 1.1 * force) throwWater(c, velocity, out, force * 0.35, Math.random() < 0.5)
      })
      if (fresh && speed > SLOW && time.value - own.splashed > AGAIN) {
        own.splashed = time.value
        const c = contacts.find((_, i) => own.wheels[i].inside)
        juice.puddle(speed, player ? null : c)
      }
      tracks.lay(dt, truck, { contacts, levels, heading })
    },
    // Once a frame, after every truck.
    update(dt) {
      time.value += dt
      spray.mesh.visible = time.value < restAt
      tracks.update(dt)
    },
  }
}
