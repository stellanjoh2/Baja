// Blows up a truck beside cones, cacti and start barriers: near ones fly off outward and land, far ones never move, and
// a reset puts everything back. Fences and people need the browser: __baja.life.blowUp(__baja.life.player).
//   node scripts/blast.test.mjs
import assert from 'node:assert/strict'
import RAPIER from '@dimforge/rapier3d-compat'
import * as THREE from 'three/webgpu'
import { WAVE, waveAt } from '../src/blastWave.js'
import { addStartBarriers, barrierSpots } from '../src/barriers.js'
import { addCones, coneSpots } from '../src/cones.js'
import { createLooseCacti } from '../src/looseCacti.js'
import { terrainHeight } from '../src/track.js'
import { WORLD_GROUPS } from '../src/vehicle.js'

// The cone model can't load here; only its bodies matter.
process.on('unhandledRejection', () => {})
await RAPIER.init()
const DT = 1 / 60

for (const [name, kind] of Object.entries(WAVE)) {
  const at = { x: 0, y: 0, z: 0 }
  const speed = (x) => { const w = waveAt(at, { x, y: 0, z: 0 }, kind, 0); return w && Math.hypot(w.x, w.y, w.z) }
  assert.ok(speed(1) > speed(kind.reach / 2) && speed(kind.reach / 2) > speed(kind.reach - 0.1), name)
  assert.equal(speed(kind.reach + 0.1), null, name)
  assert.ok(Number.isFinite(speed(0)), name)
}

// Flat ground at the height of the spot tested, big enough for what flies off.
function trial(name, spot, make) {
  const y = terrainHeight(spot.x, spot.z)
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
  world.timestep = DT
  world.createCollider(RAPIER.ColliderDesc.cuboid(300, 1, 300).setTranslation(spot.x, y - 1.3, spot.z).setCollisionGroups(WORLD_GROUPS))
  // 3 m to the side of the row, where a truck would be.
  const [ox, oz] = [Math.cos(spot.yaw) * 3, -Math.sin(spot.yaw) * 3]
  const from = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(spot.x + ox, y - 50, spot.z + oz))
  const { prop, bodies, reach } = make(world, y)
  const start = bodies.map((b) => ({ ...b.translation() }))
  const at = { x: spot.x + ox, y, z: spot.z + oz }
  prop.blast(at, from)
  let top = 0
  for (let t = 0; t < 6; t += DT) {
    world.step()
    prop.hit?.([from])
    bodies.forEach((b, i) => { if (b.isEnabled()) top = Math.max(top, b.translation().y - start[i].y) })
  }
  let near = 0, flew = 0
  bodies.forEach((b, i) => {
    const s = start[i]
    const far = Math.hypot(s.x - at.x, s.y - at.y, s.z - at.z)
    if (far > reach * 0.6) return
    near++
    const p = b.translation()
    assert.ok(Number.isFinite(p.x + p.y + p.z), name)
    const out = ((p.x - s.x) * (s.x - at.x) + (p.z - s.z) * (s.z - at.z)) / Math.hypot(s.x - at.x, s.z - at.z)
    assert.ok(out > 0.3, `${name} ${i} went outward (${out.toFixed(1)} m)`)
    flew = Math.max(flew, out)
  })
  assert.ok(near > 0, name)
  prop.reset()
  bodies.forEach((b, i) => {
    const p = b.translation()
    assert.ok(Math.hypot(p.x - start[i].x, p.y - start[i].y, p.z - start[i].z) < 1e-3, `${name} ${i} back in place`)
  })
  console.log(`${name}: ${near} close by, up to ${flew.toFixed(0)} m away and ${top.toFixed(1)} m up`)
}

const bodiesOf = (world) => { const all = []; world.forEachRigidBody((b) => { if (b.isDynamic()) all.push(b) }); return all }
trial('cones', coneSpots()[3], (world) => {
  const prop = addCones(world, new THREE.Scene(), RAPIER)
  return { prop, bodies: bodiesOf(world), reach: WAVE.cones.reach }
})
trial('start barriers', barrierSpots()[8], (world) => {
  const prop = addStartBarriers(world, new THREE.Scene(), RAPIER)
  return { prop, bodies: bodiesOf(world), reach: WAVE.gates.reach }
})
const here = coneSpots()[3]
trial('cacti', here, (world, y) => {
  const prop = createLooseCacti(world, RAPIER, new THREE.Scene())
  const mesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.85, 0.85, 1.4, 16, 5).translate(0, 0.7, 0), new THREE.MeshBasicMaterial(), 2)
  mesh.setMatrixAt(0, new THREE.Matrix4().makeTranslation(here.x, y, here.z))
  mesh.setMatrixAt(1, new THREE.Matrix4().makeTranslation(here.x + 40, y, here.z))
  prop.add([[mesh]])
  const bodies = prop.cacti.map((c) => c.body)
  const { blast } = prop
  prop.blast = (...a) => { blast(...a); assert.ok(prop.cacti[0].loose && !prop.cacti[1].loose, 'only the near cactus') }
  return { prop, bodies, reach: WAVE.cacti.reach }
})
console.log('blast ok')
process.exit(0)
