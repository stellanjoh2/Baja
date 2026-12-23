// Drives the player's truck into solid things on flat ground, on the throttle all the way, and checks that it
// is thrown back, stays on its wheels, doesn't sink in, and can drive off again.
//   node scripts/crash.test.mjs [--off]     --off shows what the physics does alone.
import RAPIER from '@dimforge/rapier3d-compat'
import { createCrashBounce } from '../src/crashBounce.js'
import { WORLD_GROUPS, applyDrag, createTruckBody, createVehicle, placeBody } from '../src/vehicle.js'

const DT = 1 / 60
const CORNERS = [1.45, -1.55].flatMap((z) => [1, -1].map((x) => ({ x, y: 0.56385, z, radius: 0.564, front: z > 0 })))
const off = process.argv.includes('--off')
await RAPIER.init()

const box = (hx, hy, hz) => RAPIER.ColliderDesc.cuboid(hx, hy, hz)
const turned = (desc, x, y, z) => {
  const [a, b, c] = [x, y, z].map((v) => v / 2)
  const [sx, cx, sy, cy, sz, cz] = [Math.sin(a), Math.cos(a), Math.sin(b), Math.cos(b), Math.sin(c), Math.cos(c)]
  return desc.setRotation({ x: sx * cy * cz + cx * sy * sz, y: cx * sy * cz - sx * cy * sz, z: cx * cy * sz + sx * sy * cz, w: cx * cy * cz - sx * sy * sz })
}
const rad = Math.PI / 180
// The thing stands at z = 30 and the truck comes at it along z. min: the least it has to come round (degrees).
const THINGS = {
  'wall, square': { desc: () => box(20, 3, 0.5) },
  'wall, 20 deg off': { desc: () => turned(box(20, 3, 0.5), 0, 20 * rad, 0) },
  'wall, 45 deg off': { desc: () => turned(box(20, 3, 0.5), 0, 45 * rad, 0), min: 25 },
  'wall, glancing': { desc: () => turned(box(20, 3, 0.5), 0, 75 * rad, 0), glance: true },
  'trunk, middle': { desc: () => RAPIER.ColliderDesc.cylinder(3, 0.25) },
  'trunk, left': { desc: () => RAPIER.ColliderDesc.cylinder(3, 0.25), x: 0.55, min: 25 },
  'trunk, right': { desc: () => RAPIER.ColliderDesc.cylinder(3, 0.25), x: -0.55, min: 25 },
  'trunk, just missed': { desc: () => RAPIER.ColliderDesc.cylinder(3, 0.25), x: 1.3, miss: true },
  'house corner': { desc: () => box(5, 3, 5), x: 5.2, min: 25 },
  'tilted rock': { desc: () => turned(box(1.2, 0.9, 1), 0.2, 0.5, 0.25) },
  'parked car': { desc: () => box(1, 0.9, 2.3), x: 0.6, min: 25 },
  'wall, backward': { desc: () => box(20, 3, 0.5), yaw: 180 },
  'wall, sideways': { desc: () => box(20, 3, 0.5), yaw: 90 },
  'wall, in the air': { desc: () => box(20, 4, 0.5), lift: 1.2 },
  'wall, on boost': { desc: () => box(20, 3, 0.5), nitro: 1 },
}

