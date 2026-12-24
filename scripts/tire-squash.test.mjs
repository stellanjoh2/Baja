// The drawn rubber: gives under a landing and a hard stop, settles, keeps its tread on the ground and never meets the body.
// Run: node scripts/tire-squash.test.mjs
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import * as THREE from 'three'
import RAPIER from '@dimforge/rapier3d-compat'
import { buildClearance, loadTruck } from './clearance.mjs'
import { createTires, setSquash } from '../src/tireSquash.js'
import { SUSPENSION, applyDrag, createTruckBody, createVehicle } from '../src/vehicle.js'

const DT = 1 / 60
const NAMES = ['FL', 'FR', 'RL', 'RR']
const CORNERS = [[1, 1.45], [-1, 1.45], [1, -1.55], [-1, -1.55]].map(([x, z]) => ({ x, y: 0.56385, z, radius: 0.564, front: z > 0 }))

const drop = (y, input = {}) => (t, v, b) => { if (t < 0.02) b.setTranslation({ x: 0, y, z: 0 }, true); return input }
const wavy = (x, z) => (z > 20 ? 0.16 * Math.sin(z * 0.85) + 0.12 * Math.sin(z * 0.5 + x * 1.25) : 0)
const runs = {
  standing: [0, 2, () => ({})],
  'hard stop': [0, 7, (t) => (t < 3 ? { throttle: 1 } : t < 5.5 ? { brake: 1, handbrake: false } : { handbrake: true })],
  'corner fast': [0, 6, (t, v) => ({ throttle: v < 22 ? 1 : 0.3, steer: t > 3.5 ? 1 : 0 })],
  slalom: [0, 8, (t, v) => ({ throttle: v < 18 ? 1 : 0, steer: t > 3 ? Math.sign(Math.sin((t - 3) * 4)) : 0 })],
  'brake in turn': [0, 6, (t) => (t < 3 ? { throttle: 1 } : { steer: 1, brake: t > 3.6 ? 1 : 0 })],
  'power drift': [0, 6, (t) => (t < 3 ? { throttle: 1 } : { steer: 1, throttle: 1, handbrake: t > 3.1 && t < 3.3 })],
  'bumps flat out': [1, 7, () => ({ throttle: 1 })],
  'bumps full lock': [1, 9, (t, v) => ({ throttle: v < 6 ? 0.7 : 0, steer: t > 4 ? Math.sign(Math.sin(t * 2)) : 0 })],
  'bumps brake turn': [1, 8, (t) => (t < 4 ? { throttle: 1 } : { steer: 1, brake: t % 1 < 0.5 ? 1 : 0 })],
  'drop 0.5 m': [0, 3, drop(0.5)],
  'drop 2.5 m': [0, 3, drop(2.5)],
  'drop turned': [0, 3, drop(2.5, { steer: 1 })],
}

// Room (m) between the tire and the body, round and as drawn. Each body point is moved back to where it would be if the
// tire were round.
const back = new THREE.Matrix4()
let wheels
function gap(corner, rise, steer, squash) {
  const w = wheels[corner]
  const c = Math.cos(steer)
  const s = Math.sin(steer)
  const e = back.identity().elements
  if (squash) back.copy(squash).invert()
  let least = 0.2
  let part = ''
  for (let i = 0; i < w.at.length; i += 3) {
    const dx = w.at[i]
    const y = w.at[i + 1] - rise
    const dz = w.at[i + 2]
    const x = dx * c - dz * s
    const z = dx * s + dz * c
    const px = e[0] * x + e[4] * y + e[8] * z + e[12]
    if (px < w.minX || px > w.maxX) continue
    const py = e[1] * x + e[5] * y + e[9] * z + e[13]
    const pz = e[2] * x + e[6] * y + e[10] * z + e[14]
    const far = py * py + pz * pz
    if (far > (w.radius + least) ** 2) continue
    const room = Math.sqrt(far) - (w.bins.get(Math.round(px / 0.01)) ?? 0)
    if (room < least) { least = room; part = `${corner} ${w.names[i / 3]}` }
  }
  return { least, part }
}

const failed = []
const check = (ok, what) => { if (!ok) failed.push(what) }

