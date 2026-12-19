// Body sway, tightest tire-to-body gap and front wheel lift across hard driving. Exits with an error on any clip.
// Run: node scripts/sway.mjs [path to another vehicle.js to compare]
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import RAPIER from '@dimforge/rapier3d-compat'
import { buildClearance, loadTruck, roomAt } from './clearance.mjs'

const file = process.argv[2] ? pathToFileURL(resolve(process.argv[2])).href : '../src/vehicle.js'
const { SUSPENSION, applyDrag, createTruckBody, createVehicle } = await import(file)
const DT = 1 / 60
const CORNERS = [[1, 1.45], [-1, 1.45], [1, -1.55], [-1, -1.55]].map(([x, z]) => ({ x, y: 0.56385, z, radius: 0.564, front: z > 0 }))
const clearance = buildClearance(await loadTruck())
const ROOM = Array.from({ length: 17 }, (_, i) => Math.min(...['FL', 'FR'].flatMap((c) => [1, -1].map((s) => roomAt(clearance, c, s * i * 0.05)))))
const REAR = Math.min(roomAt(clearance, 'RL', 0), roomAt(clearance, 'RR', 0))
const room = (steer) => {
  const at = Math.min(Math.abs(steer) / 0.05, 15.99)
  const i = Math.floor(at)
  return ROOM[i] + (ROOM[i + 1] - ROOM[i]) * (at - i)
}
await RAPIER.init()

const flat = () => 0
const bumps = (x, z) => (z > 20 ? 0.16 * Math.sin(z * 0.85) + 0.12 * Math.sin(z * 0.5 + x * 1.25) : 0)
const runs = {
  launch: [flat, 3, () => ({ throttle: 1 })],
  'hard stop': [flat, 5, (t) => (t < 3 ? { throttle: 1 } : { brake: 1 })],
  'half brake': [flat, 5, (t) => (t < 3 ? { throttle: 1 } : { brake: 0.5 })],
  'corner slow': [flat, 5, (t, v) => ({ throttle: v < 8 ? 0.6 : 0, steer: t > 2 ? 1 : 0 })],
  'corner fast': [flat, 6, (t, v) => ({ throttle: v < 22 ? 1 : 0.3, steer: t > 3.5 ? 1 : 0 })],
  slalom: [flat, 8, (t, v) => ({ throttle: v < 18 ? 1 : 0, steer: t > 3 ? Math.sign(Math.sin((t - 3) * 4)) : 0 })],
  'brake in turn': [flat, 6, (t) => (t < 3 ? { throttle: 1 } : { steer: 1, brake: t > 3.6 ? 1 : 0 })],
  'power drift': [flat, 6, (t) => (t < 3 ? { throttle: 1 } : { steer: 1, throttle: 1, handbrake: t > 3.1 && t < 3.3 })],
  'drift on bumps': [(x, z) => 0.06 * Math.sin(z * 0.85 + x * 0.6), 6, (t) => (t < 3 ? { throttle: 1 } : { steer: 1, throttle: 1, handbrake: t > 3.1 && t < 3.3 })],
  handbrake: [flat, 6, (t) => (t < 3 ? { throttle: 1 } : { steer: 1, throttle: 0.6, handbrake: t < 3.8 })],
  'bumps flat out': [bumps, 7, () => ({ throttle: 1 })],
  'bumps full lock': [bumps, 9, (t, v) => ({ throttle: v < 6 ? 0.7 : 0, steer: t > 4 ? Math.sign(Math.sin(t * 2)) : 0 })],
  'bumps brake turn': [bumps, 8, (t) => (t < 4 ? { throttle: 1 } : { steer: 1, brake: t % 1 < 0.5 ? 1 : 0 })],
  'drop 2.5 m': [flat, 3, (t, v, b) => { if (t < 0.02) b.setTranslation({ x: 0, y: 2.5, z: 0 }, true); return {} }],
  'drop turned': [flat, 3, (t, v, b) => { if (t < 0.02) b.setTranslation({ x: 0, y: 2.5, z: 0 }, true); return { steer: 1 } }],
  'boost standing': [flat, 5, (t) => ({ throttle: t > 0.4 ? 1 : 0, nitro: t > 0.6 && t < 3 ? 1 : 0 })],
  'boost rolling': [flat, 7, (t) => ({ throttle: 1, nitro: t > 2.5 && t < 4.9 ? 1 : 0 })],
  'boost fast': [flat, 9, (t) => ({ throttle: 1, nitro: t > 5 && t < 7.4 ? 1 : 0 })],
  'boost in turn': [flat, 7, (t) => ({ throttle: 1, steer: t > 2 ? 0.5 : 0, nitro: t > 2.5 && t < 4.9 ? 1 : 0 })],
}