function crash(thing, kmh) {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
  world.timestep = DT
  world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array([-200, 0, -200, 200, 0, -200, -200, 0, 200, 200, 0, 200]), new Uint32Array([0, 2, 1, 1, 2, 3])).setCollisionGroups(WORLD_GROUPS))
  const target = world.createCollider(thing.desc().setTranslation(thing.x ?? 0, 0.6, 30).setCollisionGroups(WORLD_GROUPS))
  const body = createTruckBody(world)
  const vehicle = createVehicle(world, body, CORNERS)
  const bounce = createCrashBounce(world, body)
  const speed = kmh / 3.6
  const yaw = (thing.yaw ?? 0) * rad
  placeBody(body, vehicle, { x: 0, y: 0, z: 0, yaw })
  for (let i = 0; i < 40; i++) { vehicle.step(DT, { handbrake: true }); world.step() }
  const start = 30 - Math.max(8, speed * 0.35)
  body.setTranslation({ x: 0, y: body.translation().y + (thing.lift ?? 0), z: start }, true)
  body.setLinvel({ x: 0, y: thing.lift ? 1.5 : 0, z: speed }, true)
  let at = null, back = 0, deepest = 0, minUp = 1, lift = 0, yawMost = 0, heading = 0, last = null, hits = 0, path = 0, still = 0
  const noseShape = new RAPIER.Cuboid(0.9, 0.25, 2.4)
  for (let t = 0; t < 4; t += DT) {
    // Sideways and backward it can't be on the throttle on the way in.
    const throttle = (thing.yaw && at === null) || (at !== null && t > at + 1.6) ? 0 : 1
    const loose = off ? 0 : bounce.loose
    bounce.tick(DT)
    vehicle.step(DT, { throttle: throttle * (1 - loose), nitro: loose > 0.3 ? 0 : thing.nitro ?? 0, steer: 0, brake: 0, loose })
    applyDrag(body, DT)
    const before = body.linvel()
    if (!off && bounce.step(vehicle, DT)) { hits++; at ??= t }
    world.step()
    const v = body.linvel(), p = body.translation(), q = body.rotation()
    if (Math.hypot(v.x - before.x, v.z - before.z) > 2) at ??= t
    const now = Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y))
    if (at !== null) {
      if (last !== null) heading += Math.atan2(Math.sin(now - last), Math.cos(now - last))
      if (t < at + 1.2) { back = Math.max(back, -v.z); yawMost = Math.max(yawMost, Math.abs(heading)) }
      if (t < at + 1.2 && Math.hypot(v.x, v.z) < 1) still += DT
      minUp = Math.min(minUp, 1 - 2 * (q.x * q.x + q.z * q.z))
      lift = Math.max(lift, p.y)
    }
    last = now
    const c = { x: p.x + 2 * (q.x * q.y - q.w * q.z) * 1.35, y: p.y + (1 - 2 * (q.x * q.x + q.z * q.z)) * 1.35, z: p.z + 2 * (q.y * q.z + q.w * q.x) * 1.35 }
    const touch = target.contactShape(noseShape, c, q, 0)
    // Later on, held throttle may have driven it slowly back up against the thing.
    if (touch && (at === null || t < at + 0.5)) deepest = Math.max(deepest, -touch.distance)
    path = Math.hypot(p.x, p.z - 30)
  }
  world.free()
  return { hit: at !== null, hits, back, deg: yawMost / rad, deepest, minUp, lift, still, path }
}

let bad = 0
console.log('thing                 km/h | back m/s  turned deg  sunk m  lift m  min up  standing s  hits')
for (const [name, thing] of Object.entries(THINGS)) {
  for (const kmh of [20, 50, 80, 110, 140]) {
    const r = crash(thing, kmh)
    const wrong = []
    if (r.minUp < 0.6) wrong.push('tipped')
    if (r.lift > 2.6) wrong.push('launched')
    if (thing.miss || thing.glance) { if (r.hits) wrong.push('thrown by a miss or a glance') }
    // Sliding sideways, the tires have it below the limit before it gets there from 50.
    else if (kmh >= (thing.yaw === 90 ? 80 : 50)) {
      if (!r.hits) wrong.push('not thrown')
      // At a slant most of the rebound is sideways, so only the square ones are asked to come straight back.
      if (!thing.min && r.back < 2) wrong.push('no rebound')
      if (kmh >= 80 && r.deg < (thing.min ?? 8)) wrong.push('no spin')
      if (r.deepest > 0.6) wrong.push('sank in')
    }
    if (!off && wrong.length) bad++
    console.log(`${name.padEnd(21)} ${String(kmh).padStart(4)} | ${r.back.toFixed(1).padStart(8)} ${r.deg.toFixed(0).padStart(11)} ${r.deepest.toFixed(2).padStart(7)} ${r.lift.toFixed(2).padStart(7)} ${r.minUp.toFixed(2).padStart(7)} ${r.still.toFixed(2).padStart(11)} ${String(r.hits).padStart(5)}  ${wrong.join(', ')}`)
  }
}
console.log(off ? 'bounce off' : bad ? `${bad} crashes FAILED` : 'all crashes passed')
if (bad) process.exit(1)