// One run, in a process of its own (below).
async function drive(name) {
  const [bumpy, seconds, script] = runs[name]
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
  world.timestep = DT
  ground(world, bumpy ? wavy : () => 0)
  const body = createTruckBody(world)
  const vehicle = createVehicle(world, body, CORNERS)
  body.setTranslation({ x: 0, y: 0.02, z: 0 }, true)
  world.propagateModifiedBodyPositionsToColliders()
  const tires = createTires(CORNERS.map(({ radius, front }) => ({ hub: new THREE.Object3D(), wheel: new THREE.Object3D(), radius, front })))
  const r = { flat: 0, along: 0, across: 0, end: 0, shake: 0, round: Infinity, drawn: Infinity, part: '', brakeLean: 0, broken: false }
  const frames = Math.round(seconds / DT)
  const last = [0, 0, 0, 0]
  for (let f = 0; f < frames; f++) {
    const t = f * DT
    const lv = body.linvel()
    vehicle.step(DT, { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: 0, ...script(t, Math.hypot(lv.x, lv.z), body) })
    applyDrag(body, DT)
    tires.update(DT, vehicle)
    tires.tires.forEach((tire, i) => {
      const [flat, along, across] = tire.at
      if (![flat, along, across].every(Number.isFinite)) r.broken = true
      r.flat = Math.max(r.flat, flat)
      r.along = Math.max(r.along, Math.abs(along))
      r.across = Math.max(r.across, Math.abs(across))
      if (i === 0 && name === 'hard stop' && t > 3) r.brakeLean = Math.min(r.brakeLean, along)
      r.shake += Math.abs(flat - last[i]) / seconds / 4
      last[i] = flat
      const rise = SUSPENSION.restLength - vehicle.wheelSuspensionLength(i)
      const steer = i < 2 ? vehicle.steerAngle : 0
      if (f % 2 === 0) {
        r.round = Math.min(r.round, gap(NAMES[i], rise, steer, null).least)
        const now = gap(NAMES[i], rise - tires.drop(i), steer, tire.squash)
        if (now.least < r.drawn) { r.drawn = now.least; r.part = now.part }
      }
    })
    world.step()
  }
  r.end = tires.tires[0].at[0]
  world.free()
  return r
}

if (process.argv[2]) {
  await RAPIER.init()
  wheels = buildClearance(await loadTruck()).wheels
  for (const w of Object.values(wheels)) {
    w.at = Float32Array.from(w.near.flatMap((p) => [p.x - w.rest.x, p.y - w.rest.y, p.z - w.rest.z]))
    w.names = w.near.map((p) => p.name)
  }
  for (const name of process.argv.slice(2)) console.log(JSON.stringify([name, await drive(name)]))
  process.exit(0)
}

// Four processes share the runs.
const names = Object.keys(runs)
const hands = await Promise.all([0, 1, 2, 3].map((k) => promisify(execFile)(process.execPath, [fileURLToPath(import.meta.url), ...names.filter((_, i) => i % 4 === k)])))
const seen = Object.fromEntries(hands.flatMap(({ stdout }) => stdout.trim().split('\n').map((line) => JSON.parse(line))))
console.log('run                flattest %   lean along %   across %   end %   shake %/s   room round cm   room drawn cm')
for (const name of names) {
  const r = seen[name]
  const n = (v, w) => (v * 100).toFixed(1).padStart(w)
  console.log(`${name.padEnd(17)}${n(r.flat, 12)}${n(r.along, 15)}${n(r.across, 11)}${n(r.end, 8)}${n(r.shake, 12)}${n(r.round, 16)}${n(r.drawn, 16)}  ${r.part}`)
  check(!r.broken, `${name}: not a number`)
  check(r.drawn > 0, `${name}: the rubber meets the body`)
}

// A push that flips every step, as when the pits hold a truck in place, must not make the rubber tremble.
{
  const tires = createTires(CORNERS.map(({ radius, front }) => ({ hub: new THREE.Object3D(), wheel: new THREE.Object3D(), radius, front })))
  let sign = 1
  let most = 0
  for (let f = 0; f < 240; f++) {
    sign = -sign
    tires.update(DT, { steerAngle: 0, wheelStrain: () => ({ load: 1, along: sign, across: -sign, sunk: 0 }) })
    if (f > 60) most = Math.max(most, ...tires.tires.flatMap((tire) => tire.at.slice(1).map(Math.abs)))
  }
  check(most < 0.004, `a flipping push shakes the rubber by ${(most * 100).toFixed(2)}%`)
}

// The bottom of the tread comes up by the share it is flat, the top stays.
const m = setSquash(new THREE.Matrix4(), 0.5, 0.1, 0.1, 0)
const bottom = new THREE.Vector3(0, -0.5, 0).applyMatrix4(m)
const top = new THREE.Vector3(0, 0.5, 0).applyMatrix4(m)
check(Math.abs(bottom.y + 0.45) < 1e-9 && Math.abs(bottom.z - 0.05) < 1e-9, 'the tread does not follow the ground')
check(top.distanceTo(new THREE.Vector3(0, 0.5, 0)) < 1e-9, 'the top of the tire moves')
check(seen.standing.end > 0.01 && seen.standing.end < 0.035, 'a standing truck should sit just a little flat')
check(seen['drop 2.5 m'].flat > 0.12, 'a big landing should show')
check(seen['drop 0.5 m'].flat > 0.05, 'a small landing should show')
check(Math.abs(seen['drop 2.5 m'].end - seen.standing.end) < 0.01, 'the wobble should have died')
check(seen['hard stop'].brakeLean < -0.05, 'hard braking should drag the tread back')
if (failed.length) {
  console.error(failed.join('\n'))
  process.exit(1)
}
console.log('tire squash ok')

function ground(world, height) {
  const nx = 60
  const nz = 330
  const pos = []
  const idx = []
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const x = i * 3 - 90
    const z = j - 30
    pos.push(x, height(x, z), z)
    if (i < nx && j < nz) {
      const a = j * (nx + 1) + i
      idx.push(a, a + nx + 1, a + 1, a + 1, a + nx + 1, a + nx + 2)
    }
  }
  world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(pos), new Uint32Array(idx)))
}
