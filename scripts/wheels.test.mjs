// Blows the wheels off a truck on the real ground, all round the lap: all four come off, bounce several times, get well
// away, and end up lying still, while the bare truck comes to rest on its belly.
//   node scripts/wheels.test.mjs [part parts]   (1 3, 2 3 and 3 3 side by side cover the whole lap)
import assert from 'node:assert/strict'
import RAPIER from '@dimforge/rapier3d-compat'
import * as THREE from 'three/webgpu'
import { createLooseWheels } from '../src/looseWheels.js'
import { addBridgeCollider, addGroundCollider, groundGrid, pointAtS, terrainHeight, TRACK_LENGTH, WATER_LEVEL } from '../src/track.js'
import { createTruckBody, createVehicle, placeBody, setShellSolid } from '../src/vehicle.js'

await RAPIER.init()
const DT = 1 / 60
const [part, parts] = [Number(process.argv[2] ?? 1), Number(process.argv[3] ?? 1)]
const corners = [[1, 1.45], [-1, 1.45], [1, -1.55], [-1, -1.55]].map(([x, z]) => ({ x, y: 0.56385, z, radius: 0.564, front: z > 0 }))
const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
world.timestep = DT
const { positions, indices } = groundGrid()
addGroundCollider(world, RAPIER, positions, indices)
addBridgeCollider(world, RAPIER)
const body = createTruckBody(world)
const vehicle = createVehicle(world, body, corners)
const wheel = { geometry: new THREE.CylinderGeometry(0.564, 0.564, 0.48, 16).rotateZ(Math.PI / 2), material: new THREE.MeshBasicMaterial(), scale: 1 }
let landings = 0
const loose = createLooseWheels({ world, scene: new THREE.Scene(), wheel, trucks: 1, seaAt: () => WATER_LEVEL, onBounce: () => landings++ })
const INPUT = { steer: 0, throttle: 0, brake: 0, pitch: 0, handbrake: true, nitro: 0 }

for (let s = 20 + (part - 1) * 90; s < TRACK_LENGTH; s += 90 * parts) {
  for (const speed of [0, 22]) {
    const p = pointAtS(s)
    vehicle.shedWheels(false)
    setShellSolid(body, false)
    placeBody(body, vehicle, { x: p.x, y: Math.max(p.y ?? -99, terrainHeight(p.x, p.z)) + 0.05, z: p.z, yaw: p.yaw })
    for (let t = 0; t < 0.5; t += DT) { vehicle.step(DT, INPUT); world.step() }
    const from = { ...body.translation() }
    body.setLinvel({ x: p.fx * speed, y: 0, z: p.fz * speed }, true)
    landings = 0
    loose.pop(0, body, corners, true)
    vehicle.shedWheels(true)
    setShellSolid(body, true, 0.9)
    body.setLinvel({ x: p.fx * speed * 0.45, y: 7.4, z: p.fz * speed * 0.45 }, true)
    body.setAngvel({ x: 2.2, y: 1.6, z: -3.4 }, true)
    let top = 0
    for (let t = 0; t < 16; t += DT) {
      vehicle.step(DT, INPUT)
      loose.step(DT, [])
      world.step()
      loose.sync()
      for (const w of loose.wheels) top = Math.max(top, w.body.translation().y - from.y)
    }
    const far = loose.wheels.map((w) => { const q = w.body.translation(); return Math.hypot(q.x - from.x, q.z - from.z) })
    const still = loose.wheels.filter((w) => { const v = w.body.linvel(); return Math.hypot(v.x, v.y, v.z) < 0.6 }).length
    for (const w of loose.wheels) {
      const q = w.body.translation()
      assert.ok(w.on && Number.isFinite(q.x + q.y + q.z), `s ${s}: wheel lost`)
    }
    const bv = body.linvel()
    const pace = Math.hypot(bv.x, bv.y, bv.z)
    console.log(`s ${s} at ${speed} m/s: ${landings} landings, ${far.map((f) => f.toFixed(0)).join(' ')} m away, ${top.toFixed(1)} m up, ${still} at rest, truck ${pace.toFixed(2)} m/s`)
    // Fewer where they end up in the water.
    assert.ok(landings >= 5, 'they bounce')
    assert.ok(top > 3 && top < 14, 'they fly')
    // One may come rolling back.
    assert.ok(far.filter((f) => f > 3).length >= 3, 'they get away')
    assert.ok(pace < 0.3, 'the truck lies still')
    loose.reset()
    assert.ok(loose.wheels.every((w) => !w.on && !w.body.isEnabled()))
  }
}
// Back on its wheels it stands on them again.
vehicle.shedWheels(false)
setShellSolid(body, false)
const p = pointAtS(20)
placeBody(body, vehicle, { x: p.x, y: terrainHeight(p.x, p.z) + 0.05, z: p.z, yaw: p.yaw })
for (let t = 0; t < 2; t += DT) { vehicle.step(DT, INPUT); world.step() }
assert.equal(vehicle.grounded, 4)
console.log('wheels ok')
process.exit(0)
