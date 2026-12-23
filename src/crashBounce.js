// The player's truck hits something that doesn't give (a rock, a wall, a trunk, a parked car) and is thrown
// back off it: it rebounds, spins by where it was struck, dips its nose, and its tires slide for a moment.
// The physics hull is much shorter than the visible truck and has no bounce, so left alone the nose sank
// into the thing and the truck stopped dead. Here the hull's own path is looked at a few steps ahead, and
// the hit comes when the visible nose gets there. Only what the hull was about to hit counts, so nothing
// is any wider than before. Glancing and slow hits are left to the physics, and roadside barriers are
// still something to slide along unless they are hit nearly square.
// Tested by scripts/crash.test.mjs.
import RAPIER from '@dimforge/rapier3d-compat'
import { isGlide, isWood } from './softProps.js'
import { HULL_GROUPS, PROP_GROUPS } from './vehicle.js'
import { clamp } from './track/math.js'

// Speed straight into the thing (m/s): where a hit starts to throw the truck, and where it does so in full.
export const CRASH_FROM = 8
const CRASH_FULL = 28
// A shallower hit than this (sine of the angle to the surface, about 25°) glances off.
const GLANCE = 0.42
// On a barrier or bridge wall it takes this much more speed into it than along it, about 55°, and this many
// m/s: slower than that the truck is eased out along the wall.
const SQUARE = 1.4
const WALL_FROM = 12
// Speed back off it: a base, and a share of the speed that went in.
const OUT_BASE = 1.5
const OUT_SHARE = 0.2
const OUT_MOST = 8.5
// Share of the speed along the surface that is left.
const ALONG = 0.8
// Upward, m/s, from the lightest to the hardest hit.
const HOP = [0.5, 1.8]
// Spin (rad/s): the share of what the blow would give a rigid truck, the least at full speed, the most.
const SPIN_SHARE = 0.5
const SPIN_LEAST = 1.4
const SPIN_MOST = 4.4
// Mass over yaw inertia, from vehicle.js.
const MASS_OVER_YAW = 2720 / 6400
// The tail kicking up on a head-on hit (rad/s). Side on it is much less, or the truck would roll over.
const DIP = 1.1
const DIP_SIDE = 0.3
// Seconds the tires slide after the lightest and the hardest hit.
const LOOSE = [0.45, 1]
// Seconds before the next hit can throw it again.
const REARM = 0.25
// The hull (vehicle.js), and how much further the visible truck reaches past its nose and its sides.
const HULL = { x: 0.72, y: 0.32, z: 1.15 }
const HULL_AT = { y: 0.85, z: -0.05 }
const PAST_NOSE = 1.35
const PAST_SIDE = 0.5
// Flatter than this is ground to drive up, not a thing to hit.
const FLAT = 0.55

const mix = ([a, b], k) => a + (b - a) * k

