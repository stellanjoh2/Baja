// The truck's hanging parts through their whole travel: shocks stay inside their stroke, tires never touch
// an arm, a shock or the axle, and the cargo hops, stays in the bed and comes to rest.
// Run: node scripts/links.test.mjs [links|cargo]
import RAPIER from '@dimforge/rapier3d-compat'
import * as THREE from 'three'
import { createAntenna } from '../src/antenna.js'
import { createCargo } from '../src/cargo.js'
import { findLinks, poseLinks } from '../src/truckLinks.js'
import { SUSPENSION, applyDrag, createTruckBody, createVehicle, steerLock } from '../src/vehicle.js'
import { buildClearance, loadTruck, surface } from './clearance.mjs'

const only = process.argv[2]
const scene = await loadTruck()
const chassis = scene.getObjectByName('Chassis')
const named = (name) => chassis.children.find((o) => o.name === name)
let failed = 0
const expect = (ok, text) => { if (!ok) { failed++; console.log('FAIL', text) } }
const CORNERS = ['FL', 'FR', 'RL', 'RR']

if (only !== 'cargo') {
  const { wheels } = buildClearance(scene)
  const inverse = new THREE.Matrix4()
  // Points of each link in its own space.
  const links = findLinks(chassis)
  const points = new Map(links.map(({ object }) => {
    const out = []
    object.traverse((o) => { if (o.isMesh) surface(o, inverse.copy(object.matrixWorld).invert(), out, object.name) })
    const seen = new Set()
    return [object, out.filter((p) => {
      const key = `${Math.round(p.x * 80)},${Math.round(p.y * 80)},${Math.round(p.z * 80)}`
      return !seen.has(key) && seen.add(key)
    })]
  }))
  const hubs = Object.fromEntries(CORNERS.map((c) => [c, named(`Hub_${c}`)]))
  const v = new THREE.Vector3()
  // Beyond 0.6 rad only below 6 m/s: looser there.
  const worst = { depth: -1 }
  const lock = { depth: -1 }
  const stretch = {}
  const map = {}
  const LOCK = steerLock(0)
  const set = (corner, rise, steer) => {
    hubs[corner].position.copy(wheels[corner].rest)
    hubs[corner].position.y += rise
    hubs[corner].rotation.set(0, steer, 0)
  }
  function check(corner, rise, steer) {
    const w = wheels[corner]
    const c = Math.cos(steer)
    const s = Math.sin(steer)
    for (const { object } of links) {
      object.updateMatrix()
      for (const p of points.get(object)) {
        v.set(p.x, p.y, p.z).applyMatrix4(object.matrix)
        const dx = v.x - w.rest.x
        const dz = v.z - w.rest.z
        if (dx * dx + dz * dz > 0.5) continue
        const lx = dx * c - dz * s
        // The disc and spokes in the middle are where the hub sits; only the tire and rim edge count.
        if (lx < w.minX || lx > w.maxX) continue
        const r = Math.hypot(v.y - w.rest.y - rise, dx * s + dz * c)
        // The rim is open on this side: the arms reach inside it.
        if (r < 0.3) continue
        // How far in: from the tread or from the side, whichever is nearer.
        const depth = Math.min(r - 0.3, (w.bins.get(Math.round(lx / 0.01)) ?? 0) - r, lx - w.minX, w.maxX - lx)
        if (process.env.MAP && depth > 0) (map[`${rise.toFixed(2)} ${steer.toFixed(2)}`] ??= {})[object.name] = Math.max((map[`${rise.toFixed(2)} ${steer.toFixed(2)}`] ?? {})[object.name] ?? 0, +(depth * 100).toFixed(1))
        const w0 = Math.abs(steer) > 0.6 ? lock : worst
        if (depth > w0.depth) Object.assign(w0, { depth, part: object.name, corner, rise, steer })
      }
    }
  }
  for (let rise = -SUSPENSION.maxDroop; rise <= SUSPENSION.maxSqueeze + 1e-6; rise += 0.059) {
    for (let k = -4; k <= 4; k++) {
      const steer = (k / 4) * LOCK
      if (rise > SUSPENSION.tireRoom(steer)) continue
      // The other rear wheel does the opposite, which tilts the axle the most.
      set('FL', rise, steer); set('FR', rise, steer); set('RL', rise, 0); set('RR', -rise, 0)
      poseLinks(links)
      check('FL', rise, steer); check('FR', rise, steer)
      if (k === 0) { check('RL', rise, 0); check('RR', -rise, 0) }
      for (const link of links) {
        const { object, a, b } = link
        const end = (e) => e.point.clone().multiply(e.host.scale).applyQuaternion(e.host.quaternion).add(e.host.position)
        const length = end(a).distanceTo(end(b))
        const at = (stretch[object.name] ??= { min: 9, max: 0, rest: link.len })
        at.min = Math.min(at.min, length)
        at.max = Math.max(at.max, length)
      }
    }
  }
  if (process.env.MAP) console.log(map)

  // The exhaust hangs over the rear axle: room between them with both or either wheel fully up.
  const pipes = new Map()
  const cell = (p) => `${Math.round(p.x / 0.02)},${Math.round(p.z / 0.02)}`
  for (const side of ['L', 'R']) {
    const out = []
    named(`Exhaust_${side}`).traverse((o) => { if (o.isMesh) surface(o, chassis.matrixWorld.clone().invert(), out, 'exhaust') })
    for (const p of out) pipes.set(cell(p), Math.min(pipes.get(cell(p)) ?? 9, p.y))
  }
  let room = { gap: 9 }
  const up = SUSPENSION.maxSqueeze
  for (const [l, r] of [[up, up], [up, -SUSPENSION.maxDroop], [-SUSPENSION.maxDroop, up]]) {
    set('RL', l, 0); set('RR', r, 0)
    poseLinks(links)
    for (const { object } of links) {
      if (!/RearAxle|Link_R._(Trail|Upper)|Drive/.test(object.name)) continue
      object.updateMatrix()
      for (const p of points.get(object)) {
        v.set(p.x, p.y, p.z).applyMatrix4(object.matrix)
        const gap = (pipes.get(cell(v)) ?? 9) - v.y
        if (gap < room.gap) room = { gap, part: object.name, at: v.toArray().map((n) => n.toFixed(2)).join(' ') }
      }
    }
  }
  console.log(`exhaust to rear axle: ${(room.gap * 100).toFixed(1)} cm (${room.part}, ${room.at})`)
  expect(pipes.size > 50 && room.gap > 0, 'the rear axle hits the exhaust')
  for (const [name, w, limit] of [['driving', worst, 0.01], ['parking lock', lock, 0.03]]) {
    const text = `${w.depth > 0 ? 'overlap' : 'gap'} ${(Math.abs(w.depth) * 100).toFixed(1)} cm (${w.part}, ${w.corner}, rise ${w.rise?.toFixed(2)}, steer ${w.steer?.toFixed(2)})`
    console.log(`tire to moving part, ${name}: ${text}`)
    expect(w.depth < limit, `${name}: ${text}`)
  }
  for (const [name, { min, max, rest }] of Object.entries(stretch)) {
    if (/L_|RearAxle|Drive/.test(name)) console.log(name.padEnd(22), `${min.toFixed(2)}–${max.toFixed(2)} m, modelled ${rest.toFixed(2)}`)
    if (!name.endsWith('ShockShaft')) continue
    const shaft = 0.58
    expect(shaft < min, `${name} pokes out of the top at full squeeze`)
    expect(shaft + 0.47 > max, `${name} leaves the shock at full droop (${max.toFixed(2)} m)`)
  }
}

