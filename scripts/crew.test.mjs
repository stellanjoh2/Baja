// The pit crew at work (src/pit/crew.js) without a picture: the fire is put out before anyone touches a wheel, every truck wheel comes off once and is back on
// before it drives, the wheel in somebody's hands meets the hub, heads stay clear of the truck, and everyone gets home.
import assert from 'node:assert/strict'
import * as THREE from 'three/webgpu'
import { BAY_FWD, boxPose, toFrame } from '../src/pit/bays.js'
import { createCrew } from '../src/pit/crew.js'
import { change, CREW_SCALE, DOUSE, FUEL, FUEL_ONLY, LAID, LENGTH, PULL, SEAT, SPRAY } from '../src/pit/crewMoves.js'
import { PIT_SOLIDS } from '../src/pit/dressing.js'
import { GAPS, GUNS } from '../src/pit/guns.js'
import { WORK } from '../src/pit/pitStop.js'
import { framePoint } from '../src/track.js'

const DT = 1 / 60
const SIZE = 1.05
assert.ok(SPRAY.until < DOUSE && GUNS.every((gun) => gun.at > DOUSE), 'fire first')
assert.ok(DOUSE + LENGTH + Math.max(...GAPS) < WORK, 'done before the truck goes')
assert.ok(GUNS.every((gun) => gun.at + gun.length < WORK))

const geometry = new THREE.CylinderGeometry(0.54, 0.54, 0.3).rotateZ(Math.PI / 2).translate(0.12, 0, 0)
const released = new Set()
const people = BAY_FWD.map((f) => [[-3.6, -25], [3.6, -25], [-2.5, -31.1], [2.5, -31.1], [5.2, -26.25]].map(([df, l]) => {
  const p = framePoint(f + df, l)
  return { x: p.x, y: 0, z: p.z, yaw: 0, face: 0 }
}))
const clips = new Set()
const finite = (...values) => assert.ok(values.every(Number.isFinite), 'numbers')
const api = {
  bays: people,
  hire: (person) => released.delete(person),
  release: (person) => released.add(person),
  act: (person, name) => clips.add(name),
  hold: (person, name, seconds) => { clips.add(name); finite(seconds) },
  pose: (person, x, y, z, yaw) => {
    finite(x, y, z, yaw)
    // Nobody runs through a workbench or a tire stack.
    const { f, l } = toFrame(x, z)
    for (const o of PIT_SOLIDS) assert.ok(Math.max(Math.abs(f - o.f) - o.hf, Math.abs(l - o.l) - o.hl) > 0.25, `through a pit prop at ${o.f} ${o.l}`)
  },
}
function rigAt(bay) {
  const pose = boxPose(bay)
  const model = new THREE.Group()
  model.position.set(pose.x, pose.y, pose.z)
  model.rotation.y = pose.yaw
  const wheels = {}
  for (const [name, x, z] of [['FL', 1, 1.45], ['FR', -1, 1.45], ['RL', 1, -1.55], ['RR', -1, -1.55]]) {
    const wheel = new THREE.Object3D()
    wheel.position.set(x, 0.565, z)
    wheel.rotation.x = 0.7
    wheel.scale.setScalar(SIZE)
    model.add(wheel)
    wheels[name] = { wheel }
  }
  return { model, wheels }
}
const isOn = (part) => part.wheel.scale.x === SIZE