export function createCrashBounce(world, body) {
  const shape = new RAPIER.Cuboid(HULL.x, HULL.y, HULL.z)
  let left = 0
  let lasts = 1
  let rest = 0

  // Not the ground, not a fence (those break, fences.js), not a bridge wall (see wall below), nothing that
  // can be knocked away.
  const solid = (other) => !isGlide(other) && other.shapeType() !== RAPIER.ShapeType.TriMesh && !(isWood(other) && other.collisionGroups() === PROP_GROUPS)
  const cast = (query, ...args) => world[query](...args, RAPIER.QueryFilterFlags.ONLY_FIXED, HULL_GROUPS, undefined, body, solid)

  // v: the speed it came with. n: flat, from the thing to the truck. off: how far to the side of the truck's
  // path it was struck. extent: from the middle of the truck to where it was struck, along that path.
  function throwBack(vehicle, v, nx, nz, off, extent) {
    const speed = Math.hypot(v.x, v.z)
    const ux = v.x / speed
    const uz = v.z / speed
    const into = -(v.x * nx + v.z * nz)
    const hard = clamp((into - CRASH_FROM) / (CRASH_FULL - CRASH_FROM), 0, 1)
    const out = Math.min(OUT_BASE + OUT_SHARE * into, OUT_MOST)
    body.setLinvel({
      x: (v.x + nx * into) * ALONG + nx * out,
      y: Math.max(v.y, mix(HOP, hard)),
      z: (v.z + nz * into) * ALONG + nz * out,
    }, true)

    const rx = ux * extent + uz * off
    const rz = uz * extent - ux * off
    const turn = (rz * nx - rx * nz) * (into + out) * MASS_OVER_YAW * SPIN_SHARE
    // Dead center it still comes round a little, the way the front wheels were turned.
    const way = Math.sign(Math.abs(turn) > 0.05 ? turn : vehicle.steerAngle) || 1
    const spin = way * Math.max(SPIN_LEAST * hard, Math.abs(turn) / (1 + Math.abs(turn) / SPIN_MOST))
    const q = body.rotation()
    const hx = 2 * (q.x * q.z + q.w * q.y)
    const hz = 1 - 2 * (q.x * q.x + q.y * q.y)
    const dip = (0.4 + 0.6 * hard) * (DIP_SIDE + (DIP - DIP_SIDE) * Math.abs(hx * nx + hz * nz))
    body.setAngvel({ x: -nz * dip, y: spin, z: nx * dip }, true)
    vehicle.knock()
    left = lasts = mix(LOOSE, hard)
    rest = REARM
    return into
  }

  return {
    // How loose the tires are after a hit, 1 right after it and 0 once they grip again.
    get loose() {
      return left / lasts
    },
    reset() {
      left = rest = 0
    },
    tick(dt) {
      left = Math.max(0, left - dt)
      rest = Math.max(0, rest - dt)
    },
    // Before world.step. Returns the hit for the sparks and sounds, or null.
    step(vehicle, dt) {
      const v = body.linvel()
      const speed = Math.hypot(v.x, v.z)
      if (rest > 0 || speed < CRASH_FROM) return null
      const pos = body.translation()
      const q = body.rotation()
      const ux = v.x / speed
      const uz = v.z / speed
      const at = place(pos, q, 0, HULL_AT.y, HULL_AT.z)
      const nose = Math.min(1, Math.abs(ux * 2 * (q.x * q.z + q.w * q.y) + uz * (1 - 2 * (q.x * q.x + q.y * q.y))))
      const past = PAST_NOSE * nose + PAST_SIDE * Math.sqrt(1 - nose * nose)
      const hit = cast('castShape', at, q, v, shape, 0, past / speed + dt, false)
      if (!hit || Math.abs(hit.normal1.y) > FLAT) return null
      const flat = Math.hypot(hit.normal1.x, hit.normal1.z)
      const nx = hit.normal1.x / flat
      const nz = hit.normal1.z / flat
      const into = -(v.x * nx + v.z * nz)
      if (into < CRASH_FROM || into < speed * GLANCE) return null

      // A wall meets the whole front; a corner or a post only part of it, and that spins the truck.
      const half = HULL.x * nose + HULL.z * Math.sqrt(1 - nose * nose)
      const reach = HULL.z + past + 3
      const meets = [-1, 1].map((side) => !!cast('castRay', new RAPIER.Ray(
        { x: at.x + uz * half * side, y: at.y, z: at.z - ux * half * side }, { x: ux, y: 0, z: uz }), reach, true))
      const p = hit.witness1
      let off = 0
      if (meets[0] !== meets[1]) off = meets[1] ? half : -half
      else if (!meets[0]) off = clamp((p.x - pos.x) * uz - (p.z - pos.z) * ux, -half, half)
      const extent = HULL.z * nose + HULL.x * Math.sqrt(1 - nose * nose) + past
      const wood = isWood(hit.collider)
      const touch = { x: p.x, y: p.y, z: p.z, nx, nz, vx: v.x, vz: v.z, into, grind: 1, first: true, collider: hit.collider, wood }
      throwBack(vehicle, v, nx, nz, off, extent)
      return touch
    },
    // The barriers and bridge walls have taken their speed off already (barrierGlide.js), so v is from
    // before that. True if the hit was square enough to throw the truck back instead.
    wall(vehicle, touch, v) {
      if (rest > 0 || touch.over || !touch.first) return false
      const into = -(v.x * touch.nx + v.z * touch.nz)
      const along = Math.abs(v.x * touch.nz - v.z * touch.nx)
      if (into < WALL_FROM || into < along * SQUARE) return false
      throwBack(vehicle, v, touch.nx, touch.nz, 0, HULL.z + PAST_NOSE)
      return true
    },
  }
}

// A spot in truck space, in the world.
function place(pos, q, x, y, z) {
  const tx = 2 * (q.y * z - q.z * y)
  const ty = 2 * (q.z * x - q.x * z)
  const tz = 2 * (q.x * y - q.y * x)
  return {
    x: pos.x + x + q.w * tx + (q.y * tz - q.z * ty),
    y: pos.y + y + q.w * ty + (q.z * tx - q.x * tz),
    z: pos.z + z + q.w * tz + (q.x * ty - q.y * tx),
  }
}