export function drive(name) {
  const [height, seconds, script] = runs[name]
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
  world.timestep = DT
  ground(world, height)
  const body = createTruckBody(world)
  const vehicle = createVehicle(world, body, CORNERS)
  body.setTranslation({ x: 0, y: 0.02, z: 0 }, true)
  world.propagateModifiedBodyPositionsToColliders()
  const s = { roll: 0, up: 0, down: 0, gap: 1, sink: 0, lifts: [], clear: 0, minUp: 1, speed: 0, yaw: 0 }
  let lift = 0
  for (let f = 0; f < seconds / DT; f++) {
    const t = f * DT
    const lv = body.linvel()
    vehicle.step(DT, { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: 0, ...script(t, Math.hypot(lv.x, lv.z), body) })
    applyDrag(body, DT)
    const q = body.rotation()
    const p = body.translation()
    const fy = 2 * (q.y * q.z - q.w * q.x)
    const lyy = 2 * (q.x * q.y + q.w * q.z)
    const uy = 1 - 2 * (q.x * q.x + q.z * q.z)
    for (let i = 0; i < 4; i++) {
      const rise = SUSPENSION.restLength - vehicle.wheelSuspensionLength(i)
      s.gap = Math.min(s.gap, (i < 2 ? room(vehicle.steerAngle) : REAR) - rise)
      if (height === flat) {
        const c = CORNERS[i]
        const bottom = p.y + lyy * c.x + uy * (c.y + rise) + fy * c.z - c.radius
        s.sink = Math.max(s.sink, -bottom)
        if (i === 0) s.clear = Math.max(s.clear, bottom)
      }
    }
    const up = !vehicle.wheelIsInContact(0) && !vehicle.wheelIsInContact(1) && (vehicle.wheelIsInContact(2) || vehicle.wheelIsInContact(3))
    if (up) lift += DT
    else if (lift) { s.lifts.push(lift.toFixed(2)); lift = 0 }
    if (process.env.TRACE && f % 3 === 0) console.log(t.toFixed(1), 'nose', (Math.asin(fy) * 57.3).toFixed(1), 'y', p.y.toFixed(2), 'v', body.linvel().z.toFixed(1), 'down', [0, 1, 2, 3].map((i) => +vehicle.wheelIsInContact(i)).join(''), 'rise', [0, 2].map((i) => (SUSPENSION.restLength - vehicle.wheelSuspensionLength(i)).toFixed(2)).join(' '))
    world.step()
    s.yaw += body.angvel().y * DT * 57.3
    if (t > 0.3) {
      const roll = Math.asin(lyy) * 57.3
      s.roll = Math.max(s.roll, Math.abs(roll))
      s.up = Math.max(s.up, Math.asin(fy) * 57.3)
      s.down = Math.max(s.down, -Math.asin(fy) * 57.3)
      s.minUp = Math.min(s.minUp, uy)
    }
  }
  if (lift) s.lifts.push(`${lift.toFixed(2)}+`)
  const v = body.linvel()
  s.speed = Math.hypot(v.x, v.z)
  world.free()
  return s
}

let clipped = 0
console.log('run                 roll°  nose up°  nose down°  tightest gap cm  tire in ground cm  minUp  end m/s  turned°  front wheels up, s')
for (const name of Object.keys(runs).filter((n) => !process.env.ONLY || n === process.env.ONLY)) {
  const s = drive(name)
  if (s.gap < 0) clipped++
  const n = (v, w, d = 1) => v.toFixed(d).padStart(w)
  console.log(`${name.padEnd(18)}${n(s.roll, 7)}${n(s.up, 10)}${n(s.down, 12)}${n(s.gap * 100, 17)}${s.gap < 0 ? ' CLIP' : '     '}${n(s.sink * 100, 12)}${n(s.minUp, 9, 2)}${n(s.speed, 9)}${n(Math.abs(s.yaw), 9, 0)}  ${s.lifts.join(' ')}${s.lifts.length ? ` (${(s.clear * 100).toFixed(0)} cm)` : ''}`)
}

if (clipped) {
  console.error(`${clipped} runs clipped`)
  process.exit(1)
}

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