for (let bay = 0; bay < 4; bay++) {
  // In good time, and late: the truck is there first.
  for (const notice of [3, 0.1]) {
    const scene = new THREE.Scene()
    const crew = createCrew(api, scene, { geometry, material: new THREE.MeshBasicMaterial(), scale: SIZE })
    const guns = scene.getObjectByName('PitGuns')
    const loose = scene.getObjectByName('PitWheels')
    const rig = rigAt(bay)
    const toTruck = new THREE.Matrix4()
    rig.model.updateMatrixWorld(true)
    toTruck.copy(rig.model.matrixWorld).invert()
    const head = new THREE.Vector3()
    const nozzle = scene.getObjectByName('PitNozzles')
    const at = new THREE.Matrix4()
    const tip = new THREE.Vector3()
    for (let t = 0; t < notice; t += DT) {
      crew.ready(bay)
      crew.update(DT)
    }
    assert.equal(guns.count, 4)
    assert.equal(loose.count, 4)
    crew.work(bay, rig)
    const off = [0, 0, 0, 0]
    let sprayed = 0
    let pumped = 0
    const hood = new THREE.Vector3(0, 1.6, 1.35).applyMatrix4(rig.model.matrixWorld)
    let most = 0
    for (let t = DT; t < WORK - 0.001; t += DT) {
      crew.update(DT)
      const jet = crew.jet(bay)
      if (jet) {
        sprayed += DT
        assert.ok(t < DOUSE && Object.values(rig.wheels).every(isOn), 'fire first')
        // Straight along the jet, how far it misses the middle of the hood.
        const way = new THREE.Vector3(jet.dx, jet.dy, jet.dz)
        const to = hood.clone().sub(jet)
        const along = to.dot(way)
        assert.ok(along > 1.5 && along < 3.5 && to.addScaledVector(way, -along).length() < 1.1, 'at the hood')
      }
      // The nitro hose: its nozzle is in the truck's nose for as long as the liquid runs.
      if (t > FUEL.from + 0.1 && t < FUEL.until - 0.05) {
        nozzle.getMatrixAt(0, at)
        tip.set(0, 0, 0.3).applyMatrix4(at).applyMatrix4(toTruck)
        assert.ok(tip.z > 2.2 && tip.z < 2.55 && Math.abs(tip.x) < 0.95 && tip.y > 1.1 && tip.y < 1.7, `nozzle at ${tip.toArray().map((v) => v.toFixed(2))}`)
        pumped += DT
      }
      Object.values(rig.wheels).forEach((part, i) => {
        if (!isOn(part)) off[i] += DT
      })
      most = Math.max(most, loose.count)
      // The face is about 0.4 m ahead of a person's middle. Nobody's comes within reach of the truck's side.
      for (const person of people[bay]) {
        head.set(person.wx + Math.sin(person.wyaw) * 0.4, 0, person.wz + Math.cos(person.wyaw) * 0.4).applyMatrix4(toTruck)
        assert.ok(Math.abs(head.x) > 1.3 || Math.abs(head.z) > 2.6, `bay ${bay}, notice ${notice}, ${t.toFixed(2)} s: a face ${Math.abs(head.x).toFixed(2)} m from the middle`)
      }
    }
    assert.ok(sprayed > 1.2, `sprayed for ${sprayed.toFixed(2)} s`)
    assert.ok(pumped > 2.9)
    // Out of the truck's way as it leaves.
    const last = people[bay][4]
    head.set(last.wx, 0, last.wz).applyMatrix4(toTruck)
    assert.ok(Math.abs(head.x) > 1.8, 'clear of the way out')
    for (const seconds of off) assert.ok(Math.abs(seconds - (SEAT - PULL)) < 0.05, `off for ${seconds.toFixed(2)} s`)
    assert.ok(most <= 8)
    assert.ok(Object.values(rig.wheels).every(isOn), 'all wheels on')
    crew.done(bay)
    for (let t = 0; t < 12; t += DT) crew.update(DT)
    assert.ok(people[bay].every((person) => released.has(person)), 'home again')
    assert.ok(!guns.visible && !loose.visible)

    // Broken off halfway, as by a restart: the truck gets its wheels back.
    crew.ready(bay)
    crew.work(bay, rig)
    for (let t = 0; t < DOUSE + (PULL + SEAT) / 2; t += DT) crew.update(DT)
    assert.ok(!Object.values(rig.wheels).every(isOn))
    crew.reset()
    assert.ok(Object.values(rig.wheels).every(isOn))
  }
}
// Nothing burns: no extinguisher, the wheels start at once, and the nitro waits for all four to be at them.
for (const notice of [2, 0.1]) {
  const scene = new THREE.Scene()
  const crew = createCrew(api, scene, { geometry, material: new THREE.MeshBasicMaterial(), scale: SIZE })
  const rig = rigAt(0)
  for (let t = 0; t < notice; t += DT) { crew.ready(0, false); crew.update(DT) }
  assert.equal(scene.getObjectByName('PitCans').count, 0)
  crew.work(0, rig, DOUSE)
  let offAt = null
  const nitro = people[0][4]
  let from = null
  let wentAt = null
  let thereAt = null
  for (let t = DOUSE + DT; t < WORK - 0.001; t += DT) {
    crew.update(DT)
    assert.ok(!crew.jet(0), 'nothing to put out')
    if (thereAt === null && people[0].slice(0, 4).every((person) => person.there)) thereAt = t - DOUSE
    if (t < FUEL_ONLY.go) from = { x: nitro.wx, z: nitro.wz }
    else if (wentAt === null && Math.hypot(nitro.wx - from.x, nitro.wz - from.z) > 0.2) wentAt = t - DOUSE
    if (offAt === null && !Object.values(rig.wheels).every(isOn)) offAt = t - DOUSE
  }
  console.log(`no fire, ${notice} s notice: tire crew there ${thereAt.toFixed(2)} s, nitro goes ${wentAt.toFixed(2)} s`)
  assert.ok(wentAt > thereAt && wentAt > LAID + Math.max(...GAPS), 'nitro after the tire crew')
  assert.ok(Math.abs(offAt - PULL) < 0.05 && Object.values(rig.wheels).every(isOn))
  crew.done(0)
  for (let t = 0; t < 12; t += DT) crew.update(DT)
  assert.ok(people[0].every((person) => released.has(person)), 'home again')
}
// The wheel in their arms is where the hub is as it comes off and as it goes on.
for (const t of [PULL, SEAT - 1e-6]) {
  const now = change(t)
  assert.ok(Math.abs(now.wheel[2] * CREW_SCALE - now.back) < 0.01 && Math.abs(now.wheel[0]) < 0.01)
}
for (const name of ['Carry', 'Hold', 'Change', 'HighFive', 'Run', 'Fetch', 'StandBy', 'Spray', 'Plug']) assert.ok(clips.has(name), name)
console.log('crew ok')
