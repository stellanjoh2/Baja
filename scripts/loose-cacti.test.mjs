// Drives trucks into cacti on flat ground: they must fly off, come to rest on the ground and stand again after a
// reset, and the truck must drive exactly as if they weren't there.
//   node scripts/loose-cacti.test.mjs
import RAPIER from '@dimforge/rapier3d-compat'
import * as THREE from 'three/webgpu'
import { createLooseCacti } from '../src/looseCacti.js'
import { WORLD_GROUPS, createTruckBody, createVehicle, placeBody } from '../src/vehicle.js'

const DT = 1 / 60
const CORNERS = [1.45, -1.55].flatMap((z) => [1, -1].map((x) => ({ x, y: 0.56385, z, radius: 0.564, front: z > 0 })))
await RAPIER.init()

// A flat pad like the prickly pears, a round one like the barrels.
const KINDS = {
  pear: () => new THREE.BoxGeometry(0.6, 1.5, 0.18, 4, 8, 1).translate(0, 0.75, 0).scale(3, 3, 3),
  barrel: () => new THREE.CylinderGeometry(0.85, 0.85, 1.4, 16, 5).translate(0, 0.7, 0),
}

function run(kind, kmh, offset, cactus = true) {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
  world.timestep = DT
  world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array([-400, 0, -400, 400, 0, -400, -400, 0, 400, 400, 0, 400]), new Uint32Array([0, 2, 1, 1, 2, 3])).setCollisionGroups(WORLD_GROUPS))
  const loose = createLooseCacti(world, RAPIER, new THREE.Scene())
  if (cactus) {
    const mesh = new THREE.InstancedMesh(KINDS[kind](), new THREE.MeshBasicMaterial(), 2)
    mesh.setMatrixAt(0, new THREE.Matrix4().makeTranslation(offset, -0.12, 30))
    mesh.setMatrixAt(1, new THREE.Matrix4().makeScale(0, 0, 0))
    loose.add([[mesh]])
  }
  const body = createTruckBody(world)
  const vehicle = createVehicle(world, body, CORNERS)
  placeBody(body, vehicle, { x: 0, y: 0, z: 0, yaw: 0 })
  for (let i = 0; i < 40; i++) { vehicle.step(DT, { handbrake: true }); world.step(); loose.hit([body]) }
  const before = loose.cacti[0]?.body.translation()
  body.setLinvel({ x: 0, y: 0, z: kmh / 3.6 }, true)
  let top = 0, rest = null, hits = 0
  const track = []
  for (let t = 0; t < 14; t += DT) {
    vehicle.step(DT, { throttle: t < 3 ? 0.5 : 0, brake: 0, steer: 0 })
    world.step()
    loose.hit([body], () => hits++)
    loose.sync()
    if (t < 3) track.push(body.translation())
    const c = loose.cacti[0]
    if (!c) continue
    top = Math.max(top, c.body.translation().y)
    if (c.loose && c.body.isSleeping()) rest ??= t
  }
  const c = loose.cacti[0]
  const at = c?.body.translation()
  loose.reset()
  return { track, count: loose.cacti.length, before, at, top, rest, hits, back: c?.body.translation(), standing: c && !c.body.isEnabled() }
}

let bad = 0
const check = (ok, text) => { if (!ok) { bad++; console.log('  FAIL', text) } }
for (const kind of Object.keys(KINDS)) {
  for (const kmh of [25, 80, 140]) {
    const r = run(kind, kmh, 0.4)
    const plain = run(kind, kmh, 0.4, false)
    const off = Math.max(...r.track.map((p, i) => Math.hypot(p.x - plain.track[i].x, p.y - plain.track[i].y, p.z - plain.track[i].z)))
    const flew = Math.hypot(r.at.x - 0.4, r.at.z - 30)
    console.log(`${kind} ${kmh} km/h: flew ${flew.toFixed(0)} m, ${r.top.toFixed(1)} m up, at rest after ${r.rest?.toFixed(1)} s at y ${r.at.y.toFixed(2)}, hits ${r.hits}, truck off by ${off.toFixed(4)} m`)
    check(r.count === 1, 'the hidden one was left out')
    check(Math.abs(r.before.y + 0.12) < 1e-4, 'stood still until hit')
    check(r.hits >= 1 && flew > 3, 'flew off')
    check(r.at.y > -0.5 && r.at.y < 4, 'lies on the ground')
    check(r.rest !== null, 'came to rest')
    check(off < 0.001, 'truck drives as if it were not there')
    check(r.standing && Math.abs(r.back.x - 0.4) < 1e-4 && Math.abs(r.back.z - 30) < 1e-4, 'stands again after a reset')
  }
  const miss = run(kind, 80, 4)
  check(miss.hits === 0 && miss.standing, 'missed ones stay')
}
console.log(bad ? `${bad} failed` : 'all cacti passed')
process.exit(bad ? 1 : 0)