if (only !== 'links') {
  await RAPIER.init()
  const DT = 1 / 60
  const spots = [[1, 1.45], [-1, 1.45], [1, -1.55], [-1, -1.55]].map(([x, z]) => ({ x, y: 0.56385, z, radius: 0.564, front: z > 0 }))
  const runs = {
    'smooth road': [() => 0, 6, () => ({ throttle: 0.6 })],
    'hard stop': [() => 0, 6, (t) => (t < 3 ? { throttle: 1 } : { brake: 1 })],
    whoops: [(x, z) => (z > 15 && z < 120 ? 0.16 * Math.sin(z * 0.85) + 0.12 * Math.sin(z * 0.5 + x * 1.25) : 0), 12, (t) => (t < 6 ? { throttle: 0.8 } : { brake: 0.6 })],
    'left and right': [() => 0, 13, (t) => (t < 4 ? { throttle: 1 } : t < 8 ? { throttle: 0.6, steer: t < 6 ? 0.8 : -0.8 } : { brake: 0.6 }), 24],
    jump: [(x, z) => (z > 40 && z < 60 ? (z - 40) * 0.15 : 0), 9, (t) => (t < 5 ? { throttle: 1 } : { brake: 0.6 })],
  }
  for (const [name, [height, seconds, script, wide = 3]] of Object.entries(runs)) {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
    world.timestep = DT
    const pos = []
    const idx = []
    for (let j = 0; j <= 330; j++) for (let i = 0; i <= 20; i++) {
      pos.push((i - 10) * wide, height((i - 10) * wide, j - 30), j - 30)
      const a = j * 21 + i
      if (i < 20 && j < 330) idx.push(a, a + 21, a + 1, a + 1, a + 21, a + 22)
    }
    world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(pos), new Uint32Array(idx)))
    const body = createTruckBody(world)
    const vehicle = createVehicle(world, body, spots)
    body.setTranslation({ x: 0, y: 0.02, z: 0 }, true)
    world.propagateModifiedBodyPositionsToColliders()
    for (const o of chassis.children) if (o.name.startsWith('Cargo_')) o.userData.start ??= [o.position.clone(), o.quaternion.clone()]
    for (const o of chassis.children) if (o.userData.start) { o.position.copy(o.userData.start[0]); o.quaternion.copy(o.userData.start[1]) }
    const cargo = createCargo(chassis)
    const antenna = createAntenna(chassis)
    const lean = { back: 0, left: 0, right: 0, front: 0 }
    const top = Object.fromEntries(cargo.items.map((i) => [i.object.name, { hop: 0, tip: 0, hops: 0, up: false, left: 0, right: 0 }]))
    let deepest = -1
    for (let f = 0; f < seconds / DT; f++) {
      vehicle.step(DT, { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: 0, ...script(f * DT) })
      applyDrag(body, DT)
      world.step()
      cargo.update(DT, body)
      antenna.update(DT, body)
      const { x, z } = antenna.sway
      expect(antenna.parts.length === 4 && Number.isFinite(x + z), `${name}: the antenna is lost`)
      lean.back = Math.min(lean.back, z); lean.front = Math.max(lean.front, z)
      lean.left = Math.min(lean.left, x); lean.right = Math.max(lean.right, x)
      for (const i of cargo.items) {
        const t = top[i.object.name]
        const lift = i.off.y - (i.base?.off.y ?? 0)
        expect(Number.isFinite(i.object.position.length()), `${name}: ${i.object.name} is lost`)
        t.hop = Math.max(t.hop, lift)
        t.left = Math.min(t.left, i.off.x)
        t.right = Math.max(t.right, i.off.x)
        t.tip = Math.max(t.tip, Math.abs(i.tipX), Math.abs(i.tipZ))
        if (lift > 0.03 && !t.up) t.hops++
        t.up = lift > 0.03
      }
      // The row side by side in the bed never goes through itself or the bed sides.
      if (f % 3) continue
      const row = ['Case', 'Jerry', 'Ammo'].map((n) => new THREE.Box3().setFromObject(named(`Cargo_${n}`), true))
      const into = Math.max(-0.72 - row[0].min.x, row[0].max.x - row[1].min.x, row[1].max.x - row[2].min.x, row[2].max.x - 0.72)
      deepest = Math.max(deepest, into)
    }
    console.log(name.padEnd(12), Object.entries(top).map(([n, t]) => `${n.slice(6)} hop ${(t.hop * 100).toFixed(0)} cm ×${t.hops} tip ${(t.tip * 57.3).toFixed(0)}° slide ${(t.left * 100).toFixed(0)}/${(t.right * 100).toFixed(0)}`).join(' | '))
    console.log(' '.repeat(12), 'Antenna', Object.entries(lean).map(([way, a]) => `${way} ${Math.abs(a * 57.3).toFixed(0)}°`).join(' '))
    // Three seconds at a steady speed: it stops swinging.
    const steady = { linvel: () => v0, angvel: () => ({ x: 0, y: 0, z: 0 }), rotation: () => r0 }
    const v0 = { ...body.linvel() }
    const r0 = { ...body.rotation() }
    for (let f = 0; f < 3 / DT; f++) antenna.update(DT, steady)
    expect(Math.hypot(antenna.sway.rateX, antenna.sway.rateZ, antenna.shiver.rateX, antenna.shiver.rateZ) < 0.05, `${name}: the antenna never settles`)
    expect(deepest < 0.004, `${name}: the load overlaps by ${(deepest * 100).toFixed(1)} cm`)
    if (name !== 'smooth road') for (const i of cargo.items) {
      expect(i.off.length() < 0.02, `${name}: ${i.object.name} never settles (${(i.off.length() * 100).toFixed(1)} cm)`)
    }
    world.free()
  }
}
if (failed) { console.log(`${failed} failed`); process.exit(1) }
console.log('ok')
