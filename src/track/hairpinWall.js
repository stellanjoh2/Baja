// Holds trucks off the rock face between the legs of the last hairpin before the tall bridge (hairpinStep.js), from
// the lower leg's side. From the upper leg nothing stands in the way: it is a drop.
import { markGlide } from '../softProps.js'
import { PROP_GROUPS } from '../vehicle.js'
import { hairpinBrink } from './hairpinStep.js'
import { chip } from './rockStrip.js'

// Where the face is met, in meters out from the brink: about as far as the rocks in it stand out.
const FRONT = 2.1
const THICK = 0.7
// Lower than this it is just a slope. Meters.
const LOWEST = 1.6
const ROOT = 1.4
// The blocks end this far under the brink, so that a truck going over it doesn't hang on them.
const UNDER = 0.9

let kept = null
const face = () => (kept ??= hairpinBrink().filter((p) => p.share > 0.6 && p.river < 0.5 && p.top - p.foot > LOWEST))

// Upright boxes a little inside the rock. In the prop group, like the bridges' bumpers: a hull stops against them,
// and no wheel climbs them.
export function addHairpinCollider(world, RAPIER) {
  const line = face()
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
  const EACH = 4
  for (let i = 0; i + 1 < line.length; i += EACH) {
    const [a, b] = [line[i], line[Math.min(i + EACH, line.length - 1)]]
    const low = Math.min(a.foot, b.foot) - ROOT
    const high = Math.min(a.top, b.top) - UNDER
    const at = (p) => [p.x + p.nx * (FRONT - 0.2 - THICK), p.z + p.nz * (FRONT - 0.2 - THICK)]
    const [[ax, az], [bx, bz]] = [at(a), at(b)]
    const yaw = Math.atan2(bx - ax, bz - az)
    markGlide(
      world.createCollider(
        RAPIER.ColliderDesc.cuboid(THICK, (high - low) / 2, Math.hypot(bx - ax, bz - az) / 2 + 0.1)
          .setCollisionGroups(PROP_GROUPS)
          .setTranslation((ax + bx) / 2, (high + low) / 2, (az + bz) / 2)
          .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }),
        body,
      ),
    )
  }
}

// For barrierGlide.js: trucks slide along the rock instead of being tipped over by it.
export function hairpinWallFaces() {
  const points = face().map((p) => {
    const [tx, tz] = [-p.nz, p.nx]
    return { x: p.x + p.nx * FRONT, z: p.z + p.nz * FRONT, y: p.foot, tx, tz, nx: p.nx, nz: p.nz, ax: tx, az: tz, wing: false }
  })
  return [{ solid: true, points }]
}

// Blocks of rock bulging out of the face, for cliffs.js. None reaches the brink or stands out past FRONT.
export function hairpinOutcrops() {
  const line = face()
  const rocks = []
  for (let i = 5, n = 0; i < line.length - 5; n++) {
    const p = line[i]
    const out = 1.05 + chip(n, 2) * 0.3
    rocks.push({
      x: p.x + p.nx * out,
      y: p.foot - 0.4,
      z: p.z + p.nz * out,
      width: 3.2 + chip(n, 1) * 3,
      deep: 2,
      high: (p.top - p.foot) * (0.4 + chip(n, 3) * 0.42) + 0.4,
      turn: Math.atan2(p.nx, p.nz) + (chip(n, 4) - 0.5) * 0.35,
    })
    i += 7 + Math.floor(chip(n, 5) * 12)
  }
  return rocks
}
