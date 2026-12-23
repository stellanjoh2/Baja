// Sparks where a truck touches anything solid but the ground: bridge walls, parked cars, houses, rocks,
// other trucks. Wood (fences, trunks) is reported the same way but gives splinters: see scrape in juice.js.
// It only reads the contacts the physics already found, so it changes nothing about how anything
// drives. The orange and white barriers have no contacts; barrierGlide.js reports those itself.
import { isSoft, isWood } from '../softProps.js'
import { PROP_GROUPS, forEachShellContact } from '../vehicle.js'

const GROUND = 6 // RAPIER.ShapeType.TriMesh; only the ground is one
// Hits flatter than this are the truck standing on something.
const FLAT = 0.55
// As in barrierGlide.js: the push (m/s²) averaged over about 1 / RATE seconds, and what counts in full.
const RATE = 4
const FULL = 25
// Out of touch for this long (s), the next touch is a new knock.
const REARM = 0.25
// A truck skips along a wall in short taps. The sparks carry on this long (s) between them.
const LINGER = 0.2
// The hull is narrower than the visible truck. Walls with a bumper in front (the bridges) stand this
// far behind it; anything else sinks into the truck's side, so its sparks start part way out.
const TO_WALL = 0.5
const TO_SIDE = 0.3
const HEIGHT = 0.85
const NOSE = 2.2
// Two trucks rubbing: how much their speed past each other counts, compared with speed along a wall.
const TRUCK_RUB = 2

export function createBumpSparks({ world, truckBodies, preStepVel, scrape, touched }) {
  const states = new Map()
  let clock = 0

  function report(key, dt, touch) {
    let state = states.get(key)
    if (!state) states.set(key, (state = { grind: 0, at: -Infinity }))
    const gap = clock - state.at
    state.grind = Math.min(1, state.grind * Math.exp(-gap * RATE) + (touch.into * RATE) / FULL)
    state.at = clock
    touch.grind = state.grind
    touch.first = gap > REARM
    scrape(dt, touch)
  }

  // The first real touch point of a manifold, or null when the two only come close.
  function pointOf(manifold) {
    if (manifold.numSolverContacts() === 0 || Math.abs(manifold.normal().y) > FLAT) return null
    return manifold.solverContactPoint(0)
  }

  // Between two taps on the same wall.
  function linger(dt, who) {
    const state = states.get(who)
    if (!state?.last || clock - state.at > LINGER) return
    const { last } = state
    const pos = truckBodies[who].translation()
    const v = truckBodies[who].linvel()
    // Driving away from it, not along it.
    if (v.x * last.nx + v.z * last.nz > 3) return
    scrape(dt, {
      ...last, x: pos.x + last.dx, y: pos.y + HEIGHT, z: pos.z + last.dz, vx: v.x, vz: v.z,
      into: 0, grind: state.grind * Math.exp((state.at - clock) * RATE), first: false,
    })
  }

  function walls(dt, who) {
    const body = truckBodies[who]
    const hull = body.collider(0)
    let done = false
    world.contactPairsWith(hull, (other) => {
      if (done || other.shapeType() === GROUND) return
      world.contactPair(hull, other, (manifold) => {
        const point = !done && pointOf(manifold)
        if (!point) return
        done = true
        const pos = body.translation()
        const n = manifold.normal()
        const flat = Math.hypot(n.x, n.z)
        // From the thing to the truck.
        const sign = (pos.x - point.x) * n.x + (pos.z - point.z) * n.z < 0 ? -1 : 1
        const nx = (sign * n.x) / flat
        const nz = (sign * n.z) / flat
        const pre = preStepVel[who]
        const v = body.linvel()
        const out = other.collisionGroups() === PROP_GROUPS ? TO_WALL : TO_SIDE
        const x = point.x - nx * out
        const z = point.z - nz * out
        const soft = isSoft(other)
        const wood = isWood(other)
        const into = Math.max(0, (v.x - pre.x) * nx + (v.z - pre.z) * nz)
        touched(who, into, soft)
        report(who, dt, {
          x,
          y: pos.y + HEIGHT,
          z,
          nx,
          nz,
          vx: v.x,
          vz: v.z,
          into,
          soft,
          wood,
        })
        states.get(who).last = { soft, wood, nx, nz, dx: x - pos.x, dz: z - pos.z }
      })
    })
    if (!done) linger(dt, who)
  }

  function trucks(dt, i, j, manifold) {
    const point = pointOf(manifold)
    if (!point) return
    const n = manifold.normal()
    const flat = Math.hypot(n.x, n.z)
    const a = preStepVel[i]
    const b = preStepVel[j]
    const va = truckBodies[i].linvel()
    const vb = truckBodies[j].linvel()
    // What the bump changed of their speed toward each other, whichever way the normal points.
    const into = Math.abs((va.x - vb.x - a.x + b.x) * n.x + (va.z - vb.z - a.z + b.z) * n.z) / flat
    report(`${i}-${j}`, dt, {
      x: point.x,
      y: point.y,
      z: point.z,
      nx: n.x / flat,
      nz: n.z / flat,
      vx: (va.x + vb.x) / 2,
      vz: (va.z + vb.z) / 2,
      into,
      rub: Math.hypot(a.x - b.x, a.z - b.z) * TRUCK_RUB,
    })
  }

  return {
    // A fence section gives way before the truck touches it, so it is told apart: x, z is the truck.
    fence(who, speed, x, z) {
      const v = truckBodies[who].linvel()
      const flat = Math.hypot(v.x, v.z) || 1
      scrape(1 / 60, {
        x: x + (v.x / flat) * NOSE, y: truckBodies[who].translation().y + HEIGHT, z: z + (v.z / flat) * NOSE,
        nx: -v.x / flat, nz: -v.z / flat, vx: v.x, vz: v.z, into: speed, grind: 1, first: true, soft: true, wood: true,
      })
    },
    // After world.step.
    step(dt) {
      clock += dt
      for (let who = 0; who < truckBodies.length; who++) walls(dt, who)
      forEachShellContact(world, truckBodies, (i, j, manifold) => trucks(dt, i, j, manifold))
    },
  }
}
